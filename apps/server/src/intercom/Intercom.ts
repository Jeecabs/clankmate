/**
 * agent-intercom on this machine: the broker that lets agent sessions message each other, seen
 * and driven from the app. The broker and its plugins are a separate, optional install, so every
 * read answers "not installed" or "not running" as plain state instead of failing, and the
 * install itself is a method here so the app can set the whole thing up in one step.
 */
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import {
  IntercomError,
  type IntercomComponent,
  type IntercomComponentId,
  type IntercomInstallInput,
  type IntercomJob,
  type IntercomJobStep,
  type IntercomSendInput,
  type IntercomSendResult,
  type IntercomSessionDetail,
  type IntercomSessionInput,
  type IntercomSnapshot,
  type IntercomSubscribeInput,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandResolutionCache, resolveCommandPath } from "@t3tools/shared/shell";

import * as ProcessRunner from "../processRunner.ts";
import * as Broker from "./broker.ts";
import { carriesIntercomName, intercomNameForTitle } from "./naming.ts";

export class Intercom extends Context.Service<
  Intercom,
  {
    readonly snapshot: (input: IntercomSubscribeInput) => Effect.Effect<IntercomSnapshot>;
    /** The snapshot now, then again whenever it differs; starts the broker when it is installed but down. */
    readonly changes: (input: IntercomSubscribeInput) => Stream.Stream<IntercomSnapshot>;
    readonly getSession: (
      input: IntercomSessionInput,
    ) => Effect.Effect<IntercomSessionDetail, IntercomError>;
    /** Sends as the user. An idle recipient wakes and starts a turn on the message. */
    readonly send: (input: IntercomSendInput) => Effect.Effect<IntercomSendResult, IntercomError>;
    readonly markRead: Effect.Effect<void, IntercomError>;
    /** Installs or updates the CLI and the plugin of each agent tool present; safe to repeat. */
    readonly install: (
      input: IntercomInstallInput,
    ) => Effect.Effect<IntercomSnapshot, IntercomError>;
    readonly remove: Effect.Effect<IntercomSnapshot, IntercomError>;
  }
>()("t3/intercom/Intercom") {}

const PLUGIN = "agent-intercom@agent-intercom";
const MARKETPLACE = "agent-intercom";
const REPOSITORY = "Jeecabs/agent-intercom";
const SSH_REPOSITORY = `git@github.com:${REPOSITORY}.git`;

interface Command {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Runs only when the command before it failed: the SSH form of an HTTPS fetch. */
  readonly fallback?: true;
}

/** What is on the machine, including the parts of an install that are not a whole component. */
interface Detected {
  readonly components: ReadonlyArray<IntercomComponent>;
  /** Whether each tool already knows the plugin's marketplace; adding it twice is an error. */
  readonly marketplace: { readonly claude: boolean; readonly codex: boolean };
}

const installed = (found: Detected, id: IntercomComponentId) =>
  found.components.some((component) => component.id === id && component.installed);

// Each plan holds only commands that should succeed given what is already there, so the first
// one that fails is the reason an install failed. Installing over an install updates it.
function installCommands(id: IntercomComponentId, found: Detected): ReadonlyArray<Command> {
  if (id === "cli") {
    return [
      { command: "npm", args: ["install", "-g", `github:${REPOSITORY}`] },
      {
        command: "npm",
        args: ["install", "-g", `git+ssh://git@github.com/${REPOSITORY}.git`],
        fallback: true,
      },
    ];
  }
  if (id === "claude") {
    return [
      found.marketplace.claude
        ? { command: "claude", args: ["plugin", "marketplace", "update", MARKETPLACE] }
        : { command: "claude", args: ["plugin", "marketplace", "add", REPOSITORY] },
      { command: "claude", args: ["plugin", installed(found, id) ? "update" : "install", PLUGIN] },
    ];
  }
  return [
    ...(found.marketplace.codex
      ? [{ command: "codex", args: ["plugin", "marketplace", "upgrade", MARKETPLACE] }]
      : [
          { command: "codex", args: ["plugin", "marketplace", "add", REPOSITORY] },
          {
            command: "codex",
            args: ["plugin", "marketplace", "add", SSH_REPOSITORY],
            fallback: true as const,
          },
        ]),
    { command: "codex", args: ["plugin", "add", PLUGIN] },
  ];
}

