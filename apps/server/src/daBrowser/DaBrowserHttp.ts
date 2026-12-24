// /mcp/da-browser: stateless Streamable HTTP MCP endpoint backed by per-thread da-browser
// host workers. Authenticates with the thread's own T3 MCP bearer token (same as /mcp and
// /mcp/up/*) and rejects browser Origins per the MCP spec.
import { DA_BROWSER_HTTP_PATH } from "@t3tools/contracts/daBrowser";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as HostedMcp from "../mcp/hostedMcp.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DaBrowser from "./DaBrowser.ts";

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

  const browserAccessAllowed = Effect.fnUntraced(function* (projectId: ProjectId | null) {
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
    const { threadId } = yield* HostedMcp.authenticateHostedMcp(registry);

    // Refuse when da-browser is turned off or this thread's settings withhold browser access.
    if (!(yield* daBrowser.isEnabled)) return yield* HostedMcp.refuseHostedMcp(404);
    const threadContext = yield* resolveThreadContext(threadId);
    if (!(yield* browserAccessAllowed(threadContext.projectId))) {
      return yield* HostedMcp.refuseHostedMcp(404);
    }

    const message = yield* HostedMcp.readHostedMcpMessage();
    // Notifications (such as `notifications/initialized`) carry no id and receive 202.
    if (message.id === undefined || message.id === null) {
      return HttpServerResponse.empty({ status: 202 });
    }

    const reply = yield* daBrowser
      .handleMcpRequest({
        threadId,
        cwd: threadContext.cwd,
        method: message.method,
        ...(message.params === undefined ? {} : { params: message.params }),
      })
      .pipe(
        Effect.catch((error) =>
          Effect.succeed<HostedMcp.HostedMcpReply>({
            error: {
              code: error.reason === "not-installed" ? -32001 : -32603,
              message: error.message,
            },
          }),
        ),
      );
    return HostedMcp.hostedMcpReply(message.id, reply);
  });
});

export const layer = HostedMcp.layerHostedMcpRoute(DA_BROWSER_HTTP_PATH, makeHandler);
