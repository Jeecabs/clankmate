/**
 * What scripts kept out of threads' context, added up from the rows they left and never sent
 * anywhere. Counted carefully: a script stands in for one ordinary command, however much it read,
 * and every thread that carried the tool pays for it.
 */
import {
  BatchboxError,
  type BatchboxSavings,
  type BatchboxSavingsInput,
  type BatchboxSavingsWindow,
} from "@t3tools/contracts/batchbox";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as ServerConfig from "../config.ts";

/** What an average shell command returned, over 4,765 of Claude's in December 2026. */
const ONE_COMMAND_BYTES = 2_200;
/** What the tool's description takes in a thread, on Claude. */
const TOOL_COST_TOKENS = 1_300;
/** Measured on Claude's tool output. Other agents get the usual rule of thumb. */
const bytesPerToken = (driver: string | null) => (driver === "claudeAgent" ? 2.4 : 4);

/** How stale a thread's last use may be on disk, so a busy thread doesn't write on every turn. */
const CARRIED_RESOLUTION_MS = Duration.toMillis(Duration.hours(1));

/** When threads first and last carried the tool. Most never run a script, so no row says so. */
const Carriers = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Struct({ first: Schema.Number, last: Schema.Number })),
);
const decodeCarriers = Schema.decodeUnknownOption(Carriers);
const encodeCarriers = Schema.encodeSync(Carriers);

const NO_SAVINGS: BatchboxSavings = {
  scripts: 0,
  calls: 0,
  readBytes: 0,
  returnedBytes: 0,
  threads: 0,
  keptOutTokens: 0,
};

interface ScriptTotalsRow {
  readonly thread_id: string;
  readonly driver: string | null;
  readonly scripts: number;
  readonly calls: number;
  readonly read_bytes: number;
  readonly returned_bytes: number;
  readonly kept_out_bytes: number;
}

const windowBounds = (window: BatchboxSavingsWindow) => {
  const midnight = (day: string) =>
    DateTime.makeZoned(`${day}T00:00:00Z`, { timeZone: window.timeZone, adjustForTimeZone: true });
  return Option.all({
    since:
      window.sinceTime === undefined ? midnight(window.sinceDay) : DateTime.make(window.sinceTime),
    until:
      window.untilTime === undefined
        ? Option.map(midnight(window.untilDay), DateTime.add({ days: 1 }))
        : DateTime.make(window.untilTime),
  });
};

