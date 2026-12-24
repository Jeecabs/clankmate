/**
 * What the MCP servers Clankmate runs itself have in common: how each joins a session's tools,
 * and how its route checks and reads a request. All of them sign in with the session's own bearer.
 */
import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import type {
  McpProviderSessionConfig,
  McpProviderSessionTools,
} from "@t3tools/provider-core/server/mcpSession";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import type { McpStdioError } from "../integrations/McpStdioSession.ts";
import type { McpSessionRegistryShape } from "./McpSessionRegistry.ts";

export type HostedMcpCredential = Pick<
  McpProviderSessionConfig,
  "providerSessionId" | "endpoint" | "authorizationHeader"
>;

export interface HostedMcpServer {
  readonly name: ResolvedMcpServer["name"];
  readonly path: `/mcp/${string}`;
  readonly toolTimeoutMs: number;
}

/** Adds a hosted server to a session's tools. One the user already has under that name wins. */
export function withHostedMcpServer(
  tools: McpProviderSessionTools,
  server: HostedMcpServer,
  credential: HostedMcpCredential,
): McpProviderSessionTools {
  if (tools.servers.some((existing) => existing.name === server.name)) return tools;
  const hosted: ResolvedMcpServer = {
    name: server.name,
    transport: {
      type: "http",
      url: `${credential.endpoint.replace(/\/mcp\/?$/, "")}${server.path}`,
      headers: [{ name: "Authorization", value: credential.authorizationHeader, sensitive: true }],
    },
    toolTimeoutMs: server.toolTimeoutMs,
  };
  return {
    ...tools,
    servers: [...tools.servers, hosted].toSorted((left, right) =>
      left.name.localeCompare(right.name),
    ),
    // Never the bearer: the credential id is enough to restart a process holding an old one.
    fingerprint: JSON.stringify([
      tools.fingerprint,
      server.name,
      server.path,
      credential.providerSessionId,
    ]),
  };
}

export type HostedMcpReply =
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } };

const MAX_ERROR_CHARS = 2_000;

/** The reply behind a hosted server's process: its own JSON-RPC errors are the agent's to read. */
export const asHostedMcpReply = (
  request: Effect.Effect<unknown, McpStdioError>,
): Effect.Effect<HostedMcpReply, McpStdioError> =>
  request.pipe(
    Effect.map((result): HostedMcpReply => ({ result })),
    Effect.catchIf(
      (error) => error.reason === "rpc-error",
      (error) => {
        const reported = Predicate.isObject(error.cause) ? error.cause.message : undefined;
        return Effect.succeed<HostedMcpReply>({
          error: {
            code: error.code ?? -32603,
            message:
              typeof reported === "string" ? reported.slice(0, MAX_ERROR_CHARS) : error.message,
          },
        });
      },
    ),
  );

const JsonRpcMessage = Schema.Struct({
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
});
export type JsonRpcMessage = typeof JsonRpcMessage.Type;
export type JsonRpcId = string | number;
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRpcMessage));

const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

/** Ends a request early with this response. */
class HostedMcpRefusal {
  readonly _tag = "HostedMcpRefusal";
  readonly response: HttpServerResponse.HttpServerResponse;
  constructor(response: HttpServerResponse.HttpServerResponse) {
    this.response = response;
  }
}

export const refuseHostedMcp = (
  status: number,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<never, HostedMcpRefusal> =>
  Effect.fail(new HostedMcpRefusal(HttpServerResponse.empty({ status, headers })));

/** The session behind the request's bearer. Browsers are turned away first, per the MCP spec. */
export const authenticateHostedMcp = Effect.fnUntraced(function* (
  registry: McpSessionRegistryShape,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.origin !== undefined) return yield* refuseHostedMcp(403);
  const scope = yield* registry.resolve(parseBearerToken(request) ?? "");
  if (scope !== undefined) return scope.thread;
  return yield* Effect.fail(
    new HostedMcpRefusal(
      HttpServerResponse.jsonUnsafe(
        {
          error: "invalid_mcp_credential",
          message: "A valid T3 Code MCP credential is required.",
        },
        {
          status: 401,
          headers: {
            "cache-control": "no-store",
            "www-authenticate": 'Bearer error="invalid_token"',
          },
        },
      ),
    ),
  );
});

// Whatever Content-Length claims.
const readBounded = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return request.stream.pipe(
      Stream.runForEach((chunk) =>
        Effect.suspend(() => {
          size += chunk.byteLength;
          if (size > MAX_REQUEST_BYTES) return refuseHostedMcp(413);
          chunks.push(chunk);
          return Effect.void;
        }),
      ),
      Effect.map(() => Buffer.concat(chunks).toString("utf8")),
    );
  });

/** The request's one JSON-RPC message. A notification has no `id`. */
export const readHostedMcpMessage = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.method === "DELETE") return yield* refuseHostedMcp(204);
  if (request.method !== "POST") return yield* refuseHostedMcp(405, { allow: "POST, DELETE" });
  if (Number(request.headers["content-length"] ?? "0") > MAX_REQUEST_BYTES) {
    return yield* refuseHostedMcp(413);
  }
  const message = decodeMessage(yield* readBounded(request));
  if (Option.isSome(message)) return message.value;
  return yield* Effect.fail(
    new HostedMcpRefusal(
      HttpServerResponse.jsonUnsafe(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        { status: 400, headers: { "cache-control": "no-store" } },
      ),
    ),
  );
});

export const hostedMcpReply = (
  id: JsonRpcId,
  reply: HostedMcpReply,
  headers: Readonly<Record<string, string>> = {},
) =>
  HttpServerResponse.jsonUnsafe(
    { jsonrpc: "2.0", id, ...reply },
    { status: 200, headers: { "cache-control": "no-store", ...headers } },
  );

/** Serves one hosted server's path, answering a refusal with its response. */
export const layerHostedMcpRoute = <E, R, EX, RX>(
  path: `/mcp/${string}`,
  makeHandler: Effect.Effect<
    Effect.Effect<HttpServerResponse.HttpServerResponse, E | HostedMcpRefusal, R>,
    EX,
    RX
  >,
) =>
  Layer.unwrap(
    makeHandler.pipe(
      Effect.map((handler) =>
        HttpRouter.add(
          "*",
          path,
          handler.pipe(
            Effect.catchIf(
              (error): error is HostedMcpRefusal => error instanceof HostedMcpRefusal,
              (refusal) => Effect.succeed(refusal.response),
            ),
          ),
        ),
      ),
    ),
  );
