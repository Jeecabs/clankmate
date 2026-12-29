import type { SkillInventory, SkillIssue, SkillRow } from "@t3tools/contracts/skills";
import { describe, expect, it } from "vite-plus/test";

import {
  countFixableSkills,
  countProblemSkills,
  filterSkillRows,
  skillCopies,
  skillDuplicateGroups,
  skillProblems,
} from "./skillsLogic.ts";

const STORE = "~/.agents/skills";

const issue = (
  code: SkillIssue["code"],
  provider: NonNullable<SkillIssue["provider"]>,
  path: string,
): SkillIssue => ({
  level: "warn",
  code,
  text: "",
  provider,
  remedy: code.endsWith("-differs") ? "share" : "fix",
  values: { path },
});

const tool = (id: "claude" | "codex" | "pi" | "gemini", readsStore: boolean) => ({
  id,
  label: id,
  readsStore,
  optional: false,
  folder: `~/.${id}/skills`,
});

/** A shared skill Codex and Pi read from the store, with whatever else the test adds. */
const row = (
  name: string,
  extra: Partial<Pick<SkillRow, "cells" | "issues" | "description">> = {},
): SkillRow => {
  const shared = { kind: "on", loadsFrom: [`${STORE}/${name}`] } as const;
  return {
    name,
    store: `${STORE}/${name}`,
    issues: [],
    attention: (extra.issues?.length ?? 0) > 0,
    ...extra,
    cells: { codex: shared, pi: shared, ...extra.cells },
  };
};

const loadedTwice = (name: string): SkillRow => {
  const link = `~/.pi/skills/${name}`;
  return row(name, {
    cells: {
      pi: {
        kind: "twice",
        linkedAt: link,
        loadsFrom: [`${STORE}/${name}`, `${STORE}/${name}`],
      },
    },
    issues: [issue("loaded-twice", "pi", link)],
  });
};

const ownCopy = (name: string, kind: "own" | "drift"): SkillRow => {
  const own = `~/.claude/skills/${name}`;
  const end = kind === "own" ? "matches" : "differs";
  return row(name, {
    description: "Read PDF files",
    cells: {
      claude: { kind, ownAt: own, loadsFrom: [own] },
      gemini: { kind, linksTo: own, loadsFrom: [own] },
    },
    // Gemini first, as its link must not hide that Claude owns the folder.
    issues: [
      issue(`link-elsewhere-${end}`, "gemini", own),
      issue(`own-copy-${end}`, "claude", own),
    ],
  });
};

const unshared: SkillRow = {
  name: "notes",
  cells: {
    claude: { kind: "own", ownAt: "~/.claude/skills/notes", loadsFrom: ["~/.claude/skills/notes"] },
    codex: { kind: "own", ownAt: "~/.codex/skills/notes", loadsFrom: ["~/.codex/skills/notes"] },
  },
  issues: [],
  attention: false,
};

const inventory: SkillInventory = {
  storeDir: STORE,
  providers: [tool("claude", false), tool("codex", true), tool("pi", true), tool("gemini", false)],
  rows: [
    ownCopy("pdf", "own"),
    loadedTwice("tdd"),
    loadedTwice("triage"),
    row("wizard"),
    ownCopy("teach", "drift"),
    unshared,
  ],
  configErrors: [],
  staleDenies: 0,
};

describe("skills logic", () => {
  it("groups warnings into problems counted by skill, worst first, with tools in order", () => {
    expect(skillProblems(inventory)).toEqual([
      { kind: "differs", skills: 1, tools: ["claude", "gemini"] },
      { kind: "separate", skills: 1, tools: ["claude", "codex"] },
      { kind: "loaded-twice", skills: 2, tools: ["pi"] },
      { kind: "spare-copy", skills: 1, tools: ["claude", "gemini"] },
    ]);
    expect(countFixableSkills(inventory.rows)).toBe(3);
    expect(countProblemSkills(inventory.rows)).toBe(5);
  });

  it("filters by every search word and by one problem", () => {
    const names = (rows: ReadonlyArray<SkillRow>) => rows.map(({ name }) => name);
    expect(names(filterSkillRows(inventory.rows, "read pdf", null))).toEqual(["pdf", "teach"]);
    expect(names(filterSkillRows(inventory.rows, "", "loaded-twice"))).toEqual(["tdd", "triage"]);
  });

  it("maps each copy of a skill to the tools that load it there", () => {
    expect(skillCopies(ownCopy("pdf", "own"), inventory.providers)).toEqual([
      { path: `${STORE}/pdf`, kind: "shared", tools: ["codex", "pi"] },
      { path: "~/.claude/skills/pdf", kind: "spare", tools: ["gemini", "claude"] },
    ]);
    expect(skillCopies(row("wizard"), inventory.providers)).toEqual([]);
  });

  it("groups duplicates by pattern, decisions first and then the largest", () => {
    expect(
      skillDuplicateGroups(inventory).map(({ kind, skills, copies }) => ({
        kind,
        skills,
        folders: copies.map(({ path }) => path),
      })),
    ).toEqual([
      {
        kind: "version",
        skills: ["teach"],
        folders: [`${STORE}/teach`, "~/.claude/skills/teach"],
      },
      {
        kind: "separate",
        skills: ["notes"],
        folders: ["~/.claude/skills/notes", "~/.codex/skills/notes"],
      },
      { kind: "link", skills: ["tdd", "triage"], folders: [STORE, "~/.pi/skills"] },
      { kind: "spare", skills: ["pdf"], folders: [`${STORE}/pdf`, "~/.claude/skills/pdf"] },
    ]);
  });
});
