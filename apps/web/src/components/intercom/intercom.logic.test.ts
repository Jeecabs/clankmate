import type { IntercomSession } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  intercomSetupState,
  intercomStatusTone,
  sortIntercomSessions,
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

describe("sortIntercomSessions", () => {
  it("puts busy sessions first, offline last, by name within a status", () => {
    const sorted = sortIntercomSessions([
      session("gone", "offline"),
      session("idle-b", "idle"),
      session("idle-a", "idle"),
      session("asking", "waiting"),
      session("busy", "working"),
    ]);
    expect(sorted.map((entry) => entry.name)).toEqual([
      "busy",
      "asking",
      "idle-a",
      "idle-b",
      "gone",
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
