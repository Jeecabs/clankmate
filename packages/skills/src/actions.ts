import * as NodeCrypto from "node:crypto";

import { fetchSource, findSkills, parseSource, planInstall, planUpdate } from "./install.ts";
import { commit, lastUndoable, undoLast, type JournalEntry } from "./journal.ts";
import type { Plan } from "./ops.ts";
import {
  PlanError,
  planDelete,
  planFix,
  planFixAll,
  planFixMany,
  planNew,
  planSet,
  planSetMany,
  planShare,
  planToggle,
  type Outcome,
} from "./plan.ts";
import type { Context, ProviderId } from "./providers.ts";
import { scan, type Inventory, type Row } from "./scan.ts";
import { isValidSkillName, skillTemplate } from "./skillFile.ts";

export type SkillAction =
  | { readonly kind: "toggle"; readonly name: string; readonly provider: ProviderId }
  | {
      readonly kind: "set";
      readonly name: string;
      readonly providers: readonly ProviderId[];
      readonly on: boolean;
    }
  | {
      readonly kind: "set-many";
      readonly names: readonly string[];
      readonly provider: ProviderId;
      readonly on: boolean;
    }
  | { readonly kind: "fix"; readonly name: string }
  | { readonly kind: "fix-many"; readonly names: readonly string[] }
  | { readonly kind: "fix-all" }
  | { readonly kind: "share"; readonly name: string; readonly prefer?: ProviderId | "store" }
  | { readonly kind: "delete"; readonly name: string }
  | { readonly kind: "create"; readonly name: string }
  | {
      readonly kind: "install";
      readonly source: string;
      readonly names: readonly string[];
      readonly providers: readonly ProviderId[];
      readonly link: boolean;
    }
  | { readonly kind: "update"; readonly names?: readonly string[] };

export interface Planned {
  readonly outcome: Outcome;
  cleanup(): void;
}

function rowNamed(inv: Inventory, name: string): Row {
  const row = inv.rows.find((candidate) => candidate.name === name);
  if (!row) throw new PlanError(`No skill named ${name}`);
  return row;
}

/** Rows for the names, each once, so a repeated name cannot plan the same change twice. */
function rowsNamed(inv: Inventory, names: readonly string[]): Row[] {
  return [...new Set(names)].map((name) => rowNamed(inv, name));
}

/** Turns a request from any interface into the same plan the CLI would make. */
export async function planAction(ctx: Context, action: SkillAction, cwd: string): Promise<Planned> {
  const inv = scan(ctx);
  const done = (outcome: Outcome): Planned => ({ outcome, cleanup() {} });
  switch (action.kind) {
    case "toggle":
      return done(planToggle(inv, rowNamed(inv, action.name), action.provider));
    case "set":
      return done(planSet(inv, rowNamed(inv, action.name), action.providers, action.on));
    case "fix":
      return done(planFix(inv, rowNamed(inv, action.name)));
    case "set-many":
      return done(
        planSetMany(inv, rowsNamed(inv, action.names), { id: action.provider, on: action.on }),
      );
    case "fix-many":
      return done(planFixMany(inv, rowsNamed(inv, action.names)));
    case "fix-all":
      return done(planFixAll(inv));
    case "share":
      return done(planShare(inv, rowNamed(inv, action.name), action.prefer));
    case "delete":
      return done(planDelete(inv, rowNamed(inv, action.name)));
    case "create":
      if (!isValidSkillName(action.name)) {
        throw new PlanError(
          "Use lowercase letters, numbers and single hyphens, up to 64 characters",
        );
      }
      return done(planNew(inv, action.name, skillTemplate(action.name)));
    case "install": {
      const source = parseSource(action.source, cwd, ctx.home);
      const fetched = await fetchSource(source);
      try {
        const wanted = new Set(action.names);
        const found = findSkills(fetched.root, source.subpath).filter(
          (skill) => wanted.size === 0 || wanted.has(skill.name),
        );
        if (found.length === 0) throw new PlanError(`No SKILL.md found in ${action.source}`);
        const outcome = planInstall(inv, source, fetched, found, action.providers, {
          link: action.link,
        });
        return { outcome, cleanup: fetched.cleanup };
      } catch (error) {
        fetched.cleanup();
        throw error;
      }
    }
    case "update": {
      const names =
        action.names && action.names.length > 0
          ? action.names
          : inv.rows.filter((row) => row.source).map((row) => row.name);
      if (names.length === 0) {
        return done({ kind: "noop", message: "No skills were installed from git" });
      }
      const { outcome, cleanup } = await planUpdate(inv, names);
      return { outcome, cleanup };
    }
  }
}

/** Identifies a plan's exact steps, so applying refuses a plan that changed since it was shown. */
export function planFingerprint(plan: Plan): string {
  return NodeCrypto.createHash("sha1").update(JSON.stringify(plan.ops)).digest("hex");
}

export type ApplyResult =
  | { readonly kind: "applied"; readonly title: string }
  | { readonly kind: "changed" }
  | { readonly kind: "not-a-plan"; readonly outcome: Outcome };

export async function applyAction(
  ctx: Context,
  action: SkillAction,
  cwd: string,
  expectedFingerprint?: string,
): Promise<ApplyResult> {
  const { outcome, cleanup } = await planAction(ctx, action, cwd);
  try {
    if (outcome.kind !== "plan") return { kind: "not-a-plan", outcome };
    if (expectedFingerprint && planFingerprint(outcome.plan) !== expectedFingerprint) {
      return { kind: "changed" };
    }
    commit(outcome.plan, ctx.dataDir);
    return { kind: "applied", title: outcome.plan.title };
  } finally {
    cleanup();
  }
}

export interface FoundSkill {
  readonly name: string;
  readonly description?: string;
  readonly replaces: boolean;
}

export async function inspectSource(
  ctx: Context,
  input: string,
  cwd: string,
): Promise<{ readonly local: boolean; readonly skills: readonly FoundSkill[] }> {
  const source = parseSource(input, cwd, ctx.home);
  const fetched = await fetchSource(source);
  try {
    const inStore = new Set(
      scan(ctx)
        .rows.filter((row) => row.store)
        .map((row) => row.name),
    );
    const skills = findSkills(fetched.root, source.subpath).map((skill) => ({
      name: skill.name,
      ...(skill.meta.description ? { description: skill.meta.description } : {}),
      replaces: inStore.has(skill.name),
    }));
    return { local: source.local !== undefined, skills };
  } finally {
    fetched.cleanup();
  }
}

export function undoLastChange(ctx: Context): JournalEntry | undefined {
  return undoLast(ctx.dataDir);
}

export function lastChange(ctx: Context): JournalEntry | undefined {
  return lastUndoable(ctx.dataDir);
}
