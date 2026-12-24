/**
 * Checks one MCP server the way its tool would reach it: starts the stdio command, or calls the
 * URL over streamable HTTP or the older SSE transport, then runs `initialize` and `tools/list`.
 * Everything it reports back has the definition's secrets scrubbed out.
 */
import type { McpServerCheckResult, McpToolId } from "@t3tools/contracts/mcpServers";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as McpStdioSession from "../integrations/McpStdioSession.ts";
import { type Definition, scrub, secretValues } from "./definition.ts";

const PROTOCOL_VERSION = "2025-06-18";
// npx and uvx servers may download a package on their first start.
const STDIO_TIMEOUT = Duration.seconds(30);
const HTTP_TIMEOUT = Duration.seconds(15);
const MAX_TOOLS = 100;
const MAX_PAGES = 5;
const MAX_DESCRIPTION = 300;

type Env = Readonly<Record<string, string | undefined>>;

interface Answered {
  readonly status: "ok";
  readonly serverName?: string;
  readonly serverVersion?: string;
  readonly tools: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
  readonly truncated: boolean;
}

class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", {
  reason: Schema.Literals(["spawn-failed", "exited", "timed-out", "http-error", "protocol-error"]),
  httpStatus: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
  stderrTail: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {}

class NeedsSignIn extends Schema.TaggedError<NeedsSignIn>()("NeedsSignIn", {}) {}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** `${VAR}`, `${VAR:-default}` and `${env:VAR}`, which Claude Code, Cursor and Pi expand. */
function expand(value: string, env: Env): string {
  return value.replace(
    /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (whole, key: string, fallback: string | undefined) => env[key] ?? fallback ?? whole,
  );
}

const expandRecord = (values: Readonly<Record<string, string>>, env: Env) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, expand(value, env)]));

function expandDefinition(definition: Definition, env: Env): Definition {
  if (definition.transport === "stdio") {
    return {
      ...definition,
      command: expand(definition.command, env),
      args: definition.args.map((arg) => expand(arg, env)),
      env: expandRecord(definition.env, env),
    };
  }
  const token =
    definition.bearerTokenEnvVar === undefined ? undefined : env[definition.bearerTokenEnvVar];
  return {
    ...definition,
    url: expand(definition.url, env),
    headers: {
      ...expandRecord(definition.headers, env),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
  };
}

type Request = (
  method: string,
  params: unknown,
) => Effect.Effect<unknown, CheckFailed | NeedsSignIn>;

const listTools = Effect.fn("McpServerCheck.listTools")(function* (request: Request) {
  const tools: Array<{ name: string; description?: string }> = [];
  let cursor: string | undefined;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = record(yield* request("tools/list", cursor === undefined ? {} : { cursor }));
    for (const tool of Array.isArray(result.tools) ? result.tools : []) {
      const { name, description } = record(tool);
      if (typeof name !== "string") continue;
      if (tools.length >= MAX_TOOLS) {
        truncated = true;
        break;
      }
      tools.push({
        name: name.slice(0, 200),
        ...(typeof description === "string"
          ? { description: description.slice(0, MAX_DESCRIPTION) }
          : {}),
      });
    }
    cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
    if (truncated || cursor === undefined) break;
  }
  return { tools, truncated: truncated || cursor !== undefined };
});

const initializeParams = {
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {},
  clientInfo: { name: "t3-code", version: "0.0.0" },
};

const serverInfo = (result: unknown) => {
  const { name, version } = record(record(result).serverInfo);
  return {
    ...(typeof name === "string" ? { serverName: name.slice(0, 200) } : {}),
    ...(typeof version === "string" ? { serverVersion: version.slice(0, 40) } : {}),
  };
};

const rpcFailure = (error: unknown) => {
  const message = record(error).message;
  return new CheckFailed({
    reason: "protocol-error",
    ...(typeof message === "string" ? { detail: message.slice(0, 500) } : {}),
  });
};

