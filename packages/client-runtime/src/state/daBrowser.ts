import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

/**
 * Clankmate's da browser per environment. The subscription carries status, and every command
 * makes the server push again, so nothing here refreshes by hand. `refresh` re-probes the
 * checkout, agent-browser and the CDP port on demand.
 */
export function createDaBrowserEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  // Config writes and installs land in order; the server refuses a second install anyway.
  const serialPerEnvironment = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:da-browser:status",
      tag: WS_METHODS.daBrowserSubscribe,
    }),
    refresh: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:refresh",
      tag: WS_METHODS.daBrowserStatus,
    }),
    updateConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:update-config",
      tag: WS_METHODS.daBrowserUpdateConfig,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:install",
      tag: WS_METHODS.daBrowserInstall,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
    installAgentBrowser: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:install-agent-browser",
      tag: WS_METHODS.daBrowserInstallAgentBrowser,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
    syncSkills: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:sync-skills",
      tag: WS_METHODS.daBrowserSyncSkills,
    }),
    cleanupSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:da-browser:cleanup-session",
      tag: WS_METHODS.daBrowserCleanupSession,
    }),
  };
}
