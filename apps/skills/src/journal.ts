import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";

import { applyOps, inverse, type Done, type Plan } from "./ops.ts";

export interface JournalEntry {
  readonly id: string;
  readonly at: string;
  readonly title: string;
  readonly done: readonly Done[];
  readonly undoes?: string;
}

function journalFile(dataDir: string): string {
  return NodePath.join(dataDir, "journal.jsonl");
}

export function readJournal(dataDir: string): JournalEntry[] {
  let text: string;
  try {
    text = NodeFS.readFileSync(journalFile(dataDir), "utf8");
  } catch {
    return [];
  }
  const entries: JournalEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as JournalEntry);
    } catch {}
  }
  return entries;
}

function record(dataDir: string, entry: JournalEntry): void {
  NodeFS.mkdirSync(dataDir, { recursive: true });
  NodeFS.appendFileSync(journalFile(dataDir), JSON.stringify(entry) + "\n");
}

export function commit(plan: Plan, dataDir: string): JournalEntry {
  const done = applyOps(plan.ops, dataDir);
  const entry = {
    id: NodeCrypto.randomUUID(),
    at: new Date().toISOString(),
    title: plan.title,
    done,
  };
  record(dataDir, entry);
  return entry;
}

export function lastUndoable(dataDir: string): JournalEntry | undefined {
  const entries = readJournal(dataDir);
  const undone = new Set(entries.flatMap((entry) => (entry.undoes ? [entry.undoes] : [])));
  return entries.findLast(
    (entry) => !entry.undoes && !undone.has(entry.id) && entry.done.length > 0,
  );
}

/** Undo survives restarts because it replays the journal, so the CLI and the TUI share one history. */
export function undoLast(dataDir: string): JournalEntry | undefined {
  const target = lastUndoable(dataDir);
  if (!target) return undefined;
  const done = applyOps(target.done.toReversed().map(inverse), dataDir);
  const entry = {
    id: NodeCrypto.randomUUID(),
    at: new Date().toISOString(),
    title: `Undo: ${target.title}`,
    done,
    undoes: target.id,
  };
  record(dataDir, entry);
  return entry;
}
