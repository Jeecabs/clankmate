import { useAtomValue } from "@effect/atom-react";
import {
  mcpCellActions,
  mcpCellCode,
  mcpCopySources,
  mcpServerColumns,
  mcpTransportDifferences,
  mcpTransportLabel,
  type McpCellCode,
} from "@t3tools/client-runtime/state/mcp-servers-logic";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  McpServersError,
  type EnvironmentId,
  type McpServerAction,
  type McpServerCheckResult,
  type McpServerInventory,
  type McpServerPreview,
  type McpServerRefusal,
  type McpServerRow,
  type McpTool,
  type McpToolId,
  type McpTransport,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  InfoIcon,
  PlusIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { APP_BASE_NAME } from "../../branding";
import { cn } from "../../lib/utils";
import { mcpServersEnvironment } from "../../state/mcpServers";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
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
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { Skeleton } from "../ui/skeleton";
import { Spinner } from "../ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { toastManager } from "../ui/toast";
import {
  actionTitle,
  changeText,
  checkKey,
  differenceText,
  failureText,
  matrixFit,
  type MatrixFit,
  refusalText,
  runBounded,
  TRANSPORT_LABELS,
} from "./McpServersSettings.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const isMcpServersError = Schema.is(McpServersError);

/** Checks start real processes on the machine, so "check all" keeps only a few running. */
const CHECK_ALL_CONCURRENCY = 3;
const TOOLS_SHOWN_FOLDED = 6;

type Plan = Extract<McpServerPreview, { kind: "plan" }>;

type Pending =
  | { readonly kind: "plan"; readonly action: McpServerAction; readonly plan: Plan }
  | {
      readonly kind: "refused";
      readonly action: McpServerAction;
      readonly reason: McpServerRefusal;
      readonly tool: McpToolId;
    };

type CheckState =
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly result: McpServerCheckResult }
  | { readonly kind: "error"; readonly message: string };

interface Controls {
  readonly inventory: McpServerInventory;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly checks: Readonly<Record<string, CheckState>>;
  readonly label: (tool: McpToolId) => string;
  readonly onCheck: (name: string, tool?: McpToolId) => void;
  readonly onAction: (action: McpServerAction) => void;
}

