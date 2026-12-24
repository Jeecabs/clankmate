/* oxlint-disable effecttsgo/node-builtin-import -- writes a stand-in da-browser checkout into a fake home. */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_DA_BROWSER_CONFIG } from "@t3tools/contracts/daBrowser";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { agentTools } from "../mcp/resolveAgentTools.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DaBrowser from "./DaBrowser.ts";
import * as DaBrowserHttp from "./DaBrowserHttp.ts";

/** The four modules the host script imports, cut down to one tool that records what it did. */
const FAKE_REPO: Record<string, string> = {
  "package.json": JSON.stringify({ name: "da-browser", version: "9.9.9" }),
  "src/agent-browser-version.ts": `export const MIN_AGENT_BROWSER_VERSION = "1.2.3";\n`,
  "src/agent-browser.ts": `
export async function stopCapturesNow() {}
export async function cleanupBrowserArtifacts(state) { state.connected = false; state.currentUrl = undefined; }
`,
  "src/agent-browser-args.ts": `export function agentBrowserSessionName(id, prefix) { return prefix + "-" + id; }\n`,
  "src/state.ts": `
export function resolveBrowserPort(port) { return port ?? Number(process.env.PI_BROWSER_PORT); }
export function createBrowserState(cwd, port) { return { port, connected: false }; }
export function mergeBrowserState(cwd, saved, port) { return { ...createBrowserState(cwd, port), ...saved }; }
export function serializeBrowserState(state) { return { ...state }; }
`,
  "src/browser-tools.ts": `
export const BROWSER_GUIDELINES = ["Snapshot before you click."];
export function prepareBrowserInput(spec, args) { return args; }
export const BROWSER_TOOLS = [{
  name: "browser_open",
  label: "Open",
  description: "Opens a page.",
  parameters: { type: "object", properties: { url: { type: "string" } } },
  run: async (host, state, input) => {
    state.connected = true;
    state.currentUrl = input.url;
    state.lastAction = "open";
    return { summary: "Opened " + input.url + " as " + host.sessionPrefix + " on port " + state.port };
  },
}];
`,
  "skills/slack/SKILL.md": "# Slack\n",
};

function writeTree(root: string, files: Record<string, string>): void {
  for (const [relative, content] of Object.entries(files)) {
    const file = NodePath.join(root, relative);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, content);
  }
}

