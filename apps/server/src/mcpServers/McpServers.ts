/**
 * The MCP servers manager for this machine: every server in each agent tool's user-level config,
 * checks that start or call one, and previewed, undoable changes that copy a server between tools
 * or switch it off. Definitions stay here: the wire carries redacted views only.
 */
import {
  type McpServerAction,
  type McpServerApplyInput,
  type McpServerApplyResult,
  type McpServerCheckInput,
  type McpServerCheckResult,
  type McpServerInventory,
  type McpServerPreview,
  McpServersError,
  type McpServerUndoResult,
  McpToolId,
} from "@t3tools/contracts/mcpServers";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { tildify } from "@t3tools/skills/providers";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import {
  type FileChange,
  inventoryView,
  planAction,
  planFingerprint,
  type Planned,
  isServerNotFound,
  rows,
  type ToolScan,
} from "./inventory.ts";
import { EditByHand, InvalidConfig } from "./jsonConfig.ts";
import { checkServer } from "./McpServerCheck.ts";
import { TOOL_CONFIGS } from "./toolConfigs.ts";

export class McpServers extends Context.Service<
  McpServers,
  {
    /** Every server and what each agent tool has for it, read afresh. */
    readonly list: Effect.Effect<McpServerInventory, McpServersError>;
    /** What an action would change; nothing on disk moves. */
    readonly preview: (action: McpServerAction) => Effect.Effect<McpServerPreview, McpServersError>;
    /** Plans the action again and applies it unless it no longer matches `fingerprint`. */
    readonly apply: (
      input: McpServerApplyInput,
    ) => Effect.Effect<McpServerApplyResult, McpServersError>;
    readonly undo: Effect.Effect<McpServerUndoResult, McpServersError>;
    /** Starts or calls one server the way its tool would and reports what it answered. */
    readonly check: (
      input: McpServerCheckInput,
    ) => Effect.Effect<McpServerCheckResult, McpServersError>;
  }
>()("t3/mcpServers/McpServers") {}

/** One applied change, with each server's entry as it was: the backup undo restores. */
const JournalEntry = Schema.Struct({
  title: Schema.String,
  at: Schema.String,
  changes: Schema.Array(
    Schema.Struct({
      tool: McpToolId,
      name: Schema.String,
      file: Schema.String,
      before: Schema.optionalKey(Schema.Unknown),
      after: Schema.optionalKey(Schema.Unknown),
      /** The whole file this change created, which undo deletes if it is still the same. */
      created: Schema.optionalKey(Schema.String),
    }),
  ),
});
type JournalEntry = typeof JournalEntry.Type;
const Journal = Schema.fromJsonString(Schema.Array(JournalEntry));
const decodeJournal = Schema.decodeUnknownOption(Journal);
const encodeJournal = Schema.encodeSync(Journal);
const JOURNAL_LIMIT = 20;
const isMcpServersError = Schema.is(McpServersError);

class FileMoved extends Schema.TaggedError<FileMoved>()("FileMoved", {}) {}

const encodeRaw = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const sameRaw = (a: unknown, b: unknown) =>
  typeof a === "string" && typeof b === "string"
    ? a.trimEnd() === b.trimEnd()
    : encodeRaw(a ?? null) === encodeRaw(b ?? null);

