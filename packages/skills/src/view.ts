import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { planFingerprint } from "./actions.ts";
import { lastUndoable } from "./journal.ts";
import type { Op } from "./ops.ts";
import type { Outcome } from "./plan.ts";
import { tildify, type ProviderId } from "./providers.ts";
import { needsAttention, type CellKind, type Inventory } from "./scan.ts";
import type { IssueCode } from "./skillFile.ts";

/** Plain JSON for interfaces; paths are shortened to `~` and copy is left to the interface. */
export interface CellView {
  readonly kind: CellKind;
  readonly linkedAt?: string;
  readonly ownAt?: string;
  readonly linksTo?: string;
  readonly brokenAt?: string;
  readonly loadsFrom: readonly string[];
  readonly configFile?: string;
}

export interface IssueView {
  readonly level: "error" | "warn" | "info";
  readonly code: IssueCode;
  readonly text: string;
  readonly provider?: ProviderId;
  readonly remedy?: "fix" | "share";
  readonly values: Readonly<Record<string, string>>;
}

export interface RowView {
  readonly name: string;
  readonly description?: string;
  readonly store?: string;
  readonly source?: string;
  readonly cells: Readonly<Partial<Record<ProviderId, CellView>>>;
  readonly issues: readonly IssueView[];
  readonly attention: boolean;
  readonly skillFile?: string;
}

export interface ProviderView {
  readonly id: ProviderId;
  readonly label: string;
  readonly readsStore: boolean;
  readonly optional: boolean;
  readonly folder: string;
}

export interface InventoryView {
  readonly storeDir: string;
  readonly providers: readonly ProviderView[];
  readonly rows: readonly RowView[];
  readonly configErrors: readonly string[];
  readonly staleDenies: number;
  readonly lastChange?: { readonly title: string; readonly at: string };
}

export function inventoryView(inv: Inventory): InventoryView {
  const home = inv.ctx.home;
  const t = (value: string) => tildify(value, home);
  const last = lastUndoable(inv.ctx.dataDir);
  return {
    storeDir: t(inv.ctx.storeDir),
    providers: inv.providers.map((provider) => ({
      id: provider.id,
      label: provider.label,
      readsStore: provider.readsStore,
      optional: provider.optional,
      folder: t(provider.dirs[0] as string),
    })),
    rows: inv.rows.map((row) => {
      const cells: Partial<Record<ProviderId, CellView>> = {};
      for (const provider of inv.providers) {
        const cell = row.cells.get(provider.id);
        if (!cell) continue;
        const live = cell.entries.find((entry) => !entry.broken);
        const broken = cell.entries.find((entry) => entry.broken);
        const linkedToStore = live?.isLink && row.store && live.realPath === row.store.realPath;
        cells[provider.id] = {
          kind: cell.kind,
          ...(live && linkedToStore ? { linkedAt: t(live.path) } : {}),
          ...(live && !linkedToStore && !live.isLink ? { ownAt: t(live.path) } : {}),
          ...(live && !linkedToStore && live.isLink && live.realPath
            ? { linksTo: t(live.realPath) }
            : {}),
          ...(broken ? { brokenAt: t(broken.path) } : {}),
          loadsFrom: cell.loads.map(t),
          ...(provider.deny ? { configFile: t(provider.deny.file) } : {}),
        };
      }
      return {
        name: row.name,
        ...(row.meta.description ? { description: row.meta.description } : {}),
        ...(row.store ? { store: t(row.store.path) } : {}),
        ...(row.source ? { source: row.source.source } : {}),
        cells,
        issues: row.issues.map((issue) => ({
          level: issue.level,
          code: issue.code,
          text: issue.text,
          ...(issue.provider ? { provider: issue.provider } : {}),
          ...(issue.remedy ? { remedy: issue.remedy } : {}),
          values: issue.values ?? {},
        })),
        attention: needsAttention(row),
        ...(row.metaPath ? { skillFile: t(row.metaPath) } : {}),
      };
    }),
    configErrors: inv.configErrors,
    staleDenies: inv.staleDenies.length,
    ...(last ? { lastChange: { title: last.title, at: last.at } } : {}),
  };
}

export type StepView =
  | { readonly op: "link"; readonly path: string; readonly target: string }
  | { readonly op: "unlink"; readonly path: string }
  | { readonly op: "trash"; readonly path: string }
  | { readonly op: "move"; readonly from: string; readonly to: string }
  | { readonly op: "copy"; readonly to: string }
  | { readonly op: "write"; readonly path: string; readonly remove: boolean };

function stepView(op: Op, home: string): StepView {
  const t = (value: string) => tildify(value, home);
  switch (op.op) {
    case "link":
      return {
        op: "link",
        path: t(op.path),
        target: t(NodePath.resolve(NodePath.dirname(op.path), op.target)),
      };
    case "unlink":
      return { op: "unlink", path: t(op.path) };
    case "trash":
      return { op: "trash", path: t(op.path) };
    case "move":
      return { op: "move", from: t(op.from), to: t(op.to) };
    case "copy":
      return { op: "copy", to: t(op.to) };
    case "write":
      return { op: "write", path: t(op.path), remove: op.content === null };
  }
}

export type OutcomeView =
  | { readonly kind: "noop"; readonly message: string }
  | { readonly kind: "needs-share"; readonly message: string }
  | {
      readonly kind: "choose";
      readonly title: string;
      readonly options: ReadonlyArray<{
        readonly id: ProviderId | "store";
        readonly label: string;
      }>;
    }
  | {
      readonly kind: "plan";
      readonly title: string;
      readonly confirm: boolean;
      readonly notes: readonly string[];
      readonly steps: readonly StepView[];
      readonly fingerprint: string;
    };

export function outcomeView(outcome: Outcome, home: string): OutcomeView {
  if (outcome.kind !== "plan") return outcome;
  return {
    kind: "plan",
    title: outcome.plan.title,
    confirm: outcome.plan.confirm,
    notes: outcome.plan.notes,
    steps: outcome.plan.ops.map((op) => stepView(op, home)),
    fingerprint: planFingerprint(outcome.plan),
  };
}

const MAX_SKILL_FILE_BYTES = 512_000;

/** Reads a skill's SKILL.md for display, refusing anything outside the scanned skill folders. */
export function readSkillFile(inv: Inventory, name: string): string | undefined {
  const row = inv.rows.find((candidate) => candidate.name === name);
  if (!row?.metaPath) return undefined;
  return NodeFS.readFileSync(row.metaPath, "utf8").slice(0, MAX_SKILL_FILE_BYTES);
}
