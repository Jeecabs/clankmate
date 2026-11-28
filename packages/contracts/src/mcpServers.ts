import * as Schema from "effect/Schema";

/** Agent tools whose user-level MCP server config the MCP servers page reads and changes. */
export const McpToolId = Schema.Literals([
  "claude",
  "codex",
  "cursor",
  "grok",
  "opencode",
  "antigravity",
  "kiro",
  "pi",
  "muse",
  "fx",
]);
export type McpToolId = typeof McpToolId.Type;

export const McpTransportKind = Schema.Literals(["stdio", "http", "sse"]);
export type McpTransportKind = typeof McpTransportKind.Type;

/**
 * How a server is reached, with secrets left on the server: env and headers carry key names only,
 * URLs lose userinfo and query values, and arguments that look like credentials are masked.
 */
export const McpTransport = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("stdio"),
    command: Schema.String,
    args: Schema.Array(Schema.String),
    envKeys: Schema.Array(Schema.String),
    cwd: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literals(["http", "sse"]),
    url: Schema.String,
    headerKeys: Schema.Array(Schema.String),
  }),
]);
export type McpTransport = typeof McpTransport.Type;

/** One tool's entry for one server. `differs` means its definition is not the row's usual one. */
export const McpServerCell = Schema.Struct({
  state: Schema.Literals(["on", "off"]),
  differs: Schema.Boolean,
  transport: McpTransport,
  /** The config file that holds it, shortened to `~` on the server's machine. */
  configFile: Schema.String,
});
export type McpServerCell = typeof McpServerCell.Type;

/**
 * A server, matched across tools by name. A built-in row is the server T3 Code adds to every agent
 * session it starts; no tool's config holds it, so it has no cells and cannot be changed.
 */
export const McpServerRow = Schema.Struct({
  name: Schema.String,
  builtIn: Schema.Boolean,
  /** The definition most of the tools share; absent for the built-in row. */
  transport: Schema.optionalKey(McpTransport),
  cells: Schema.Record(McpToolId, Schema.optional(McpServerCell)),
});
export type McpServerRow = typeof McpServerRow.Type;

export const McpToolIssue = Schema.Literals([
  /** The file exists but is not valid for its format, so it is shown empty and never written. */
  "invalid",
  /** The file could not be read. */
  "unreadable",
]);
export type McpToolIssue = typeof McpToolIssue.Type;

export const McpTool = Schema.Struct({
  id: McpToolId,
  label: Schema.String,
  configFile: Schema.String,
  exists: Schema.Boolean,
  /** Whether the tool can keep a server switched off without removing it, at user level. */
  canDisable: Schema.Boolean,
  /** Transports the tool can be given a server with. */
  transports: Schema.Array(McpTransportKind),
  issue: Schema.optionalKey(McpToolIssue),
});
export type McpTool = typeof McpTool.Type;

export const McpServerInventory = Schema.Struct({
  tools: Schema.Array(McpTool),
  rows: Schema.Array(McpServerRow),
  /** The change undo would reverse. */
  lastChange: Schema.optionalKey(Schema.Struct({ title: Schema.String, at: Schema.String })),
});
export type McpServerInventory = typeof McpServerInventory.Type;

const McpServerName = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

export const McpServerAction = Schema.Union([
  /** Switches it back on, or copies it in from `from` (default: the row's usual definition). */
  Schema.Struct({
    kind: Schema.Literal("enable"),
    name: McpServerName,
    tool: McpToolId,
    from: Schema.optionalKey(McpToolId),
  }),
  Schema.Struct({ kind: Schema.Literal("disable"), name: McpServerName, tool: McpToolId }),
  Schema.Struct({ kind: Schema.Literal("remove"), name: McpServerName, tool: McpToolId }),
  Schema.Struct({ kind: Schema.Literal("remove-everywhere"), name: McpServerName }),
]);
export type McpServerAction = typeof McpServerAction.Type;

export const McpServerChangeKind = Schema.Literals(["add", "enable", "disable", "remove"]);
export type McpServerChangeKind = typeof McpServerChangeKind.Type;

