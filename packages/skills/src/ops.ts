import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { tildify } from "./providers.ts";

export type Op =
  | { readonly op: "link"; readonly path: string; readonly target: string }
  | { readonly op: "unlink"; readonly path: string }
  | { readonly op: "trash"; readonly path: string }
  | { readonly op: "move"; readonly from: string; readonly to: string }
  | { readonly op: "copy"; readonly from: string; readonly to: string }
  | { readonly op: "write"; readonly path: string; readonly content: string | null };

/** What an op did, with enough detail to reverse it. */
export type Done =
  | { readonly op: "link"; readonly path: string; readonly target: string }
  | { readonly op: "unlink"; readonly path: string; readonly target: string }
  | { readonly op: "move"; readonly from: string; readonly to: string }
  | { readonly op: "copy"; readonly to: string }
  | {
      readonly op: "write";
      readonly path: string;
      readonly before: string | null;
      readonly content: string | null;
    };

export interface Plan {
  readonly title: string;
  readonly ops: readonly Op[];
  /** Plans that move real folders or rewrite another tool's config are shown before they run. */
  readonly confirm: boolean;
  readonly notes: readonly string[];
}

const SKIP_ON_COPY = new Set([".git", "node_modules", ".DS_Store"]);

function exists(target: string): boolean {
  try {
    NodeFS.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function moveDir(from: string, to: string): void {
  if (exists(to)) throw new Error(`${to} already exists`);
  NodeFS.mkdirSync(NodePath.dirname(to), { recursive: true });
  try {
    NodeFS.renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    NodeFS.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    NodeFS.rmSync(from, { recursive: true, force: true });
  }
}

function trashPath(trashDir: string, target: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = `${stamp}-${NodePath.basename(target)}`;
  let candidate = NodePath.join(trashDir, base);
  for (let suffix = 2; exists(candidate); suffix++)
    candidate = NodePath.join(trashDir, `${base}-${suffix}`);
  return candidate;
}

function readOptional(file: string): string | null {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function writeAtomic(file: string, content: string | null): void {
  if (content === null) {
    NodeFS.rmSync(file, { force: true });
    return;
  }
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const temp = `${file}.t3-skills-${process.pid}.tmp`;
  NodeFS.writeFileSync(temp, content);
  try {
    NodeFS.chmodSync(temp, NodeFS.statSync(file).mode);
  } catch {}
  NodeFS.renameSync(temp, file);
}

function runOp(op: Op, dataDir: string): Done {
  switch (op.op) {
    case "link": {
      if (exists(op.path)) throw new Error(`${op.path} already exists`);
      NodeFS.mkdirSync(NodePath.dirname(op.path), { recursive: true });
      NodeFS.symlinkSync(op.target, op.path, "dir");
      return { op: "link", path: op.path, target: op.target };
    }
    case "unlink": {
      if (!NodeFS.lstatSync(op.path).isSymbolicLink()) throw new Error(`${op.path} is not a link`);
      const target = NodeFS.readlinkSync(op.path);
      NodeFS.unlinkSync(op.path);
      return { op: "unlink", path: op.path, target };
    }
    case "trash": {
      const to = trashPath(NodePath.join(dataDir, "trash"), op.path);
      moveDir(op.path, to);
      return { op: "move", from: op.path, to };
    }
    case "move": {
      moveDir(op.from, op.to);
      return { op: "move", from: op.from, to: op.to };
    }
    case "copy": {
      if (exists(op.to)) throw new Error(`${op.to} already exists`);
      NodeFS.mkdirSync(NodePath.dirname(op.to), { recursive: true });
      NodeFS.cpSync(op.from, op.to, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (source) => !SKIP_ON_COPY.has(NodePath.basename(source)),
      });
      return { op: "copy", to: op.to };
    }
    case "write": {
      const before = readOptional(op.path);
      writeAtomic(op.path, op.content);
      return { op: "write", path: op.path, before, content: op.content };
    }
  }
}

export function inverse(done: Done): Op {
  switch (done.op) {
    case "link":
      return { op: "unlink", path: done.path };
    case "unlink":
      return { op: "link", path: done.path, target: done.target };
    case "move":
      return { op: "move", from: done.to, to: done.from };
    case "copy":
      return { op: "trash", path: done.to };
    case "write":
      return { op: "write", path: done.path, content: done.before };
  }
}

/** Runs every op or none: a failure reverses the ops that already ran. */
export function applyOps(ops: readonly Op[], dataDir: string): Done[] {
  const done: Done[] = [];
  try {
    for (const op of ops) done.push(runOp(op, dataDir));
  } catch (error) {
    for (const step of done.toReversed()) {
      try {
        runOp(inverse(step), dataDir);
      } catch {}
    }
    throw error;
  }
  return done;
}

export function describeOp(op: Op, home: string): string {
  const t = (value: string) => tildify(value, home);
  switch (op.op) {
    case "link":
      return `link ${t(op.path)} → ${op.target}`;
    case "unlink":
      return `remove link ${t(op.path)}`;
    case "trash":
      return `move ${t(op.path)} to the trash`;
    case "move":
      return `move ${t(op.from)} → ${t(op.to)}`;
    case "copy":
      return `copy into ${t(op.to)}`;
    case "write":
      return op.content === null ? `delete ${t(op.path)}` : `update ${t(op.path)}`;
  }
}
