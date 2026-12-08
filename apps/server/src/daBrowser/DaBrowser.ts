/**
 * First-class da-browser service for Clankmate: manages the Jeecabs/da-browser checkout,
 * probes agent-browser and CDP health, syncs bundled skills into ~/.agents/skills, tracks
 * per-thread pinned Controlled Tabs, and hosts per-thread stdio workers behind `/mcp/da-browser`.
 */
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import {
  DA_BROWSER_CLAUDE_PLUGIN_ID,
  DA_BROWSER_HTTP_PATH,
  DA_BROWSER_MCP_SERVER_NAME,
  DA_BROWSER_REPO_SSH_URL,
  DA_BROWSER_REPO_URL,
  DEFAULT_DA_BROWSER_CONFIG,
  DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION,
  DaBrowserConfig,
  DaBrowserError,
  type DaBrowserActiveSession,
  type DaBrowserAgentBrowserStatus,
  type DaBrowserCdpStatus,
  type DaBrowserCleanupInput,
  type DaBrowserConfigPatch,
  type DaBrowserNativeProviderStatus,
  type DaBrowserRepoStatus,
  type DaBrowserSkillSyncStatus,
  type DaBrowserStatus,
  type DaBrowserSyncSkillsResult,
  type ProviderDriverKind,
  type ResolvedMcpServer,
  ThreadId,
} from "@t3tools/contracts";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandResolutionCache, resolveCommandPath } from "@t3tools/shared/shell";

import * as ServerConfig from "../config.ts";
import * as McpStdioSession from "../integrations/McpStdioSession.ts";
import { isPlaceholderThreadTitle } from "../orchestration-v2/placeholderThreadTitle.ts";
import * as ProcessRunner from "../processRunner.ts";
import { CLANKMATE_CONTROLLED_TAB_FAVICON_HREF } from "./clankmateFavicon.ts";
import {
  CLANKMATE_DA_BROWSER_HOST_FILENAME,
  CLANKMATE_DA_BROWSER_HOST_SOURCE,
  CLANKMATE_DA_BROWSER_STATE_NOTIFICATION,
} from "./hostScript.ts";

export interface DaBrowserSessionPolicyInput {
  readonly providerDriverKind?: ProviderDriverKind | undefined;
}

export interface DaBrowserSessionPolicy {
  /** True when the agent has da-browser and the user chose it over built-in preview. */
  readonly suppressPreview: boolean;
  /** True when the agent has da-browser, injected by Clankmate or from a native plugin. */
  readonly daBrowserInstructions: boolean;
  /** True when Clankmate should add its `/mcp/da-browser` server to this session. */
  readonly inject: boolean;
}

export const NO_DA_BROWSER_POLICY: DaBrowserSessionPolicy = {
  suppressPreview: false,
  daBrowserInstructions: false,
  inject: false,
};

/**
 * Adds Clankmate's da-browser server next to the user's servers, authenticated with the
 * session's own T3 credential. A server the user already named `da-browser` wins.
 */
export function withDaBrowserTools(
  tools: McpProviderSessionTools,
  policy: DaBrowserSessionPolicy,
  credential: {
    readonly providerSessionId: string;
    readonly endpoint: string;
    readonly authorizationHeader: string;
  },
): McpProviderSessionTools {
  if (
    !policy.inject ||
    tools.servers.some((server) => server.name === DA_BROWSER_MCP_SERVER_NAME)
  ) {
    return tools;
  }
  const server: ResolvedMcpServer = {
    name: DA_BROWSER_MCP_SERVER_NAME,
    transport: {
      type: "http",
      url: `${credential.endpoint.replace(/\/mcp\/?$/, "")}${DA_BROWSER_HTTP_PATH}`,
      headers: [{ name: "Authorization", value: credential.authorizationHeader, sensitive: true }],
    },
  };
  return {
    servers: [...tools.servers, server].toSorted((left, right) =>
      left.name.localeCompare(right.name),
    ),
    disabledSkills: tools.disabledSkills,
    // Never the bearer: the credential id is enough to restart a process holding an old one.
    fingerprint: JSON.stringify([
      tools.fingerprint,
      DA_BROWSER_HTTP_PATH,
      credential.providerSessionId,
    ]),
  };
}

export type DaBrowserMcpReply =
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } };

export interface DaBrowserMcpRequestInput {
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly method: string;
  readonly params?: unknown;
}

export class DaBrowser extends Context.Service<
  DaBrowser,
  {
    readonly status: Effect.Effect<DaBrowserStatus, DaBrowserError>;
    readonly changes: Stream.Stream<DaBrowserStatus>;
    /** True while configured mode allows `/mcp/da-browser` (`"da-browser"` or `"both"`). */
    readonly isEnabled: Effect.Effect<boolean>;
    readonly updateConfig: (
      patch: DaBrowserConfigPatch,
    ) => Effect.Effect<DaBrowserStatus, DaBrowserError>;
    readonly installRepo: Effect.Effect<DaBrowserStatus, DaBrowserError>;
    readonly installAgentBrowser: Effect.Effect<DaBrowserStatus, DaBrowserError>;
    readonly syncSkills: Effect.Effect<DaBrowserSyncSkillsResult, DaBrowserError>;
    readonly cleanupSession: (
      input: DaBrowserCleanupInput,
    ) => Effect.Effect<DaBrowserStatus, DaBrowserError>;
    readonly sessionPolicy: (
      input: DaBrowserSessionPolicyInput,
    ) => Effect.Effect<DaBrowserSessionPolicy>;
    /** Forwards one JSON-RPC request to the thread's da-browser worker, starting it if needed. */
    readonly handleMcpRequest: (
      input: DaBrowserMcpRequestInput,
    ) => Effect.Effect<DaBrowserMcpReply, DaBrowserError>;
  }
