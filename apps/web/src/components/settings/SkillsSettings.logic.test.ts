import type { SkillInventory, SkillRow } from "@t3tools/contracts/skills";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react";
import { cellLoads, cellPlace, filterSkillRows, issueText, stepText } from "./SkillsSettings.logic";

const row = (name: string, description: string, attention: boolean): SkillRow => ({
  name,
  description,
  cells: {},
  issues: [],
  attention,
});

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
  it("filters by every search word and by attention", () => {
    const rows = [row("pdf", "Read PDF files", false), row("tdd", "Test first", true)];
    expect(filterSkillRows(rows, "read pdf", "all").map((r) => r.name)).toEqual(["pdf"]);
    expect(filterSkillRows(rows, "", "attention").map((r) => r.name)).toEqual(["tdd"]);
  });

  it("treats a cell as on only when the tool loads a copy", () => {
    expect(cellLoads(undefined)).toBe(false);
    expect(cellLoads({ kind: "broken", brokenAt: "~/x", loadsFrom: [] })).toBe(false);
    expect(cellLoads({ kind: "twice", loadsFrom: ["~/a", "~/b"] })).toBe(true);
    expect(
      cellPlace({ kind: "denied", loadsFrom: [], configFile: "~/.pi/agent/settings.json" }),
    ).toBe("~/.pi/agent/settings.json");
  });

  it("writes issues and steps from codes, naming the tool", () => {
    expect(
      issueText(
        {
          level: "warn",
          code: "loaded-twice",
          text: "",
          provider: "pi",
          remedy: "fix",
          values: { path: "~/.pi/agent/skills/tdd" },
        },
        inventory,
        m,
      ),
    ).toBe(
      "Pi already reads the shared folder, so the link at ~/.pi/agent/skills/tdd loads it twice",
    );
    expect(stepText({ op: "trash", path: "~/.codex/skills/x" }, m)).toBe(
      "Move ~/.codex/skills/x to the trash",
    );
  });
});