function removeCommands(id: IntercomComponentId, found: Detected): ReadonlyArray<Command> {
  if (id === "cli") {
    return [
      { command: "agent-intercom", args: ["stop"] },
      { command: "npm", args: ["uninstall", "-g", "agent-intercom"] },
    ];
  }
  return [
    {
      command: id,
      args: ["plugin", id === "claude" ? "uninstall" : "remove", PLUGIN],
    },
    ...(found.marketplace[id]
      ? [{ command: id, args: ["plugin", "marketplace", "remove", MARKETPLACE] }]
      : []),
  ];
}

const INSTALL_ORDER: ReadonlyArray<IntercomComponentId> = ["cli", "claude", "codex"];
// The plugins call the CLI, so it goes last.
const REMOVE_ORDER: ReadonlyArray<IntercomComponentId> = ["claude", "codex", "cli"];

const DETECT_TTL_MS = 15_000;
const POLL_INTERVAL = "2 seconds";
const ACTIVITY_WINDOW_MS = 6 * 60 * 60_000;
const ACTIVITY_LIMIT = 60;
const TRANSCRIPT_LINES = 40;
const NAMING_INTERVAL = "15 seconds";
// A session can join the broker moments before its thread's projection names it.
const THREAD_LOOKUP_ATTEMPTS = 4;

function codexPluginEnabled(config: string): boolean {
  const start = config.indexOf(`[plugins."${PLUGIN}"]`);
  if (start < 0) return false;
  const rest = config.slice(start + 1);
  const end = rest.indexOf("\n[");
  return !/^\s*enabled\s*=\s*false/m.test(end < 0 ? rest : rest.slice(0, end));
}

function claudePluginVersion(installed: string): string | null | undefined {
  try {
    const plugins = Broker.record(Broker.record(JSON.parse(installed)).plugins);
    const entry = Broker.list(plugins[PLUGIN])[0];
    return entry === undefined ? undefined : (Broker.text(Broker.record(entry).version) ?? null);
  } catch {
    return undefined;
  }
}

