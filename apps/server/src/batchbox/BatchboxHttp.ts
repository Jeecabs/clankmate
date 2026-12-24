// /mcp/batchbox: Streamable HTTP MCP endpoint in front of each session's own batchbox process.
// Takes 2026-07-28 requests as they are and answers the handshake that older clients open with.
import { BATCHBOX_HTTP_PATH } from "@t3tools/contracts/batchbox";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { eventStreamResponse } from "../eventStreamResponse.ts";
import * as HostedMcp from "../mcp/hostedMcp.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as Batchbox from "./Batchbox.ts";

const NEWEST_HANDSHAKE_VERSION = "2025-11-25";
const PROGRESS_INTERVAL = Duration.seconds(30);

const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const isRequestId = (value: unknown): value is HostedMcp.JsonRpcId =>
  typeof value === "string" || typeof value === "number";

/** Tells a client that asked for progress that its script is still running. Cursor waits 2 minutes. */
const progressOf = (params: unknown) => {
  const meta = Predicate.isObject(params) ? params._meta : undefined;
  const progressToken = Predicate.isObject(meta) ? meta.progressToken : undefined;
  if (!isRequestId(progressToken)) return Stream.empty;
  return Stream.tick(PROGRESS_INTERVAL).pipe(
    Stream.zipWithIndex,
    Stream.drop(1),
    Stream.map(([, progress]) => ({
      method: "notifications/progress",
      params: { progressToken, progress },
    })),
  );
};

/** Turns batchbox's `server/discover` answer into the `initialize` answer it replaced. */
const initializeResult = (params: unknown, discovered: unknown) => {
  const { supportedVersions, capabilities, instructions, _meta } = Predicate.isObject(discovered)
    ? discovered
    : {};
  const requested = Predicate.isObject(params) ? params.protocolVersion : undefined;
  return {
    protocolVersion:
      Array.isArray(supportedVersions) && supportedVersions.includes(requested)
        ? requested
        : NEWEST_HANDSHAKE_VERSION,
    capabilities,
    instructions,
    serverInfo: Predicate.isObject(_meta) ? _meta["io.modelcontextprotocol/serverInfo"] : undefined,
  };
};

const makeHandler = Effect.gen(function* () {
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  const batchbox = yield* Batchbox.Batchbox;
  let clients = 0;

  return Effect.gen(function* () {
    const { providerSessionId: credentialId } = yield* HostedMcp.authenticateHostedMcp(registry);
    const { id, method, params } = yield* HostedMcp.readHostedMcpMessage();
    const client = (yield* HttpServerRequest.HttpServerRequest).headers["mcp-session-id"];

    if (id === undefined || id === null) {
      const requestId = Predicate.isObject(params) ? params.requestId : undefined;
      if (method === "notifications/cancelled" && isRequestId(requestId)) {
        yield* batchbox.stopScript({ credentialId, client, requestId });
      }
      return HttpServerResponse.empty({ status: 202 });
    }

    switch (method) {
      case "initialize": {
        const reply = yield* batchbox.describe(credentialId, "server/discover");
        return HostedMcp.hostedMcpReply(
          id,
          "result" in reply ? { result: initializeResult(params, reply.result) } : reply,
          // Only tells clients apart: the bearer is what lets one in.
          { "mcp-session-id": `client-${++clients}` },
        );
      }
      case "ping":
        return HostedMcp.hostedMcpReply(id, { result: {} });
      case "server/discover":
      case "tools/list":
        return HostedMcp.hostedMcpReply(id, yield* batchbox.describe(credentialId, method));
      case "tools/call":
        // Streamed so that a client waiting on a long script sees the connection is alive.
        return eventStreamResponse(
          Stream.fromEffect(
            batchbox.runScript({ credentialId, client, requestId: id, params }),
          ).pipe(
            Stream.map((reply) => ({ id, ...reply })),
            Stream.merge(progressOf(params), { haltStrategy: "left" }),
          ),
          (message) => encodeMessage({ jsonrpc: "2.0", ...message }),
        );
      default:
        return HostedMcp.hostedMcpReply(id, {
          error: { code: -32601, message: `Method not found: ${method}` },
        });
    }
  });
});

export const layer = HostedMcp.layerHostedMcpRoute(BATCHBOX_HTTP_PATH, makeHandler);
