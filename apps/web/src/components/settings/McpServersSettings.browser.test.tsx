import {
  EnvironmentId,
  type McpServerApplyResult,
  type McpServerCheckResult,
  type McpServerInventory,
  type McpServerPreview,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { initializeI18n } from "~/i18n/initializeI18n";
import { render } from "../../../test/render";

const environmentId = EnvironmentId.make("laptop");
const stdio = {
  kind: "stdio",
  command: "npx",
  args: ["-y", "@upstash/context7-mcp"],
  envKeys: ["CONTEXT7_API_KEY"],
} as const;
const inventory: McpServerInventory = {
  tools: [
    {
      id: "claude",
      label: "Claude Code",
      configFile: "~/.claude.json",
      exists: true,
      canDisable: false,
      transports: ["stdio", "http", "sse"],
    },
    {
      id: "codex",
      label: "Codex",
      configFile: "~/.codex/config.toml",
      exists: true,
      canDisable: true,
      transports: ["stdio", "http"],
    },
    {
      id: "kiro",
      label: "Kiro",
      configFile: "~/.kiro/settings/mcp.json",
      exists: false,
      canDisable: true,
      transports: ["stdio", "http", "sse"],
    },
  ],
  rows: [
    { name: "t3-code", builtIn: true, cells: {} },
    {
      name: "context7",
      builtIn: false,
      transport: stdio,
      cells: {
        claude: { state: "on", differs: false, transport: stdio, configFile: "~/.claude.json" },
        codex: {
          state: "off",
          differs: true,
          transport: { ...stdio, args: ["-y", "@upstash/context7-mcp@1"] },
          configFile: "~/.codex/config.toml",
        },
      },
    },
  ],
};

const state = vi.hoisted(() => ({
  preview: vi.fn(),
  apply: vi.fn(),
  check: vi.fn(),
  refresh: vi.fn(),
}));

function setup() {
  initializeI18n(() => {});
  state.preview.mockReset();
  state.apply.mockReset();
  state.check.mockReset();
  state.refresh.mockReset();
}

vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => ({
    environment: {
      environmentId,
      label: "Laptop",
      connection: { phase: "connected" },
    },
  })) as never,
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: inventory,
    error: null,
    isPending: false,
    refresh: state.refresh,
  })) as never,
}));
vi.mock(import("../../state/mcpServers"), async (original) => {
  const { mcpServersEnvironment } = await original();
  const allowed = Atom.make(true);
  return {
    mcpServersEnvironment: {
      ...mcpServersEnvironment,
      preview: { ...mcpServersEnvironment.preview, run: state.preview },
      apply: {
        ...mcpServersEnvironment.apply,
        run: state.apply,
        permissionAtom: (() => allowed) as never,
      },
      check: { ...mcpServersEnvironment.check, run: state.check },
    },
  };
});

import { McpServersSettingsPanel } from "./McpServersSettings";

describe("McpServersSettingsPanel", () => {
  it("shows each server against the tools that have it and checks one in place", async () => {
    setup();
    const result: McpServerCheckResult = {
      status: "ok",
      tool: "claude",
      durationMs: 1240,
      serverName: "Context7",
      serverVersion: "1.0.3",
      tools: [
        { name: "resolve-library-id", description: "Finds the library a package name means." },
        { name: "get-library-docs" },
      ],
      truncated: false,
    };
    state.check.mockReturnValue(Effect.succeed(result));
    // Wide enough for the matrix; narrower containers list each server's tools under its name.
    const container = document.createElement("div");
    container.style.width = "960px";
    await using screen = await render(<McpServersSettingsPanel />, {
      container,
      router: "/settings/mcp-servers",
    });

    await expect
      .element(screen.getByRole("button", { name: "context7 in Claude Code: on" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "context7 in Codex: off, differs" }))
      .toBeVisible();
    await expect.element(screen.getByText("Built in")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Check context7" }));
    expect(state.check).toHaveBeenCalledWith(expect.anything(), {
      environmentId,
      input: { name: "context7" },
    });
    await expect.element(screen.getByText("Answered")).toBeVisible();
    await expect.element(screen.getByText("Context7 1.0.3")).toBeVisible();
    await expect.element(screen.getByText("resolve-library-id")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Check result for context7" }))
      .toHaveTextContent("2 tools");
    // The differing copy names what sets it apart.
    await expect.element(screen.getByText("Arguments")).toBeVisible();
  });

  it("previews a change, shows the plan, and applies it with the plan's fingerprint", async () => {
    setup();
    const plan: McpServerPreview = {
      kind: "plan",
      title: "Turn on context7 for Codex",
      changes: [{ tool: "codex", configFile: "~/.codex/config.toml", change: "enable" }],
      notes: [],
      fingerprint: "abc123",
    };
    const applied: McpServerApplyResult = { kind: "applied", title: plan.title };
    state.preview.mockReturnValue(Effect.succeed(plan));
    state.apply.mockReturnValue(Effect.succeed(applied));
    await using screen = await render(<McpServersSettingsPanel />, {
      router: "/settings/mcp-servers",
    });

    await userEvent.click(screen.getByRole("button", { name: "context7 in Codex: off, differs" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Turn on" }));
    const action = { kind: "enable", name: "context7", tool: "codex" };
    expect(state.preview).toHaveBeenCalledWith(expect.anything(), { environmentId, input: action });

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText("Turn on context7 for Codex")).toBeVisible();
    await expect.element(dialog.getByText("~/.codex/config.toml")).toBeVisible();
    expect(state.apply).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
    expect(state.apply).toHaveBeenCalledWith(expect.anything(), {
      environmentId,
      input: { action, fingerprint: "abc123" },
    });
    await expect.element(dialog).not.toBeInTheDocument();
  });
});
