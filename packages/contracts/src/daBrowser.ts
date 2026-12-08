import * as Schema from "effect/Schema";

import { ThreadId, TrimmedString } from "./baseSchemas.ts";

/**
 * First-class da-browser support: manages the Jeecabs/da-browser checkout, agent-browser & CDP
 * health, per-thread pinned Controlled Tabs, and which browser backend Clankmate gives agents.
 * Stored under `<baseDir>/da-browser/config.json` rather than `settings.json` so upstream T3 Code
 * settings stay untouched.
 */

export const DA_BROWSER_MCP_SERVER_NAME = "da-browser";
export const DA_BROWSER_HTTP_PATH = "/mcp/da-browser";
/** The native Claude Code plugin, which Clankmate switches off in sessions it serves itself. */
export const DA_BROWSER_CLAUDE_PLUGIN_ID = "da-browser@da-browser";
export const DA_BROWSER_REPO_URL = "https://github.com/Jeecabs/da-browser.git";
export const DA_BROWSER_REPO_SSH_URL = "git@github.com:Jeecabs/da-browser.git";
const DEFAULT_DA_BROWSER_PORT = 9222;
export const DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION = "0.45.0";

export const DaBrowserBackendMode = Schema.Literals(["preview", "da-browser", "both"]);
export type DaBrowserBackendMode = typeof DaBrowserBackendMode.Type;

export const DaBrowserInputMode = Schema.Literals(["human", "smooth", "instant"]);
export type DaBrowserInputMode = typeof DaBrowserInputMode.Type;

/** `chromium` is the user's own signed-in Dia/Chromium over CDP; `obscura` is headless. */
export const DaBrowserEngine = Schema.Literals(["chromium", "obscura"]);
export type DaBrowserEngine = typeof DaBrowserEngine.Type;

export const DaBrowserPort = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));
export type DaBrowserPort = typeof DaBrowserPort.Type;

export const DaBrowserConfig = Schema.Struct({
  /** Which browser backend Clankmate exposes to agents: built-in preview, da-browser, or both. */
  mode: DaBrowserBackendMode,
  /** Dia/Chromium remote debugging port (`PI_BROWSER_PORT`). */
  port: DaBrowserPort,
  /** Pointer movement mode (`DA_BROWSER_INPUT_MODE`). */
  inputMode: DaBrowserInputMode,
  /** Whether to inject the Controlled Tab edge glow and favicon (`PI_BROWSER_CONTROL_BANNER`). */
  controlBanner: Schema.Boolean,
  /** Optional local checkout path overriding Clankmate's managed `da-browser/repo`. */
  repoPath: Schema.optionalKey(TrimmedString),
});
export type DaBrowserConfig = typeof DaBrowserConfig.Type;

export const DEFAULT_DA_BROWSER_CONFIG: DaBrowserConfig = {
  mode: "preview",
  port: DEFAULT_DA_BROWSER_PORT,
  inputMode: "human",
  controlBanner: true,
};

export const DaBrowserConfigPatch = Schema.Struct({
  mode: Schema.optionalKey(DaBrowserBackendMode),
  port: Schema.optionalKey(DaBrowserPort),
  inputMode: Schema.optionalKey(DaBrowserInputMode),
  controlBanner: Schema.optionalKey(Schema.Boolean),
  /** Null clears a custom checkout override and returns to Clankmate's managed path. */
  repoPath: Schema.optionalKey(Schema.NullOr(TrimmedString)),
});
export type DaBrowserConfigPatch = typeof DaBrowserConfigPatch.Type;

export const DaBrowserRepoStatus = Schema.Struct({
  installed: Schema.Boolean,
  path: Schema.String,
  customPath: Schema.Boolean,
  version: Schema.optionalKey(Schema.String),
  commit: Schema.optionalKey(Schema.String),
  skillsAvailable: Schema.Array(Schema.String),
});
export type DaBrowserRepoStatus = typeof DaBrowserRepoStatus.Type;

export const DaBrowserAgentBrowserStatus = Schema.Struct({
  installed: Schema.Boolean,
  path: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  compatible: Schema.Boolean,
  requiredVersion: Schema.String,
});
export type DaBrowserAgentBrowserStatus = typeof DaBrowserAgentBrowserStatus.Type;

