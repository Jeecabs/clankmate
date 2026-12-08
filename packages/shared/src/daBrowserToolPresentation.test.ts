import { describe, expect, it } from "@effect/vitest";

import {
  daBrowserToolTarget,
  extractDaBrowserImagePath,
  resolveDaBrowserToolId,
} from "./daBrowserToolPresentation.ts";

describe("da browser tool names", () => {
  it("recognize every provider's spelling and nothing else", () => {
    expect(resolveDaBrowserToolId("browser_open")).toBe("browser_open");
    expect(resolveDaBrowserToolId("mcp__da-browser__browser_click")).toBe("browser_click");
    expect(resolveDaBrowserToolId("mcp__plugin_da-browser_da-browser__browser_snapshot")).toBe(
      "browser_snapshot",
    );
    expect(resolveDaBrowserToolId("da-browser.browser_checkpoint")).toBe("browser_checkpoint");
    expect(resolveDaBrowserToolId("mcp__browser__browser_find")).toBe("browser_find");
    expect(resolveDaBrowserToolId("u1234-da-browser_browser_open")).toBe("browser_open");

    expect(resolveDaBrowserToolId("mcp__github__browser_open")).toBeNull();
    expect(resolveDaBrowserToolId("preview_open")).toBeNull();
    expect(resolveDaBrowserToolId("browser_unknown")).toBeNull();
    expect(resolveDaBrowserToolId(undefined)).toBeNull();
  });
});

describe("da browser row details", () => {
  it("name what a call acts on verbatim", () => {
    expect(daBrowserToolTarget("browser_open", { url: "https://example.com/docs/start?x=1" })).toBe(
      "example.com/docs/start",
    );
    expect(daBrowserToolTarget("browser_click", { ref: "e12" })).toBe("@e12");
    expect(daBrowserToolTarget("browser_find", { locator: "role", value: "Sign in" })).toBe(
      '"Sign in"',
    );
    expect(daBrowserToolTarget("browser_connect", { engine: "obscura" })).toBe("Obscura");
    expect(daBrowserToolTarget("browser_connect", {})).toBeUndefined();
    expect(daBrowserToolTarget("browser_snapshot", { url: "https://example.com" })).toBeUndefined();
  });

  it("find a checkpoint's screenshot in its result", () => {
    const output = {
      content: [
        {
          type: "text",
          text: "Checkpoint saved.\n\nFiles:\n  /tmp/da-browser/app-1a2b/checkpoint-1.png\n  /tmp/da-browser/app-1a2b/checkpoint-1.txt",
        },
        { type: "image", data: "iVBOR", mimeType: "image/png" },
      ],
    };
    expect(extractDaBrowserImagePath("mcp__da-browser__browser_checkpoint", output)).toBe(
      "/tmp/da-browser/app-1a2b/checkpoint-1.png",
    );
    expect(extractDaBrowserImagePath("mcp__da-browser__browser_open", output)).toBeNull();
    expect(extractDaBrowserImagePath("browser_checkpoint", "No files.")).toBeNull();
  });
});
