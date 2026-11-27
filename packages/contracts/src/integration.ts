import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * Integrations: programs the server runs and talks to over MCP on stdio, each declaring what it
 * offers by marking its tools with a role (reference: `docs/user/integrations.md`). Every string
 * one hands over is its own wording, never an instruction, and is clipped by the server.
 */

/** The `_meta` key on an MCP tool that carries its `IntegrationToolRole`. */
export const INTEGRATION_META_KEY = "t3/integration";

/** The notification an integration sends when anything it shows may have changed. */
export const INTEGRATION_CHANGED_NOTIFICATION = "notifications/t3/integration/changed";

/** A request an integration may send the server: which threads run these provider sessions. */
export const INTEGRATION_THREADS_REQUEST = "t3/host/threads";

export const IntegrationId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type IntegrationId = typeof IntegrationId.Type;

/** A view or action is named by the MCP tool behind it. */
const ToolName = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(64));

/** An item's id within its integration. Opaque to the app. */
const ItemRef = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** How loudly a status reads: busy, needs the person, quiet, or gone. */
export const IntegrationTone = Schema.Literals(["active", "attention", "idle", "off"]);
export type IntegrationTone = typeof IntegrationTone.Type;

export const IntegrationItemStatus = Schema.Struct({
  label: Schema.String,
  tone: IntegrationTone,
});
export type IntegrationItemStatus = typeof IntegrationItemStatus.Type;

/** A short fact under an item's title, such as a folder or a branch. */
export const IntegrationItemFact = Schema.Struct({
  text: Schema.String,
  /** `folder`, `branch`, `link`, `person` or `clock`; an unknown name draws no icon. */
  icon: Schema.optionalKey(Schema.String),
});
export type IntegrationItemFact = typeof IntegrationItemFact.Type;

/** One thing an integration knows about: an agent session, an issue, an alert, a message. */
export const IntegrationItem = Schema.Struct({
  ref: ItemRef,
  title: Schema.String,
  /** `claude`, `codex`, `person`, `bot`, `issue`, `message` or `alert`; an unknown name draws a generic mark. */
  icon: Schema.optionalKey(Schema.String),
  subtitle: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(IntegrationItemStatus),
  /** Items with the same group sit under one heading, in the order groups first appear. */
  group: Schema.optionalKey(Schema.String),
  facts: Schema.optionalKey(Schema.Array(IntegrationItemFact)),
  /** Epoch milliseconds of the item's latest activity. */
  at: Schema.optionalKey(Schema.Number),
  /** A count that wants attention, such as unread messages. */
  count: Schema.optionalKey(Schema.Number),
  /** A few words on what kind of item this is, such as "asked you". */
  note: Schema.optionalKey(Schema.String),
  /** Longer text, shown where there is room for it: the body of an inbox message. */
  body: Schema.optionalKey(Schema.String),
  /** The item to show when this one is opened, when it is not itself: a message opens its sender. */
  opens: Schema.optionalKey(ItemRef),
  /** The thread in this app the item is, when the integration found one. */
  threadId: Schema.optionalKey(ThreadId),
});
export type IntegrationItem = typeof IntegrationItem.Type;

/** What a view tool answers. A custom view puts what its page draws in `data`. */
export const IntegrationViewPage = Schema.Struct({
  items: Schema.Array(IntegrationItem),
  /** One line that sums the view up, shown above it. */
  summary: Schema.optionalKey(Schema.String),
  /** What to say when there are no items. */
  empty: Schema.optionalKey(Schema.String),
  data: Schema.optionalKey(Schema.Unknown),
});
export type IntegrationViewPage = typeof IntegrationViewPage.Type;

/**
 * One line of an item's history. A `message` is something said: on the `end` side by the person,
 * on the `start` side by the item, or by whoever `author` names. An `event` is something done, a
 * tool call or a state change; the app folds a run of them into one line.
 */
export const IntegrationTimelineEntry = Schema.Struct({
  kind: Schema.Literals(["message", "event"]),
  side: Schema.optionalKey(Schema.Literals(["start", "end"])),
  author: Schema.optionalKey(Schema.String),
  /** What an event was, in a word or two: a tool's name. */
  label: Schema.optionalKey(Schema.String),
  text: Schema.String,
  at: Schema.optionalKey(Schema.Number),
});
export type IntegrationTimelineEntry = typeof IntegrationTimelineEntry.Type;

/** What an item tool answers. */
export const IntegrationItemDetail = Schema.Struct({
  item: IntegrationItem,
  timeline: Schema.Array(IntegrationTimelineEntry),
  /** Whether the item is busy now, so its latest events are worth showing unfolded. */
  live: Schema.optionalKey(Schema.Boolean),
  /** Small print under the timeline. */
  notes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The item-level actions that apply to this item now. Absent means all of them. */
  actions: Schema.optionalKey(Schema.Array(ToolName)),
});
export type IntegrationItemDetail = typeof IntegrationItemDetail.Type;