const make = Effect.gen(function* () {
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  // Only links sessions to the app's threads; the intercom itself needs no database.
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);

  const intercomHome = environment.AGENT_INTERCOM_HOME ?? path.join(home, ".agent-intercom");
  const socketPath = path.join(intercomHome, "broker.sock");
  const claudePluginsDir = path.join(
    environment.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"),
    "plugins",
  );
  const claudePlugins = path.join(claudePluginsDir, "installed_plugins.json");
  const claudeMarketplaces = path.join(claudePluginsDir, "known_marketplaces.json");
  const codexConfig = path.join(environment.CODEX_HOME ?? path.join(home, ".codex"), "config.toml");

  const detected = yield* Ref.make<{ readonly at: number; readonly found: Detected } | null>(null);
  const job = yield* Ref.make<IntercomJob | undefined>(undefined);
  const pokes = yield* PubSub.sliding<void>(1);
  const poke = PubSub.publish(pokes, undefined).pipe(Effect.asVoid);

  const broker = (method: "GET" | "POST", route: string, body?: unknown) =>
    Effect.tryPromise({
      try: () => Broker.callBroker(socketPath, method, route, body),
      catch: (cause) =>
        new Broker.BrokerCallError({
          status: 0,
          detail: "The intercom broker is not running on this machine.",
          cause,
        }),
    }).pipe(
      Effect.flatMap((reply) =>
        reply.status < 400
          ? Effect.succeed(reply.body)
          : Effect.fail(
              new Broker.BrokerCallError({
                status: reply.status,
                detail: Broker.text(Broker.record(reply.body).error) ?? `HTTP ${reply.status}`,
              }),
            ),
      ),
    );

  const onPath = (command: string) =>
    resolveCommandPath(command, { env: environment }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      // The shared cache remembers a miss for 30 seconds, which would hide a tool just installed.
      Effect.provideService(CommandResolutionCache, new Map()),
      Effect.map((resolved) => resolved !== null),
      Effect.orElseSucceed(() => false),
    );

  const readText = (file: string) => fs.readFileString(file).pipe(Effect.option);

  const detect = Effect.fn("Intercom.detect")(function* () {
    const [cli, claude, codex, claudeFile, claudeMarkets, codexFile] = yield* Effect.all(
      [
        onPath("agent-intercom"),
        onPath("claude"),
        onPath("codex"),
        readText(claudePlugins),
        readText(claudeMarketplaces),
        readText(codexConfig),
      ],
      { concurrency: "unbounded" },
    );
    const claudeVersion = Option.match(claudeFile, {
      onNone: () => undefined,
      onSome: claudePluginVersion,
    });
    const codexText = Option.getOrElse(codexFile, () => "");
    const found: Detected = {
      components: [
        { id: "cli", available: true, installed: cli },
        {
          id: "claude",
          available: claude,
          installed: claudeVersion !== undefined,
          ...(claudeVersion ? { version: claudeVersion } : {}),
        },
        { id: "codex", available: codex, installed: codexPluginEnabled(codexText) },
      ],
      marketplace: {
        claude: Option.match(claudeMarkets, {
          onNone: () => false,
          onSome: (text) => text.includes(`"${MARKETPLACE}"`),
        }),
        codex: codexText.includes(`[marketplaces.${MARKETPLACE}]`),
      },
    };
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.set(detected, { at: now, found });
    return found;
  });

  const components = Effect.gen(function* () {
    const cached = yield* Ref.get(detected);
    const now = yield* Clock.currentTimeMillis;
    const found =
      cached !== null && now - cached.at < DETECT_TTL_MS ? cached.found : yield* detect();
    return found.components;
  });

  const snapshot = Effect.fn("Intercom.snapshot")(function* (input: IntercomSubscribeInput) {
    const found = yield* components;
    const currentJob = yield* Ref.get(job);
    const health = yield* broker("GET", "/health").pipe(Effect.option);
    const withJob = currentJob === undefined ? {} : { job: currentJob };
    if (Option.isNone(health)) {
      return {
        components: found,
        broker: { running: false },
        sessions: [],
        inbox: [],
        activity: [],
        ...withJob,
      } satisfies IntercomSnapshot;
    }
    const version = Broker.text(Broker.record(health.value).version);
    const now = yield* Clock.currentTimeMillis;
    const empty = Effect.orElseSucceed(() => ({}) as unknown);
    const [sessions, inbox, log] = yield* Effect.all(
      [
        broker("GET", `/sessions${input.includeOffline ? "?all=1" : ""}`).pipe(empty),
        broker("GET", `/inbox/${Broker.HUMAN_ID}?peek=1`).pipe(empty),
        broker("GET", `/log?since=${now - ACTIVITY_WINDOW_MS}`).pipe(empty),
      ],
      { concurrency: "unbounded" },
    );
    return {
      // The CLI and the broker ship together, so a running broker tells the CLI's version.
      components: found.map((component) =>
        component.id === "cli" && version ? { ...component, version } : component,
      ),
      broker: { running: true, ...(version ? { version } : {}) },
      sessions: Broker.list(Broker.record(sessions).sessions).flatMap(
        (entry) => Broker.session(entry, home) ?? [],
      ),
      inbox: Broker.list(Broker.record(inbox).messages).flatMap(
        (entry) => Broker.message(entry) ?? [],
      ),
      activity: Broker.activities(Broker.record(log).log).slice(-ACTIVITY_LIMIT),
      ...withJob,
    } satisfies IntercomSnapshot;
  });

  const run = (command: Command) =>
    runner
      .run({
        command: command.command,
        args: command.args,
        env: environment,
        timeout: "5 minutes",
        maxOutputBytes: 64 * 1024,
        outputMode: "truncate",
      })
      .pipe(
        Effect.map((output) => ({
          ok: output.code === 0 && !output.timedOut,
          output: `${output.stdout}\n${output.stderr}`.trim(),
        })),
        Effect.catch((cause) => Effect.succeed({ ok: false, output: cause.message })),
      );

  /** Starts the broker when the CLI is here and nothing answers; the CLI replaces a stale one itself. */
  const ensureBroker = Effect.gen(function* () {
    const found = yield* components;
    if (!found.some((component) => component.id === "cli" && component.installed)) return;
    if (Option.isSome(yield* broker("GET", "/health").pipe(Effect.option))) return;
    yield* run({ command: "agent-intercom", args: ["ensure"] });
  });

  const failure =
    (operation: IntercomError["operation"]) =>
    (cause: Broker.BrokerCallError): IntercomError =>
      new IntercomError({
        operation,
        reason:
          cause.status === 0
            ? "not-installed"
            : cause.status === 404
              ? "not-found"
              : cause.status < 500
                ? "refused"
                : "failed",
        detail: cause.detail,
        cause,
      });

  /** A provider session the app started carries the provider's own session id, which the broker uses too. */
  const threadOf = (sessionId: string) =>
    Option.match(sql, {
      onNone: () => Effect.undefined,
      onSome: (client) =>
        client<{ readonly thread_id: string }>`
          SELECT provider.thread_id
          FROM orchestration_v2_projection_provider_threads AS provider
          JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
          WHERE json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') = ${sessionId}
            AND thread.deleted_at IS NULL
          ORDER BY thread.updated_at DESC
          LIMIT 1
        `.pipe(
          Effect.map((rows) => (rows[0] ? ThreadId.make(rows[0].thread_id) : undefined)),
          Effect.orElseSucceed(() => undefined),
        ),
    });

  const threadTitles = (threadIds: ReadonlyArray<ThreadId>) =>
    Option.match(sql, {
      onNone: () => Effect.succeed(new Map<string, string>()),
      onSome: (client) =>
        client<{ readonly thread_id: string; readonly title: string }>`
          SELECT thread_id, title
          FROM orchestration_v2_projection_threads
          WHERE ${client.in("thread_id", threadIds)} AND deleted_at IS NULL
        `.pipe(
          Effect.map((rows) => new Map(rows.map((row) => [row.thread_id, row.title]))),
          Effect.orElseSucceed(() => new Map<string, string>()),
        ),
    });

  const sessionThreads = yield* Ref.make(
    new Map<string, { readonly threadId: ThreadId | undefined; readonly attempts: number }>(),
  );
  const namedFor = yield* Ref.make(new Map<string, string>());

  /**
   * Names each live session the app runs after its thread's title, so other agents see what it is
   * for instead of `claude-<folder>`. A title is applied once: a session that later renames itself
   * keeps that name until the thread's title changes again.
   */
  const nameThreadSessions = Effect.fn("Intercom.nameThreadSessions")(function* () {
    if (Option.isNone(sql)) return;
    const reply = yield* broker("GET", "/sessions").pipe(Effect.option);
    if (Option.isNone(reply)) return;
    const live = Broker.list(Broker.record(reply.value).sessions).flatMap((entry) => {
      const session = Broker.session(entry, home);
      return session && session.status !== "offline" ? [session] : [];
    });
    const known = new Map(yield* Ref.get(sessionThreads));
    for (const id of known.keys()) {
      if (!live.some((session) => session.id === id)) known.delete(id);
    }
    for (const session of live) {
      const seen = known.get(session.id);
      if (seen?.threadId !== undefined || (seen?.attempts ?? 0) >= THREAD_LOOKUP_ATTEMPTS) continue;
      known.set(session.id, {
        threadId: yield* threadOf(session.id),
        attempts: (seen?.attempts ?? 0) + 1,
      });
    }
    yield* Ref.set(sessionThreads, known);
    const threadIds = [...known.values()].flatMap((entry) => entry.threadId ?? []);
    if (threadIds.length === 0) return;
    const titles = yield* threadTitles(threadIds);
    const applied = new Map(yield* Ref.get(namedFor));
    for (const id of applied.keys()) {
      if (!known.has(id)) applied.delete(id);
    }
    for (const session of live) {
      const threadId = known.get(session.id)?.threadId;
      const title = threadId === undefined ? undefined : titles.get(threadId);
      if (title === undefined || applied.get(session.id) === title) continue;
      const name = intercomNameForTitle(title);
      if (name === undefined) continue;
      if (!carriesIntercomName(session.name, name)) {
        const renamed = yield* broker("POST", "/sessions", { id: session.id, name }).pipe(
          Effect.option,
        );
        if (Option.isNone(renamed)) continue;
        yield* poke;
      }
      applied.set(session.id, title);
    }
    yield* Ref.set(namedFor, applied);
  });

  yield* nameThreadSessions().pipe(
    Effect.ignore,
    Effect.repeat(Schedule.spaced(NAMING_INTERVAL)),
    Effect.forkScoped,
  );

  const getSession = Effect.fn("Intercom.getSession")(function* (input: IntercomSessionInput) {
    const reply = Broker.record(
      yield* broker(
        "GET",
        `/sessions/${encodeURIComponent(input.session)}?lines=${TRANSCRIPT_LINES}`,
      ).pipe(Effect.mapError(failure("read"))),
    );
    const session = Broker.session(reply.session, home);
    if (!session) {
      return yield* new IntercomError({
        operation: "read",
        reason: "not-found",
        detail: `No session matches "${input.session}".`,
      });
    }
    const lastMessage = Broker.text(Broker.record(reply.session).lastMessage);
    const transcriptError = Broker.text(reply.transcriptError);
    const threadId = yield* threadOf(session.id);
    return {
      session,
      recent: Broker.activities(Broker.record(reply.session).recent),
      transcript: Broker.transcript(reply.transcript),
      unread: typeof reply.unread === "number" ? reply.unread : 0,
      ...(lastMessage ? { lastMessage } : {}),
      ...(transcriptError ? { transcriptError } : {}),
      ...(threadId ? { threadId } : {}),
    } satisfies IntercomSessionDetail;
  });

  const send = Effect.fn("Intercom.send")(function* (input: IntercomSendInput) {
    // Agents address the person as "user"; registering keeps that name resolvable for replies.
    yield* broker("POST", "/sessions", {
      id: Broker.HUMAN_ID,
      kind: "human",
      name: "user",
      cwd: home,
    }).pipe(Effect.mapError(failure("send")));
    const reply = Broker.record(
      yield* broker("POST", "/messages", {
        from: Broker.HUMAN_ID,
        to: input.to,
        text: input.text,
      }).pipe(Effect.mapError(failure("send"))),
    );
    yield* poke;
    const recipient = Broker.record(reply.recipient);
    return {
      recipientName: Broker.text(recipient.name) ?? input.to,
      recipientStatus: Broker.text(recipient.status) ?? "idle",
    };
  });

  const markRead = Effect.fn("Intercom.markRead")(function* () {
    yield* broker("GET", `/inbox/${Broker.HUMAN_ID}`).pipe(Effect.mapError(failure("inbox")));
    yield* poke;
  });

  const setStep = (component: IntercomComponentId, patch: Partial<IntercomJobStep>) =>
    Ref.update(job, (current) =>
      current === undefined
        ? current
        : {
            ...current,
            steps: current.steps.map((step) =>
              step.component === component ? { ...step, ...patch } : step,
            ),
          },
    ).pipe(Effect.andThen(poke));

  const runJob = Effect.fn("Intercom.runJob")(function* (
    kind: IntercomJob["kind"],
    wanted: (component: IntercomComponent) => boolean,
  ) {
    const operation = kind === "install" ? "install" : "remove";
    const order = kind === "install" ? INSTALL_ORDER : REMOVE_ORDER;
    const before = yield* detect();
    const targets = order.filter((id) => before.components.some((c) => c.id === id && wanted(c)));
    const claimed = yield* Ref.modify(job, (current) =>
      current?.running
        ? [false, current]
        : [
            true,
            {
              kind,
              running: true,
              steps: targets.map((component) => ({ component, status: "pending" as const })),
            },
          ],
    );
    if (!claimed) {
      return yield* new IntercomError({
        operation,
        reason: "busy",
        detail: "Another intercom install or removal is still running.",
      });
    }
    yield* poke;
    yield* Effect.gen(function* () {
      for (const component of targets) {
        yield* setStep(component, { status: "running" });
        const found = yield* detect();
        const commands =
          kind === "install" ? installCommands(component, found) : removeCommands(component, found);
        let failed: { readonly command: string; readonly detail: string } | undefined;
        for (const [index, command] of commands.entries()) {
          if (command.fallback) continue;
          let result = yield* run(command);
          const fallback = commands[index + 1];
          if (!result.ok && fallback?.fallback) {
            const second = yield* run(fallback);
            result = second.ok
              ? second
              : { ok: false, output: `${result.output}\n\n${second.output}`.trim() };
          }
          if (result.ok) continue;
          failed ??= {
            command: [command.command, ...command.args].join(" "),
            detail: result.output.slice(-1500),
          };
          // An install stops at its first failure; a removal carries on and removes what it can.
          if (kind === "install") break;
        }
        const isInstalled = installed(yield* detect(), component);
        const succeeded = kind === "install" ? isInstalled && !failed : !isInstalled;
        yield* setStep(
          component,
          succeeded
            ? { status: "done" }
            : {
                status: "failed",
                ...(failed ? { command: failed.command, detail: failed.detail } : {}),
              },
        );
      }
      if (kind === "install") yield* ensureBroker;
    }).pipe(
      Effect.ensuring(
        Ref.update(job, (current) => (current ? { ...current, running: false } : current)).pipe(
          Effect.andThen(poke),
        ),
      ),
    );
    return yield* snapshot({});
  });

  const install = (input: IntercomInstallInput) =>
    runJob(
      "install",
      (component) =>
        component.available &&
        (input.components.length === 0 || input.components.includes(component.id)),
    );

  const changes = (input: IntercomSubscribeInput) =>
    Stream.unwrap(
      ensureBroker.pipe(
        Effect.as(
          Stream.merge(Stream.tick(POLL_INTERVAL), Stream.fromPubSub(pokes)).pipe(
            Stream.mapEffect(() => snapshot(input)),
            Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
          ),
        ),
      ),
    );

  return Intercom.of({
    snapshot,
    changes,
    getSession,
    send,
    markRead: markRead(),
    install,
    remove: runJob("remove", (component) => component.installed),
  });
});

export const layer = Layer.effect(Intercom, make);
