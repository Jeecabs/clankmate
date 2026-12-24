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
 * The skills manager per environment: one query lists every skill and what each agent tool loads,
 * and every change refreshes it. Previews are commands, not queries, because planning an install
 * fetches a git URL on the server and needs the same grant as applying.
 */
export function createSkillsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const commandScheduler = createAtomCommandScheduler();
  const inventory = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:skills:inventory",
    tag: WS_METHODS.skillsList,
  });
  const file = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:skills:file",
    tag: WS_METHODS.skillsReadFile,
  });
  const refresh = (environmentId: Parameters<typeof inventory>[0]["environmentId"]) =>
    inventory({ environmentId, input: {} });
  // Each change plans against the folders as the last one left them.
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
    file,
    preview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:preview",
      tag: WS_METHODS.skillsPreview,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
    }),
    inspectSource: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:inspect-source",
      tag: WS_METHODS.skillsInspectSource,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
    }),
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:apply",
      tag: WS_METHODS.skillsApply,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      ...refreshAfter,
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:undo",
      tag: WS_METHODS.skillsUndo,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      ...refreshAfter,
    }),
  };
}
