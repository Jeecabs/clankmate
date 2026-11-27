import { parse as parseYaml } from "yaml";

export interface SkillMeta {
  readonly frontmatter: "ok" | "missing" | "malformed";
  readonly name?: string;
  readonly description?: string;
}

export interface Issue {
  readonly level: "error" | "warn" | "info";
  readonly text: string;
}

const FRONTMATTER = /^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const NAME_RULE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseSkillFile(text: string): SkillMeta {
  const match = FRONTMATTER.exec(text);
  if (!match) return { frontmatter: "missing" };
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    return { frontmatter: "malformed" };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { frontmatter: "malformed" };
  }
  const record = data as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : undefined;
  const description =
    typeof record.description === "string"
      ? record.description.replace(/\s+/g, " ").trim()
      : undefined;
  return {
    frontmatter: "ok",
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
  };
}

export function skillFileIssues(folder: string, meta: SkillMeta): Issue[] {
  if (meta.frontmatter === "missing") {
    return [{ level: "error", text: "SKILL.md has no frontmatter, so Codex and Pi skip it" }];
  }
  if (meta.frontmatter === "malformed") {
    return [{ level: "error", text: "SKILL.md frontmatter is not valid YAML" }];
  }
  const issues: Issue[] = [];
  if (!meta.description) {
    issues.push({ level: "error", text: "No description, so Codex and Pi skip it" });
  } else if (meta.description.length > 1024) {
    issues.push({
      level: "warn",
      text: `Description is ${meta.description.length} characters; the limit is 1024`,
    });
  }
  if (meta.name === undefined) {
    issues.push({ level: "warn", text: "No name in frontmatter" });
  } else {
    if (!NAME_RULE.test(meta.name) || meta.name.length > 64) {
      issues.push({
        level: "warn",
        text: `Name "${meta.name}" breaks the Agent Skills naming rules`,
      });
    }
    if (meta.name !== folder) {
      issues.push({
        level: "warn",
        text: `Name "${meta.name}" differs from its folder "${folder}"`,
      });
    }
  }
  return issues;
}

export function isValidSkillName(name: string): boolean {
  return NAME_RULE.test(name) && name.length <= 64;
}

export function skillTemplate(name: string): string {
  return `---\nname: ${name}\ndescription: Describe what this skill does and when an agent should use it.\n---\n\n# ${name}\n\n`;
}
