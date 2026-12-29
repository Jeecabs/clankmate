import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";

import { codexDeniedNames, piDeniedNames } from "./configs.ts";
import type { Context, Provider, ProviderId } from "./providers.ts";
import { parseSkillFile, skillFileIssues, type Issue, type SkillMeta } from "./skillFile.ts";
import { readSources, type SourceRecord } from "./sources.ts";

/** One folder entry inside a provider's skill folder. */
export interface Entry {
  readonly path: string;
  readonly isLink: boolean;
  /** Absolute target of the link's first hop. */
  readonly linkTo?: string;
  readonly realPath?: string;
  readonly broken: boolean;
}

export interface StoreCopy {
  readonly path: string;
  readonly realPath: string;
}

export type CellKind = "on" | "own" | "drift" | "twice" | "broken" | "off" | "denied";

export interface Cell {
  readonly kind: CellKind;
  readonly entries: readonly Entry[];
  readonly denied: boolean;
  /** Real folders this provider ends up loading for the skill. */
  readonly loads: readonly string[];
}

export interface RowIssue extends Issue {
  readonly provider?: ProviderId;
  /** `fix` runs it without asking for a decision; `share` needs the share action. */
  readonly remedy?: "fix" | "share";
}

export interface Row {
  readonly name: string;
  readonly store?: StoreCopy;
  readonly meta: SkillMeta;
  readonly metaPath?: string;
  readonly cells: ReadonlyMap<ProviderId, Cell>;
  readonly issues: readonly RowIssue[];
  readonly source?: SourceRecord;
}

export interface Inventory {
  readonly ctx: Context;
  readonly providers: readonly Provider[];
  readonly rows: readonly Row[];
  readonly configErrors: readonly string[];
  readonly staleDenies: ReadonlyArray<{ provider: ProviderId; name: string }>;
}

