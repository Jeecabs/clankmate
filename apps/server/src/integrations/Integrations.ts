/**
 * The integrations on this machine: programs the server runs and talks to over MCP on stdio.
 * Each is started with the server and restarted when it exits. What it declares (views, an item
 * tool, actions, a status) is read from its tools, so nothing here knows any one integration.
 * A missing or broken one is plain state for the client to show, never a failure of a read.
 */
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import {
  INTEGRATION_CHANGED_NOTIFICATION,
  INTEGRATION_THREADS_REQUEST,
  IntegrationError,
  IntegrationManifest,
  type IntegrationActionResult,
  type IntegrationActionScope,
  type IntegrationInput,
  type IntegrationItem,
  type IntegrationItemDetail,
  type IntegrationItemInput,
  type IntegrationRunInput,
  type IntegrationStatus,
  type IntegrationSummary,
  type IntegrationViewFrame,
  type IntegrationViewInput,
  type IntegrationViewPage,
  type IntegrationsSnapshot,
} from "@t3tools/contracts/integration";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandResolutionCache, resolveCommandPath } from "@t3tools/shared/shell";

import * as ServerConfig from "../config.ts";
import { isPlaceholderThreadTitle } from "../orchestration-v2/placeholderThreadTitle.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import { BUILT_IN_INTEGRATIONS } from "./catalog.ts";
import * as McpStdioSession from "./McpStdioSession.ts";
import * as Read from "./read.ts";

export class Integrations extends Context.Service<
  Integrations,
  {
    /** Every integration and where it stands, now and again whenever that differs. */
    readonly changes: Stream.Stream<IntegrationsSnapshot>;
    /** Where every integration stands now, for a caller that asks once. */
    readonly snapshot: Effect.Effect<IntegrationsSnapshot>;
    /** A view's items now. Fails where `viewChanges` would wait, as when it is not running. */
    readonly view: (
      input: IntegrationViewInput,
    ) => Effect.Effect<IntegrationViewPage, IntegrationError>;
    /** A view's items, now and again whenever the integration says something changed. */
    readonly viewChanges: (
      input: IntegrationViewInput,
    ) => Stream.Stream<IntegrationViewPage, IntegrationError>;
    readonly item: (
      input: IntegrationItemInput,
    ) => Effect.Effect<IntegrationItemDetail, IntegrationError>;
    /** The HTML page of a custom view. */
    readonly frame: (
      input: IntegrationViewInput,
    ) => Effect.Effect<IntegrationViewFrame, IntegrationError>;
    /**
     * Runs an action. `scope` is what the caller was allowed; an action that declares another
     * scope is refused, so a transport cannot run a `manage` action under a lesser grant.
     */
    readonly run: (
      scope: IntegrationActionScope,
      input: IntegrationRunInput,
    ) => Effect.Effect<IntegrationActionResult, IntegrationError>;
    /** Fetches a missing program with its manifest's install command, then sets it up. */
    readonly install: (input: IntegrationInput) => Effect.Effect<void, IntegrationError>;
  }
>()("t3/integrations/Integrations") {}

const CALL_TIMEOUT = Duration.seconds(30);
const MANAGE_TIMEOUT = Duration.minutes(10);
const INBOX_MAX = 50;
// How often a missing program is looked for again, so one installed by hand is noticed.
const MISSING_RECHECK = Duration.seconds(30);
const RESTART_DELAY_MIN_MS = 1_000;
const RESTART_DELAY_MAX_MS = 60_000;
// A program that ran this long before exiting was working, so it is restarted without backoff.
const HEALTHY_RUN_MS = 10_000;
const HOST_THREADS_MAX = 200;

interface Runtime {
  readonly phase: "missing" | "starting" | "failed" | "running";
  /** Why it is not running, in the program's own last words when it had any. */
  readonly message?: string | undefined;
  readonly version?: string | undefined;
  readonly tools: Read.IntegrationTools;
  readonly status: IntegrationStatus;
  readonly inbox: ReadonlyArray<IntegrationItem>;
  readonly install?: IntegrationSummary["install"];
  /** Counts the integration's change notices, so an open view knows to read again. */
  readonly revision: number;
}