export const McpServerPlanNote = Schema.Struct({
  code: Schema.Literals([
    /** Settings of the source entry the target tool has no place for; `fields` names them. */
    "not-copied",
    /** The target tool's config file does not exist yet and will be created. */
    "new-file",
  ]),
  tool: McpToolId,
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type McpServerPlanNote = typeof McpServerPlanNote.Type;

export const McpServerRefusal = Schema.Literals([
  /** The target tool cannot reach a server over that transport. */
  "transport-unsupported",
  /** The tool has no user-level off switch; remove the server instead. */
  "cannot-disable",
  /** The tool's config file is not valid, so it is left alone. */
  "invalid-config",
  /** The server is written in a way this page does not edit, such as an inline TOML table. */
  "edit-by-hand",
]);
export type McpServerRefusal = typeof McpServerRefusal.Type;

/** What an action would change; a plan's fingerprint lets apply refuse one that changed meanwhile. */
export const McpServerPreview = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("noop") }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: McpServerRefusal,
    tool: McpToolId,
  }),
  Schema.Struct({
    kind: Schema.Literal("plan"),
    /** English, for logs and tools; interfaces write their own copy from the action and changes. */
    title: Schema.String,
    changes: Schema.Array(
      Schema.Struct({ tool: McpToolId, configFile: Schema.String, change: McpServerChangeKind }),
    ),
    notes: Schema.Array(McpServerPlanNote),
    fingerprint: Schema.String,
  }),
]);
export type McpServerPreview = typeof McpServerPreview.Type;

export const McpServerApplyInput = Schema.Struct({
  action: McpServerAction,
  fingerprint: Schema.String,
});
export type McpServerApplyInput = typeof McpServerApplyInput.Type;

export const McpServerApplyResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("applied"), title: Schema.String }),
  /** A config file changed since the preview; preview again. */
  Schema.Struct({ kind: Schema.Literal("changed") }),
  Schema.Struct({ kind: Schema.Literal("not-a-plan"), preview: McpServerPreview }),
]);
export type McpServerApplyResult = typeof McpServerApplyResult.Type;

export const McpServerUndoResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("undone"), title: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("nothing") }),
  /** The server was edited since that change, so undoing it would lose the edit; nothing moved. */
  Schema.Struct({ kind: Schema.Literal("changed"), title: Schema.String }),
]);
export type McpServerUndoResult = typeof McpServerUndoResult.Type;

export const McpServerCheckInput = Schema.Struct({
  name: McpServerName,
  /** Whose definition to check; defaults to the row's usual one. */
  tool: Schema.optionalKey(McpToolId),
});
export type McpServerCheckInput = typeof McpServerCheckInput.Type;

export const McpServerCheckFailure = Schema.Literals([
  "spawn-failed",
  "exited",
  "timed-out",
  "http-error",
  "protocol-error",
]);
export type McpServerCheckFailure = typeof McpServerCheckFailure.Type;

/** What a server answered when started or called the way its tool would. Secrets are scrubbed. */
export const McpServerCheckResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    tool: McpToolId,
    durationMs: Schema.Number,
    serverName: Schema.optionalKey(Schema.String),
    serverVersion: Schema.optionalKey(Schema.String),
    tools: Schema.Array(
      Schema.Struct({ name: Schema.String, description: Schema.optionalKey(Schema.String) }),
    ),
    /** More tools than the check reports. */
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("needs-sign-in"),
    tool: McpToolId,
    durationMs: Schema.Number,
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    tool: McpToolId,
    durationMs: Schema.Number,
    reason: McpServerCheckFailure,
    httpStatus: Schema.optionalKey(Schema.Number),
    /** The server's own error message, for `protocol-error`. */
    detail: Schema.optionalKey(Schema.String),
    /** The end of what a stdio server wrote to stderr. */
    stderrTail: Schema.optionalKey(Schema.String),
  }),
]);
export type McpServerCheckResult = typeof McpServerCheckResult.Type;

export class McpServersError extends Schema.TaggedError<McpServersError>()("McpServersError", {
  operation: Schema.Literals(["list", "preview", "apply", "undo", "check"]),
  reason: Schema.Literals(["not-found", "failed"]),
  /** The server asked for, for `not-found`. */
  server: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason === "not-found"
      ? `No MCP server named ${this.server ?? "that"} is configured.`
      : `MCP servers ${this.operation} failed: the config files could not be read or changed.`;
  }
}
