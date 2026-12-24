/* oxlint-disable effecttsgo/node-builtin-import -- builds a fake home of agent configs and serves a fixture MCP endpoint. */
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { McpServerInventory } from "@t3tools/contracts/mcpServers";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerConfig from "../config.ts";
import * as McpServers from "./McpServers.ts";

// Fixture servers start with `node` from the PATH the tests run with.
const PATH = process.env.PATH;
const encodeInventory = Schema.encodeSync(Schema.fromJsonString(McpServerInventory));

const SECRETS = [
  "ghp_ARGSECRET1234567",
  "ENVSECRET-abcdef",
  "pw-URLSECRET",
  "QUERYSECRET789",
  "HEADERSECRET000",
];

const CODEX_TOML = [
  "# keep this comment",
  'model = "gpt-5"',
  "",
  "[mcp_servers.github]",
  "enabled = false",
  'command = "npx"',
  'args = ["-y", "@acme/github", "--token", "ghp_ARGSECRET1234567"]',
  "",
  "[mcp_servers.github.env]",
  'GITHUB_TOKEN = "ENVSECRET-abcdef"',
  "",
].join("\n");

/** Answers initialize and tools/list over stdio; with FAIL set it complains and exits instead. */
const FIXTURE_SERVER = `
if (process.env.FAIL) { process.stderr.write("bad token " + process.env.FAIL + "\\n"); process.exit(1); }
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
    if (message.id === undefined) continue;
    const result = message.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1.2.3" } }
      : { tools: [{ name: "echo", description: "Says it back." }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
});
`;

const write = (home: string, file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(home, file)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(home, file), text);
};
const read = (home: string, file: string) => NodeFS.readFileSync(NodePath.join(home, file), "utf8");