const INITIAL: Runtime = {
  phase: "starting",
  tools: Read.NO_TOOLS,
  status: { state: "ready" },
  inbox: [],
  revision: 0,
};

interface Entry {
  readonly manifest: IntegrationManifest;
  readonly runtime: SubscriptionRef.SubscriptionRef<Runtime>;
  readonly session: Ref.Ref<McpStdioSession.McpStdioSession | undefined>;
  /** Wakes the supervisor out of a wait: an install just finished. */
  readonly kick: Queue.Queue<void>;
  readonly refreshing: Semaphore.Semaphore;
}

function summarize(manifest: IntegrationManifest, runtime: Runtime): IntegrationSummary {
  const running = runtime.phase === "running";
  const state = !running
    ? runtime.phase
    : runtime.status.state === "error"
      ? "failed"
      : runtime.status.state;
  const message = running ? runtime.status.message : runtime.message;
  return {
    id: manifest.id,
    name: manifest.name,
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
    ...(runtime.version === undefined ? {} : { version: runtime.version }),
    state,
    ...(message === undefined ? {} : { message }),
    steps: running ? (runtime.status.steps ?? []) : [],
    installable: manifest.install !== undefined,
    ...(runtime.install === undefined ? {} : { install: runtime.install }),
    views: running ? runtime.tools.views : [],
    actions: running ? runtime.tools.actions : [],
    inbox: running ? runtime.inbox : [],
  };
}

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(IntegrationManifest));

const sameJson = <A>(a: A, b: A) => JSON.stringify(a) === JSON.stringify(b);

