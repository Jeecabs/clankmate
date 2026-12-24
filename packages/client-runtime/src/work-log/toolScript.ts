import type {
  OrchestrationV2ToolScript,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { mSource, msg, part, plural, select, type M } from "gt-i18n";

/** The script of tool calls a row ran, whichever agent ran it. */
export const toolItemScript = (
  item: OrchestrationV2TurnItem | undefined,
): OrchestrationV2ToolScript | undefined =>
  item?.type === "dynamic_tool" ? item.script : undefined;

/** A script row's sentence. The comment a script opens with names it. */
export function toolScriptPresentation(
  { summary }: OrchestrationV2ToolScript,
  toolStatus: string | undefined,
  resolve: M = mSource,
) {
  const status =
    toolStatus === "completed" ||
    toolStatus === "failed" ||
    toolStatus === "declined" ||
    toolStatus === "stopped"
      ? toolStatus
      : "other";
  return {
    displayName: resolve(
      summary === undefined
        ? msg`${select(
            { status },
            {
              completed: "Ran a script",
              failed: "Script failed",
              declined: "Declined to run a script",
              stopped: "Stopped a script",
              other: "Running a script",
            },
          )}`
        : msg`${select(
            { status },
            {
              completed: part`Ran a script: ${{ summary }}`,
              failed: part`Script failed: ${{ summary }}`,
              declined: part`Declined to run a script: ${{ summary }}`,
              stopped: part`Stopped a script: ${{ summary }}`,
              other: part`Running a script: ${{ summary }}`,
            },
          )}`,
    ),
    action: "script",
    icon: undefined,
  } as const;
}

/** "0.2 KB", "104 KB", "1.5 MB": read at a glance, so never more than one decimal. */
export function formatDataSize(bytes: number, resolve: M = mSource, locale?: string): string {
  const inMegabytes = bytes >= 1_000 * 1_024;
  const amount = bytes / (inMegabytes ? 1_024 * 1_024 : 1_024);
  const size = new Intl.NumberFormat(locale, {
    maximumFractionDigits: amount < 10 ? 1 : 0,
  }).format(bytes === 0 ? 0 : Math.max(amount, 0.1));
  return resolve(inMegabytes ? msg`${{ size }} MB` : msg`${{ size }} KB`);
}

export interface ToolScriptFacts {
  readonly calls: string;
  /** Everything else, for where there is room. */
  readonly more: ReadonlyArray<string>;
}

/** What the script's calls came to, or null until it ends or when its tool didn't say. */
export function toolScriptFacts(
  script: OrchestrationV2ToolScript | undefined,
  resolve: M = mSource,
  locale?: string,
): ToolScriptFacts | null {
  const totals = script?.totals;
  if (totals === undefined) return null;
  const { calls, failedCalls, readBytes, returnedBytes } = totals;
  const count = new Intl.NumberFormat(locale).format;
  return {
    calls: resolve(
      msg`${plural(
        { calls },
        {
          one: part`${{ count: count(calls) }} call`,
          other: part`${{ count: count(calls) }} calls`,
        },
      )}`,
    ),
    more: [
      ...(failedCalls === 0 ? [] : [resolve(msg`${{ count: count(failedCalls) }} failed`)]),
      ...(readBytes === 0
        ? []
        : [resolve(msg`${{ size: formatDataSize(readBytes, resolve, locale) }} read`)]),
      resolve(msg`${{ size: formatDataSize(returnedBytes, resolve, locale) }} returned`),
    ],
  };
}

export interface ToolScriptCall {
  readonly key: string;
  readonly tool: string;
  readonly target: string | undefined;
  /** How long it took, or how it went wrong. */
  readonly outcome: string;
  readonly failed: boolean;
}

/** The calls a script made, for its opened row, and how many more there were than it lists. */
export function toolScriptCalls(
  script: OrchestrationV2ToolScript,
  resolve: M = mSource,
  { locale, limit }: { readonly locale?: string | undefined; readonly limit?: number } = {},
): { readonly calls: ReadonlyArray<ToolScriptCall>; readonly more: string | null } {
  const steps = script.steps ?? [];
  const calls = steps.slice(0, limit).map(({ tool, target, status, durationMs }, index) => ({
    key: String(index),
    tool,
    target,
    outcome:
      status === "error"
        ? resolve(msg("Failed"))
        : status === "cancelled"
          ? resolve(msg("Stopped"))
          : durationMs === undefined
            ? ""
            : formatDuration(durationMs, resolve),
    failed: status === "error",
  }));
  const count = Math.max(steps.length, script.totals?.calls ?? 0) - calls.length;
  return {
    calls,
    more:
      steps.length === 0 || count === 0
        ? null
        : resolve(
            msg`${plural(
              { calls: count },
              {
                one: part`${{ count: new Intl.NumberFormat(locale).format(count) }} more call`,
                other: part`${{ count: new Intl.NumberFormat(locale).format(count) }} more calls`,
              },
            )}`,
          ),
  };
}
