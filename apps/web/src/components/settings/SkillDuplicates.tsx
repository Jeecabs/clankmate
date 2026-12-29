import {
  isFixableDuplicate,
  type SkillCopy,
  type SkillDuplicateGroup,
} from "@t3tools/client-runtime/state/skills-logic";
import type { SkillAction, SkillTool, SkillToolId } from "@t3tools/contracts/skills";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, FolderIcon, FolderSymlinkIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Button, InlineButton } from "../ui/button";
import { SettingsGroup } from "./SettingsGroup";
import { copyLabel, duplicateReason, duplicateTitle } from "./SkillsSettings.logic";
import { SkillToolIcon } from "./SkillToolIcon";

/** Every duplicated skill, one card per pattern, with where the copies are and what will go. */
export function SkillDuplicates({
  groups,
  tools,
  disabled,
  onBack,
  onOpen,
  onRun,
}: {
  readonly groups: ReadonlyArray<SkillDuplicateGroup>;
  readonly tools: ReadonlyArray<SkillTool>;
  readonly disabled: boolean;
  readonly onBack: () => void;
  readonly onOpen: (skill: string) => void;
  readonly onRun: (action: SkillAction) => void;
}) {
  const gt = useGT();
  const fixable = groups.filter(({ kind }) => isFixableDuplicate(kind));
  const count = groups.reduce((total, { skills }) => total + skills.length, 0);
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-4">
        <div className="-ms-2 flex basis-full @xl/skills:basis-auto">
          <Button size="xs" variant="ghost-muted" onClick={onBack}>
            <ArrowLeftIcon />
            <T>All skills</T>
          </Button>
        </div>
        <h3 className="min-w-0 flex-1 text-sm font-medium">
          {gt`${plural({ count }, { one: part`${{ count }} duplicated skill`, other: part`${{ count }} duplicated skills` })}`}
        </h3>
        {fixable.length > 1 ? (
          <Button
            size="xs"
            disabled={disabled}
            onClick={() =>
              onRun({ kind: "fix-many", names: fixable.flatMap(({ skills }) => skills) })
            }
          >
            <T>Clean up all</T>
          </Button>
        ) : null}
      </div>
      {groups.map((group) => (
        <DuplicateGroup
          key={group.key}
          group={group}
          tools={tools}
          disabled={disabled}
          onOpen={onOpen}
          onRun={onRun}
        />
      ))}
    </div>
  );
}

function DuplicateGroup({
  group,
  tools,
  disabled,
  onOpen,
  onRun,
}: {
  readonly group: SkillDuplicateGroup;
  readonly tools: ReadonlyArray<SkillTool>;
  readonly disabled: boolean;
  readonly onOpen: (skill: string) => void;
  readonly onRun: (action: SkillAction) => void;
}) {
  const locale = useLocale();
  const messages = useMessages();
  const { kind, skills, copies } = group;
  const affected = new Set(copies.flatMap((copy) => (copy.kind === kind ? copy.tools : [])));
  const names = new Intl.ListFormat(locale).format(
    tools.flatMap(({ id, label }) => (affected.has(id) ? [label] : [])),
  );
  const title = duplicateTitle({ kind, skills, tools: names }, messages);
  const fixable = isFixableDuplicate(kind);
  const only = skills.length === 1 ? skills.at(0) : undefined;
  const decide = (skill: string) => (
    <Button
      size="xs"
      variant="outline"
      disabled={disabled}
      onClick={() => onRun({ kind: "share", name: skill })}
    >
      {kind === "version" ? <T>Choose version</T> : <T>Share one copy</T>}
    </Button>
  );
  return (
    <SettingsGroup divided={false} role="group" aria-label={title}>
      <div className="grid grid-cols-1 gap-3 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0 flex-1 basis-64">
            <h4 className="text-sm font-medium wrap-anywhere">{title}</h4>
            <p className="text-sm text-muted-foreground">
              {duplicateReason(kind, names, messages)}
            </p>
          </div>
          {fixable ? (
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => onRun({ kind: "fix-many", names: skills })}
            >
              <T>Clean up</T>
            </Button>
          ) : only === undefined ? null : (
            decide(only)
          )}
        </div>
        <SkillCopyMap copies={copies} tools={tools} />
        {only !== undefined ? null : fixable ? (
          <ul className="columns-2 gap-x-6 text-xs @2xl/skills:columns-3 @4xl/skills:columns-4">
            {skills.map((skill) => (
              <li key={skill} className="flex min-w-0 py-0.5">
                <InlineButton tone="muted" className="min-w-0 shrink" onClick={() => onOpen(skill)}>
                  <span className="truncate">{skill}</span>
                </InlineButton>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="grid gap-1">
            {skills.map((skill) => (
              <li key={skill} className="flex items-center justify-between gap-4 text-sm">
                <InlineButton className="min-w-0 shrink" onClick={() => onOpen(skill)}>
                  <span className="truncate">{skill}</span>
                </InlineButton>
                {decide(skill)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingsGroup>
  );
}

/** Each folder a duplicated skill sits in, the tools that read it there, and what becomes of it. */
export function SkillCopyMap({
  copies,
  tools,
}: {
  readonly copies: ReadonlyArray<SkillCopy>;
  readonly tools: ReadonlyArray<SkillTool>;
}) {
  const messages = useMessages();
  const undecided = copies.some(({ kind }) => kind === "version" || kind === "separate");
  return (
    <ul className="grid rounded-lg bg-muted/40 px-3 py-1.5 @2xl/skills:grid-cols-[minmax(0,max-content)_1fr_max-content] @2xl/skills:gap-x-8">
      {copies.map((copy) => {
        const Icon = copy.kind === "link" ? FolderSymlinkIcon : FolderIcon;
        const stays = copy.kind === "shared" || undecided;
        return (
          <li
            key={copy.path}
            className={cn(
              "grid gap-x-4 gap-y-1 py-1.5 text-xs @2xl/skills:col-span-3 @2xl/skills:grid-cols-subgrid @2xl/skills:items-center",
              !stays && "text-muted-foreground",
            )}
          >
            <span className="flex min-w-0 items-start gap-2">
              <Icon aria-hidden className="mt-px size-3.5 shrink-0 opacity-70" />
              <span className="min-w-0 font-mono wrap-anywhere">{copy.path}</span>
            </span>
            <span className="ps-5.5 @2xl/skills:ps-0">
              <ToolNames ids={copy.tools} tools={tools} />
            </span>
            <span className={cn("ps-5.5 @2xl/skills:ps-0", stays && "font-medium")}>
              {copyLabel(copy.kind, undecided, messages)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function ToolNames({
  ids,
  tools,
}: {
  readonly ids: ReadonlyArray<SkillToolId>;
  readonly tools: ReadonlyArray<SkillTool>;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {tools.flatMap(({ id, label }) =>
        ids.includes(id)
          ? [
              <span key={id} className="inline-flex items-center gap-1.5">
                <SkillToolIcon tool={id} label={label} />
                {label}
              </span>,
            ]
          : [],
      )}
    </span>
  );
}
