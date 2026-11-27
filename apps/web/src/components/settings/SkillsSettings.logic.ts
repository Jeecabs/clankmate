import type {
  SkillCell,
  SkillInventory,
  SkillIssue,
  SkillRow,
  SkillStep,
  SkillToolId,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

export type SkillsFilter = "all" | "attention";

/** Skills matching every word of the search, in name or description, optionally only problems. */
export function filterSkillRows(
  rows: ReadonlyArray<SkillRow>,
  search: string,
  filter: SkillsFilter,
): SkillRow[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter === "attention" && !row.attention) return false;
    const haystack = `${row.name} ${row.description ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** A tool loads the skill unless the cell is off; a broken link alone loads nothing. */
export function cellLoads(cell: SkillCell | undefined): boolean {
  return cell !== undefined && cell.loadsFrom.length > 0;
}

function toolLabel(inventory: SkillInventory, id: SkillToolId | undefined): string {
  return inventory.providers.find((tool) => tool.id === id)?.label ?? id ?? "";
}

const CELL_COPY = {
  on: msg("Uses the shared copy"),
  own: msg("Uses its own copy"),
  drift: msg("Uses its own copy, which differs from the shared one"),
  twice: msg("Loads it twice"),
  broken: msg("Has a broken link"),
  off: msg("Off"),
  denied: msg("Turned off in its config"),
} as const;

export function cellText(cell: SkillCell | undefined, resolve: MessageResolver): string {
  return resolve(CELL_COPY[cell?.kind ?? "off"]);
}

/** The folder or file behind a cell, for the detail view. */
export function cellPlace(cell: SkillCell | undefined): string | undefined {
  if (!cell) return undefined;
  if (cell.kind === "denied") return cell.configFile;
  return cell.brokenAt ?? cell.linkedAt ?? cell.ownAt ?? cell.linksTo ?? cell.loadsFrom[0];
}

export function issueText(
  issue: SkillIssue,
  inventory: SkillInventory,
  resolve: MessageResolver,
): string {
  const tool = toolLabel(inventory, issue.provider);
  const path = issue.values.path ?? "";
  switch (issue.code) {
    case "broken-link":
      return resolve(msg("{tool} has a broken link at {path}"), { tool, path });
    case "loaded-twice":
      return resolve(
        msg("{tool} already reads the shared folder, so the link at {path} loads it twice"),
        { tool, path },
      );
    case "own-copy-matches":
      return resolve(msg("{tool} keeps its own copy at {path}, identical to the shared one"), {
        tool,
        path,
      });
    case "own-copy-differs":
      return resolve(msg("{tool} keeps its own copy at {path}, and it differs"), { tool, path });
    case "link-elsewhere-matches":
      return resolve(msg("{tool} links to {path}, a copy identical to the shared one"), {
        tool,
        path,
      });
    case "link-elsewhere-differs":
      return resolve(msg("{tool} links to {path}, a copy that differs from the shared one"), {
        tool,
        path,
      });
    case "not-in-store":
      return resolve(msg("Not in the shared folder, so only {tools} can use it"), {
        tools: issue.values.tools ?? "",
      });
    case "no-frontmatter":
      return resolve(msg("SKILL.md has no frontmatter, so Codex and Pi skip it"));
    case "bad-frontmatter":
      return resolve(msg("SKILL.md frontmatter is not valid YAML"));
    case "no-description":
      return resolve(msg("SKILL.md has no description, so Codex and Pi skip it"));
    case "long-description":
      return resolve(msg("The description is {length} characters; the limit is 1024"), {
        length: issue.values.length ?? "",
      });
    case "no-name":
      return resolve(msg("SKILL.md has no name"));
    case "bad-name":
      return resolve(msg("The name {name} breaks the Agent Skills naming rules"), {
        name: issue.values.name ?? "",
      });
    case "name-mismatch":
      return resolve(msg("The name {name} differs from its folder {folder}"), {
        name: issue.values.name ?? "",
        folder: issue.values.folder ?? "",
      });
  }
}

export function stepText(step: SkillStep, resolve: MessageResolver): string {
  switch (step.op) {
    case "link":
      return resolve(msg("Link {path} to {target}"), { path: step.path, target: step.target });
    case "unlink":
      return resolve(msg("Remove the link at {path}"), { path: step.path });
    case "trash":
      return resolve(msg("Move {path} to the trash"), { path: step.path });
    case "move":
      return resolve(msg("Move {from} to {to}"), { from: step.from, to: step.to });
    case "copy":
      return resolve(msg("Copy the skill into {to}"), { to: step.to });
    case "write":
      return step.remove
        ? resolve(msg("Delete {path}"), { path: step.path })
        : resolve(msg("Update {path}"), { path: step.path });
  }
}
