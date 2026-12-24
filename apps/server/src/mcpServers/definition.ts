/**
 * One MCP server definition in a shape every tool's format maps to and from. It holds the real
 * values, secrets included, so it never leaves the server: `transportView` is the wire form.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside pure config comparison.
import * as NodeCrypto from "node:crypto";

import type { McpTransport } from "@t3tools/contracts/mcpServers";
import { tildify } from "@t3tools/skills/providers";

export type Definition =
  | {
      readonly transport: "stdio";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, string>>;
      readonly cwd?: string;
    }
  | {
      readonly transport: "http" | "sse";
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
      /** Codex and Grok read a bearer token from this environment variable. */
      readonly bearerTokenEnvVar?: string;
    };

const sortedEntries = (record: Readonly<Record<string, string>>) =>
  Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b));

/** Equal for two definitions that start the same server, whichever tool's format they came from. */
export function definitionKey(definition: Definition): string {
  const canonical =
    definition.transport === "stdio"
      ? [
          "stdio",
          definition.command,
          definition.args,
          sortedEntries(definition.env),
          definition.cwd ?? null,
        ]
      : [
          definition.transport,
          definition.url,
          sortedEntries(definition.headers),
          definition.bearerTokenEnvVar ?? null,
        ];
  return NodeCrypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

// Short words count only as a whole word, so `--path` and `--author` stay readable.
const SECRET_FLAG =
  /token|secret|password|passwd|bearer|credential|cookie|api[-_]?key|(?:^|[-_.])(?:key|pat|auth)(?:$|[-_.])/i;
const SECRET_VALUE =
  /^(sk-|sk_|ghp_|gho_|ghu_|ghs_|github_pat_|glpat-|xox[abposr]-|AKIA|ya29\.|eyJ|Bearer\s)/;
const MASK = "•••";

const looksLikeKey = (value: string) =>
  SECRET_VALUE.test(value) ||
  (value.length >= 20 && /\d/.test(value) && /[A-Za-z]/.test(value) && /^[\w-]+$/.test(value));

function redactUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.username || url.password) {
    url.username = url.username ? MASK : "";
    url.password = "";
  }
  for (const key of Array.from(url.searchParams.keys())) url.searchParams.set(key, MASK);
  // Some hosted servers put the key in the path, as in /mcp/<key>/sse.
  url.pathname = url.pathname
    .split("/")
    .map((segment) => (looksLikeKey(segment) ? MASK : segment))
    .join("/");
  return url.toString().replaceAll(encodeURIComponent(MASK), MASK);
}

function looksLikeUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

/** Masks what an argument list may carry in the clear: flag values, tokens and URL credentials. */
function redactArgs(args: ReadonlyArray<string>): ReadonlyArray<string> {
  return args.map((arg, index) => {
    if (looksLikeUrl(arg)) return redactUrl(arg);
    // `--token=x`, and `NAME=x` as `env NAME=x command` passes it.
    const assignment = /^([^=\s]+)=(.*)$/.exec(arg);
    if (assignment) {
      const [, name = "", value = ""] = assignment;
      if (SECRET_FLAG.test(name) || looksLikeKey(value)) return `${name}=${MASK}`;
      return looksLikeUrl(value) ? `${name}=${redactUrl(value)}` : arg;
    }
    const previous = args[index - 1];
    if (previous?.startsWith("-") && SECRET_FLAG.test(previous) && !arg.startsWith("-")) {
      return MASK;
    }
    return looksLikeKey(arg) ? MASK : arg;
  });
}

export function transportView(definition: Definition, home: string): McpTransport {
  if (definition.transport === "stdio") {
    return {
      kind: "stdio",
      command: tildify(definition.command, home),
      args: redactArgs(definition.args).map((arg) => tildify(arg, home)),
      envKeys: Object.keys(definition.env).toSorted(),
      ...(definition.cwd === undefined ? {} : { cwd: tildify(definition.cwd, home) }),
    };
  }
  return {
    kind: definition.transport,
    url: redactUrl(definition.url),
    headerKeys: Object.keys(definition.headers).toSorted(),
  };
}

/** Every value of a definition that may be a secret, for scrubbing what a server says back. */
export function secretValues(definition: Definition): ReadonlyArray<string> {
  const values: Array<string> = [];
  if (definition.transport === "stdio") {
    values.push(...Object.values(definition.env));
    const masked = redactArgs(definition.args);
    definition.args.forEach((arg, index) => {
      if (masked[index] === arg) return;
      values.push(arg, ...arg.split("=").slice(1));
    });
  } else {
    values.push(...Object.values(definition.headers));
    values.push(...Object.values(definition.headers).map((value) => value.replace(/^\S+\s+/, "")));
    try {
      const url = new URL(definition.url);
      values.push(url.username, url.password, ...url.searchParams.values());
      values.push(...url.pathname.split("/").filter(looksLikeKey));
    } catch {}
  }
  // Short values such as "1" or "true" would mask ordinary text.
  return [...new Set(values.filter((value) => value.length >= 6))].toSorted(
    (a, b) => b.length - a.length,
  );
}

export function scrub(text: string, secrets: ReadonlyArray<string>): string {
  let result = text;
  for (const secret of secrets) result = result.replaceAll(secret, MASK);
  return result;
}
