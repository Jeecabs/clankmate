import { describe, expect, it } from "vite-plus/test";

import { isEditByHand } from "./jsonConfig.ts";
import { TOOL_CONFIGS } from "./toolConfigs.ts";

const tool = (id: string) => TOOL_CONFIGS.find((config) => config.id === id)!;
const stdio = { transport: "stdio", command: "npx", args: ["-y", "pkg"], env: { K: "v" } } as const;

const refusesEdit = (edit: () => unknown) => {
  try {
    edit();
  } catch (error) {
    return isEditByHand(error);
  }
  return false;
};

describe("Codex config.toml", () => {
  const codex = tool("codex");
  const original = [
    "# my settings",
    'model = "gpt-5"',
    "",
    "# the docs server",
    "[mcp_servers.docs]",
    'command = "docs-mcp"',
    "",
    "[mcp_servers.docs.env]",
    'TOKEN = "abc"',
    "",
    "# profiles below",
    "[profiles.fast]",
    'instructions = """',
    "[mcp_servers.fake]",
    '"""',
    "",
  ].join("\n");

  it("reads tables, not headers inside strings", () => {
    expect(codex.read(original)).toEqual([
      {
        name: "docs",
        definition: { transport: "stdio", command: "docs-mcp", args: [], env: { TOKEN: "abc" } },
        enabled: true,
        extras: [],
      },
    ]);
  });

  it("adds, switches off and removes a server and leaves every other line alone", () => {
    const added = codex.put(original, "pkg", codex.encode("pkg", stdio).raw);
    expect(added).toContain('[mcp_servers.docs.env]\nTOKEN = "abc"\n\n[mcp_servers.pkg]\n');
    expect(added).toContain("# profiles below\n[profiles.fast]");
    expect(codex.read(added).map((entry) => entry.name)).toEqual(["docs", "pkg"]);

    const off = codex.setEnabled(added, "docs", false);
    expect(off).toContain('[mcp_servers.docs]\nenabled = false\ncommand = "docs-mcp"');
    expect(codex.setEnabled(off, "docs", true)).toBe(added);

    const removed = codex.put(added, "docs", undefined);
    expect(removed).not.toContain("the docs server");
    expect(removed).toContain("# profiles below");
    expect(codex.put(removed, "docs", codex.raw(added, "docs"))).toContain("# the docs server");
    expect(
      codex.put(codex.put(original, "pkg", codex.encode("pkg", stdio).raw), "pkg", undefined),
    ).toBe(original);
  });

  it("refuses servers written as inline or dotted tables", () => {
    const inline = 'mcp_servers = { docs = { command = "docs-mcp" } }\n';
    expect(codex.read(inline).map((entry) => entry.name)).toEqual(["docs"]);
    expect(refusesEdit(() => codex.put(inline, "docs", undefined))).toBe(true);
  });
});

describe("JSON formats", () => {
  it("keeps comments when Cursor's mcp.json changes", () => {
    const cursor = tool("cursor");
    const text =
      '{\n  // mine\n  "mcpServers": {\n    "a": { "url": "https://a.example" }\n  }\n}\n';
    const next = cursor.put(text, "b", cursor.encode("b", stdio).raw);
    expect(next).toContain("// mine");
    expect(cursor.read(next).map((entry) => [entry.name, entry.definition.transport])).toEqual([
      ["a", "http"],
      ["b", "stdio"],
    ]);
  });

  it("reads OpenCode 1 and 2 entries and adds to the shape the file uses", () => {
    const opencode = tool("opencode");
    const text = JSON.stringify({
      mcp: {
        old: {
          type: "local",
          command: ["old-mcp", "--x"],
          environment: { A: "1" },
          enabled: false,
        },
        servers: { new: { type: "remote", url: "https://n.example", disabled: true } },
      },
    });
    expect(opencode.read(text).map((entry) => [entry.name, entry.enabled])).toEqual([
      ["new", false],
      ["old", false],
    ]);
    expect(opencode.read(text).find((entry) => entry.name === "old")?.definition).toEqual({
      transport: "stdio",
      command: "old-mcp",
      args: ["--x"],
      env: { A: "1" },
    });
    const next = opencode.put(text, "pkg", opencode.encode("pkg", stdio).raw);
    expect(JSON.parse(next).mcp.servers.pkg).toEqual({
      type: "local",
      command: ["npx", "-y", "pkg"],
      environment: { K: "v" },
    });
    expect(JSON.parse(opencode.setEnabled(text, "new", true)).mcp.servers.new).toEqual({
      type: "remote",
      url: "https://n.example",
    });
  });

  it("follows the key each tool reads and refuses files the tool would misread", () => {
    const fx = tool("fx");
    expect(fx.read('{ "mcp": { "a": { "command": ["a-mcp"] } } }').map((e) => e.name)).toEqual([
      "a",
    ]);
    const muse = tool("muse");
    expect(refusesEdit(() => muse.put('{ "mcp_servers": {} }', "a", {}))).toBe(true);
    const grok = tool("grok");
    const listedOff = 'disabled_mcp_servers = ["a"]\n\n[mcp_servers.a]\ncommand = "a-mcp"\n';
    expect(grok.read(listedOff)[0]?.enabled).toBe(false);
    expect(refusesEdit(() => grok.setEnabled(listedOff, "a", true))).toBe(true);
  });

  it("notes what a target tool has no place for", () => {
    expect(tool("claude").encode("a", { ...stdio, cwd: "/w" }).dropped).toEqual(["cwd"]);
    expect(
      tool("cursor").encode("a", {
        transport: "http",
        url: "https://a.example",
        headers: {},
        bearerTokenEnvVar: "A_TOKEN",
      }),
    ).toEqual({ raw: { url: "https://a.example" }, dropped: ["bearer_token_env_var"] });
  });
});
