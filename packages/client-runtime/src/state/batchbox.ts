import type { BatchboxSavings, BatchboxSavingsWindow } from "@t3tools/contracts/batchbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { ThreadStructureVisibleTurnItem } from "./models.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import { sameData } from "./sameData.ts";

interface UsageSavingsKey {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly window: BatchboxSavingsWindow;
}

/** Null when no thread on any of the machines had batchbox. */
function addSavings(answers: ReadonlyArray<BatchboxSavings>): BatchboxSavings | null {
  const total = (key: keyof BatchboxSavings) =>
    answers.reduce((sum, savings) => sum + savings[key], 0);
  const threads = total("threads");
  if (threads === 0) return null;
  return {
    threads,
    scripts: total("scripts"),
    calls: total("calls"),
    readBytes: total("readBytes"),
    returnedBytes: total("returnedBytes"),
    keptOutTokens: total("keptOutTokens"),
  };
}

/** batchbox per environment: whether it is there, and what its scripts kept out of context. */
export function createBatchboxEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly settingsValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerSettings | null>;
    /** The rows an open thread has loaded, for an app that shows one thread's savings. */
    readonly threadRowsAtom?: (
      ref: ScopedThreadRef,
    ) => Atom.Atom<ReadonlyArray<ThreadStructureVisibleTurnItem>>;
  },
) {
  const serversAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(options.settingsValueAtom(environmentId))?.mcpServers ?? null).pipe(
      Atom.withEquality(sameData),
    ),
  );
  const status = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:batchbox:status",
    tag: WS_METHODS.batchboxStatus,
    refreshTrigger: ({ environmentId }) => serversAtom(environmentId),
  });
  const savings = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:batchbox:savings",
    tag: WS_METHODS.batchboxSavings,
    refreshTrigger: ({ environmentId, input }) => {
      if (!("threadId" in input)) return undefined;
      const rowsAtom = options.threadRowsAtom?.({ environmentId, threadId: input.threadId });
      if (rowsAtom === undefined) return undefined;
      // A thread's savings change when a script ends, and start over with its context.
      return Atom.make(
        (get) =>
          get(rowsAtom).filter(({ item }) =>
            item.type === "compaction" || item.type === "handoff"
              ? item.status === "completed"
              : item.type === "dynamic_tool" && item.script?.totals !== undefined,
          ).length,
      );
    },
  });
  const usageSavingsAtom = Atom.family((key: string) => {
    const { environmentIds, window } = JSON.parse(key) as UsageSavingsKey;
    const answers = environmentIds.map((environmentId) =>
      savings({ environmentId, input: window }),
    );
    return Atom.readable(
      (get) =>
        addSavings(
          answers.flatMap((answer) => AsyncResult.getOrElse(get(answer), () => null) ?? []),
        ),
      (refresh) => {
        for (const answer of answers) refresh(answer);
      },
    ).pipe(Atom.withEquality(sameData), Atom.withLabel(`batchbox:usage-savings:${key}`));
  });
  return {
    status,
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:batchbox:install",
      tag: WS_METHODS.batchboxInstall,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
      // An update leaves settings as they were, so nothing else would ask again.
      onSettled: ({ environmentId }, registry) =>
        Effect.sync(() => registry.refresh(status({ environmentId, input: {} }))),
    }),
    savings,
    /**
     * The savings of every thread on the machines whose usage the Usage page can read. Null while
     * the page hides some agents, since savings aren't told apart by agent.
     */
    usageSavings: ({
      environments,
      hiddenProviders,
      window: { sinceDay, untilDay, timeZone, sinceTime, untilTime },
    }: {
      readonly environments: ReadonlyArray<{
        readonly environmentId: EnvironmentId;
        readonly canReadDiagnostics: boolean;
      }>;
      readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
      readonly window: BatchboxSavingsWindow;
    }) =>
      usageSavingsAtom(
        JSON.stringify({
          environmentIds: environments
            .filter(({ canReadDiagnostics }) => canReadDiagnostics && hiddenProviders.size === 0)
            .map(({ environmentId }) => environmentId)
            .sort(),
          window: { sinceDay, untilDay, timeZone, sinceTime, untilTime },
        } satisfies UsageSavingsKey),
      ),
  };
}