>()("t3/daBrowser/DaBrowser") {}

const CDP_PROBE_TIMEOUT = Duration.millis(1_500);
const CLI_PROBE_TIMEOUT = Duration.seconds(5);
const INSTALL_TIMEOUT = Duration.minutes(5);
const TOOL_CALL_TIMEOUT = Duration.minutes(5);
const CONTROL_CALL_TIMEOUT = Duration.seconds(15);
const OUTPUT_TAIL_CHARS = 2_000;
/** Worker processes kept at once; the least recently used thread's worker stops first. */
const MAX_WORKERS = 8;

const decodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(DaBrowserConfig));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const parseJsonRecord = (text: string) => asRecord(Option.getOrUndefined(decodeJson(text)));
const encodeConfig = Schema.encodeSync(Schema.fromJsonString(DaBrowserConfig));

interface ActiveWorker {
  readonly cwd: string;
  readonly repoDir: string;
  readonly configFingerprint: string;
  readonly session: McpStdioSession.McpStdioSession;
  readonly scope: Scope.Closeable;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clipTail(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length <= OUTPUT_TAIL_CHARS ? trimmed : trimmed.slice(-OUTPUT_TAIL_CHARS);
}

function parseSemver(raw: string): readonly [number, number, number] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isSemverAtLeast(installed: string | undefined, required: string): boolean {
  if (!installed) return false;
  const current = parseSemver(installed);
  const minimum = parseSemver(required);
  if (!current || !minimum) return false;
  for (let index = 0; index < 3; index++) {
    if (current[index]! > minimum[index]!) return true;
    if (current[index]! < minimum[index]!) return false;
  }
  return true;
}

export function extractRequiredAgentBrowserVersion(source: string): string {
  const match = /MIN_AGENT_BROWSER_VERSION\s*=\s*["']([^"']+)["']/.exec(source);
  return match?.[1]?.trim() || DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION;
}

function cdpRelaunchCommand(platform: NodeJS.Platform, port: number): string {
  if (platform === "darwin") {
    return `open -na "Dia" --args --remote-debugging-port=${port}`;
  }
  if (platform === "win32") {
    return `chrome.exe --remote-debugging-port=${port}`;
  }
  return `chromium --remote-debugging-port=${port}`;
}

/** Claude Code loads the native plugin only when it is installed and enabled in settings. */
function detectClaudeNativePlugin(
  installedPluginsJson: string | undefined,
  settingsJson: string | undefined,
): { readonly detected: boolean; readonly detail?: string } {
  const installed = parseJsonRecord(installedPluginsJson ?? "");
  const entries = asRecord(installed?.plugins)?.[DA_BROWSER_CLAUDE_PLUGIN_ID];
  if (!Array.isArray(entries) || entries.length === 0) return { detected: false };
  const enabledPlugins = asRecord(parseJsonRecord(settingsJson ?? "")?.enabledPlugins);
  if (enabledPlugins?.[DA_BROWSER_CLAUDE_PLUGIN_ID] !== true) {
    return { detected: false, detail: "Installed but not enabled" };
  }
  const version = asRecord(entries[0])?.version;
  return { detected: true, detail: typeof version === "string" ? `v${version} plugin` : "Plugin" };
}

/** Pi loads packages listed in `packages`, as a bare source string or `{ source }`. */
function detectPiNativePackage(settingsJson: string | undefined): boolean {
  const packages = parseJsonRecord(settingsJson ?? "")?.packages;
  if (!Array.isArray(packages)) return false;
  return packages.some((entry) => {
    const source = typeof entry === "string" ? entry : asRecord(entry)?.source;
    return typeof source === "string" && /(^|[/:])da-browser(\.git)?\/?$/.test(source.trim());
  });
}

function safeThreadStateFilename(threadId: string): string {
  const safe = threadId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  return `${safe || "thread"}.json`;
}

function expandHome(rawPath: string, home: string, path: Path.Path): string {
  if (rawPath === "~") return home;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path.join(home, rawPath.slice(2));
  }
  return rawPath;
}

function workerConfigFingerprint(config: DaBrowserConfig, repoDir: string): string {
  return JSON.stringify([repoDir, config.port, config.inputMode, config.controlBanner]);
}

