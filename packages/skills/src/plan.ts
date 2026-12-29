import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { withCodexDeny, withPiDeny } from "./configs.ts";
import type { Op, Plan } from "./ops.ts";
import { tildify, type Provider, type ProviderId } from "./providers.ts";
import { hashDir, lastEdited, type Entry, type Inventory, type Row } from "./scan.ts";
import { readSources, serializeSources, sourcesFile } from "./sources.ts";

export type Outcome =
  | { readonly kind: "plan"; readonly plan: Plan }
  | { readonly kind: "noop"; readonly message: string }
  | { readonly kind: "needs-share"; readonly message: string }
  | {
      readonly kind: "choose";
      readonly title: string;
      readonly options: ReadonlyArray<{
        readonly id: ProviderId | "store";
        readonly label: string;
        readonly path: string;
        readonly tools: readonly ProviderId[];
        readonly editedAt?: string;
      }>;
    };

export class PlanError extends Error {}

function readText(file: string): string | undefined {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function realOr(dir: string): string {
  try {
    return NodeFS.realpathSync(dir);
  } catch {
    return dir;
  }
}

function lexists(target: string): boolean {
  try {
    NodeFS.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

export interface Builder {
  readonly inv: Inventory;
  link(at: string, target: string): void;
  unlink(at: string): void;
  trash(at: string): void;
  move(from: string, to: string): void;
  copy(from: string, to: string): void;
  edit(file: string, change: (text: string | undefined) => string | null): void;
  setDeny(provider: Provider, name: string, denied: boolean): void;
  note(text: string): void;
  ask(): void;
  build(title: string, noop: string): Outcome;
}

export function builder(inv: Inventory): Builder {
  const ops: Op[] = [];
  const notes: string[] = [];
  const files = new Map<string, string | null | undefined>();
  const original = new Map<string, string | undefined>();
  let confirm = false;
  const { home, storeDir } = inv.ctx;
  return {
    inv,
    link(at, target) {
      ops.push({
        op: "link",
        path: at,
        target: NodePath.relative(realOr(NodePath.dirname(at)), target),
      });
    },
    unlink(at) {
      ops.push({ op: "unlink", path: at });
    },
    trash(at) {
      confirm = true;
      ops.push({ op: "trash", path: at });
    },
    move(from, to) {
      confirm = true;
      ops.push({ op: "move", from, to });
    },
    copy(from, to) {
      ops.push({ op: "copy", from, to });
    },
    edit(file, change) {
      if (!files.has(file)) {
        const text = readText(file);
        files.set(file, text);
        original.set(file, text);
      }
      files.set(file, change(files.get(file) ?? undefined));
    },
    setDeny(provider, name, denied) {
      const deny = provider.deny;
      if (!deny) return;
      this.edit(deny.file, (text) =>
        deny.kind === "codex-config"
          ? withCodexDeny(text, name, denied)
          : withPiDeny(text, tildify(deny.file, home), name, denied, storeDir, home),
      );
    },
    note(text) {
      notes.push(text);
    },
    ask() {
      confirm = true;
    },
    build(title, noop) {
      const all = [...ops];
      for (const [file, content] of files) {
        if (
          content === original.get(file) ||
          (content === null && original.get(file) === undefined)
        )
          continue;
        all.push({ op: "write", path: file, content: content ?? null });
      }
      if (all.length === 0) return { kind: "noop", message: noop };
      return { kind: "plan", plan: { title, ops: all, confirm, notes } };
    },
  };
}

function providerOf(inv: Inventory, id: ProviderId): Provider {
  const provider = inv.providers.find((candidate) => candidate.id === id);
  if (!provider) throw new PlanError(`Unknown provider ${id}`);
  return provider;
}

function linkSlot(provider: Provider, name: string): string {
  return NodePath.join(provider.dirs[0] as string, name);
}

/** Keeps other providers working when a link they go through is removed. */
function retargetDependents(
  b: Builder,
  row: Row,
  removed: Entry,
  leaving: ReadonlySet<ProviderId>,
): void {
  for (const provider of b.inv.providers) {
    if (leaving.has(provider.id)) continue;
    for (const entry of row.cells.get(provider.id)?.entries ?? []) {
      if (!entry.isLink || entry.linkTo !== removed.path) continue;
      if (row.store && removed.path !== row.store.path) {
        b.unlink(entry.path);
        b.link(entry.path, row.store.path);
      } else {
        b.note(
          `${provider.label} links through ${tildify(removed.path, b.inv.ctx.home)} and will break`,
        );
      }
    }
  }
}

export function addEnable(b: Builder, row: Row, id: ProviderId): "needs-share" | undefined {
  const provider = providerOf(b.inv, id);
  const cell = row.cells.get(id);
  if (!cell) return undefined;
  if (!row.store) {
    return cell.loads.length > 0 ? undefined : "needs-share";
  }
  for (const entry of cell.entries) if (entry.broken) b.unlink(entry.path);
  const live = cell.entries.filter((entry) => !entry.broken);
  if (provider.readsStore) {
    if (cell.denied) b.setDeny(provider, row.name, false);
    return undefined;
  }
  if (live.length > 0) return undefined;
  const slot = linkSlot(provider, row.name);
  if (lexists(slot) && !cell.entries.some((entry) => entry.path === slot)) {
    throw new PlanError(`${tildify(slot, b.inv.ctx.home)} already exists and is not a skill`);
  }
  b.link(slot, row.store.path);
  return undefined;
}

export function addDisable(
  b: Builder,
  row: Row,
  id: ProviderId,
  leaving: ReadonlySet<ProviderId>,
): void {
  const provider = providerOf(b.inv, id);
  const cell = row.cells.get(id);
  if (!cell) return;
  const home = b.inv.ctx.home;
  for (const entry of cell.entries) {
    if (entry.isLink) {
      b.unlink(entry.path);
    } else {
      b.trash(entry.path);
      b.note(
        row.store
          ? `${provider.label}'s own copy goes to the trash; the store copy stays`
          : `${tildify(entry.path, home)} is the only copy. It goes to the trash; press m instead to share it`,
      );
    }
    retargetDependents(b, row, entry, leaving);
  }
  if (provider.readsStore && row.store && !cell.denied) b.setDeny(provider, row.name, true);
}

function enableOutcome(
  b: Builder,
  title: string,
  noop: string,
  needsShare: boolean,
  row: Row,
): Outcome {
  if (needsShare) {
    return {
      kind: "needs-share",
      message: `${row.name} is not in ~/.agents/skills yet. Share it first so every tool can link to one copy.`,
    };
  }
  return b.build(title, noop);
}

export function planToggle(inv: Inventory, row: Row, id: ProviderId): Outcome {
  const provider = providerOf(inv, id);
  const cell = row.cells.get(id);
  const b = builder(inv);
  if (cell && cell.loads.length > 0) {
    addDisable(b, row, id, new Set([id]));
    return b.build(`Turn off ${row.name} for ${provider.label}`, "Already off");
  }
  const needsShare = addEnable(b, row, id) === "needs-share";
  return enableOutcome(
    b,
    `Turn on ${row.name} for ${provider.label}`,
    "Already on",
    needsShare,
    row,
  );
}

export function planSet(
  inv: Inventory,
  row: Row,
  ids: readonly ProviderId[],
  on: boolean,
): Outcome {
  const b = builder(inv);
  const targets = ids.filter((id) => {
    const loads = (row.cells.get(id)?.loads.length ?? 0) > 0;
    return on
      ? !loads || row.cells.get(id)?.kind === "broken"
      : loads || row.cells.get(id)?.kind === "broken";
  });
  const labels = targets.map((id) => providerOf(inv, id).label).join(", ");
  if (!on) {
    const leaving = new Set(targets);
    for (const id of targets) addDisable(b, row, id, leaving);
    return b.build(`Turn off ${row.name} for ${labels}`, "Already off everywhere");
  }
  let needsShare = false;
  for (const id of targets) needsShare = addEnable(b, row, id) === "needs-share" || needsShare;
  return enableOutcome(
    b,
    `Turn on ${row.name} for ${labels}`,
    "Already on everywhere",
    needsShare,
    row,
  );
}

/** Turns many skills on or off for one tool, always asking first. */
export function planSetMany(
  inv: Inventory,
  rows: readonly Row[],
  { id, on }: { readonly id: ProviderId; readonly on: boolean },
): Outcome {
  const provider = providerOf(inv, id);
  const b = builder(inv);
  let changed = 0;
  for (const row of rows) {
    const cell = row.cells.get(id);
    const loads = (cell?.loads.length ?? 0) > 0;
    if (loads === on && cell?.kind !== "broken") continue;
    if (!on) {
      addDisable(b, row, id, new Set([id]));
    } else if (addEnable(b, row, id) === "needs-share") {
      b.note(`${row.name} is left out because it is not in the shared folder yet`);
      continue;
    }
    changed += 1;
  }
  b.ask();
  return b.build(
    `Turn ${on ? "on" : "off"} ${skillCount(changed)} for ${provider.label}`,
    on ? "Already on" : "Already off",
  );
}

function skillCount(count: number): string {
  return count === 1 ? "1 skill" : `${count} skills`;
}

/** Space on a row: turn it on everywhere unless that is already true, then off everywhere. */
export function planToggleRow(inv: Inventory, row: Row): Outcome {
  const ids = inv.providers.map((provider) => provider.id);
  const allOn = ids.every((id) => (row.cells.get(id)?.loads.length ?? 0) > 0);
  return planSet(inv, row, ids, !allOn);
}

export function addFix(b: Builder, row: Row): void {
  for (const provider of b.inv.providers) {
    const cell = row.cells.get(provider.id);
    if (!cell) continue;
    const live = cell.entries.filter((entry) => !entry.broken);
    for (const entry of cell.entries) {
      if (entry.broken) {
        b.unlink(entry.path);
        if (
          row.store &&
          !provider.readsStore &&
          live.length === 0 &&
          entry.path === linkSlot(provider, row.name)
        ) {
          b.link(entry.path, row.store.path);
        }
        continue;
      }
      if (!row.store) continue;
      if (entry.realPath === row.store.realPath) {
        if (provider.readsStore && !cell.denied) b.unlink(entry.path);
        continue;
      }
      if (hashDir(entry.realPath as string) !== hashDir(row.store.realPath)) continue;
      if (entry.isLink) b.unlink(entry.path);
      else b.trash(entry.path);
      if (!provider.readsStore) b.link(entry.path, row.store.path);
    }
  }
}

export function planFix(inv: Inventory, row: Row): Outcome {
  const b = builder(inv);
  addFix(b, row);
  return b.build(`Clean up ${row.name}`, "Nothing to clean up automatically");
}

export function planFixMany(inv: Inventory, rows: readonly Row[]): Outcome {
  const b = builder(inv);
  for (const row of rows) addFix(b, row);
  b.ask();
  return b.build(`Clean up ${skillCount(rows.length)}`, "Nothing to clean up automatically");
}

export function planFixAll(inv: Inventory): Outcome {
  const b = builder(inv);
  for (const row of inv.rows) addFix(b, row);
  for (const stale of inv.staleDenies)
    b.setDeny(providerOf(inv, stale.provider), stale.name, false);
  b.ask();
  return b.build("Clean up every skill", "Nothing to clean up automatically");
}

interface Copy {
  readonly realPath: string;
  readonly providers: readonly ProviderId[];
}

function distinctCopies(inv: Inventory, row: Row): Copy[] {
  const byPath = new Map<string, ProviderId[]>();
  for (const provider of inv.providers) {
    for (const entry of row.cells.get(provider.id)?.entries ?? []) {
      if (entry.broken || !entry.realPath || entry.realPath === row.store?.realPath) continue;
      byPath.set(entry.realPath, [...(byPath.get(entry.realPath) ?? []), provider.id]);
    }
  }
  const byHash = new Map<string, Copy>();
  for (const [realPath, providers] of byPath) {
    const hash = hashDir(realPath);
    const seen = byHash.get(hash);
    byHash.set(
      hash,
      seen ? { ...seen, providers: [...seen.providers, ...providers] } : { realPath, providers },
    );
  }
  return [...byHash.values()];
}

function isInsideProviderDir(inv: Inventory, target: string): boolean {
  return inv.providers.some((provider) =>
    provider.dirs.some((dir) => NodePath.dirname(target) === realOr(dir)),
  );
}

/** Makes `source` the store copy and points every provider's entry for the skill at it. */
function adopt(b: Builder, row: Row, source: string): void {
  const inv = b.inv;
  const storePath = NodePath.join(inv.ctx.storeDir, row.name);
  const ownFolder = isInsideProviderDir(inv, source);
  if (ownFolder) b.move(source, storePath);
  else b.link(storePath, source);
  const sourceHash = hashDir(source);
  for (const provider of inv.providers) {
    for (const entry of row.cells.get(provider.id)?.entries ?? []) {
      if (entry.broken) {
        b.unlink(entry.path);
        continue;
      }
      if (entry.isLink && entry.linkTo === storePath) continue;
      const movedHere = ownFolder && !entry.isLink && entry.realPath === source;
      if (movedHere) {
        if (!provider.readsStore) b.link(entry.path, storePath);
        continue;
      }
      if (entry.realPath !== source && hashDir(entry.realPath as string) !== sourceHash) {
        if (entry.isLink) b.unlink(entry.path);
        else b.trash(entry.path);
        b.note(`${provider.label}'s different copy is replaced by the shared one`);
      } else if (entry.isLink) {
        b.unlink(entry.path);
      } else {
        b.trash(entry.path);
      }
      if (!provider.readsStore) b.link(entry.path, storePath);
    }
  }
}

/** Puts one copy in ~/.agents/skills and links every tool that had a copy to it. */
export function planShare(inv: Inventory, row: Row, prefer?: ProviderId | "store"): Outcome {
  const b = builder(inv);
  b.ask();
  const copies = distinctCopies(inv, row);
  const option = (copy: Copy) => {
    const path = tildify(copy.realPath, inv.ctx.home);
    const edited = lastEdited(copy.realPath);
    return {
      id: copy.providers[0] as ProviderId,
      label: `${copy.providers.map((id) => providerOf(inv, id).label).join(" and ")} (${path})`,
      path,
      tools: copy.providers,
      ...(edited ? { editedAt: edited.toISOString() } : {}),
    };
  };
  if (row.store) {
    const store = row.store;
    const differing = copies.filter(
      (copy) => hashDir(copy.realPath) !== hashDir(row.store!.realPath),
    );
    if (differing.length === 0) {
      addFix(b, row);
      return b.build(`Share ${row.name}`, "Every tool already uses the store copy");
    }
    if (prefer === undefined) {
      return {
        kind: "choose",
        title: `Copies of ${row.name} differ. Which one should every tool use?`,
        options: [
          {
            ...option({
              realPath: store.realPath,
              providers: inv.providers.flatMap(({ id }) =>
                row.cells.get(id)?.loads.includes(store.realPath) ? [id] : [],
              ),
            }),
            id: "store",
            label: `The shared copy (${tildify(store.path, inv.ctx.home)})`,
            path: tildify(store.path, inv.ctx.home),
          },
          ...differing.map(option),
        ],
      };
    }
    if (prefer === "store") {
      for (const provider of inv.providers) {
        for (const entry of row.cells.get(provider.id)?.entries ?? []) {
          if (entry.broken || entry.realPath === row.store.realPath) continue;
          if (entry.isLink) b.unlink(entry.path);
          else b.trash(entry.path);
          if (!provider.readsStore) b.link(entry.path, row.store.path);
        }
      }
      return b.build(`Use the store copy of ${row.name} everywhere`, "Nothing to change");
    }
    const chosen = differing.find((copy) => copy.providers.includes(prefer));
    if (!chosen) throw new PlanError(`${prefer} has no separate copy of ${row.name}`);
    if (NodeFS.lstatSync(row.store.path).isSymbolicLink()) b.unlink(row.store.path);
    else b.trash(row.store.path);
    adopt(b, row, chosen.realPath);
    return b.build(
      `Use ${providerOf(inv, prefer).label}'s copy of ${row.name} everywhere`,
      "Nothing to change",
    );
  }
  if (copies.length === 0) return { kind: "noop", message: "No working copy to share" };
  let chosen = copies[0] as Copy;
  if (copies.length > 1) {
    const match =
      prefer && prefer !== "store"
        ? copies.find((copy) => copy.providers.includes(prefer))
        : undefined;
    if (!match) {
      return {
        kind: "choose",
        title: `Copies of ${row.name} differ. Which one goes into the store?`,
        options: copies.map(option),
      };
    }
    chosen = match;
  }
  adopt(b, row, chosen.realPath);
  return b.build(`Share ${row.name} through ~/.agents/skills`, "Nothing to change");
}

export function planDelete(inv: Inventory, row: Row): Outcome {
  const b = builder(inv);
  b.ask();
  for (const provider of inv.providers) {
    const cell = row.cells.get(provider.id);
    for (const entry of cell?.entries ?? []) {
      if (entry.isLink) b.unlink(entry.path);
      else b.trash(entry.path);
    }
    if (cell?.denied) b.setDeny(provider, row.name, false);
  }
  if (row.store) {
    if (NodeFS.lstatSync(row.store.path).isSymbolicLink()) b.unlink(row.store.path);
    else b.trash(row.store.path);
  }
  if (row.source) {
    b.edit(sourcesFile(inv.ctx.dataDir), () => {
      const sources = readSources(inv.ctx.dataDir);
      delete sources[row.name];
      return serializeSources(sources);
    });
  }
  return b.build(`Delete ${row.name} from every tool`, "Nothing to delete");
}

export function planNew(inv: Inventory, name: string, content: string): Outcome {
  const b = builder(inv);
  if (inv.rows.some((row) => row.name === name)) throw new PlanError(`${name} already exists`);
  const storePath = NodePath.join(inv.ctx.storeDir, name);
  b.edit(NodePath.join(storePath, "SKILL.md"), () => content);
  for (const provider of inv.providers) {
    if (!provider.readsStore && !provider.optional) b.link(linkSlot(provider, name), storePath);
  }
  return b.build(`Create ${name}`, "Nothing to create");
}
