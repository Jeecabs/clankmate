/**
 * What a batchbox script did: read from the result batchbox gives, and put on the row the agent
 * reports for the call. Agents never pass `_meta` on, so the two are matched by the script itself.
 */
import { BATCHBOX_NAME } from "@t3tools/contracts/batchbox";
import { NonNegativeInt, type ThreadId, type TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ToolScript,
  OrchestrationV2ToolScriptStep,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

type DynamicToolItem = Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }>;

/** Asks batchbox to list a script's calls beside its totals. Versions without it send only totals. */
export const LIST_CALLS_META = { "batchbox/calls": true } as const;

const STATS_KEY = "batchbox/stats";
const CALLS_KEY = "batchbox/calls";
const MAX_STEPS = 200;
const MAX_TARGET_CHARS = 200;
const MAX_SUMMARY_CHARS = 160;
/** A comment that opens a script starts well within this. */
const SUMMARY_SEARCH_CHARS = 4_096;
/** Scripts whose agent never reported a row for them. */
const MAX_UNCLAIMED_SCRIPTS = 200;
/** Finished rows an agent may still report again. */
const MAX_REMEMBERED_ROWS = 100;
/** Antigravity reports only the end of a long argument, behind this marker. */
const CUT_MARKER = "[Earlier output truncated]\n\n";
const KEPT_CODE_END_CHARS = 8_000;

const decodeStats = Schema.decodeUnknownOption(
  Schema.Struct({ calls: NonNegativeInt, failed: NonNegativeInt, readBytes: NonNegativeInt }),
);
const decodeCall = Schema.decodeUnknownOption(
  Schema.Struct({
    tool: Schema.String,
    status: Schema.Literals(["ok", "error", "cancelled"]),
    target: Schema.optionalKey(Schema.String),
    ms: Schema.optionalKey(Schema.Number),
  }),
);

