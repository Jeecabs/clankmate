import {
  mcpCellActions,
  mcpCopySources,
  type McpTransportDifference,
} from "@t3tools/client-runtime/state/mcp-servers-logic";
import {
  EnvironmentAuthorizationError,
  McpServersError,
  type McpServerAction,
  type McpServerCheckResult,
  type McpServerInventory,
  type McpServerPreview,
  type McpServerRefusal,
  type McpServerRow,
  type McpServerUndoResult,
  type McpTool,
  type McpToolId,
  type McpTransport,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";

/** What a change does, in the words its button and confirmation use. */
export type McpChangeVerb = "add" | "turn-on" | "turn-off" | "remove" | "remove-everywhere";

export function mcpChangeVerb(row: McpServerRow, action: McpServerAction): McpChangeVerb {
  switch (action.kind) {
    case "remove-everywhere":
      return "remove-everywhere";
    case "remove":
      return "remove";
    case "disable":
      return "turn-off";
    case "enable":
      return row.cells[action.tool] ? "turn-on" : "add";
  }
}

export const mcpToolLabel = (tools: ReadonlyArray<McpTool>, id: McpToolId) =>
  tools.find((tool) => tool.id === id)?.label ?? id;

/** How many of the shown tools have the server on and off, and whether any copy differs. */
export function mcpRowSummary(row: McpServerRow, columns: ReadonlyArray<McpTool>) {
  let on = 0;
  let off = 0;
  let differs = false;
  for (const tool of columns) {
    const cell = row.cells[tool.id];
    if (!cell) continue;
    if (cell.state === "on") on += 1;
    else off += 1;
    differs ||= cell.differs;
  }
  return { on, off, differs };
}

export function mcpSummaryLabel(
  { on, off }: { readonly on: number; readonly off: number },
  resolve: MessageResolver = m,
): string {
  if (off === 0) {
    return resolve(
      msg("{on, plural, one {On in {on} tool} other {On in {on} tools}}", {
        on,
        $context: "how many agent tools have an MCP server switched on",
      }),
    );
  }
  if (on === 0) {
    return resolve(
      msg("{off, plural, one {Off in {off} tool} other {Off in {off} tools}}", {
        off,
        $context: "how many agent tools have an MCP server switched off",
      }),
    );
  }
  return resolve(
    msg(
      "{on, plural, one {On in {on} tool, off in {off}} other {On in {on} tools, off in {off}}}",
      {
        on,
        off,
        $context: "how many agent tools have an MCP server switched on and off",
      },
    ),
  );
}

const ACTION_LABELS: Readonly<Record<McpChangeVerb, string>> = {
  add: msg("Add", { $context: "button: copy an MCP server into an agent tool's config" }),
  "turn-on": msg("Turn on", { $context: "button: switch an MCP server on for a tool" }),
  "turn-off": msg("Turn off", { $context: "button: switch an MCP server off for a tool" }),
  remove: msg("Remove", { $context: "button: remove an MCP server from one tool" }),
  "remove-everywhere": msg("Remove from every tool"),
};

export const mcpActionLabel = (verb: McpChangeVerb, resolve: MessageResolver = m) =>
  resolve(ACTION_LABELS[verb]);

/**
 * The changes a tool's row offers. Where copies differ, a missing server is added from a named
 * tool, one button per copy it could take, in place of adding the usual definition.
 */
export function mcpToolActions(
  inventory: McpServerInventory,
  row: McpServerRow,
  tool: McpToolId,
): ReadonlyArray<McpServerAction> {
  const sources = mcpCopySources(inventory, row, tool);
  if (sources.length === 0) return mcpCellActions(inventory, row, tool);
  return sources.map((from) => ({ kind: "enable", name: row.name, tool, from }));
}

/** A button's label; adding from a named tool says which. */
export function mcpToolActionLabel(
  tools: ReadonlyArray<McpTool>,
  row: McpServerRow,
  action: McpServerAction,
  resolve: MessageResolver = m,
): string {
  return action.kind === "enable" && action.from !== undefined
    ? resolve(msg("Add from {tool}", { tool: mcpToolLabel(tools, action.from) }))
    : mcpActionLabel(mcpChangeVerb(row, action), resolve);
}

const DIFFERENCE_LABELS: Readonly<Record<McpTransportDifference, string>> = {
  transport: msg("Transport", { $context: "how an MCP server is reached: a command, HTTP or SSE" }),
  command: msg("Command", { $context: "the program an MCP server runs" }),
  args: msg("Arguments", { $context: "the arguments of an MCP server's command" }),
  cwd: msg("Folder", { $context: "the folder an MCP server's command runs in" }),
  env: msg("Environment variables"),
  url: msg("URL", { $context: "where an MCP server is reached" }),
  headers: msg("Headers", { $context: "HTTP headers sent to an MCP server" }),
  hidden: msg("A hidden value", {
    $context: "a value the page does not show, such as a token, differs between copies",
  }),
};

/** The name of one way a tool's copy differs from the usual one. */
export const mcpDifferenceLabel = (
  difference: McpTransportDifference,
  resolve: MessageResolver = m,
) => resolve(DIFFERENCE_LABELS[difference]);

export function mcpConfirmTitle(
  verb: McpChangeVerb,
  server: string,
  tool: string,
  resolve: MessageResolver = m,
  source?: string,
): string {
  switch (verb) {
    case "add":
      return source === undefined
        ? resolve(msg("Add {server} to {tool}?", { server, tool }))
        : resolve(msg("Add the {source} copy of {server} to {tool}?", { server, tool, source }));
    case "turn-on":
      return resolve(msg("Turn on {server} for {tool}?", { server, tool }));
    case "turn-off":
      return resolve(msg("Turn off {server} for {tool}?", { server, tool }));
    case "remove":
      return resolve(msg("Remove {server} from {tool}?", { server, tool }));
    case "remove-everywhere":
      return resolve(msg("Remove {server} from every tool?", { server }));
  }
}

/** The plan as lines a confirmation can show: each file it changes, then what it leaves out. */
export function mcpPlanLines(
  plan: Extract<McpServerPreview, { kind: "plan" }>,
  tools: ReadonlyArray<McpTool>,
  resolve: MessageResolver = m,
): ReadonlyArray<string> {
  const changes = plan.changes.map(({ change, configFile: file }) => {
    switch (change) {
      case "add":
        return resolve(msg("Adds it to {file}", { file }));
      case "enable":
        return resolve(msg("Turns it on in {file}", { file }));
      case "disable":
        return resolve(msg("Turns it off in {file}", { file }));
      case "remove":
        return resolve(msg("Removes it from {file}", { file }));
    }
  });
  const notes = plan.notes.map((note) => {
    const tool = mcpToolLabel(tools, note.tool);
    return note.code === "new-file"
      ? resolve(msg("{tool} has no config file yet, so this creates it.", { tool }))
      : resolve(
          msg("{tool} has no place for {fields}, so they are not copied.", {
            tool,
            fields: (note.fields ?? []).join(", "),
          }),
        );
  });
  return [...changes, ...notes];
}

export function mcpRefusalMessage(
  reason: McpServerRefusal,
  tool: string,
  resolve: MessageResolver = m,
): string {
  switch (reason) {
    case "transport-unsupported":
      return resolve(msg("{tool} cannot reach a server over this transport.", { tool }));
    case "cannot-disable":
      return resolve(
        msg("{tool} has no off switch for its own servers. Remove it instead.", { tool }),
      );
    case "invalid-config":
      return resolve(msg("The config file of {tool} is not valid, so it is left alone.", { tool }));
    case "edit-by-hand":
      return resolve(
        msg("{tool} keeps this server in a form this page does not edit. Change it in the file.", {
          tool,
        }),
      );
  }
}

export function mcpAppliedMessage(
  verb: McpChangeVerb,
  server: string,
  tool: string,
  resolve: MessageResolver = m,
): string {
  switch (verb) {
    case "add":
      return resolve(msg("Added {server} to {tool}. New threads use it.", { server, tool }));
    case "turn-on":
      return resolve(msg("Turned on {server} for {tool}. New threads use it.", { server, tool }));
    case "turn-off":
      return resolve(
        msg("Turned off {server} for {tool}. New threads go without it.", { server, tool }),
      );
    case "remove":
      return resolve(
        msg("Removed {server} from {tool}. New threads go without it.", { server, tool }),
      );
    case "remove-everywhere":
      return resolve(
        msg("Removed {server} from every tool. New threads go without it.", { server }),
      );
  }
}

/** `change` is the server's own English title for the change. */
export function mcpUndoMessage(result: McpServerUndoResult, resolve: MessageResolver = m): string {
  switch (result.kind) {
    case "undone":
      return resolve(msg("Undid {change}.", { change: result.title }));
    case "nothing":
      return resolve(msg("There is no change to undo."));
    case "changed":
      return resolve(
        msg("{change} was not undone: the server was edited since, and undoing would lose that.", {
          change: result.title,
        }),
      );
  }
}

/** How long a check may take before it gives up, by how the server is reached. */
export const mcpCheckLimitSeconds = (transport: McpTransport | undefined) =>
  transport?.kind === "stdio" ? 30 : 15;

export function mcpCheckFailureMessage(
  result: Extract<McpServerCheckResult, { status: "failed" }>,
  resolve: MessageResolver = m,
): string {
  switch (result.reason) {
    case "spawn-failed":
      return resolve(msg("Its command could not be started."));
    case "exited":
      return resolve(msg("It stopped before it answered."));
    case "timed-out":
      return resolve(msg("It did not answer in time."));
    case "http-error":
      return result.httpStatus === undefined
        ? resolve(msg("Its URL could not be reached."))
        : resolve(msg("Its URL answered with HTTP {status}.", { status: result.httpStatus }));
    case "protocol-error":
      return resolve(msg("It answered with an error."));
  }
}

const isMcpServersError = Schema.is(McpServersError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** What a known error from these calls means, or null for one this page does not know. */
export function mcpErrorMessage(error: unknown, resolve: MessageResolver = m): string | null {
  if (isAuthorizationError(error)) {
    return resolve(msg("This connection is not allowed to check or change MCP servers."));
  }
  if (!isMcpServersError(error)) return null;
  return error.reason === "not-found"
    ? resolve(
        msg("No MCP server named {server} is configured on this machine.", {
          server: error.server ?? "",
        }),
      )
    : resolve(msg("The config files could not be read or changed."));
}

/** Why a call to the environment failed, for a command whose result was not a success. */
export function mcpCallFailureMessage(
  cause: Cause.Cause<unknown>,
  resolve: MessageResolver = m,
): string {
  if (Cause.hasInterruptsOnly(cause)) return resolve(ENVIRONMENT_REQUEST_INTERRUPTED);
  return (
    mcpErrorMessage(Cause.squash(cause), resolve) ?? resolve(msg("The environment request failed."))
  );
}
