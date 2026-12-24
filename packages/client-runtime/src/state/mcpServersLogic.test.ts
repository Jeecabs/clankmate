import type { McpServerInventory, McpServerRow, McpTool } from "@t3tools/contracts/mcpServers";
import { describe, expect, it } from "vite-plus/test";

import {
  mcpCellActions,
  mcpCellCode,
  mcpCopySources,
  mcpServerColumns,
  mcpTransportDifferences,
  mcpTransportLabel,
} from "./mcpServersLogic.ts";

const tool = (id: McpTool["id"], patch: Partial<McpTool> = {}): McpTool => ({
  id,
  label: id,
  configFile: `~/${id}`,
  exists: true,
  canDisable: true,
  transports: ["stdio", "http"],
  ...patch,
});

const sse = { kind: "sse", url: "https://a.example/sse", headerKeys: [] } as const;
const row: McpServerRow = {
  name: "docs",
  builtIn: false,
  transport: sse,
  cells: {
    claude: { state: "on", differs: false, transport: sse, configFile: "~/.claude.json" },
    codex: { state: "off", differs: true, transport: sse, configFile: "~/.codex/config.toml" },
  },
};
const inventory: McpServerInventory = {
  tools: [
    tool("claude", { canDisable: false, transports: ["stdio", "http", "sse"] }),
    tool("codex"),
    tool("cursor", { transports: ["stdio", "http", "sse"] }),
    tool("pi", { exists: false }),
    tool("kiro", { issue: "invalid" }),
  ],
  rows: [{ name: "t3-code", builtIn: true, cells: {} }, row],
};

describe("mcpServerColumns", () => {
  it("drops tools with no file and no servers", () => {
    expect(mcpServerColumns(inventory).map((entry) => entry.id)).toEqual([
      "claude",
      "codex",
      "cursor",
      "kiro",
    ]);
  });
});

describe("mcpCellCode and mcpCellActions", () => {
  it.each([
    ["claude", "on", [{ kind: "remove", name: "docs", tool: "claude" }]],
    [
      "codex",
      "off-differs",
      [
        { kind: "enable", name: "docs", tool: "codex" },
        { kind: "remove", name: "docs", tool: "codex" },
      ],
    ],
    ["cursor", "absent", [{ kind: "enable", name: "docs", tool: "cursor" }]],
    // Pi cannot reach an SSE server, and Kiro's file is not valid.
    ["pi", "absent", []],
    ["kiro", "absent", []],
  ] as const)("%s shows %s", (id, code, actions) => {
    expect(mcpCellCode(row, id)).toBe(code);
    expect(mcpCellActions(inventory, row, id)).toEqual(actions);
  });

  it("offers nothing for the built-in server", () => {
    const builtIn = inventory.rows[0]!;
    expect(mcpCellCode(builtIn, "codex")).toBe("built-in");
    expect(mcpCellActions(inventory, builtIn, "codex")).toEqual([]);
  });
});

describe("mcpCopySources", () => {
  it("lists the tools whose copy the target can reach, only when copies differ", () => {
    const stdio = { kind: "stdio", command: "npx", args: ["pkg"], envKeys: [] } as const;
    const mixed: McpServerRow = {
      ...row,
      cells: {
        ...row.cells,
        cursor: { state: "on", differs: true, transport: stdio, configFile: "~/.cursor/mcp.json" },
      },
    };
    // Pi speaks stdio and HTTP, so only Cursor's stdio copy can be copied to it.
    expect(mcpCopySources(inventory, mixed, "pi")).toEqual(["cursor"]);
    expect(mcpCopySources(inventory, mixed, "claude")).toEqual([]);
    const same = { ...row, cells: { claude: row.cells.claude } };
    expect(mcpCopySources(inventory, same, "cursor")).toEqual([]);
  });
});

describe("mcpTransportDifferences", () => {
  const stdio = { kind: "stdio", command: "npx", args: ["pkg"], envKeys: ["A", "B"] } as const;
  it.each([
    [{ ...stdio, envKeys: ["B", "A"] }, ["hidden"]],
    [{ ...stdio, args: ["pkg@2"], envKeys: ["A"] }, ["args", "env"]],
    [{ ...stdio, command: "bunx", cwd: "~/x" }, ["command", "cwd"]],
    [sse, ["transport"]],
  ] as const)("compares %j with the usual copy", (other, expected) => {
    expect(mcpTransportDifferences(stdio, other)).toEqual(expected);
  });

  it("compares URLs and header names", () => {
    expect(mcpTransportDifferences(sse, { ...sse, headerKeys: ["Authorization"] })).toEqual([
      "headers",
    ]);
    expect(mcpTransportDifferences(sse, { ...sse, url: "https://b.example/sse" })).toEqual(["url"]);
  });
});

describe("mcpTransportLabel", () => {
  it("shows a command line or a URL", () => {
    expect(
      mcpTransportLabel({ kind: "stdio", command: "npx", args: ["-y", "pkg"], envKeys: [] }),
    ).toBe("npx -y pkg");
    expect(mcpTransportLabel(sse)).toBe("https://a.example/sse");
  });
});
