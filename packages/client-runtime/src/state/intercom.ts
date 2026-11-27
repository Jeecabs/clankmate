import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

/**
 * agent-intercom per environment. The subscription carries everything that changes by itself
 * (setup, sessions, the user's unread mail, install progress), so commands refresh nothing: the
 * server pushes the next snapshot as soon as one of them lands.
 */
export function createIntercomEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  // One install or removal per environment; the server refuses a second one anyway.
  const serialPerEnvironment = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:intercom:snapshot",
      tag: WS_METHODS.intercomSubscribe,
    }),
    // A session's transcript grows while it works and nothing announces it, so the open one is
    // read again on an interval.
    session: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:intercom:session",
      tag: WS_METHODS.intercomGetSession,
      refreshIntervalMs: 3_000,
    }),
    send: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:intercom:send",
      tag: WS_METHODS.intercomSend,
    }),
    markRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:intercom:mark-read",
      tag: WS_METHODS.intercomMarkRead,
    }),
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:intercom:install",
      tag: WS_METHODS.intercomInstall,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:intercom:remove",
      tag: WS_METHODS.intercomRemove,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
  };
}
