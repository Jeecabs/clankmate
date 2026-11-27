// @effect-diagnostics nodeBuiltinImport:off - runs a stand-in broker on a Unix socket in a fake home.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";
import * as Intercom from "./Intercom.ts";

interface Sent {
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

/** Answers the routes the app uses the way agent-intercom's broker does. */
function startBroker(socket: string, home: string) {
  const sent: Sent[] = [];
  const inbox = [
    {
      id: "m_1",
      kind: "message",
      from: "s1",
      fromName: "claude-api",
      to: "human",
      text: "Done.",
      at: 5,
    },
  ];
  const sessions = [
    {
      id: "s1",
      kind: "claude",
      name: "claude-api",
      cwd: NodePath.join(home, "code", "api"),
      branch: "main",
      status: "working",
      lastPrompt: "<tag>fix</tag> the login bug",
      lastMessage: "Fixed it.",
      recent: [{ at: 1, text: "Bash pnpm test" }],
      lastSeen: 10,
    },
  ];
  const server = NodeHttp.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://broker");
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const reply = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const route = `${request.method} ${url.pathname}`;
      if (route === "GET /health") return reply(200, { ok: true, pid: 1, version: "9.9.9" });
      if (route === "GET /sessions") return reply(200, { sessions });
      if (route === "GET /sessions/claude-api") {
        return reply(200, {
          session: sessions[0],
          transcript: [{ role: "user", text: "fix the login bug" }, { role: 7 }],
          unread: 2,
        });
      }
      if (route.startsWith("GET /sessions/")) return reply(404, { error: "no session matches" });
      if (route === "POST /sessions") return reply(200, { session: JSON.parse(raw) });
      if (route === "POST /messages") {
        sent.push(JSON.parse(raw));
        return reply(200, { message: { id: "m_2" }, recipient: sessions[0] });
      }
      if (route === "GET /inbox/human") {
        const messages = [...inbox];
        if (url.searchParams.get("peek") !== "1") inbox.length = 0;
        return reply(200, { messages });
      }
      if (route === "GET /log") return reply(200, { log: [{ at: 3, text: "claude-api joined" }] });
      return reply(404, { error: `no route ${route}` });
    });
  });
  return new Promise<{ readonly sent: Sent[]; readonly close: () => void }>((resolve) => {
    server.listen(socket, () => resolve({ sent, close: () => server.close() }));
  });
}

function writeExecutable(file: string): void {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
}

