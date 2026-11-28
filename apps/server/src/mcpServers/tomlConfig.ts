/**
 * Editing `[mcp_servers.<name>]` tables in a TOML file line by line, so every other line, comment
 * included, stays as it was. smol-toml reads the file; it cannot write one back with its comments.
 */
import * as Toml from "smol-toml";

import { EditByHand, InvalidConfig, isRecord } from "./jsonConfig.ts";

export function parseToml(text: string): Record<string, unknown> {
  try {
    return Toml.parse(text);
  } catch (cause) {
    throw new InvalidConfig({ cause });
  }
}

export function tomlServers(document: Record<string, unknown>): Record<string, unknown> {
  const servers = document.mcp_servers;
  return isRecord(servers) ? servers : {};
}

/** The dotted key of a table header, unquoted, or undefined for a line that is not a header. */
function headerPath(line: string): ReadonlyArray<string> | undefined {
  const match = /^\s*\[\[?(.+?)\]\]?\s*(?:#.*)?$/.exec(line);
  if (!match) return undefined;
  const keys: Array<string> = [];
  const pattern = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(\.|$)/y;
  const inner = match[1] ?? "";
  while (pattern.lastIndex < inner.length) {
    const part = pattern.exec(inner);
    if (!part) return undefined;
    if (part[1] !== undefined) keys.push(JSON.parse(`"${part[1]}"`) as string);
    else keys.push(part[2] ?? part[3] ?? "");
    if (part[4] === "") break;
  }
  return keys;
}

interface Table {
  readonly path: ReadonlyArray<string>;
  readonly start: number;
  readonly end: number;
}

function tables(lines: ReadonlyArray<string>): ReadonlyArray<Table> {
  const headers: Array<{ path: ReadonlyArray<string>; line: number }> = [];
  let open: '"""' | "'''" | undefined;
  lines.forEach((line, index) => {
    if (open === undefined) {
      const path = headerPath(line);
      if (path) headers.push({ path, line: index });
    }
    for (const quote of ['"""', "'''"] as const) {
      if (open !== undefined && open !== quote) continue;
      if (line.split(quote).length % 2 === 0) open = open === undefined ? quote : undefined;
    }
  });
  return headers.map((header, index) => ({
    path: header.path,
    start: header.line,
    end: headers[index + 1]?.line ?? lines.length,
  }));
}

const isComment = (line: string | undefined) => line !== undefined && /^\s*#/.test(line);
const isBlank = (line: string | undefined) => line !== undefined && line.trim() === "";

/** A table with the comments directly above it and without its trailing blank lines. */
function withComments(lines: ReadonlyArray<string>, table: Table): Table {
  let start = table.start;
  while (isComment(lines[start - 1])) start--;
  let end = table.end;
  while (end > table.start + 1 && isBlank(lines[end - 1])) end--;
  // Comments just above the next header describe that table.
  if (table.end < lines.length) {
    while (end > table.start + 1 && isComment(lines[end - 1])) end--;
    while (end > table.start + 1 && isBlank(lines[end - 1])) end--;
  }
  return { path: table.path, start, end };
}

function serverBlocks(lines: ReadonlyArray<string>, name: string): ReadonlyArray<Table> {
  return tables(lines)
    .filter((table) => table.path[0] === "mcp_servers" && table.path[1] === name)
    .map((table) => withComments(lines, table));
}

/** The text of a server's tables, or undefined when the file does not define it. */
export function tomlBlock(text: string, name: string): string | undefined {
  const lines = text.split("\n");
  const blocks = serverBlocks(lines, name);
  if (blocks.length === 0) {
    if (name in tomlServers(parseToml(text))) throw new EditByHand();
    return undefined;
  }
  return blocks.flatMap((block) => lines.slice(block.start, block.end)).join("\n");
}

function sameServer(text: string, name: string, block: string | undefined): boolean {
  const actual = tomlServers(parseToml(text))[name];
  const expected = block === undefined ? undefined : tomlServers(parseToml(block))[name];
  return JSON.stringify(actual) === JSON.stringify(expected);
}

/** The file with the server's tables replaced by `block`, or removed when it is undefined. */
export function putTomlBlock(text: string, name: string, block: string | undefined): string {
  tomlBlock(text, name);
  const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const blocks = serverBlocks(lines, name);
  const removed = (index: number) =>
    blocks.some((range) => index >= range.start && index < range.end);
  const lastServer = tables(lines).findLast((table) => table.path[0] === "mcp_servers");
  const anchor =
    blocks[0]?.start ?? (lastServer ? withComments(lines, lastServer).end : lines.length);
  const kept = lines.filter((_, index) => !removed(index));
  const position = lines.slice(0, anchor).filter((_, index) => !removed(index)).length;
  const before = kept.slice(0, position);
  const after = kept.slice(position);
  while (isBlank(before.at(-1)) && isBlank(after[0])) after.shift();
  if (block === undefined && after.length === 0) while (isBlank(before.at(-1))) before.pop();
  const inserted = block === undefined ? [] : block.replace(/\n+$/, "").split("\n");
  const gapBefore = inserted.length > 0 && before.length > 0 && !isBlank(before.at(-1)) ? [""] : [];
  const gapAfter = inserted.length > 0 && after.length > 0 && !isBlank(after[0]) ? [""] : [];
  const joined = [...before, ...gapBefore, ...inserted, ...gapAfter, ...after].join("\n");
  const result = joined === "" ? "" : `${joined}\n`;
  if (!sameServer(result, name, block)) throw new EditByHand();
  return result;
}

/** Renders a new server's tables. */
export function renderTomlBlock(name: string, value: Record<string, unknown>): string {
  return Toml.stringify({ mcp_servers: { [name]: value } }).replace(/\n+$/, "");
}

/** Sets `enabled = false`, or removes it to switch the server back on, inside its own table. */
export function setTomlEnabled(text: string, name: string, enabled: boolean): string {
  const lines = text.split("\n");
  const main = tables(lines).find(
    (table) => table.path.length === 2 && table.path[0] === "mcp_servers" && table.path[1] === name,
  );
  if (!main) throw new EditByHand();
  const flag = lines
    .slice(main.start + 1, main.end)
    .findIndex((line) => /^\s*enabled\s*=/.test(line));
  const next = [...lines];
  if (flag >= 0) next.splice(main.start + 1 + flag, 1, ...(enabled ? [] : ["enabled = false"]));
  else if (!enabled) next.splice(main.start + 1, 0, "enabled = false");
  const result = next.join("\n");
  const server = tomlServers(parseToml(result))[name];
  if (!isRecord(server) || (server.enabled ?? true) !== enabled) throw new EditByHand();
  return result;
}
