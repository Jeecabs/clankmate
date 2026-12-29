import {
  SkillToolId,
  type SkillInventory,
  type SkillIssueCode,
  type SkillRow,
} from "@t3tools/contracts/skills";

/**
 * What is wrong with a skill, by what the user would do about it. Several issue codes can be one
 * problem: a copied folder and a link to some other folder are both a spare copy.
 */
export type SkillProblemKind =
  | "broken-link"
  | "unreadable"
  | "differs"
  | "separate"
  | "loaded-twice"
  | "spare-copy"
  | "naming";

/** `null` is a fact about the skill, not a problem. */
const PROBLEM_BY_CODE: Readonly<Record<SkillIssueCode, SkillProblemKind | null>> = {
  "broken-link": "broken-link",
  "no-frontmatter": "unreadable",
  "bad-frontmatter": "unreadable",
  "no-description": "unreadable",
  "own-copy-differs": "differs",
  "link-elsewhere-differs": "differs",
  "loaded-twice": "loaded-twice",
  "own-copy-matches": "spare-copy",
  "link-elsewhere-matches": "spare-copy",
  "long-description": "naming",
  "no-name": "naming",
  "bad-name": "naming",
  "name-mismatch": "naming",
  "not-in-store": null,
};

/** Worst first: what stops a skill loading comes before what only leaves clutter. */
const PROBLEM_ORDER: ReadonlyArray<SkillProblemKind> = [
  "broken-link",
  "unreadable",
  "differs",
  "separate",
  "loaded-twice",
  "spare-copy",
  "naming",
];

const DUPLICATE_PROBLEMS: ReadonlySet<SkillProblemKind> = new Set([
  "differs",
  "separate",
  "loaded-twice",
  "spare-copy",
]);

/** Whether the problem is an extra copy, which `skillDuplicateGroups` lays out. */
export function isDuplicateProblem(kind: SkillProblemKind): boolean {
  return DUPLICATE_PROBLEMS.has(kind);
}

export interface SkillProblem {
  readonly kind: SkillProblemKind;
  readonly skills: number;
  /** The tools it happens in, in the inventory's order; empty when it is the skill itself. */
  readonly tools: ReadonlyArray<SkillToolId>;
}

/** The tools a row has this problem in, or null when the row does not have it. */
export function skillProblemTools(
  row: SkillRow,
  kind: SkillProblemKind,
): ReadonlySet<SkillToolId> | null {
  if (kind === "separate") {
    const folders = separateFolders(row);
    return folders.size > 1 ? new Set([...folders.values()].flat()) : null;
  }
  const issues = row.issues.filter((issue) => PROBLEM_BY_CODE[issue.code] === kind);
  if (issues.length === 0) return null;
  return new Set(issues.flatMap((issue) => (issue.provider ? [issue.provider] : [])));
}

/** Every problem on the machine, counted by skill, so 55 warnings read as the two things behind them. */
export function skillProblems(inventory: SkillInventory): ReadonlyArray<SkillProblem> {
  return PROBLEM_ORDER.flatMap((kind) => {
    const affected = inventory.rows.flatMap((row) => skillProblemTools(row, kind) ?? []);
    if (affected.length === 0) return [];
    const tools = new Set(affected.flatMap((ids) => [...ids]));
    return [
      {
        kind,
        skills: affected.length,
        tools: inventory.providers.flatMap((tool) => (tools.has(tool.id) ? [tool.id] : [])),
      },
    ];
  });
}

/** Skills with any problem at all. */
export function countProblemSkills(rows: ReadonlyArray<SkillRow>): number {
  return rows.filter((row) => PROBLEM_ORDER.some((kind) => skillProblemTools(row, kind) !== null))
    .length;
}

/** Skills "fix-all" would change; the rest need the user to pick a copy or edit the file. */
export function countFixableSkills(rows: ReadonlyArray<SkillRow>): number {
  return rows.filter((row) => row.issues.some((issue) => issue.remedy === "fix")).length;
}

/** Whether the tool loads the skill; a broken link alone loads nothing. */
export function skillLoadsIn(row: SkillRow, tool: SkillToolId): boolean {
  return (row.cells[tool]?.loadsFrom.length ?? 0) > 0;
}

/** One place a duplicated skill sits, and so what cleaning up does with it. */
export type SkillCopyKind =
  /** The copy every tool can use. It stays. */
  | "shared"
  /** A second way into the shared copy, for a tool that already reads it. The link goes. */
  | "link"
  /** A tool's own folder with the same contents. It goes to the trash. */
  | "spare"
  /** The same contents somewhere no tool owns. Tools stop using it, and it stays there. */
  | "outside"
  /** Contents that differ from the shared copy, so the user has to pick one. */
  | "version"
  /** A tool's own copy of a skill that has no shared copy yet. */
  | "separate";

export interface SkillCopy {
  readonly path: string;
  readonly kind: SkillCopyKind;
  /** The tools that load the skill from here. */
  readonly tools: ReadonlyArray<SkillToolId>;
}