/**
 * What a client must be allowed to do to run an action: `read` looks, `operate` does what sending
 * a prompt does, `manage` changes what is installed on the machine.
 */
export const IntegrationActionScope = Schema.Literals(["read", "operate", "manage"]);
export type IntegrationActionScope = typeof IntegrationActionScope.Type;

/**
 * Where an action shows. `reply` is a message box under an item, `starter` opens a new thread on
 * the `prompt` it answers, `acknowledge` clears a view, `setup` and `remove` are the setup
 * panel's buttons, and `button` is a plain one on an item or on the integration.
 */
export const IntegrationActionKind = Schema.Literals([
  "reply",
  "starter",
  "acknowledge",
  "setup",
  "remove",
  "button",
]);
export type IntegrationActionKind = typeof IntegrationActionKind.Type;

/** A name the app sends back as an argument, so it cannot shadow `ref` or `text`. */
const FieldName = Schema.String.check(Schema.isPattern(/^(?!(?:ref|text)$)[a-z][a-z0-9_]{0,39}$/));

/** Something an action asks the person for before it runs: a line of text or one of a few choices. */
export const IntegrationActionField = Schema.Struct({
  name: FieldName,
  label: Schema.String,
  type: Schema.Literals(["text", "choice"]),
  /** For `choice`: what can be picked. The first is the default. */
  options: Schema.optionalKey(
    Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  ),
  required: Schema.optionalKey(Schema.Boolean),
  placeholder: Schema.optionalKey(Schema.String),
  multiline: Schema.optionalKey(Schema.Boolean),
});
export type IntegrationActionField = typeof IntegrationActionField.Type;

export const IntegrationAction = Schema.Struct({
  id: ToolName,
  title: Schema.String,
  kind: IntegrationActionKind,
  scope: IntegrationActionScope,
  /** For `acknowledge`: the view it clears. */
  view: Schema.optionalKey(ToolName),
  /** For `button`: whether it sits on an item rather than on the integration. */
  onItem: Schema.optionalKey(Schema.Boolean),
  /** Asked before the action runs. */
  confirm: Schema.optionalKey(Schema.String),
  /** Small print beside the action, such as what sending does. */
  hint: Schema.optionalKey(Schema.String),
  /** What to ask the person first. Their answers go to the tool as arguments, by field name. */
  fields: Schema.optionalKey(Schema.Array(IntegrationActionField)),
});
export type IntegrationAction = typeof IntegrationAction.Type;

export const IntegrationView = Schema.Struct({
  id: ToolName,
  title: Schema.String,
  /** `list` is drawn by the app; `custom` is the integration's own page in a sandboxed frame. */
  layout: Schema.Literals(["list", "custom"]),
  /** The view of what wants the person's attention; its items mark the sidebar icon. */
  inbox: Schema.Boolean,
});
export type IntegrationView = typeof IntegrationView.Type;

/** One part of an integration's setup, such as a plugin for one agent tool. */
export const IntegrationSetupStep = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optionalKey(Schema.String),
  /** `unavailable` is a part this machine cannot use, which is not a fault. */
  state: Schema.Literals(["done", "todo", "unavailable", "queued", "running", "failed"]),
  /** A few words on the state, such as a version. */
  note: Schema.optionalKey(Schema.String),
  /** The command line that failed, for a person to repeat by hand. */
  command: Schema.optionalKey(Schema.String),
  /** The end of a failed command's output. */
  output: Schema.optionalKey(Schema.String),
});
export type IntegrationSetupStep = typeof IntegrationSetupStep.Type;

/** What a status tool answers. */
export const IntegrationStatus = Schema.Struct({
  state: Schema.Literals(["ready", "setup", "error"]),
  message: Schema.optionalKey(Schema.String),
  steps: Schema.optionalKey(Schema.Array(IntegrationSetupStep)),
});
export type IntegrationStatus = typeof IntegrationStatus.Type;

/** The `_meta` an integration puts on a tool to say what the tool is for. */
export const IntegrationToolRole = Schema.Union([
  Schema.Struct({ role: Schema.Literal("status") }),
  Schema.Struct({
    role: Schema.Literal("view"),
    title: Schema.String,
    layout: Schema.optionalKey(Schema.Literals(["list", "custom"])),
    inbox: Schema.optionalKey(Schema.Boolean),
    /** For a custom view: the MCP resource holding its HTML page. */
    page: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ role: Schema.Literal("item") }),
  Schema.Struct({
    role: Schema.Literal("action"),
    title: Schema.String,
    kind: Schema.optionalKey(IntegrationActionKind),
    scope: Schema.optionalKey(IntegrationActionScope),
    view: Schema.optionalKey(Schema.String),
    onItem: Schema.optionalKey(Schema.Boolean),
    confirm: Schema.optionalKey(Schema.String),
    hint: Schema.optionalKey(Schema.String),
    fields: Schema.optionalKey(Schema.Array(IntegrationActionField)),
  }),
]);
export type IntegrationToolRole = typeof IntegrationToolRole.Type;

