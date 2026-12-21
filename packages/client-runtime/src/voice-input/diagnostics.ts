import * as DateTime from "effect/DateTime";

export type VoiceInputDiagnosticKind =
  | "attempt"
  | "blocked"
  | "phase"
  | "capture"
  | "stream"
  | "status"
  | "apple-speech"
  | "grant"
  | "silent-noop"
  | "no-speech"
  | "error";

export interface VoiceInputDiagnosticEvent {
  readonly at: string;
  readonly ms: number;
  readonly kind: VoiceInputDiagnosticKind;
  readonly source: string;
  readonly eventDetail: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface VoiceInputDiagnosticDump {
  readonly at: string;
  readonly reason: string;
  readonly diagnosticNote: string;
  readonly text: string;
}

export interface VoiceInputDiagnosticDumpInput {
  readonly reason: string;
  readonly diagnosticNote: string;
  readonly source: string;
  readonly error?: unknown;
  readonly context?: Readonly<Record<string, unknown>>;
}

export type VoiceInputDiagnosticSink = (dump: VoiceInputDiagnosticDump) => void;

const MAX_DIAGNOSTIC_EVENTS = 80;
const DUMP_TIMELINE_LIMIT = 40;
const MAX_ERROR_CAUSE_DEPTH = 4;

let events: VoiceInputDiagnosticEvent[] = [];
let lastDump: VoiceInputDiagnosticDump | null = null;
const sinks = new Set<VoiceInputDiagnosticSink>();
const dumpListeners = new Set<() => void>();

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function serializeVoiceDiagnosticError(
  error: unknown,
  depth = 0,
): Record<string, unknown> | string | null {
  if (error === undefined || error === null) return null;
  if (typeof error !== "object") return String(error);
  const record: Record<string, unknown> = {};
  if (error instanceof Error) {
    record.name = error.name;
    record.message = error.message;
    if (error.stack) record.stack = error.stack;
  }
  const obj = error as Record<string, unknown>;
  for (const key of [
    "_tag",
    "code",
    "reason",
    "detail",
    "status",
    "statusCode",
    "name",
    "message",
  ]) {
    const val = obj[key];
    if (val !== undefined && record[key] === undefined) {
      record[key] = typeof val === "object" && val !== null ? safeJson(val) : val;
    }
  }
  if ("cause" in obj && obj.cause !== undefined && depth < MAX_ERROR_CAUSE_DEPTH) {
    record.cause = serializeVoiceDiagnosticError(obj.cause, depth + 1);
  }
  return Object.keys(record).length > 0 ? record : safeJson(error);
}

export function recordVoiceInputDiagnostic(input: {
  readonly kind: VoiceInputDiagnosticKind;
  readonly source: string;
  readonly eventDetail: string;
  readonly data?: Readonly<Record<string, unknown>>;
}): void {
  const now = DateTime.nowUnsafe();
  const entry: VoiceInputDiagnosticEvent = {
    at: DateTime.formatIso(now),
    ms: DateTime.toEpochMillis(now),
    kind: input.kind,
    source: input.source,
    eventDetail: input.eventDetail,
    ...(input.data === undefined ? {} : { data: input.data }),
  };
  events.push(entry);
  if (events.length > MAX_DIAGNOSTIC_EVENTS) {
    events = events.slice(events.length - MAX_DIAGNOSTIC_EVENTS);
  }
}

export function formatVoiceInputDiagnosticDump(
  input: VoiceInputDiagnosticDumpInput,
): VoiceInputDiagnosticDump {
  const now = DateTime.nowUnsafe();
  const at = DateTime.formatIso(now);
  const lines: string[] = [
    `=== Clankmate Dictation Error Dump ===`,
    `Time: ${at}`,
    `Source: ${input.source}`,
    `Reason: ${input.reason}`,
    `Summary: ${input.diagnosticNote}`,
  ];

  if (input.context && Object.keys(input.context).length > 0) {
    lines.push("", "--- Context ---");
    for (const [key, value] of Object.entries(input.context)) {
      if (value === undefined) continue;
      lines.push(`${key}: ${typeof value === "string" ? value : safeJson(value)}`);
    }
  }

  const serializedError = serializeVoiceDiagnosticError(input.error);
  if (serializedError !== null) {
    lines.push("", "--- Error ---");
    lines.push(
      typeof serializedError === "string"
        ? serializedError
        : JSON.stringify(serializedError, null, 2),
    );
  }

  const recent = events.slice(-DUMP_TIMELINE_LIMIT);
  if (recent.length > 0) {
    const baseMs = recent.at(0)?.ms ?? DateTime.toEpochMillis(now);
    lines.push("", `--- Recent dictation events (${recent.length}) ---`);
    for (const event of recent) {
      const offsetMs = event.ms - baseMs;
      const suffix = event.data ? ` ${safeJson(event.data)}` : "";
      lines.push(`+${offsetMs}ms [${event.kind}] (${event.source}) ${event.eventDetail}${suffix}`);
    }
  }

  return {
    at,
    reason: input.reason,
    diagnosticNote: input.diagnosticNote,
    text: lines.join("\n"),
  };
}

export function emitVoiceInputDiagnosticDump(
  input: VoiceInputDiagnosticDumpInput,
): VoiceInputDiagnosticDump {
  recordVoiceInputDiagnostic({
    kind: input.error !== undefined ? "error" : "silent-noop",
    source: input.source,
    eventDetail: `${input.reason}: ${input.diagnosticNote}`,
    ...(input.context === undefined ? {} : { data: input.context }),
  });
  const dump = formatVoiceInputDiagnosticDump(input);
  lastDump = dump;
  for (const sink of sinks) {
    try {
      sink(dump);
    } catch {
      // Diagnostic sinks must never break dictation recovery.
    }
  }
  for (const listener of dumpListeners) {
    try {
      listener();
    } catch {}
  }
  return dump;
}

export function getLastVoiceInputDiagnosticDump(): VoiceInputDiagnosticDump | null {
  return lastDump;
}

export function getVoiceInputDiagnosticEvents(): ReadonlyArray<VoiceInputDiagnosticEvent> {
  return events;
}

export function registerVoiceInputDiagnosticSink(sink: VoiceInputDiagnosticSink): () => void {
  sinks.add(sink);
  return () => {
    sinks.delete(sink);
  };
}

export function subscribeVoiceInputDiagnosticDump(listener: () => void): () => void {
  dumpListeners.add(listener);
  return () => {
    dumpListeners.delete(listener);
  };
}

export function resetVoiceInputDiagnosticsForTests(): void {
  events = [];
  lastDump = null;
  sinks.clear();
  dumpListeners.clear();
}