const COPY_BY_CODE: Readonly<Partial<Record<SkillIssueCode, SkillCopyKind>>> = {
  "loaded-twice": "link",
  "own-copy-matches": "spare",
  "own-copy-differs": "version",
  "link-elsewhere-matches": "outside",
  "link-elsewhere-differs": "version",
};

/** Folders tools load a skill from while it has no shared copy. */
function separateFolders(row: SkillRow): ReadonlyMap<string, ReadonlyArray<SkillToolId>> {
  const folders = new Map<string, ReadonlyArray<SkillToolId>>();
  if (row.store !== undefined) return folders;
  for (const tool of SkillToolId.literals) {
    const path = row.cells[tool]?.ownAt ?? row.cells[tool]?.linksTo;
    if (path !== undefined) folders.set(path, [...(folders.get(path) ?? []), tool]);
  }
  return folders;
}

/** Everywhere a duplicated skill sits, the shared copy first; empty for a skill in one place. */
export function skillCopies(
  row: SkillRow,
  tools: SkillInventory["providers"],
): ReadonlyArray<SkillCopy> {
  const extras = new Map<string, SkillCopy>();
  for (const issue of row.issues) {
    const kind = COPY_BY_CODE[issue.code];
    const path = issue.values.path;
    if (kind === undefined || path === undefined || issue.provider === undefined) continue;
    const known = extras.get(path);
    extras.set(path, {
      path,
      // A folder one tool links to is that folder's owner's spare copy, when it has an owner.
      kind: known === undefined || known.kind === "outside" ? kind : known.kind,
      tools: [...(known?.tools ?? []), issue.provider],
    });
  }
  const separate = [...separateFolders(row)].map(([path, ids]): SkillCopy => ({
    path,
    kind: "separate",
    tools: ids,
  }));
  const shared: ReadonlyArray<SkillCopy> =
    row.store === undefined
      ? []
      : [
          {
            path: row.store,
            kind: "shared",
            tools: tools.flatMap(({ id, readsStore }) => {
              const cell = row.cells[id];
              if (!cell || cell.loadsFrom.length === 0) return [];
              const own = cell.ownAt === undefined && cell.linksTo === undefined ? 0 : 1;
              const loadsShared =
                cell.linkedAt !== undefined || (readsStore && cell.loadsFrom.length > own);
              return loadsShared ? [id] : [];
            }),
          },
        ];
  const copies = [...shared, ...extras.values(), ...separate];
  return copies.length > 1 ? copies : [];
}

/** What a group of duplicates is about: the copy that most needs a decision. */
export type SkillDuplicateKind = Exclude<SkillCopyKind, "shared">;

const DUPLICATE_ORDER: ReadonlyArray<SkillDuplicateKind> = [
  "version",
  "separate",
  "spare",
  "outside",
  "link",
];

/** Skills duplicated in the same way: the same folders, read by the same tools. */
export interface SkillDuplicateGroup {
  readonly key: string;
  readonly kind: SkillDuplicateKind;
  readonly skills: ReadonlyArray<string>;
  /** Paths name the folders that hold the skills, or the skill's own when it is the only one. */
  readonly copies: ReadonlyArray<SkillCopy>;
}

/** Whether cleaning up needs no decision from the user. */
export function isFixableDuplicate(kind: SkillDuplicateKind): boolean {
  return kind !== "version" && kind !== "separate";
}

/**
 * Duplicated skills by pattern, so 37 skills with one cause are one thing to look at. Groups that
 * need a decision come first, then the largest.
 */
export function skillDuplicateGroups(
  inventory: SkillInventory,
): ReadonlyArray<SkillDuplicateGroup> {
  const groups = new Map<string, { rows: SkillRow[]; copies: ReadonlyArray<SkillCopy> }>();
  for (const row of inventory.rows) {
    const copies = skillCopies(row, inventory.providers).map((copy) =>
      copy.path.endsWith(`/${row.name}`) || copy.path.endsWith(`\\${row.name}`)
        ? { ...copy, path: copy.path.slice(0, -(row.name.length + 1)) }
        : copy,
    );
    if (copies.length === 0) continue;
    const key = JSON.stringify(copies);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { rows: [row], copies });
  }
  const found: SkillDuplicateGroup[] = [];
  for (const [key, { rows, copies }] of groups) {
    const kind = DUPLICATE_ORDER.find((candidate) =>
      copies.some((copy) => copy.kind === candidate),
    );
    if (kind === undefined) continue;
    const only = rows.length === 1 ? rows.at(0) : undefined;
    found.push({
      key,
      kind,
      skills: rows.map((row) => row.name),
      copies: only ? skillCopies(only, inventory.providers) : copies,
    });
  }
  return found.sort(
    (a, b) =>
      Number(isFixableDuplicate(a.kind)) - Number(isFixableDuplicate(b.kind)) ||
      b.skills.length - a.skills.length,
  );
}

/** Skills matching every word of the search, in name or description, optionally with one problem. */
export function filterSkillRows(
  rows: ReadonlyArray<SkillRow>,
  search: string,
  problem: SkillProblemKind | null,
): ReadonlyArray<SkillRow> {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (problem !== null && skillProblemTools(row, problem) === null) return false;
    const haystack = `${row.name} ${row.description ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
