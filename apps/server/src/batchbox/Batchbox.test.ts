/* oxlint-disable effecttsgo/node-builtin-import -- puts a stand-in batchbox program in a temporary folder. */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, EventId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ToolScript,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { UsageDay } from "@t3tools/contracts/usage";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import { resolveAgentTools } from "../mcp/resolveAgentTools.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Batchbox from "./Batchbox.ts";
import * as BatchboxHttp from "./BatchboxHttp.ts";
import { makeSavings } from "./savings.ts";

/** Speaks batchbox's protocol, with words for scripts. It logs each one it starts. */
const STAND_IN = `
const { appendFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const reply = (id, text, _meta) => send({ id, result: { content: [{ type: "text", text }], _meta } });
const held = Promise.withResolvers();
const cancelled = Promise.withResolvers();
let heldId;
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "server/discover")
    return send({ id, result: { supportedVersions: ["2026-07-28", "2025-06-18"], instructions: "Scripts." } });
  if (method === "notifications/cancelled" && params.requestId === heldId) return cancelled.resolve();
  if (method !== "tools/call") return;
  const { code } = params.arguments;
  appendFileSync(process.env.SCRIPT_LOG, code + "\\n");
  if (code === "hold") { heldId = id; held.resolve(); }
  else if (code === "when held") held.promise.then(() => reply(id, "held"));
  else if (code === "when cancelled") cancelled.promise.then(() => reply(id, "cancelled"));
  else if (code === "crash") process.stderr.write("out of memory", () => process.exit(1));
  else reply(id, "done", {
    "batchbox/stats": { calls: 2, failed: 1, readBytes: 5000 },
    "batchbox/calls": [
      { tool: "read", status: "ok", target: "src/app.ts", ms: 1.6 },
      { tool: "bash", status: "error", target: "git log", ms: 40 },
    ],
  });
});
`;

const threadId = ThreadId.make("thread-batchbox");
const providerInstanceId = ProviderInstanceId.make("claudeAgent");
const credential = {
  providerSessionId: "credential-1",
  endpoint: "http://127.0.0.1:3773/mcp",
  authorizationHeader: "Bearer good",
};

const registry = Layer.succeed(
  McpSessionRegistry.McpSessionRegistry,
  McpSessionRegistry.McpSessionRegistry.of({
    issue: () => Effect.die("unused"),
    resolve: (token) =>
      Effect.succeed(
        token === "good"
          ? {
              environmentId: EnvironmentId.make("environment:batchbox-test"),
              requestNamespace: credential.providerSessionId,
              thread: {
                threadId,
                providerSessionId: credential.providerSessionId,
                providerInstanceId,
              },
              client: undefined,
              capabilities: new Set(),
              issuedAt: 0,
            }
          : undefined,
      ),
    touch: () => Effect.void,
    revokeProviderSession: () => Effect.void,
    revokeThread: () => Effect.void,
    revokeAll: Effect.void,
  }),
);

interface ScriptReply {
  readonly id: number;
  readonly result: {
    readonly isError?: boolean;
    readonly content: ReadonlyArray<{ readonly text: string }>;
    readonly _meta?: Record<string, unknown>;
  };
}

interface Harness {
  readonly batchbox: Batchbox.Batchbox["Service"];
  readonly changeThread: (changes: Partial<OrchestrationV2AppThread>) => Effect.Effect<void>;
  /** Hands the thread's session its tools, as opening or reusing an agent does. */
  readonly serve: Effect.Effect<ReadonlyArray<string>>;
  /** Connects as an agent does, giving back how it runs a script. */
  readonly connect: Effect.Effect<(id: number, code: string) => Effect.Effect<ScriptReply>>;
  readonly started: () => ReadonlyArray<string>;
}