/** The comment a script opens with, on one line. An `@options` line is for batchbox, not people. */
function scriptSummary(code: string): string | undefined {
  const start = code
    .slice(0, SUMMARY_SEARCH_CHARS)
    .replace(/^\s*(?:\/\/\s*@options:[^\n]*(?:\n\s*|$))*/, "");
  const comment =
    /^\/\*([\s\S]*?)\*\//.exec(start)?.[1]?.replace(/^[ \t]*\*+/gm, "") ??
    /^(?:\/\/[^\n]*(?:\n[ \t]*|$))+/.exec(start)?.[0].replace(/^[ \t]*\/\/+/gm, "");
  const line = comment?.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  return line.length <= MAX_SUMMARY_CHARS
    ? line
    : `${graphemePrefix(line, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}

const textBytes = (result: Record<string, unknown>) =>
  (Array.isArray(result.content) ? result.content : []).reduce<number>(
    (total, block) =>
      Predicate.isObject(block) && typeof block.text === "string"
        ? total + Buffer.byteLength(block.text, "utf8")
        : total,
    0,
  );

const scriptSteps = (calls: unknown): ReadonlyArray<OrchestrationV2ToolScriptStep> =>
  (Array.isArray(calls) ? calls.slice(0, MAX_STEPS) : []).flatMap((entry) => {
    const call = Option.getOrUndefined(decodeCall(entry));
    const tool = call?.tool.trim();
    if (call === undefined || !tool) return [];
    const target = graphemePrefix(call.target?.trim() ?? "", MAX_TARGET_CHARS);
    return [
      {
        tool,
        status: call.status,
        ...(target === "" ? {} : { target }),
        ...(call.ms === undefined || call.ms < 0 ? {} : { durationMs: Math.round(call.ms) }),
      },
    ];
  });

/** Reads what a finished script did, and takes the list of its calls out of the agent's result. */
export function readScriptResult(input: { readonly code: string; readonly result: unknown }): {
  readonly result: unknown;
  readonly script: OrchestrationV2ToolScript;
} {
  const summary = scriptSummary(input.code);
  const summarised = summary === undefined ? {} : { summary };
  if (!Predicate.isObject(input.result) || !Predicate.isObject(input.result._meta)) {
    return { result: input.result, script: summarised };
  }
  const { [CALLS_KEY]: calls, ..._meta } = input.result._meta;
  const stats = Option.getOrUndefined(decodeStats(_meta[STATS_KEY]));
  const steps = scriptSteps(calls);
  return {
    result: { ...input.result, _meta },
    script: {
      ...summarised,
      ...(stats === undefined
        ? {}
        : {
            totals: {
              calls: stats.calls,
              failedCalls: stats.failed,
              readBytes: stats.readBytes,
              returnedBytes: textBytes(input.result),
              scriptBytes: Buffer.byteLength(input.code, "utf8"),
            },
          }),
      ...(steps.length === 0 ? {} : { steps }),
    },
  };
}

/** Claude's `mcp__name__batchbox`, OpenCode's `name_batchbox`, and `name.batchbox` elsewhere. */
const isBatchboxTool = (toolName: string | null) =>
  toolName !== null &&
  toolName.toLowerCase().endsWith(BATCHBOX_NAME) &&
  !/[a-z0-9]/i.test(toolName.at(-BATCHBOX_NAME.length - 1) ?? "");

interface FinishedScript {
  readonly threadId: ThreadId;
  readonly codeLength: number;
  readonly codeEnd: string;
  readonly script: OrchestrationV2ToolScript;
}

export interface ScriptLog {
  readonly finished: (input: {
    readonly threadId: ThreadId;
    readonly code: string;
    readonly script: OrchestrationV2ToolScript;
  }) => void;
  /**
   * The row with what its script did, once that is known. `sessionThreadIds` are the threads
   * sharing the agent's session: a subagent's scripts arrive signed in as the main thread.
   */
  readonly describeRow: (
    item: DynamicToolItem,
    sessionThreadIds: ReadonlySet<ThreadId>,
  ) => DynamicToolItem;
}

export const makeScriptLog = (): ScriptLog => {
  const unclaimed: Array<FinishedScript> = [];
  const claimed = new Map<TurnItemId, OrchestrationV2ToolScript>();

  const claim = (code: string, isThread: (threadId: ThreadId) => boolean) => {
    const codeEnd = code.slice(-KEPT_CODE_END_CHARS);
    const cutEnd = code.startsWith(CUT_MARKER) ? code.slice(CUT_MARKER.length) : "";
    // The same script run twice is settled in the order the runs finished.
    const index = unclaimed.findIndex(
      (entry) =>
        isThread(entry.threadId) &&
        ((entry.codeLength === code.length && entry.codeEnd === codeEnd) ||
          (cutEnd !== "" && entry.codeEnd.endsWith(cutEnd))),
    );
    return index === -1 ? undefined : unclaimed.splice(index, 1).at(0)?.script;
  };

  return {
    finished: ({ threadId, code, script }) => {
      unclaimed.push({
        threadId,
        codeLength: code.length,
        // Copied, so its backing storage doesn't keep the whole script.
        codeEnd: Buffer.from(code.slice(-KEPT_CODE_END_CHARS), "utf16le").toString("utf16le"),
        script,
      });
      if (unclaimed.length > MAX_UNCLAIMED_SCRIPTS) unclaimed.shift();
    },
    describeRow: (item, sessionThreadIds) => {
      const known = claimed.get(item.id);
      if (known !== undefined) return { ...item, script: known };
      if (!isBatchboxTool(item.toolName)) return item;
      const input = Predicate.isObject(item.input) ? item.input : {};
      const code = typeof input.code === "string" ? input.code : undefined;
      if (code === undefined) return { ...item, script: {} };
      if (item.status === "completed" || item.status === "failed") {
        const script =
          claim(code, (threadId) => threadId === item.threadId) ??
          claim(code, (threadId) => sessionThreadIds.has(threadId));
        if (script !== undefined) {
          claimed.set(item.id, script);
          for (const id of claimed.keys()) {
            if (claimed.size <= MAX_REMEMBERED_ROWS) break;
            claimed.delete(id);
          }
          return { ...item, script };
        }
      }
      const summary = scriptSummary(code);
      return { ...item, script: summary === undefined ? {} : { summary } };
    },
  };
};
