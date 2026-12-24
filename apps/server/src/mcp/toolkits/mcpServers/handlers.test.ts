import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { McpServerCheckInput, McpServerInventory } from "@t3tools/contracts/mcpServers";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { McpServers } from "../../../mcpServers/McpServers.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpServersHandlers from "./handlers.ts";
import { McpServersToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:mcp-servers");
const threadId = ThreadId.make("thread:mcp-servers");
const docs = { kind: "http", url: "https://docs.example/mcp", headerKeys: [] } as const;

const INVENTORY = {
  tools: [
    {
      id: "claude",
      label: "Claude Code",
      configFile: "~/.claude.json",
      exists: true,
      canDisable: false,
      transports: ["stdio", "http", "sse"],
    },
    {
      id: "codex",
      label: "Codex",
      configFile: "~/.codex/config.toml",
      exists: true,
      canDisable: true,
      transports: ["stdio", "http"],
    },
  ],
  rows: [
    { name: "t3-code", builtIn: true, cells: {} },
    {
      name: "docs",
      builtIn: false,
      transport: docs,
      cells: {
        codex: {
          state: "off",
          differs: false,
          transport: docs,
          configFile: "~/.codex/config.toml",
        },
      },
    },
  ],
} satisfies McpServerInventory;

const scopeOf = (
  client: McpInvocationContext.McpInvocationContext["Service"]["client"],
): McpInvocationContext.McpInvocationContext["Service"] => ({
  environmentId,
  requestNamespace: "provider:mcp-servers",
  thread:
    client === undefined
      ? {
          threadId,
          providerSessionId: "provider:mcp-servers",
          providerInstanceId: ProviderInstanceId.make("codex"),
        }
      : undefined,
  client,
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
});

const call = <Name extends "t3_mcp_servers_list" | "t3_mcp_server_check">(
  name: Name,
  input: Name extends "t3_mcp_server_check" ? McpServerCheckInput : object,
) =>
  Effect.gen(function* () {
    const toolkit = yield* McpServersToolkit;
    const stream = yield* toolkit.handle(name, input as never);
    const parts = yield* Stream.runCollect(stream);
    return parts.at(-1)?.result;
  });

const provided = (
  scope: McpInvocationContext.McpInvocationContext["Service"],
  checked: Array<McpServerCheckInput>,
) =>
  Effect.provide(
    McpToolAccess.HandlersLayer.layer(McpServersHandlers.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
          }),
          Layer.mock(McpServers)({
            list: Effect.succeed(INVENTORY),
            check: (input) =>
              Effect.sync(() => {
                checked.push(input);
                return { status: "needs-sign-in", tool: "codex", durationMs: 5 } as const;
              }),
          }),
        ),
      ),
    ),
  );

it.effect("lists servers by tool and checks one for a thread", () => {
  const checked: Array<McpServerCheckInput> = [];
  return Effect.gen(function* () {
    expect(yield* call("t3_mcp_servers_list", {})).toEqual({
      tools: [
        { id: "claude", label: "Claude Code", configFile: "~/.claude.json" },
        { id: "codex", label: "Codex", configFile: "~/.codex/config.toml" },
      ],
      servers: [
        { name: "t3-code", builtIn: true, in: [] },
        {
          name: "docs",
          builtIn: false,
          transport: docs,
          in: [{ tool: "codex", state: "off", differs: false }],
        },
      ],
    });
    expect(yield* call("t3_mcp_server_check", { name: "docs" })).toEqual({
      status: "needs-sign-in",
      tool: "codex",
      durationMs: 5,
    });
    expect(checked).toEqual([{ name: "docs" }]);
  }).pipe(provided(scopeOf(undefined), checked));
});

it.effect("lets a read-only client list but not start a server", () => {
  const checked: Array<McpServerCheckInput> = [];
  const client = { access: "read-only" } as NonNullable<
    McpInvocationContext.McpInvocationContext["Service"]["client"]
  >;
  return Effect.gen(function* () {
    expect(yield* call("t3_mcp_servers_list", {})).toMatchObject({ servers: [{}, {}] });
    expect(yield* call("t3_mcp_server_check", { name: "docs" })).toMatchObject({
      code: "capability_denied",
    });
    expect(checked).toEqual([]);
  }).pipe(provided(scopeOf(client), checked));
});
