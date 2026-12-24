import type { McpServersError } from "@t3tools/contracts/mcpServers";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as McpServers from "../../../mcpServers/McpServers.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { McpServersToolkit } from "./tools.ts";

const failure = (error: McpServersError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "not-found" ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(McpServersToolkit, {
  t3_mcp_servers_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const servers = yield* McpServers.McpServers;
      const inventory = yield* servers.list.pipe(Effect.mapError(failure));
      return {
        tools: inventory.tools.map(({ id, label, configFile, issue }) => ({
          id,
          label,
          configFile,
          ...(issue === undefined ? {} : { issue }),
        })),
        servers: inventory.rows.map((row) => ({
          name: row.name,
          builtIn: row.builtIn,
          ...(row.transport === undefined ? {} : { transport: row.transport }),
          in: inventory.tools.flatMap(({ id }) => {
            const cell = row.cells[id];
            return cell === undefined
              ? []
              : [{ tool: id, state: cell.state, differs: cell.differs }];
          }),
        })),
      };
    }),
  ),
  // A check starts the configured command on this machine, which a read-only caller may not.
  t3_mcp_server_check: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      const servers = yield* McpServers.McpServers;
      return yield* servers.check(input).pipe(Effect.mapError(failure));
    }),
  ),
});
