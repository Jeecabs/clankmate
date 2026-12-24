/**
 * Reads what an integration answered. An integration is someone else's program, so every answer
 * is read field by field: what is missing or malformed is dropped, and every string is clipped
 * before it can reach a client.
 */
import {
  INTEGRATION_META_KEY,
  IntegrationActionKind,
  IntegrationActionScope,
  IntegrationTone,
  type IntegrationAction,
  type IntegrationActionField,
  type IntegrationActionResult,
  type IntegrationItem,
  type IntegrationItemDetail,
  type IntegrationSetupStep,
  type IntegrationStatus,
  type IntegrationTimelineEntry,
  type IntegrationView,
  type IntegrationViewPage,
} from "@t3tools/contracts/integration";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

const TITLE_MAX = 200;
const SUBTITLE_MAX = 400;
const BODY_MAX = 4_000;
const TIMELINE_TEXT_MAX = 8_000;
const ITEMS_MAX = 200;
const TIMELINE_MAX = 400;
const FACTS_MAX = 4;
const STEPS_MAX = 20;
const TOOLS_MAX = 64;
const OUTPUT_MAX = 1_500;
const PROMPT_MAX = 16_000;
const FIELDS_MAX = 6;
const OPTIONS_MAX = 12;
const FIELD_NAME = /^(?!(?:ref|text)$)[a-z][a-z0-9_]{0,39}$/;
const DATA_MAX_BYTES = 256 * 1024;
const PAGE_MAX_CHARS = 1024 * 1024;

const isTone = Schema.is(IntegrationTone);
const isKind = Schema.is(IntegrationActionKind);
const isScope = Schema.is(IntegrationActionScope);
const STEP_STATES: ReadonlyArray<IntegrationSetupStep["state"]> = [
  "done",
  "todo",
  "unavailable",
  "queued",
  "running",
  "failed",
];

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;

/** An id the app sends back to the integration, so it is kept whole or not at all. */
const id = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;

const given = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { readonly [P in K]?: V };

function readItem(value: unknown): IntegrationItem | undefined {
  const row = record(value);
  const ref = id(row.ref, 200);
  const title = text(row.title, TITLE_MAX);
  if (ref === undefined || title === undefined) return undefined;
  const status = record(row.status);
  const label = text(status.label, 40);
  const facts = list(row.facts)
    .slice(0, FACTS_MAX)
    .flatMap((entry) => {
      const fact = record(entry);
      const factText = text(fact.text, TITLE_MAX);
      return factText === undefined
        ? []
        : [{ text: factText, ...given("icon", id(fact.icon, 20)) }];
    });
  const threadId = id(row.threadId, 200);
  return {
    ref,
    title,
    ...given("icon", id(row.icon, 20)),
    ...given("subtitle", text(row.subtitle, SUBTITLE_MAX)),
    ...(label !== undefined && isTone(status.tone) ? { status: { label, tone: status.tone } } : {}),
    ...given("group", text(row.group, 60)),
    ...(facts.length > 0 ? { facts } : {}),
    ...given("at", count(row.at)),
    ...given("count", count(row.count)),
    ...given("note", text(row.note, 60)),
    ...given("body", text(row.body, BODY_MAX)),
    ...given("opens", id(row.opens, 200)),
    ...(threadId === undefined ? {} : { threadId: ThreadId.make(threadId) }),
  };
}

const readItems = (value: unknown): ReadonlyArray<IntegrationItem> =>
  list(value)
    .slice(0, ITEMS_MAX)
    .flatMap((entry) => readItem(entry) ?? []);

export function readViewPage(value: unknown): IntegrationViewPage {
  const page = record(value);
  // Custom data is the integration's own shape, so only its size is checked.
  const data =
    page.data !== undefined && JSON.stringify(page.data).length <= DATA_MAX_BYTES
      ? page.data
      : undefined;
  return {
    items: readItems(page.items),
    ...given("summary", text(page.summary, TITLE_MAX)),
    ...given("empty", text(page.empty, SUBTITLE_MAX)),
    ...given("data", data),
  };
}

