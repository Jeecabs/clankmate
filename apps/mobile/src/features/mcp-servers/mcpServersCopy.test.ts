import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { McpServersError, type McpServerRow, type McpTool } from "@t3tools/contracts/mcpServers";
import * as Cause from "effect/Cause";
import { describe, expect, it } from "vite-plus/test";

import {
  mcpCallFailureMessage,
  mcpChangeVerb,
  mcpCheckFailureMessage,
  mcpCheckLimitSeconds,
  mcpErrorMessage,
  mcpPlanLines,
  mcpRowSummary,
  mcpSummaryLabel,
  mcpToolActionLabel,
  mcpToolActions,
  mcpUndoMessage,
} from "./mcpServersCopy";

const tool = (id: McpTool["id"], label: string): McpTool => ({
  id,
  label,
  configFile: `~/${id}`,
  exists: true,
  canDisable: true,
  transports: ["stdio", "http"],
});
const stdio = { kind: "stdio", command: "npx", args: ["docs"], envKeys: [] } as const;
const row: McpServerRow = {
  name: "docs",
  builtIn: false,
  transport: stdio,
  cells: {
    claude: { state: "on", differs: false, transport: stdio, configFile: "~/.claude.json" },
    codex: { state: "off", differs: true, transport: stdio, configFile: "~/.codex/config.toml" },
    cursor: { state: "on", differs: false, transport: stdio, configFile: "~/.cursor/mcp.json" },
  },
};
const tools = [tool("claude", "Claude Code"), tool("codex", "Codex"), tool("cursor", "Cursor")];

describe("mcpChangeVerb", () => {
  it.each([
    [{ kind: "enable", name: "docs", tool: "kiro" }, "add"],
    [{ kind: "enable", name: "docs", tool: "codex" }, "turn-on"],
    [{ kind: "disable", name: "docs", tool: "claude" }, "turn-off"],
    [{ kind: "remove", name: "docs", tool: "claude" }, "remove"],
    [{ kind: "remove-everywhere", name: "docs" }, "remove-everywhere"],
  ] as const)("%o is %s", (action, verb) => {
    expect(mcpChangeVerb(row, action)).toBe(verb);
  });
});

describe("mcpRowSummary and mcpSummaryLabel", () => {
  it("counts only the shown tools", () => {
    expect(mcpRowSummary(row, tools)).toEqual({ on: 2, off: 1, differs: true });
    expect(mcpRowSummary(row, tools.slice(0, 1))).toEqual({ on: 1, off: 0, differs: false });
  });

  it.each([
    [{ on: 1, off: 0 }, "On in 1 tool"],
    [{ on: 3, off: 0 }, "On in 3 tools"],
    [{ on: 0, off: 2 }, "Off in 2 tools"],
    [{ on: 2, off: 1 }, "On in 2 tools, off in 1"],
  ])("%o reads %s", (summary, label) => {
    expect(mcpSummaryLabel(summary)).toBe(label);
  });
});

describe("mcpPlanLines", () => {
  it("lists each file the plan changes, then what it leaves out", () => {
    expect(
      mcpPlanLines(
        {
          kind: "plan",
          title: "Turn on docs for Codex",
          fingerprint: "f",
          changes: [{ tool: "codex", configFile: "~/.codex/config.toml", change: "add" }],
          notes: [
            { code: "not-copied", tool: "codex", fields: ["cwd", "type"] },
            { code: "new-file", tool: "codex" },
          ],
        },
        tools,
      ),
    ).toEqual([
      "Adds it to ~/.codex/config.toml",
      "Codex has no place for cwd, type, so they are not copied.",
      "Codex has no config file yet, so this creates it.",
    ]);
  });
});

describe("outcomes", () => {
  it("says each undo outcome", () => {
    expect(mcpUndoMessage({ kind: "undone", title: "Remove docs from Codex" })).toBe(
      "Undid Remove docs from Codex.",
    );
    expect(mcpUndoMessage({ kind: "nothing" })).toBe("There is no change to undo.");
    expect(mcpUndoMessage({ kind: "changed", title: "Remove docs from Codex" })).toMatch(
      /^Remove docs from Codex was not undone/,
    );
  });

  it("names the HTTP status a URL answered with, when there is one", () => {
    const failed = { status: "failed", tool: "claude", durationMs: 12 } as const;
    expect(mcpCheckFailureMessage({ ...failed, reason: "http-error", httpStatus: 502 })).toBe(
      "Its URL answered with HTTP 502.",
    );
    expect(mcpCheckFailureMessage({ ...failed, reason: "http-error" })).toBe(
      "Its URL could not be reached.",
    );
  });

  it("gives a command longer to answer than a URL", () => {
    expect(mcpCheckLimitSeconds(stdio)).toBe(30);
    expect(mcpCheckLimitSeconds({ kind: "http", url: "https://a.example", headerKeys: [] })).toBe(
      15,
    );
  });
});

describe("mcpErrorMessage and mcpCallFailureMessage", () => {
  it("explains the errors these calls declare and leaves the rest to the caller", () => {
    expect(
      mcpErrorMessage(
        new McpServersError({ operation: "check", reason: "not-found", server: "x" }),
      ),
    ).toBe("No MCP server named x is configured on this machine.");
    expect(mcpErrorMessage(new McpServersError({ operation: "apply", reason: "failed" }))).toBe(
      "The config files could not be read or changed.",
    );
    expect(
      mcpErrorMessage(
        new EnvironmentAuthorizationError({ message: "no", requiredScope: "providers:manage" }),
      ),
    ).toBe("This connection is not allowed to check or change MCP servers.");
    expect(mcpErrorMessage(new Error("boom"))).toBeNull();
  });

  it("says a dropped connection apart from a failed request", () => {
    expect(mcpCallFailureMessage(Cause.interrupt())).toBe(
      "The connection dropped before this finished.",
    );
    expect(mcpCallFailureMessage(Cause.fail(new Error("boom")))).toBe(
      "The environment request failed.",
    );
  });
});

describe("mcpToolActions and mcpToolActionLabel", () => {
  const http = { kind: "http", url: "https://a.example/mcp", headerKeys: [] } as const;
  const split: McpServerRow = {
    name: "docs",
    builtIn: false,
    transport: stdio,
    cells: {
      claude: { state: "on", differs: false, transport: stdio, configFile: "~/.claude.json" },
      codex: { state: "on", differs: true, transport: http, configFile: "~/.codex/config.toml" },
    },
  };
  const inventory = {
    tools: [
      tool("claude", "Claude Code"),
      tool("codex", "Codex"),
      { ...tool("kiro", "Kiro"), transports: ["http"] as const },
    ],
    rows: [split],
  };

  it("adds a missing server from each copy it can take when the copies differ", () => {
    expect(mcpToolActions(inventory, split, "kiro")).toEqual([
      { kind: "enable", name: "docs", tool: "kiro", from: "codex" },
    ]);
    expect(
      mcpToolActionLabel(inventory.tools, split, mcpToolActions(inventory, split, "kiro")[0]!),
    ).toBe("Add from Codex");
  });

  it("offers the usual changes when the tool already has it", () => {
    expect(mcpToolActions(inventory, split, "claude")).toEqual([
      { kind: "disable", name: "docs", tool: "claude" },
      { kind: "remove", name: "docs", tool: "claude" },
    ]);
    expect(
      mcpToolActionLabel(inventory.tools, split, { kind: "remove", name: "docs", tool: "claude" }),
    ).toBe("Remove");
  });
});