const withHome = <A, E>(
  run: (context: {
    readonly home: string;
    readonly commands: string[];
  }) => Effect.Effect<A, E, Intercom.Intercom>,
  options: { readonly broker: boolean; readonly offline?: boolean },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = NodeFS.realpathSync(yield* fs.makeTempDirectoryScoped({ prefix: "t3-ic-" }));
    const bin = NodePath.join(home, "bin");
    NodeFS.mkdirSync(NodePath.join(home, ".ai"), { recursive: true });
    writeExecutable(NodePath.join(bin, "claude"));
    if (options.broker) {
      writeExecutable(NodePath.join(bin, "agent-intercom"));
      yield* Effect.acquireRelease(
        Effect.promise(() => startBroker(NodePath.join(home, ".ai", "broker.sock"), home)),
        (broker) => Effect.sync(broker.close),
      );
    }
    const commands: string[] = [];
    // Stands in for npm and the claude CLI: HTTPS to GitHub fails, as on a machine with only SSH.
    const runner = Layer.succeed(ProcessRunner.ProcessRunner, {
      run: (input) =>
        Effect.sync(() => {
          const line = [input.command, ...input.args].join(" ");
          commands.push(line);
          let code = 0;
          if (line === "npm install -g github:Jeecabs/agent-intercom") code = 1;
          if (line.startsWith("npm install -g git+ssh")) {
            if (options.offline) code = 1;
            else writeExecutable(NodePath.join(bin, "agent-intercom"));
          }
          if (line === "npm uninstall -g agent-intercom") {
            NodeFS.rmSync(NodePath.join(bin, "agent-intercom"));
          }
          const plugins = NodePath.join(home, ".claude", "plugins", "installed_plugins.json");
          if (line === "claude plugin install agent-intercom@agent-intercom") {
            NodeFS.mkdirSync(NodePath.dirname(plugins), { recursive: true });
            NodeFS.writeFileSync(
              plugins,
              JSON.stringify({
                plugins: { "agent-intercom@agent-intercom": [{ version: "0.1.6" }] },
              }),
            );
          }
          if (line === "claude plugin uninstall agent-intercom@agent-intercom") {
            NodeFS.rmSync(plugins);
          }
          return {
            stdout: "",
            stderr: code === 0 ? "" : "could not read Username for 'https://github.com'",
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
      Effect.provide(Intercom.layer.pipe(Layer.provide(runner))),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {
        PATH: bin,
        AGENT_INTERCOM_HOME: NodePath.join(home, ".ai"),
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer)));

describe("Intercom", () => {
  it.effect("reads the broker's sessions, the user's inbox and activity", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const snapshot = yield* intercom.snapshot({});
          assert.deepEqual(snapshot.broker, { running: true, version: "9.9.9" });
          assert.deepEqual(snapshot.sessions, [
            {
              id: "s1",
              kind: "claude",
              name: "claude-api",
              cwd: "~/code/api",
              status: "working",
              branch: "main",
              doing: "fix the login bug",
              lastActivity: { at: 1, text: "Bash pnpm test" },
            },
          ]);
          assert.deepEqual(
            snapshot.inbox.map((message) => [message.fromName, message.text]),
            [["claude-api", "Done."]],
          );
          assert.deepEqual(snapshot.activity, [{ at: 3, text: "claude-api joined" }]);

          yield* intercom.markRead;
          assert.deepEqual((yield* intercom.snapshot({})).inbox, []);
        }),
      { broker: true },
    ),
  );

  it.effect("reads one session and drops transcript rows it cannot use", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const detail = yield* intercom.getSession({ session: "claude-api" });
          assert.strictEqual(detail.lastMessage, "Fixed it.");
          assert.strictEqual(detail.unread, 2);
          assert.deepEqual(detail.transcript, [{ role: "user", text: "fix the login bug" }]);

          const missing = yield* intercom.getSession({ session: "nobody" }).pipe(Effect.flip);
          assert.strictEqual(missing.reason, "not-found");
        }),
      { broker: true },
    ),
  );

  it.effect("sends as the user", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const result = yield* intercom.send({ to: "claude-api", text: "ship it" });
          assert.deepEqual(result, { recipientName: "claude-api", recipientStatus: "working" });
        }),
      { broker: true },
    ),
  );

  it.effect("answers plain state, not an error, when nothing is installed", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const snapshot = yield* intercom.snapshot({});
          assert.deepEqual(snapshot.broker, { running: false });
          assert.deepEqual(
            snapshot.components.map((c) => [c.id, c.available, c.installed]),
            [
              ["cli", true, false],
              ["claude", true, false],
              ["codex", false, false],
            ],
          );
          const failed = yield* intercom.send({ to: "x", text: "hi" }).pipe(Effect.flip);
          assert.strictEqual(failed.reason, "not-installed");
        }),
      { broker: false },
    ),
  );

  it.effect("installs what the machine can use, falling back to SSH, then removes it", () =>
    withHome(
      ({ commands }) =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const installed = yield* intercom.install({ components: [] });
          assert.deepEqual(installed.job, {
            kind: "install",
            running: false,
            steps: [
              { component: "cli", status: "done" },
              { component: "claude", status: "done" },
            ],
          });
          assert.deepEqual(
            installed.components.map((c) => [c.id, c.installed]),
            [
              ["cli", true],
              ["claude", true],
              ["codex", false],
            ],
          );
          assert.include(
            commands,
            "npm install -g git+ssh://git@github.com/Jeecabs/agent-intercom.git",
          );
          assert.notInclude(commands.join("\n"), "codex");

          const removed = yield* intercom.remove;
          assert.deepEqual(
            removed.components.map((c) => c.installed),
            [false, false, false],
          );
          assert.deepEqual(
            removed.job?.steps.map((step) => [step.component, step.status]),
            [
              ["claude", "done"],
              ["cli", "done"],
            ],
          );
        }),
      { broker: false },
    ),
  );

  it.effect("names the command that failed first and still installs the rest", () =>
    withHome(
      () =>
        Effect.gen(function* () {
          const intercom = yield* Intercom.Intercom;
          const result = yield* intercom.install({ components: [] });
          const [cli, claude] = result.job?.steps ?? [];
          assert.strictEqual(cli?.status, "failed");
          assert.strictEqual(cli?.command, "npm install -g github:Jeecabs/agent-intercom");
          assert.include(cli?.detail ?? "", "could not read Username");
          assert.strictEqual(claude?.status, "done");
        }),
      { broker: false, offline: true },
    ),
  );
});
