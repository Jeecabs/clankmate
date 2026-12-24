import type {
  McpServerAction,
  McpServerInventory,
  McpServerRow,
  McpTool,
  McpToolId,
  McpTransport,
} from "@t3tools/contracts/mcpServers";

/**
 * The tools worth a column: those whose config file exists or that hold one of the servers. The
 * rest have nothing to show, and ten columns do not fit a phone.
 */
export function mcpServerColumns(inventory: McpServerInventory): ReadonlyArray<McpTool> {
  const used = new Set(inventory.rows.flatMap((row) => Object.keys(row.cells)));
  return inventory.tools.filter((tool) => tool.exists || used.has(tool.id));
}

export type McpCellCode = "built-in" | "absent" | "on" | "off" | "on-differs" | "off-differs";

/** What one cell shows. Interfaces write the copy for each code. */
export function mcpCellCode(row: McpServerRow, tool: McpToolId): McpCellCode {
  if (row.builtIn) return "built-in";
  const cell = row.cells[tool];
  if (!cell) return "absent";
  return cell.differs ? `${cell.state}-differs` : cell.state;
}

/**
 * The changes a cell offers, ready to preview. A missing server can be copied in when some tool
 * has it over a transport this one speaks; a tool with no off switch only offers removal.
 */
export function mcpCellActions(
  inventory: McpServerInventory,
  row: McpServerRow,
  tool: McpToolId,
): ReadonlyArray<McpServerAction> {
  const target = inventory.tools.find((candidate) => candidate.id === tool);
  if (row.builtIn || !target || target.issue !== undefined) return [];
  const { name } = row;
  const cell = row.cells[tool];
  if (!cell) {
    const reachable = row.transport !== undefined && target.transports.includes(row.transport.kind);
    return reachable ? [{ kind: "enable", name, tool }] : [];
  }
  const remove: McpServerAction = { kind: "remove", name, tool };
  if (cell.state === "off") return [{ kind: "enable", name, tool }, remove];
  return target.canDisable ? [{ kind: "disable", name, tool }, remove] : [remove];
}

/**
 * The tools a missing server can be copied from, when copies differ and so the choice matters:
 * each tool holding it over a transport the target speaks. Empty when every copy is the same.
 */
export function mcpCopySources(
  inventory: McpServerInventory,
  row: McpServerRow,
  tool: McpToolId,
): ReadonlyArray<McpToolId> {
  const target = inventory.tools.find((candidate) => candidate.id === tool);
  if (row.builtIn || !target || target.issue !== undefined || row.cells[tool]) return [];
  const cells = inventory.tools.flatMap((candidate) => {
    const cell = row.cells[candidate.id];
    return cell ? [{ id: candidate.id, cell }] : [];
  });
  if (!cells.some(({ cell }) => cell.differs)) return [];
  return cells
    .filter(({ cell }) => target.transports.includes(cell.transport.kind))
    .map(({ id }) => id);
}

export type McpTransportDifference =
  | "transport"
  | "command"
  | "args"
  | "cwd"
  | "env"
  | "url"
  | "headers"
  /** Nothing shown differs, so a value the page hides does: an env or header value, a token. */
  | "hidden";

const sameKeys = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  left.length === right.length && [...left].sort().join("\0") === [...right].sort().join("\0");

/** What sets one copy's transport apart from the usual one, as far as the redacted view shows. */
export function mcpTransportDifferences(
  usual: McpTransport,
  other: McpTransport,
): ReadonlyArray<McpTransportDifference> {
  const found: McpTransportDifference[] = [];
  if (usual.kind !== other.kind) found.push("transport");
  if (usual.kind === "stdio" && other.kind === "stdio") {
    if (usual.command !== other.command) found.push("command");
    if (usual.args.join("\0") !== other.args.join("\0")) found.push("args");
    if (usual.cwd !== other.cwd) found.push("cwd");
    if (!sameKeys(usual.envKeys, other.envKeys)) found.push("env");
  } else if (usual.kind !== "stdio" && other.kind !== "stdio") {
    if (usual.url !== other.url) found.push("url");
    if (!sameKeys(usual.headerKeys, other.headerKeys)) found.push("headers");
  }
  return found.length > 0 ? found : ["hidden"];
}

/** One line for a transport: the command and its arguments, or the URL. */
export function mcpTransportLabel(transport: McpTransport): string {
  return transport.kind === "stdio"
    ? [transport.command, ...transport.args].join(" ")
    : transport.url;
}
