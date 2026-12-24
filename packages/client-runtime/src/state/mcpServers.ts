import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

/**
 * The MCP servers page per environment: one query lists every server in each agent tool's config,
 * and every change refreshes it. A check is a command, not a query: it starts the server's command
 * or calls its URL on the server's machine, so it runs only when someone asks.
 */
export function createMcpServersEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const commandScheduler = createAtomCommandScheduler();
  const inventory = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:mcp-servers:inventory",
    tag: WS_METHODS.mcpServersList,
  });
  const refresh = (environmentId: Parameters<typeof inventory>[0]["environmentId"]) =>
    inventory({ environmentId, input: {} });
  // Each change plans against the files as the last one left them.
  const serialPerEnvironment = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  const refreshAfter = {
    onSettled: (
      target: { readonly environmentId: Parameters<typeof refresh>[0] },
      registry: { refresh: (atom: ReturnType<typeof refresh>) => void },
    ) => Effect.sync(() => registry.refresh(refresh(target.environmentId))),
  };
  return {
    inventory,
    preview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:preview",
      tag: WS_METHODS.mcpServersPreview,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
    }),
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:apply",
      tag: WS_METHODS.mcpServersApply,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      ...refreshAfter,
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:undo",
      tag: WS_METHODS.mcpServersUndo,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      ...refreshAfter,
    }),
    // Checks of different servers run side by side; they change nothing.
    check: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:check",
      tag: WS_METHODS.mcpServersCheck,
    }),
  };
}