const commandLine = (command: {
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
}) => [command.command, ...(command.args ?? [])].join(" ");

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Only answers which threads run which provider sessions; integrations need no database.
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);

  const readManifests = Effect.fn("Integrations.readManifests")(function* () {
    const directory = path.join(config.baseDir, "integrations");
    const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    const manifests = new Map(BUILT_IN_INTEGRATIONS.map((manifest) => [manifest.id, manifest]));
    for (const name of names.filter((entry) => entry.endsWith(".json")).toSorted()) {
      const manifest = yield* fs.readFileString(path.join(directory, name)).pipe(
        Effect.map(decodeManifest),
        Effect.orElseSucceed(() => Option.none<IntegrationManifest>()),
      );
      if (Option.isNone(manifest)) {
        yield* Effect.logWarning("Skipped an integration manifest that could not be read.", {
          file: name,
        });
        continue;
      }
      manifests.set(manifest.value.id, manifest.value);
    }
    return [...manifests.values()];
  });

  const entries = new Map<string, Entry>();
  for (const manifest of yield* readManifests()) {
    entries.set(manifest.id, {
      manifest,
      runtime: yield* SubscriptionRef.make(INITIAL),
      session: yield* Ref.make<McpStdioSession.McpStdioSession | undefined>(undefined),
      kick: yield* Queue.sliding<void>(1),
      refreshing: yield* Semaphore.make(1),
    });
  }

  const find = (integration: string): Effect.Effect<Entry, IntegrationError> => {
    const entry = entries.get(integration);
    return entry === undefined
      ? Effect.fail(new IntegrationError({ integration, reason: "unknown-integration" }))
      : Effect.succeed(entry);
  };

  const onPath = (command: string) =>
    resolveCommandPath(command, { env: environment }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      // The shared cache remembers a miss for 30 seconds, which would hide a program just installed.
      Effect.provideService(CommandResolutionCache, new Map()),
      Effect.map((resolved) => resolved !== null),
      Effect.orElseSucceed(() => false),
    );

  const hostThreads = Effect.fn("Integrations.hostThreads")(function* (params: unknown) {
    const sessions = Read.list(Read.record(params).providerSessions)
      .filter((value): value is string => typeof value === "string" && value.length <= 200)
      .slice(0, HOST_THREADS_MAX);
    if (Option.isNone(sql) || sessions.length === 0) return { threads: [] };
    const client = sql.value;
    const found = yield* Effect.forEach(
      sessions,
      (providerSession) =>
        client<{ readonly thread_id: string; readonly title: string }>`
          SELECT thread.thread_id, thread.title
          FROM orchestration_v2_projection_provider_threads AS provider
          JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
          WHERE json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') = ${providerSession}
            AND thread.deleted_at IS NULL
          ORDER BY thread.updated_at DESC
          LIMIT 1
        `.pipe(
          Effect.map((rows) => {
            const row = rows[0];
            if (row === undefined) return [];
            const title = row.title.trim();
            // A thread still carrying the name it was created with has no title of its own yet.
            const named =
              title.length > 0 && title !== "New thread" && !isPlaceholderThreadTitle(title);
            return [{ providerSession, threadId: row.thread_id, ...(named ? { title } : {}) }];
          }),
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: 8 },
    );
    return { threads: found.flat() };
  });

  const failure = (integration: string) => (cause: McpStdioSession.McpStdioError) =>
    new IntegrationError({
      integration,
      reason:
        cause.reason === "timed-out"
          ? "timed-out"
          : cause.reason === "closed"
            ? "not-running"
            : "failed",
      cause,
    });

  const call = Effect.fn("Integrations.call")(function* (
    entry: Entry,
    session: McpStdioSession.McpStdioSession,
    tool: string,
    args: Record<string, unknown>,
    timeout: Duration.Input = CALL_TIMEOUT,
  ) {
    yield* Effect.annotateCurrentSpan({ integration: entry.manifest.id, tool });
    const answer = Read.readToolCall(
      yield* session
        .request("tools/call", { name: tool, arguments: args }, timeout)
        .pipe(Effect.mapError(failure(entry.manifest.id))),
    );
    if (answer.ok) return answer.content;
    return yield* new IntegrationError({
      integration: entry.manifest.id,
      reason: "refused",
      ...(answer.detail === undefined ? {} : { detail: answer.detail }),
    });
  });

  const running = Effect.fn("Integrations.running")(function* (entry: Entry) {
    const session = yield* Ref.get(entry.session);
    if (session === undefined) {
      return yield* new IntegrationError({
        integration: entry.manifest.id,
        reason: "not-running",
      });
    }
    return session;
  });

  /** Reads what the integration declares and where it stands, and tells open views to read again. */
  const refresh = Effect.fn("Integrations.refresh")(
    function* (entry: Entry, session: McpStdioSession.McpStdioSession, version?: string) {
      const tools = Read.readTools(
        yield* session
          .request("tools/list", {}, CALL_TIMEOUT)
          .pipe(Effect.mapError(failure(entry.manifest.id))),
      );
      const status =
        tools.statusTool === undefined
          ? ({ state: "ready" } satisfies IntegrationStatus)
          : Read.readStatus(yield* call(entry, session, tools.statusTool, {}));
      const inboxes =
        status.state === "ready" ? tools.views.filter((view) => view.inbox).slice(0, 3) : [];
      const inbox = yield* Effect.forEach(inboxes, (view) =>
        call(entry, session, view.id, {}).pipe(
          Effect.map((page) => Read.readViewPage(page).items),
          Effect.orElseSucceed(() => []),
        ),
      );
      yield* SubscriptionRef.update(entry.runtime, (current) => ({
        phase: "running" as const,
        version: version ?? current.version,
        tools,
        status,
        inbox: inbox.flat().slice(0, INBOX_MAX),
        install: current.install,
        revision: current.revision + 1,
      }));
    },
    (effect, entry) => entry.refreshing.withPermits(1)(effect),
  );

  /** One life of the program: start it, serve its changes, and answer its last stderr when it ends. */
  const runOnce = Effect.fn("Integrations.runOnce")(
    function* (entry: Entry) {
      const session = yield* McpStdioSession.open({
        command: entry.manifest.run.command,
        args: entry.manifest.run.args ?? [],
        env: { ...environment, ...entry.manifest.run.env },
        handleRequest: (method, params) =>
          method === INTEGRATION_THREADS_REQUEST ? hostThreads(params) : Effect.undefined,
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      const started = yield* session.initialize.pipe(
        // Before the refresh that announces it running, so whoever reacts to that can call it.
        Effect.tap(() => Ref.set(entry.session, session)),
        Effect.flatMap((info) => refresh(entry, session, info.version)),
        Effect.exit,
      );
      if (started._tag === "Failure") {
        // A handshake that failed is a program that is not an integration, or an old build of one.
        return { started: false, stderr: yield* session.stderrTail };
      }
      yield* session.notifications.pipe(
        Stream.filter(
          (method) =>
            method === INTEGRATION_CHANGED_NOTIFICATION ||
            method === "notifications/tools/list_changed",
        ),
        Stream.debounce(Duration.millis(100)),
        Stream.runForEach(() =>
          refresh(entry, session).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("An integration did not answer after saying it changed.", {
                integration: entry.manifest.id,
                cause,
              }),
            ),
          ),
        ),
        Effect.forkScoped,
      );
      yield* session.closed;
      return { started: true, stderr: yield* session.stderrTail };
    },
    (effect, entry) =>
      effect.pipe(Effect.scoped, Effect.ensuring(Ref.set(entry.session, undefined))),
  );

  const setPhase = (entry: Entry, phase: Runtime["phase"], message?: string) =>
    SubscriptionRef.update(entry.runtime, (current) => ({
      ...current,
      phase,
      message,
      revision: current.revision + 1,
    }));

  const waitOrKick = (entry: Entry, duration: Duration.Input) =>
    Queue.take(entry.kick).pipe(Effect.timeout(duration), Effect.ignore);

  /** Keeps one integration running for as long as the server does. */
  const supervise = Effect.fn("Integrations.supervise")(function* (entry: Entry) {
    let delay = RESTART_DELAY_MIN_MS;
    while (true) {
      if (!(yield* onPath(entry.manifest.run.command))) {
        yield* setPhase(entry, "missing");
        yield* waitOrKick(entry, MISSING_RECHECK);
        continue;
      }
      const before = yield* SubscriptionRef.get(entry.runtime);
      if (before.phase !== "failed") yield* setPhase(entry, "starting");
      const startedAt = yield* Clock.currentTimeMillis;
      const life = yield* runOnce(entry).pipe(Effect.exit);
      const ranFor = (yield* Clock.currentTimeMillis) - startedAt;
      if (life._tag === "Success" && life.value.started) {
        // It worked and then left, as one does after updating itself: start the new build. The
        // delay still grows while it keeps leaving early, so one that crashes is not spun.
        delay =
          ranFor >= HEALTHY_RUN_MS
            ? RESTART_DELAY_MIN_MS
            : Math.min(delay * 2, RESTART_DELAY_MAX_MS);
        yield* setPhase(entry, "starting");
      } else {
        delay = Math.min(delay * 2, RESTART_DELAY_MAX_MS);
        const stderr = life._tag === "Success" ? Read.tail(life.value.stderr) : undefined;
        yield* setPhase(entry, "failed", stderr?.split("\n").at(-1)?.slice(0, 300));
      }
      yield* waitOrKick(entry, Duration.millis(delay));
    }
  });

  for (const entry of entries.values()) {
    yield* forkParked(
      supervise(entry).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("An integration's supervisor stopped.", {
            integration: entry.manifest.id,
            cause,
          }),
        ),
      ),
    );
  }

  const snapshot = Effect.forEach([...entries.values()], (entry) =>
    SubscriptionRef.get(entry.runtime).pipe(
      Effect.map((runtime) => summarize(entry.manifest, runtime)),
    ),
  ).pipe(Effect.map((integrations) => ({ integrations }) satisfies IntegrationsSnapshot));

  const changes = Stream.concat(
    Stream.fromEffect(snapshot),
    Stream.mergeAll(
      [...entries.values()].map((entry) => SubscriptionRef.changes(entry.runtime)),
      { concurrency: "unbounded" },
    ).pipe(
      Stream.debounce(Duration.millis(50)),
      Stream.mapEffect(() => snapshot),
    ),
  ).pipe(Stream.changesWith(sameJson));

  const readView = Effect.fn("Integrations.readView")(function* (entry: Entry, view: string) {
    const runtime = yield* SubscriptionRef.get(entry.runtime);
    const session = yield* Ref.get(entry.session);
    if (session === undefined || !runtime.tools.views.some((known) => known.id === view)) {
      return { items: [] } satisfies IntegrationViewPage;
    }
    return Read.readViewPage(yield* call(entry, session, view, {}));
  });

  const viewChanges: Integrations["Service"]["viewChanges"] = (input) =>
    Stream.unwrap(
      find(input.integration).pipe(
        Effect.map((entry) =>
          SubscriptionRef.changes(entry.runtime).pipe(
            Stream.map((runtime) => `${runtime.phase} ${runtime.revision}`),
            Stream.changes,
            Stream.switchMap(() =>
              // A read that fails keeps what the client already shows; the next change tries again.
              Stream.fromEffect(readView(entry, input.view)).pipe(Stream.catch(() => Stream.empty)),
            ),
            Stream.changesWith(sameJson),
          ),
        ),
      ),
    );

  const view = Effect.fn("Integrations.view")(function* (input: IntegrationViewInput) {
    const entry = yield* find(input.integration);
    yield* running(entry);
    const { tools } = yield* SubscriptionRef.get(entry.runtime);
    if (!tools.views.some((known) => known.id === input.view && known.layout === "list")) {
      return yield* new IntegrationError({
        integration: input.integration,
        reason: "unknown-tool",
      });
    }
    return yield* readView(entry, input.view);
  });

  const item = Effect.fn("Integrations.item")(function* (input: IntegrationItemInput) {
    const entry = yield* find(input.integration);
    const session = yield* running(entry);
    const { tools } = yield* SubscriptionRef.get(entry.runtime);
    if (tools.itemTool === undefined) {
      return yield* new IntegrationError({
        integration: input.integration,
        reason: "unknown-tool",
      });
    }
    const detail = Read.readItemDetail(
      yield* call(entry, session, tools.itemTool, { ref: input.ref }),
    );
    if (detail === undefined) {
      return yield* new IntegrationError({ integration: input.integration, reason: "failed" });
    }
    return detail;
  });

  const frame = Effect.fn("Integrations.frame")(function* (input: IntegrationViewInput) {
    const entry = yield* find(input.integration);
    const session = yield* running(entry);
    const { tools } = yield* SubscriptionRef.get(entry.runtime);
    const uri = tools.pages.get(input.view);
    if (uri === undefined) {
      return yield* new IntegrationError({
        integration: input.integration,
        reason: "unknown-tool",
      });
    }
    const html = Read.readPage(
      yield* session
        .request("resources/read", { uri }, CALL_TIMEOUT)
        .pipe(Effect.mapError(failure(input.integration))),
    );
    if (html === undefined) {
      return yield* new IntegrationError({ integration: input.integration, reason: "failed" });
    }
    return { html };
  });

  const run = Effect.fn("Integrations.run")(function* (
    scope: IntegrationActionScope,
    input: IntegrationRunInput,
  ) {
    const entry = yield* find(input.integration);
    const session = yield* running(entry);
    const { tools } = yield* SubscriptionRef.get(entry.runtime);
    const action = tools.actions.find((known) => known.id === input.action);
    if (action === undefined) {
      return yield* new IntegrationError({
        integration: input.integration,
        reason: "unknown-tool",
      });
    }
    if (action.scope !== scope) {
      return yield* new IntegrationError({ integration: input.integration, reason: "wrong-scope" });
    }
    const answers = Read.readValues(action.fields ?? [], input.values);
    if (!answers.ok) {
      return yield* new IntegrationError({
        integration: input.integration,
        reason: "refused",
        detail: `"${answers.field}" is missing or is not one of its choices.`,
      });
    }
    const result = Read.readActionResult(
      yield* call(
        entry,
        session,
        action.id,
        {
          ...answers.values,
          ...(input.ref === undefined ? {} : { ref: input.ref }),
          ...(input.text === undefined ? {} : { text: input.text }),
        },
        scope === "manage" ? MANAGE_TIMEOUT : CALL_TIMEOUT,
      ),
    );
    // Not every integration announces what its own action changed.
    if (scope !== "read") yield* refresh(entry, session).pipe(Effect.ignore);
    return result;
  });

  const setInstall = (entry: Entry, install: Runtime["install"]) =>
    SubscriptionRef.update(entry.runtime, (current) => ({ ...current, install }));

  const install = Effect.fn("Integrations.install")(
    function* (input: IntegrationInput) {
      const entry = yield* find(input.integration);
      const plan = entry.manifest.install;
      if (plan === undefined) {
        return yield* new IntegrationError({
          integration: input.integration,
          reason: "unknown-tool",
        });
      }
      const claimed = yield* SubscriptionRef.modify(entry.runtime, (current) =>
        current.install?.running
          ? [false, current]
          : [true, { ...current, install: { running: true } }],
      );
      if (!claimed) {
        return yield* new IntegrationError({ integration: input.integration, reason: "busy" });
      }
      let failed: { readonly command: string; readonly output: string } | undefined;
      for (const command of [plan, ...(plan.fallbacks ?? [])]) {
        const output = yield* runner
          .run({
            command: command.command,
            args: command.args ?? [],
            env: environment,
            timeout: "5 minutes",
            maxOutputBytes: 64 * 1024,
            outputMode: "truncate",
          })
          .pipe(
            Effect.map((result) => ({
              ok: result.code === 0 && !result.timedOut,
              text: `${result.stdout}\n${result.stderr}`,
            })),
            Effect.catch((cause) => Effect.succeed({ ok: false, text: cause.message })),
          );
        if (output.ok) {
          failed = undefined;
          break;
        }
        // The first command is the one a person would repeat by hand.
        failed ??= { command: commandLine(command), output: output.text };
      }
      if (failed !== undefined) {
        const output = Read.tail(failed.output);
        yield* setInstall(entry, {
          running: false,
          command: failed.command,
          ...(output === undefined ? {} : { output }),
        });
        return;
      }
      yield* setInstall(entry, undefined);
      yield* Queue.offer(entry.kick, undefined);
      // Installing the program is half of it; a program that then asks for setup gets that too.
      const started = yield* SubscriptionRef.changes(entry.runtime).pipe(
        Stream.filter((runtime) => runtime.phase === "running"),
        Stream.runHead,
        Effect.timeoutOption("30 seconds"),
      );
      const runtime = Option.getOrUndefined(Option.flatten(started));
      const setup = runtime?.tools.actions.find((action) => action.kind === "setup");
      // A setup that asks the person something waits for them on the page.
      const asks = setup?.fields?.some((field) => field.required === true) === true;
      if (runtime?.status.state === "setup" && setup !== undefined && !asks) {
        yield* run("manage", { integration: input.integration, action: setup.id }).pipe(
          Effect.ignore,
        );
      }
    },
    (effect, input) =>
      effect.pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            const entry = entries.get(input.integration);
            return entry === undefined
              ? Effect.void
              : SubscriptionRef.update(entry.runtime, (current) =>
                  current.install?.running ? { ...current, install: undefined } : current,
                );
          }),
        ),
      ),
  );

  return Integrations.of({ changes, snapshot, view, viewChanges, item, frame, run, install });
});

export const layer = Layer.effect(Integrations, make);
