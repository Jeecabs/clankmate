import * as Schema from "effect/Schema";

/** Agent tools whose user skill folders the skills manager reads and changes. */
export const SkillToolId = Schema.Literals([
  "claude",
  "codex",
  "agy",
  "pi",
  "gemini",
  "antigravity",
]);
export type SkillToolId = typeof SkillToolId.Type;

export const SkillCellKind = Schema.Literals([
  "on",
  "own",
  "drift",
  "twice",
  "broken",
  "off",
  "denied",
]);
export type SkillCellKind = typeof SkillCellKind.Type;

export const SkillIssueCode = Schema.Literals([
  "broken-link",
  "loaded-twice",
  "own-copy-matches",
  "own-copy-differs",
  "link-elsewhere-matches",
  "link-elsewhere-differs",
  "not-in-store",
  "no-frontmatter",
  "bad-frontmatter",
  "no-description",
  "long-description",
  "no-name",
  "bad-name",
  "name-mismatch",
]);
export type SkillIssueCode = typeof SkillIssueCode.Type;

/** What one tool loads for one skill. Paths are shortened to `~` on the server's machine. */
export const SkillCell = Schema.Struct({
  kind: SkillCellKind,
  linkedAt: Schema.optionalKey(Schema.String),
  ownAt: Schema.optionalKey(Schema.String),
  linksTo: Schema.optionalKey(Schema.String),
  brokenAt: Schema.optionalKey(Schema.String),
  loadsFrom: Schema.Array(Schema.String),
  configFile: Schema.optionalKey(Schema.String),
});
export type SkillCell = typeof SkillCell.Type;

export const SkillIssue = Schema.Struct({
  level: Schema.Literals(["error", "warn", "info"]),
  code: SkillIssueCode,
  /** English, for logs and tools; interfaces write their own copy from `code` and `values`. */
  text: Schema.String,
  provider: Schema.optionalKey(SkillToolId),
  remedy: Schema.optionalKey(Schema.Literals(["fix", "share"])),
  values: Schema.Record(Schema.String, Schema.String),
});
export type SkillIssue = typeof SkillIssue.Type;

export const SkillRow = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  store: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  cells: Schema.Record(SkillToolId, Schema.optional(SkillCell)),
  issues: Schema.Array(SkillIssue),
  attention: Schema.Boolean,
  skillFile: Schema.optionalKey(Schema.String),
});
export type SkillRow = typeof SkillRow.Type;

export const SkillTool = Schema.Struct({
  id: SkillToolId,
  label: Schema.String,
  readsStore: Schema.Boolean,
  optional: Schema.Boolean,
  folder: Schema.String,
});
export type SkillTool = typeof SkillTool.Type;

export const SkillInventory = Schema.Struct({
  storeDir: Schema.String,
  providers: Schema.Array(SkillTool),
  rows: Schema.Array(SkillRow),
  configErrors: Schema.Array(Schema.String),
  staleDenies: Schema.Number,
  lastChange: Schema.optionalKey(Schema.Struct({ title: Schema.String, at: Schema.String })),
});
export type SkillInventory = typeof SkillInventory.Type;

const SkillName = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

export const SkillAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("toggle"), name: SkillName, provider: SkillToolId }),
  Schema.Struct({
    kind: Schema.Literal("set"),
    name: SkillName,
    providers: Schema.Array(SkillToolId),
    on: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-many"),
    names: Schema.Array(SkillName),
    provider: SkillToolId,
    on: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("fix"), name: SkillName }),
  Schema.Struct({ kind: Schema.Literal("fix-many"), names: Schema.Array(SkillName) }),
  Schema.Struct({ kind: Schema.Literal("fix-all") }),
  Schema.Struct({
    kind: Schema.Literal("share"),
    name: SkillName,
    prefer: Schema.optionalKey(Schema.Union([SkillToolId, Schema.Literal("store")])),
  }),
  Schema.Struct({ kind: Schema.Literal("delete"), name: SkillName }),
  Schema.Struct({ kind: Schema.Literal("create"), name: SkillName }),
  Schema.Struct({
    kind: Schema.Literal("install"),
    source: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(2000)),
    names: Schema.Array(SkillName),
    providers: Schema.Array(SkillToolId),
    link: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("update"),
    names: Schema.optionalKey(Schema.Array(SkillName)),
  }),
]);
export type SkillAction = typeof SkillAction.Type;