const checkStdio = Effect.fn("McpServerCheck.stdio")(function* (
  definition: Extract<Definition, { transport: "stdio" }>,
  env: Env,
) {
  const session = yield* McpStdioSession.open({
    command: definition.command,
    args: definition.args,
    env: { ...env, ...definition.env },
    ...(definition.cwd === undefined ? {} : { cwd: definition.cwd }),
    handleRequest: () => Effect.undefined,
  }).pipe(Effect.mapError((cause) => new CheckFailed({ reason: "spawn-failed", cause })));
  const request: Request = (method, params) =>
    session
      .request(method, params, STDIO_TIMEOUT)
      .pipe(
        Effect.mapError((error) =>
          error.reason === "rpc-error"
            ? rpcFailure(error.cause)
            : new CheckFailed({ reason: error.reason === "timed-out" ? "timed-out" : "exited" }),
        ),
      );
  // A server that exited may still be flushing what it wrote to stderr.
  const withStderr = Effect.fnUntraced(function* (failure: CheckFailed) {
    if (failure.reason === "exited") {
      yield* session.closed.pipe(Effect.timeoutOption(Duration.millis(500)));
    }
    const stderrTail = (yield* session.stderrTail).trim();
    return yield* new CheckFailed({
      reason: failure.reason,
      ...(failure.detail === undefined ? {} : { detail: failure.detail }),
      ...(stderrTail === "" ? {} : { stderrTail }),
    });
  });
  const handshake = Effect.gen(function* () {
    const info = yield* session.initialize.pipe(
      Effect.mapError((error) =>
        error.reason === "rpc-error"
          ? rpcFailure(error.cause)
          : new CheckFailed({ reason: error.reason === "timed-out" ? "timed-out" : "exited" }),
      ),
    );
    const listed = yield* listTools(request);
    return {
      status: "ok" as const,
      ...(info.name === undefined ? {} : { serverName: info.name }),
      ...(info.version === undefined ? {} : { serverVersion: info.version }),
      ...listed,
    };
  }).pipe(
    Effect.timeoutOrElse({
      duration: STDIO_TIMEOUT,
      orElse: () => Effect.fail(new CheckFailed({ reason: "timed-out" })),
    }),
  );
  return yield* handshake.pipe(Effect.catchTags({ CheckFailed: withStderr }));
}, Effect.scoped);

/** One JSON-RPC reply from a streamable HTTP response: JSON, or the event that carries it. */
const replyFrom = Effect.fn("McpServerCheck.replyFrom")(function* (
  response: HttpClientResponse.HttpClientResponse,
  id: number,
): Effect.fn.Return<Record<string, unknown>, HttpClientError.HttpClientError> {
  const contentType = response.headers["content-type"] ?? "";
  if (!contentType.includes("text/event-stream")) {
    return record(Option.getOrUndefined(decodeJson(yield* response.text)));
  }
  let data: Array<string> = [];
  const found = yield* response.stream.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map((line) => {
      if (line.startsWith("data:")) {
        data.push(line.slice(5).trimStart());
        return undefined;
      }
      if (line !== "" || data.length === 0) return undefined;
      const message = record(Option.getOrUndefined(decodeJson(data.join("\n"))));
      data = [];
      return message.id === id ? message : undefined;
    }),
    Stream.filter((message) => message !== undefined),
    Stream.runHead,
  );
  return Option.getOrElse(found, () => ({}));
});

const answer = (message: Record<string, unknown>) =>
  message.error === undefined
    ? Effect.succeed(message.result)
    : Effect.fail(rpcFailure(message.error));

const statusFailure = (response: HttpClientResponse.HttpClientResponse) => {
  const challenge = response.headers["www-authenticate"] ?? "";
  if (response.status === 401 || (response.status === 403 && /bearer/i.test(challenge))) {
    return Effect.fail(new NeedsSignIn());
  }
  return Effect.fail(new CheckFailed({ reason: "http-error", httpStatus: response.status }));
};

const transportFailure = () => new CheckFailed({ reason: "http-error" });

const checkStreamableHttp = Effect.fn("McpServerCheck.streamableHttp")(function* (
  definition: Extract<Definition, { transport: "http" | "sse" }>,
) {
  const client = yield* HttpClient.HttpClient;
  let sessionId: string | undefined;
  let nextId = 0;
  const post = (body: unknown) =>
    client
      .execute(
        HttpClientRequest.post(definition.url).pipe(
          HttpClientRequest.setHeaders({
            ...definition.headers,
            accept: "application/json, text/event-stream",
            ...(sessionId === undefined
              ? {}
              : { "mcp-session-id": sessionId, "mcp-protocol-version": PROTOCOL_VERSION }),
          }),
          HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
        ),
      )
      .pipe(Effect.mapError(transportFailure));
  const request: Request = Effect.fnUntraced(function* (method, params) {
    const id = ++nextId;
    const response = yield* post({ jsonrpc: "2.0", id, method, params });
    if (response.status < 200 || response.status >= 300) return yield* statusFailure(response);
    sessionId ??= response.headers["mcp-session-id"];
    const message = yield* replyFrom(response, id).pipe(Effect.mapError(transportFailure));
    return yield* answer(message);
  });
  const initialized = yield* request("initialize", initializeParams);
  yield* post({ jsonrpc: "2.0", method: "notifications/initialized" }).pipe(Effect.ignore);
  const listed = yield* listTools(request);
  if (sessionId !== undefined) {
    yield* client
      .execute(
        HttpClientRequest.delete(definition.url).pipe(
          HttpClientRequest.setHeaders({ ...definition.headers, "mcp-session-id": sessionId }),
        ),
      )
      .pipe(Effect.ignore);
  }
  return { status: "ok" as const, ...serverInfo(initialized), ...listed };
});