export const makeSavings = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const lock = yield* Semaphore.make(1);
  const carriersPath = path.join(stateDir, "batchbox", "threads.json");

  const loadCarriers = yield* Effect.cached(
    fs.readFileString(carriersPath).pipe(
      Effect.map((text) => Option.getOrElse(decodeCarriers(text), () => ({}))),
      Effect.orElseSucceed(() => ({})),
      Effect.map((saved) => new Map(Object.entries(saved))),
    ),
  );

  /** Notes that a thread carries the tool now, so its cost counts even if it never runs a script. */
  const carriedBy = Effect.fn("Batchbox.carriedBy")(
    function* (threadId: ThreadId) {
      const carriers = yield* loadCarriers;
      const now = yield* Clock.currentTimeMillis;
      const known = carriers.get(threadId);
      if (known !== undefined && now - known.last < CARRIED_RESOLUTION_MS) return;
      carriers.set(threadId, { first: known?.first ?? now, last: now });
      yield* writeFileStringAtomically({
        filePath: carriersPath,
        contents: encodeCarriers(Object.fromEntries(carriers)),
      }).pipe(Effect.provideContext(context), Effect.ignore({ log: true }));
    },
    (effect) => lock.withPermits(1)(effect),
  );

  const selectTotals = (within: Statement.Fragment) =>
    sql<ScriptTotalsRow>`
      SELECT
        thread_id,
        json_extract(payload_json, '$.nativeItemRef.driver') AS driver,
        COUNT(*) AS scripts,
        SUM(json_extract(payload_json, '$.script.totals.calls')) AS calls,
        SUM(json_extract(payload_json, '$.script.totals.readBytes')) AS read_bytes,
        SUM(json_extract(payload_json, '$.script.totals.returnedBytes')) AS returned_bytes,
        SUM(
          MIN(json_extract(payload_json, '$.script.totals.readBytes'), ${ONE_COMMAND_BYTES})
          - json_extract(payload_json, '$.script.totals.scriptBytes')
          - json_extract(payload_json, '$.script.totals.returnedBytes')
        ) AS kept_out_bytes
      FROM orchestration_v2_projection_turn_items
      WHERE type = 'dynamic_tool'
        AND ${within}
        AND json_extract(payload_json, '$.script.totals') IS NOT NULL
      GROUP BY thread_id, driver
    `.pipe(NodeSqliteClient.readOnly);

  const readThread = Effect.fnUntraced(function* (threadId: ThreadId) {
    // Switching agents or starting afresh leaves the old agent's context behind.
    const inCurrentSession = sql`
      thread_id = ${threadId}
      AND provider_thread_id IS (
        SELECT active_provider_thread_id
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
      )
    `;
    const rows = yield* selectTotals(sql`
      ${inCurrentSession}
      AND ordinal > COALESCE((
        SELECT MAX(ordinal)
        FROM orchestration_v2_projection_turn_items
        WHERE ${inCurrentSession} AND type = 'compaction' AND status = 'completed'
      ), 0)
    `);
    return { rows, carriedIn: (yield* loadCarriers).has(threadId) ? [threadId] : [] };
  });

  const readWindow = Effect.fnUntraced(function* (window: BatchboxSavingsWindow) {
    const bounds = Option.getOrUndefined(windowBounds(window));
    if (bounds === undefined) {
      return yield* new BatchboxError({ operation: "savings", reason: "failed" });
    }
    const since = DateTime.formatIso(bounds.since);
    const until = DateTime.formatIso(bounds.until);
    // A row never changes before its call completes, so its column rules out most without parsing.
    const rows = yield* selectTotals(sql`
      updated_at >= ${since}
      AND json_extract(payload_json, '$.completedAt') >= ${since}
      AND json_extract(payload_json, '$.completedAt') < ${until}
    `);
    const carriedIn = [...(yield* loadCarriers)].flatMap(([threadId, { first, last }]) =>
      first < DateTime.toEpochMillis(bounds.until) && last >= DateTime.toEpochMillis(bounds.since)
        ? [threadId]
        : [],
    );
    return { rows, carriedIn };
  });

  const savings = Effect.fn("Batchbox.savings")(function* (
    input: BatchboxSavingsInput,
  ): Effect.fn.Return<BatchboxSavings, BatchboxError> {
    // Where no thread has had batchbox, don't search a whole history for its scripts.
    if ((yield* loadCarriers).size === 0) return NO_SAVINGS;
    const { rows, carriedIn } = yield* (
      "threadId" in input ? readThread(input.threadId) : readWindow(input)
    ).pipe(
      Effect.catchTags({
        SqlError: (cause) =>
          Effect.fail(new BatchboxError({ operation: "savings", reason: "failed", cause })),
      }),
    );
    const threads = new Set([...carriedIn, ...rows.map((row) => row.thread_id)]).size;
    const total = (key: "scripts" | "calls" | "read_bytes" | "returned_bytes") =>
      rows.reduce((sum, row) => sum + row[key], 0);
    const keptOut = rows.reduce(
      (sum, row) => sum + row.kept_out_bytes / bytesPerToken(row.driver),
      0,
    );
    return {
      scripts: total("scripts"),
      calls: total("calls"),
      readBytes: total("read_bytes"),
      returnedBytes: total("returned_bytes"),
      threads,
      keptOutTokens: Math.round(keptOut - threads * TOOL_COST_TOKENS),
    };
  });

  return { carriedBy, savings };
});
