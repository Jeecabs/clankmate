import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";

import { builder, PlanError, type Outcome } from "./plan.ts";
import { expandHome, type ProviderId } from "./providers.ts";
import { hashDir, type Inventory } from "./scan.ts";
import { parseSkillFile, type SkillMeta } from "./skillFile.ts";
import { readSources, serializeSources, sourcesFile, type SourceRecord } from "./sources.ts";

export interface Source {
  readonly display: string;
  readonly url?: string;
  readonly local?: string;
  readonly ref?: string;
  readonly subpath: string;
}

export interface Fetched {
  readonly root: string;
  readonly commit?: string;
  cleanup(): void;
}

export interface Found {
  readonly name: string;
  readonly dir: string;
  readonly subpath: string;
  readonly meta: SkillMeta;
}

const SHORTHAND = /^([\w.-]+)\/([\w.-]+)((?:\/[^/\s]+)*)$/;
const GITHUB_TREE =
  /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:tree|blob)\/([^/]+)(?:\/(.*))?$/;

export function parseSource(input: string, cwd: string, home: string): Source {
  const display = input.trim();
  if (!display) throw new PlanError("Type a GitHub repo, git URL or folder");
  const expanded = expandHome(display, home);
  const local = NodePath.resolve(cwd, expanded);
  if (NodeFS.existsSync(local)) return { display, local, subpath: "." };
  const tree = GITHUB_TREE.exec(display);
  if (tree) {
    const subpath = (tree[4] ?? "").replace(/\/SKILL\.md$/, "").replace(/\/+$/, "") || ".";
    return {
      display,
      url: `https://github.com/${tree[1]}/${tree[2]}.git`,
      ref: tree[3] as string,
      subpath,
    };
  }
  if (/^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(display))
    return { display, url: display, subpath: "." };
  const short = SHORTHAND.exec(display);
  if (short && !display.startsWith(".")) {
    return {
      display,
      url: `https://github.com/${short[1]}/${short[2]}.git`,
      subpath: short[3] ? short[3].slice(1) : ".",
    };
  }
  throw new PlanError(`Can't find ${display}: not a folder, git URL or owner/repo`);
}

function git(args: readonly string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "git",
      args,
      { cwd, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.trim().split("\n").at(-1) || error.message));
        else resolve(stdout.trim());
      },
    );
  });
}

