import * as NodePath from "node:path";

export type ProviderId = "claude" | "codex" | "agy" | "pi" | "gemini" | "antigravity";

export interface Provider {
  readonly id: ProviderId;
  readonly label: string;
  /** User skill folders the provider scans, in its precedence order. Links are written to the first. */
  readonly dirs: readonly string[];
  /** The provider loads ~/.agents/skills itself, so a store skill is on unless a config entry denies it. */
  readonly readsStore: boolean;
  readonly deny?: { readonly kind: "codex-config" | "pi-settings"; readonly file: string };
  /** Shown only when one of its folders exists. */
  readonly optional: boolean;
}

export interface Context {
  readonly home: string;
  readonly storeDir: string;
  readonly dataDir: string;
  readonly providers: readonly Provider[];
}

type Env = Readonly<Record<string, string | undefined>>;

export function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return NodePath.join(home, value.slice(2));
  return value;
}

export function tildify(value: string, home: string): string {
  if (value === home) return "~";
  return value.startsWith(home + NodePath.sep) ? "~" + value.slice(home.length) : value;
}

function envDir(env: Env, key: string, home: string, fallback: string): string {
  const value = env[key]?.trim();
  return value ? NodePath.resolve(expandHome(value, home)) : fallback;
}

export function makeContext(input: { home: string; env: Env; storeDir?: string }): Context {
  const { home, env } = input;
  const claudeHome = envDir(env, "CLAUDE_CONFIG_DIR", home, NodePath.join(home, ".claude"));
  const codexHome = envDir(env, "CODEX_HOME", home, NodePath.join(home, ".codex"));
  const piHome = envDir(env, "PI_CODING_AGENT_DIR", home, NodePath.join(home, ".pi", "agent"));
  const gemini = NodePath.join(home, ".gemini");
  const storeDir = input.storeDir ?? NodePath.join(home, ".agents", "skills");
  return {
    home,
    storeDir,
    dataDir: NodePath.join(NodePath.dirname(storeDir), ".t3-skills"),
    providers: [
      {
        id: "claude",
        label: "Claude",
        dirs: [NodePath.join(claudeHome, "skills")],
        readsStore: false,
        optional: false,
      },
      {
        id: "codex",
        label: "Codex",
        dirs: [NodePath.join(codexHome, "skills")],
        readsStore: true,
        deny: { kind: "codex-config", file: NodePath.join(codexHome, "config.toml") },
        optional: false,
      },
      {
        id: "agy",
        label: "Antigravity",
        // The CLI ignores ~/.agents/skills; it only reads .agents/skills inside a project.
        dirs: [
          NodePath.join(gemini, "config", "skills"),
          NodePath.join(gemini, "antigravity-cli", "skills"),
        ],
        readsStore: false,
        optional: false,
      },
      {
        id: "pi",
        label: "Pi",
        dirs: [NodePath.join(piHome, "skills")],
        readsStore: true,
        deny: { kind: "pi-settings", file: NodePath.join(piHome, "settings.json") },
        optional: false,
      },
      {
        id: "gemini",
        label: "Gemini",
        dirs: [NodePath.join(gemini, "skills")],
        readsStore: false,
        optional: true,
      },
      {
        id: "antigravity",
        // The desktop app keeps its own folder, which the CLI above never reads.
        label: "Antigravity app",
        dirs: [NodePath.join(gemini, "antigravity", "skills")],
        readsStore: false,
        optional: true,
      },
    ],
  };
}