function readTimelineEntry(value: unknown): IntegrationTimelineEntry | undefined {
  const row = record(value);
  const kind = row.kind === "event" ? "event" : row.kind === "message" ? "message" : undefined;
  // An event may be a label alone; a message needs something said.
  const body = text(row.text, TIMELINE_TEXT_MAX);
  const label = text(row.label, 60);
  if (kind === undefined || (body === undefined && (kind === "message" || label === undefined))) {
    return undefined;
  }
  return {
    kind,
    text: body ?? "",
    ...(row.side === "end" || row.side === "start" ? { side: row.side } : {}),
    ...given("author", text(row.author, TITLE_MAX)),
    ...given("label", label),
    ...given("at", count(row.at)),
  };
}

export function readItemDetail(value: unknown): IntegrationItemDetail | undefined {
  const detail = record(value);
  const item = readItem(detail.item);
  if (item === undefined) return undefined;
  const notes = list(detail.notes)
    .slice(0, 5)
    .flatMap((note) => text(note, SUBTITLE_MAX) ?? []);
  return {
    item,
    timeline: list(detail.timeline)
      .slice(-TIMELINE_MAX)
      .flatMap((entry) => readTimelineEntry(entry) ?? []),
    ...(detail.live === true ? { live: true } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    // An empty list is an answer too: nothing applies to this item.
    ...(Array.isArray(detail.actions)
      ? { actions: detail.actions.slice(0, TOOLS_MAX).flatMap((name) => id(name, 64) ?? []) }
      : {}),
  };
}

function readStep(value: unknown): IntegrationSetupStep | undefined {
  const row = record(value);
  const stepId = id(row.id, 64);
  const title = text(row.title, TITLE_MAX);
  const state = STEP_STATES.find((candidate) => candidate === row.state);
  if (stepId === undefined || title === undefined || state === undefined) return undefined;
  return {
    id: stepId,
    title,
    state,
    ...given("description", text(row.description, SUBTITLE_MAX)),
    ...given("note", text(row.note, TITLE_MAX)),
    ...given("command", text(row.command, SUBTITLE_MAX)),
    ...given("output", tail(row.output)),
  };
}

/** The end of a command's output, which is where it says what went wrong. */
export function tail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(-OUTPUT_MAX);
}

export function readStatus(value: unknown): IntegrationStatus {
  const status = record(value);
  const steps = list(status.steps)
    .slice(0, STEPS_MAX)
    .flatMap((entry) => readStep(entry) ?? []);
  return {
    // An answer that names no state is not a reason to hide a working integration.
    state: status.state === "setup" || status.state === "error" ? status.state : "ready",
    ...given("message", text(status.message, SUBTITLE_MAX)),
    ...(steps.length > 0 ? { steps } : {}),
  };
}

export function readActionResult(value: unknown): IntegrationActionResult {
  const result = record(value);
  return {
    ...given("message", text(result.message, TITLE_MAX)),
    ...given("detail", text(result.detail, SUBTITLE_MAX)),
    ...given("prompt", text(result.prompt, PROMPT_MAX)),
  };
}

/** What an MCP tool call came back with: its structured answer, or the words of its refusal. */
export function readToolCall(
  value: unknown,
):
  | { readonly ok: true; readonly content: unknown }
  | { readonly ok: false; readonly detail: string | undefined } {
  const result = record(value);
  if (result.isError !== true) return { ok: true, content: result.structuredContent };
  const said = list(result.content)
    .map((block) => text(record(block).text, SUBTITLE_MAX))
    .find((entry) => entry !== undefined);
  return { ok: false, detail: said };
}

/** The HTML of a custom view's page, from an MCP `resources/read` answer. */
export function readPage(value: unknown): string | undefined {
  for (const entry of list(record(value).contents)) {
    const html = record(entry).text;
    if (typeof html === "string" && html.length > 0 && html.length <= PAGE_MAX_CHARS) return html;
  }
  return undefined;
}

