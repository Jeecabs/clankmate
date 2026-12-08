import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_DA_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3BrowserMode,
  t3CodeOrchestrationSections,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## T3 Code devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## T3 Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});

describe("da browser instructions", () => {
  it("leave the built-in preview text untouched unless da browser is available", () => {
    assert.deepEqual(t3CodeOrchestrationSections(true, "preview"), t3CodeOrchestrationSections());
    assert.equal(
      t3OrchestrationSystemPrompt(true, false, "preview"),
      T3_CODE_ORCHESTRATION_INSTRUCTIONS,
    );
    assert.equal(t3BrowserMode({}), "preview");
    assert.equal(t3BrowserMode({ hasBrowserTools: false }), "preview");
    assert.equal(t3BrowserMode({ hasBrowserTools: false, hasDaBrowser: true }), "da-browser");
    assert.equal(t3BrowserMode({ hasDaBrowser: true }), "both");
  });

  it("swap preview guidance for browser_* when da browser replaces it", () => {
    const sections = t3CodeOrchestrationSections(true, "da-browser").join("\n\n");
    assert.notInclude(sections, "preview_*");
    assert.include(sections, "`browser_*`");
    assert.include(t3CodeOrchestrationSections(true, "both").join("\n\n"), "`preview_*`");

    const system = t3OrchestrationSystemPrompt(true, false, "da-browser");
    assert.include(system, T3_CODE_DA_BROWSER_TOOL_INSTRUCTIONS.trim());
    assert.notInclude(system, "preview_*");
  });

  it("reach ACP agents with da browser guidance and without preview's when it replaces preview", () => {
    const prompt = t3AcpPromptWithInstructions({
      prompt: "Check the signup page.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        hasDaBrowser: true,
      },
    });
    assert.include(prompt, "## da browser");
    assert.notInclude(prompt, "## T3 Code browser");
    assert.notInclude(prompt, "`preview_*` unasked");

    const upstream = t3AcpPromptWithInstructions({
      prompt: "Check the signup page.",
      state: { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false },
    });
    assert.include(upstream, "## T3 Code browser");
    assert.notInclude(upstream, "## da browser");

    // Switching browsers mid-thread resends the instructions.
    const switched = t3AcpPromptWithInstructions({
      prompt: "Again.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        hasDaBrowser: true,
      },
      previousState: { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false },
    });
    assert.include(switched, "## da browser");
  });
});
