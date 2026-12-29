import type {
  SkillCopyKind,
  SkillDuplicateKind,
  SkillProblem,
} from "@t3tools/client-runtime/state/skills-logic";
import type {
  SkillCell,
  SkillInventory,
  SkillIssue,
  SkillStep,
  SkillToolId,
} from "@t3tools/contracts/skills";
import { msg, part, plural } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

/** One line of the clean-up notice, read after "55 skills need cleaning up". */
export function problemText(
  { kind, skills: count }: SkillProblem,
  tools: string,
  resolve: MessageResolver,
): string {
  switch (kind) {
    case "broken-link":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has a broken link in ${{ tools }}`, other: part`${{ count }} have broken links in ${{ tools }}` })}`,
      );
    case "unreadable":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has a SKILL.md that some tools skip`, other: part`${{ count }} have a SKILL.md that some tools skip` })}`,
      );
    case "differs":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has a different version in ${{ tools }}`, other: part`${{ count }} have a different version in ${{ tools }}` })}`,
      );
    case "separate":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has separate copies in ${{ tools }}`, other: part`${{ count }} have separate copies in ${{ tools }}` })}`,
      );
    case "loaded-twice":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} loads twice in ${{ tools }}`, other: part`${{ count }} load twice in ${{ tools }}` })}`,
      );
    case "spare-copy":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has a spare copy in ${{ tools }}`, other: part`${{ count }} have spare copies in ${{ tools }}` })}`,
      );
    case "naming":
      return resolve(
        msg`${plural({ count }, { one: part`${{ count }} has a name or description some tools may reject`, other: part`${{ count }} have a name or description some tools may reject` })}`,
      );
  }
}

/** Names a group of duplicates: the skill when there is one, or how many share the pattern. */
export function duplicateTitle(
  {
    kind,
    skills,
    tools,
  }: {
    readonly kind: SkillDuplicateKind;
    readonly skills: ReadonlyArray<string>;
    /** The tools with the extra copy, as one phrase. */
    readonly tools: string;
  },
  resolve: MessageResolver,
): string {
  const count = skills.length;
  const skill = skills.at(0) ?? "";
  switch (kind) {
    case "link":
      return resolve(
        msg`${plural({ count }, { "=1": part`${{ skill }} loads twice in ${{ tools }}`, other: part`${{ count }} skills load twice in ${{ tools }}` })}`,
      );
    case "spare":
    case "outside":
      return resolve(
        msg`${plural({ count }, { "=1": part`${{ skill }} has a spare copy`, other: part`${{ count }} skills have a spare copy` })}`,
      );
    case "version":
      return resolve(
        msg`${plural({ count }, { "=1": part`${{ skill }} has versions that differ`, other: part`${{ count }} skills have versions that differ` })}`,
      );
    case "separate":
      return resolve(
        msg`${plural({ count }, { "=1": part`${{ skill }} has separate copies in ${{ tools }}`, other: part`${{ count }} skills have separate copies in ${{ tools }}` })}`,
      );
  }
}

/** Why a group of duplicates can go, or what the user has to decide first. */
export function duplicateReason(
  kind: SkillDuplicateKind,
  tools: string,
  resolve: MessageResolver,
): string {
  switch (kind) {
    case "link":
      return resolve(msg`The shared folder already covers ${{ tools }}, so the links can go.`);
    case "spare":
    case "outside":
      return resolve(msg("The copies are identical."));
    case "version":
      return resolve(msg("Pick the version every tool should use."));
    case "separate":
      return resolve(msg("Share one copy and every tool can use it."));
  }
}

const COPY_LABEL = {
  shared: msg({ context: "the one copy of a skill that is kept" })`Stays`,
  link: msg("Link removed"),
  spare: msg("Moved to the trash"),
  outside: msg("No longer used"),
  version: msg("Different version"),
  separate: msg({ context: "a tool's own copy of a skill" })`Own copy`,
} as const;

/** What cleaning up does with one copy, or what the copy is while the user still has to pick. */
export function copyLabel(
  kind: SkillCopyKind,
  undecided: boolean,
  resolve: MessageResolver,
): string {
  return kind === "shared" && undecided ? resolve(msg("Shared copy")) : resolve(COPY_LABEL[kind]);
}