function parsePersistedSession(
  raw: string,
): Omit<DaBrowserActiveSession, "threadTitle"> | undefined {
  const envelope = parseJsonRecord(raw);
  if (!envelope) return undefined;
  const threadId = typeof envelope.threadId === "string" ? envelope.threadId.trim() : "";
  const sessionName = typeof envelope.sessionName === "string" ? envelope.sessionName.trim() : "";
  const state = asRecord(envelope.state);
  if (!threadId || !sessionName || !state) return undefined;

  const connected = state.connected === true;
  const currentUrl = typeof state.currentUrl === "string" ? state.currentUrl : undefined;
  const targetId = typeof state.targetId === "string" ? state.targetId : undefined;
  const tabGoneLastUrl =
    typeof state.tabGoneLastUrl === "string" ? state.tabGoneLastUrl : undefined;
  const lastAction = typeof state.lastAction === "string" ? state.lastAction : undefined;
  const lastError = typeof state.lastError === "string" ? state.lastError : undefined;
  const lastVerifiedAt =
    typeof state.lastVerifiedAt === "number" && Number.isFinite(state.lastVerifiedAt)
      ? state.lastVerifiedAt
      : undefined;
  const recording = asRecord(state.recording) !== undefined;
  const tracing = asRecord(state.tracing) !== undefined;
  const har = asRecord(state.har) !== undefined;

  if (
    !connected &&
    !currentUrl &&
    !targetId &&
    !tabGoneLastUrl &&
    !lastAction &&
    !recording &&
    !tracing &&
    !har
  ) {
    return undefined;
  }

  const rawPort =
    typeof state.port === "number" ? Math.trunc(state.port) : DEFAULT_DA_BROWSER_CONFIG.port;
  const port = rawPort >= 1 && rawPort <= 65535 ? rawPort : DEFAULT_DA_BROWSER_CONFIG.port;
  const engine = state.engine === "obscura" ? ("obscura" as const) : ("chromium" as const);

  return {
    threadId: ThreadId.make(threadId),
    sessionName,
    engine,
    port,
    connected,
    ...(currentUrl ? { currentUrl } : {}),
    ...(targetId ? { targetId } : {}),
    ...(tabGoneLastUrl ? { tabGoneLastUrl } : {}),
    recording,
    tracing,
    har,
    ...(lastAction ? { lastAction } : {}),
    ...(lastError ? { lastError } : {}),
    ...(lastVerifiedAt !== undefined ? { lastVerifiedAt } : {}),
  };
}

