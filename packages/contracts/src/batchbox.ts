import * as Schema from "effect/Schema";

import { NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { UsageDay } from "./usage.ts";

/**
 * First-class batchbox support. batchbox is one MCP tool that runs a script of tool calls and
 * returns only what the script prints. It stays an ordinary server in Settings → Tools; Clankmate
 * runs it itself for the threads that have it and serves it to their agents here.
 */
export const BATCHBOX_HTTP_PATH = "/mcp/batchbox";
/** The server's name, and the name of its one tool. */
export const BATCHBOX_NAME = "batchbox";

export const BatchboxStatus = Schema.Struct({
  /** False where batchbox has no build, which is Windows. */
  supported: Schema.Boolean,
  /** The copy Settings → Tools runs, else the one an install would find. */
  installed: Schema.optionalKey(
    Schema.Struct({ path: Schema.String, version: Schema.optionalKey(Schema.String) }),
  ),
  /** The version an install fetches. */
  availableVersion: Schema.String,
  /** The installed copy is missing or older than `availableVersion`. */
  outdated: Schema.Boolean,
  /** The name Settings → Tools has it under; absent until it is added. */
  addedAs: Schema.optionalKey(Schema.String),
});
export type BatchboxStatus = typeof BatchboxStatus.Type;

/** The window of a `UsageSummaryInput`: whole days in `timeZone`, or the exact times when set. */
export const BatchboxSavingsWindow = Schema.Struct({
  sinceDay: UsageDay,
  untilDay: UsageDay,
  timeZone: TrimmedNonEmptyString,
  sinceTime: Schema.optional(TrimmedNonEmptyString),
  untilTime: Schema.optional(TrimmedNonEmptyString),
});
export type BatchboxSavingsWindow = typeof BatchboxSavingsWindow.Type;

export const BatchboxSavingsInput = Schema.Union([
  /** One thread, since it last compacted. */
  Schema.Struct({ threadId: ThreadId }),
  /** Every thread on the environment. */
  BatchboxSavingsWindow,
]);
export type BatchboxSavingsInput = typeof BatchboxSavingsInput.Type;

export const BatchboxSavings = Schema.Struct({
  scripts: NonNegativeInt,
  /** Tool calls the scripts made. */
  calls: NonNegativeInt,
  readBytes: NonNegativeInt,
  returnedBytes: NonNegativeInt,
  /** Threads that carried the tool, whether or not they ran a script. */
  threads: NonNegativeInt,
  /** An estimate, less what carrying the tool cost those threads. Negative when that was more. */
  keptOutTokens: Schema.Int,
});
export type BatchboxSavings = typeof BatchboxSavings.Type;

export const BatchboxOperation = Schema.Literals(["status", "install", "savings"]);
export type BatchboxOperation = typeof BatchboxOperation.Type;

export class BatchboxError extends Schema.TaggedError<BatchboxError>()("BatchboxError", {
  operation: BatchboxOperation,
  reason: Schema.Literals(["unsupported", "busy", "install-failed", "failed"]),
  /** The end of what the installer printed. */
  output: Schema.optionalKey(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "unsupported":
        return "batchbox has no Windows version.";
      case "busy":
        return "batchbox is already being installed.";
      case "install-failed":
        return "The batchbox installer failed.";
      case "failed":
        return `batchbox ${this.operation} failed.`;
    }
  }
}
