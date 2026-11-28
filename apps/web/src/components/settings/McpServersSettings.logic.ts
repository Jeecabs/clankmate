import type { McpTransportDifference } from "@t3tools/client-runtime/state/mcp-servers-logic";
import type {
  McpServerAction,
  McpServerChangeKind,
  McpServerCheckResult,
  McpServerRefusal,
  McpToolId,
  McpTransportKind,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

/** Where a check's result is kept: the row's usual copy, or one tool's own copy. */
export const checkKey = (name: string, tool?: McpToolId) =>
  tool === undefined ? name : `${name}\u0000${tool}`;

/** Runs `work` on every item, at most `limit` at a time, in order. */
export async function runBounded<A>(
  items: ReadonlyArray<A>,
  limit: number,
  work: (item: A) => Promise<unknown>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    const index = next++;
    if (index >= items.length) return;
    await work(items[index]!);
    await worker();
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export type MatrixFit = "xl" | "2xl" | "3xl" | "never";

/**
 * The narrowest container query at which the tool matrix fits without scrolling sideways, so its
 * header can stick to the page. Headers wrap at spaces, so a column is as wide as its longest word
 * or its widest tag; the server name and check result take the rest.
 */
export function matrixFit(labels: ReadonlyArray<string>): MatrixFit {
  const columns = labels.reduce(
    (sum, label) =>
      sum + Math.max(60, Math.max(...label.split(/\s+/).map((word) => word.length)) * 7 + 16),
    0,
  );
  const width = 250 + columns;
  if (width <= 576) return "xl";
  if (width <= 672) return "2xl";
  if (width <= 768) return "3xl";
  return "never";
}

export const TRANSPORT_LABELS: Readonly<Record<McpTransportKind, string>> = {
  stdio: "stdio",
  http: "HTTP",
  sse: "SSE",
};

const DIFFERENCE_COPY = {
  transport: msg("Transport", { $context: "how an MCP server is reached" }),
  command: msg("Command", { $context: "the program an MCP server runs" }),
  args: msg("Arguments", { $context: "command-line arguments" }),
  cwd: msg("Working folder"),
  env: msg("Env names", { $context: "environment variable names" }),
  url: msg("URL"),
  headers: msg("Header names", { $context: "HTTP header names" }),
  hidden: msg("Hidden values", { $context: "env or header values the page does not show" }),
} as const satisfies Record<McpTransportDifference, string>;

export const differenceText = (difference: McpTransportDifference, resolve: MessageResolver) =>
  resolve(DIFFERENCE_COPY[difference]);

const CHANGE_COPY = {
  add: msg("Add", { $context: "an MCP server to a config file" }),
  enable: msg("Turn on", { $context: "an MCP server" }),
  disable: msg("Turn off", { $context: "an MCP server" }),
  remove: msg("Remove", { $context: "an MCP server from a config file" }),
} as const satisfies Record<McpServerChangeKind, string>;

export const changeText = (change: McpServerChangeKind, resolve: MessageResolver) =>
  resolve(CHANGE_COPY[change]);

/** The sentence naming what an action does, for a dialog title. */
export function actionTitle(
  action: McpServerAction,
  label: (tool: McpToolId) => string,
  adds: boolean,
  resolve: MessageResolver,
): string {
  const server = action.name;
  switch (action.kind) {
    case "remove-everywhere":
      return resolve(msg("Remove {server} everywhere"), { server });
    case "remove":
      return resolve(msg("Remove {server} from {tool}"), { server, tool: label(action.tool) });
    case "disable":
      return resolve(msg("Turn off {server} for {tool}"), { server, tool: label(action.tool) });
    case "enable":
      if (!adds) {
        return resolve(msg("Turn on {server} for {tool}"), { server, tool: label(action.tool) });
      }
      return action.from === undefined
        ? resolve(msg("Add {server} to {tool}"), { server, tool: label(action.tool) })
        : resolve(msg("Copy {server} from {from} to {tool}"), {
            server,
            from: label(action.from),
            tool: label(action.tool),
          });
  }
}

export function refusalText(
  reason: McpServerRefusal,
  tool: string,
  file: string,
  transport: string,
  resolve: MessageResolver,
): string {
  switch (reason) {
    case "transport-unsupported":
      return resolve(msg("{tool} cannot reach a server over {transport}."), { tool, transport });
    case "cannot-disable":
      return resolve(msg("{tool} has no off switch for its own servers. Remove it instead."), {
        tool,
      });
    case "invalid-config":
      return resolve(msg("{file} is not valid, so it is left alone. Fix it by hand first."), {
        file,
      });
    case "edit-by-hand":
      return resolve(
        msg("{file} defines this server in a form this page does not edit. Change it by hand."),
        { file },
      );
  }
}

type Failure = Extract<McpServerCheckResult, { status: "failed" }>;

export function failureText(result: Failure, resolve: MessageResolver): string {
  switch (result.reason) {
    case "spawn-failed":
      return resolve(msg("The command could not be started."));
    case "exited":
      return resolve(msg("The command exited before it answered."));
    case "timed-out":
      return resolve(msg("No answer within {seconds} seconds."), {
        seconds: Math.round(result.durationMs / 1000),
      });
    case "http-error":
      return result.httpStatus === undefined
        ? resolve(msg("The URL could not be reached."))
        : resolve(msg("The URL answered with HTTP {status}."), { status: result.httpStatus });
    case "protocol-error":
      return resolve(msg("It answered, but not as an MCP server."));
  }
}
