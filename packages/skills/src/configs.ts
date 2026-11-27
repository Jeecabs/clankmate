import * as NodePath from "node:path";

import { expandHome, tildify } from "./providers.ts";

const CODEX_BLOCK = /^\s*\[\[\s*skills\.config\s*\]\]\s*(?:#.*)?$/;
const TABLE_HEADER = /^\s*\[/;

interface CodexBlock {
  readonly start: number;
  readonly end: number;
  readonly name?: string;
  readonly path?: string;
  readonly enabled?: boolean;
}

function tomlString(line: string, key: string): string | undefined {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)')`).exec(line);
  if (!match) return undefined;
  if (match[2] !== undefined) return match[2];
  try {
    return JSON.parse(`"${match[1] ?? ""}"`) as string;
  } catch {
    return match[1];
  }
}

function codexBlocks(lines: readonly string[]): CodexBlock[] {
  const blocks: CodexBlock[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (!CODEX_BLOCK.test(lines[index] ?? "")) continue;
    let end = index + 1;
    while (end < lines.length && !TABLE_HEADER.test(lines[end] ?? "")) end++;
    let name: string | undefined;
    let skillPath: string | undefined;
    let enabled: boolean | undefined;
    for (const line of lines.slice(index + 1, end)) {
      name ??= tomlString(line, "name");
      skillPath ??= tomlString(line, "path");
      const flag = /^\s*enabled\s*=\s*(true|false)\b/.exec(line);
      if (flag) enabled = flag[1] === "true";
    }
    blocks.push({
      start: index,
      end,
      ...(name !== undefined ? { name } : {}),
      ...(skillPath !== undefined ? { path: skillPath } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
    });
    index = end - 1;
  }
  return blocks;
}

function skillNameFromPath(value: string): string {
  const trimmed = value.replace(/[/\\]SKILL\.md$/i, "").replace(/[/\\]+$/, "");
  return NodePath.basename(trimmed);
}

function codexBlockSkill(block: CodexBlock): string | undefined {
  return block.name ?? (block.path ? skillNameFromPath(block.path) : undefined);
}

/** Codex disables every copy that a `name` selector matches, so names are the unit here. */
export function codexDeniedNames(text: string | undefined): Set<string> {
  const names = new Set<string>();
  if (!text) return names;
  for (const block of codexBlocks(text.split("\n"))) {
    const skill = codexBlockSkill(block);
    if (skill && block.enabled === false) names.add(skill);
  }
  return names;
}

export function withCodexDeny(text: string | undefined, name: string, denied: boolean): string {
  const source = text ?? "";
  if (/^\s*\[skills\]\s*$/m.test(source) && /^\s*config\s*=\s*\[/m.test(source)) {
    throw new Error("Codex config.toml sets skills.config inline; edit it by hand");
  }
  const lines = source.split("\n");
  const drop = new Set<number>();
  for (const block of codexBlocks(lines)) {
    if (codexBlockSkill(block) !== name || block.enabled !== false) continue;
    for (let index = block.start; index < block.end; index++) drop.add(index);
  }
  const kept = lines.filter((_, index) => !drop.has(index));
  let result = kept.join("\n").replace(/\n{3,}/g, "\n\n");
  if (denied) {
    if (result.length > 0 && !result.endsWith("\n")) result += "\n";
    if (result.length > 0 && !result.endsWith("\n\n")) result += "\n";
    result += `[[skills.config]]\nname = ${JSON.stringify(name)}\nenabled = false\n`;
  }
  return result;
}

function parsePiSettings(text: string | undefined, file: string): Record<string, unknown> {
  if (text === undefined || text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix it before changing Pi skills`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${file} is not a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

function piExclusionTarget(entry: unknown, home: string): string | undefined {
  if (typeof entry !== "string" || !entry.startsWith("-")) return undefined;
  return NodePath.resolve(expandHome(entry.slice(1), home)).replace(/[/\\]SKILL\.md$/i, "");
}

/** Pi's `-path` entry hides exactly one discovered path; verified against pi 1.6 over RPC. */
export function piDeniedNames(
  text: string | undefined,
  storeDir: string,
  home: string,
): { names: Set<string>; error?: string } {
  const names = new Set<string>();
  let settings: Record<string, unknown>;
  try {
    settings = parsePiSettings(text, "Pi settings.json");
  } catch (error) {
    return { names, error: (error as Error).message };
  }
  const skills = Array.isArray(settings.skills) ? settings.skills : [];
  for (const entry of skills) {
    const target = piExclusionTarget(entry, home);
    if (target && NodePath.dirname(target) === storeDir) names.add(NodePath.basename(target));
  }
  return { names };
}

export function withPiDeny(
  text: string | undefined,
  file: string,
  name: string,
  denied: boolean,
  storeDir: string,
  home: string,
): string {
  const settings = parsePiSettings(text, file);
  const current = Array.isArray(settings.skills) ? [...(settings.skills as unknown[])] : [];
  const target = NodePath.join(storeDir, name);
  const next = current.filter((entry) => piExclusionTarget(entry, home) !== target);
  if (denied) next.push(`-${tildify(target, home)}`);
  const result = { ...settings };
  if (next.length > 0) result.skills = next;
  else delete result.skills;
  return JSON.stringify(result, null, 2) + "\n";
}
