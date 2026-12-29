/* oxlint-disable effecttsgo/node-builtin-import -- builds a fake home of skill folders and links on disk. */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as Skills from "./Skills.ts";

function writeSkill(dir: string, name: string): void {
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: Does ${name}.\n---\nbody\n`,
  );
}

const withHome = <A, E>(run: (home: string) => Effect.Effect<A, E, Skills.Skills>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = NodeFS.realpathSync(yield* fs.makeTempDirectoryScoped({ prefix: "t3-skills-" }));
    writeSkill(NodePath.join(home, ".agents", "skills", "review"), "review");
    NodeFS.mkdirSync(NodePath.join(home, ".claude", "skills"), { recursive: true });
    NodeFS.symlinkSync(
      "../../.agents/skills/review",
      NodePath.join(home, ".claude", "skills", "review"),
    );
    return yield* run(home).pipe(
      Effect.provide(Skills.layer),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {}),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer)));

describe("Skills", () => {
  it.effect("lists, previews, applies and undoes a per-tool change", () =>
    withHome((home) =>
      Effect.gen(function* () {
        const skills = yield* Skills.Skills;
        const before = yield* skills.list;
        const row = before.rows.find((candidate) => candidate.name === "review");
        assert.deepEqual(
          [row?.cells.claude?.kind, row?.cells.codex?.kind, row?.cells.agy?.kind],
          ["on", "on", "off"],
        );

        const action = { kind: "toggle", name: "review", provider: "agy" } as const;
        const preview = yield* skills.preview(action);
        assert.strictEqual(preview.kind, "plan");
        if (preview.kind !== "plan") return;
        assert.deepEqual(preview.steps, [
          {
            op: "link",
            path: "~/.gemini/config/skills/review",
            target: "~/.agents/skills/review",
          },
        ]);

        const stale = yield* skills.apply({ action, fingerprint: "stale" });
        assert.deepEqual(stale, { kind: "changed" });
        const applied = yield* skills.apply({ action, fingerprint: preview.fingerprint });
        assert.deepEqual(applied, { kind: "applied", title: "Turn on review for Antigravity" });
        assert.isTrue(
          NodeFS.lstatSync(
            NodePath.join(home, ".gemini", "config", "skills", "review"),
          ).isSymbolicLink(),
        );

        const undone = yield* skills.undo;
        assert.deepEqual(undone, { title: "Turn on review for Antigravity" });
        const after = yield* skills.list;
        assert.strictEqual(after.rows[0]?.cells.agy?.kind, "off");
      }),
    ),
  );

  it.effect("reports a missing skill as not found", () =>
    withHome(() =>
      Effect.gen(function* () {
        const skills = yield* Skills.Skills;
        const error = yield* Effect.flip(skills.preview({ kind: "delete", name: "nope" }));
        assert.strictEqual(error.reason, "not-found");
        const file = yield* skills.readFile({ name: "review" });
        assert.strictEqual(file.path, "~/.agents/skills/review/SKILL.md");
      }),
    ),
  );
});
