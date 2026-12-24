/**
 * Runs batchbox for the threads that have it: one process per agent session, started by the
 * session's first request and ended with the session. Agents reach it at `/mcp/batchbox`.
 */
import {
  BATCHBOX_HTTP_PATH,
  BATCHBOX_NAME,
  type BatchboxError,
  type BatchboxSavings,
  type BatchboxSavingsInput,
  type BatchboxStatus,
} from "@t3tools/contracts/batchbox";
import {
  type McpStdioTransport,
  mcpServerVariableRecord,
  type ResolvedMcpServer,
} from "@t3tools/contracts/agentTools";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import { runtimePolicyEnvironment } from "@t3tools/provider-core/server/ProviderAdapter";
import { AgentScope, trackAgentProcess } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import packageJson from "../../package.json" with { type: "json" };
import * as McpStdioSession from "../integrations/McpStdioSession.ts";
import * as HostedMcp from "../mcp/hostedMcp.ts";
import { agentTools, resolveAgentTools } from "../mcp/resolveAgentTools.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import { AGENT_THREAD_ENV } from "../preview/PortScanner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeSavings } from "./savings.ts";
import { LIST_CALLS_META, makeScriptLog, readScriptResult, type ScriptLog } from "./scripts.ts";
import { makeSetup, runsBatchbox } from "./setup.ts";

const SCRIPT_TIMEOUT = Duration.minutes(60);
/** Past `SCRIPT_TIMEOUT`, so the agent hears why its script ended. */
const AGENT_TIMEOUT = Duration.minutes(65);
const DESCRIBE_TIMEOUT = Duration.seconds(20);

const REQUEST_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "clankmate", version: packageJson.version },
  // Without `roots`, a script works in the folder its process started in.
  "io.modelcontextprotocol/clientCapabilities": {},
} as const;

export interface BatchboxServer extends ResolvedMcpServer {
  readonly transport: McpStdioTransport;
}

const isBatchboxServer = (server: ResolvedMcpServer): server is BatchboxServer =>
  runsBatchbox(server.transport);

/** Splits batchbox from a thread's other tools, for Clankmate to run instead of the agent. */
export function takeBatchbox(tools: McpProviderSessionTools): {
  readonly batchbox: BatchboxServer | undefined;
  readonly tools: McpProviderSessionTools;
} {
  const batchbox = tools.servers.find(isBatchboxServer);
  if (batchbox === undefined) return { batchbox, tools };
  return {
    batchbox,
    tools: agentTools(
      tools.servers.filter((server) => server !== batchbox),
      tools.disabledSkills,
      tools.disabledAgentMcpServers,
    ),
  };
}

export interface BatchboxCall {
  readonly credentialId: string;
  /** Tells a session's clients apart, since each numbers its requests from the start. */
  readonly client: string | undefined;
  readonly requestId: HostedMcp.JsonRpcId;
}

export class Batchbox extends Context.Service<
  Batchbox,
  {
    readonly status: Effect.Effect<BatchboxStatus, BatchboxError>;
    readonly install: Effect.Effect<BatchboxStatus, BatchboxError>;
    readonly savings: (
      input: BatchboxSavingsInput,
    ) => Effect.Effect<BatchboxSavings, BatchboxError>;
    /** The session's tools with batchbox served from here, if its thread may run scripts. */
    readonly serve: (input: {
      readonly batchbox: BatchboxServer;
      readonly tools: McpProviderSessionTools;
      readonly credential: HostedMcp.HostedMcpCredential;
      readonly threadId: ThreadId;
      readonly providerInstanceId: ProviderInstanceId;
    }) => Effect.Effect<McpProviderSessionTools>;
    /** batchbox's own answer about itself or its tool. */
    readonly describe: (
      credentialId: string,
      method: "server/discover" | "tools/list",
    ) => Effect.Effect<HostedMcp.HostedMcpReply>;
    /** Runs a `tools/call`. Interrupting it stops the script. */
    readonly runScript: (
      call: BatchboxCall & { readonly params: unknown },
    ) => Effect.Effect<HostedMcp.HostedMcpReply>;
    readonly stopScript: (call: BatchboxCall) => Effect.Effect<void>;
    readonly stopThreadScripts: (threadId: ThreadId) => Effect.Effect<void>;
    readonly endSession: (credentialId: string) => Effect.Effect<void>;
    readonly endThreadSessions: (threadId: ThreadId) => Effect.Effect<void>;
    readonly describeRow: ScriptLog["describeRow"];
  }
