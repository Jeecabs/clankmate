/** The inventory and the plans for changing it, worked out from files already read. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside pure planning.
import * as NodeCrypto from "node:crypto";

import {
  type McpServerAction,
  type McpServerChangeKind,
  type McpServerInventory,
  type McpServerPlanNote,
  McpServerRefusal,
  type McpServerRow,
  McpToolId,
  type McpToolIssue,
} from "@t3tools/contracts/mcpServers";
import { tildify } from "@t3tools/skills/providers";
import * as Schema from "effect/Schema";

import { definitionKey, transportView } from "./definition.ts";
import { isEditByHand } from "./jsonConfig.ts";
import type { Entry, Raw, ToolConfig } from "./toolConfigs.ts";

/** The name every provider adapter gives the server T3 Code adds to its sessions. */
const BUILT_IN_SERVER = "t3-code";

export interface ToolScan {
  readonly config: ToolConfig;
  readonly file: string;
  /** Undefined when the file does not exist. */
  readonly text: string | undefined;
  readonly issue?: McpToolIssue;
  readonly entries: ReadonlyArray<Entry>;
}

export interface Row {
  readonly name: string;
  readonly cells: ReadonlyArray<{
    readonly scan: ToolScan;
    readonly entry: Entry;
    readonly key: string;
  }>;
  /** The definition most tools share; ties go to the earlier tool. */
  readonly usual: Entry;
  readonly usualKey: string;
}

export function rows(scans: ReadonlyArray<ToolScan>): ReadonlyArray<Row> {
  const byName = new Map<string, Array<Row["cells"][number]>>();
  for (const scan of scans) {
    for (const entry of scan.entries) {
      const cells = byName.get(entry.name) ?? [];
      cells.push({ scan, entry, key: definitionKey(entry.definition) });
      byName.set(entry.name, cells);
    }
  }
  return [...byName].map(([name, cells]) => {
    const counts = new Map<string, number>();
    for (const cell of cells) counts.set(cell.key, (counts.get(cell.key) ?? 0) + 1);
    const usual = cells.reduce((best, cell) =>
      (counts.get(cell.key) ?? 0) > (counts.get(best.key) ?? 0) ? cell : best,
    );
    return { name, cells, usual: usual.entry, usualKey: usual.key };
  });
}