export const DaBrowserCdpStatus = Schema.Struct({
  port: DaBrowserPort,
  listening: Schema.Boolean,
  browser: Schema.optionalKey(Schema.String),
  pageTargets: Schema.Int,
  relaunchCommand: Schema.String,
});
export type DaBrowserCdpStatus = typeof DaBrowserCdpStatus.Type;

export const DaBrowserNativeProviderKind = Schema.Literals(["claudeAgent", "pi"]);
export type DaBrowserNativeProviderKind = typeof DaBrowserNativeProviderKind.Type;

export const DaBrowserNativeProviderStatus = Schema.Struct({
  provider: DaBrowserNativeProviderKind,
  detected: Schema.Boolean,
  detail: Schema.optionalKey(Schema.String),
});
export type DaBrowserNativeProviderStatus = typeof DaBrowserNativeProviderStatus.Type;

export const DaBrowserSkillSyncStatus = Schema.Struct({
  name: Schema.String,
  synced: Schema.Boolean,
});
export type DaBrowserSkillSyncStatus = typeof DaBrowserSkillSyncStatus.Type;

export const DaBrowserActiveSession = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.optionalKey(Schema.String),
  sessionName: Schema.String,
  engine: DaBrowserEngine,
  port: DaBrowserPort,
  connected: Schema.Boolean,
  currentUrl: Schema.optionalKey(Schema.String),
  targetId: Schema.optionalKey(Schema.String),
  tabGoneLastUrl: Schema.optionalKey(Schema.String),
  recording: Schema.Boolean,
  tracing: Schema.Boolean,
  har: Schema.Boolean,
  lastAction: Schema.optionalKey(Schema.String),
  lastError: Schema.optionalKey(Schema.String),
  lastVerifiedAt: Schema.optionalKey(Schema.Number),
});
export type DaBrowserActiveSession = typeof DaBrowserActiveSession.Type;

export const DaBrowserStatus = Schema.Struct({
  config: DaBrowserConfig,
  repo: DaBrowserRepoStatus,
  agentBrowser: DaBrowserAgentBrowserStatus,
  cdp: DaBrowserCdpStatus,
  nativeProviders: Schema.Array(DaBrowserNativeProviderStatus),
  skillsSynced: Schema.Array(DaBrowserSkillSyncStatus),
  sessions: Schema.Array(DaBrowserActiveSession),
  busy: Schema.optionalKey(Schema.Literals(["installing-repo", "installing-agent-browser"])),
});
export type DaBrowserStatus = typeof DaBrowserStatus.Type;

export const DaBrowserCleanupInput = Schema.Struct({
  /** Omit to stop captures and disconnect every tracked thread session. */
  threadId: Schema.optionalKey(ThreadId),
});
export type DaBrowserCleanupInput = typeof DaBrowserCleanupInput.Type;

export const DaBrowserSyncSkillsResult = Schema.Struct({
  synced: Schema.Array(Schema.String),
});
export type DaBrowserSyncSkillsResult = typeof DaBrowserSyncSkillsResult.Type;

export const DaBrowserOperation = Schema.Literals([
  "status",
  "update-config",
  "install-repo",
  "install-agent-browser",
  "sync-skills",
  "cleanup",
  "mcp-request",
]);
export type DaBrowserOperation = typeof DaBrowserOperation.Type;

export const DaBrowserErrorReason = Schema.Literals([
  "not-installed",
  "busy",
  "command-failed",
  "invalid-config",
  "failed",
]);
export type DaBrowserErrorReason = typeof DaBrowserErrorReason.Type;

export class DaBrowserError extends Schema.TaggedError<DaBrowserError>()("DaBrowserError", {
  operation: DaBrowserOperation,
  reason: DaBrowserErrorReason,
  /** Bounded command and tail output when an install/update command fails. */
  command: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "not-installed":
        return "da browser is not installed on this environment yet.";
      case "busy":
        return "Another da browser install or update is already running.";
      case "invalid-config":
        return "The da browser configuration is invalid.";
      case "command-failed":
        return this.command
          ? `da browser command failed: ${this.command}`
          : `da browser ${this.operation} failed.`;
      default:
        return `da browser ${this.operation} failed.`;
    }
  }
}
