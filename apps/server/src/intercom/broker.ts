// @effect-diagnostics nodeBuiltinImport:off - the agent-intercom broker speaks HTTP over a Unix socket.
import * as NodeHttp from "node:http";

import * as Schema from "effect/Schema";

import type {
  IntercomActivity,
  IntercomMessage,
  IntercomSession,
  IntercomTranscriptEntry,
} from "@t3tools/contracts";

/** The id agent-intercom's own CLI uses for the person, so both share one inbox. */
export const HUMAN_ID = "human";

/** A call the broker refused (`status` is its HTTP status) or never answered (`status` 0). */
export class BrokerCallError extends Schema.TaggedError<BrokerCallError>()(
  "IntercomBrokerCallError",
  {
    status: Schema.Number,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

const REQUEST_TIMEOUT_MS = 5_000;

/** Calls the broker and answers its status and parsed JSON body; rejects when it is down. */
export function callBroker(
  socketPath: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> {
  return new Promise((resolve, reject) => {
    const request = NodeHttp.request(
      {
        socketPath,
        path,
        method,
        headers: { "content-type": "application/json" },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (response) => {
        let raw = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (raw += chunk));
        response.on("end", () => {
          const status = response.statusCode ?? 500;
          try {
            resolve({ status, body: raw ? JSON.parse(raw) : {} });
          } catch (cause) {
            reject(cause);
          }
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("The intercom broker did not answer.")));
    request.on("error", reject);
    if (body !== undefined) request.write(JSON.stringify(body));
    request.end();
  });
}

// The broker is a separate program whose version this server does not choose, so every reply is
// read field by field and anything unexpected is dropped rather than trusted.

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function list(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function activity(value: unknown): IntercomActivity | undefined {
  const row = record(value);
  const line = text(row.text);
  return typeof row.at === "number" && line ? { at: row.at, text: clip(line, 300) } : undefined;
}

export function activities(value: unknown): ReadonlyArray<IntercomActivity> {
  return list(value).flatMap((entry) => activity(entry) ?? []);
}

function tildify(path: string, home: string): string {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

// A session's heartbeat time is left out on purpose: it changes every few seconds for every
// session, and a snapshot is only pushed to clients when it differs from the last one.
export function session(value: unknown, home: string): IntercomSession | undefined {
  const row = record(value);
  const id = text(row.id);
  const name = text(row.name);
  if (!id || !name) return undefined;
  const branch = text(row.branch);
  // A prompt can carry injected tags; the task line an agent set is already plain.
  const prompt = text(row.lastPrompt)?.replace(/<[^>]+>/g, " ");
  const doing = text(row.task) ?? (prompt ? clip(prompt, 200) : undefined);
  const lastActivity = activities(row.recent).at(-1);
  return {
    id,
    kind: text(row.kind) ?? "agent",
    name,
    cwd: tildify(text(row.cwd) ?? "", home),
    status: text(row.status) ?? "idle",
    ...(branch ? { branch } : {}),
    ...(doing ? { doing } : {}),
    ...(lastActivity ? { lastActivity } : {}),
  };
}

export function message(value: unknown): IntercomMessage | undefined {
  const row = record(value);
  const id = text(row.id);
  const body = text(row.text);
  if (!id || !body) return undefined;
  return {
    id,
    kind: text(row.kind) ?? "message",
    fromId: text(row.from) ?? "",
    fromName: text(row.fromName) ?? text(row.from) ?? "agent",
    text: body,
    at: typeof row.at === "number" ? row.at : 0,
  };
}

export function transcript(value: unknown): ReadonlyArray<IntercomTranscriptEntry> {
  return list(value).flatMap((entry) => {
    const row = record(entry);
    const body = text(row.text);
    const at = text(row.at);
    return body ? [{ role: text(row.role) ?? "assistant", text: body, ...(at ? { at } : {}) }] : [];
  });
}

export { list, record, text };
