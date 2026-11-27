import type { IntercomSession } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  describeIntercomAction,
  foldIntercomTranscript,
  groupIntercomSessions,
  intercomSetupState,
  intercomStatusTone,
  layoutIntercomMap,
  readIntercomActivity,
  summarizeIntercomActions,
  unreadBySender,
} from "./intercom.logic";

const session = (name: string, status: string): IntercomSession => ({
  id: name,
  kind: "claude",
  name,
  cwd: "~",
  status,
});

describe("intercomSetupState", () => {
  it("is missing until the CLI is installed, whatever plugins are", () => {
    expect(
      intercomSetupState([
        { id: "cli", available: true, installed: false },
        { id: "claude", available: true, installed: true },
      ]),
    ).toBe("missing");
  });

  it("is partial while a tool on this machine is not connected", () => {
    expect(
      intercomSetupState([
        { id: "cli", available: true, installed: true },
        { id: "claude", available: true, installed: false },
      ]),
    ).toBe("partial");
  });

  it("is ready when only tools that are not on the machine lack the plugin", () => {
    expect(
      intercomSetupState([
        { id: "cli", available: true, installed: true },
        { id: "claude", available: true, installed: true },
        { id: "codex", available: false, installed: false },
      ]),
    ).toBe("ready");
  });
});

describe("groupIntercomSessions", () => {
  it("leads with sessions waiting on the person and leaves out offline ones and empty groups", () => {
    const groups = groupIntercomSessions([
      session("gone", "offline"),
      session("idle-b", "idle"),
      session("busy", "working"),
      session("asking", "waiting"),
      session("odd", "compacting"),
    ]);
    expect(groups.map((group) => [group.id, group.sessions.map((entry) => entry.name)])).toEqual([
      ["waiting", ["asking"]],
      ["working", ["busy"]],
      ["idle", ["idle-b", "odd"]],
    ]);
  });

  it("orders quiet sessions by when they last did something", () => {
    const [idle] = groupIntercomSessions([
      { ...session("old", "idle"), lastActivity: { at: 1, text: "x" } },
      { ...session("new", "idle"), lastActivity: { at: 2, text: "x" } },
    ]);
    expect(idle?.sessions.map((entry) => entry.name)).toEqual(["new", "old"]);
  });
});

describe("readIntercomActivity", () => {
  it("sorts interleaved lines into one conversation per pair, latest first", () => {
    const traffic = readIntercomActivity([
      { at: 1, text: "a joined (claude, /x)" },
      { at: 2, text: "a → b: hello: there" },
      { at: 3, text: "user → c: hi" },
      { at: 4, text: "a left" },
      { at: 5, text: "b → a: back" },
    ]);
    expect(traffic.conversations).toEqual([
      {
        id: "a b",
        parties: ["a", "b"],
        messages: [
          { at: 2, from: "a", to: "b", text: "hello: there" },
          { at: 5, from: "b", to: "a", text: "back" },
        ],
      },
      {
        id: "c user",
        parties: ["user", "c"],
        messages: [{ at: 3, from: "user", to: "c", text: "hi" }],
      },
    ]);
    expect(traffic.presence.map((event) => event.text)).toEqual([
      "a joined (claude, /x)",
      "a left",
    ]);
  });
});

describe("layoutIntercomMap", () => {
  const { conversations } = readIntercomActivity([
    { at: 1, text: "user → idle-one: hi" },
    { at: 2, text: "gone → busy: done" },
  ]);

  it("leads with the person, then live sessions busiest first, then others who spoke", () => {
    const nodes = layoutIntercomMap(
      [session("idle-one", "idle"), session("busy", "working"), session("old", "offline")],
      conversations,
    );
    expect(nodes.map((node) => node.name)).toEqual(["user", "busy", "idle-one", "gone"]);
    expect(nodes[0]).toMatchObject({ x: 50, y: 17, side: "top" });
    expect(nodes[1]).toMatchObject({ side: "right", session: { name: "busy" } });
    expect(nodes[0]?.session).toBeUndefined();
  });

  it("drops quiet sessions that never spoke once the ring is full", () => {
    const crowd = Array.from({ length: 14 }, (_, index) => session(`quiet-${index}`, "idle"));
    const nodes = layoutIntercomMap(
      [...crowd, session("idle-one", "idle"), session("busy", "working")],
      conversations,
    );
    expect(nodes.map((node) => node.name)).toEqual(["user", "busy", "idle-one", "gone"]);
  });
});

