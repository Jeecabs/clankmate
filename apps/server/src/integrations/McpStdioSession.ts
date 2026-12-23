/**
 * One MCP server running as a child process, spoken to over its stdio: a JSON-RPC message per
 * line. The server's own MCP endpoint and the peer client both speak HTTP; this is the stdio
 * side, which integrations use because any program can do it.
 */
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

const PROTOCOL_VERSION = "2025-06-18";
const STDERR_TAIL_CHARS = 2_000;
// An integration that floods changes must not grow a queue; one pending signal says it all.
const NOTIFICATION_BUFFER = 32;

export class McpStdioError extends Schema.TaggedError<McpStdioError>()("McpStdioError", {
  reason: Schema.Literals(["spawn-failed", "closed", "timed-out", "rpc-error"]),
  method: Schema.optional(Schema.String),
  /** The JSON-RPC error code, for `rpc-error`. */
  code: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.method === undefined
      ? `The MCP process failed (${this.reason}).`
      : `MCP ${this.method} failed (${this.reason}).`;
  }
}

export interface McpServerInfo {
  readonly name?: string;
  readonly version?: string;
}

export interface McpStdioSession {
  readonly pid: number;
  /** The MCP handshake, to run before any other request. Answers the server's `serverInfo`. */
  readonly initialize: Effect.Effect<McpServerInfo, McpStdioError>;
  /** Interrupting it, or running out of time, tells the process to stop that work. */
  readonly request: (
    method: string,
    params: unknown,
    timeout: Duration.Input,
  ) => Effect.Effect<unknown, McpStdioError>;
  /** The method of each notification the process sends. */
  readonly notifications: Stream.Stream<string>;
  /** Completes when the process's output ends, which is when it has exited or closed stdout. */
  readonly closed: Effect.Effect<void>;
  /** The end of what the process wrote to stderr, for saying why it stopped. */
  readonly stderrTail: Effect.Effect<string>;
}

export interface McpStdioOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
  /**
   * Answers a request the process sends this side. Undefined means the method is unknown, which
   * the process is told.
   */
  readonly handleRequest: (method: string, params: unknown) => Effect.Effect<unknown | undefined>;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const encoder = new TextEncoder();
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Starts the process, which lives as long as the scope. Nothing is said to it until `initialize`. */
export const open = Effect.fn("McpStdioSession.open")(function* (options: McpStdioOptions) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const spawnCommand = yield* resolveSpawnCommand(options.command, options.args, {
    env: options.env,
  });
  const spawnFailed = (cause: unknown) => new McpStdioError({ reason: "spawn-failed", cause });
  const child = yield* spawner
    .spawn(
      ChildProcess.make(spawnCommand.command, spawnCommand.args, {
        env: options.env,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        shell: spawnCommand.shell,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        forceKillAfter: Duration.seconds(2),
      }),
    )
    .pipe(
      Effect.mapError(spawnFailed),
      Effect.catchDefect((cause) => Effect.fail(spawnFailed(cause))),
    );

  const pending = new Map<number, Deferred.Deferred<unknown, McpStdioError>>();
  let nextId = 0;
  const outgoing = yield* Queue.unbounded<string>();
  const notifications = yield* Queue.sliding<string>(NOTIFICATION_BUFFER);
  const closed = yield* Deferred.make<void>();
  const stderr = yield* Ref.make("");

  const send = (message: unknown) => Queue.offer(outgoing, `${JSON.stringify(message)}\n`);

  const answer = Effect.fnUntraced(function* (id: unknown, method: string, params: unknown) {
    const result = yield* options.handleRequest(method, params);
    yield* send(
      result === undefined
        ? { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } }
        : { jsonrpc: "2.0", id, result },
    );
  });

  // Per-line work shares the read loop's span.
  const handleLine = Effect.fnUntraced(function* (line: string) {
    if (line.trim().length === 0) return;
    const message = record(Option.getOrUndefined(decodeJson(line)));
    const method = typeof message.method === "string" ? message.method : undefined;
    if (method !== undefined) {
      if (message.id === undefined) yield* Queue.offer(notifications, method);
      else yield* Effect.forkScoped(answer(message.id, method, message.params));
      return;
    }
    const waiting = typeof message.id === "number" ? pending.get(message.id) : undefined;
    if (waiting === undefined) return;
    if (message.error === undefined) {
      yield* Deferred.succeed(waiting, message.result);
      return;
    }
    const code = record(message.error).code;
    yield* Deferred.fail(
      waiting,
      new McpStdioError({
        reason: "rpc-error",
        ...(typeof code === "number" ? { code } : {}),
        cause: message.error,
      }),
    );
  });

  yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      Ref.update(stderr, (current) => `${current}${chunk}`.slice(-STDERR_TAIL_CHARS)),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach(handleLine),
    Effect.ignore,
    Effect.ensuring(
      Effect.gen(function* () {
        for (const waiting of pending.values()) {
          yield* Deferred.fail(waiting, new McpStdioError({ reason: "closed" }));
        }
        pending.clear();
        yield* Deferred.succeed(closed, undefined);
      }),
    ),
    Effect.forkScoped,
  );

  yield* Stream.fromQueue(outgoing).pipe(
    Stream.map((line) => encoder.encode(line)),
    Stream.run(child.stdin as Sink.Sink<void, Uint8Array, never, unknown>),
    // Writing to a process that already exited fails; the read loop reports the exit.
    Effect.ignoreCause,
    Effect.forkScoped,
  );

  const request: McpStdioSession["request"] = Effect.fn("McpStdioSession.request")(
    function* (method, params, timeout) {
      yield* Effect.annotateCurrentSpan("mcp.method", method);
      if (yield* Deferred.isDone(closed)) {
        return yield* new McpStdioError({ reason: "closed", method });
      }
      const id = ++nextId;
      const reply = yield* Deferred.make<unknown, McpStdioError>();
      pending.set(id, reply);
      yield* send({ jsonrpc: "2.0", id, method, params });
      // MCP forbids cancelling the handshake.
      const cancel =
        method === "initialize"
          ? Effect.void
          : send({
              jsonrpc: "2.0",
              method: "notifications/cancelled",
              params: { requestId: id },
            });
      return yield* Deferred.await(reply).pipe(
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () =>
            cancel.pipe(
              Effect.andThen(Effect.fail(new McpStdioError({ reason: "timed-out", method }))),
            ),
        }),
        Effect.onInterrupt(() => cancel),
        Effect.mapError((error) =>
          error.method === undefined ? new McpStdioError({ ...error, method }) : error,
        ),
        Effect.ensuring(Effect.sync(() => pending.delete(id))),
      );
    },
  );

  const initialize = Effect.gen(function* () {
    const initialized = record(
      yield* request(
        "initialize",
        {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "t3-code", version: "0.0.0" },
        },
        Duration.seconds(20),
      ),
    );
    yield* send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const { name, version } = record(initialized.serverInfo);
    return {
      ...(typeof name === "string" ? { name: name.slice(0, 200) } : {}),
      ...(typeof version === "string" ? { version: version.slice(0, 40) } : {}),
    };
  });

  return {
    pid: Number(child.pid),
    initialize,
    request,
    notifications: Stream.fromQueue(notifications),
    closed: Deferred.await(closed),
    stderrTail: Ref.get(stderr),
  } satisfies McpStdioSession;
});
