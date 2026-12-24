/* oxlint-disable effecttsgo/node-builtin-import -- writes a stand-in integration program into a fake home. */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { IntegrationSummary } from "@t3tools/contracts/integration";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as Integrations from "./Integrations.ts";

/**
 * An integration as a stranger would write one: MCP on stdio, a few marked tools, and state in
 * memory. `needs-setup` in its folder makes it ask for setup until its setup action runs.
 */
const PROGRAM = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const meta = (role) => ({ "t3/integration": role });
const flag = path.join(__dirname, "needs-setup");
const things = [{ ref: "a", title: "First", status: { label: "Busy", tone: "active" }, junk: 1 }, { title: "no ref" }];
const mail = [{ ref: "m1", title: "First", body: "Done.", opens: "a" }];
let nextId = 0;
const waiting = new Map();
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const ok = (structuredContent) => ({ content: [], structuredContent });
const tools = () => [
  { name: "status", _meta: meta({ role: "status" }) },
  { name: "things", _meta: meta({ role: "view", title: "Things" }) },
  { name: "mail", _meta: meta({ role: "view", title: "Mail", inbox: true }) },
  { name: "map", _meta: meta({ role: "view", title: "Map", layout: "custom", page: "ui://test/map" }) },
  { name: "thing", _meta: meta({ role: "item" }) },
  { name: "say", _meta: meta({ role: "action", title: "Say", kind: "reply" }) },
  { name: "threads", _meta: meta({ role: "action", title: "Threads", scope: "read" }) },
  { name: "prepare", _meta: meta({ role: "action", title: "Set up", kind: "setup", scope: "read" }) },
  { name: "close", _meta: meta({ role: "action", title: "Close", onItem: true, fields: [
    { name: "how", label: "How", type: "choice", options: [{ value: "done", label: "Done" }, { value: "dropped", label: "Dropped" }], required: true },
    { name: "note", label: "Note", type: "text" },
    { name: "ref", label: "Shadows the item", type: "text" },
    { name: "empty", label: "Nothing to pick", type: "choice" },
  ] }) },
  { name: "unmarked" },
];
async function call(name, args) {
  if (name === "status") {
    return ok(fs.existsSync(flag)
      ? { state: "setup", steps: [{ id: "one", title: "One", state: "todo" }, { id: "bad" }] }
      : { state: "ready", message: "All good" });
  }
  if (name === "things") return ok({ items: things, summary: things.length + " things" });
  if (name === "mail") return ok({ items: mail });
  if (name === "map") return ok({ items: [], data: { nodes: 2 } });
  if (name === "thing") {
    if (args.ref !== "a") return { content: [{ type: "text", text: "That thing is gone." }], isError: true };
    return ok({ item: things[0], timeline: [{ kind: "message", side: "end", text: "hi" }, { kind: "event", label: "Ran" }, { kind: "nonsense", text: "x" }], live: true, actions: ["close", 7, "say"] });
  }
  if (name === "close") return ok({ message: JSON.stringify(args) });
  if (name === "say") {
    things.push({ ref: "b", title: args.text });
    send({ jsonrpc: "2.0", method: "notifications/t3/integration/changed" });
    return ok({ message: "Said to " + args.ref });
  }
  if (name === "threads") {
    const id = "r" + ++nextId;
    const answer = new Promise((resolve) => waiting.set(id, resolve));
    send({ jsonrpc: "2.0", id, method: "t3/host/threads", params: { providerSessions: ["s1", "nobody"] } });
    return ok({ message: JSON.stringify(await answer) });
  }
  if (name === "prepare") {
    fs.rmSync(flag, { force: true });
    return ok({ message: "Ready" });
  }
  throw new Error("no tool " + name);
}
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) return waiting.get(message.id)?.(message.result);
  if (message.id === undefined) return;
  let result;
  if (message.method === "initialize") result = { serverInfo: { name: "test", version: "1.2.3" }, capabilities: {} };
  if (message.method === "tools/list") result = { tools: tools() };
  if (message.method === "tools/call") result = await call(message.params.name, message.params.arguments);
  if (message.method === "resources/read") result = { contents: [{ uri: message.params.uri, mimeType: "text/html", text: "<p>map</p>" }] };
  send({ jsonrpc: "2.0", id: message.id, result });
});
`;

function writeProgram(home: string, name: string, source: string): void {
  const folder = NodePath.join(home, "programs", name);
  NodeFS.mkdirSync(folder, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, "main.cjs"), source);
}

/** Puts the program on the fake PATH, which is what makes an integration "installed". */
function linkProgram(home: string, name: string): void {
  const bin = NodePath.join(home, "bin");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(bin, name),
    `#!/bin/sh\nexec "${process.execPath}" "${NodePath.join(home, "programs", name, "main.cjs")}"\n`,
    { mode: 0o755 },
  );
}