const withHome = <A, E>(run: (home: string) => Effect.Effect<A, E, McpServers.McpServers>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = NodeFS.realpathSync(yield* fs.makeTempDirectoryScoped({ prefix: "t3-mcp-" }));
    write(home, "fixture.cjs", FIXTURE_SERVER);
    write(
      home,
      ".claude.json",
      `${JSON.stringify(
        {
          numStartups: 3,
          mcpServers: {
            github: {
              type: "stdio",
              command: "npx",
              args: ["-y", "@acme/github", "--token", "ghp_ARGSECRET1234567"],
              env: { GITHUB_TOKEN: "ENVSECRET-abcdef" },
            },
            remote: {
              type: "http",
              url: "https://me:pw-URLSECRET@mcp.example.com/mcp?key=QUERYSECRET789",
              headers: { Authorization: "Bearer HEADERSECRET000" },
            },
            fixture: { command: process.execPath, args: [NodePath.join(home, "fixture.cjs")] },
            broken: {
              command: process.execPath,
              args: [NodePath.join(home, "fixture.cjs")],
              env: { FAIL: "ENVSECRET-abcdef" },
            },
          },
          projects: { "/work": { disabledMcpServers: ["remote"] } },
        },
        null,
        2,
      )}\n`,
    );
    write(home, ".codex/config.toml", CODEX_TOML);
    // Cursor's file is a link into a dotfiles folder, which a write must keep.
    write(
      home,
      "dotfiles/cursor-mcp.json",
      '{\n  // mine\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@acme/github@2"] }\n  }\n}\n',
    );
    NodeFS.mkdirSync(NodePath.join(home, ".cursor"), { recursive: true });
    NodeFS.symlinkSync(
      NodePath.join(home, "dotfiles", "cursor-mcp.json"),
      NodePath.join(home, ".cursor", "mcp.json"),
    );
    return yield* run(home).pipe(
      Effect.provide(
        McpServers.layer.pipe(
          Layer.provide(ServerConfig.layerTest(home, NodePath.join(home, "t3"))),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, { PATH }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const planFor = (action: Parameters<McpServers.McpServers["Service"]["preview"]>[0]) =>
  Effect.gen(function* () {
    const servers = yield* McpServers.McpServers;
    const preview = yield* servers.preview(action);
    assert.strictEqual(preview.kind, "plan");
    return preview.kind === "plan" ? preview : undefined!;
  });

describe("McpServers", () => {
  it.effect("lists each tool's servers by name, with no secret on the wire", () =>
    withHome(() =>
      Effect.gen(function* () {
        const inventory = yield* (yield* McpServers.McpServers).list;
        assert.deepEqual(
          inventory.rows.map((row) => [row.name, row.builtIn]),
          [
            ["t3-code", true],
            ["broken", false],
            ["fixture", false],
            ["github", false],
            ["remote", false],
          ],
        );
        const github = inventory.rows.find((row) => row.name === "github")!;
        assert.deepEqual(
          Object.entries(github.cells).map(([tool, cell]) => [tool, cell?.state, cell?.differs]),
          [
            ["claude", "on", false],
            ["codex", "off", false],
            ["cursor", "on", true],
          ],
        );
        assert.deepEqual(github.transport, {
          kind: "stdio",
          command: "npx",
          args: ["-y", "@acme/github", "--token", "•••"],
          envKeys: ["GITHUB_TOKEN"],
        });
        assert.deepEqual(inventory.rows.find((row) => row.name === "remote")?.transport, {
          kind: "http",
          url: "https://•••@mcp.example.com/mcp?key=•••",
          headerKeys: ["Authorization"],
        });
        assert.strictEqual(github.cells.cursor?.configFile, "~/.cursor/mcp.json");

        const wire = encodeInventory(inventory);
        for (const secret of SECRETS) assert.notInclude(wire, secret);
      }),
    ),
  );

  it.effect("copies a server into another tool, keeping the file, and undoes it", () =>
    withHome((home) =>
      Effect.gen(function* () {
        const servers = yield* McpServers.McpServers;
        const action = { kind: "enable", name: "remote", tool: "codex" } as const;
        const preview = yield* planFor(action);
        assert.deepEqual(preview.changes, [
          { tool: "codex", configFile: "~/.codex/config.toml", change: "add" },
        ]);

        assert.deepEqual(yield* servers.apply({ action, fingerprint: "stale" }), {
          kind: "changed",
        });
        assert.deepEqual(yield* servers.apply({ action, fingerprint: preview.fingerprint }), {
          kind: "applied",
          title: "Turn on remote for Codex",
        });
        const written = read(home, ".codex/config.toml");
        assert.isTrue(written.startsWith(CODEX_TOML));
        assert.include(written, "[mcp_servers.remote]\n");
        assert.include(
          written,
          '[mcp_servers.remote.http_headers]\nAuthorization = "Bearer HEADERSECRET000"',
        );
        const after = yield* servers.list;
        assert.strictEqual(
          after.rows.find((row) => row.name === "remote")?.cells.codex?.state,
          "on",
        );
        assert.strictEqual(after.lastChange?.title, "Turn on remote for Codex");

        assert.deepEqual(yield* servers.undo, {
          kind: "undone",
          title: "Turn on remote for Codex",
        });
        assert.strictEqual(read(home, ".codex/config.toml"), CODEX_TOML);
        assert.deepEqual(yield* servers.undo, { kind: "nothing" });
      }),
    ),
  );

  it.effect("switches off only where a tool can, and removes a server everywhere", () =>
    withHome((home) =>
      Effect.gen(function* () {
        const servers = yield* McpServers.McpServers;
        assert.deepEqual(
          yield* servers.preview({ kind: "disable", name: "github", tool: "claude" }),
          {
            kind: "refused",
            reason: "cannot-disable",
            tool: "claude",
          },
        );
        const enable = { kind: "enable", name: "github", tool: "codex" } as const;
        const turnOn = yield* planFor(enable);
        assert.deepEqual(
          turnOn.changes.map((change) => change.change),
          ["enable"],
        );
        yield* servers.apply({ action: enable, fingerprint: turnOn.fingerprint });
        assert.notInclude(read(home, ".codex/config.toml"), "enabled = false");

        const everywhere = { kind: "remove-everywhere", name: "github" } as const;
        const removal = yield* planFor(everywhere);
        assert.deepEqual(
          removal.changes.map((change) => change.tool),
          ["claude", "codex", "cursor"],
        );
        yield* servers.apply({ action: everywhere, fingerprint: removal.fingerprint });
        const claude = JSON.parse(read(home, ".claude.json"));
        assert.deepEqual(Object.keys(claude.mcpServers), ["remote", "fixture", "broken"]);
        assert.deepEqual(claude.projects, { "/work": { disabledMcpServers: ["remote"] } });
        assert.include(read(home, ".codex/config.toml"), "# keep this comment");
        assert.isTrue(
          NodeFS.lstatSync(NodePath.join(home, ".cursor", "mcp.json")).isSymbolicLink(),
        );
        assert.include(read(home, "dotfiles/cursor-mcp.json"), "// mine");

        // An edit made since the removal is not undone over.
        write(
          home,
          ".codex/config.toml",
          `${read(home, ".codex/config.toml")}\n[mcp_servers.github]\ncommand = "mine"\n`,
        );
        assert.deepEqual(yield* servers.undo, {
          kind: "changed",
          title: "Remove github everywhere",
        });

        const missing = yield* Effect.flip(
          servers.preview({ kind: "remove-everywhere", name: "nope" }),
        );
        assert.strictEqual(missing.reason, "not-found");
      }),
    ),
  );

  it.live("checks a stdio server and scrubs secrets from what a failing one says", () =>
    withHome(() =>
      Effect.gen(function* () {
        const servers = yield* McpServers.McpServers;
        const ok = yield* servers.check({ name: "fixture" });
        assert.deepInclude(ok, {
          status: "ok",
          tool: "claude",
          serverName: "fixture",
          serverVersion: "1.2.3",
          tools: [{ name: "echo", description: "Says it back." }],
          truncated: false,
        });
        const failed = yield* servers.check({ name: "broken" });
        assert.strictEqual(failed.status, "failed");
        if (failed.status !== "failed") return;
        assert.strictEqual(failed.reason, "exited");
        assert.strictEqual(failed.stderrTail, "bad token •••");
      }),
    ),
  );

  it.live(
    "checks a streamable HTTP server, and reports one that answers 401 as needing sign-in",
    () =>
      Effect.gen(function* () {
        const server = NodeHttp.createServer((request, response) => {
          if (request.url === "/locked") {
            response.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="x"' }).end();
            return;
          }
          let body = "";
          request.on("data", (chunk) => (body += chunk));
          request.on("end", () => {
            if (request.method !== "POST") return void response.writeHead(204).end();
            const message = JSON.parse(body);
            if (message.id === undefined) return void response.writeHead(202).end();
            if (message.method === "initialize") {
              response.writeHead(200, {
                "content-type": "application/json",
                "mcp-session-id": "s1",
              });
              response.end(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: message.id,
                  result: { serverInfo: { name: "hosted", version: "9" } },
                }),
              );
              return;
            }
            // The reply arrives as an event on a stream the server keeps open.
            response.writeHead(200, { "content-type": "text/event-stream" });
            response.write(
              `data: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "find" }] } })}\n\n`,
            );
          });
        });
        const port = yield* Effect.callback<number>((resume) => {
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            resume(Effect.succeed(typeof address === "object" && address ? address.port : 0));
          });
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => server.close()));
        return yield* withHome((home) =>
          Effect.gen(function* () {
            write(
              home,
              ".kiro/settings/mcp.json",
              JSON.stringify({
                mcpServers: {
                  hosted: { url: `http://127.0.0.1:${port}/mcp` },
                  locked: { url: `http://127.0.0.1:${port}/locked` },
                },
              }),
            );
            const servers = yield* McpServers.McpServers;
            assert.deepInclude(yield* servers.check({ name: "hosted" }), {
              status: "ok",
              tool: "kiro",
              serverName: "hosted",
              serverVersion: "9",
              tools: [{ name: "find" }],
            });
            assert.deepInclude(yield* servers.check({ name: "locked" }), {
              status: "needs-sign-in",
              tool: "kiro",
            });
          }),
        );
      }).pipe(Effect.scoped),
  );
});
