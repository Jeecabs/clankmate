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

const STATUS_ORDER: Readonly<Record<string, number>> = { working: 0, waiting: 1, idle: 2 };

/** Busy sessions first, offline ones last, by name within each so rows hold still between updates. */
export function sortIntercomSessions(
  sessions: ReadonlyArray<IntercomSession>,
): ReadonlyArray<IntercomSession> {
  const rank = (session: IntercomSession) =>
    session.status === "offline" ? 9 : (STATUS_ORDER[session.status] ?? 3);
  return sessions.toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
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