const make = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const executablePath = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const serviceScope = yield* Effect.scope;

  const dataDir = path.join(serverConfig.baseDir, "da-browser");
  const configFile = path.join(dataDir, "config.json");
  const managedRepoDir = path.join(dataDir, "repo");
  const runtimeDir = path.join(serverConfig.stateDir, "da-browser");
  const sessionsDir = path.join(runtimeDir, "sessions");
  const hostScriptPath = path.join(runtimeDir, CLANKMATE_DA_BROWSER_HOST_FILENAME);
  const skillsTargetRoot = path.join(home, ".agents", "skills");
  // Installs run unattended: a credential or host-key prompt fails instead of waiting.
  const gitEnvironment = { ...environment, GIT_TERMINAL_PROMPT: "0" };

  const installLock = yield* Semaphore.make(1);
  const workerLock = yield* Semaphore.make(1);
  const busyRef = yield* Ref.make<DaBrowserStatus["busy"]>(undefined);
  const workersRef = yield* Ref.make(new Map<ThreadId, ActiveWorker>());

  // Shared helpers run inside named operation spans.
  const readText = Effect.fnUntraced(function* (file: string) {
    return yield* fs.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
      Effect.orElseSucceed(() => Option.none<string>()),
    );
  });

  const writeAtomic = Effect.fnUntraced(function* (file: string, content: string) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    yield* fs.writeFileString(temp, content);
    yield* fs.rename(temp, file);
  });

  const readConfig = Effect.fn("DaBrowser.readConfig")(function* () {
    const raw = yield* readText(configFile);
    if (Option.isNone(raw)) return DEFAULT_DA_BROWSER_CONFIG;
    return Option.getOrElse(decodeConfig(raw.value), () => DEFAULT_DA_BROWSER_CONFIG);
  });

  const resolveRepoDir = (
    config: DaBrowserConfig,
  ): { readonly dir: string; readonly customPath: boolean } => {
    const custom = config.repoPath?.trim();
    if (custom && custom.length > 0) {
      return { dir: expandHome(custom, home, path), customPath: true };
    }
    return { dir: managedRepoDir, customPath: false };
  };

  const probeRepo = Effect.fn("DaBrowser.probeRepo")(function* (config: DaBrowserConfig) {
    const { dir, customPath } = resolveRepoDir(config);
    const toolsFile = path.join(dir, "src", "browser-tools.ts");
    const installed = yield* fs.exists(toolsFile).pipe(Effect.orElseSucceed(() => false));
    if (!installed) {
      return {
        status: {
          installed: false,
          path: dir,
          customPath,
          skillsAvailable: [],
        } satisfies DaBrowserRepoStatus,
        requiredAgentBrowserVersion: DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION,
      };
    }

    const packageText = yield* readText(path.join(dir, "package.json"));
    const pkg = Option.isSome(packageText) ? parseJsonRecord(packageText.value) : undefined;
    const version =
      typeof pkg?.version === "string" && pkg.version.trim() ? pkg.version.trim() : undefined;

    const versionSource = yield* readText(path.join(dir, "src", "agent-browser-version.ts"));
    const requiredAgentBrowserVersion = Option.isSome(versionSource)
      ? extractRequiredAgentBrowserVersion(versionSource.value)
      : DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION;

    const commit = yield* runner
      .run({
        command: "git",
        args: ["-C", dir, "rev-parse", "--short", "HEAD"],
        timeout: CLI_PROBE_TIMEOUT,
        env: environment,
      })
      .pipe(
        Effect.map((result) =>
          result.code === 0 && result.stdout.trim().length > 0 ? result.stdout.trim() : undefined,
        ),
        Effect.orElseSucceed(() => undefined),
      );

    const skillsDir = path.join(dir, "skills");
    const skillEntries = yield* fs
      .readDirectory(skillsDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    const skillsAvailable: Array<string> = [];
    for (const entry of skillEntries.toSorted()) {
      const hasSkillFile = yield* fs
        .exists(path.join(skillsDir, entry, "SKILL.md"))
        .pipe(Effect.orElseSucceed(() => false));
      if (hasSkillFile) skillsAvailable.push(entry);
    }

    return {
      status: {
        installed: true,
        path: dir,
        customPath,
        ...(version ? { version } : {}),
        ...(commit ? { commit } : {}),
        skillsAvailable,
      } satisfies DaBrowserRepoStatus,
      requiredAgentBrowserVersion,
    };
  });

  const probeAgentBrowser = Effect.fn("DaBrowser.probeAgentBrowser")(function* (
    requiredVersion: string,
  ): Effect.fn.Return<DaBrowserAgentBrowserStatus> {
    const resolved = yield* resolveCommandPath("agent-browser", { env: environment }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(CommandResolutionCache, new Map()),
      Effect.orElseSucceed(() => null),
    );
    if (!resolved) {
      return {
        installed: false,
        compatible: false,
        requiredVersion,
      };
    }

    const version = yield* runner
      .run({
        command: resolved,
        args: ["--version"],
        timeout: CLI_PROBE_TIMEOUT,
        env: environment,
      })
      .pipe(
        Effect.map((result) => {
          const combined = `${result.stdout}\n${result.stderr}`;
          const parsed = parseSemver(combined);
          return parsed ? parsed.join(".") : undefined;
        }),
        Effect.orElseSucceed(() => undefined),
      );

    return {
      installed: true,
      path: resolved,
      ...(version ? { version } : {}),
      compatible: isSemverAtLeast(version, requiredVersion),
      requiredVersion,
    };
  });

  // Runs inside probeCdp's span; an unreachable or slow CDP port is plain "not listening".
  const fetchCdpJson = (url: string) =>
    httpClient.get(url).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.timeoutOption(CDP_PROBE_TIMEOUT),
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );

  const probeCdp = Effect.fn("DaBrowser.probeCdp")(function* (
    port: number,
  ): Effect.fn.Return<DaBrowserCdpStatus> {
    const relaunchCommand = cdpRelaunchCommand(platform, port);
    const versionJson = asRecord(yield* fetchCdpJson(`http://127.0.0.1:${port}/json/version`));
    if (!versionJson) {
      return {
        port,
        listening: false,
        pageTargets: 0,
        relaunchCommand,
      };
    }

    const listed = yield* fetchCdpJson(`http://127.0.0.1:${port}/json/list`);
    const targets = Array.isArray(listed) ? listed : [];
    const pageTargets = targets.filter((entry) => {
      const target = asRecord(entry);
      return (
        target?.type === "page" &&
        typeof target.url === "string" &&
        !target.url.startsWith("devtools://")
      );
    }).length;

    const browser = typeof versionJson.Browser === "string" ? versionJson.Browser : undefined;
    return {
      port,
      listening: true,
      ...(browser ? { browser } : {}),
      pageTargets,
      relaunchCommand,
    };
  });

  const probeNativeProviders = Effect.fn("DaBrowser.probeNativeProviders")(
    function* (): Effect.fn.Return<ReadonlyArray<DaBrowserNativeProviderStatus>> {
      const claudeDir = environment.CLAUDE_CONFIG_DIR?.trim() || path.join(home, ".claude");
      const installedPluginsRaw = yield* readText(
        path.join(claudeDir, "plugins", "installed_plugins.json"),
      );
      const claudeSettingsRaw = yield* readText(path.join(claudeDir, "settings.json"));
      const claude = detectClaudeNativePlugin(
        Option.getOrUndefined(installedPluginsRaw),
        Option.getOrUndefined(claudeSettingsRaw),
      );
      const claudeDetected = claude.detected;
      const claudeDetail = claude.detail;

      const piDir = environment.PI_CODING_AGENT_DIR?.trim() || path.join(home, ".pi", "agent");
      const piSettingsRaw = yield* readText(path.join(piDir, "settings.json"));
      const piDetected = detectPiNativePackage(Option.getOrUndefined(piSettingsRaw));
      const piDetail = piDetected ? "Native Pi package" : undefined;

      return [
        {
          provider: "claudeAgent" as const,
          detected: claudeDetected,
          ...(claudeDetail ? { detail: claudeDetail } : {}),
        },
        {
          provider: "pi" as const,
          detected: piDetected,
          ...(piDetail ? { detail: piDetail } : {}),
        },
      ];
    },
  );

  const probeSkillsSynced = Effect.fn("DaBrowser.probeSkillsSynced")(function* (
    skillsAvailable: ReadonlyArray<string>,
  ): Effect.fn.Return<ReadonlyArray<DaBrowserSkillSyncStatus>> {
    const results: Array<DaBrowserSkillSyncStatus> = [];
    for (const name of skillsAvailable) {
      const exists = yield* fs
        .exists(path.join(skillsTargetRoot, name, "SKILL.md"))
        .pipe(Effect.orElseSucceed(() => false));
      results.push({ name, synced: exists });
    }
    return results;
  });

  const lookupThreadTitles = Effect.fnUntraced(function* (threadIds: ReadonlyArray<ThreadId>) {
    const titles = new Map<ThreadId, string>();
    if (Option.isNone(sql) || threadIds.length === 0) return titles;
    const client = sql.value;
    yield* Effect.forEach(
      threadIds,
      (threadId) =>
        client<{ readonly title: string }>`
          SELECT title
          FROM orchestration_v2_projection_threads
          WHERE thread_id = ${threadId}
            AND deleted_at IS NULL
          LIMIT 1
        `.pipe(
          Effect.map((rows) => {
            const title = rows[0]?.title.trim() ?? "";
            if (title.length > 0 && title !== "New thread" && !isPlaceholderThreadTitle(title)) {
              titles.set(threadId, title);
            }
          }),
          Effect.orElseSucceed(() => undefined),
        ),
      { concurrency: 8 },
    );
    return titles;
  });

  const readActiveSessions = Effect.fn("DaBrowser.readActiveSessions")(
    function* (): Effect.fn.Return<ReadonlyArray<DaBrowserActiveSession>> {
      const files = yield* fs
        .readDirectory(sessionsDir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      const parsed: Array<Omit<DaBrowserActiveSession, "threadTitle">> = [];
      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        const content = yield* readText(path.join(sessionsDir, file));
        if (Option.isNone(content)) continue;
        const session = parsePersistedSession(content.value);
        if (session) parsed.push(session);
      }
      const titles = yield* lookupThreadTitles(parsed.map((item) => item.threadId));
      return parsed
        .map((item) => {
          const threadTitle = titles.get(item.threadId);
          return threadTitle ? { ...item, threadTitle } : item;
        })
        .toSorted((left, right) => (right.lastVerifiedAt ?? 0) - (left.lastVerifiedAt ?? 0));
    },
  );

  const buildStatus = Effect.fn("DaBrowser.buildStatus")(
    function* (): Effect.fn.Return<DaBrowserStatus> {
      const config = yield* readConfig();
      const { status: repo, requiredAgentBrowserVersion } = yield* probeRepo(config);
      const [agentBrowser, cdp, nativeProviders, skillsSynced, sessions, busy] = yield* Effect.all(
        [
          probeAgentBrowser(requiredAgentBrowserVersion),
          probeCdp(config.port),
          probeNativeProviders(),
          probeSkillsSynced(repo.skillsAvailable),
          readActiveSessions(),
          Ref.get(busyRef),
        ],
        { concurrency: "unbounded" },
      );
      return {
        config,
        repo,
        agentBrowser,
        cdp,
        nativeProviders,
        skillsSynced,
        sessions,
        ...(busy ? { busy } : {}),
      };
    },
  );

  const initialStatus: DaBrowserStatus = {
    config: DEFAULT_DA_BROWSER_CONFIG,
    repo: {
      installed: false,
      path: managedRepoDir,
      customPath: false,
      skillsAvailable: [],
    },
    agentBrowser: {
      installed: false,
      compatible: false,
      requiredVersion: DEFAULT_DA_BROWSER_REQUIRED_AGENT_BROWSER_VERSION,
    },
    cdp: {
      port: DEFAULT_DA_BROWSER_CONFIG.port,
      listening: false,
      pageTargets: 0,
      relaunchCommand: cdpRelaunchCommand(platform, DEFAULT_DA_BROWSER_CONFIG.port),
    },
    nativeProviders: [],
    skillsSynced: [],
    sessions: [],
  };

  const statusRef = yield* SubscriptionRef.make<DaBrowserStatus>(initialStatus);

  const publishStatus = Effect.fn("DaBrowser.publishStatus")(function* () {
    const next = yield* buildStatus();
    yield* SubscriptionRef.set(statusRef, next);
    return next;
  });

  // A tool call changes only its tab, so it re-reads the session files, not the whole machine.
  const publishSessions = Effect.fn("DaBrowser.publishSessions")(function* () {
    const sessions = yield* readActiveSessions();
    yield* SubscriptionRef.update(statusRef, (current) => ({ ...current, sessions }));
  });

  const closeWorker = Effect.fnUntraced(function* (threadId: ThreadId, worker: ActiveWorker) {
    yield* Ref.update(workersRef, (map) => {
      if (map.get(threadId) !== worker) return map;
      const next = new Map(map);
      next.delete(threadId);
      return next;
    });
    yield* Scope.close(worker.scope, Exit.void).pipe(Effect.ignore);
  });

  const closeAllWorkers = Effect.fn("DaBrowser.closeAllWorkers")(function* () {
    const snapshot = yield* Ref.getAndSet(workersRef, new Map<ThreadId, ActiveWorker>());
    yield* Effect.forEach(
      [...snapshot.values()],
      (worker) => Scope.close(worker.scope, Exit.void).pipe(Effect.ignore),
      { concurrency: 4 },
    );
  });

  yield* Scope.addFinalizer(serviceScope, closeAllWorkers());

  const ensureHostScript = Effect.fnUntraced(function* () {
    const existing = yield* readText(hostScriptPath);
    if (Option.isSome(existing) && existing.value === CLANKMATE_DA_BROWSER_HOST_SOURCE) {
      return hostScriptPath;
    }
    yield* writeAtomic(hostScriptPath, CLANKMATE_DA_BROWSER_HOST_SOURCE);
    return hostScriptPath;
  });

  const getOrStartWorker = Effect.fn("DaBrowser.getOrStartWorker")(function* (
    threadId: ThreadId,
    cwd: string,
  ) {
    return yield* workerLock.withPermits(1)(
      Effect.gen(function* () {
        const config = yield* readConfig();
        const { dir: repoDir } = resolveRepoDir(config);
        const toolsExist = yield* fs
          .exists(path.join(repoDir, "src", "browser-tools.ts"))
          .pipe(Effect.orElseSucceed(() => false));
        if (!toolsExist) {
          return yield* new DaBrowserError({
            operation: "mcp-request",
            reason: "not-installed",
          });
        }
        const fingerprint = workerConfigFingerprint(config, repoDir);
        const existing = (yield* Ref.get(workersRef)).get(threadId);
        if (
          existing !== undefined &&
          existing.cwd === cwd &&
          existing.configFingerprint === fingerprint
        ) {
          // Re-inserting keeps the map in least-recently-used order.
          yield* Ref.update(workersRef, (map) => {
            const next = new Map(map);
            next.delete(threadId);
            return next.set(threadId, existing);
          });
          return existing;
        }
        if (existing !== undefined) {
          yield* closeWorker(threadId, existing);
        }

        const script = yield* ensureHostScript().pipe(
          Effect.mapError(
            (cause) => new DaBrowserError({ operation: "mcp-request", reason: "failed", cause }),
          ),
        );
        yield* fs
          .makeDirectory(sessionsDir, { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) => new DaBrowserError({ operation: "mcp-request", reason: "failed", cause }),
            ),
          );
        const stateFile = path.join(sessionsDir, safeThreadStateFilename(threadId));
        const workerScope = yield* Scope.make();
        const workerEnv: NodeJS.ProcessEnv = {
          ...environment,
          ELECTRON_RUN_AS_NODE: "1",
          CLANKMATE_DA_BROWSER_REPO: repoDir,
          CLANKMATE_THREAD_ID: threadId,
          CLANKMATE_CWD: cwd,
          CLANKMATE_STATE_FILE: stateFile,
          CLANKMATE_FAVICON_HREF: CLANKMATE_CONTROLLED_TAB_FAVICON_HREF,
          PI_BROWSER_PORT: String(config.port),
          DA_BROWSER_INPUT_MODE: config.inputMode,
          PI_BROWSER_CONTROL_BANNER: config.controlBanner ? "1" : "0",
        };
        const session = yield* McpStdioSession.open({
          // A single executable cannot run a script, so it uses the machine's Node.
          command: isExecutable ? "node" : executablePath,
          args: ["--experimental-strip-types", "--no-warnings", script],
          env: workerEnv,
          cwd,
          handleRequest: () => Effect.undefined,
        }).pipe(
          Effect.provideService(Scope.Scope, workerScope),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(HostProcess.Platform, platform),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.tapError(() => Scope.close(workerScope, Exit.void).pipe(Effect.ignore)),
          Effect.mapError(
            (cause) => new DaBrowserError({ operation: "mcp-request", reason: "failed", cause }),
          ),
        );

        const worker: ActiveWorker = {
          cwd,
          repoDir,
          configFingerprint: fingerprint,
          session,
          scope: workerScope,
        };
        const workers = yield* Ref.modify(workersRef, (map) => {
          const next = new Map(map).set(threadId, worker);
          const evicted = [...next.entries()].slice(0, Math.max(0, next.size - MAX_WORKERS));
          for (const [id] of evicted) next.delete(id);
          return [evicted, next] as const;
        });
        // An evicted thread's state stays on disk; its next call starts a worker again.
        yield* Effect.forEach(workers, ([, evicted]) =>
          Scope.close(evicted.scope, Exit.void).pipe(Effect.ignore),
        );

        yield* session.notifications.pipe(
          Stream.filter((method) => method === CLANKMATE_DA_BROWSER_STATE_NOTIFICATION),
          Stream.runForEach(() => publishSessions().pipe(Effect.ignore)),
          Effect.forkIn(workerScope),
        );
        // Outside the worker's scope, which this closes when the process exits on its own.
        yield* session.closed.pipe(
          Effect.andThen(closeWorker(threadId, worker)),
          Effect.forkIn(serviceScope),
        );

        return worker;
      }),
    );
  });

  const status = Effect.fn("DaBrowser.status")(function* () {
    return yield* publishStatus();
  });

  const changes = Stream.unwrap(
    Effect.gen(function* () {
      yield* publishStatus().pipe(Effect.ignore);
      return SubscriptionRef.changes(statusRef);
    }),
  );

  const updateConfig = Effect.fn("DaBrowser.updateConfig")(function* (patch: DaBrowserConfigPatch) {
    const current = yield* readConfig();
    const nextRepoPath =
      patch.repoPath === undefined
        ? current.repoPath
        : patch.repoPath === null || patch.repoPath.trim().length === 0
          ? undefined
          : patch.repoPath.trim();
    const next: DaBrowserConfig = {
      mode: patch.mode ?? current.mode,
      port: patch.port ?? current.port,
      inputMode: patch.inputMode ?? current.inputMode,
      controlBanner: patch.controlBanner ?? current.controlBanner,
      ...(nextRepoPath !== undefined ? { repoPath: nextRepoPath } : {}),
    };
    yield* writeAtomic(configFile, `${encodeConfig(next)}\n`).pipe(
      Effect.mapError(
        (cause) => new DaBrowserError({ operation: "update-config", reason: "failed", cause }),
      ),
    );
    const runtimeChanged =
      (next.mode === "preview" && current.mode !== "preview") ||
      next.port !== current.port ||
      next.inputMode !== current.inputMode ||
      next.controlBanner !== current.controlBanner ||
      next.repoPath !== current.repoPath;
    if (runtimeChanged) {
      yield* closeAllWorkers();
    }
    return yield* publishStatus();
  });

  // One install at a time across every client; a second request fails fast as busy.
  const runExclusiveInstall = Effect.fn("DaBrowser.runExclusiveInstall")(function* (
    kind: NonNullable<DaBrowserStatus["busy"]>,
    operation: "install-repo" | "install-agent-browser",
    effect: Effect.Effect<DaBrowserStatus, DaBrowserError>,
  ) {
    const markBusy = (busy: DaBrowserStatus["busy"]) =>
      Ref.set(busyRef, busy).pipe(Effect.andThen(publishStatus()), Effect.ignore);
    const result = yield* installLock.withPermitsIfAvailable(1)(
      Effect.acquireUseRelease(
        markBusy(kind),
        () => effect,
        () => markBusy(undefined),
      ),
    );
    if (Option.isNone(result)) {
      return yield* new DaBrowserError({ operation, reason: "busy" });
    }
    return result.value;
  });

  const installRepo = Effect.fn("DaBrowser.installRepo")(function* () {
    return yield* runExclusiveInstall(
      "installing-repo",
      "install-repo",
      Effect.gen(function* () {
        const config = yield* readConfig();
        const { dir, customPath } = resolveRepoDir(config);
        const hasGit = yield* fs
          .exists(path.join(dir, ".git"))
          .pipe(Effect.orElseSucceed(() => false));

        if (hasGit) {
          const pullCmd = `git -C ${dir} pull --ff-only`;
          const pullResult = yield* runner
            .run({
              command: "git",
              args: ["-C", dir, "pull", "--ff-only"],
              timeout: INSTALL_TIMEOUT,
              env: gitEnvironment,
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new DaBrowserError({
                    operation: "install-repo",
                    reason: "command-failed",
                    command: pullCmd,
                    cause,
                  }),
              ),
            );
          if (pullResult.code !== 0) {
            const output = clipTail(`${pullResult.stdout}\n${pullResult.stderr}`);
            return yield* new DaBrowserError({
              operation: "install-repo",
              reason: "command-failed",
              command: pullCmd,
              ...(output ? { output } : {}),
            });
          }
        } else {
          if (customPath) {
            return yield* new DaBrowserError({
              operation: "install-repo",
              reason: "invalid-config",
              output: `Custom checkout path has no .git repository: ${dir}`,
            });
          }
          yield* fs
            .makeDirectory(path.dirname(dir), { recursive: true })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new DaBrowserError({ operation: "install-repo", reason: "failed", cause }),
              ),
            );
          // Remove a half-created non-git folder before cloning fresh.
          const dirExists = yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false));
          if (dirExists) {
            yield* fs.remove(dir, { recursive: true }).pipe(Effect.ignore);
          }

          const cloneCandidates = [DA_BROWSER_REPO_URL, DA_BROWSER_REPO_SSH_URL];
          let lastError: DaBrowserError | undefined;
          let cloned = false;
          for (const repoUrl of cloneCandidates) {
            const cmdText = `git clone --depth 1 ${repoUrl} ${dir}`;
            const result = yield* runner
              .run({
                command: "git",
                args: ["clone", "--depth", "1", repoUrl, dir],
                timeout: INSTALL_TIMEOUT,
                env: gitEnvironment,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new DaBrowserError({
                      operation: "install-repo",
                      reason: "command-failed",
                      command: cmdText,
                      cause,
                    }),
                ),
                Effect.result,
              );
            if (result._tag === "Success" && result.success.code === 0) {
              cloned = true;
              break;
            }
            yield* fs.remove(dir, { recursive: true }).pipe(Effect.ignore);
            if (result._tag === "Failure") {
              lastError = result.failure;
            } else {
              const output = clipTail(`${result.success.stdout}\n${result.success.stderr}`);
              lastError = new DaBrowserError({
                operation: "install-repo",
                reason: "command-failed",
                command: cmdText,
                ...(output ? { output } : {}),
              });
            }
          }
          if (!cloned) {
            return yield* (
              lastError ?? new DaBrowserError({ operation: "install-repo", reason: "failed" })
            );
          }
        }

        yield* closeAllWorkers();
        return yield* publishStatus();
      }),
    );
  });

  const installAgentBrowser = Effect.fn("DaBrowser.installAgentBrowser")(function* () {
    return yield* runExclusiveInstall(
      "installing-agent-browser",
      "install-agent-browser",
      Effect.gen(function* () {
        const cmdText = "npm install -g agent-browser@latest";
        const result = yield* runner
          .run({
            command: "npm",
            args: ["install", "-g", "agent-browser@latest"],
            timeout: INSTALL_TIMEOUT,
            env: environment,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new DaBrowserError({
                  operation: "install-agent-browser",
                  reason: "command-failed",
                  command: cmdText,
                  cause,
                }),
            ),
          );
        if (result.code !== 0) {
          const output = clipTail(`${result.stdout}\n${result.stderr}`);
          return yield* new DaBrowserError({
            operation: "install-agent-browser",
            reason: "command-failed",
            command: cmdText,
            ...(output ? { output } : {}),
          });
        }
        return yield* publishStatus();
      }),
    );
  });

  const syncSkills = Effect.fn("DaBrowser.syncSkills")(function* (): Effect.fn.Return<
    DaBrowserSyncSkillsResult,
    DaBrowserError
  > {
    const config = yield* readConfig();
    const { status: repo } = yield* probeRepo(config);
    if (!repo.installed) {
      return yield* new DaBrowserError({ operation: "sync-skills", reason: "not-installed" });
    }
    yield* fs
      .makeDirectory(skillsTargetRoot, { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) => new DaBrowserError({ operation: "sync-skills", reason: "failed", cause }),
        ),
      );
    const synced: Array<string> = [];
    for (const name of repo.skillsAvailable) {
      const source = path.join(repo.path, "skills", name);
      const target = path.join(skillsTargetRoot, name);
      const existingStat = yield* fs.lstat(target).pipe(
        Effect.asSome,
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
        Effect.mapError(
          (cause) => new DaBrowserError({ operation: "sync-skills", reason: "failed", cause }),
        ),
      );
      if (Option.isSome(existingStat)) {
        if (existingStat.value.type === "SymbolicLink") {
          const currentLink = yield* fs.readLink(target).pipe(Effect.orElseSucceed(() => ""));
          if (currentLink !== source) {
            yield* fs
              .remove(target)
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new DaBrowserError({ operation: "sync-skills", reason: "failed", cause }),
                ),
              );
            yield* fs
              .symlink(source, target)
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new DaBrowserError({ operation: "sync-skills", reason: "failed", cause }),
                ),
              );
          }
        }
        // Leave user-authored real directories untouched; count them as present.
        synced.push(name);
      } else {
        yield* fs
          .symlink(source, target)
          .pipe(
            Effect.mapError(
              (cause) => new DaBrowserError({ operation: "sync-skills", reason: "failed", cause }),
            ),
          );
        synced.push(name);
      }
    }
    yield* publishStatus().pipe(Effect.ignore);
    return { synced };
  });

  const cleanupOne = Effect.fnUntraced(function* (threadId: ThreadId) {
    const worker = (yield* Ref.get(workersRef)).get(threadId);
    if (worker !== undefined) {
      yield* worker.session
        .request("clankmate/cleanup", {}, CONTROL_CALL_TIMEOUT)
        .pipe(Effect.ignore);
      yield* closeWorker(threadId, worker);
    }
    const stateFile = path.join(sessionsDir, safeThreadStateFilename(threadId));
    yield* fs.remove(stateFile, { force: true }).pipe(Effect.ignore);
  });

  const cleanupSession = Effect.fn("DaBrowser.cleanupSession")(function* (
    input: DaBrowserCleanupInput,
  ) {
    if (input.threadId !== undefined) {
      yield* cleanupOne(input.threadId);
    } else {
      const activeIds = new Set<ThreadId>((yield* Ref.get(workersRef)).keys());
      const persisted = yield* readActiveSessions();
      for (const session of persisted) activeIds.add(session.threadId);
      yield* Effect.forEach([...activeIds], cleanupOne, { concurrency: 4 });
    }
    return yield* publishStatus();
  });

  const sessionPolicy = Effect.fn("DaBrowser.sessionPolicy")(function* (
    input: DaBrowserSessionPolicyInput,
  ): Effect.fn.Return<DaBrowserSessionPolicy> {
    const config = yield* readConfig();
    if (config.mode === "preview") return NO_DA_BROWSER_POLICY;
    const { dir } = resolveRepoDir(config);
    const repoInstalled = yield* fs
      .exists(path.join(dir, "src", "browser-tools.ts"))
      .pipe(Effect.orElseSucceed(() => false));
    const nativeProviders = yield* probeNativeProviders();
    const native = nativeProviders.some(
      (entry) => entry.provider === input.providerDriverKind && entry.detected,
    );
    // Claude sessions switch the native plugin off when Clankmate serves them (ClaudeAdapterV2).
    // Pi takes no extra MCP servers, so only its own da-browser package can serve it.
    const inject = repoInstalled && input.providerDriverKind !== "pi";
    const available = native || inject;
    // Built-in preview stays the fallback until the agent actually has da-browser.
    return {
      suppressPreview: config.mode === "da-browser" && available,
      daBrowserInstructions: available,
      inject,
    };
  });

  const handleMcpRequest = Effect.fn("DaBrowser.handleMcpRequest")(function* (
    input: DaBrowserMcpRequestInput,
  ): Effect.fn.Return<DaBrowserMcpReply, DaBrowserError> {
    const worker = yield* getOrStartWorker(input.threadId, input.cwd);
    const timeout = input.method === "tools/call" ? TOOL_CALL_TIMEOUT : CONTROL_CALL_TIMEOUT;
    return yield* worker.session.request(input.method, input.params ?? {}, timeout).pipe(
      Effect.map((result): DaBrowserMcpReply => ({ result })),
      Effect.catchTags({
        McpStdioError: (cause) => {
          // The worker's own JSON-RPC errors (unknown method, bad params) go back to the agent.
          if (cause.reason === "rpc-error") {
            const rpcMessage = asRecord(cause.cause)?.message;
            return Effect.succeed<DaBrowserMcpReply>({
              error: {
                code: cause.code ?? -32603,
                message:
                  typeof rpcMessage === "string" ? rpcMessage.slice(0, 2_000) : cause.message,
              },
            });
          }
          return Effect.fail(
            new DaBrowserError({ operation: "mcp-request", reason: "failed", cause }),
          );
        },
      }),
    );
  });
  const isEnabled = Effect.fn("DaBrowser.isEnabled")(function* () {
    return (yield* readConfig()).mode !== "preview";
  });

  return DaBrowser.of({
    status: status(),
    changes,
    isEnabled: isEnabled(),
    updateConfig,
    installRepo: installRepo(),
    installAgentBrowser: installAgentBrowser(),
    syncSkills: syncSkills(),
    cleanupSession,
    sessionPolicy,
    handleMcpRequest,
  });
});

export const layer = Layer.effect(DaBrowser, make);