const withBatchbox = <A, E>(run: (harness: Harness) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-batchbox-" });
    const command = NodePath.join(home, "batchbox");
    const scriptLog = NodePath.join(home, "scripts.log");
    NodeFS.writeFileSync(NodePath.join(home, "stand-in.cjs"), STAND_IN);
    NodeFS.writeFileSync(
      command,
      `#!/bin/sh\nexec "${process.execPath}" "${NodePath.join(home, "stand-in.cjs")}"\n`,
      { mode: 0o755 },
    );
    const settings = {
      mcpServers: {
        batchbox: {
          enabled: true,
          transport: {
            type: "stdio" as const,
            command,
            args: [],
            env: [{ name: "SCRIPT_LOG", value: scriptLog, sensitive: false }],
          },
        },
      },
    };
    const thread = makeThread(threadId, DateTime.makeUnsafe("2026-12-20T12:00:00Z"));

    return yield* Effect.gen(function* () {
      const batchbox = yield* Batchbox.Batchbox;
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* projections.apply(threadCreatedEvent("created", thread));
      const { handler, dispose } = HttpRouter.toWebHandler(
        BatchboxHttp.layer.pipe(
          Layer.provide(Layer.succeed(Batchbox.Batchbox, batchbox)),
          Layer.provide(registry),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const post = (message: object, headers: Record<string, string> = {}) =>
        Effect.promise(() =>
          handler(
            new Request("http://t3.local/mcp/batchbox", {
              method: "POST",
              body: JSON.stringify({ jsonrpc: "2.0", ...message }),
              headers: { authorization: "Bearer good", ...headers },
            }),
          ),
        );
      return yield* run({
        batchbox,
        changeThread: (changes) =>
          projections
            .apply({
              id: EventId.make("changed"),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: thread.createdAt,
              payload: { ...thread, ...changes },
            })
            .pipe(Effect.orDie),
        serve: Effect.gen(function* () {
          const all = resolveAgentTools(yield* serverSettings.getSettings, null);
          const { batchbox: server, tools } = Batchbox.takeBatchbox(all);
          assert(server !== undefined);
          const served = yield* batchbox.serve({
            batchbox: server,
            tools,
            credential,
            threadId,
            providerInstanceId,
          });
          return served.servers.map(({ transport }) =>
            transport.type === "http" ? transport.url : transport.command,
          );
        }).pipe(Effect.orDie),
        connect: Effect.gen(function* () {
          const handshake = yield* post({
            id: 0,
            method: "initialize",
            params: { protocolVersion: "2025-06-18" },
          });
          const client = handshake.headers.get("mcp-session-id") ?? "";
          return (id: number, code: string) =>
            post(
              { id, method: "tools/call", params: { name: "batchbox", arguments: { code } } },
              { "mcp-session-id": client },
            ).pipe(
              Effect.flatMap((response) => Effect.promise(() => response.text())),
              Effect.map((events) => {
                const data = events.split("\n").find((line) => line.startsWith("data: ")) ?? "";
                return JSON.parse(data.slice("data: ".length)) as ScriptReply;
              }),
            );
        }),
        started: () =>
          NodeFS.existsSync(scriptLog)
            ? NodeFS.readFileSync(scriptLog, "utf8").trim().split("\n")
            : [],
      });
    }).pipe(
      Effect.provide(
        Batchbox.layer.pipe(
          Layer.provide(
            Layer.succeed(
              RuntimePolicy.RuntimePolicyV2,
              RuntimePolicy.RuntimePolicyV2.of({
                resolve: ({ thread: { runtimeMode, interactionMode } }) =>
                  Effect.succeed({ runtimeMode, interactionMode, cwd: home }),
              }),
            ),
          ),
          Layer.provideMerge(ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest))),
          Layer.provideMerge(ServerSettings.layerTest(settings)),
          Layer.provide(SqlitePersistence.layerMemory),
          Layer.provide(ProcessRunner.layer),
          Layer.provide(ServerConfig.layerTest(home, home)),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
      Effect.provideService(HostProcess.HomeDirectory, home),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const textOf = (reply: ScriptReply) => reply.result.content.at(0)?.text ?? "";

describe("Batchbox", () => {
  it.live("runs two clients' scripts side by side until the thread is stopped", () =>
    withBatchbox(({ batchbox, serve, connect }) =>
      Effect.gen(function* () {
        assert.deepEqual(yield* serve, ["http://127.0.0.1:3773/mcp/batchbox"]);
        const first = yield* connect;
        const held = yield* Effect.forkChild(first(1, "hold"));
        // A second client shakes hands and reuses the first one's request id.
        const second = yield* connect;
        assert.equal(textOf(yield* second(1, "when held")), "held");

        yield* batchbox.stopThreadScripts(threadId);
        const stopped = yield* Fiber.join(held);
        assert.isTrue(stopped.result.isError);
        assert.include(textOf(stopped), "The script was stopped.");
        // The process heard the stop too, and still runs scripts.
        assert.equal(textOf(yield* second(2, "when cancelled")), "cancelled");
      }),
    ),
  );

  it.live("runs scripts only while the thread has full access and isn't planning", () =>
    withBatchbox(({ changeThread, serve, connect, started }) =>
      Effect.gen(function* () {
        yield* changeThread({ runtimeMode: "approval-required" });
        assert.deepEqual(yield* serve, []);

        yield* changeThread({ runtimeMode: "full-access" });
        yield* serve;
        const runScript = yield* connect;
        // The agent keeps the tool until it restarts, so each script is checked as well.
        for (const changes of [
          { runtimeMode: "auto-accept-edits" },
          { runtimeMode: "full-access", interactionMode: "plan" },
        ] satisfies ReadonlyArray<Partial<OrchestrationV2AppThread>>) {
          yield* changeThread(changes);
          assert.isTrue((yield* runScript(1, "change things")).result.isError);
        }
        assert.deepEqual(started(), []);

        yield* changeThread({ runtimeMode: "full-access" });
        assert.equal(textOf(yield* runScript(2, "change things")), "done");
      }),
    ),
  );

  it.live("reports a crashed script without running it again", () =>
    withBatchbox(({ serve, connect, started }) =>
      Effect.gen(function* () {
        yield* serve;
        const runScript = yield* connect;
        const crashed = yield* runScript(1, "crash");
        assert.isTrue(crashed.result.isError);
        assert.include(textOf(crashed), "out of memory");
        assert.deepEqual(started(), ["crash"]);
        assert.equal(textOf(yield* runScript(2, "carry on")), "done");
      }),
    ),
  );

  it.live("puts a script's calls on its row and keeps the list from the agent", () =>
    withBatchbox(({ batchbox, serve, connect }) =>
      Effect.gen(function* () {
        yield* serve;
        const code = "// Compare the two\nawait tools.bash({ command: 'git log' });";
        const reply = yield* (yield* connect)(1, code);
        assert.deepEqual(reply.result._meta, {
          "batchbox/stats": { calls: 2, failed: 1, readBytes: 5000 },
        });

        const now = DateTime.makeUnsafe("2026-12-20T12:00:00Z");
        const row = {
          id: TurnItemId.make("item-1"),
          type: "dynamic_tool",
          threadId,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          toolName: "mcp__batchbox__batchbox",
          input: { code },
        } satisfies Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }>;
        assert.deepEqual(batchbox.describeRow(row, new Set([threadId])).script, {
          summary: "Compare the two",
          totals: {
            calls: 2,
            failedCalls: 1,
            readBytes: 5000,
            returnedBytes: 4,
            scriptBytes: code.length,
          },
          steps: [
            { tool: "read", status: "ok", target: "src/app.ts", durationMs: 2 },
            { tool: "bash", status: "error", target: "git log", durationMs: 40 },
          ],
        } satisfies OrchestrationV2ToolScript);
      }),
    ),
  );

  it.effect("counts a script as one command and charges every thread that had the tool", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { carriedBy, savings } = yield* makeSavings;
      const insertRow = (row: {
        readonly thread: string;
        readonly ordinal: number;
        readonly type: OrchestrationV2TurnItem["type"];
        readonly at: string;
        readonly payload: object;
        readonly agentSession?: string;
      }) => sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, provider_thread_id, ordinal, type, status, updated_at,
          payload_json
        ) VALUES (
          ${`${row.thread}:${row.ordinal}`}, ${row.thread}, ${row.agentSession ?? null},
          ${row.ordinal}, ${row.type}, 'completed', ${row.at},
          ${JSON.stringify({ ...row.payload, completedAt: row.at })}
        )
      `;
      const scriptOf = (driver: string, readBytes: number) => ({
        nativeItemRef: { driver },
        script: {
          totals: { calls: 3, failedCalls: 0, readBytes, returnedBytes: 100, scriptBytes: 300 },
        } satisfies OrchestrationV2ToolScript,
      });
      yield* insertRow({
        thread: "a",
        ordinal: 1,
        type: "dynamic_tool",
        at: "2026-12-19T22:00:00.000Z",
        payload: scriptOf("claudeAgent", 900_000),
      });
      yield* insertRow({
        thread: "a",
        ordinal: 2,
        type: "compaction",
        at: "2026-12-20T09:00:00.000Z",
        payload: {},
      });
      yield* insertRow({
        thread: "a",
        ordinal: 3,
        type: "dynamic_tool",
        at: "2026-12-20T10:00:00.000Z",
        payload: scriptOf("claudeAgent", 900_000),
      });
      yield* insertRow({
        thread: "a",
        ordinal: 4,
        type: "dynamic_tool",
        at: "2026-12-20T10:30:00.000Z",
        payload: scriptOf("claudeAgent", 900_000),
        agentSession: "since-left",
      });
      yield* insertRow({
        thread: "b",
        ordinal: 1,
        type: "dynamic_tool",
        at: "2026-12-20T11:00:00.000Z",
        payload: scriptOf("antigravity", 1_200),
      });
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-20T12:00:00Z")));
      yield* carriedBy(ThreadId.make("never-ran-one"));

      // Only what its present agent ran since compacting is still kept out of a thread's context.
      const claudeScript = (2_200 - 300 - 100) / 2.4;
      assert.deepEqual(yield* savings({ threadId: ThreadId.make("a") }), {
        scripts: 1,
        calls: 3,
        readBytes: 900_000,
        returnedBytes: 100,
        threads: 1,
        keptOutTokens: Math.round(claudeScript - 1_300),
      });

      // In Sydney 20 December starts at 13:00 UTC the day before.
      const day = UsageDay.make("2026-12-20");
      assert.deepEqual(
        yield* savings({ sinceDay: day, untilDay: day, timeZone: "Australia/Sydney" }),
        {
          scripts: 4,
          calls: 12,
          readBytes: 2_701_200,
          returnedBytes: 400,
          threads: 3,
          keptOutTokens: Math.round(3 * claudeScript + (1_200 - 300 - 100) / 4 - 3 * 1_300),
        },
      );
      const london = yield* savings({ sinceDay: day, untilDay: day, timeZone: "Europe/London" });
      assert.equal(london.scripts, 3);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          SqlitePersistence.layerMemory,
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-batchbox-savings-" }),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
  );
});
