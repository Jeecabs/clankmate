import type { SkillInventory } from "@t3tools/contracts/skills";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react";
import {
  duplicateTitle,
  issueText,
  problemText,
  stepSummary,
  stepText,
} from "./SkillsSettings.logic";

const inventory: SkillInventory = {
  storeDir: "~/.agents/skills",
  providers: [
    { id: "pi", label: "Pi", readsStore: true, optional: false, folder: "~/.pi/agent/skills" },
  ],
  rows: [],
  configErrors: [],
  staleDenies: 0,
};

describe("skills settings logic", () => {
  it("writes issues and steps from codes, naming the tool", () => {
    expect(
      issueText(
        {
          level: "error",
          code: "broken-link",
          text: "",
          provider: "pi",
          remedy: "fix",
          values: { path: "~/.pi/agent/skills/tdd" },
        },
        inventory,
        m,
      ),
    ).toBe("Pi has a broken link at ~/.pi/agent/skills/tdd");
    expect(stepText({ op: "trash", path: "~/.codex/skills/x" }, m)).toBe(
      "Move ~/.codex/skills/x to the trash",
    );
  });

  it("sums up a problem and a long plan in plain sentences", () => {
    expect(problemText({ kind: "loaded-twice", skills: 37, tools: ["pi"] }, "Pi", m)).toBe(
      "37 load twice in Pi",
    );
    expect(problemText({ kind: "spare-copy", skills: 1, tools: ["claude"] }, "Claude", m)).toBe(
      "1 has a spare copy in Claude",
    );
    expect(
      stepSummary(
        [
          { op: "trash", path: "~/.claude/skills/a" },
          { op: "link", path: "~/.claude/skills/a", target: "~/.agents/skills/a" },
          { op: "unlink", path: "~/.gemini/skills/a" },
          { op: "link", path: "~/.gemini/skills/a", target: "~/.agents/skills/a" },
          { op: "unlink", path: "~/.pi/agent/skills/b" },
          { op: "link", path: "~/.gemini/config/skills/b", target: "~/.agents/skills/b" },
        ],
        m,
      ),
    ).toEqual([
      "Moves 1 spare folder to the trash",
      "Removes 1 extra link",
      "Points 2 links at the shared copy",
      "Adds 1 link to the shared copy",
    ]);
    expect(duplicateTitle({ kind: "spare", skills: ["pdf"], tools: "Claude" }, m)).toBe(
      "pdf has a spare copy",
    );
    expect(duplicateTitle({ kind: "link", skills: ["pdf", "tdd"], tools: "Pi" }, m)).toBe(
      "2 skills load twice in Pi",
    );
  });
});