>()("t3/batchbox/Batchbox") {}

interface Launch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

/** The same for two scripts that can share a process. */
const launchKey = (launch: Launch) => JSON.stringify(launch);

interface Worker {
  readonly launchKey: string;
  readonly process: McpStdioSession.McpStdioSession;
  readonly scope: Scope.Closeable;
  requests: number;
}

interface RunningScript extends Omit<BatchboxCall, "credentialId"> {
  readonly stopped: Deferred.Deferred<void>;
}

interface Session {
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  /** Holds every process of the session. */
  readonly scope: Scope.Closeable;
  readonly startLock: Semaphore.Semaphore;
  readonly scripts: Set<RunningScript>;
  /** As settings had it when the session was last prepared. */
  server: BatchboxServer;
  /** The process new requests go to. */
  worker: Worker | undefined;
}

const NO_SESSION: HostedMcp.HostedMcpReply = {
  error: { code: -32001, message: "This session has no batchbox." },
};

/** Told to the agent as the tool's own failure, so the model reads it and can adapt. */
const refuse = (text: string): HostedMcp.HostedMcpReply => ({
  result: { resultType: "complete", content: [{ type: "text", text }], isError: true },
});
const NOT_UNDONE = "Calls that had already run are not undone.";
const STOPPED = refuse(`The script was stopped. ${NOT_UNDONE}`);

const failedScript = Effect.fnUntraced(function* (
  error: McpStdioSession.McpStdioError,
  stderrTail: Effect.Effect<string>,
) {
  if (error.reason === "timed-out") {
    return refuse(
      `The script was stopped after ${Duration.toMinutes(SCRIPT_TIMEOUT)} minutes. ${NOT_UNDONE}`,
    );
  }
  const printed = (yield* stderrTail).trim();
  return refuse(
    "batchbox stopped before the script finished. Some of its calls may have run, so check what " +
      `changed before running it again.${printed === "" ? "" : `\n\n${printed}`}`,
  );
});

