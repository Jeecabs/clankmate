import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface SourceRecord {
  /** What the user typed, such as `owner/repo/skills/name`. */
  readonly source: string;
  readonly url: string;
  readonly ref?: string;
  /** Skill folder inside the repository, `.` for the root. */
  readonly subpath: string;
  readonly commit?: string;
  readonly installedAt: string;
}

export function sourcesFile(dataDir: string): string {
  return NodePath.join(dataDir, "sources.json");
}

export function readSources(dataDir: string): Record<string, SourceRecord> {
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(sourcesFile(dataDir), "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SourceRecord>) : {};
  } catch {
    return {};
  }
}

export function serializeSources(sources: Record<string, SourceRecord>): string | null {
  const names = Object.keys(sources).toSorted();
  if (names.length === 0) return null;
  return (
    JSON.stringify(Object.fromEntries(names.map((name) => [name, sources[name]])), null, 2) + "\n"
  );
}