export function inventoryView(
  scans: ReadonlyArray<ToolScan>,
  home: string,
  lastChange: McpServerInventory["lastChange"],
): McpServerInventory {
  const configured = rows(scans)
    .map((row): McpServerRow => ({
      name: row.name,
      builtIn: false,
      transport: transportView(row.usual.definition, home),
      cells: Object.fromEntries(
        row.cells.map(({ scan, entry, key }) => [
          scan.config.id,
          {
            state: entry.enabled ? "on" : "off",
            differs: key !== row.usualKey,
            transport: transportView(entry.definition, home),
            configFile: tildify(scan.file, home),
          },
        ]),
      ),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const builtIn: ReadonlyArray<McpServerRow> = configured.some(
    (row) => row.name === BUILT_IN_SERVER,
  )
    ? []
    : [{ name: BUILT_IN_SERVER, builtIn: true, cells: {} }];
  return {
    tools: scans.map((scan) => ({
      id: scan.config.id,
      label: scan.config.label,
      configFile: tildify(scan.file, home),
      exists: scan.text !== undefined,
      canDisable: scan.config.canDisable,
      transports: scan.config.transports,
      ...(scan.issue === undefined ? {} : { issue: scan.issue }),
    })),
    rows: [...builtIn, ...configured],
    ...(lastChange === undefined ? {} : { lastChange }),
  };
}

export class ServerNotFound extends Schema.TaggedError<ServerNotFound>()("ServerNotFound", {}) {}
export const isServerNotFound = Schema.is(ServerNotFound);

export interface FileChange {
  readonly tool: ToolConfig;
  readonly file: string;
  readonly name: string;
  readonly change: McpServerChangeKind;
  readonly before: string | undefined;
  readonly after: string;
  readonly rawBefore: Raw | undefined;
  readonly rawAfter: Raw | undefined;
}

export type Planned =
  | { readonly kind: "noop" }
  | { readonly kind: "refused"; readonly reason: McpServerRefusal; readonly tool: McpToolId }
  | {
      readonly kind: "plan";
      readonly title: string;
      readonly changes: ReadonlyArray<FileChange>;
      readonly notes: ReadonlyArray<McpServerPlanNote>;
    };

class Refused extends Schema.TaggedError<Refused>()("Refused", {
  reason: McpServerRefusal,
  tool: McpToolId,
}) {}
const isRefused = Schema.is(Refused);

function edit(
  scan: ToolScan,
  name: string,
  change: McpServerChangeKind,
  apply: (text: string) => string,
): FileChange {
  if (scan.issue !== undefined)
    throw new Refused({ reason: "invalid-config", tool: scan.config.id });
  const before = scan.text;
  try {
    const after = apply(before ?? "");
    return {
      tool: scan.config,
      file: scan.file,
      name,
      change,
      before,
      after,
      rawBefore: before === undefined ? undefined : scan.config.raw(before, name),
      rawAfter: scan.config.raw(after, name),
    };
  } catch (error) {
    if (isEditByHand(error)) throw new Refused({ reason: "edit-by-hand", tool: scan.config.id });
    throw error;
  }
}

function scanOf(scans: ReadonlyArray<ToolScan>, tool: McpToolId): ToolScan {
  const scan = scans.find((candidate) => candidate.config.id === tool);
  if (!scan) throw new ServerNotFound();
  return scan;
}

const entryOf = (scan: ToolScan, name: string) => scan.entries.find((entry) => entry.name === name);

function planChanges(scans: ReadonlyArray<ToolScan>, action: McpServerAction): Planned {
  const row = rows(scans).find((candidate) => candidate.name === action.name);
  if (!row) throw new ServerNotFound();
  const plan = (title: string, changes: ReadonlyArray<FileChange>, notes = []) =>
    ({ kind: "plan", title, changes, notes }) as const;
  if (action.kind === "remove-everywhere") {
    return plan(
      `Remove ${action.name} everywhere`,
      row.cells.map(({ scan }) =>
        edit(scan, action.name, "remove", (text) => scan.config.put(text, action.name, undefined)),
      ),
    );
  }
  const scan = scanOf(scans, action.tool);
  const existing = entryOf(scan, action.name);
  const label = scan.config.label;
  switch (action.kind) {
    case "remove":
      if (!existing) return { kind: "noop" };
      return plan(`Remove ${action.name} from ${label}`, [
        edit(scan, action.name, "remove", (text) => scan.config.put(text, action.name, undefined)),
      ]);
    case "disable":
      if (!existing || !existing.enabled) return { kind: "noop" };
      if (!scan.config.canDisable) {
        throw new Refused({ reason: "cannot-disable", tool: scan.config.id });
      }
      return plan(`Turn off ${action.name} for ${label}`, [
        edit(scan, action.name, "disable", (text) =>
          scan.config.setEnabled(text, action.name, false),
        ),
      ]);
    case "enable": {
      if (existing?.enabled) return { kind: "noop" };
      const title = `Turn on ${action.name} for ${label}`;
      if (existing) {
        return plan(title, [
          edit(scan, action.name, "enable", (text) =>
            scan.config.setEnabled(text, action.name, true),
          ),
        ]);
      }
      const source =
        action.from === undefined ? row.usual : entryOf(scanOf(scans, action.from), action.name);
      if (!source) throw new ServerNotFound();
      if (!scan.config.transports.includes(source.definition.transport)) {
        throw new Refused({ reason: "transport-unsupported", tool: scan.config.id });
      }
      const encoded = scan.config.encode(action.name, source.definition);
      const dropped = [...new Set([...source.extras, ...encoded.dropped])];
      const notes: Array<McpServerPlanNote> = [];
      if (dropped.length > 0)
        notes.push({ code: "not-copied", tool: action.tool, fields: dropped });
      if (scan.text === undefined) notes.push({ code: "new-file", tool: action.tool });
      // A switched-off source is copied switched on: turning it on is what was asked.
      return {
        ...plan(title, [
          edit(scan, action.name, "add", (text) => scan.config.put(text, action.name, encoded.raw)),
        ]),
        notes,
      };
    }
  }
}

export function planAction(scans: ReadonlyArray<ToolScan>, action: McpServerAction): Planned {
  try {
    return planChanges(scans, action);
  } catch (error) {
    if (isRefused(error)) return { kind: "refused", reason: error.reason, tool: error.tool };
    throw error;
  }
}

const digest = (text: string | undefined) =>
  NodeCrypto.createHash("sha256")
    .update(text ?? "\0missing")
    .digest("hex");

/** Identifies a plan's exact file contents, so apply refuses one whose files moved meanwhile. */
export function planFingerprint(changes: ReadonlyArray<FileChange>): string {
  return digest(
    JSON.stringify(
      changes.map((change) => [change.file, digest(change.before), digest(change.after)]),
    ),
  );
}