function readField(value: unknown): IntegrationActionField | undefined {
  const row = record(value);
  const name = typeof row.name === "string" && FIELD_NAME.test(row.name) ? row.name : undefined;
  const label = text(row.label, 60);
  if (name === undefined || label === undefined) return undefined;
  const options = list(row.options)
    .slice(0, OPTIONS_MAX)
    .flatMap((entry) => {
      const option = record(entry);
      const optionValue = id(option.value, 64);
      const optionLabel = text(option.label, 60);
      return optionValue === undefined || optionLabel === undefined
        ? []
        : [{ value: optionValue, label: optionLabel }];
    });
  // A choice with nothing to choose from could never be answered.
  if (row.type === "choice" && options.length === 0) return undefined;
  return {
    name,
    label,
    type: row.type === "choice" ? "choice" : "text",
    ...(row.type === "choice" ? { options } : {}),
    ...(row.required === true ? { required: true } : {}),
    ...given("placeholder", text(row.placeholder, TITLE_MAX)),
    ...(row.multiline === true ? { multiline: true } : {}),
  };
}

/**
 * The person's answers an action may be called with: only the fields it declared, a choice only
 * from its options, and every required one present. Otherwise, which field was at fault.
 */
export function readValues(
  fields: ReadonlyArray<IntegrationActionField>,
  values: Readonly<Record<string, string>> | undefined,
):
  | { readonly ok: true; readonly values: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly field: string } {
  const read: Record<string, string> = {};
  for (const field of fields) {
    const value = values?.[field.name]?.trim() ?? "";
    if (value.length === 0) {
      if (field.required === true) return { ok: false, field: field.label };
      continue;
    }
    if (field.type === "choice" && !field.options?.some((option) => option.value === value)) {
      return { ok: false, field: field.label };
    }
    read[field.name] = value;
  }
  return { ok: true, values: read };
}

export interface IntegrationTools {
  readonly views: ReadonlyArray<IntegrationView>;
  readonly actions: ReadonlyArray<IntegrationAction>;
  /** The page resource of each custom view, by view id. */
  readonly pages: ReadonlyMap<string, string>;
  readonly statusTool: string | undefined;
  readonly itemTool: string | undefined;
}

export const NO_TOOLS: IntegrationTools = {
  views: [],
  actions: [],
  pages: new Map(),
  statusTool: undefined,
  itemTool: undefined,
};

/** Sorts an MCP `tools/list` answer into what each marked tool is for. */
export function readTools(value: unknown): IntegrationTools {
  const views: Array<IntegrationView> = [];
  const actions: Array<IntegrationAction> = [];
  const pages = new Map<string, string>();
  let statusTool: string | undefined;
  let itemTool: string | undefined;
  for (const entry of list(record(value).tools).slice(0, TOOLS_MAX)) {
    const tool = record(entry);
    const name = id(tool.name, 64);
    const meta = record(record(tool._meta)[INTEGRATION_META_KEY]);
    if (name === undefined) continue;
    if (meta.role === "status") statusTool ??= name;
    if (meta.role === "item") itemTool ??= name;
    const title = text(meta.title, 60);
    if (title === undefined) continue;
    if (meta.role === "view") {
      const page = id(meta.page, 300);
      const custom = meta.layout === "custom" && page !== undefined;
      if (custom) pages.set(name, page);
      views.push({
        id: name,
        title,
        layout: custom ? "custom" : "list",
        inbox: meta.inbox === true,
      });
    }
    if (meta.role === "action") {
      const kind = isKind(meta.kind) ? meta.kind : "button";
      const fields = list(meta.fields)
        .slice(0, FIELDS_MAX)
        .flatMap((entry) => readField(entry) ?? []);
      // Whatever it claims, setting up and removing software needs the grant that installs it.
      const scope =
        kind === "setup" || kind === "remove"
          ? "manage"
          : isScope(meta.scope)
            ? meta.scope
            : "operate";
      actions.push({
        id: name,
        title,
        kind,
        scope,
        ...given("view", id(meta.view, 64)),
        ...(meta.onItem === true ? { onItem: true } : {}),
        ...given("confirm", text(meta.confirm, SUBTITLE_MAX)),
        ...given("hint", text(meta.hint, SUBTITLE_MAX)),
        ...(fields.length > 0 ? { fields } : {}),
      });
    }
  }
  return { views, actions, pages, statusTool, itemTool };
}
