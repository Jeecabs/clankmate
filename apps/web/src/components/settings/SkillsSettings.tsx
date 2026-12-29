import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  countFixableSkills,
  countProblemSkills,
  filterSkillRows,
  isDuplicateProblem,
  skillCopies,
  skillDuplicateGroups,
  skillLoadsIn,
  skillProblems,
  skillProblemTools,
  type SkillProblem,
  type SkillProblemKind,
} from "@t3tools/client-runtime/state/skills-logic";
import {
  SkillsError,
  type SkillAction,
  type SkillInventory,
  type SkillPreview,
  type SkillRow,
  type SkillSourceContents,
  type SkillTool,
  type SkillToolId,
} from "@t3tools/contracts/skills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { ChevronRightIcon, DownloadIcon, RotateCcwIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { skillsEnvironment } from "../../state/skills";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Skeleton } from "../ui/skeleton";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { SkillCopyMap, SkillDuplicates, ToolNames } from "./SkillDuplicates";
import { cellText, issueText, problemText, stepSummary, stepText } from "./SkillsSettings.logic";
import { SkillToolIcon } from "./SkillToolIcon";

const isSkillsError = Schema.is(SkillsError);

/** A switch the user just flipped, shown before the folders have been read again. */
interface Flip {
  readonly on: boolean;
  /** Null while the change runs; then the scan it was made against, which the next one replaces. */
  readonly settledOn: SkillInventory | null;
}

const flipKey = (skill: string, tool: SkillToolId) => `${tool}:${skill}`;

type Plan = Extract<SkillPreview, { kind: "plan" }>;
type Choice = Extract<SkillPreview, { kind: "choose" }>;

/** A change waiting for the user: a plan to confirm, a copy to choose, or a share to allow first. */
type Pending =
  | {
      readonly kind: "confirm";
      readonly action: SkillAction;
      readonly plan: Plan;
      readonly afterwards?: () => void;
    }
  | {
      readonly kind: "choose";
      readonly name: string;
      readonly choice: Choice;
      readonly afterwards?: () => void;
    }
  | {
      readonly kind: "share-first";
      readonly name: string;
      readonly message: string;
      readonly afterwards: () => void;
    };