function isDir(target: string): boolean {
  try {
    return NodeFS.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function hasSkillFile(dir: string): boolean {
  return NodeFS.existsSync(NodePath.join(dir, "SKILL.md"));
}

export function readEntries(dir: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  let dirents: NodeFS.Dirent[];
  try {
    dirents = NodeFS.readdirSync(dir, { withFileTypes: true });
  } catch {
    return entries;
  }
  for (const dirent of dirents) {
    if (dirent.name.startsWith(".")) continue;
    const entryPath = NodePath.join(dir, dirent.name);
    if (dirent.isSymbolicLink()) {
      const linkTo = NodePath.resolve(dir, NodeFS.readlinkSync(entryPath));
      let realPath: string | undefined;
      try {
        realPath = NodeFS.realpathSync(entryPath);
      } catch {}
      if (realPath === undefined) {
        entries.set(dirent.name, { path: entryPath, isLink: true, linkTo, broken: true });
      } else if (isDir(realPath) && hasSkillFile(realPath)) {
        entries.set(dirent.name, {
          path: entryPath,
          isLink: true,
          linkTo,
          realPath,
          broken: false,
        });
      }
    } else if (dirent.isDirectory() && hasSkillFile(entryPath)) {
      entries.set(dirent.name, {
        path: entryPath,
        isLink: false,
        realPath: NodeFS.realpathSync(entryPath),
        broken: false,
      });
    }
  }
  return entries;
}

const HASH_SKIP = new Set([".git", "node_modules", ".DS_Store"]);
const hashCache = new Map<string, string>();

/** Content hash of a skill folder, so two copies can be called identical or different. */
export function hashDir(dir: string): string {
  const cached = hashCache.get(dir);
  if (cached) return cached;
  const hash = NodeCrypto.createHash("sha1");
  const walk = (current: string, relative: string, depth: number) => {
    if (depth > 8) return;
    let names: string[];
    try {
      names = NodeFS.readdirSync(current).toSorted();
    } catch {
      return;
    }
    for (const name of names) {
      if (HASH_SKIP.has(name)) continue;
      const full = NodePath.join(current, name);
      const rel = relative ? `${relative}/${name}` : name;
      let stat: NodeFS.Stats;
      try {
        stat = NodeFS.statSync(full);
      } catch {
        hash.update(`broken:${rel}\0`);
        continue;
      }
      if (stat.isDirectory()) walk(full, rel, depth + 1);
      else if (stat.size <= 20_000_000)
        hash.update(`${rel}\0`).update(NodeFS.readFileSync(full)).update("\0");
      else hash.update(`${rel}\0${stat.size}\0`);
    }
  };
  walk(dir, "", 0);
  const digest = hash.digest("hex");
  hashCache.set(dir, digest);
  return digest;
}

/** When any file in a skill folder last changed, to tell versions that differ apart. */
export function lastEdited(dir: string): Date | undefined {
  let latest = 0;
  const walk = (current: string, depth: number) => {
    if (depth > 8) return;
    try {
      for (const name of NodeFS.readdirSync(current)) {
        if (HASH_SKIP.has(name)) continue;
        const full = NodePath.join(current, name);
        const stat = NodeFS.lstatSync(full);
        if (stat.isDirectory()) walk(full, depth + 1);
        else latest = Math.max(latest, stat.mtimeMs);
      }
    } catch {}
  };
  walk(dir, 0);
  return latest > 0 ? new Date(latest) : undefined;
}

export function clearHashCache(): void {
  hashCache.clear();
}

function readMeta(dir: string): SkillMeta {
  try {
    return parseSkillFile(NodeFS.readFileSync(NodePath.join(dir, "SKILL.md"), "utf8"));
  } catch {
    return { frontmatter: "missing" };
  }
}

function readText(file: string): string | undefined {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function visibleProviders(ctx: Context): Provider[] {
  return ctx.providers.filter(
    (provider) => !provider.optional || provider.dirs.some((dir) => NodeFS.existsSync(dir)),
  );
}

function cellFor(
  provider: Provider,
  entries: readonly Entry[],
  store: StoreCopy | undefined,
  denied: boolean,
): Cell {
  const live = entries.filter((entry) => !entry.broken).map((entry) => entry.realPath as string);
  // A Codex `name` selector switches off every copy with that name, not just the store's.
  let loads = provider.deny?.kind === "codex-config" && denied ? [] : live;
  if (provider.readsStore && store && !denied) loads = [...loads, store.realPath];
  const base = { entries, denied, loads };
  if (entries.some((entry) => entry.broken)) return { ...base, kind: "broken" };
  if (loads.length > 1) return { ...base, kind: "twice" };
  const only = loads[0];
  if (only === undefined) return { ...base, kind: denied ? "denied" : "off" };
  if (store && only === store.realPath) return { ...base, kind: "on" };
  if (store && hashDir(only) !== hashDir(store.realPath)) return { ...base, kind: "drift" };
  return { ...base, kind: "own" };
}

function rowIssues(
  row: Omit<Row, "issues">,
  providers: readonly Provider[],
  home: string,
): RowIssue[] {
  const issues: RowIssue[] = [];
  const short = (value: string) =>
    value.startsWith(home) ? "~" + value.slice(home.length) : value;
  for (const provider of providers) {
    const cell = row.cells.get(provider.id);
    if (!cell) continue;
    for (const entry of cell.entries) {
      if (entry.broken) {
        issues.push({
          level: "error",
          code: "broken-link",
          provider: provider.id,
          remedy: "fix",
          text: `${provider.label} has a broken link at ${short(entry.path)}`,
          values: { path: short(entry.path) },
        });
        continue;
      }
      if (!row.store || entry.realPath === row.store.realPath) {
        if (row.store && provider.readsStore && !cell.denied) {
          issues.push({
            level: "warn",
            code: "loaded-twice",
            provider: provider.id,
            remedy: "fix",
            text: `${provider.label} already reads the store, so the link in ${short(NodePath.dirname(entry.path))} loads it twice`,
            values: { path: short(entry.path) },
          });
        }
        continue;
      }
      const same = hashDir(entry.realPath as string) === hashDir(row.store.realPath);
      const what = entry.isLink
        ? `${provider.label} links to ${short(entry.realPath as string)} instead of the store`
        : `${provider.label} keeps its own copy`;
      issues.push(
        same
          ? {
              level: "warn",
              code: entry.isLink ? "link-elsewhere-matches" : "own-copy-matches",
              provider: provider.id,
              remedy: "fix",
              text: `${what}; it matches the store`,
              values: { path: short(entry.isLink ? (entry.realPath as string) : entry.path) },
            }
          : {
              level: "warn",
              code: entry.isLink ? "link-elsewhere-differs" : "own-copy-differs",
              provider: provider.id,
              remedy: "share",
              text: `${what}, and it differs from the store`,
              values: { path: short(entry.isLink ? (entry.realPath as string) : entry.path) },
            },
      );
    }
  }
  if (!row.store) {
    const holders = providers.filter((provider) =>
      row.cells.get(provider.id)?.entries.some((entry) => !entry.broken),
    );
    if (holders.length > 0) {
      issues.push({
        level: "info",
        code: "not-in-store",
        remedy: "share",
        text: `Not in the store; only ${holders.map((provider) => provider.label).join(" and ")} can use it`,
        values: { tools: holders.map((provider) => provider.label).join(", ") },
      });
    }
  }
  if (row.metaPath) issues.push(...skillFileIssues(row.name, row.meta));
  return issues;
}

export function scan(ctx: Context): Inventory {
  clearHashCache();
  const providers = visibleProviders(ctx);
  const configErrors: string[] = [];
  const denies = new Map<ProviderId, Set<string>>();
  for (const provider of providers) {
    if (!provider.deny) continue;
    const text = readText(provider.deny.file);
    if (provider.deny.kind === "codex-config") {
      denies.set(provider.id, codexDeniedNames(text));
    } else {
      const result = piDeniedNames(text, ctx.storeDir, ctx.home);
      if (result.error) configErrors.push(result.error);
      denies.set(provider.id, result.names);
    }
  }

  const storeEntries = readEntries(ctx.storeDir);
  const providerEntries = new Map<ProviderId, Map<string, Entry[]>>();
  for (const provider of providers) {
    const byName = new Map<string, Entry[]>();
    for (const dir of provider.dirs) {
      if (NodePath.resolve(dir) === NodePath.resolve(ctx.storeDir)) continue;
      for (const [name, entry] of readEntries(dir))
        byName.set(name, [...(byName.get(name) ?? []), entry]);
    }
    providerEntries.set(provider.id, byName);
  }

  const names = new Set<string>(storeEntries.keys());
  for (const byName of providerEntries.values()) for (const name of byName.keys()) names.add(name);

  const sources = readSources(ctx.dataDir);
  const rows: Row[] = [];
  for (const name of [...names].toSorted()) {
    const storeEntry = storeEntries.get(name);
    const store =
      storeEntry && !storeEntry.broken && storeEntry.realPath
        ? { path: storeEntry.path, realPath: storeEntry.realPath }
        : undefined;
    const cells = new Map<ProviderId, Cell>();
    for (const provider of providers) {
      const entries = providerEntries.get(provider.id)?.get(name) ?? [];
      cells.set(
        provider.id,
        cellFor(provider, entries, store, denies.get(provider.id)?.has(name) ?? false),
      );
    }
    const metaDir =
      store?.realPath ??
      [...cells.values()].flatMap((cell) => cell.entries).find((entry) => !entry.broken)?.realPath;
    const base = {
      name,
      ...(store ? { store } : {}),
      meta: metaDir ? readMeta(metaDir) : ({ frontmatter: "missing" } as const),
      ...(metaDir ? { metaPath: NodePath.join(metaDir, "SKILL.md") } : {}),
      cells,
      ...(sources[name] ? { source: sources[name] } : {}),
    };
    rows.push({ ...base, issues: rowIssues(base, providers, ctx.home) });
  }

  const staleDenies: Array<{ provider: ProviderId; name: string }> = [];
  for (const [provider, set] of denies) {
    for (const name of set) if (!names.has(name)) staleDenies.push({ provider, name });
  }
  return { ctx, providers, rows, configErrors, staleDenies };
}

export function needsAttention(row: Row): boolean {
  return row.issues.some((issue) => issue.level !== "info");
}