/** A database holding one thread, run by the provider session the stand-in program asks about. */
const threadDatabase = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id TEXT PRIMARY KEY, thread_id TEXT, payload_json TEXT NOT NULL)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES ('thread-1', 'Fix the login bug', '2026-01-01', NULL)`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_threads VALUES ('provider-thread-1', 'thread-1', ${JSON.stringify({ nativeThreadRef: { nativeId: "s1" } })})`;
  }),
).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));

const withHome = <A, E>(
  run: (context: {
    readonly home: string;
    readonly commands: string[];
  }) => Effect.Effect<A, E, Integrations.Integrations>,
  options: {
    /** Whether the program is on the machine when the server starts. */
    readonly installed: boolean;
    readonly needsSetup?: boolean;
    readonly program?: string;
    readonly database?: boolean;
  },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = NodeFS.realpathSync(yield* fs.makeTempDirectoryScoped({ prefix: "t3-int-" }));
    writeProgram(home, "test-program", options.program ?? PROGRAM);
    if (options.needsSetup) {
      NodeFS.writeFileSync(NodePath.join(home, "programs", "test-program", "needs-setup"), "");
    }
    NodeFS.mkdirSync(NodePath.join(home, "bin"), { recursive: true });
    if (options.installed) linkProgram(home, "test-program");
    NodeFS.mkdirSync(NodePath.join(home, "integrations"));
    NodeFS.writeFileSync(
      NodePath.join(home, "integrations", "test.json"),
      JSON.stringify({
        id: "test",
        name: "Test",
        run: { command: "test-program" },
        install: {
          command: "fetch-it",
          args: ["--https"],
          fallbacks: [{ command: "fetch-it", args: ["--ssh"] }],
        },
      }),
    );
    NodeFS.writeFileSync(NodePath.join(home, "integrations", "broken.json"), "{ not json");
    const commands: string[] = [];
    // Stands in for the manifest's install command: the first form fails, the fallback works.
    const runner = Layer.succeed(ProcessRunner.ProcessRunner, {
      run: (input) =>
        Effect.sync(() => {
          const line = [input.command, ...input.args].join(" ");
          commands.push(line);
          const code = line === "fetch-it --ssh" ? 0 : 1;
          if (code === 0) linkProgram(home, "test-program");
          return {
            stdout: "",
            stderr: code === 0 ? "" : "could not reach the host",
            code,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          } as ProcessRunner.ProcessRunOutput;
        }),
    });
    return yield* run({ home, commands }).pipe(
      Effect.provide(
        Integrations.layer.pipe(
          Layer.provide(runner),
          Layer.provide(options.database ? threadDatabase : Layer.empty),
          Layer.provide(ServerConfig.layerTest(home, home)),
        ),
      ),
      Effect.provideService(HostProcess.Environment, { PATH: NodePath.join(home, "bin") }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** The first snapshot in which the test integration satisfies `wanted`. */
const until = (wanted: (summary: IntegrationSummary) => boolean) =>
  Effect.gen(function* () {
    const integrations = yield* Integrations.Integrations;
    const found = yield* integrations.changes.pipe(
      Stream.map((snapshot) => snapshot.integrations.find((entry) => entry.id === "test")),
      Stream.filter((entry) => entry !== undefined && wanted(entry)),
      Stream.runHead,
    );
    return Option.getOrThrow(found)!;
  });

const ready = until((summary) => summary.state === "ready");

describe("Integrations", () => {
  it.live("starts a program from its manifest and reads what its tools declare", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const summary = yield* ready;
          assert.deepInclude(summary, {
            name: "Test",
            version: "1.2.3",
            state: "ready",
            message: "All good",
            installable: true,
          });
          assert.deepEqual(summary.views, [
            { id: "things", title: "Things", layout: "list", inbox: false },
            { id: "mail", title: "Mail", layout: "list", inbox: true },
            { id: "map", title: "Map", layout: "custom", inbox: false },
          ]);
          assert.deepEqual(
            summary.actions.map((action) => [action.id, action.kind, action.scope]),
            [
              ["say", "reply", "operate"],
              ["threads", "button", "read"],
              // Setup needs the grant that installs software, whatever the tool claims.
              ["prepare", "setup", "manage"],
              ["close", "button", "operate"],
            ],
          );
          assert.deepEqual(summary.inbox, [
            { ref: "m1", title: "First", body: "Done.", opens: "a" },
          ]);
          // The built-in intercom is listed even though its program is not on this machine.
          const integrations = yield* Integrations.Integrations;
          const all = Option.getOrThrow(yield* Stream.runHead(integrations.changes));
          assert.deepInclude(
            all.integrations.find((entry) => entry.id === "agent-intercom"),
            { state: "missing", installable: true },
          );
        }),
      { installed: true },
    ),
  );

  it.live("drops what an integration answers that is malformed", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          yield* ready;
          const integrations = yield* Integrations.Integrations;
          const page = Option.getOrThrow(
            yield* Stream.runHead(
              integrations.viewChanges({ integration: "test", view: "things" }),
            ),
          );
          assert.deepEqual(page, {
            items: [{ ref: "a", title: "First", status: { label: "Busy", tone: "active" } }],
            summary: "2 things",
          });
          const detail = yield* integrations.item({ integration: "test", ref: "a" });
          assert.deepEqual(detail.timeline, [
            { kind: "message", side: "end", text: "hi" },
            { kind: "event", label: "Ran", text: "" },
          ]);
          assert.isTrue(detail.live);
          const frame = yield* integrations.frame({ integration: "test", view: "map" });
          assert.equal(frame.html, "<p>map</p>");
        }),
      { installed: true },
    ),
  );

  it.live("reads a view again when the integration says it changed", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          yield* ready;
          const integrations = yield* Integrations.Integrations;
          const grown = yield* integrations
            .viewChanges({ integration: "test", view: "things" })
            .pipe(
              Stream.filter((page) => page.items.length === 2),
              Stream.runHead,
              Effect.forkChild,
            );
          const result = yield* integrations.run("operate", {
            integration: "test",
            action: "say",
            ref: "a",
            text: "Second",
          });
          assert.deepEqual(result, { message: "Said to a" });
          const page = Option.getOrThrow(yield* Fiber.join(grown));
          assert.deepEqual(page.items[1], { ref: "b", title: "Second" });
        }),
      { installed: true },
    ),
  );

  it.live("refuses an action called under another scope, and passes on a refusal", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          yield* ready;
          const integrations = yield* Integrations.Integrations;
          const underRead = yield* integrations
            .run("read", { integration: "test", action: "say", ref: "a", text: "x" })
            .pipe(Effect.flip);
          assert.equal(underRead.reason, "wrong-scope");
          const gone = yield* integrations
            .item({ integration: "test", ref: "zzz" })
            .pipe(Effect.flip);
          assert.deepInclude(gone, { reason: "refused", detail: "That thing is gone." });
          const unknown = yield* integrations
            .item({ integration: "nope", ref: "a" })
            .pipe(Effect.flip);
          assert.equal(unknown.reason, "unknown-integration");
        }),
      { installed: true },
    ),
  );

  it.live("asks an action's fields and passes only valid answers", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const summary = yield* ready;
          const integrations = yield* Integrations.Integrations;
          const close = summary.actions.find((action) => action.id === "close");
          assert.deepEqual(
            close?.fields?.map((field) => field.name),
            ["how", "note"],
          );
          const detail = yield* integrations.item({ integration: "test", ref: "a" });
          assert.deepEqual(detail.actions, ["close", "say"]);
          const run = (values: Record<string, string>) =>
            integrations.run("operate", { integration: "test", action: "close", ref: "a", values });
          const done = yield* run({ how: "done", note: " ", undeclared: "x" });
          assert.equal(done.message, JSON.stringify({ how: "done", ref: "a" }));
          const missing = yield* run({ note: "why" }).pipe(Effect.flip);
          assert.equal(missing.reason, "refused");
          const offList = yield* run({ how: "maybe" }).pipe(Effect.flip);
          assert.equal(offList.reason, "refused");
        }),
      { installed: true },
    ),
  );

  it.live("tells an integration which threads run its provider sessions", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          yield* ready;
          const integrations = yield* Integrations.Integrations;
          const result = yield* integrations.run("read", {
            integration: "test",
            action: "threads",
          });
          assert.deepEqual(JSON.parse(result.message ?? ""), {
            threads: [{ providerSession: "s1", threadId: "thread-1", title: "Fix the login bug" }],
          });
        }),
      { installed: true, database: true },
    ),
  );

  it.live("installs a missing program with the manifest's command, then sets it up", () =>
    withHome(
      ({ commands }) =>
        Effect.gen(function* () {
          const missing = yield* until((summary) => summary.state === "missing");
          assert.deepEqual(missing.views, []);
          const integrations = yield* Integrations.Integrations;
          yield* integrations.install({ integration: "test" });
          assert.deepEqual(commands, ["fetch-it --https", "fetch-it --ssh"]);
          const summary = yield* ready;
          assert.isUndefined(summary.install);
          assert.deepEqual(summary.steps, []);
        }),
      { installed: false, needsSetup: true },
    ),
  );

  it.live("shows the steps of an integration that asks for setup", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const summary = yield* until((entry) => entry.state === "setup");
          assert.deepEqual(summary.steps, [{ id: "one", title: "One", state: "todo" }]);
          // What wants attention is not read from a program that is not set up.
          assert.deepEqual(summary.inbox, []);
        }),
      { installed: true, needsSetup: true },
    ),
  );

  it.live("reports a program that is not an integration with its last words", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const summary = yield* until((entry) => entry.state === "failed");
          assert.equal(summary.message, 'unknown command "hub"');
          assert.deepEqual(summary.views, []);
        }),
      {
        installed: true,
        program: `console.error("usage: test-program");\nconsole.error('unknown command "hub"');\nprocess.exit(1);\n`,
      },
    ),
  );
});