export const SkillStep = Schema.Union([
  Schema.Struct({ op: Schema.Literal("link"), path: Schema.String, target: Schema.String }),
  Schema.Struct({ op: Schema.Literal("unlink"), path: Schema.String }),
  Schema.Struct({ op: Schema.Literal("trash"), path: Schema.String }),
  Schema.Struct({ op: Schema.Literal("move"), from: Schema.String, to: Schema.String }),
  Schema.Struct({ op: Schema.Literal("copy"), to: Schema.String }),
  Schema.Struct({ op: Schema.Literal("write"), path: Schema.String, remove: Schema.Boolean }),
]);
export type SkillStep = typeof SkillStep.Type;

/** What an action would do; a plan's fingerprint lets apply refuse one that changed meanwhile. */
export const SkillPreview = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("noop"), message: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("needs-share"), message: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("choose"),
    title: Schema.String,
    options: Schema.Array(
      Schema.Struct({
        id: Schema.Union([SkillToolId, Schema.Literal("store")]),
        label: Schema.String,
        /** Where the version is, which tools load it, and when a file in it last changed (ISO). */
        path: Schema.optionalKey(Schema.String),
        tools: Schema.optionalKey(Schema.Array(SkillToolId)),
        editedAt: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("plan"),
    title: Schema.String,
    confirm: Schema.Boolean,
    notes: Schema.Array(Schema.String),
    steps: Schema.Array(SkillStep),
    fingerprint: Schema.String,
  }),
]);
export type SkillPreview = typeof SkillPreview.Type;

export const SkillApplyInput = Schema.Struct({
  action: SkillAction,
  fingerprint: Schema.optionalKey(Schema.String),
});
export type SkillApplyInput = typeof SkillApplyInput.Type;

export const SkillApplyResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("applied"), title: Schema.String }),
  /** The plan differs from the preview the user confirmed; preview again. */
  Schema.Struct({ kind: Schema.Literal("changed") }),
  Schema.Struct({ kind: Schema.Literal("not-a-plan"), preview: SkillPreview }),
]);
export type SkillApplyResult = typeof SkillApplyResult.Type;

export const SkillUndoResult = Schema.Struct({ title: Schema.optionalKey(Schema.String) });
export type SkillUndoResult = typeof SkillUndoResult.Type;

export const SkillSourceInput = Schema.Struct({
  source: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(2000)),
});
export type SkillSourceInput = typeof SkillSourceInput.Type;

export const SkillSourceContents = Schema.Struct({
  local: Schema.Boolean,
  skills: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.optionalKey(Schema.String),
      replaces: Schema.Boolean,
    }),
  ),
});
export type SkillSourceContents = typeof SkillSourceContents.Type;

export const SkillFileInput = Schema.Struct({ name: SkillName });
export type SkillFileInput = typeof SkillFileInput.Type;

export const SkillFile = Schema.Struct({ path: Schema.String, text: Schema.String });
export type SkillFile = typeof SkillFile.Type;

export class SkillsError extends Schema.TaggedError<SkillsError>()("SkillsError", {
  operation: Schema.Literals(["list", "read", "preview", "apply", "undo", "inspect"]),
  /** A planning refusal the user can act on, such as a name that is taken. */
  reason: Schema.Literals(["refused", "not-found", "failed"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `Skills ${this.operation} ${this.reason}: ${this.detail}`;
  }
}