/** The older transport: an event stream names an endpoint to post to and carries the replies. */
const checkSse = Effect.fn("McpServerCheck.sse")(function* (
  definition: Extract<Definition, { transport: "http" | "sse" }>,
) {
  const client = yield* HttpClient.HttpClient;
  const events = yield* client
    .execute(
      HttpClientRequest.get(definition.url).pipe(
        HttpClientRequest.setHeaders({ ...definition.headers, accept: "text/event-stream" }),
      ),
    )
    .pipe(Effect.mapError(transportFailure));
  if (events.status < 200 || events.status >= 300) return yield* statusFailure(events);
  const endpoint = yield* Deferred.make<string>();
  const replies = new Map<number, Deferred.Deferred<Record<string, unknown>>>();
  let event = "message";
  let data: Array<string> = [];
  yield* events.stream.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) => {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      else if (line === "" && data.length > 0) {
        const text = data.join("\n");
        const kind = event;
        data = [];
        event = "message";
        if (kind === "endpoint") return Deferred.succeed(endpoint, text);
        const message = record(Option.getOrUndefined(decodeJson(text)));
        const waiting = typeof message.id === "number" ? replies.get(message.id) : undefined;
        if (waiting) return Deferred.succeed(waiting, message);
      }
      return Effect.void;
    }),
    Effect.ignore,
    Effect.forkScoped,
  );
  const target = new URL(yield* Deferred.await(endpoint), definition.url).toString();
  let nextId = 0;
  const post = (body: unknown) =>
    client
      .execute(
        HttpClientRequest.post(target).pipe(
          HttpClientRequest.setHeaders(definition.headers),
          HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
        ),
      )
      .pipe(Effect.mapError(transportFailure));
  const request: Request = Effect.fnUntraced(function* (method, params) {
    const id = ++nextId;
    const reply = yield* Deferred.make<Record<string, unknown>>();
    replies.set(id, reply);
    const response = yield* post({ jsonrpc: "2.0", id, method, params });
    if (response.status < 200 || response.status >= 300) return yield* statusFailure(response);
    return yield* answer(yield* Deferred.await(reply));
  });
  const initialized = yield* request("initialize", initializeParams);
  yield* post({ jsonrpc: "2.0", method: "notifications/initialized" }).pipe(Effect.ignore);
  const listed = yield* listTools(request);
  return { status: "ok" as const, ...serverInfo(initialized), ...listed };
}, Effect.scoped);

type McpServerCheckServices =
  | HttpClient.HttpClient
  | Effect.Services<ReturnType<typeof McpStdioSession.open>>;

/** Never fails: every way a server can fail to answer is a result. */
export const checkServer = Effect.fn("McpServerCheck.check")(function* (
  tool: McpToolId,
  configured: Definition,
  env: Env,
) {
  const definition = expandDefinition(configured, env);
  const secrets = [...new Set([...secretValues(configured), ...secretValues(definition)])];
  const started = yield* Clock.currentTimeMillis;
  const program: Effect.Effect<Answered, CheckFailed | NeedsSignIn, McpServerCheckServices> =
    definition.transport === "stdio"
      ? checkStdio(definition, env)
      : (definition.transport === "sse"
          ? checkSse(definition)
          : checkStreamableHttp(definition)
        ).pipe(
          Effect.timeoutOrElse({
            duration: HTTP_TIMEOUT,
            orElse: () => Effect.fail(new CheckFailed({ reason: "timed-out" })),
          }),
        );
  const outcome = yield* Effect.scoped(program).pipe(
    Effect.map(
      ({ tools, truncated, ...rest }) =>
        ({
          ...rest,
          tools: tools.map((entry) => ({
            name: entry.name,
            ...(entry.description === undefined
              ? {}
              : { description: scrub(entry.description, secrets) }),
          })),
          truncated,
        }) as const,
    ),
    Effect.catchTags({
      NeedsSignIn: () => Effect.succeed({ status: "needs-sign-in" as const }),
      CheckFailed: (failure) =>
        Effect.succeed({
          status: "failed" as const,
          reason: failure.reason,
          ...(failure.httpStatus === undefined ? {} : { httpStatus: failure.httpStatus }),
          ...(failure.detail === undefined ? {} : { detail: scrub(failure.detail, secrets) }),
          ...(failure.stderrTail === undefined
            ? {}
            : { stderrTail: scrub(failure.stderrTail, secrets) }),
        }),
    }),
  );
  const durationMs = (yield* Clock.currentTimeMillis) - started;
  return { ...outcome, tool, durationMs } satisfies McpServerCheckResult;
});