const exited = (code: number): ProcessRunner.ProcessRunOutput => ({
  stdout: "",
  stderr: "",
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

/** The parts of the JSON-RPC replies the route test reads. */
interface RpcReply {
  readonly result: {
    readonly serverInfo: { readonly name: string };
    readonly instructions: string;
    readonly tools: ReadonlyArray<{ readonly name: string }>;
    readonly content: ReadonlyArray<{ readonly text: string }>;
  };
  readonly error: { readonly code: number };
}

const threadId = ThreadId.make("thread-da-browser");
const scope: McpThreadInvocationScope = {
  environmentId: EnvironmentId.make("environment:da-browser-test"),
  requestNamespace: "session-1",
  thread: {
    threadId,
    providerSessionId: "session-1",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 0,
};

const registry = Layer.succeed(
  McpSessionRegistry.McpSessionRegistry,
  McpSessionRegistry.McpSessionRegistry.of({
    issue: () => Effect.die("unused"),
    resolve: (token) => Effect.succeed(token === "good" ? scope : undefined),
    touch: () => Effect.void,
    revokeProviderSession: () => Effect.void,
    revokeThread: () => Effect.void,
    revokeAll: Effect.void,
  }),
);

/** A fake home holding Clankmate's base dir; `repo` puts the stand-in checkout where it manages one. */
const withHome = <A, E>(
  run: (home: string) => Effect.Effect<A, E, DaBrowser.DaBrowser>,
  options: { readonly repo: boolean },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = NodeFS.realpathSync(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-da-browser-" }),
    );
    if (options.repo) writeTree(NodePath.join(home, "da-browser", "repo"), FAKE_REPO);
    const runner = Layer.succeed(ProcessRunner.ProcessRunner, {
      run: () => Effect.succeed(exited(1)),
    });
    return yield* run(home).pipe(
      Effect.provide(
        DaBrowser.layer.pipe(
          Layer.provide(runner),
          Layer.provide(ServerConfig.layerTest(home, home)),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
      Effect.provideService(HostProcess.Environment, { PATH: NodePath.join(home, "bin") }),
      Effect.provideService(HostProcess.HomeDirectory, home),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("DaBrowser", () => {
  it("reads agent-browser's minimum from the checkout and compares versions", () => {
    assert.equal(
      DaBrowser.extractRequiredAgentBrowserVersion(
        `export const MIN_AGENT_BROWSER_VERSION = "0.46.1";`,
      ),
      "0.46.1",
    );
    assert.isTrue(DaBrowser.isSemverAtLeast("agent-browser 0.46.1", "0.45.0"));
    assert.isTrue(DaBrowser.isSemverAtLeast("0.45.0", "0.45.0"));
    assert.isFalse(DaBrowser.isSemverAtLeast("0.44.9", "0.45.0"));
    assert.isFalse(DaBrowser.isSemverAtLeast(undefined, "0.45.0"));
  });

  it.live("keeps its own config file and returns to the managed checkout when cleared", () =>
    withHome(
      (home) =>
        Effect.gen(function* () {
          const daBrowser = yield* DaBrowser.DaBrowser;
          NodeFS.mkdirSync(NodePath.join(home, "da-browser"), { recursive: true });
          NodeFS.writeFileSync(NodePath.join(home, "da-browser", "config.json"), "{ not json");
          assert.deepEqual((yield* daBrowser.status).config, DEFAULT_DA_BROWSER_CONFIG);

          const custom = yield* daBrowser.updateConfig({ mode: "both", repoPath: "~/code/da" });
          assert.equal(custom.config.mode, "both");
          assert.equal(custom.repo.path, NodePath.join(home, "code", "da"));
          assert.isTrue(custom.repo.customPath);
          assert.isFalse(custom.repo.installed);
          assert.include(
            NodeFS.readFileSync(NodePath.join(home, "da-browser", "config.json"), "utf8"),
            '"mode":"both"',
          );

          const managed = yield* daBrowser.updateConfig({ repoPath: null });
          assert.notProperty(managed.config, "repoPath");
          assert.equal(managed.repo.path, NodePath.join(home, "da-browser", "repo"));
          assert.isTrue(managed.repo.installed);
          assert.equal(managed.repo.version, "9.9.9");
          assert.equal(managed.agentBrowser.requiredVersion, "1.2.3");
        }),
      { repo: true },
    ),
  );

  it.live("adds its server to every agent but Pi, which needs its own package", () =>
    withHome(
      (home) =>
        Effect.gen(function* () {
          const daBrowser = yield* DaBrowser.DaBrowser;
          const policy = (driver: string) =>
            daBrowser.sessionPolicy({ providerDriverKind: ProviderDriverKind.make(driver) });
          writeTree(home, {
            ".claude/plugins/installed_plugins.json": JSON.stringify({
              plugins: { "da-browser@da-browser": [{ version: "0.3.0" }] },
            }),
            ".claude/settings.json": JSON.stringify({
              enabledPlugins: { "da-browser@da-browser": true },
            }),
            ".pi/agent/settings.json": JSON.stringify({ packages: ["https://github.com/x/other"] }),
          });

          assert.deepEqual(yield* policy("codex"), DaBrowser.NO_DA_BROWSER_POLICY);

          yield* daBrowser.updateConfig({ mode: "da-browser" });
          assert.deepEqual(yield* policy("codex"), {
            suppressPreview: true,
            daBrowserInstructions: true,
            inject: true,
          });
          // Claude's native plugin is switched off in the sessions Clankmate serves.
          assert.deepEqual(yield* policy("claudeAgent"), {
            suppressPreview: true,
            daBrowserInstructions: true,
            inject: true,
          });
          // Pi without its own package has no da-browser, so it keeps the built-in preview.
          assert.deepEqual(yield* policy("pi"), DaBrowser.NO_DA_BROWSER_POLICY);

          writeTree(home, {
            ".pi/agent/settings.json": JSON.stringify({
              packages: [{ source: "https://github.com/Jeecabs/da-browser" }],
            }),
          });
          assert.deepEqual(yield* policy("pi"), {
            suppressPreview: true,
            daBrowserInstructions: true,
            inject: false,
          });

          yield* daBrowser.updateConfig({ mode: "both" });
          assert.isFalse((yield* policy("codex")).suppressPreview);
        }),
      { repo: true },
    ),
  );

  it("injects with the session's own bearer and leaves a user's da-browser server alone", () => {
    const policy = { suppressPreview: false, daBrowserInstructions: true, inject: true };
    const credential = {
      providerSessionId: "credential-1",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer secret-token",
    };
    const tools = DaBrowser.withDaBrowserTools(agentTools([], []), policy, credential);
    assert.deepEqual(tools.servers, [
      {
        name: "da-browser",
        transport: {
          type: "http",
          url: "http://127.0.0.1:3773/mcp/da-browser",
          headers: [{ name: "Authorization", value: "Bearer secret-token", sensitive: true }],
        },
        toolTimeoutMs: 330_000,
      },
    ]);
    assert.notInclude(tools.fingerprint, "secret-token");

    const own = agentTools(
      [{ name: "da-browser", transport: { type: "stdio", command: "node", args: [], env: [] } }],
      [],
    );
    assert.strictEqual(DaBrowser.withDaBrowserTools(own, policy, credential), own);
  });

  it.live("links bundled skills into ~/.agents/skills", () =>
    withHome(
      (home) =>
        Effect.gen(function* () {
          const daBrowser = yield* DaBrowser.DaBrowser;
          assert.deepEqual((yield* daBrowser.status).skillsSynced, [
            { name: "slack", synced: false },
          ]);
          assert.deepEqual(yield* daBrowser.syncSkills, { synced: ["slack"] });
          assert.equal(
            NodeFS.readlinkSync(NodePath.join(home, ".agents", "skills", "slack")),
            NodePath.join(home, "da-browser", "repo", "skills", "slack"),
          );
          assert.deepEqual((yield* daBrowser.status).skillsSynced, [
            { name: "slack", synced: true },
          ]);
        }),
      { repo: true },
    ),
  );

  it.live("serves a thread's pinned tab over /mcp/da-browser to its own bearer only", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const daBrowser = yield* DaBrowser.DaBrowser;
          const services = yield* Effect.context<DaBrowser.DaBrowser>();
          const { handler, dispose } = HttpRouter.toWebHandler(
            DaBrowserHttp.layer.pipe(
              Layer.provide(Layer.succeedContext(Context.pick(DaBrowser.DaBrowser)(services))),
              Layer.provide(registry),
            ),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));
          const post = (body: object | undefined, headers: Record<string, string> = {}) =>
            Effect.promise(() =>
              handler(
                new Request("http://t3.local/mcp/da-browser", {
                  method: "POST",
                  body: JSON.stringify(body),
                  headers: { "content-type": "application/json", ...headers },
                }),
              ),
            );
          const rpc = (id: number, method: string, params: object = {}) =>
            post({ jsonrpc: "2.0", id, method, params }, { authorization: "Bearer good" }).pipe(
              Effect.flatMap((response) =>
                Effect.promise(() => response.json() as Promise<RpcReply>),
              ),
            );

          const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };
          assert.equal(
            (yield* post(initialize, {
              authorization: "Bearer good",
              origin: "https://evil.example",
            })).status,
            403,
          );
          assert.equal((yield* post(initialize)).status, 401);
          assert.equal((yield* post(initialize, { authorization: "Bearer stale" })).status, 401);
          // Default "preview" mode refuses even a valid bearer.
          assert.equal((yield* post(initialize, { authorization: "Bearer good" })).status, 404);

          yield* daBrowser.updateConfig({ mode: "da-browser" });

          const started = yield* rpc(1, "initialize", { protocolVersion: "2025-06-18" });
          assert.equal(started.result.serverInfo.name, "da-browser");
          assert.include(started.result.instructions, "Snapshot before you click.");
          assert.equal(
            (yield* post(
              { jsonrpc: "2.0", method: "notifications/initialized" },
              { authorization: "Bearer good" },
            )).status,
            202,
          );
          assert.deepEqual(
            (yield* rpc(2, "tools/list")).result.tools.map((tool) => tool.name),
            ["browser_open"],
          );
          const opened = yield* rpc(3, "tools/call", {
            name: "browser_open",
            arguments: { url: "https://example.com/" },
          });
          assert.equal(
            opened.result.content[0]?.text,
            `Opened https://example.com/ as cm on port ${DEFAULT_DA_BROWSER_CONFIG.port}`,
          );
          assert.equal((yield* rpc(4, "resources/list")).error.code, -32601);

          const [session] = (yield* daBrowser.status).sessions;
          assert.equal(session?.threadId, threadId);
          assert.equal(session?.sessionName, `cm-${threadId}`);
          assert.equal(session?.currentUrl, "https://example.com/");

          assert.deepEqual((yield* daBrowser.cleanupSession({ threadId })).sessions, []);

          // Switching back to built-in preview closes the route immediately.
          yield* daBrowser.updateConfig({ mode: "preview" });
          assert.equal((yield* post(initialize, { authorization: "Bearer good" })).status, 404);
        }).pipe(Effect.scoped),
      { repo: true },
    ),
  );

  it.live("refuses /mcp/da-browser when agent browser access is disabled in server settings", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const daBrowser = yield* DaBrowser.DaBrowser;
          yield* daBrowser.updateConfig({ mode: "da-browser" });
          const services = yield* Effect.context<DaBrowser.DaBrowser>();
          const { handler, dispose } = HttpRouter.toWebHandler(
            DaBrowserHttp.layer.pipe(
              Layer.provide(Layer.succeedContext(Context.pick(DaBrowser.DaBrowser)(services))),
              Layer.provide(registry),
              Layer.provide(ServerSettings.layerTest({ enableAgentBrowserAccess: false })),
            ),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));
          const response = yield* Effect.promise(() =>
            handler(
              new Request("http://t3.local/mcp/da-browser", {
                method: "POST",
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
                headers: {
                  "content-type": "application/json",
                  authorization: "Bearer good",
                },
              }),
            ),
          );
          assert.equal(response.status, 404);
        }).pipe(Effect.scoped),
      { repo: true },
    ),
  );
});
