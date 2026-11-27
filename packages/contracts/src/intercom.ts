import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * agent-intercom: direct messaging between the agent sessions on one machine, served by a small
 * broker outside this app. It is optional. Everything here describes what the server found on
 * its own machine, so a remote client sees the host's sessions, not its own.
 */

export const IntercomActivity = Schema.Struct({
  /** Epoch milliseconds, as the broker records them. */
  at: Schema.Number,
  text: Schema.String,
});
export type IntercomActivity = typeof IntercomActivity.Type;

/** One agent session as the broker knows it. `kind` and `status` are open: a newer broker may add values. */
export const IntercomSession = Schema.Struct({
  id: Schema.String,
  /** `claude`, `codex`, or a kind a newer broker added. */
  kind: Schema.String,
  name: Schema.String,
  /** Shortened to `~` on the server's machine. */
  cwd: Schema.String,
  branch: Schema.optionalKey(Schema.String),
  /** `idle`, `working`, `waiting` or `offline`. */
  status: Schema.String,
  /** What the agent says it is working on, else the prompt that started its latest turn. */
  doing: Schema.optionalKey(Schema.String),
  lastActivity: Schema.optionalKey(IntercomActivity),
});
export type IntercomSession = typeof IntercomSession.Type;

/** A message an agent addressed to the user that nobody has marked read yet. */
export const IntercomMessage = Schema.Struct({
  id: Schema.String,
  /** `message`, `ask` or `reply`. */
  kind: Schema.String,
  fromId: Schema.String,
  fromName: Schema.String,
  text: Schema.String,
  at: Schema.Number,
});
export type IntercomMessage = typeof IntercomMessage.Type;

export const IntercomComponentId = Schema.Literals(["cli", "claude", "codex"]);
export type IntercomComponentId = typeof IntercomComponentId.Type;

/** One installable piece: the CLI and broker, or the plugin that connects one agent tool. */
export const IntercomComponent = Schema.Struct({
  id: IntercomComponentId,
  /** Whether the tool this piece plugs into exists on the machine. Always true for the CLI. */
  available: Schema.Boolean,
  installed: Schema.Boolean,
  version: Schema.optionalKey(Schema.String),
});
export type IntercomComponent = typeof IntercomComponent.Type;

export const IntercomJobStep = Schema.Struct({
  component: IntercomComponentId,
  status: Schema.Literals(["pending", "running", "done", "failed"]),
  /** The command line that ran, for a person to repeat by hand when it fails. */
  command: Schema.optionalKey(Schema.String),
  /** The end of the command's output when it failed. */
  detail: Schema.optionalKey(Schema.String),
});
export type IntercomJobStep = typeof IntercomJobStep.Type;

/** An install or removal, running or the last one finished. */
export const IntercomJob = Schema.Struct({
  kind: Schema.Literals(["install", "remove"]),
  running: Schema.Boolean,
  steps: Schema.Array(IntercomJobStep),
});
export type IntercomJob = typeof IntercomJob.Type;

export const IntercomSnapshot = Schema.Struct({
  components: Schema.Array(IntercomComponent),
  broker: Schema.Struct({
    running: Schema.Boolean,
    version: Schema.optionalKey(Schema.String),
  }),
  sessions: Schema.Array(IntercomSession),
  /** Unread messages agents sent to the user, oldest first. */
  inbox: Schema.Array(IntercomMessage),
  /** The broker's recent activity log, oldest first. */
  activity: Schema.Array(IntercomActivity),
  job: Schema.optionalKey(IntercomJob),
});
export type IntercomSnapshot = typeof IntercomSnapshot.Type;

export const IntercomSubscribeInput = Schema.Struct({
  includeOffline: Schema.optionalKey(Schema.Boolean),
});
export type IntercomSubscribeInput = typeof IntercomSubscribeInput.Type;

const SessionRef = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

export const IntercomSessionInput = Schema.Struct({ session: SessionRef });
export type IntercomSessionInput = typeof IntercomSessionInput.Type;

export const IntercomTranscriptEntry = Schema.Struct({
  /** `user`, `assistant` or `tool`. */
  role: Schema.String,
  text: Schema.String,
  at: Schema.optionalKey(Schema.String),
});
export type IntercomTranscriptEntry = typeof IntercomTranscriptEntry.Type;

export const IntercomSessionDetail = Schema.Struct({
  session: IntercomSession,
  lastMessage: Schema.optionalKey(Schema.String),
  recent: Schema.Array(IntercomActivity),
  transcript: Schema.Array(IntercomTranscriptEntry),
  transcriptError: Schema.optionalKey(Schema.String),
  /** Intercom messages waiting for this session. */
  unread: Schema.Number,
  /** The thread in this app that runs the session, when it is one of the app's own. */
  threadId: Schema.optionalKey(ThreadId),
});
export type IntercomSessionDetail = typeof IntercomSessionDetail.Type;

export const IntercomSendInput = Schema.Struct({
  to: SessionRef,
  text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(20_000)),
});
export type IntercomSendInput = typeof IntercomSendInput.Type;

export const IntercomSendResult = Schema.Struct({
  recipientName: Schema.String,
  /** The recipient's status when the message was accepted; an offline one reads it on return. */
  recipientStatus: Schema.String,
});
export type IntercomSendResult = typeof IntercomSendResult.Type;

export const IntercomInstallInput = Schema.Struct({
  /** Empty installs everything this machine can use. */
  components: Schema.Array(IntercomComponentId),
});
export type IntercomInstallInput = typeof IntercomInstallInput.Type;

export class IntercomError extends Schema.TaggedError<IntercomError>()("IntercomError", {
  operation: Schema.Literals(["read", "send", "inbox", "install", "remove"]),
  reason: Schema.Literals(["not-installed", "not-found", "refused", "busy", "failed"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
