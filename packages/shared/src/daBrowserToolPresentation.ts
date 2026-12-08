/**
 * Recognizes da-browser's `browser_*` tools under every provider's naming (Clankmate's
 * `/mcp/da-browser`, Claude Code's native plugin, Antigravity's `browser` server, Pi's bare
 * names, OpenCode's prefixed names) and pulls the parts a timeline row shows. The sentences
 * themselves are translated in `@t3tools/client-runtime`.
 */

const DA_BROWSER_TOOL_IDS = [
  "browser_status",
  "browser_connect",
  "browser_open",
  "browser_snapshot",
  "browser_read",
  "browser_click",
  "browser_find",
  "browser_fill",
  "browser_select",
  "browser_press",
  "browser_scroll",
  "browser_wait",
  "browser_nav",
  "browser_get",
  "browser_debug",
  "browser_command",
  "browser_eval",
  "browser_tab",
  "browser_is",
  "browser_set",
  "browser_har",
  "browser_cookies",
  "browser_record",
  "browser_trace",
  "browser_checkpoint",
  "browser_react",
  "browser_a11y",
  "browser_vitals",
] as const;
export type DaBrowserToolId = (typeof DA_BROWSER_TOOL_IDS)[number];

const TOOL_IDS: ReadonlySet<string> = new Set(DA_BROWSER_TOOL_IDS);
const isToolId = (value: string): value is DaBrowserToolId => TOOL_IDS.has(value);

/** `da-browser`, Antigravity's `browser`, and wrapped names such as `plugin_da-browser_da-browser`. */
const isDaBrowserServer = (server: string): boolean => {
  const normalized = server.toLowerCase().replaceAll("_", "-");
  return (
    normalized === "browser" || normalized === "dabrowser" || normalized.endsWith("da-browser")
  );
};

export function resolveDaBrowserToolId(rawName: string | undefined): DaBrowserToolId | null {
  const trimmed = rawName?.trim().toLowerCase();
  if (!trimmed) return null;
  if (isToolId(trimmed)) return trimmed;
  const match =
    /^mcp__(.+)__(browser_[a-z0-9_]+)$/.exec(trimmed) ??
    /^([a-z0-9_-]+?)[.:/_](browser_[a-z0-9_]+)$/.exec(trimmed);
  if (!match?.[1] || !match[2] || !isDaBrowserServer(match[1])) return null;
  return isToolId(match[2]) ? match[2] : null;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const stringField = (record: Record<string, unknown> | undefined, key: string) => {
  const value = record?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
};

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function compactUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    return clip(`${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`, 64);
  } catch {
    return clip(raw, 64);
  }
}

/**
 * What a call acts on, as a literal the row shows verbatim: a URL's host and path, an `@ref`,
 * a quoted locator, a key, or `Obscura`. Undefined when the call names nothing specific.
 */
export function daBrowserToolTarget(toolId: DaBrowserToolId, input: unknown): string | undefined {
  const record = asRecord(input);
  switch (toolId) {
    case "browser_open":
    case "browser_read": {
      const url = stringField(record, "url");
      return url ? compactUrl(url) : undefined;
    }
    case "browser_connect":
      return stringField(record, "engine") === "obscura" ? "Obscura" : undefined;
    case "browser_click":
    case "browser_fill":
    case "browser_select": {
      const ref = stringField(record, "ref");
      return ref ? (ref.startsWith("@") ? ref : `@${ref}`) : undefined;
    }
    case "browser_find": {
      const value = stringField(record, "value");
      return value ? `"${clip(value, 40)}"` : undefined;
    }
    case "browser_press":
      return stringField(record, "key");
    default:
      return undefined;
  }
}

function collectOutputText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectOutputText).filter(Boolean).join("\n");
  const record = asRecord(value);
  if (!record) return "";
  if (typeof record.text === "string") return record.text;
  if (Array.isArray(record.content)) return collectOutputText(record.content);
  return "";
}

/** The PNG a `browser_checkpoint` saved, named in its result text, for an inline thumbnail. */
export function extractDaBrowserImagePath(
  rawName: string | undefined,
  output: unknown,
): string | null {
  if (resolveDaBrowserToolId(rawName) !== "browser_checkpoint") return null;
  const match = /(?:^|\s)((?:\/|[A-Za-z]:\\)[^\s"'`<>]+\.png)(?=\s|$)/m.exec(
    collectOutputText(output),
  );
  return match?.[1] ?? null;
}
