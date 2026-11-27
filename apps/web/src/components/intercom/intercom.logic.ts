import type { IntercomComponent, IntercomSession, IntercomSnapshot } from "@t3tools/contracts";

/**
 * How far along the install is: nothing here, the broker's CLI here but an agent tool on this
 * machine not connected to it, or everything this machine can use connected.
 */
export type IntercomSetupState = "missing" | "partial" | "ready";

export function intercomSetupState(
  components: ReadonlyArray<IntercomComponent>,
): IntercomSetupState {
  const cli = components.find((component) => component.id === "cli");
  if (!cli?.installed) return "missing";
  return components.some((component) => component.available && !component.installed)
    ? "partial"
    : "ready";
}

export type IntercomStatusTone = "active" | "attention" | "idle" | "off";

export function intercomStatusTone(status: string): IntercomStatusTone {
  if (status === "working") return "active";
  if (status === "waiting") return "attention";
  return status === "offline" ? "off" : "idle";
}

/** Unread messages to the user, per sending session. */
export function unreadBySender(inbox: IntercomSnapshot["inbox"]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const message of inbox) counts.set(message.fromId, (counts.get(message.fromId) ?? 0) + 1);
  return counts;
}

/** The broker counts time in epoch milliseconds; the app's relative times read ISO strings. */
export function intercomTimestamp(at: number): string | null {
  return at > 0 ? new Date(at).toISOString() : null;
}

export type IntercomSessionGroupId = "waiting" | "working" | "idle";

export interface IntercomSessionGroup {
  readonly id: IntercomSessionGroupId;
  readonly sessions: ReadonlyArray<IntercomSession>;
}

const GROUP_ORDER: ReadonlyArray<IntercomSessionGroupId> = ["waiting", "working", "idle"];

/**
 * Live sessions by what they need from the person: the ones waiting on them, the ones busy, the
 * rest. A session that has gone offline is left out: nothing can be done with it.
 * Busy sessions sort by name because their last action changes every few seconds; quiet ones sort
 * by when they last did something, which holds still.
 */
export function groupIntercomSessions(
  sessions: ReadonlyArray<IntercomSession>,
): ReadonlyArray<IntercomSessionGroup> {
  const groupOf = (session: IntercomSession): IntercomSessionGroupId =>
    session.status === "waiting" || session.status === "working" ? session.status : "idle";
  const live = sessions.filter((session) => session.status !== "offline");
  return GROUP_ORDER.flatMap((id) => {
    const members = live.filter((session) => groupOf(session) === id);
    if (members.length === 0) return [];
    const quiet = id === "idle";
    const sorted = members.toSorted(
      (a, b) =>
        (quiet ? (b.lastActivity?.at ?? 0) - (a.lastActivity?.at ?? 0) : 0) ||
        a.name.localeCompare(b.name),
    );
    return [{ id, sessions: sorted }];
  });
}