export async function fetchSource(source: Source): Promise<Fetched> {
  if (source.local) return { root: source.local, cleanup() {} };
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-skills-"));
  const cleanup = () => NodeFS.rmSync(root, { recursive: true, force: true });
  try {
    const args = [
      "clone",
      "--depth",
      "1",
      "--quiet",
      ...(source.ref ? ["--branch", source.ref] : []),
      source.url as string,
      root,
    ];
    await git(args);
    return { root, commit: await git(["rev-parse", "HEAD"], root), cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

const SKIP = new Set([".git", "node_modules"]);

export function findSkills(root: string, subpath: string): Found[] {
  const start = NodePath.resolve(root, subpath);
  if (!start.startsWith(NodePath.resolve(root)))
    throw new PlanError("That path leaves the repository");
  const found: Found[] = [];
  const read = (dir: string): SkillMeta =>
    parseSkillFile(NodeFS.readFileSync(NodePath.join(dir, "SKILL.md"), "utf8"));
  const walk = (dir: string, depth: number) => {
    if (NodeFS.existsSync(NodePath.join(dir, "SKILL.md"))) {
      const meta = read(dir);
      const rel = NodePath.relative(root, dir) || ".";
      const folder = rel === "." ? undefined : NodePath.basename(dir);
      const name = folder ?? meta.name ?? NodePath.basename(root).replace(/\.git$/, "");
      found.push({ name, dir, subpath: rel, meta });
      return;
    }
    if (depth >= 5) return;
    let names: NodeFS.Dirent[];
    try {
      names = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of names.toSorted((a, b) => a.name.localeCompare(b.name))) {
      if (dirent.isDirectory() && !SKIP.has(dirent.name) && !dirent.name.startsWith(".")) {
        walk(NodePath.join(dir, dirent.name), depth + 1);
      } else if (dirent.isDirectory() && (dirent.name === ".claude" || dirent.name === ".agents")) {
        walk(NodePath.join(dir, dirent.name), depth + 1);
      }
    }
  };
  walk(start, 0);
  return found;
}

export function planInstall(
  inv: Inventory,
  source: Source,
  fetched: Fetched,
  skills: readonly Found[],
  providers: readonly ProviderId[],
  options: { link?: boolean } = {},
): Outcome {
  const b = builder(inv);
  const records: Record<string, SourceRecord> = {};
  for (const skill of skills) {
    if (!/^[\w.-]+$/.test(skill.name))
      throw new PlanError(`"${skill.name}" can't be a folder name`);
    const storePath = NodePath.join(inv.ctx.storeDir, skill.name);
    const row = inv.rows.find((candidate) => candidate.name === skill.name);
    if (row?.store) {
      b.ask();
      if (NodeFS.lstatSync(row.store.path).isSymbolicLink()) b.unlink(row.store.path);
      else b.trash(row.store.path);
      b.note(`${skill.name} replaces the copy already in the store`);
    }
    if (options.link && source.local) b.link(storePath, skill.dir);
    else b.copy(skill.dir, storePath);
    for (const id of providers) {
      const provider = inv.providers.find((candidate) => candidate.id === id);
      const cell = row?.cells.get(id);
      if (!provider) continue;
      if (provider.readsStore) {
        if (cell?.denied) b.setDeny(provider, skill.name, false);
        continue;
      }
      if (cell?.entries.some((entry) => !entry.broken && entry.realPath === row?.store?.realPath))
        continue;
      if (cell?.entries.some((entry) => !entry.broken)) {
        b.note(
          `${provider.label} keeps its own copy of ${skill.name}; share it to switch to this one`,
        );
        continue;
      }
      for (const entry of cell?.entries ?? []) b.unlink(entry.path);
      b.link(NodePath.join(provider.dirs[0] as string, skill.name), storePath);
    }
    if (source.url) {
      records[skill.name] = {
        source: source.display,
        url: source.url,
        ...(source.ref ? { ref: source.ref } : {}),
        subpath: skill.subpath,
        ...(fetched.commit ? { commit: fetched.commit } : {}),
        installedAt: new Date().toISOString(),
      };
    }
  }
  if (Object.keys(records).length > 0) {
    b.edit(sourcesFile(inv.ctx.dataDir), () =>
      serializeSources({ ...readSources(inv.ctx.dataDir), ...records }),
    );
  }
  const title =
    skills.length === 1
      ? `Install ${skills[0]?.name}`
      : `Install ${skills.length} skills from ${source.display}`;
  return b.build(title, "Nothing to install");
}

export interface UpdateCheck {
  readonly name: string;
  readonly status: "changed" | "same" | "missing" | "failed";
  readonly detail?: string;
}

/** Fetches each recorded source once and replaces store copies whose content changed. */
export async function planUpdate(
  inv: Inventory,
  names: readonly string[],
): Promise<{ outcome: Outcome; checks: UpdateCheck[]; cleanup(): void }> {
  const b = builder(inv);
  b.ask();
  const sources = readSources(inv.ctx.dataDir);
  const checks: UpdateCheck[] = [];
  const fetches = new Map<string, Promise<Fetched>>();
  const cleanups: Array<() => void> = [];
  const next: Record<string, SourceRecord> = {};
  for (const name of names) {
    const record = sources[name];
    const row = inv.rows.find((candidate) => candidate.name === name);
    if (!record || !row?.store) {
      checks.push({ name, status: "missing", detail: "No recorded source" });
      continue;
    }
    const key = `${record.url}#${record.ref ?? ""}`;
    if (!fetches.has(key)) {
      const pending = fetchSource({
        display: record.source,
        url: record.url,
        subpath: ".",
        ...(record.ref ? { ref: record.ref } : {}),
      });
      pending.then(
        (fetched) => cleanups.push(fetched.cleanup),
        () => {},
      );
      fetches.set(key, pending);
    }
    let fetched: Fetched;
    try {
      fetched = await (fetches.get(key) as Promise<Fetched>);
    } catch (error) {
      checks.push({ name, status: "failed", detail: (error as Error).message });
      continue;
    }
    const dir = NodePath.resolve(fetched.root, record.subpath);
    if (!NodeFS.existsSync(NodePath.join(dir, "SKILL.md"))) {
      checks.push({
        name,
        status: "failed",
        detail: `${record.subpath} no longer holds a SKILL.md`,
      });
      continue;
    }
    if (hashDir(dir) === hashDir(row.store.realPath)) {
      checks.push({ name, status: "same" });
      continue;
    }
    checks.push({ name, status: "changed" });
    if (NodeFS.lstatSync(row.store.path).isSymbolicLink()) b.unlink(row.store.path);
    else b.trash(row.store.path);
    b.copy(dir, row.store.path);
    next[name] = {
      ...record,
      ...(fetched.commit ? { commit: fetched.commit } : {}),
      installedAt: new Date().toISOString(),
    };
  }
  if (Object.keys(next).length > 0) {
    b.edit(sourcesFile(inv.ctx.dataDir), () => serializeSources({ ...sources, ...next }));
  }
  const changed = checks.filter((check) => check.status === "changed").length;
  return {
    outcome: b.build(
      `Update ${changed} skill${changed === 1 ? "" : "s"}`,
      "Everything is up to date",
    ),
    checks,
    cleanup: () => {
      for (const cleanup of cleanups) cleanup();
    },
  };
}