export function McpServersSettingsPanel() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      {environment?.connection.phase === "connected" ? (
        <EnvironmentMcpServers
          key={environment.environmentId}
          environmentId={environment.environmentId}
        />
      ) : (
        <SettingsSection {...setting("mcp-servers")}>
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {environment
              ? gt("{environment} is not connected. Its MCP servers show here once it is.", {
                  environment: environment.label,
                })
              : gt("Connect an environment to see the MCP servers on its machine.")}
          </p>
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}

function EnvironmentMcpServers({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const query = useEnvironmentQuery(mcpServersEnvironment.inventory({ environmentId, input: {} }));
  const canManage = useAtomValue(mcpServersEnvironment.apply.permissionAtom(environmentId));
  const preview = useAtomCommand(mcpServersEnvironment.preview, {
    label: "preview MCP server change",
    reportFailure: false,
  });
  const apply = useAtomCommand(mcpServersEnvironment.apply, {
    label: "change MCP servers",
    reportFailure: false,
  });
  const undo = useAtomCommand(mcpServersEnvironment.undo, {
    label: "undo MCP server change",
    reportFailure: false,
  });
  const check = useAtomCommand(mcpServersEnvironment.check, {
    label: "check MCP server",
    reportFailure: false,
  });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [checks, setChecks] = useState<Readonly<Record<string, CheckState>>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const inventory = query.data;
  const label = (tool: McpToolId) =>
    inventory?.tools.find((candidate) => candidate.id === tool)?.label ?? tool;
  const adds = (action: McpServerAction) =>
    action.kind === "enable" &&
    inventory?.rows.find((row) => row.name === action.name)?.cells[action.tool] === undefined;

  const errorText = (error: unknown) => {
    if (isMcpServersError(error)) {
      return error.reason === "not-found"
        ? gt("{server} is no longer configured.", { server: error.server ?? "" })
        : gt("The config files could not be read or changed.");
    }
    return error instanceof Error ? error.message : gt("Something went wrong.");
  };

  const failed = (title: string, error: unknown) => {
    toastManager.add({ type: "error", title, description: errorText(error) });
    if (isMcpServersError(error) && error.reason === "not-found") query.refresh();
  };

  const show = (action: McpServerAction, outcome: McpServerPreview) => {
    if (outcome.kind === "noop") {
      setPending(null);
      toastManager.add({ type: "info", title: gt("Nothing to change") });
      query.refresh();
      return;
    }
    setPending(
      outcome.kind === "refused"
        ? { kind: "refused", action, reason: outcome.reason, tool: outcome.tool }
        : { kind: "plan", action, plan: outcome },
    );
  };

  const review = async (action: McpServerAction) => {
    setBusy(true);
    const result = await preview({ environmentId, input: action });
    setBusy(false);
    if (result._tag !== "Success") {
      failed(gt("Not changed"), squashAtomCommandFailure(result));
      return;
    }
    show(action, result.value);
  };

  const commit = async (action: McpServerAction, plan: Plan) => {
    const title = actionTitle(action, label, adds(action), messages);
    setBusy(true);
    const result = await apply({ environmentId, input: { action, fingerprint: plan.fingerprint } });
    setBusy(false);
    if (result._tag !== "Success") {
      setPending(null);
      failed(gt("Not changed"), squashAtomCommandFailure(result));
      return;
    }
    const outcome = result.value;
    switch (outcome.kind) {
      case "applied":
        setPending(null);
        toastManager.add({
          type: "success",
          title,
          description: gt("Agents load it when their next session starts."),
        });
        return;
      case "changed":
        toastManager.add({
          type: "warning",
          title: gt("A config file changed"),
          description: gt("Nothing was changed. Review the new plan."),
        });
        await review(action);
        return;
      case "not-a-plan":
        show(action, outcome.preview);
        return;
    }
  };

  const undoLast = async () => {
    setBusy(true);
    const result = await undo({ environmentId, input: {} });
    setBusy(false);
    if (result._tag !== "Success") {
      failed(gt("Could not undo"), squashAtomCommandFailure(result));
      return;
    }
    const outcome = result.value;
    switch (outcome.kind) {
      case "undone":
        toastManager.add({
          type: "success",
          title: gt("Undid {change}", { change: outcome.title }),
        });
        return;
      case "nothing":
        toastManager.add({ type: "info", title: gt("Nothing to undo") });
        return;
      case "changed":
        toastManager.add({
          type: "warning",
          title: gt("Not undone"),
          description: gt("The server was edited after {change}, so undo left it alone.", {
            change: outcome.title,
          }),
        });
        return;
    }
  };

  const runCheck = async (name: string, tool?: McpToolId) => {
    const key = checkKey(name, tool);
    setChecks((current) => ({ ...current, [key]: { kind: "running" } }));
    const result = await check({
      environmentId,
      input: tool === undefined ? { name } : { name, tool },
    });
    const next: CheckState =
      result._tag === "Success"
        ? { kind: "done", result: result.value }
        : { kind: "error", message: errorText(squashAtomCommandFailure(result)) };
    setChecks((current) => ({ ...current, [key]: next }));
  };

  const setRowOpen = (name: string, next: boolean) =>
    setOpen((current) => {
      const copy = new Set(current);
      if (next) copy.add(name);
      else copy.delete(name);
      return copy;
    });

  if (inventory === null && query.isPending) {
    return (
      <SettingsSection {...setting("mcp-servers")}>
        <div className="grid gap-3 px-4 py-3">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      </SettingsSection>
    );
  }
  if (inventory === null) {
    return (
      <SettingsSection {...setting("mcp-servers")}>
        <SettingsRow
          title={gt("Could not read the MCP server configs")}
          description={query.error ?? gt("This server may be too old to list MCP servers.")}
          control={
            <Button size="xs" variant="outline" onClick={query.refresh}>
              {gt("Retry")}
            </Button>
          }
        />
      </SettingsSection>
    );
  }

  const columns = mcpServerColumns(inventory);
  const configured = inventory.rows.filter((row) => !row.builtIn);
  const anyDiffers = configured.some((row) =>
    Object.values(row.cells).some((cell) => cell?.differs),
  );
  const controls: Controls = {
    inventory,
    canManage,
    busy,
    checks,
    label,
    onCheck: (name, tool) => {
      setRowOpen(name, true);
      void runCheck(name, tool);
    },
    onAction: (action) => void review(action),
  };

  const checkAll = async () => {
    setCheckingAll(true);
    const names = configured
      .map((row) => row.name)
      .filter((name) => checks[name]?.kind !== "running");
    await runBounded(names, CHECK_ALL_CONCURRENCY, (name) => runCheck(name));
    setCheckingAll(false);
  };

  return (
    <>
      <SettingsSection
        {...setting("mcp-servers")}
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Read the config files again")}
              onClick={query.refresh}
            >
              <RefreshIcon refreshing={query.isPending} />
            </Button>
            {canManage && configured.length > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={checkingAll}
                onClick={() => void checkAll()}
              >
                {checkingAll ? <Spinner /> : null}
                {checkingAll ? gt("Checking all") : gt("Check all")}
              </Button>
            ) : null}
          </div>
        }
      >
        {inventory.tools
          .filter((tool) => tool.issue !== undefined)
          .map((tool) => (
            <ToolIssue key={tool.id} tool={tool} />
          ))}
        {!canManage ? (
          <p className="px-4 py-2.5 text-xs text-muted-foreground">
            {gt("This connection can view these servers but not check or change them.")}
          </p>
        ) : null}
        {configured.length === 0 ? (
          <div className="grid gap-1 px-4 py-8 text-center">
            <p className="text-sm font-medium">{gt("No MCP servers yet")}</p>
            <p className="text-xs text-muted-foreground">
              {gt(
                "No agent tool on this machine has a user-level MCP server. {app} still gives every session it starts its own, t3-code.",
                { app: APP_BASE_NAME },
              )}
            </p>
          </div>
        ) : (
          <ServersTable
            columns={columns}
            rows={inventory.rows}
            open={open}
            controls={controls}
            onToggle={(name) => setRowOpen(name, !open.has(name))}
          />
        )}
        {anyDiffers ? (
          <p className="px-4 py-2.5 text-xs text-muted-foreground">
            {gt(
              "≠ marks a copy that differs from the one most tools share. Open the server to see how.",
            )}
          </p>
        ) : null}
        {canManage && inventory.lastChange ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 text-xs">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="text-muted-foreground">{gt("Last change")}</span>
              <span className="font-medium">{inventory.lastChange.title}</span>
              <span className="text-muted-foreground">
                <RelativeTime timestamp={inventory.lastChange.at} />
              </span>
            </p>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void undoLast()}>
              <RotateCcwIcon />
              {gt("Undo")}
            </Button>
          </div>
        ) : null}
      </SettingsSection>

      <ChangeDialog
        pending={pending}
        inventory={inventory}
        busy={busy}
        label={label}
        adds={adds}
        onClose={() => setPending(null)}
        onConfirm={(current) => void commit(current.action, current.plan)}
      />
    </>
  );
}

