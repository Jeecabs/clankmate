// /mcp/da-browser: stateless Streamable HTTP MCP endpoint backed by per-thread da-browser
// host workers. Authenticates with the thread's own T3 MCP bearer token (same as /mcp and
// /mcp/up/*) and rejects browser Origins per the MCP spec.
import { DA_BROWSER_HTTP_PATH, type ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DaBrowser from "./DaBrowser.ts";

const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

class RequestTooLarge {
  readonly _tag = "RequestTooLarge";
}

const JsonRpcRequest = Schema.Struct({
  jsonrpc: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.Unknown),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
});
const decodeJsonRpc = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRpcRequest));

const readBounded = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return request.stream.pipe(
      Stream.runForEach((chunk) =>
        Effect.suspend(() => {
          size += chunk.byteLength;
          if (size > MAX_REQUEST_BYTES) return Effect.fail(new RequestTooLarge());
          chunks.push(chunk);
          return Effect.void;
        }),
      ),
      Effect.map(() => {
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return new TextDecoder().decode(body);
      }),
    );
  });

const makeHandler = Effect.gen(function* () {
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  const daBrowser = yield* DaBrowser.DaBrowser;
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const projections = yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2);
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  const home = yield* HostProcess.HomeDirectory;

  const resolveThreadContext = Effect.fnUntraced(function* (threadId: ThreadId) {
    if (Option.isNone(projections)) return { cwd: home, projectId: null };
    const thread = yield* projections.value
      .getThreadShell(threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (thread === null) return { cwd: home, projectId: null };
    if (thread.worktreePath) return { cwd: thread.worktreePath, projectId: thread.projectId };
    if (Option.isSome(projects)) {
      const project = yield* projects.value
        .getById(thread.projectId)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(project)) {
        return { cwd: project.value.workspaceRoot, projectId: thread.projectId };
      }
    }
    return { cwd: home, projectId: thread.projectId };
  });

  const browserAccessAllowed = Effect.fnUntraced(function* (
    projectId: import("@t3tools/contracts").ProjectId | null,
  ) {
    if (Option.isNone(settingsService)) return true;
    return yield* settingsService.value.getSettings.pipe(
      Effect.map((settings) => {
        if (projectId === null) {
          const overridden = Object.values(settings.projectSettingsOverrides).some(
            (entry) => entry.enableAgentBrowserAccess !== undefined,
          );
          return overridden ? false : settings.enableAgentBrowserAccess;
        }
        return resolveProjectSettings(settings, projectId).settings.enableAgentBrowserAccess;
      }),
      Effect.orElseSucceed(() => false),
    );
  });

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // Refuse cross-origin browser requests before checking credentials (MCP spec).
    if (request.headers.origin !== undefined) return HttpServerResponse.empty({ status: 403 });

    const bearer = parseBearerToken(request) ?? "";
    const scope = yield* registry.resolve(bearer);
    if (scope === undefined) {
      return HttpServerResponse.jsonUnsafe(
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
      );
    }

    // Refuse when da-browser is turned off or this thread's settings withhold browser access.
    if (!(yield* daBrowser.isEnabled)) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const threadContext = yield* resolveThreadContext(scope.thread.threadId);
    if (!(yield* browserAccessAllowed(threadContext.projectId))) {
      return HttpServerResponse.empty({ status: 404 });
    }

    if (request.method === "DELETE") {
      return HttpServerResponse.empty({ status: 204 });
    }
    if (request.method !== "POST") {
      return HttpServerResponse.empty({
        status: 405,
        headers: { allow: "POST, DELETE" },
      });
    }

    const declared = Number(request.headers["content-length"] ?? "0");
    if (declared > MAX_REQUEST_BYTES) return HttpServerResponse.empty({ status: 413 });
    const rawBody = yield* readBounded(request).pipe(
      Effect.asSome,
      Effect.catchTags({ RequestTooLarge: () => Effect.succeedNone }),
    );
    if (Option.isNone(rawBody)) return HttpServerResponse.empty({ status: 413 });

    const parsed = decodeJsonRpc(rawBody.value);
    if (Option.isNone(parsed)) {
      return HttpServerResponse.jsonUnsafe(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }

    const message = parsed.value;
    // Notifications (such as `notifications/initialized`) carry no id and receive 202.
    if (message.id === undefined || message.id === null) {
      return HttpServerResponse.empty({ status: 202 });
    }

    const result = yield* daBrowser
      .handleMcpRequest({
        threadId: scope.thread.threadId,
        cwd: threadContext.cwd,
        method: message.method,
        ...(message.params === undefined ? {} : { params: message.params }),
      })
      .pipe(Effect.result);

    const reply =
      result._tag === "Success"
        ? result.success
        : {
            error: {
              code: result.failure.reason === "not-installed" ? -32001 : -32603,
              message: result.failure.message,
            },
          };
    return HttpServerResponse.jsonUnsafe(
      { jsonrpc: "2.0", id: message.id, ...reply },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  });
});

export const layer = Layer.unwrap(
  makeHandler.pipe(Effect.map((handler) => HttpRouter.add("*", DA_BROWSER_HTTP_PATH, handler))),
);