const make = Effect.gen(function* () {
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const httpClient = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Changes run one at a time so a plan is never built from files another change just rewrote.
  const writeLock = yield* Semaphore.make(1);
  const journalFile = path.join(config.stateDir, "mcp-servers", "journal.json");
  const context = { home, env: environment, path };

  const failed = (operation: McpServersError["operation"]) => (cause: unknown) =>
    new McpServersError({ operation, reason: "failed", cause });

  const readText = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
    );

  // Per-tool work shares the scan's span.
  const scanTool = Effect.fnUntraced(function* (tool: (typeof TOOL_CONFIGS)[number]) {
    const candidates = tool.files(context);
    let file = candidates[0]!;
    for (const candidate of candidates) {
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        file = candidate;
        break;
      }
    }
    const read = yield* readText(file).pipe(Effect.result);
    if (read._tag === "Failure") {
      return { config: tool, file, text: undefined, issue: "unreadable", entries: [] } as const;
    }
    const text = Option.getOrUndefined(read.success);
    if (text === undefined) return { config: tool, file, text, entries: [] } satisfies ToolScan;
    // A file that does not parse is shown empty and never written, whatever went wrong in it.
    return yield* Effect.try({
      try: (): ToolScan => ({ config: tool, file, text, entries: tool.read(text) }),
      catch: (cause) => new InvalidConfig({ cause }),
    }).pipe(
      Effect.orElseSucceed((): ToolScan => ({
        config: tool,
        file,
        text,
        issue: "invalid",
        entries: [],
      })),
    );
  });

  const scan = Effect.fn("McpServers.scan")(function* () {
    return yield* Effect.forEach(TOOL_CONFIGS, scanTool, { concurrency: "unbounded" });
  });

  const readJournal = Effect.fn("McpServers.readJournal")(function* () {
    const text = yield* readText(journalFile);
    return Option.getOrElse(Option.flatMap(text, decodeJournal), () => []);
  });

  const writeJournal = Effect.fn("McpServers.writeJournal")(function* (
    entries: ReadonlyArray<JournalEntry>,
  ) {
    yield* fs.makeDirectory(path.dirname(journalFile), { recursive: true });
    yield* writeAtomic(journalFile, encodeJournal(entries.slice(-JOURNAL_LIMIT)));
  });

  const lastChange = (entries: ReadonlyArray<JournalEntry>) => {
    const last = entries.at(-1);
    return last === undefined ? undefined : { title: last.title, at: last.at };
  };

  /** Writes beside the real file, so a symlinked config keeps its link, then renames over it. */
  const writeAtomic = Effect.fnUntraced(function* (file: string, content: string) {
    const target = yield* fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    // Configs hold tokens, so a new one is private to the user.
    const mode = yield* fs.stat(target).pipe(
      Effect.map((info) => info.mode & 0o7777),
      Effect.orElseSucceed(() => 0o600),
    );
    const temp = `${target}.t3-mcp-servers.tmp`;
    yield* fs.writeFileString(temp, content, { mode });
    yield* fs.chmod(temp, mode);
    yield* fs.rename(temp, target);
  });

  /** Replaces `before` with `after`, unless the tool rewrote the file since it was read. */
  const replaceFile = Effect.fnUntraced(function* (
    file: string,
    before: string | undefined,
    after: string | undefined,
  ) {
    const current = Option.getOrUndefined(yield* readText(file));
    if (current !== before) return yield* new FileMoved();
    if (after === undefined) yield* fs.remove(file);
    else yield* writeAtomic(file, after);
  });

  /** Every file or none: a failure puts back the ones already written. */
  const writeAll = Effect.fn("McpServers.writeAll")(function* (
    writes: ReadonlyArray<{ file: string; before: string | undefined; after: string | undefined }>,
  ) {
    const done: Array<(typeof writes)[number]> = [];
    for (const write of writes) {
      yield* replaceFile(write.file, write.before, write.after).pipe(
        Effect.tapError(() =>
          Effect.forEach(done.toReversed(), (step) =>
            replaceFile(step.file, step.after, step.before).pipe(Effect.ignore),
          ),
        ),
      );
      done.push(write);
    }
  });

  const plan = (
    scans: ReadonlyArray<ToolScan>,
    action: McpServerAction,
    operation: "preview" | "apply",
  ) =>
    Effect.try({
      try: () => planAction(scans, action),
      catch: (cause) =>
        isServerNotFound(cause)
          ? new McpServersError({ operation, reason: "not-found", server: action.name })
          : failed(operation)(cause),
    });

  const previewOf = (planned: Planned): McpServerPreview =>
    planned.kind !== "plan"
      ? planned
      : {
          kind: "plan",
          title: planned.title,
          changes: planned.changes.map((change) => ({
            tool: change.tool.id,
            configFile: tildify(change.file, home),
            change: change.change,
          })),
          notes: planned.notes,
          fingerprint: planFingerprint(planned.changes),
        };

  const list = Effect.fn("McpServers.list")(
    function* () {
      const scans = yield* scan();
      return inventoryView(scans, home, lastChange(yield* readJournal()));
    },
    Effect.mapError(failed("list")),
  );

  const preview = Effect.fn("McpServers.preview")(function* (action: McpServerAction) {
    const scans = yield* scan().pipe(Effect.mapError(failed("preview")));
    return previewOf(yield* plan(scans, action, "preview"));
  });

  const journalChange = (change: FileChange): JournalEntry["changes"][number] => ({
    tool: change.tool.id,
    name: change.name,
    file: change.file,
    ...(change.rawBefore === undefined ? {} : { before: change.rawBefore }),
    ...(change.rawAfter === undefined ? {} : { after: change.rawAfter }),
    ...(change.before === undefined ? { created: change.after } : {}),
  });

  const apply = Effect.fn("McpServers.apply")(
    function* (input: McpServerApplyInput) {
      const scans = yield* scan().pipe(Effect.mapError(failed("apply")));
      const planned = yield* plan(scans, input.action, "apply");
      if (planned.kind !== "plan") {
        return { kind: "not-a-plan", preview: previewOf(planned) } satisfies McpServerApplyResult;
      }
      if (planFingerprint(planned.changes) !== input.fingerprint) {
        return { kind: "changed" } satisfies McpServerApplyResult;
      }
      const journal = yield* readJournal();
      yield* writeAll(planned.changes);
      const at = DateTime.formatIso(yield* DateTime.now);
      const entry = { title: planned.title, at, changes: planned.changes.map(journalChange) };
      yield* writeJournal([...journal, entry]).pipe(
        Effect.tapError(() =>
          writeAll(
            planned.changes.toReversed().map((change) => ({
              file: change.file,
              before: change.after,
              after: change.before,
            })),
          ).pipe(Effect.ignore),
        ),
      );
      return { kind: "applied", title: planned.title } satisfies McpServerApplyResult;
    },
    Effect.catchTags({ FileMoved: () => Effect.succeed({ kind: "changed" as const }) }),
    Effect.mapError((cause) => (isMcpServersError(cause) ? cause : failed("apply")(cause))),
    writeLock.withPermits(1),
  );

  const undo = Effect.fn("McpServers.undo")(
    function* () {
      const journal = yield* readJournal();
      const last = journal.at(-1);
      if (last === undefined) return { kind: "nothing" } satisfies McpServerUndoResult;
      const changed = { kind: "changed", title: last.title } satisfies McpServerUndoResult;
      const writes: Array<{ file: string; before: string | undefined; after: string | undefined }> =
        [];
      for (const change of last.changes.toReversed()) {
        const tool = TOOL_CONFIGS.find((candidate) => candidate.id === change.tool)!;
        const text = Option.getOrUndefined(yield* readText(change.file));
        const reversed = yield* Effect.try({
          try: () => {
            if (
              !sameRaw(text === undefined ? undefined : tool.raw(text, change.name), change.after)
            ) {
              return undefined;
            }
            if (change.created !== undefined && text === change.created)
              return { after: undefined };
            return { after: tool.put(text ?? "", change.name, change.before) };
          },
          // A server this module can no longer edit counts as edited since.
          catch: (cause) => new EditByHand({ cause }),
        }).pipe(Effect.orElseSucceed(() => undefined));
        if (reversed === undefined) return changed;
        writes.push({ file: change.file, before: text, after: reversed.after });
      }
      const wrote = yield* writeAll(writes).pipe(
        Effect.as(true),
        Effect.catchTags({ FileMoved: () => Effect.succeed(false) }),
      );
      if (!wrote) return changed;
      yield* writeJournal(journal.slice(0, -1));
      return { kind: "undone", title: last.title } satisfies McpServerUndoResult;
    },
    Effect.mapError(failed("undo")),
    writeLock.withPermits(1),
  );

  const check = Effect.fn("McpServers.check")(function* (input: McpServerCheckInput) {
    const scans = yield* scan().pipe(Effect.mapError(failed("check")));
    const row = rows(scans).find((candidate) => candidate.name === input.name);
    const cell = row?.cells.find((candidate) =>
      input.tool === undefined
        ? candidate.key === row.usualKey
        : candidate.scan.config.id === input.tool,
    );
    if (!cell) {
      return yield* new McpServersError({
        operation: "check",
        reason: "not-found",
        server: input.name,
      });
    }
    return yield* checkServer(cell.scan.config.id, cell.entry.definition, environment).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
  });

  return McpServers.of({ list: list(), preview, apply, undo: undo(), check });
});

export const layer = Layer.effect(McpServers, make);