export interface IntercomExchange {
  readonly at: number;
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

/** Everything two parties said to each other, in either direction. */
export interface IntercomConversation {
  readonly id: string;
  /** The two ends, the one that spoke first leading. */
  readonly parties: readonly [string, string];
  /** Oldest first. */
  readonly messages: ReadonlyArray<IntercomExchange>;
}

export interface IntercomTraffic {
  /** The one with the latest message first. */
  readonly conversations: ReadonlyArray<IntercomConversation>;
  /** Sessions joining, leaving and renaming, oldest first. */
  readonly presence: ReadonlyArray<{ readonly at: number; readonly text: string }>;
}

/** The name the broker gives the person in its log. */
export const INTERCOM_PERSON = "user";

const MESSAGE_LINE = /^(\S+) → (\S+): ([\s\S]*)$/;

/**
 * The broker's log sorted into who talked to whom. Its lines arrive interleaved, with far more
 * comings and goings than messages, so read in order they say nothing about any one exchange.
 */
export function readIntercomActivity(activity: IntercomSnapshot["activity"]): IntercomTraffic {
  const byPair = new Map<
    string,
    { parties: readonly [string, string]; messages: Array<IntercomExchange> }
  >();
  const presence: Array<{ readonly at: number; readonly text: string }> = [];
  for (const entry of activity) {
    const match = MESSAGE_LINE.exec(entry.text);
    if (!match) {
      presence.push(entry);
      continue;
    }
    const from = match[1]!;
    const to = match[2]!;
    const id = [from, to].toSorted().join(" ");
    const conversation = byPair.get(id) ?? { parties: [from, to] as const, messages: [] };
    conversation.messages.push({ at: entry.at, from, to, text: match[3]! });
    byPair.set(id, conversation);
  }
  const conversations = [...byPair]
    .map(([id, conversation]) => ({ id, ...conversation }))
    .toSorted((a, b) => b.messages.at(-1)!.at - a.messages.at(-1)!.at);
  return { conversations, presence };
}

export interface IntercomMapNode {
  readonly name: string;
  /** Absent for the person, and for a party that is no longer live. */
  readonly session?: IntercomSession;
  /** Percent of the map's width and height. */
  readonly x: number;
  readonly y: number;
  /** Which way the label points, away from the middle of the ring. */
  readonly side: "left" | "right" | "top" | "bottom";
}

const MAP_NODE_LIMIT = 12;
// The ring is narrower than it is tall so names fit beside it.
const MAP_RADIUS_X = 26;
const MAP_RADIUS_Y = 33;

/**
 * Where each party sits on the map: the person, then live sessions busiest first, then anyone
 * else who spoke. Past the limit, sessions that are quiet and never spoke make room.
 */
export function layoutIntercomMap(
  sessions: ReadonlyArray<IntercomSession>,
  conversations: ReadonlyArray<IntercomConversation>,
): ReadonlyArray<IntercomMapNode> {
  const live = sessions.filter((session) => session.status !== "offline");
  const find = (name: string) => live.find((session) => session.name === name);
  const spoke = new Set(conversations.flatMap((conversation) => conversation.parties));
  const names = [
    ...(spoke.has(INTERCOM_PERSON) ? [INTERCOM_PERSON] : []),
    ...groupIntercomSessions(live).flatMap((group) => group.sessions.map((s) => s.name)),
  ];
  for (const name of spoke) if (!names.includes(name)) names.push(name);
  const shown = (
    names.length <= MAP_NODE_LIMIT
      ? names
      : names.filter((name) => spoke.has(name) || find(name)?.status !== "idle")
  ).slice(0, MAP_NODE_LIMIT);
  // Two parties face each other across the width, where their names have room.
  const start = shown.length === 2 ? Math.PI : -Math.PI / 2;
  return shown.map((name, index) => {
    const angle = start + (index / shown.length) * 2 * Math.PI;
    const cos = Math.cos(angle);
    const session = name === INTERCOM_PERSON ? undefined : find(name);
    return {
      name,
      ...(session ? { session } : {}),
      x: Math.round((50 + MAP_RADIUS_X * cos) * 100) / 100,
      y: Math.round((50 + MAP_RADIUS_Y * Math.sin(angle)) * 100) / 100,
      side: cos > 0.2 ? "right" : cos < -0.2 ? "left" : Math.sin(angle) < 0 ? "top" : "bottom",
    };
  });
}

export interface IntercomAction {
  readonly tool: string;
  readonly detail: string;
}

// The argument that says what a tool call was for, in the order to prefer them.
const TELLING_ARGUMENTS = [
  "description",
  "command",
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "skill",
  "prompt",
];

function shortenPath(value: string): string {
  if (!value.startsWith("/") || /\s/.test(value)) return value;
  const parts = value.split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : value;
}

/**
 * A transcript's tool line is the tool's name and then either what the broker already summarised
 * or the call's raw JSON, often cut short. This picks the one argument worth reading.
 */
export function describeIntercomAction(line: string): IntercomAction {
  const space = line.indexOf(" ");
  if (space === -1) return { tool: line, detail: "" };
  const tool = line.slice(0, space);
  const rest = line.slice(space + 1).trim();
  if (!rest.startsWith("{")) return { tool, detail: shortenPath(rest) };
  for (const key of TELLING_ARGUMENTS) {
    // Read by pattern, not JSON.parse: the broker clips long calls mid-string.
    const match = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)`).exec(rest);
    if (!match?.[1]) continue;
    const value = match[1].replace(/\\n/g, " ").replace(/\\(.)/g, "$1");
    return { tool, detail: shortenPath(value) };
  }
  return { tool, detail: rest === "{}" ? "" : rest };
}

export type IntercomTranscriptBlock =
  | { readonly kind: "prompt" | "reply"; readonly text: string }
  /** A message that reached the session over the intercom; `from` is absent when the person sent it. */
  | { readonly kind: "intercom"; readonly from?: string; readonly text: string }
  | { readonly kind: "actions"; readonly actions: ReadonlyArray<IntercomAction> };

// The wording agent-intercom wraps a delivered message in, with line breaks already flattened.
const INTERCOM_FROM_PERSON = /^\[intercom\] The user sent this[^:]*:\s*([\s\S]*)$/;
const INTERCOM_FROM_SESSION =
  /^\[intercom\] (?:Message from (.+?)|(.+?) asks, and is waiting for your answer|(.+?) answered your question \S+):\s*([\s\S]*)$/;
const INTERCOM_REPLY_HINT = /\s*Answer with the intercom reply tool, message_id "[^"]*"\.$/;

function intercomDelivery(text: string): IntercomTranscriptBlock | undefined {
  if (!text.startsWith("[intercom]")) return undefined;
  const mine = INTERCOM_FROM_PERSON.exec(text);
  if (mine) return { kind: "intercom", text: mine[1]! };
  const theirs = INTERCOM_FROM_SESSION.exec(text);
  if (!theirs) return { kind: "intercom", text: text.slice("[intercom]".length).trim() };
  return {
    kind: "intercom",
    from: theirs[1] ?? theirs[2] ?? theirs[3]!,
    text: theirs[4]!.replace(INTERCOM_REPLY_HINT, ""),
  };
}

const INJECTED_BLOCK = /<([a-z][\w-]*)>[\s\S]*?<\/\1>/g;

/** A transcript tail as a conversation: what was asked, what was said, and each run of tool calls as one block. */
export function foldIntercomTranscript(
  transcript: ReadonlyArray<{ readonly role: string; readonly text: string }>,
): ReadonlyArray<IntercomTranscriptBlock> {
  const blocks: Array<IntercomTranscriptBlock> = [];
  for (const entry of transcript) {
    if (entry.role === "tool") {
      const action = describeIntercomAction(entry.text);
      const last = blocks.at(-1);
      if (last?.kind === "actions") {
        blocks[blocks.length - 1] = { kind: "actions", actions: [...last.actions, action] };
      } else {
        blocks.push({ kind: "actions", actions: [action] });
      }
      continue;
    }
    // A prompt can carry blocks the harness injected; they are not what the person wrote.
    const text = entry.text.replace(INJECTED_BLOCK, "").trim();
    if (text.length === 0) continue;
    const delivery = entry.role === "user" ? intercomDelivery(text) : undefined;
    blocks.push(delivery ?? { kind: entry.role === "user" ? "prompt" : "reply", text });
  }
  return blocks;
}

/** "Bash 8, Read 4": which tools a run of actions used, most used first. */
export function summarizeIntercomActions(
  actions: ReadonlyArray<IntercomAction>,
): ReadonlyArray<{ readonly tool: string; readonly count: number }> {
  const counts = new Map<string, number>();
  for (const action of actions) counts.set(action.tool, (counts.get(action.tool) ?? 0) + 1);
  return [...counts]
    .map(([tool, count]) => ({ tool, count }))
    .toSorted((a, b) => b.count - a.count);
}
