import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  SkillsError,
  type EnvironmentId,
  type SkillAction,
  type SkillInventory,
  type SkillPreview,
  type SkillRow,
  type SkillSourceContents,
  type SkillToolId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, Var } from "gt-react";
import { AlertTriangleIcon, DownloadIcon, RotateCcwIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { skillsEnvironment } from "../../state/skills";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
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
import { Skeleton } from "../ui/skeleton";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  cellLoads,
  cellPlace,
  cellText,
  filterSkillRows,
  issueText,
  stepText,
  type SkillsFilter,
} from "./SkillsSettings.logic";

const isSkillsError = Schema.is(SkillsError);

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
    <SettingsPageContainer>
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
  const [filter, setFilter] = useState<SkillsFilter>("all");
  const [openSkill, setOpenSkill] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const failureText = (error: unknown) =>
    isSkillsError(error) && error.reason !== "failed"
      ? error.detail
      : gt("The skill folders could not be changed.");

  const commit = async (action: SkillAction, plan: Plan, afterwards?: () => void) => {
    setBusy(true);
    const result = await apply({ environmentId, input: { action, fingerprint: plan.fingerprint } });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt("Skills not changed"),
        description: failureText(squashAtomCommandFailure(result)),
      });
      return;
    }
    if (result.value.kind === "changed") {
      toastManager.add({
        type: "warning",
        title: gt("The skill folders changed"),
        description: gt("Nothing was changed. Review the new plan."),
      });
      await run(action, { afterwards });
      return;
    }
    if (result.value.kind === "applied") {
      toastManager.add({ type: "success", title: result.value.title });
      afterwards?.();
    }
  };

  const run = async (
    action: SkillAction,
    options: { readonly confirm?: boolean; readonly afterwards?: (() => void) | undefined } = {},
  ): Promise<void> => {
    setBusy(true);
    const result = await preview({ environmentId, input: action });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt("Skills not changed"),
        description: failureText(squashAtomCommandFailure(result)),
      });
      return;
    }
    const outcome = result.value;
    switch (outcome.kind) {
      case "noop":
        toastManager.add({ type: "info", title: outcome.message });
        return;
      case "needs-share":
        if (!("name" in action)) return;
        setPending({
          kind: "share-first",
          name: action.name,
          message: outcome.message,
          afterwards: () => void run(action, options),
        });
        return;
      case "choose":
        if (!("name" in action)) return;
        setPending({
          kind: "choose",
          name: action.name,
          choice: outcome,
          ...(options.afterwards ? { afterwards: options.afterwards } : {}),
        });
        return;
      case "plan":
        if (outcome.confirm || options.confirm) {
          setPending({
            kind: "confirm",
            action,
            plan: outcome,
            ...(options.afterwards ? { afterwards: options.afterwards } : {}),
          });
          return;
        }
        await commit(action, outcome, options.afterwards);
        return;
    }
  };

  const undoLast = async () => {
    setBusy(true);
    const result = await undo({ environmentId, input: {} });
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({
        type: "error",
        title: gt("Could not undo"),
        description: failureText(squashAtomCommandFailure(result)),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: result.value.title
        ? gt("Undid {change}", { change: result.value.title })
        : gt("Nothing to undo"),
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
          title={gt("Could not read the skill folders")}
          description={query.error ?? gt("This server may be too old to manage skills.")}
          control={
            <Button size="xs" variant="outline" onClick={query.refresh}>
              <T>Retry</T>
            </Button>
          }
        />
      </SettingsSection>
    );
  }

  const rows = filterSkillRows(inventory.rows, search, filter);
  const attention = inventory.rows.filter((row) => row.attention).length;
  const hasSources = inventory.rows.some((row) => row.source !== undefined);
  const disabled = !canEdit || busy;
  const selected = inventory.rows.find((row) => row.name === openSkill) ?? null;

  return (
    <>
      <SettingsSection
        {...setting("skills")}
        headerAction={
          <div className="flex items-center gap-2">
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
            <Button size="xs" disabled={disabled} onClick={() => setInstalling(true)}>
              <DownloadIcon />
              <T>Install skills</T>
            </Button>
          </div>
        }
      >
        <SettingsRow
          title={gt("Shared skills folder")}
          description={gt(
            "{count} skills in {folder}. Claude and agy get links to it; Codex and Pi read it themselves.",
            { count: inventory.rows.length, folder: inventory.storeDir },
          )}
          control={
            inventory.lastChange ? (
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => void undoLast()}
              >
                <RotateCcwIcon />
                <T>Undo last change</T>
              </Button>
            ) : null
          }
        />
        {attention > 0 ? (
          <SettingsRow
            title={gt("{count} skills need attention", { count: attention })}
            description={gt(
              "Broken links, skills loaded twice, and copies that match or differ from the shared one.",
            )}
            control={
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setFilter(filter === "attention" ? "all" : "attention")}
                >
                  {filter === "attention" ? <T>Show all</T> : <T>Show them</T>}
                </Button>
                <Button size="xs" disabled={disabled} onClick={() => void run({ kind: "fix-all" })}>
                  <WrenchIcon />
                  <T>Fix automatically</T>
                </Button>
              </div>
            }
          />
        ) : null}
        {inventory.configErrors.map((error) => (
          <SettingsRow
            key={error}
            title={gt("A config file could not be read")}
            description={error}
          />
        ))}
        {!canEdit ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>You can view these skills, but this connection is not allowed to change them.</T>
          </p>
        ) : null}
      </SettingsSection>

      <SettingsSection title={gt("Skills by tool")}>
        <div className="px-4 py-3">
          <Input
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            placeholder={gt("Search skills")}
            aria-label={gt("Search skills")}
          />
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <T>Skill</T>
                </TableHead>
                {inventory.providers.map((tool) => (
                  <TableHead key={tool.id} className="text-center">
                    {tool.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <SkillTableRow
                  key={row.name}
                  row={row}
                  inventory={inventory}
                  disabled={disabled}
                  onOpen={() => setOpenSkill(row.name)}
                  onToggle={(tool) => void run({ kind: "toggle", name: row.name, provider: tool })}
                />
              ))}
            </TableBody>
          </Table>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              {inventory.rows.length === 0 ? (
                <T>No skills found on this machine.</T>
              ) : (
                <T>No skills match.</T>
              )}
            </p>
          ) : null}
        </div>
      </SettingsSection>

      {selected ? (
        <SkillDetailDialog
          environmentId={environmentId}
          row={selected}
          inventory={inventory}
          disabled={disabled}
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

const CELL_BADGES = {
  own: "info",
  drift: "warning",
  twice: "warning",
  broken: "error",
  denied: "outline",
} as const;

function SkillTableRow({
  row,
  inventory,
  disabled,
  onOpen,
  onToggle,
}: {
  readonly row: SkillRow;
  readonly inventory: SkillInventory;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onToggle: (tool: SkillToolId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <TableRow>
      <TableCell className="max-w-80">
        <Button
          variant="ghost"
          size="xs"
          onClick={onOpen}
          aria-label={gt("Open {skill}", { skill: row.name })}
        >
          {row.attention ? <AlertTriangleIcon className="text-warning" /> : null}
          {row.name}
        </Button>
        {row.description ? (
          <p className="truncate px-2 text-xs text-muted-foreground">{row.description}</p>
        ) : null}
      </TableCell>
      {inventory.providers.map((tool) => {
        const cell = row.cells[tool.id];
        const badge =
          cell && cell.kind in CELL_BADGES
            ? CELL_BADGES[cell.kind as keyof typeof CELL_BADGES]
            : null;
        return (
          <TableCell key={tool.id} className="text-center">
            <div className="inline-flex flex-col items-center gap-1">
              <Switch
                size="sm"
                checked={cellLoads(cell)}
                disabled={disabled}
                onCheckedChange={() => onToggle(tool.id)}
                aria-label={gt("{skill} in {tool}: {state}", {
                  skill: row.name,
                  tool: tool.label,
                  state: cellText(cell, messages),
                })}
              />
              {badge && cell ? <CellBadge kind={cell.kind} variant={badge} /> : null}
            </div>
          </TableCell>
        );
      })}
    </TableRow>
  );
}

function CellBadge({
  kind,
  variant,
}: {
  readonly kind: string;
  readonly variant: (typeof CELL_BADGES)[keyof typeof CELL_BADGES];
}) {
  const gt = useGT();
  const label =
    kind === "own"
      ? gt("Own copy")
      : kind === "drift"
        ? gt("Differs")
        : kind === "twice"
          ? gt("Twice")
          : kind === "broken"
            ? gt("Broken")
            : gt("Config");
  return (
    <Badge variant={variant} size="sm">
      {label}
    </Badge>
  );
}

function SkillDetailDialog({
  environmentId,
  row,
  inventory,
  disabled,
  onClose,
  onRun,
}: {
  readonly environmentId: EnvironmentId;
  readonly row: SkillRow;
  readonly inventory: SkillInventory;
  readonly disabled: boolean;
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
          <DialogDescription>{row.description ?? gt("No description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">
                <T>Shared copy</T>
              </dt>
              <dd className="break-all">{row.store ?? gt("Not in the shared folder")}</dd>
              {row.source ? (
                <>
                  <dt className="text-muted-foreground">
                    <T>Installed from</T>
                  </dt>
                  <dd className="break-all">{row.source}</dd>
                </>
              ) : null}
              {inventory.providers.map((tool) => {
                const cell = row.cells[tool.id];
                const place = cellPlace(cell);
                return (
                  <div key={tool.id} className="contents">
                    <dt className="text-muted-foreground">{tool.label}</dt>
                    <dd className="flex items-center gap-2">
                      <Switch
                        size="sm"
                        checked={cellLoads(cell)}
                        disabled={disabled}
                        onCheckedChange={() =>
                          onRun({ kind: "toggle", name: row.name, provider: tool.id })
                        }
                        aria-label={gt("{skill} in {tool}", { skill: row.name, tool: tool.label })}
                      />
                      <span>{cellText(cell, messages)}</span>
                      {place ? (
                        <span className="truncate text-muted-foreground">{place}</span>
                      ) : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {row.issues.length > 0 ? (
              <ul className="grid gap-1.5 text-sm">
                {row.issues.map((issue) => (
                  <li
                    key={`${issue.code}-${issue.provider ?? ""}-${issue.text}`}
                    className="flex gap-2"
                  >
                    <Badge
                      variant={
                        issue.level === "error"
                          ? "error"
                          : issue.level === "warn"
                            ? "warning"
                            : "info"
                      }
                      size="sm"
                    >
                      {issue.level === "error"
                        ? gt("Error")
                        : issue.level === "warn"
                          ? gt("Warning")
                          : gt("Note")}
                    </Badge>
                    <span>{issueText(issue, inventory, messages)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {row.skillFile ? (
              <div className="grid gap-1.5">
                <p className="text-xs text-muted-foreground">{row.skillFile}</p>
                <pre className="max-h-72 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs whitespace-pre-wrap">
                  {file.data?.text ?? (file.error ? file.error : gt("Loading SKILL.md"))}
                </pre>
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="destructive"
            disabled={disabled}
            onClick={() => onRun({ kind: "delete", name: row.name })}
          >
            <T>Delete everywhere</T>
          </Button>
          <div className="flex-1" />
          {shareable ? (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => onRun({ kind: "share", name: row.name })}
            >
              <T>Share one copy</T>
            </Button>
          ) : null}
          {fixable ? (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => onRun({ kind: "fix", name: row.name })}
            >
              <T>Fix</T>
            </Button>
          ) : null}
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
          <Button onClick={onClose}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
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
          : gt("Could not read that source."),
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
              placeholder={gt("owner/repo, a git URL or a folder")}
              aria-label={gt("Where to install from")}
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
            {contents ? gt("Review install") : looking ? gt("Looking") : gt("Find skills")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function PendingDialog({
  pending,
  busy,
  resolve,
  onClose,
  onConfirm,
  onChoose,
  onShareFirst,
}: {
  readonly pending: Pending | null;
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
              <AlertDialogTitle>{pending.plan.title}</AlertDialogTitle>
              <AlertDialogDescription>
                <T>Folders that are removed go to the trash, and Undo reverses the whole change.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid max-h-72 gap-2 overflow-auto px-6 text-sm">
              {pending.plan.notes.map((note) => (
                <p key={note} className="text-warning-foreground">
                  {note}
                </p>
              ))}
              <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
                {pending.plan.steps.map((step, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- steps repeat paths and are shown in order
                  <li key={index} className="break-all">
                    {stepText(step, resolve)}
                  </li>
                ))}
              </ul>
            </div>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button disabled={busy} onClick={() => onConfirm(pending)}>
                <T>Apply</T>
              </Button>
            </AlertDialogFooter>
          </>
        ) : pending?.kind === "choose" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{pending.choice.title}</AlertDialogTitle>
              <AlertDialogDescription>
                <T>Every tool will use the copy you pick. The others go to the trash.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-2 px-6">
              {pending.choice.options.map((option) => (
                <Button
                  key={option.id}
                  variant="outline"
                  onClick={() => onChoose(pending, option.id)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
            </AlertDialogFooter>
          </>
        ) : pending?.kind === "share-first" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt("Share {skill} first?", { skill: pending.name })}
              </AlertDialogTitle>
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
