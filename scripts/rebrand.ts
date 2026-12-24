/* oxlint-disable effecttsgo/node-builtin-import -- a one-shot maintenance script with no Effect runtime. */
/* oxlint-disable effecttsgo/global-console -- prints a summary for the person running it. */
// Re-applies the fork's product name to interface copy. Run it after merging upstream.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const UPSTREAM_NAME = "T3 Code";
const FORK_NAME = "Clankmate";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");

interface App {
  readonly dir: string;
  readonly sources: readonly string[];
  readonly translations: string;
}

const APPS: readonly App[] = [
  {
    dir: "apps/web",
    sources: ["apps/web/src", "packages/client-runtime/src", "packages/shared/src"],
    translations: "apps/web/src/i18n/translations",
  },
  {
    dir: "apps/mobile",
    sources: ["apps/mobile/src"],
    translations: "apps/mobile/src/i18n/translations",
  },
  {
    dir: "apps/desktop",
    sources: ["apps/desktop/src"],
    translations: "apps/desktop/src/i18n/translations",
  },
];

// Lines that name T3's own services truthfully, or identifiers shared with an installed T3 Code.
const KEEP = [
  /GitHub [Aa]pp/,
  /\(Alpha\)/,
  /Safe Storage/,
  /Written by T3 Code/,
  /T3 Code has moved/,
  /unofficial fork of T3 Code/i,
  // Profile folder names from upstream releases, which the desktop app migrates from.
  /legacy:\s*"T3 Code/,
  /Application Support\/T3 Code/,
  /T3 Code \\\(/,
  // The server names a linked machine this way, and clients read the machine's own name out of it.
  /T3 Code · /,
  // Paths in tests exercise quoting of spaces, which the fork name does not have.
  /\/T3 Code\//,
];

// URL-encoded spellings name the product too, for example a connector name in a link.
const SPELLINGS = [
  [UPSTREAM_NAME, FORK_NAME],
  ["T3%20Code", FORK_NAME],
  ["T3+Code", FORK_NAME],
] as const;

function rename(text: string): string {
  return SPELLINGS.reduce((result, [from, to]) => result.replaceAll(from, to), text);
}

function isComment(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("{/*")
  );
}

function rewriteLine(line: string): string {
  const named = SPELLINGS.some(([from]) => line.includes(from));
  if (!named || isComment(line) || KEEP.some((pattern) => pattern.test(line))) return line;
  const commentAt = line.indexOf(" // ");
  if (commentAt >= 0) {
    return rename(line.slice(0, commentAt)) + line.slice(commentAt);
  }
  return rename(line);
}

// The server imports packages/shared, so only its client-only `*Copy` modules carry interface copy.
const SHARED_SOURCES = NodePath.join("packages", "shared", "src");

function sourceFiles(dir: string, skip: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && !skip.has(full)) out.push(...sourceFiles(full, skip));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      (!full.includes(SHARED_SOURCES) || /Copy\.tsx?$/.test(entry.name))
    ) {
      out.push(full);
    }
  }
  return out;
}

type Catalog = Record<string, unknown>;

function readCatalogs(dir: string): Map<string, Catalog> {
  const catalogs = new Map<string, Catalog>();
  for (const name of NodeFS.readdirSync(dir).filter((file) => file.endsWith(".json"))) {
    catalogs.set(
      name,
      JSON.parse(NodeFS.readFileSync(NodePath.join(dir, name), "utf8")) as Catalog,
    );
  }
  return catalogs;
}

function renamed(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value).replaceAll(UPSTREAM_NAME, FORK_NAME));
}

/** gt keys catalogs by a hash of the English, so renaming re-keys strings; carry their translations over. */
function carryTranslations(dir: string, before: Map<string, Catalog>): number {
  const oldEnglish = before.get("en.json") ?? {};
  const oldKeyByText = new Map(
    Object.entries(oldEnglish).map(([key, value]) => [JSON.stringify(value), key]),
  );
  const after = readCatalogs(dir);
  const english = after.get("en.json") ?? {};
  let carried = 0;
  for (const [name, catalog] of after) {
    if (name === "en.json") continue;
    const previous = before.get(name) ?? {};
    for (const [key, value] of Object.entries(english)) {
      if (!JSON.stringify(value).includes(FORK_NAME)) continue;
      const oldKey = oldKeyByText.get(JSON.stringify(value).replaceAll(FORK_NAME, UPSTREAM_NAME));
      if (!oldKey || previous[oldKey] === undefined) continue;
      catalog[key] = renamed(previous[oldKey]);
      carried++;
    }
    NodeFS.writeFileSync(NodePath.join(dir, name), JSON.stringify(catalog, null, 2) + "\n");
  }
  return carried;
}

// Copy outside the translated sources: the tab title set at build time and the boot splash.
const EXTRA_FILES = ["apps/web/vite.config.ts", "apps/web/index.html"];

// Snapshot every catalog first: client-runtime copy is scanned by both web and mobile.
const snapshots = new Map(
  APPS.map((app) => [app, readCatalogs(NodePath.join(repoRoot, app.translations))]),
);
const translationDirs = new Set(APPS.map((app) => NodePath.join(repoRoot, app.translations)));
let changedFiles = 0;
for (const source of new Set(APPS.flatMap((app) => app.sources))) {
  for (const file of sourceFiles(NodePath.join(repoRoot, source), translationDirs)) {
    const text = NodeFS.readFileSync(file, "utf8");
    const next = text.split("\n").map(rewriteLine).join("\n");
    if (next === text) continue;
    NodeFS.writeFileSync(file, next);
    changedFiles++;
  }
}
for (const relative of EXTRA_FILES) {
  const file = NodePath.join(repoRoot, relative);
  const text = NodeFS.readFileSync(file, "utf8");
  const next = text.split("\n").map(rewriteLine).join("\n");
  if (next !== text) {
    NodeFS.writeFileSync(file, next);
    changedFiles++;
  }
}
if (changedFiles === 0) {
  console.log(`Nothing left to rename; the copy already says ${FORK_NAME}.`);
} else {
  for (const app of APPS) {
    NodeChildProcess.execFileSync("pnpm", ["run", "i18n:generate"], {
      cwd: NodePath.join(repoRoot, app.dir),
      stdio: "inherit",
    });
    const carried = carryTranslations(
      NodePath.join(repoRoot, app.translations),
      snapshots.get(app) ?? new Map(),
    );
    console.log(`${app.dir}: kept ${carried} translations`);
  }
  console.log(`Renamed copy in ${changedFiles} files.`);
}
