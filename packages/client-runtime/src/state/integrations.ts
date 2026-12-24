import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

/**
 * An environment's integrations. The subscriptions carry everything that changes by itself (where
 * each integration stands, its inbox, a view's items), so commands refresh nothing: the server
 * pushes again as soon as one of them lands.
 */
export function createIntegrationEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  // One install or setup per integration; the server refuses a second one anyway.
  const serialPerIntegration = {
    mode: "serial" as const,
    key: ({
      environmentId,
      input,
    }: {
      readonly environmentId: string;
      readonly input: { readonly integration: string };
    }) => `${environmentId} ${input.integration}`,
  };
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:integrations:snapshot",
      tag: WS_METHODS.integrationsSubscribe,
    }),
    view: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:integrations:view",
      tag: WS_METHODS.integrationsSubscribeView,
    }),
    // An open item's history grows while it works and nothing announces it, so it is read again
    // on an interval.
    item: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:integrations:item",
      tag: WS_METHODS.integrationsGetItem,
      refreshIntervalMs: 3_000,
    }),
    frame: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:integrations:frame",
      tag: WS_METHODS.integrationsGetFrame,
    }),
    runRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:integrations:run-read",
      tag: WS_METHODS.integrationsRunRead,
    }),
    runOperate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:integrations:run-operate",
      tag: WS_METHODS.integrationsRunOperate,
    }),
    runManage: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:integrations:run-manage",
      tag: WS_METHODS.integrationsRunManage,
      scheduler,
      concurrency: serialPerIntegration,
    }),
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:integrations:install",
      tag: WS_METHODS.integrationsInstall,
      scheduler,
      concurrency: serialPerIntegration,
    }),
  };
}