export function SkillsSettingsPanel() {
  const setting = useSearchableSetting();
  const { environment } = useSettingsScope();
  const connected = environment?.connection.phase === "connected";
  return (
    <SettingsPageContainer width="wide">
      {connected ? (
        <EnvironmentSkills
          key={environment.environmentId}
          environmentId={environment.environmentId}
        />
      ) : (
        <SettingsSection {...setting("skills")}>
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>Connect an environment to manage the agent skills on its machine.</T>
          </p>
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}

function EnvironmentSkills({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const query = useEnvironmentQuery(skillsEnvironment.inventory({ environmentId, input: {} }));
  const canEdit = useAtomValue(skillsEnvironment.apply.permissionAtom(environmentId));
  const preview = useAtomCommand(skillsEnvironment.preview, {
    label: "preview skills change",
    reportFailure: false,
  });
  const apply = useAtomCommand(skillsEnvironment.apply, {
    label: "change skills",
    reportFailure: false,
  });
  const undo = useAtomCommand(skillsEnvironment.undo, {
    label: "undo skills change",
    reportFailure: false,
  });
  const [search, setSearch] = useState("");
  const [tool, setTool] = useState<SkillToolId | null>(null);
  const [problem, setProblem] = useState<SkillProblemKind | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [flips, setFlips] = useState<ReadonlyMap<string, Flip>>(new Map());
  const [openSkill, setOpenSkill] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const failureText = (error: unknown) =>
    isSkillsError(error) && error.reason !== "failed"
      ? error.detail
      : gt`The skill folders could not be changed.`;

  /** Resolves to whether the folders changed. */
  const commit = async (
    action: SkillAction,
    plan: Plan,
    afterwards?: () => void,
  ): Promise<boolean> => {
    setBusy(true);
    const result = await apply({ environmentId, input: { action, fingerprint: plan.fingerprint } });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt`Skills not changed`,
        description: failureText(squashAtomCommandFailure(result)),
      });
      return false;
    }
    if (result.value.kind === "changed") {
      toastManager.add({
        type: "warning",
        title: gt`The skill folders changed`,
        description: gt`Nothing was changed. Review the new plan.`,
      });
      return run(action, { afterwards });
    }
    if (result.value.kind !== "applied") return false;
    // A flipped switch already shows what happened.
    if (action.kind !== "toggle") {
      const cleanedUp =
        action.kind === "fix" || action.kind === "fix-many" || action.kind === "fix-all";
      toastManager.add({
        type: "success",
        title: cleanedUp ? gt`Skills cleaned up` : result.value.title,
      });
    }
    afterwards?.();
    return true;
  };

  const run = async (
    action: SkillAction,
    options: { readonly confirm?: boolean; readonly afterwards?: (() => void) | undefined } = {},
  ): Promise<boolean> => {
    setBusy(true);
    const result = await preview({ environmentId, input: action });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt`Skills not changed`,
        description: failureText(squashAtomCommandFailure(result)),
      });
      return false;
    }
    const outcome = result.value;
    switch (outcome.kind) {
      case "noop":
        toastManager.add({ type: "info", title: outcome.message });
        return false;
      case "needs-share":
        if (!("name" in action)) return false;
        setPending({
          kind: "share-first",
          name: action.name,
          message: outcome.message,
          afterwards: () => void run(action, options),
        });
        return false;
      case "choose":
        if (!("name" in action)) return false;
        setPending({
          kind: "choose",
          name: action.name,
          choice: outcome,
          ...(options.afterwards ? { afterwards: options.afterwards } : {}),
        });
        return false;
      case "plan":
        if (outcome.confirm || options.confirm) {
          setPending({
            kind: "confirm",
            action,
            plan: outcome,
            ...(options.afterwards ? { afterwards: options.afterwards } : {}),
          });
          return false;
        }
        return commit(action, outcome, options.afterwards);
    }
  };

  const undoLast = async () => {
    setBusy(true);
    const result = await undo({ environmentId, input: {} });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt`Could not undo`,
        description: failureText(squashAtomCommandFailure(result)),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: result.value.title ? gt`Undid ${{ change: result.value.title }}` : gt`Nothing to undo`,
    });
  };

  const inventory = query.data;
  if (inventory === null && query.isPending) {
    return (
      <SettingsSection {...setting("skills")}>
        <div className="grid gap-3 px-4 py-3">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      </SettingsSection>
    );
  }
  if (inventory === null) {
    return (
      <SettingsSection {...setting("skills")}>
        <SettingsRow
          title={gt`Could not read the skill folders`}
          description={query.error ?? gt`This server may be too old to manage skills.`}
          control={
            <Button size="xs" variant="outline" onClick={query.refresh}>
              <T>Retry</T>
            </Button>
          }
        />
      </SettingsSection>
    );
  }

  const problems = skillProblems(inventory);
  const duplicates = reviewing ? skillDuplicateGroups(inventory) : [];
  // A problem that was just cleaned up leaves its filter behind.
  const shownProblem = problems.find(({ kind }) => kind === problem) ?? null;
  const rows = filterSkillRows(inventory.rows, search, shownProblem?.kind ?? null);
  const hasSources = inventory.rows.some((row) => row.source !== undefined);
  const disabled = !canEdit || busy;
  const selected = inventory.rows.find((row) => row.name === openSkill) ?? null;

  const isOn = (row: SkillRow, id: SkillToolId) => {
    const flip = flips.get(flipKey(row.name, id));
    return flip && (flip.settledOn === null || flip.settledOn === inventory)
      ? flip.on
      : skillLoadsIn(row, id);
  };
  const flip = async (row: SkillRow, id: SkillToolId) => {
    const key = flipKey(row.name, id);
    const on = !isOn(row, id);
    setFlips((current) => new Map(current).set(key, { on, settledOn: null }));
    const applied = await run({ kind: "toggle", name: row.name, provider: id });
    setFlips((current) => {
      const next = new Map(current);
      if (applied) next.set(key, { on, settledOn: inventory });
      else next.delete(key);
      return next;
    });
  };

  /** The tools a row has the picked problem in; nothing when the notice already names the only one. */
  const problemPlace = (row: SkillRow, { kind, tools }: SkillProblem) => {
    const affected = tools.length > 1 ? skillProblemTools(row, kind) : null;
    if (!affected?.size) return null;
    const labels = inventory.providers.flatMap(({ id, label }) =>
      affected.has(id) ? [label] : [],
    );
    return new Intl.ListFormat(locale).format(labels);
  };

  return (
    <>
      <SettingsSection
        {...setting("skills")}
        variant="plain"
        headerAction={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {inventory.lastChange ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={disabled}
                    onClick={() => void undoLast()}
                  />
                }
                label={inventory.lastChange.title}
              >
                <RotateCcwIcon />
                <T>Undo last change</T>
              </SharedTooltipTrigger>
            ) : null}
            {hasSources ? (
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => void run({ kind: "update" }, { confirm: true })}
              >
                <T>Update from git</T>
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => setInstalling(true)}
            >
              <DownloadIcon />
              <T>Install skills</T>
            </Button>
          </div>
        }
      >
        <div className="@container/skills grid grid-cols-1 gap-4">
          {problems.length > 0 && duplicates.length === 0 ? (
            <CleanUpNotice
              inventory={inventory}
              problems={problems}
              shown={shownProblem?.kind ?? null}
              disabled={disabled}
              onShow={setProblem}
              onReview={() => setReviewing(true)}
              onCleanUp={() => void run({ kind: "fix-all" })}
            />
          ) : null}
          {inventory.configErrors.map((error) => (
            <p key={error} className="px-3 text-sm text-warning-foreground sm:px-4">
              {gt`A config file could not be read`}: {error}
            </p>
          ))}
          {!canEdit ? (
            <p className="px-3 text-sm text-muted-foreground sm:px-4">
              <T>You can view these skills, but this connection is not allowed to change them.</T>
            </p>
          ) : null}
          {duplicates.length > 0 ? (
            <SkillDuplicates
              groups={duplicates}
              tools={inventory.providers}
              disabled={disabled}
              onBack={() => setReviewing(false)}
              onOpen={setOpenSkill}
              onRun={(action) => void run(action)}
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 px-3 sm:px-4">
                <SkillSearch count={inventory.rows.length} value={search} onChange={setSearch} />
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
                  <ToolFilter inventory={inventory} isOn={isOn} value={tool} onChange={setTool} />
                  {tool === null ? null : (
                    <SetListedSkills
                      rows={rows}
                      tool={tool}
                      disabled={disabled}
                      isOn={isOn}
                      onRun={(action) => void run(action)}
                    />
                  )}
                </div>
              </div>
              {rows.length > 0 ? (
                <ul>
                  {rows.map((row) => (
                    <SkillListRow
                      key={row.name}
                      row={row}
                      tools={inventory.providers.filter(({ id }) => tool === null || id === tool)}
                      single={tool !== null}
                      where={shownProblem ? problemPlace(row, shownProblem) : null}
                      disabled={!canEdit}
                      isOn={isOn}
                      onOpen={() => setOpenSkill(row.name)}
                      onFlip={(id) => void flip(row, id)}
                    />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  {inventory.rows.length === 0 ? (
                    <T>No skills found on this machine.</T>
                  ) : (
                    <T>No skills match.</T>
                  )}
                </p>
              )}
            </>
          )}
        </div>
      </SettingsSection>

      {selected ? (
        <SkillDetailDialog
          environmentId={environmentId}
          row={selected}
          inventory={inventory}
          disabled={disabled}
          isOn={isOn}
          onFlip={(id) => void flip(selected, id)}
          onClose={() => setOpenSkill(null)}
          onRun={(action) => void run(action)}
        />
      ) : null}

      {installing ? (
        <InstallSkillsDialog
          environmentId={environmentId}
          inventory={inventory}
          onClose={() => setInstalling(false)}
          onInstall={(action) => {
            setInstalling(false);
            void run(action, { confirm: true });
          }}
        />
      ) : null}

      <PendingDialog
        pending={pending}
        tools={inventory.providers}
        busy={busy}
        resolve={messages}
        onClose={() => setPending(null)}
        onConfirm={(current) => {
          setPending(null);
          void commit(current.action, current.plan, current.afterwards);
        }}
        onChoose={(current, prefer) => {
          setPending(null);
          void run(
            { kind: "share", name: current.name, prefer },
            current.afterwards ? { afterwards: current.afterwards } : {},
          );
        }}
        onShareFirst={(current) => {
          setPending(null);
          void run({ kind: "share", name: current.name }, { afterwards: current.afterwards });
        }}
      />
    </>
  );
}

/** Why skills need cleaning up, by cause, since one habit usually explains dozens of warnings. */
function CleanUpNotice({
  inventory,
  problems,
  shown,
  disabled,
  onShow,
  onReview,
  onCleanUp,
}: {
  readonly inventory: SkillInventory;
  readonly problems: ReadonlyArray<SkillProblem>;
  readonly shown: SkillProblemKind | null;
  readonly disabled: boolean;
  readonly onShow: (problem: SkillProblemKind | null) => void;
  readonly onReview: () => void;
  readonly onCleanUp: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const count = countProblemSkills(inventory.rows);
  return (
    <SettingsGroup divided={false}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-3 py-3 sm:px-4">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="text-sm font-medium">
            {gt`${plural({ count }, { one: part`${{ count }} skill needs cleaning up`, other: part`${{ count }} skills need cleaning up` })}`}
          </h3>
          <ul className="mt-1 grid gap-0.5">
            {problems.map((problem) => {
              const showing = shown === problem.kind;
              const tools = inventory.providers.flatMap((tool) =>
                problem.tools.includes(tool.id) ? [tool.label] : [],
              );
              return (
                <li
                  key={problem.kind}
                  className={cn("text-sm", showing ? "text-foreground" : "text-muted-foreground")}
                >
                  {problemText(problem, new Intl.ListFormat(locale).format(tools), messages)}
                  {isDuplicateProblem(problem.kind) ? null : (
                    <>
                      {" "}
                      <InlineButton
                        className="ms-1.5"
                        aria-pressed={showing}
                        onClick={() => onShow(showing ? null : problem.kind)}
                      >
                        {showing ? <T>Show all</T> : <T>Show them</T>}
                      </InlineButton>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="flex gap-2">
          {problems.some(({ kind }) => isDuplicateProblem(kind)) ? (
            <Button size="xs" variant="outline" onClick={onReview}>
              <T>Review duplicates</T>
            </Button>
          ) : null}
          {countFixableSkills(inventory.rows) > 0 ? (
            <Button size="xs" disabled={disabled} onClick={onCleanUp}>
              <T>Clean up</T>
            </Button>
          ) : null}
        </div>
      </div>
    </SettingsGroup>
  );
}

function SkillSearch({
  count,
  value,
  onChange,
}: {
  readonly count: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  return (
    <InputGroup
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (event.nativeEvent.isComposing || value === "") return;
        event.preventDefault();
        event.stopPropagation();
        onChange("");
      }}
    >
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="text"
        role="searchbox"
        enterKeyHint="search"
        spellCheck={false}
        autoComplete="off"
        aria-label={gt`Search skills`}
        placeholder={gt`${plural({ count }, { one: part`Search ${{ count }} skill`, other: part`Search ${{ count }} skills` })}`}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {value === "" ? null : (
        <InputGroupAddon align="inline-end">
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Clear search`}
            onClick={() => onChange("")}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

const ALL_TOOLS = "all";

/** Names each logo the rows use, and narrows the list to one tool's switches. */
function ToolFilter({
  inventory,
  isOn,
  value,
  onChange,
}: {
  readonly inventory: SkillInventory;
  readonly isOn: (row: SkillRow, tool: SkillToolId) => boolean;
  readonly value: SkillToolId | null;
  readonly onChange: (tool: SkillToolId | null) => void;
}) {
  const gt = useGT();
  return (
    <div className="min-w-0 overflow-x-auto">
      <ToggleGroup
        aria-label={gt`Show skills for`}
        value={[value ?? ALL_TOOLS]}
        onValueChange={([next]) =>
          onChange(inventory.providers.find((tool) => tool.id === next)?.id ?? null)
        }
      >
        <Toggle value={ALL_TOOLS}>
          <T context="every agent tool, such as Claude and Codex">All</T>
        </Toggle>
        {inventory.providers.map((tool) => (
          <Toggle key={tool.id} value={tool.id}>
            <SkillToolIcon tool={tool.id} label={tool.label} />
            {tool.label}
            <span className="font-normal text-muted-foreground tabular-nums">
              {inventory.rows.filter((row) => isOn(row, tool.id)).length}
            </span>
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** Turns every listed skill on for the picked tool, or off once they all are. */
function SetListedSkills({
  rows,
  tool,
  disabled,
  isOn,
  onRun,
}: {
  readonly rows: ReadonlyArray<SkillRow>;
  readonly tool: SkillToolId;
  readonly disabled: boolean;
  readonly isOn: (row: SkillRow, tool: SkillToolId) => boolean;
  readonly onRun: (action: SkillAction) => void;
}) {
  const gt = useGT();
  // A skill outside the shared folder has to be shared before another tool can use it.
  const off = rows.filter((row) => !isOn(row, tool) && row.store !== undefined);
  const on = off.length > 0;
  const names = (on ? off : rows.filter((row) => isOn(row, tool))).map((row) => row.name);
  const count = names.length;
  if (count < 2) return null;
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={disabled}
      onClick={() => onRun({ kind: "set-many", names, provider: tool, on })}
    >
      {on
        ? gt`${plural({ count }, { one: part`Turn on ${{ count }} skill`, other: part`Turn on ${{ count }} skills` })}`
        : gt`${plural({ count }, { one: part`Turn off ${{ count }} skill`, other: part`Turn off ${{ count }} skills` })}`}
    </Button>
  );
}

function SkillListRow({
  row,
  tools,
  single,
  where,
  disabled,
  isOn,
  onOpen,
  onFlip,
}: {
  readonly row: SkillRow;
  readonly tools: ReadonlyArray<SkillTool>;
  /** One tool is picked, so its switch stands in for the row of logos. */
  readonly single: boolean;
  /** Where the picked problem happens, when that differs from row to row. */
  readonly where: string | null;
  readonly disabled: boolean;
  readonly isOn: (row: SkillRow, tool: SkillToolId) => boolean;
  readonly onOpen: () => void;
  readonly onFlip: (tool: SkillToolId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const on = tools.filter((tool) => isOn(row, tool.id)).map((tool) => tool.id);
  return (
    <li className="relative flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg px-3 py-1.5 hover:bg-accent/40 sm:px-4 @xl/skills:flex-nowrap">
      <div className="min-w-0 flex-1 basis-full @xl/skills:basis-0">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "min-w-0 truncate rounded-sm text-left text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
              on.length === 0 && "text-muted-foreground",
            )}
          >
            {row.name}
          </button>
          {where === null ? (
            <SkillTag row={row} />
          ) : (
            <Badge variant="outline" size="sm">
              {where}
            </Badge>
          )}
        </div>
        {row.description ? (
          <p dir="auto" className="truncate text-xs leading-5 text-muted-foreground">
            {row.description}
          </p>
        ) : null}
      </div>
      {single ? (
        tools.map((tool) => (
          <div key={tool.id} className="relative flex">
            <Switch
              size="sm"
              checked={on.includes(tool.id)}
              disabled={disabled}
              onCheckedChange={() => onFlip(tool.id)}
              aria-label={gt`${{ skill: row.name }} in ${{ tool: tool.label }}`}
            />
          </div>
        ))
      ) : (
        <ToggleGroup
          multiple
          variant="default"
          size="xs"
          value={on}
          disabled={disabled}
          className="relative"
          aria-label={gt`Tools that use ${{ skill: row.name }}`}
        >
          {tools.map((tool) => (
            <SharedTooltipTrigger
              key={tool.id}
              render={
                <Toggle
                  value={tool.id}
                  onPressedChange={() => onFlip(tool.id)}
                  aria-label={gt`${{ skill: row.name }} in ${{ tool: tool.label }}`}
                />
              }
              label={`${tool.label}: ${cellText(row.cells[tool.id], messages)}`}
            >
              <SkillToolIcon
                tool={tool.id}
                label={tool.label}
                className={cn(!on.includes(tool.id) && "opacity-40 grayscale dark:brightness-150")}
              />
            </SharedTooltipTrigger>
          ))}
        </ToggleGroup>
      )}
    </li>
  );
}

/**
 * Names what is unusual about a row. Extra copies are left to the clean-up notice, because a tag
 * on nearly every row says nothing.
 */
function SkillTag({ row }: { readonly row: SkillRow }) {
  const gt = useGT();
  if (skillProblemTools(row, "broken-link") !== null) {
    return <Badge variant="error" size="sm">{gt`Broken link`}</Badge>;
  }
  if (skillProblemTools(row, "unreadable") !== null) {
    return <Badge variant="error" size="sm">{gt`Unreadable`}</Badge>;
  }
  if (skillProblemTools(row, "differs") !== null) {
    return <Badge variant="warning" size="sm">{gt`Versions differ`}</Badge>;
  }
  const only = row.issues.find((issue) => issue.code === "not-in-store")?.values.tools;
  if (only) {
    return <Badge variant="outline" size="sm">{gt`Only in ${{ tools: only }}`}</Badge>;
  }
  return null;
}

function SkillDetailDialog({
  environmentId,
  row,
  inventory,
  disabled,
  isOn,
  onFlip,
  onClose,
  onRun,
}: {
  readonly environmentId: EnvironmentId;
  readonly row: SkillRow;
  readonly inventory: SkillInventory;
  readonly disabled: boolean;
  readonly isOn: (row: SkillRow, tool: SkillToolId) => boolean;
  readonly onFlip: (tool: SkillToolId) => void;
  readonly onClose: () => void;
  readonly onRun: (action: SkillAction) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const file = useEnvironmentQuery(
    row.skillFile ? skillsEnvironment.file({ environmentId, input: { name: row.name } }) : null,
  );
  const fixable = row.issues.some((issue) => issue.remedy === "fix");
  const shareable = row.issues.some((issue) => issue.remedy === "share");
  const off = inventory.providers.filter((tool) => !tool.optional && !isOn(row, tool.id));
  const copies = skillCopies(row, inventory.providers);
  const notes = row.issues.flatMap((issue) => issueText(issue, inventory, messages) ?? []);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>{row.description ?? gt`No description`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="@container/skills grid grid-cols-1 gap-5">
            <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
              {inventory.providers.map((tool) => (
                <li key={tool.id}>
                  <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
                    <SkillToolIcon tool={tool.id} label={tool.label} />
                    <span className="min-w-0 flex-1 truncate">{tool.label}</span>
                    <Switch
                      size="sm"
                      checked={isOn(row, tool.id)}
                      disabled={disabled}
                      onCheckedChange={() => onFlip(tool.id)}
                      aria-label={gt`${{ skill: row.name }} in ${{ tool: tool.label }}`}
                    />
                  </label>
                </li>
              ))}
            </ul>
            {row.issues.length > 0 ? (
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                  <div className="grid min-w-0 flex-1 basis-64 gap-1 text-sm">
                    {copies.length > 0 ? (
                      <h3 className="font-medium">
                        {gt`${plural({ count: copies.length }, { one: part`Found in ${{ count: copies.length }} folder`, other: part`Found in ${{ count: copies.length }} folders` })}`}
                      </h3>
                    ) : null}
                    {notes.map((note) => (
                      <p key={note} className="wrap-anywhere">
                        {note}
                      </p>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    {shareable ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => onRun({ kind: "share", name: row.name })}
                      >
                        {row.store === undefined ? <T>Share one copy</T> : <T>Choose version</T>}
                      </Button>
                    ) : null}
                    {fixable ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => onRun({ kind: "fix", name: row.name })}
                      >
                        <T>Clean up</T>
                      </Button>
                    ) : null}
                  </div>
                </div>
                {copies.length > 0 ? (
                  <SkillCopyMap copies={copies} tools={inventory.providers} />
                ) : null}
              </div>
            ) : null}
            {row.source ? (
              <p className="text-sm wrap-anywhere">
                {gt`Installed from ${{ source: row.source }}`}
              </p>
            ) : null}
            {row.skillFile ? (
              <div className="grid gap-1.5">
                <p className="font-mono text-xs text-muted-foreground">{row.skillFile}</p>
                <pre className="max-h-80 overflow-auto rounded-lg bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap">
                  {file.data?.text ?? (file.error ? file.error : gt`Loading SKILL.md`)}
                </pre>
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="destructive-outline"
            disabled={disabled}
            onClick={() => onRun({ kind: "delete", name: row.name })}
          >
            <T>Delete everywhere</T>
          </Button>
          <div className="flex-1" />
          {off.length > 0 ? (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() =>
                onRun({
                  kind: "set",
                  name: row.name,
                  providers: inventory.providers
                    .filter((tool) => !tool.optional)
                    .map((tool) => tool.id),
                  on: true,
                })
              }
            >
              <T>Turn on for all tools</T>
            </Button>
          ) : null}
          <Button onClick={onClose}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Up to this many changes are listed; more are summed up, with the list a click away. */
const LISTED_STEPS = 6;

function PlanSteps({
  steps,
  resolve,
}: {
  readonly steps: Plan["steps"];
  readonly resolve: ReturnType<typeof useMessages>;
}) {
  const list = (lines: ReadonlyArray<string>) => (
    <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
      {lines.map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- steps repeat paths and are shown in order
        <li key={index} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
  const every = steps.map((step) => stepText(step, resolve));
  if (steps.length <= LISTED_STEPS) return list(every);
  return (
    <>
      {list(stepSummary(steps, resolve))}
      <Collapsible>
        <CollapsibleTrigger
          render={<Button size="xs" variant="ghost-muted" className="group/steps" />}
        >
          <ChevronRightIcon className="transition-transform group-data-panel-open/steps:rotate-90" />
          <T>Every change</T>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="pt-1 text-xs">{list(every)}</div>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

function InstallSkillsDialog({
  environmentId,
  inventory,
  onClose,
  onInstall,
}: {
  readonly environmentId: EnvironmentId;
  readonly inventory: SkillInventory;
  readonly onClose: () => void;
  readonly onInstall: (action: SkillAction) => void;
}) {
  const gt = useGT();
  const inspect = useAtomCommand(skillsEnvironment.inspectSource, {
    label: "look up skills",
    reportFailure: false,
  });
  const [source, setSource] = useState("");
  const [contents, setContents] = useState<SkillSourceContents | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [tools, setTools] = useState<ReadonlySet<SkillToolId>>(
    new Set(inventory.providers.filter((tool) => !tool.optional).map((tool) => tool.id)),
  );
  const [link, setLink] = useState(false);
  const [looking, setLooking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const look = async () => {
    setLooking(true);
    setFailure(null);
    const result = await inspect({ environmentId, input: { source: source.trim() } });
    setLooking(false);
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      setFailure(
        isSkillsError(error) && error.reason !== "failed"
          ? error.detail
          : gt`Could not read that source.`,
      );
      return;
    }
    setContents(result.value);
    setChosen(new Set(result.value.skills.map((skill) => skill.name)));
  };

  const toggle = <A,>(set: ReadonlySet<A>, value: A) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Install skills</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              From a GitHub repo such as <Var>{"anthropics/skills"}</Var>, a git URL, or a folder on
              the server. Skills are copied into the shared folder.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id="install-skills-form"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!contents) {
                void look();
                return;
              }
              onInstall({
                kind: "install",
                source: source.trim(),
                names: [...chosen],
                providers: [...tools],
                link,
              });
            }}
          >
            <Input
              value={source}
              onChange={(event) => {
                setSource(event.currentTarget.value);
                setContents(null);
              }}
              placeholder={gt`owner/repo, a git URL or a folder`}
              aria-label={gt`Where to install from`}
            />
            {failure ? <p className="text-sm text-destructive-foreground">{failure}</p> : null}
            {contents ? (
              <>
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium">
                    <T>Skills</T>
                  </legend>
                  {contents.skills.map((skill) => (
                    <label key={skill.name} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={chosen.has(skill.name)}
                        onCheckedChange={() => setChosen(toggle(chosen, skill.name))}
                      />
                      <span className="grid gap-0.5">
                        <span>
                          {skill.name}
                          {skill.replaces ? (
                            <Badge variant="warning" size="sm">
                              <T>Replaces the shared copy</T>
                            </Badge>
                          ) : null}
                        </span>
                        {skill.description ? (
                          <span className="line-clamp-2 text-xs text-muted-foreground">
                            {skill.description}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium">
                    <T>Turn on for</T>
                  </legend>
                  {inventory.providers.map((tool) => (
                    <label key={tool.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={tools.has(tool.id)}
                        onCheckedChange={() => setTools(toggle(tools, tool.id))}
                      />
                      {tool.label}
                    </label>
                  ))}
                </fieldset>
                {contents.local ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={link} onCheckedChange={() => setLink(!link)} />
                    <T>Link to the folder instead of copying, so edits there show up live</T>
                  </label>
                ) : null}
              </>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            type="submit"
            form="install-skills-form"
            disabled={looking || source.trim() === "" || (contents !== null && chosen.size === 0)}
          >
            {contents ? gt`Review install` : looking ? gt`Looking` : gt`Find skills`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The versions of one skill, told apart by where they are, who uses them and when they changed. */
function VersionChoices({
  options,
  tools,
  onChoose,
}: {
  readonly options: Choice["options"];
  readonly tools: ReadonlyArray<SkillTool>;
  readonly onChoose: (id: Choice["options"][number]["id"]) => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const dates = options.flatMap(({ editedAt }) => editedAt ?? []);
  const newest = new Set(dates).size > 1 ? dates.toSorted().at(-1) : undefined;
  return (
    <ul className="@container/skills grid gap-4 px-6 pb-4">
      {options.map((option) => (
        <li key={option.id} className="flex items-center justify-between gap-4">
          <div className="grid min-w-0 gap-1 text-xs">
            <span className="font-mono wrap-anywhere">{option.path ?? option.label}</span>
            {option.tools ? <ToolNames ids={option.tools} tools={tools} /> : null}
            {option.editedAt ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                {gt`Edited ${{ date: formatDateTimeTimestamp(option.editedAt, timestampFormat) }}`}
                {option.editedAt === newest ? (
                  <Badge variant="outline" size="sm">
                    <T context="the version of a skill edited last">Newest</T>
                  </Badge>
                ) : null}
              </span>
            ) : null}
          </div>
          <Button size="xs" variant="outline" onClick={() => onChoose(option.id)}>
            <T>Use this one</T>
          </Button>
        </li>
      ))}
    </ul>
  );
}

function PendingDialog({
  pending,
  tools,
  busy,
  resolve,
  onClose,
  onConfirm,
  onChoose,
  onShareFirst,
}: {
  readonly pending: Pending | null;
  readonly tools: ReadonlyArray<SkillTool>;
  readonly busy: boolean;
  readonly resolve: ReturnType<typeof useMessages>;
  readonly onClose: () => void;
  readonly onConfirm: (pending: Extract<Pending, { kind: "confirm" }>) => void;
  readonly onChoose: (
    pending: Extract<Pending, { kind: "choose" }>,
    prefer: SkillToolId | "store",
  ) => void;
  readonly onShareFirst: (pending: Extract<Pending, { kind: "share-first" }>) => void;
}) {
  const gt = useGT();
  const confirmTitle = ({ action, plan }: Extract<Pending, { kind: "confirm" }>) => {
    if (action.kind === "fix-all") return gt`Clean up every skill?`;
    if (action.kind === "fix-many") {
      const count = action.names.length;
      return gt`${plural({ count }, { one: part`Clean up ${{ count }} skill?`, other: part`Clean up ${{ count }} skills?` })}`;
    }
    if (action.kind === "set-many") {
      const count = action.names.length;
      const tool = tools.find(({ id }) => id === action.provider)?.label ?? action.provider;
      return action.on
        ? gt`${plural({ count }, { one: part`Turn on ${{ count }} skill for ${{ tool }}?`, other: part`Turn on ${{ count }} skills for ${{ tool }}?` })}`
        : gt`${plural({ count }, { one: part`Turn off ${{ count }} skill for ${{ tool }}?`, other: part`Turn off ${{ count }} skills for ${{ tool }}?` })}`;
    }
    return plan.title;
  };
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialogPopup>
        {pending?.kind === "confirm" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmTitle(pending)}</AlertDialogTitle>
              <AlertDialogDescription>
                {pending.plan.steps.some((step) => step.op === "trash") ? (
                  <T>
                    Folders that are removed go to the trash, and Undo reverses the whole change.
                  </T>
                ) : (
                  <T>Undo reverses the whole change.</T>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid max-h-72 justify-items-start gap-2 overflow-auto px-6 pb-4 text-sm">
              {pending.plan.notes.map((note) => (
                <p key={note} className="text-warning-foreground">
                  {note}
                </p>
              ))}
              <PlanSteps steps={pending.plan.steps} resolve={resolve} />
            </div>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button disabled={busy} onClick={() => onConfirm(pending)}>
                {pending.action.kind === "fix-all" || pending.action.kind === "fix-many" ? (
                  <T>Clean up</T>
                ) : (
                  <T>Apply</T>
                )}
              </Button>
            </AlertDialogFooter>
          </>
        ) : pending?.kind === "choose" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt`Which version of ${{ skill: pending.name }} should every tool use?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>The others go to the trash.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <VersionChoices
              options={pending.choice.options}
              tools={tools}
              onChoose={(id) => onChoose(pending, id)}
            />
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
            </AlertDialogFooter>
          </>
        ) : pending?.kind === "share-first" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Share ${{ skill: pending.name }} first?`}</AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  It lives in one tool's own folder. Sharing moves it into the shared folder and
                  links that tool back, so every tool can use the same copy.
                </T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button disabled={busy} onClick={() => onShareFirst(pending)}>
                <T>Share it</T>
              </Button>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