/** What a plan does, in one line per kind of change; the full list of paths sits behind it. */
export function stepSummary(
  steps: ReadonlyArray<SkillStep>,
  resolve: MessageResolver,
): ReadonlyArray<string> {
  const paths = (op: "link" | "unlink" | "trash") =>
    steps.flatMap((step) => (step.op === op ? [step.path] : []));
  const linked = new Set(paths("link"));
  const cleared = new Set([...paths("unlink"), ...paths("trash")]);
  const lines: string[] = [];
  const trashed = paths("trash").length;
  if (trashed > 0) {
    lines.push(
      resolve(
        msg`${plural({ count: trashed }, { one: part`Moves ${{ count: trashed }} spare folder to the trash`, other: part`Moves ${{ count: trashed }} spare folders to the trash` })}`,
      ),
    );
  }
  // A link removed and made again at one path is the same link, now pointing somewhere else.
  const removed = paths("unlink").filter((path) => !linked.has(path)).length;
  if (removed > 0) {
    lines.push(
      resolve(
        msg`${plural({ count: removed }, { one: part`Removes ${{ count: removed }} extra link`, other: part`Removes ${{ count: removed }} extra links` })}`,
      ),
    );
  }
  const repointed = [...linked].filter((path) => cleared.has(path)).length;
  if (repointed > 0) {
    lines.push(
      resolve(
        msg`${plural({ count: repointed }, { one: part`Points ${{ count: repointed }} link at the shared copy`, other: part`Points ${{ count: repointed }} links at the shared copy` })}`,
      ),
    );
  }
  const added = linked.size - repointed;
  if (added > 0) {
    lines.push(
      resolve(
        msg`${plural({ count: added }, { one: part`Adds ${{ count: added }} link to the shared copy`, other: part`Adds ${{ count: added }} links to the shared copies` })}`,
      ),
    );
  }
  const others = steps.filter(
    (step) => step.op !== "link" && step.op !== "unlink" && step.op !== "trash",
  );
  return [...lines, ...others.map((step) => stepText(step, resolve))];
}

function toolLabel(inventory: SkillInventory, id: SkillToolId | undefined): string {
  return inventory.providers.find((tool) => tool.id === id)?.label ?? id ?? "";
}

const CELL_COPY = {
  on: msg({ context: "a skill is switched on for a tool" })`On`,
  own: msg("On, from its own copy"),
  drift: msg("On, from a different version"),
  twice: msg("On, loaded twice"),
  broken: msg("Off, its link is broken"),
  off: msg({ context: "a skill is switched off for a tool" })`Off`,
  denied: msg({ context: "a skill is switched off for a tool" })`Off`,
} as const;

export function cellText(cell: SkillCell | undefined, resolve: MessageResolver): string {
  return resolve(CELL_COPY[cell?.kind ?? "off"]);
}

/** An issue in a sentence, or null for a duplicate, which the map of its copies shows instead. */
export function issueText(
  issue: SkillIssue,
  inventory: SkillInventory,
  resolve: MessageResolver,
): string | null {
  const tool = toolLabel(inventory, issue.provider);
  const path = issue.values.path ?? "";
  switch (issue.code) {
    case "broken-link":
      return resolve(msg`${{ tool }} has a broken link at ${{ path }}`);
    case "loaded-twice":
    case "own-copy-matches":
    case "own-copy-differs":
    case "link-elsewhere-matches":
    case "link-elsewhere-differs":
      return null;
    case "not-in-store":
      return resolve(
        msg`Not in the shared folder, so only ${{ tools: issue.values.tools ?? "" }} can use it`,
      );
    case "no-frontmatter":
      return resolve(msg("SKILL.md has no frontmatter, so Codex and Pi skip it"));
    case "bad-frontmatter":
      return resolve(msg("SKILL.md frontmatter is not valid YAML"));
    case "no-description":
      return resolve(msg("SKILL.md has no description, so Codex and Pi skip it"));
    case "long-description":
      return resolve(
        msg`The description is ${{ length: issue.values.length ?? "" }} characters; the limit is 1024`,
      );
    case "no-name":
      return resolve(msg("SKILL.md has no name"));
    case "bad-name":
      return resolve(
        msg`The name ${{ name: issue.values.name ?? "" }} breaks the Agent Skills naming rules`,
      );
    case "name-mismatch":
      return resolve(
        msg`The name ${{ name: issue.values.name ?? "" }} differs from its folder ${{ folder: issue.values.folder ?? "" }}`,
      );
  }
}

export function stepText(step: SkillStep, resolve: MessageResolver): string {
  switch (step.op) {
    case "link":
      return resolve(msg`Link ${{ path: step.path }} to ${{ target: step.target }}`);
    case "unlink":
      return resolve(msg`Remove the link at ${{ path: step.path }}`);
    case "trash":
      return resolve(msg`Move ${{ path: step.path }} to the trash`);
    case "move":
      return resolve(msg`Move ${{ from: step.from }} to ${{ to: step.to }}`);
    case "copy":
      return resolve(msg`Copy the skill into ${{ to: step.to }}`);
    case "write":
      return step.remove
        ? resolve(msg`Delete ${{ path: step.path }}`)
        : resolve(msg`Update ${{ path: step.path }}`);
  }
}
