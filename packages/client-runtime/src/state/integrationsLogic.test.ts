import type { IntegrationAction, IntegrationSummary } from "@t3tools/contracts/integration";
import { describe, expect, it } from "vite-plus/test";

import {
  foldIntegrationTimeline,
  groupIntegrationItems,
  hasIntegrationSetup,
  initialIntegrationValues,
  integrationValuesReady,
  integrationTimestamp,
  pickIntegration,
  placeIntegrationActions,
  summarizeIntegrationEvents,
} from "./integrationsLogic.ts";

const summary = (id: string, patch: Partial<IntegrationSummary> = {}): IntegrationSummary => ({
  id,
  name: id,
  state: "ready",
  steps: [],
  installable: false,
  views: [],
  actions: [],
  inbox: [],
  ...patch,
});

const action = (id: string, patch: Partial<IntegrationAction>): IntegrationAction => ({
  id,
  title: id,
  kind: "button",
  scope: "operate",
  ...patch,
});

describe("pickIntegration", () => {
  it("shows the only integration without being asked", () => {
    expect(pickIntegration([summary("a")], undefined)?.id).toBe("a");
  });

  it("lists several until one is asked for", () => {
    const both = [summary("a"), summary("b")];
    expect(pickIntegration(both, undefined)).toBeNull();
    expect(pickIntegration(both, "b")?.id).toBe("b");
  });

  it("shows nothing for one that is not there", () => {
    expect(pickIntegration([summary("a")], "gone")).toBeNull();
  });
});

describe("groupIntegrationItems", () => {
  it("keeps groups in the order they first appear and items in theirs", () => {
    const groups = groupIntegrationItems([
      { ref: "1", title: "One", group: "Working", status: { label: "Working", tone: "active" } },
      { ref: "2", title: "Two", group: "Idle" },
      { ref: "3", title: "Three", group: "Working", status: { label: "Working", tone: "active" } },
    ]);
    expect(groups.map((group) => [group.heading, group.items.map((item) => item.ref)])).toEqual([
      ["Working", ["1", "3"]],
      ["Idle", ["2"]],
    ]);
    expect(groups[0]?.tone).toBe("active");
  });

  it("names no tone for a group whose items differ", () => {
    const [group] = groupIntegrationItems([
      { ref: "1", title: "One", status: { label: "Working", tone: "active" } },
      { ref: "2", title: "Two" },
    ]);
    expect(group).toMatchObject({ heading: null, tone: null });
  });
});

describe("foldIntegrationTimeline", () => {
  it("folds each run of events into one block between what was said", () => {
    const blocks = foldIntegrationTimeline([
      { kind: "message", side: "end", text: "fix it" },
      { kind: "event", label: "Read", text: "a.ts" },
      { kind: "event", label: "Bash", text: "pnpm test" },
      { kind: "message", text: "Fixed." },
      { kind: "event", label: "Read", text: "b.ts" },
    ]);
    expect(blocks.map((block) => (block.kind === "events" ? block.events.length : "said"))).toEqual(
      ["said", 2, "said", 1],
    );
  });
});

describe("summarizeIntegrationEvents", () => {
  it("counts labels, most frequent first, and skips events without one", () => {
    expect(
      summarizeIntegrationEvents([
        { kind: "event", label: "Read", text: "" },
        { kind: "event", label: "Bash", text: "" },
        { kind: "event", text: "joined" },
        { kind: "event", label: "Bash", text: "" },
      ]),
    ).toEqual([
      { label: "Bash", count: 2 },
      { label: "Read", count: 1 },
    ]);
  });
});

describe("placeIntegrationActions", () => {
  it("sorts actions into where each one shows", () => {
    const places = placeIntegrationActions([
      action("send", { kind: "reply" }),
      action("brief", { kind: "starter", scope: "read" }),
      action("mark_read", { kind: "acknowledge", view: "inbox" }),
      action("orphan", { kind: "acknowledge" }),
      action("install", { kind: "setup", scope: "manage" }),
      action("remove", { kind: "remove", scope: "manage" }),
      action("close", { onItem: true }),
      action("sync", {}),
    ]);
    expect(places.reply?.id).toBe("send");
    expect(places.starters.map((entry) => entry.id)).toEqual(["brief"]);
    expect([...places.acknowledge.keys()]).toEqual(["inbox"]);
    expect(places.setup?.id).toBe("install");
    expect(places.remove?.id).toBe("remove");
    expect(places.itemButtons.map((entry) => entry.id)).toEqual(["close"]);
    expect(places.pageButtons.map((entry) => entry.id)).toEqual(["sync"]);
  });

  it("keeps only the item actions an item says apply, and every page action", () => {
    const places = placeIntegrationActions(
      [
        action("reply", { kind: "reply" }),
        action("post", { kind: "reply" }),
        action("start", { kind: "starter" }),
        action("claim", { onItem: true }),
        action("release", { onItem: true }),
        action("sync", {}),
        action("install", { kind: "setup", scope: "manage" }),
      ],
      ["post", "release"],
    );
    expect(places.reply?.id).toBe("post");
    expect(places.starters).toEqual([]);
    expect(places.itemButtons.map((entry) => entry.id)).toEqual(["release"]);
    expect(places.pageButtons.map((entry) => entry.id)).toEqual(["sync"]);
    expect(places.setup?.id).toBe("install");
  });
});

describe("action fields", () => {
  const fields = [
    { name: "kind", label: "Kind", type: "choice", options: [{ value: "note", label: "Note" }] },
    { name: "note", label: "Note", type: "text", required: true },
  ] as const;

  it("starts a choice on its first option and waits for required text", () => {
    const values = initialIntegrationValues(fields);
    expect(values).toEqual({ kind: "note", note: "" });
    expect(integrationValuesReady(fields, values)).toBe(false);
    expect(integrationValuesReady(fields, { ...values, note: " done " })).toBe(true);
  });
});

describe("hasIntegrationSetup", () => {
  it("is true for steps or a setup action, false for neither", () => {
    expect(hasIntegrationSetup(summary("a"))).toBe(false);
    expect(
      hasIntegrationSetup(summary("a", { steps: [{ id: "s", title: "S", state: "done" }] })),
    ).toBe(true);
    expect(
      hasIntegrationSetup(summary("a", { actions: [action("remove", { kind: "remove" })] })),
    ).toBe(true);
  });
});

describe("integrationTimestamp", () => {
  it("reads epoch milliseconds and nothing from zero", () => {
    expect(integrationTimestamp(0)).toBeNull();
    expect(integrationTimestamp(1_000)).toBe("1970-01-01T00:00:01.000Z");
  });
});
