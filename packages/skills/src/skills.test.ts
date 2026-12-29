import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { applyAction, planAction, type SkillAction } from "./actions.ts";
import { codexDeniedNames, piDeniedNames, withCodexDeny, withPiDeny } from "./configs.ts";
import { parseSource } from "./install.ts";
import { commit, undoLast } from "./journal.ts";
import { planFixAll, planSet, planShare, planToggle, type Outcome } from "./plan.ts";
import { makeContext, type Context } from "./providers.ts";
import { scan, type Inventory, type Row } from "./scan.ts";
import { parseSkillFile, skillFileIssues } from "./skillFile.ts";
import { inventoryView, outcomeView } from "./view.ts";

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) NodeFS.rmSync(home, { recursive: true, force: true });
});

function skill(dir: string, name: string, body = "body"): void {
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: Does ${name}.\n---\n${body}\n`,
  );
}

function link(at: string, target: string): void {
  NodeFS.mkdirSync(NodePath.dirname(at), { recursive: true });
  NodeFS.symlinkSync(NodePath.relative(NodePath.dirname(at), target), at);
}

/** A home shaped like a real one: a shared store plus each tool's own folders and habits. */
function fixtureHome(): Context {
  const home = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-skills-test-")),
  );
  homes.push(home);
  const store = NodePath.join(home, ".agents", "skills");
  skill(NodePath.join(store, "shared"), "shared");
  skill(NodePath.join(store, "video"), "video");
  skill(NodePath.join(store, "writing"), "writing");
  link(NodePath.join(home, ".claude", "skills", "shared"), NodePath.join(store, "shared"));
  link(NodePath.join(home, ".pi", "agent", "skills", "shared"), NodePath.join(store, "shared"));
  skill(NodePath.join(home, ".claude", "skills", "video"), "video");
  link(
    NodePath.join(home, ".gemini", "skills", "video"),
    NodePath.join(home, ".claude", "skills", "video"),
  );
  skill(NodePath.join(home, ".codex", "skills", "writing"), "writing");
  link(NodePath.join(home, ".claude", "skills", "gone"), NodePath.join(store, "gone"));
  skill(NodePath.join(home, ".claude", "skills", "mine"), "mine");
  NodeFS.writeFileSync(
    NodePath.join(home, ".codex", "config.toml"),
    'model = "gpt"\n\n[mcp_servers.x]\ncommand = "x"\n',
  );
  NodeFS.writeFileSync(
    NodePath.join(home, ".pi", "agent", "settings.json"),
    '{\n  "theme": "dark"\n}\n',
  );
  return makeContext({ home, env: {} });
}

function row(inv: Inventory, name: string): Row {
  const found = inv.rows.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`missing ${name}`);
  return found;
}

function kinds(inv: Inventory, name: string): Record<string, string> {
  return Object.fromEntries(
    inv.providers.map((provider) => [
      provider.id,
      row(inv, name).cells.get(provider.id)?.kind ?? "",
    ]),
  );
}

function applyOutcome(ctx: Context, outcome: Outcome): void {
  if (outcome.kind !== "plan") throw new Error(`expected a plan, got ${outcome.kind}`);
  commit(outcome.plan, ctx.dataDir);
}

function treeOf(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of NodeFS.readdirSync(dir).toSorted()) {
      const full = NodePath.join(dir, name);
      const rel = NodePath.relative(root, full);
      if (rel.startsWith(NodePath.join(".agents", ".t3-skills"))) continue;
      const stat = NodeFS.lstatSync(full);
      if (stat.isSymbolicLink()) out.push(`${rel} -> ${NodeFS.readlinkSync(full)}`);
      else if (stat.isDirectory()) walk(full);
      else out.push(`${rel} ${NodeFS.readFileSync(full, "utf8")}`);
    }
  };
  walk(root);
  return out;
}

describe("scan", () => {
  it("reports what each tool actually loads", () => {
    const inv = scan(fixtureHome());
    expect(kinds(inv, "shared")).toEqual({
      claude: "on",
      codex: "on",
      agy: "off",
      pi: "twice",
      gemini: "off",
    });
    expect(kinds(inv, "video")).toMatchObject({ claude: "own", codex: "on", gemini: "own" });
    expect(kinds(inv, "writing")).toMatchObject({ claude: "off", codex: "twice" });
    expect(kinds(inv, "gone")).toMatchObject({ claude: "broken" });
    expect(kinds(inv, "mine")).toMatchObject({ claude: "own", codex: "off" });
    expect(inv.providers.map((provider) => provider.id)).not.toContain("antigravity");
  });
});

describe("fix", () => {
  it("cleans every automatic problem and undo puts the tree back exactly", () => {
    const ctx = fixtureHome();
    const before = treeOf(ctx.home);
    applyOutcome(ctx, planFixAll(scan(ctx)));
    const after = scan(ctx);
    expect(kinds(after, "shared")).toMatchObject({ claude: "on", pi: "on" });
    expect(kinds(after, "video")).toMatchObject({ claude: "on", gemini: "on" });
    expect(kinds(after, "writing")).toMatchObject({ codex: "on" });
    expect(after.rows.some((candidate) => candidate.name === "gone")).toBe(false);
    expect(
      NodeFS.lstatSync(NodePath.join(ctx.home, ".claude", "skills", "video")).isSymbolicLink(),
    ).toBe(true);
    undoLast(ctx.dataDir);
    expect(treeOf(ctx.home)).toEqual(before);
  });
});

describe("toggle", () => {
  it("links tools that ignore the store and writes config for tools that read it", () => {
    const ctx = fixtureHome();
    applyOutcome(ctx, planToggle(scan(ctx), row(scan(ctx), "video"), "agy"));
    expect(
      NodeFS.readlinkSync(NodePath.join(ctx.home, ".gemini", "config", "skills", "video")),
    ).toBe("../../../.agents/skills/video");

    applyOutcome(ctx, planSet(scan(ctx), row(scan(ctx), "video"), ["codex", "pi"], false));
    let inv = scan(ctx);
    expect(kinds(inv, "video")).toMatchObject({ codex: "denied", pi: "denied" });
    expect(
      codexDeniedNames(
        NodeFS.readFileSync(NodePath.join(ctx.home, ".codex", "config.toml"), "utf8"),
      ),
    ).toEqual(new Set(["video"]));

    applyOutcome(ctx, planSet(inv, row(inv, "video"), ["codex", "pi"], true));
    inv = scan(ctx);
    expect(kinds(inv, "video")).toMatchObject({ codex: "on", pi: "on" });
    expect(NodeFS.readFileSync(NodePath.join(ctx.home, ".codex", "config.toml"), "utf8")).toBe(
      'model = "gpt"\n\n[mcp_servers.x]\ncommand = "x"\n',
    );
    expect(
      NodeFS.readFileSync(NodePath.join(ctx.home, ".pi", "agent", "settings.json"), "utf8"),
    ).toBe('{\n  "theme": "dark"\n}\n');
  });

  it("asks to share a skill that lives only in one tool's folder", () => {
    const ctx = fixtureHome();
    const inv = scan(ctx);
    expect(planToggle(inv, row(inv, "mine"), "agy").kind).toBe("needs-share");
    applyOutcome(ctx, planShare(inv, row(inv, "mine")));
    const shared = scan(ctx);
    expect(kinds(shared, "mine")).toMatchObject({ claude: "on", codex: "on", pi: "on" });
    expect(NodeFS.lstatSync(NodePath.join(ctx.storeDir, "mine")).isDirectory()).toBe(true);
  });

  it("makes the user choose when copies differ", () => {
    const ctx = fixtureHome();
    NodeFS.appendFileSync(
      NodePath.join(ctx.home, ".claude", "skills", "video", "SKILL.md"),
      "edited\n",
    );
    const inv = scan(ctx);
    expect(kinds(inv, "video")).toMatchObject({ claude: "drift", gemini: "drift" });
    const choice = planShare(inv, row(inv, "video"));
    expect(choice).toMatchObject({
      kind: "choose",
      options: [
        { id: "store", path: "~/.agents/skills/video", tools: ["codex", "pi"] },
        { id: "claude", path: "~/.claude/skills/video", tools: ["claude", "gemini"] },
      ],
    });
    applyOutcome(ctx, planShare(inv, row(inv, "video"), "claude"));
    expect(NodeFS.readFileSync(NodePath.join(ctx.storeDir, "video", "SKILL.md"), "utf8")).toContain(
      "edited",
    );
    expect(kinds(scan(ctx), "video")).toMatchObject({ claude: "on", gemini: "on" });
  });
});

describe("config files", () => {
  it("adds and removes a Codex deny without touching other tables", () => {
    const text =
      '[mcp_servers.a]\ncommand = "a"\n\n[[skills.config]]\npath = "/h/.agents/skills/old/SKILL.md"\nenabled = false\n';
    expect(codexDeniedNames(text)).toEqual(new Set(["old"]));
    const denied = withCodexDeny(text, "tdd", true);
    expect(codexDeniedNames(denied)).toEqual(new Set(["old", "tdd"]));
    expect(withCodexDeny(withCodexDeny(denied, "tdd", false), "old", false)).toBe(
      '[mcp_servers.a]\ncommand = "a"\n',
    );
  });

  it("adds and removes a Pi exclusion and refuses broken JSON", () => {
    const denied = withPiDeny(
      '{"skills":["+x"]}',
      "settings.json",
      "tdd",
      true,
      "/h/.agents/skills",
      "/h",
    );
    expect(JSON.parse(denied).skills).toEqual(["+x", "-~/.agents/skills/tdd"]);
    expect(piDeniedNames(denied, "/h/.agents/skills", "/h").names).toEqual(new Set(["tdd"]));
    expect(
      JSON.parse(withPiDeny(denied, "settings.json", "tdd", false, "/h/.agents/skills", "/h"))
        .skills,
    ).toEqual(["+x"]);
    expect(() =>
      withPiDeny("{oops", "settings.json", "tdd", true, "/h/.agents/skills", "/h"),
    ).toThrow(/not valid JSON/);
  });
});

describe("skill files and sources", () => {
  it("flags skills that Codex and Pi would skip", () => {
    expect(skillFileIssues("x", parseSkillFile("no frontmatter"))[0]?.level).toBe("error");
    expect(
      skillFileIssues("x", parseSkillFile("---\nname: x\n---\n")).map((issue) => issue.text),
    ).toContain("No description, so Codex and Pi skip it");
    expect(
      skillFileIssues("folder", parseSkillFile("---\nname: Other_Name\ndescription: d\n---\n")),
    ).toHaveLength(2);
  });

  it("understands GitHub shorthand, tree links and git URLs", () => {
    const cwd = NodeOS.tmpdir();
    expect(parseSource("anthropics/skills/skills/pdf", cwd, "/h")).toMatchObject({
      url: "https://github.com/anthropics/skills.git",
      subpath: "skills/pdf",
    });
    expect(parseSource("https://github.com/o/r/tree/dev/a/b", cwd, "/h")).toMatchObject({
      ref: "dev",
      subpath: "a/b",
    });
    expect(parseSource("git@github.com:o/r.git", cwd, "/h")).toMatchObject({
      url: "git@github.com:o/r.git",
      subpath: ".",
    });
  });
});

describe("actions and views", () => {
  it("previews, refuses a stale preview and applies a fresh one", async () => {
    const ctx = fixtureHome();
    const action = { kind: "toggle", name: "video", provider: "agy" } as const;
    const preview = outcomeView((await planAction(ctx, action, ctx.home)).outcome, ctx.home);
    if (preview.kind !== "plan") throw new Error("expected a plan");
    expect(preview.steps).toEqual([
      { op: "link", path: "~/.gemini/config/skills/video", target: "~/.agents/skills/video" },
    ]);
    expect(await applyAction(ctx, action, ctx.home, "stale")).toEqual({ kind: "changed" });
    expect(await applyAction(ctx, action, ctx.home, preview.fingerprint)).toMatchObject({
      kind: "applied",
    });
    const view = inventoryView(scan(ctx));
    expect(view.rows.find((candidate) => candidate.name === "video")?.cells.agy).toMatchObject({
      kind: "on",
      linkedAt: "~/.gemini/config/skills/video",
    });
    expect(view.lastChange?.title).toBe("Turn on video for Antigravity");
  });

  it("cleans up only the skills it is given, and turns many on for one tool", async () => {
    const ctx = fixtureHome();
    const before = treeOf(ctx.home);
    const applyMany = async (action: SkillAction) => {
      const preview = outcomeView((await planAction(ctx, action, ctx.home)).outcome, ctx.home);
      if (preview.kind !== "plan") throw new Error(`expected a plan, got ${preview.kind}`);
      expect(preview.confirm).toBe(true);
      await applyAction(ctx, action, ctx.home, preview.fingerprint);
      return preview;
    };

    await applyMany({ kind: "fix-many", names: ["shared", "shared"] });
    expect(kinds(scan(ctx), "shared")).toMatchObject({ pi: "on" });
    expect(kinds(scan(ctx), "video")).toMatchObject({ claude: "own" });

    const names = ["shared", "video", "mine"];
    const turnedOn = await applyMany({ kind: "set-many", names, provider: "agy", on: true });
    expect(turnedOn.title).toBe("Turn on 2 skills for Antigravity");
    expect(turnedOn.notes).toEqual(["mine is left out because it is not in the shared folder yet"]);
    const after = scan(ctx);
    expect(names.map((name) => kinds(after, name).agy)).toEqual(["on", "on", "off"]);

    await applyMany({ kind: "set-many", names, provider: "agy", on: false });
    expect(names.map((name) => kinds(scan(ctx), name).agy)).toEqual(["off", "off", "off"]);
    for (let change = 0; change < 3; change += 1) undoLast(ctx.dataDir);
    expect(treeOf(ctx.home).filter((line) => !line.startsWith(".gemini/config"))).toEqual(before);
  });

  it("describes problems with stable codes an interface can translate", () => {
    const view = inventoryView(scan(fixtureHome()));
    const codes = (name: string) =>
      view.rows.find((candidate) => candidate.name === name)?.issues.map((issue) => issue.code);
    expect(codes("gone")).toEqual(["broken-link"]);
    expect(codes("shared")).toEqual(["loaded-twice"]);
    expect(codes("mine")).toEqual(["not-in-store"]);
    expect(codes("writing")).toEqual(["own-copy-matches"]);
  });
});