describe("describeIntercomAction", () => {
  it("passes through a line the broker already summarised", () => {
    expect(describeIntercomAction("Bash git status --short")).toEqual({
      tool: "Bash",
      detail: "git status --short",
    });
  });

  it("reads the telling argument out of raw JSON, even when it was cut short", () => {
    expect(describeIntercomAction('Read {"file_path":"/Users/me/work/app/src/page.tsx"}')).toEqual({
      tool: "Read",
      detail: "…/src/page.tsx",
    });
    expect(describeIntercomAction('Write {"file_path":"/a/b.md","content":"# Tit…')).toEqual({
      tool: "Write",
      detail: "/a/b.md",
    });
    expect(describeIntercomAction('Skill {"skill":"frontend-design"}').detail).toBe(
      "frontend-design",
    );
  });
});

describe("foldIntercomTranscript", () => {
  it("groups each run of tool calls and drops injected blocks from prompts", () => {
    const blocks = foldIntercomTranscript([
      { role: "user", text: "<system-reminder>noise</system-reminder>fix it" },
      { role: "user", text: "<system-reminder>only noise</system-reminder>" },
      { role: "tool", text: "Bash ls" },
      { role: "tool", text: "Bash pwd" },
      { role: "assistant", text: "Done." },
    ]);
    expect(blocks).toEqual([
      { kind: "prompt", text: "fix it" },
      {
        kind: "actions",
        actions: [
          { tool: "Bash", detail: "ls" },
          { tool: "Bash", detail: "pwd" },
        ],
      },
      { kind: "reply", text: "Done." },
    ]);
  });

  it("tells a message that came over the intercom from a prompt the person typed", () => {
    expect(
      foldIntercomTranscript([
        { role: "user", text: "[intercom] Message from codex-app: tests are green" },
        {
          role: "user",
          text: '[intercom] claude-web asks, and is waiting for your answer: which port? Answer with the intercom reply tool, message_id "m_1".',
        },
        {
          role: "user",
          text: "[intercom] The user sent this from the agent-intercom CLI; answer here, not with an intercom tool: hello",
        },
      ]),
    ).toEqual([
      { kind: "intercom", from: "codex-app", text: "tests are green" },
      { kind: "intercom", from: "claude-web", text: "which port?" },
      { kind: "intercom", text: "hello" },
    ]);
  });
});

describe("summarizeIntercomActions", () => {
  it("counts tools, most used first", () => {
    expect(
      summarizeIntercomActions([
        { tool: "Read", detail: "" },
        { tool: "Bash", detail: "" },
        { tool: "Bash", detail: "" },
      ]),
    ).toEqual([
      { tool: "Bash", count: 2 },
      { tool: "Read", count: 1 },
    ]);
  });
});

describe("intercomStatusTone", () => {
  it("treats a status a newer broker added as idle", () => {
    expect(intercomStatusTone("compacting")).toBe("idle");
    expect(intercomStatusTone("offline")).toBe("off");
  });
});

describe("unreadBySender", () => {
  it("counts messages per sending session", () => {
    const message = (id: string, fromId: string) => ({
      id,
      kind: "message",
      fromId,
      fromName: fromId,
      text: "hi",
      at: 1,
    });
    expect([...unreadBySender([message("1", "a"), message("2", "b"), message("3", "a")])]).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });
});