function ToolIssue({ tool }: { readonly tool: McpTool }) {
  const gt = useGT();
  return (
    <div className="flex items-start gap-2 px-4 py-2.5 text-xs">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <p className="min-w-0">
        <span className="font-medium">{tool.label}</span>{" "}
        <span className="text-muted-foreground">
          {tool.issue === "invalid"
            ? gt("{file} is not valid, so it shows as empty and is never written.", {
                file: tool.configFile,
              })
            : gt("{file} could not be read.", { file: tool.configFile })}
        </span>
      </p>
    </div>
  );
}

function ServersTable({
  columns,
  rows,
  open,
  controls,
  onToggle,
}: {
  readonly columns: ReadonlyArray<McpTool>;
  readonly rows: ReadonlyArray<McpServerRow>;
  readonly open: ReadonlySet<string>;
  readonly controls: Controls;
  readonly onToggle: (name: string) => void;
}) {
  const gt = useGT();
  const fit = matrixFit(columns.map((tool) => tool.label));
  return (
    <div className="@container">
      <Table scroll="page">
        <TableHeader
          sticky={fit !== "never"}
          className="top-(--workspace-titlebar-scroll-fade-height)"
        >
          <TableRow>
            <TableHead className="w-full">{gt("Server")}</TableHead>
            {columns.map((tool) => (
              <TableHead
                key={tool.id}
                className={
                  fit === "xl"
                    ? "hidden text-center @xl:table-cell"
                    : fit === "2xl"
                      ? "hidden text-center @2xl:table-cell"
                      : fit === "3xl"
                        ? "hidden text-center @3xl:table-cell"
                        : "hidden"
                }
              >
                <span className="inline-flex items-center justify-center gap-1 whitespace-normal">
                  {tool.label}
                  {tool.issue !== undefined ? (
                    <TriangleAlertIcon
                      aria-label={gt("Config not readable")}
                      className="size-3 text-warning"
                    />
                  ) : null}
                </span>
              </TableHead>
            ))}
            <TableHead className="w-28 text-right">
              <span className="sr-only">{gt("Check result")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <ServerRows
              key={row.name}
              row={row}
              columns={columns}
              fit={fit}
              open={open.has(row.name)}
              controls={controls}
              onToggle={() => onToggle(row.name)}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ServerRows({
  row,
  columns,
  fit,
  open,
  controls,
  onToggle,
}: {
  readonly row: McpServerRow;
  readonly columns: ReadonlyArray<McpTool>;
  readonly fit: MatrixFit;
  readonly open: boolean;
  readonly controls: Controls;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const builtInText = gt("{app} adds it to every agent session it starts.", {
    app: APP_BASE_NAME,
  });
  const stackedOnly =
    fit === "xl"
      ? "@xl:hidden"
      : fit === "2xl"
        ? "@2xl:hidden"
        : fit === "3xl"
          ? "@3xl:hidden"
          : undefined;
  return (
    <>
      <TableRow className="group/row">
        <TableCell className="max-w-0">
          <div className="grid min-w-0 gap-1 whitespace-normal">
            <div className="flex min-w-0 items-center gap-1.5">
              {row.builtIn ? (
                <span className="truncate px-2 font-mono text-sm font-medium">{row.name}</span>
              ) : (
                <Button
                  variant="ghost"
                  size="xs"
                  aria-expanded={open}
                  onClick={onToggle}
                  className="min-w-0"
                >
                  <ChevronRightIcon className={open ? "rotate-90" : undefined} />
                  <span className="truncate font-mono">{row.name}</span>
                </Button>
              )}
              {row.builtIn ? (
                <Badge variant="outline" size="sm">
                  {gt("Built in")}
                </Badge>
              ) : null}
            </div>
            {row.transport ? <TransportLine transport={row.transport} /> : null}
            {row.builtIn ? (
              <p className={cn("px-2 text-xs text-muted-foreground", stackedOnly)}>{builtInText}</p>
            ) : (
              <div className={cn("flex flex-wrap gap-1 px-1", stackedOnly)}>
                {columns.map((tool) => (
                  <CellControl key={tool.id} row={row} tool={tool} controls={controls} labelled />
                ))}
              </div>
            )}
          </div>
        </TableCell>
        {row.builtIn ? (
          <ToolCell fit={fit} colSpan={columns.length}>
            <p className="whitespace-normal text-muted-foreground">{builtInText}</p>
          </ToolCell>
        ) : (
          columns.map((tool) => (
            <ToolCell key={tool.id} fit={fit}>
              <CellControl row={row} tool={tool} controls={controls} labelled={false} />
            </ToolCell>
          ))
        )}
        <TableCell className="text-right">
          {row.builtIn ? null : (
            <CheckSummary
              name={row.name}
              state={controls.checks[checkKey(row.name)]}
              canManage={controls.canManage}
              open={open}
              onCheck={() => controls.onCheck(row.name)}
              onToggle={onToggle}
            />
          )}
        </TableCell>
      </TableRow>
      {open && !row.builtIn ? (
        <tr className="border-b">
          <td colSpan={columns.length + 2} className="px-4 pt-1 pb-4">
            <ServerDetails row={row} controls={controls} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** A matrix cell, shown once the container is wide enough for every tool's column. */
function ToolCell({
  fit,
  colSpan,
  children,
}: {
  readonly fit: MatrixFit;
  readonly colSpan?: number;
  readonly children: ReactNode;
}) {
  return (
    <TableCell
      colSpan={colSpan}
      className={
        fit === "xl"
          ? "hidden text-center @xl:table-cell"
          : fit === "2xl"
            ? "hidden text-center @2xl:table-cell"
            : fit === "3xl"
              ? "hidden text-center @3xl:table-cell"
              : "hidden"
      }
    >
      {children}
    </TableCell>
  );
}

function TransportLine({ transport }: { readonly transport: McpTransport }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-muted-foreground">
      <Badge variant="outline" size="sm">
        {TRANSPORT_LABELS[transport.kind]}
      </Badge>
      <span className="truncate font-mono">{mcpTransportLabel(transport)}</span>
    </p>
  );
}

function CellMark({ code }: { readonly code: McpCellCode }) {
  const gt = useGT();
  switch (code) {
    case "on":
      return (
        <Badge variant="success">{gt("On", { $context: "an MCP server is switched on" })}</Badge>
      );
    case "off":
      return (
        <Badge variant="outline">{gt("Off", { $context: "an MCP server is switched off" })}</Badge>
      );
    case "on-differs":
    case "off-differs":
      return (
        <Badge variant="warning">
          {code === "on-differs"
            ? gt("On", { $context: "an MCP server is switched on" })
            : gt("Off", { $context: "an MCP server is switched off" })}
          <span aria-hidden>≠</span>
          <span className="sr-only">
            {gt("differs", { $context: "from the usual definition" })}
          </span>
        </Badge>
      );
    default:
      return null;
  }
}

function CellControl({
  row,
  tool,
  controls,
  labelled,
}: {
  readonly row: McpServerRow;
  readonly tool: McpTool;
  readonly controls: Controls;
  readonly labelled: boolean;
}) {
  const gt = useGT();
  const { inventory, canManage, busy, label } = controls;
  const code = mcpCellCode(row, tool.id);
  const actions = canManage ? mcpCellActions(inventory, row, tool.id) : [];
  const sources = canManage ? mcpCopySources(inventory, row, tool.id) : [];
  const where = { server: row.name, tool: tool.label };

  if (code === "absent") {
    const add = actions[0];
    if (sources.length > 0) {
      return (
        <RevealOnRowHover active={!labelled}>
          <Menu>
            <MenuTrigger
              disabled={busy}
              render={
                <Button
                  variant="ghost-muted"
                  size={labelled ? "xs" : "icon-xs"}
                  aria-label={gt("Add {server} to {tool}", where)}
                />
              }
            >
              <PlusIcon />
              {labelled ? tool.label : null}
            </MenuTrigger>
            <MenuPopup>
              <MenuGroup>
                <MenuGroupLabel>{gt("Add {server} to {tool}", where)}</MenuGroupLabel>
                {sources.map((from) => (
                  <MenuItem
                    key={from}
                    onClick={() =>
                      controls.onAction({ kind: "enable", name: row.name, tool: tool.id, from })
                    }
                  >
                    {gt("Copy from {tool}", { tool: label(from) })}
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        </RevealOnRowHover>
      );
    }
    if (add) {
      return (
        <RevealOnRowHover active={!labelled}>
          <Button
            variant="ghost-muted"
            size={labelled ? "xs" : "icon-xs"}
            disabled={busy}
            aria-label={gt("Add {server} to {tool}", where)}
            onClick={() => controls.onAction(add)}
          >
            <PlusIcon />
            {labelled ? tool.label : null}
          </Button>
        </RevealOnRowHover>
      );
    }
    return labelled ? null : <span className="sr-only">{gt("Not configured")}</span>;
  }

  const differs = code === "on-differs" || code === "off-differs";
  if (actions.length === 0) {
    return labelled ? (
      <span className="inline-flex items-center gap-1.5 px-1 text-xs">
        {tool.label}
        <CellMark code={code} />
      </span>
    ) : (
      <CellMark code={code} />
    );
  }
  const state =
    code === "on"
      ? gt("{server} in {tool}: on", where)
      : code === "off"
        ? gt("{server} in {tool}: off", where)
        : code === "on-differs"
          ? gt("{server} in {tool}: on, differs", where)
          : gt("{server} in {tool}: off, differs", where);
  return (
    <Menu>
      <MenuTrigger disabled={busy} render={<Button variant="ghost" size="xs" aria-label={state} />}>
        {labelled ? tool.label : null}
        <CellMark code={code} />
      </MenuTrigger>
      <MenuPopup>
        <MenuGroup>
          <MenuGroupLabel>{gt("{server} in {tool}", where)}</MenuGroupLabel>
          {actions.map((action) => (
            <MenuItem
              key={action.kind}
              variant={action.kind === "remove" ? "destructive" : "default"}
              onClick={() => controls.onAction(action)}
            >
              {action.kind === "enable"
                ? gt("Turn on", { $context: "an MCP server" })
                : action.kind === "disable"
                  ? gt("Turn off", { $context: "an MCP server" })
                  : gt("Remove from {tool}", { tool: tool.label })}
            </MenuItem>
          ))}
          {differs ? (
            <MenuItem onClick={() => controls.onCheck(row.name, tool.id)}>
              {gt("Check this copy")}
            </MenuItem>
          ) : null}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** In the matrix, add buttons wait for the row to be pointed at, so on and off read at a glance. */
function RevealOnRowHover({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  if (!active) return children;
  return (
    <span className="inline-flex pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:focus-within:opacity-100 pointer-fine:has-data-popup-open:opacity-100">
      {children}
    </span>
  );
}

function CheckSummary({
  name,
  state,
  canManage,
  open,
  onCheck,
  onToggle,
}: {
  readonly name: string;
  readonly state: CheckState | undefined;
  readonly canManage: boolean;
  readonly open: boolean;
  readonly onCheck: () => void;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  if (state === undefined) {
    return canManage ? (
      <Button
        size="xs"
        variant="outline"
        aria-label={gt("Check {server}", { server: name })}
        onClick={onCheck}
      >
        {gt("Check", { $context: "verb, tests an MCP server" })}
      </Button>
    ) : null;
  }
  if (state.kind === "running") {
    return (
      <Button size="xs" variant="outline" disabled>
        <Spinner />
        {gt("Checking")}
      </Button>
    );
  }
  return (
    <Button
      size="xs"
      variant="ghost"
      aria-expanded={open}
      aria-label={gt("Check result for {server}", { server: name })}
      onClick={onToggle}
    >
      <CheckMark state={state} />
    </Button>
  );
}

function CheckMark({ state }: { readonly state: Exclude<CheckState, { kind: "running" }> }) {
  const gt = useGT();
  if (state.kind === "error") return <Badge variant="error">{gt("Failed")}</Badge>;
  const { result } = state;
  switch (result.status) {
    case "ok":
      return (
        <Badge variant="success">
          {result.tools.length === 0
            ? gt("No tools")
            : result.truncated
              ? gt("{count}+ tools", { count: result.tools.length })
              : gt("{count, plural, one {{count} tool} other {{count} tools}}", {
                  count: result.tools.length,
                })}
        </Badge>
      );
    case "needs-sign-in":
      return <Badge variant="warning">{gt("Needs sign-in")}</Badge>;
    case "failed":
      return <Badge variant="error">{gt("Failed")}</Badge>;
  }
}

function ServerDetails({
  row,
  controls,
}: {
  readonly row: McpServerRow;
  readonly controls: Controls;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { inventory, canManage, busy, checks, label } = controls;
  const transport = row.transport;
  const cells = inventory.tools.flatMap((tool) => {
    const cell = row.cells[tool.id];
    return cell ? [{ tool, cell }] : [];
  });
  const anyDiffers = cells.some(({ cell }) => cell.differs);
  const usualCheck = checks[checkKey(row.name)];
  return (
    <div className="grid gap-4 rounded-lg border bg-background p-3 text-sm">
      {transport ? (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs @lg:grid-cols-[minmax(0,8rem)_1fr]">
          <dt className="text-muted-foreground">
            {transport.kind === "stdio" ? gt("Runs") : gt("URL")}
          </dt>
          <dd className="font-mono break-all">{mcpTransportLabel(transport)}</dd>
          {transport.kind === "stdio" && transport.cwd !== undefined ? (
            <>
              <dt className="text-muted-foreground">{gt("Working folder")}</dt>
              <dd className="font-mono break-all">{transport.cwd}</dd>
            </>
          ) : null}
          <KeyNames
            title={transport.kind === "stdio" ? gt("Env names") : gt("Header names")}
            keys={transport.kind === "stdio" ? transport.envKeys : transport.headerKeys}
          />
        </dl>
      ) : null}

      <ul className="grid gap-2.5 border-t pt-3">
        {cells.map(({ tool, cell }) => {
          const copyCheck = checks[checkKey(row.name, tool.id)];
          return (
            <li key={tool.id} className="grid gap-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="w-28 shrink-0 font-medium">{tool.label}</span>
                <CellMark code={mcpCellCode(row, tool.id)} />
                <span className="min-w-0 truncate font-mono text-muted-foreground">
                  {cell.configFile}
                </span>
              </div>
              {cell.differs && transport ? (
                <div className="grid gap-1 text-xs @lg:pl-30">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-muted-foreground">{gt("Differs in")}</span>
                    {mcpTransportDifferences(transport, cell.transport).map((difference) => (
                      <Badge key={difference} variant="warning" size="sm">
                        {differenceText(difference, messages)}
                      </Badge>
                    ))}
                  </div>
                  <p className="font-mono break-all text-muted-foreground">
                    {mcpTransportLabel(cell.transport)}
                  </p>
                  {canManage ? (
                    <div>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={copyCheck?.kind === "running"}
                        onClick={() => controls.onCheck(row.name, tool.id)}
                      >
                        {copyCheck?.kind === "running" ? <Spinner /> : null}
                        {gt("Check this copy")}
                      </Button>
                    </div>
                  ) : null}
                  {copyCheck ? (
                    <CheckResultView state={copyCheck} label={label} named={false} />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {usualCheck ? (
        <div className="border-t pt-3">
          <CheckResultView state={usualCheck} label={label} named={anyDiffers} />
        </div>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Button
            size="xs"
            variant="outline"
            disabled={usualCheck?.kind === "running"}
            onClick={() => controls.onCheck(row.name)}
          >
            {usualCheck?.kind === "running" ? <Spinner /> : null}
            {usualCheck === undefined
              ? gt("Check", { $context: "verb, tests an MCP server" })
              : gt("Check again")}
          </Button>
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={busy}
            onClick={() => controls.onAction({ kind: "remove-everywhere", name: row.name })}
          >
            {gt("Remove everywhere")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function KeyNames({
  title,
  keys,
}: {
  readonly title: string;
  readonly keys: ReadonlyArray<string>;
}) {
  const gt = useGT();
  if (keys.length === 0) return null;
  return (
    <>
      <dt className="text-muted-foreground">{title}</dt>
      <dd className="flex flex-wrap items-center gap-1">
        {keys.map((key) => (
          <Badge key={key} variant="outline" size="sm">
            <span className="font-mono">{key}</span>
          </Badge>
        ))}
        <span className="text-muted-foreground">{gt("Values stay on the machine.")}</span>
      </dd>
    </>
  );
}

function Duration({ ms }: { readonly ms: number }) {
  const locale = useLocale();
  const format = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "narrow",
    maximumFractionDigits: 1,
  });
  return <span className="text-muted-foreground tabular-nums">{format.format(ms / 1000)}</span>;
}

function CheckResultView({
  state,
  label,
  named,
}: {
  readonly state: CheckState;
  readonly label: (tool: McpToolId) => string;
  /** Says whose copy answered, when tools hold different ones. */
  readonly named: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  if (state.kind === "running") {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner size="sm" />
        {gt("Starting it the way its tool would. This can take up to 30 seconds.")}
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="error">{gt("Check failed")}</Badge>
        <span className="text-muted-foreground">{state.message}</span>
      </div>
    );
  }
  const { result } = state;
  switch (result.status) {
    case "ok":
      return (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="success">{gt("Answered")}</Badge>
            {result.serverName !== undefined ? (
              <span className="font-mono font-medium">
                {result.serverName}
                {result.serverVersion !== undefined ? ` ${result.serverVersion}` : ""}
              </span>
            ) : null}
            <Duration ms={result.durationMs} />
            {named ? (
              <span className="text-muted-foreground">
                {gt("as {tool} runs it", { tool: label(result.tool) })}
              </span>
            ) : null}
          </div>
          <ToolList tools={result.tools} truncated={result.truncated} />
        </div>
      );
    case "needs-sign-in":
      return (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="warning">{gt("Needs sign-in")}</Badge>
          <span>
            {gt("It wants you to sign in. Sign in through {tool}, then check again.", {
              tool: label(result.tool),
            })}
          </span>
          <Duration ms={result.durationMs} />
        </div>
      );
    case "failed":
      return (
        <div className="grid gap-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="error">{gt("Failed")}</Badge>
            <span>{failureText(result, messages)}</span>
            <Duration ms={result.durationMs} />
          </div>
          {result.detail !== undefined ? (
            <p className="font-mono break-all text-muted-foreground">{result.detail}</p>
          ) : null}
          {result.stderrTail !== undefined ? (
            <pre className="max-h-48 overflow-auto rounded-md border bg-muted/30 p-2 font-mono whitespace-pre-wrap">
              {result.stderrTail}
            </pre>
          ) : null}
        </div>
      );
  }
}

function ToolList({
  tools,
  truncated,
}: {
  readonly tools: Extract<McpServerCheckResult, { status: "ok" }>["tools"];
  readonly truncated: boolean;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (tools.length === 0) {
    return <p className="text-xs text-muted-foreground">{gt("It offers no tools.")}</p>;
  }
  const shown = all ? tools : tools.slice(0, TOOLS_SHOWN_FOLDED);
  const foldable = tools.length > TOOLS_SHOWN_FOLDED || tools.some((tool) => tool.description);
  return (
    <div className="grid gap-1.5">
      <ul className="grid gap-x-4 gap-y-1.5 text-xs @lg:grid-cols-[minmax(0,12rem)_1fr]">
        {shown.map((tool) => (
          <li key={tool.name} className="contents">
            <span className="truncate font-mono font-medium">{tool.name}</span>
            <span
              className={
                all
                  ? "pb-1 whitespace-pre-line text-muted-foreground"
                  : "truncate pb-1 text-muted-foreground"
              }
            >
              {tool.description ?? ""}
            </span>
          </li>
        ))}
      </ul>
      {truncated ? (
        <p className="text-xs text-muted-foreground">
          {gt("The server has more tools than the check lists.")}
        </p>
      ) : null}
      {foldable ? (
        <div>
          <Button size="xs" variant="link" onClick={() => setAll(!all)}>
            {all
              ? gt("Show less")
              : tools.length > TOOLS_SHOWN_FOLDED
                ? gt("Show all {count} tools", { count: tools.length })
                : gt("Show full descriptions")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ChangeDialog({
  pending,
  inventory,
  busy,
  label,
  adds,
  onClose,
  onConfirm,
}: {
  readonly pending: Pending | null;
  readonly inventory: McpServerInventory;
  readonly busy: boolean;
  readonly label: (tool: McpToolId) => string;
  readonly adds: (action: McpServerAction) => boolean;
  readonly onClose: () => void;
  readonly onConfirm: (pending: Extract<Pending, { kind: "plan" }>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const fileOf = (tool: McpToolId) =>
    inventory.tools.find((candidate) => candidate.id === tool)?.configFile ?? "";
  const sourceTransport = (action: McpServerAction) => {
    const row = inventory.rows.find((candidate) => candidate.name === action.name);
    const from = action.kind === "enable" && action.from ? row?.cells[action.from] : undefined;
    const kind = from?.transport.kind ?? row?.transport?.kind;
    return kind === undefined ? "" : TRANSPORT_LABELS[kind];
  };
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <AlertDialogPopup>
        {pending?.kind === "plan" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {actionTitle(pending.action, label, adds(pending.action), messages)}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {gt("Only this server's entry is rewritten. Undo puts it back.")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-3 px-6 pb-4 text-sm">
              <ul className="grid gap-1.5">
                {pending.plan.changes.map((change) => (
                  <li key={change.tool} className="flex min-w-0 items-center gap-2">
                    <Badge
                      variant={
                        change.change === "remove"
                          ? "error"
                          : change.change === "disable"
                            ? "outline"
                            : "success"
                      }
                    >
                      {changeText(change.change, messages)}
                    </Badge>
                    <span className="shrink-0 font-medium">{label(change.tool)}</span>
                    <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                      {change.configFile}
                    </span>
                  </li>
                ))}
              </ul>
              {pending.plan.notes.map((note) => (
                <p key={`${note.code}-${note.tool}`} className="flex gap-2 text-xs">
                  {note.code === "not-copied" ? (
                    <TriangleAlertIcon
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-warning"
                    />
                  ) : (
                    <InfoIcon
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span>
                    {note.code === "not-copied"
                      ? gt("{tool} has no place for {fields}, so they are not copied.", {
                          tool: label(note.tool),
                          fields: (note.fields ?? []).join(", "),
                        })
                      : gt("{file} does not exist yet and will be created.", {
                          file:
                            pending.plan.changes.find((change) => change.tool === note.tool)
                              ?.configFile ?? fileOf(note.tool),
                        })}
                  </span>
                </p>
              ))}
              <p className="text-xs text-muted-foreground">
                {gt("Agents load the change when their next session starts.")}
              </p>
            </div>
            <AlertDialogFooter>
              <AlertDialogClose disabled={busy} render={<Button variant="outline" />}>
                {gt("Cancel")}
              </AlertDialogClose>
              <Button
                variant={
                  pending.action.kind === "remove" || pending.action.kind === "remove-everywhere"
                    ? "destructive"
                    : "default"
                }
                disabled={busy}
                onClick={() => onConfirm(pending)}
              >
                {busy ? <Spinner /> : null}
                {pending.action.kind === "remove-everywhere"
                  ? gt("Remove everywhere")
                  : changeText(
                      pending.action.kind === "enable"
                        ? adds(pending.action)
                          ? "add"
                          : "enable"
                        : pending.action.kind,
                      messages,
                    )}
              </Button>
            </AlertDialogFooter>
          </>
        ) : pending?.kind === "refused" ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt("{server} was not changed", { server: pending.action.name })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {refusalText(
                  pending.reason,
                  label(pending.tool),
                  fileOf(pending.tool),
                  sourceTransport(pending.action),
                  messages,
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button />}>{gt("Close")}</AlertDialogClose>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
