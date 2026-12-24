import type {
  IntegrationAction,
  IntegrationActionField,
  IntegrationItem,
  IntegrationSummary,
  IntegrationTimelineEntry,
  IntegrationTone,
} from "@t3tools/contracts/integration";
import * as DateTime from "effect/DateTime";

/** Integrations count time in epoch milliseconds; the app's relative times read ISO strings. */
export function integrationTimestamp(at: number): string | null {
  return at > 0 ? DateTime.formatIso(DateTime.makeUnsafe(at)) : null;
}

/**
 * The integration a page shows: the one asked for, else the only one there is. With several and
 * none asked for, the page lists them instead.
 */
export function pickIntegration(
  integrations: ReadonlyArray<IntegrationSummary>,
  asked: string | undefined,
): IntegrationSummary | null {
  if (asked !== undefined) return integrations.find((entry) => entry.id === asked) ?? null;
  return integrations.length === 1 ? integrations[0]! : null;
}

export interface IntegrationItemGroup {
  /** Null for items that named no group. */
  readonly heading: string | null;
  /** The tone every item of the group shares, when they share one. */
  readonly tone: IntegrationTone | null;
  readonly items: ReadonlyArray<IntegrationItem>;
}

/** Items under their headings, in the order the integration first named each group. */
export function groupIntegrationItems(
  items: ReadonlyArray<IntegrationItem>,
): ReadonlyArray<IntegrationItemGroup> {
  const groups = new Map<string | null, Array<IntegrationItem>>();
  for (const item of items) {
    const heading = item.group ?? null;
    const members = groups.get(heading);
    if (members) members.push(item);
    else groups.set(heading, [item]);
  }
  return [...groups].map(([heading, members]) => {
    const tone = members[0]?.status?.tone ?? null;
    return {
      heading,
      tone: members.every((item) => (item.status?.tone ?? null) === tone) ? tone : null,
      items: members,
    };
  });
}

export type IntegrationTimelineBlock =
  | { readonly kind: "message"; readonly entry: IntegrationTimelineEntry }
  | { readonly kind: "events"; readonly events: ReadonlyArray<IntegrationTimelineEntry> };

/** A timeline as a conversation: what was said, and each run of events as one block. */
export function foldIntegrationTimeline(
  timeline: ReadonlyArray<IntegrationTimelineEntry>,
): ReadonlyArray<IntegrationTimelineBlock> {
  const blocks: Array<IntegrationTimelineBlock> = [];
  for (const entry of timeline) {
    if (entry.kind === "message") {
      blocks.push({ kind: "message", entry });
      continue;
    }
    const last = blocks.at(-1);
    if (last?.kind === "events") {
      blocks[blocks.length - 1] = { kind: "events", events: [...last.events, entry] };
    } else {
      blocks.push({ kind: "events", events: [entry] });
    }
  }
  return blocks;
}

/** "Bash 8, Read 4": what a run of events was made of, most frequent first. */
export function summarizeIntegrationEvents(
  events: ReadonlyArray<IntegrationTimelineEntry>,
): ReadonlyArray<{ readonly label: string; readonly count: number }> {
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.label) counts.set(event.label, (counts.get(event.label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

export interface IntegrationActionPlaces {
  /** The message box under an open item. */
  readonly reply: IntegrationAction | undefined;
  readonly starters: ReadonlyArray<IntegrationAction>;
  readonly itemButtons: ReadonlyArray<IntegrationAction>;
  readonly pageButtons: ReadonlyArray<IntegrationAction>;
  readonly setup: IntegrationAction | undefined;
  readonly remove: IntegrationAction | undefined;
  /** What clears a view, by the view's id. */
  readonly acknowledge: ReadonlyMap<string, IntegrationAction>;
}

/** Sorts an integration's actions into where each one shows. */
export function placeIntegrationActions(
  actions: ReadonlyArray<IntegrationAction>,
  /** The item-level actions the open item says apply to it; absent means all of them. */
  applicable?: ReadonlyArray<string>,
): IntegrationActionPlaces {
  const of = (kind: IntegrationAction["kind"]) => actions.filter((action) => action.kind === kind);
  const applies = (action: IntegrationAction) =>
    applicable === undefined || applicable.includes(action.id);
  const buttons = of("button");
  return {
    reply: of("reply").find(applies),
    starters: of("starter").filter(applies),
    itemButtons: buttons.filter((action) => action.onItem === true && applies(action)),
    pageButtons: buttons.filter((action) => action.onItem !== true),
    setup: of("setup")[0],
    remove: of("remove")[0],
    acknowledge: new Map(
      of("acknowledge").flatMap((action) => (action.view ? [[action.view, action] as const] : [])),
    ),
  };
}

/** Whether the setup panel has anything to show for an integration that is running. */
export function hasIntegrationSetup(summary: IntegrationSummary): boolean {
  return (
    summary.steps.length > 0 ||
    summary.actions.some((action) => action.kind === "setup" || action.kind === "remove")
  );
}

/** What an action's form starts with: a choice on its first option, a text field empty. */
export function initialIntegrationValues(
  fields: ReadonlyArray<IntegrationActionField>,
): Record<string, string> {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.type === "choice" ? (field.options?.[0]?.value ?? "") : "",
    ]),
  );
}

/** Whether every required field has an answer, so the action can be sent. */
export function integrationValuesReady(
  fields: ReadonlyArray<IntegrationActionField>,
  values: Readonly<Record<string, string>>,
): boolean {
  return fields.every(
    (field) => field.required !== true || (values[field.name] ?? "").trim().length > 0,
  );
}