const make = Effect.gen(function* () {
  const setup = yield* makeSetup;
  const { carriedBy, savings } = yield* makeSavings;
  const scriptLog = makeScriptLog();
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const agentScope = yield* AgentScope;
  const hostEnvironment = yield* HostProcess.Environment;
  const serviceScope = yield* Effect.scope;
  const context = yield* Effect.context<
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
  >();
  const sessions = new Map<string, Session>();

  /** The thread as it is now: what it may run, and where. It can have changed since the last script. */
  const readThread = Effect.fnUntraced(function* (
    session: Pick<Session, "threadId" | "providerInstanceId">,
  ) {
    const thread = yield* projections.getThread(session.threadId);
    const settings = yield* serverSettings.getSettings;
    const policy = yield* runtimePolicy.resolve({
      thread,
      modelSelection: { ...thread.modelSelection, instanceId: session.providerInstanceId },
    });
    return { thread, settings, policy };
  });
  type ThreadNow = Effect.Success<ReturnType<typeof readThread>>;

  const refusal = (session: Session, { thread, settings, policy }: ThreadNow) => {
    const { servers } = resolveAgentTools(settings, thread.projectId, thread.toolOverrides);
    if (!servers.some((server) => server.name === session.server.name && isBatchboxServer(server)))
      return "batchbox is switched off for this thread, so the script didn't run. Use your other tools.";
    if (policy.interactionMode === "plan")
      return "Scripts can change things, so batchbox doesn't run in plan mode. Use your other tools.";
    if (policy.runtimeMode !== "full-access")
      return "batchbox only runs in threads with full access, so the script didn't run. Use your other tools.";
    return undefined;
  };

  /** What the agent's own shell would start batchbox with. */
  const launchFor = Effect.fnUntraced(function* (
    session: Session,
    { settings, policy }: ThreadNow,
  ) {
    const { command, args, env } = session.server.transport;
    return {
      command: (yield* setup.locate(command)) ?? command,
      args,
      env: {
        ...(yield* mergeProviderInstanceEnvironment(
          settings.providerInstances[session.providerInstanceId]?.environment,
          hostEnvironment,
        )),
        ...runtimePolicyEnvironment(policy),
        ...mcpServerVariableRecord(env),
        [AGENT_THREAD_ENV]: session.threadId,
      },
      ...(policy.cwd === null ? {} : { cwd: policy.cwd }),
    } satisfies Launch;
  });

  /** A process the session has moved on from still finishes the scripts it is running. */
  const closeIfUnused = (session: Session, worker: Worker) =>
    Effect.suspend(() =>
      worker === session.worker || worker.requests > 0
        ? Effect.void
        : Scope.close(worker.scope, Exit.void),
    );

  const startWorker = Effect.fn("Batchbox.startWorker")(function* (
    session: Session,
    launch: Launch,
  ) {
    const scope = yield* Scope.fork(session.scope);
    return yield* Effect.gen(function* () {
      const { command, args, unit } = yield* agentScope.wrap({
        command: launch.command,
        args: launch.args,
        name: BATCHBOX_NAME,
        env: launch.env,
      });
      if (unit !== undefined) yield* Scope.addFinalizer(scope, agentScope.stop(unit));
      const process = yield* McpStdioSession.open({
        ...launch,
        command,
        args,
        handleRequest: () => Effect.undefined,
      }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideContext(context));
      yield* trackAgentProcess(agentScope, scope, process.pid, BATCHBOX_NAME, session.threadId);
      const worker: Worker = { launchKey: launchKey(launch), process, scope, requests: 0 };
      yield* process.closed.pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (session.worker === worker) session.worker = undefined;
            return closeIfUnused(session, worker);
          }),
        ),
        Effect.forkIn(session.scope),
      );
      return worker;
    }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
  });

  /** Starts another process when the thread's folder, environment or batchbox itself changed. */
  const withWorker = <A, E, R>(
    session: Session,
    launch: Launch,
    use: (process: McpStdioSession.McpStdioSession) => Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      session.startLock.withPermits(1)(
        Effect.gen(function* () {
          const previous = session.worker;
          if (previous?.launchKey === launchKey(launch)) {
            previous.requests += 1;
            return previous;
          }
          const worker = yield* startWorker(session, launch);
          worker.requests += 1;
          session.worker = worker;
          if (previous !== undefined) yield* closeIfUnused(session, previous);
          return worker;
        }),
      ),
      (worker) => use(worker.process),
      (worker) =>
        Effect.suspend(() => {
          worker.requests -= 1;
          return closeIfUnused(session, worker);
        }),
    );

  const serve = Effect.fn("Batchbox.serve")(function* (
    input: Parameters<Batchbox["Service"]["serve"]>[0],
  ): Effect.fn.Return<McpProviderSessionTools> {
    const { batchbox, credential, threadId, providerInstanceId } = input;
    // An agent already running with batchbox keeps it, and hears why each script is refused.
    const known = sessions.get(credential.providerSessionId);
    if (known !== undefined) known.server = batchbox;
    const runtimeMode = yield* readThread(input).pipe(
      Effect.map(({ policy }) => policy.runtimeMode),
      Effect.catch((cause) =>
        Effect.logWarning("Could not read the thread's mode; withholding batchbox.", {
          threadId,
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    if (runtimeMode !== "full-access") return input.tools;
    if (known === undefined) {
      sessions.set(credential.providerSessionId, {
        threadId,
        providerInstanceId,
        scope: yield* Scope.fork(serviceScope),
        startLock: yield* Semaphore.make(1),
        scripts: new Set(),
        server: batchbox,
        worker: undefined,
      });
    }
    return HostedMcp.withHostedMcpServer(
      input.tools,
      {
        name: batchbox.name,
        path: BATCHBOX_HTTP_PATH,
        toolTimeoutMs: Duration.toMillis(AGENT_TIMEOUT),
      },
      credential,
    );
  });

  const describe = Effect.fn("Batchbox.describe")(
    function* (credentialId: string, method: "server/discover" | "tools/list") {
      const session = sessions.get(credentialId);
      if (session === undefined) return NO_SESSION;
      if (method === "tools/list") yield* carriedBy(session.threadId);
      const launch = yield* launchFor(session, yield* readThread(session));
      return yield* withWorker(session, launch, (process) =>
        process
          .request(method, { _meta: REQUEST_META }, DESCRIBE_TIMEOUT)
          .pipe(HostedMcp.asHostedMcpReply),
      );
    },
    Effect.catch((cause) =>
      Effect.logWarning("Could not describe batchbox to an agent.", { cause }).pipe(
        Effect.as<HostedMcp.HostedMcpReply>({
          error: { code: -32603, message: "batchbox didn't start." },
        }),
      ),
    ),
  );

  const run = Effect.fnUntraced(
    function* (session: Session, params: unknown) {
      const now = yield* readThread(session);
      const refused = refusal(session, now);
      if (refused !== undefined) return refuse(refused);
      const request = Predicate.isObject(params) ? params : {};
      const input = Predicate.isObject(request.arguments) ? request.arguments : {};
      const code = typeof input.code === "string" ? input.code : "";
      const reply = yield* withWorker(session, yield* launchFor(session, now), (process) =>
        process
          .request(
            "tools/call",
            { ...request, _meta: { ...REQUEST_META, ...LIST_CALLS_META } },
            SCRIPT_TIMEOUT,
          )
          .pipe(
            HostedMcp.asHostedMcpReply,
            // Never run again: a script's earlier calls have already happened.
            Effect.catch((error) => failedScript(error, process.stderrTail)),
          ),
      );
      if (!("result" in reply)) return reply;
      const { result, script } = readScriptResult({ code, result: reply.result });
      scriptLog.finished({ threadId: session.threadId, code, script });
      return { result };
    },
    Effect.catch((cause) =>
      Effect.logWarning("Could not start a batchbox script.", { cause }).pipe(
        Effect.as(
          refuse(
            "batchbox couldn't start, so the script didn't run. Use your other tools, and tell the " +
              "user to check batchbox in Settings → Tools.",
          ),
        ),
      ),
    ),
  );

  const runScript = Effect.fn("Batchbox.runScript")(function* ({
    credentialId,
    client,
    requestId,
    params,
  }: BatchboxCall & { readonly params: unknown }): Effect.fn.Return<HostedMcp.HostedMcpReply> {
    const session = sessions.get(credentialId);
    if (session === undefined) return NO_SESSION;
    const running: RunningScript = { client, requestId, stopped: yield* Deferred.make<void>() };
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => session.scripts.add(running)),
      () =>
        Effect.raceFirst(
          run(session, params),
          Deferred.await(running.stopped).pipe(Effect.as(STOPPED)),
        ),
      () => Effect.sync(() => session.scripts.delete(running)),
    );
  });

  const stopWhere = (session: Session, matches: (running: RunningScript) => boolean) =>
    Effect.forEach(
      [...session.scripts].filter(matches),
      ({ stopped }) => Deferred.succeed(stopped, undefined),
      { discard: true },
    );

  const stopScript = Effect.fn("Batchbox.stopScript")(function* (call: BatchboxCall) {
    const session = sessions.get(call.credentialId);
    if (session === undefined) return;
    yield* stopWhere(
      session,
      ({ client, requestId }) => client === call.client && requestId === call.requestId,
    );
  });

  const sessionsOf = (threadId: ThreadId) =>
    [...sessions].filter(([, session]) => session.threadId === threadId);

  const stopThreadScripts = Effect.fn("Batchbox.stopThreadScripts")(function* (threadId: ThreadId) {
    yield* Effect.forEach(sessionsOf(threadId), ([, session]) => stopWhere(session, () => true), {
      discard: true,
    });
  });

  const endSession = Effect.fn("Batchbox.endSession")(function* (credentialId: string) {
    const session = sessions.get(credentialId);
    if (session === undefined) return;
    sessions.delete(credentialId);
    yield* stopWhere(session, () => true);
    yield* Scope.close(session.scope, Exit.void);
  });

  const endThreadSessions = Effect.fn("Batchbox.endThreadSessions")(function* (threadId: ThreadId) {
    yield* Effect.forEach(sessionsOf(threadId), ([credentialId]) => endSession(credentialId), {
      discard: true,
    });
  });

  return Batchbox.of({
    status: setup.status(),
    install: setup.install(),
    savings,
    serve,
    describe,
    runScript,
    stopScript,
    stopThreadScripts,
    endSession,
    endThreadSessions,
    describeRow: scriptLog.describeRow,
  });
});

export const layer = Layer.effect(Batchbox, make);