/** What an action tool answers. */
export const IntegrationActionResult = Schema.Struct({
  /** A line to tell the person, such as who a message went to. */
  message: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
  /** For a `starter`: the text a new thread's composer opens with. */
  prompt: Schema.optionalKey(Schema.String),
});
export type IntegrationActionResult = typeof IntegrationActionResult.Type;

const Command = Schema.Struct({
  command: Schema.String.check(Schema.isNonEmpty()),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** The file that makes a program an integration. */
export const IntegrationManifest = Schema.Struct({
  id: IntegrationId,
  name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(300))),
  /** `radio`, `issue`, `message`, `alert` or `plug`; an unknown name draws a plug. */
  icon: Schema.optionalKey(Schema.String),
  /** The MCP server to run on stdio. */
  run: Schema.Struct({
    ...Command.fields,
    env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
  /** How to get the program when `run.command` is not on the machine; each fallback is tried in turn. */
  install: Schema.optionalKey(
    Schema.Struct({ ...Command.fields, fallbacks: Schema.optionalKey(Schema.Array(Command)) }),
  ),
});
export type IntegrationManifest = typeof IntegrationManifest.Type;

/**
 * Where an integration stands on this machine. `missing`: its program is not installed.
 * `starting`: it is being started. `failed`: it would not start or stopped answering. `setup`
 * and `ready` are what the integration itself reports.
 */
export const IntegrationState = Schema.Literals([
  "missing",
  "starting",
  "failed",
  "setup",
  "ready",
]);
export type IntegrationState = typeof IntegrationState.Type;

export const IntegrationSummary = Schema.Struct({
  id: IntegrationId,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  icon: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  state: IntegrationState,
  message: Schema.optionalKey(Schema.String),
  steps: Schema.Array(IntegrationSetupStep),
  /** Whether the app can fetch the missing program itself. */
  installable: Schema.Boolean,
  /** An install of the program, running or the last one that failed. */
  install: Schema.optionalKey(
    Schema.Struct({
      running: Schema.Boolean,
      command: Schema.optionalKey(Schema.String),
      output: Schema.optionalKey(Schema.String),
    }),
  ),
  views: Schema.Array(IntegrationView),
  actions: Schema.Array(IntegrationAction),
  /** The inbox views' items, so a badge needs no open page. */
  inbox: Schema.Array(IntegrationItem),
});
export type IntegrationSummary = typeof IntegrationSummary.Type;

export const IntegrationsSnapshot = Schema.Struct({
  integrations: Schema.Array(IntegrationSummary),
});
export type IntegrationsSnapshot = typeof IntegrationsSnapshot.Type;

export const IntegrationInput = Schema.Struct({ integration: IntegrationId });
export type IntegrationInput = typeof IntegrationInput.Type;

export const IntegrationViewInput = Schema.Struct({ integration: IntegrationId, view: ToolName });
export type IntegrationViewInput = typeof IntegrationViewInput.Type;

export const IntegrationItemInput = Schema.Struct({ integration: IntegrationId, ref: ItemRef });
export type IntegrationItemInput = typeof IntegrationItemInput.Type;

/** A custom view's HTML page. */
export const IntegrationViewFrame = Schema.Struct({ html: Schema.String });
export type IntegrationViewFrame = typeof IntegrationViewFrame.Type;

export const IntegrationRunInput = Schema.Struct({
  integration: IntegrationId,
  action: ToolName,
  ref: Schema.optionalKey(ItemRef),
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20_000))),
  /** The person's answers to the action's fields, by field name. */
  values: Schema.optionalKey(
    Schema.Record(FieldName, Schema.String.check(Schema.isMaxLength(4_000))),
  ),
});
export type IntegrationRunInput = typeof IntegrationRunInput.Type;

export class IntegrationError extends Schema.TaggedError<IntegrationError>()("IntegrationError", {
  integration: Schema.String,
  reason: Schema.Literals([
    "unknown-integration",
    "not-running",
    "unknown-tool",
    "wrong-scope",
    "refused",
    "timed-out",
    "busy",
    "failed",
  ]),
  /** The integration's own words for why it refused, clipped. */
  detail: Schema.optionalKey(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail ?? `The ${this.integration} integration could not do that (${this.reason}).`;
  }
}
