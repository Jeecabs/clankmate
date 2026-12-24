import {
  McpServerCheckInput,
  McpServerCheckResult,
  McpToolId,
  McpToolIssue,
  McpTransport,
} from "@t3tools/contracts/mcpServers";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpServers from "../../../mcpServers/McpServers.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    McpServers.McpServers,
  ],
};

const McpServersListTool = Tool.make("t3_mcp_servers_list", {
  ...shared,
  description:
    "List the MCP servers configured in each agent tool on this environment, such as Claude Code, Codex and Cursor: how each server starts or where it is reached, and which tools have it on or off. A `builtIn` server is T3 Code's own, added to every session. Secrets are not shown.",
  success: Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        id: McpToolId,
        label: Schema.String,
        configFile: Schema.String,
        issue: Schema.optionalKey(McpToolIssue),
      }),
    ),
    servers: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        builtIn: Schema.Boolean,
        transport: Schema.optionalKey(McpTransport),
        in: Schema.Array(
          Schema.Struct({
            tool: McpToolId,
            state: Schema.Literals(["on", "off"]),
            differs: Schema.Boolean,
          }),
        ),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "List MCP servers")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const McpServerCheckTool = Tool.make("t3_mcp_server_check", {
  ...shared,
  description:
    "Check one server from `t3_mcp_servers_list`: start it or call its URL the way its agent tool would, and report whether it answered, its tools, or why it failed. `tool` picks whose definition to check when they differ. Adding, switching off or removing servers is for a person, on T3 Code's MCP servers settings.",
  parameters: McpServerCheckInput,
  success: McpServerCheckResult,
})
  .annotate(Tool.Title, "Check MCP server")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

export const McpServersToolkit = Toolkit.make(McpServersListTool, McpServerCheckTool);
