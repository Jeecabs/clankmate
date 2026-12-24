/**
 * Where each agent tool keeps its user-level MCP servers and how it writes them. Everything a
 * format needs lives behind `ToolConfig`; the evidence for each path and field is in
 * docs/user/mcp-servers.md.
 */
import type * as Path from "effect/Path";
import type { McpToolId, McpTransportKind } from "@t3tools/contracts/mcpServers";
import { expandHome } from "@t3tools/skills/providers";

import type { Definition } from "./definition.ts";
import { EditByHand, isRecord, parseJson, setJson, valueAt } from "./jsonConfig.ts";
import {
  parseToml,
  putTomlBlock,
  renderTomlBlock,
  setTomlEnabled,
  tomlBlock,
  tomlServers,
} from "./tomlConfig.ts";

export interface Entry {
  readonly name: string;
  readonly definition: Definition;
  readonly enabled: boolean;
  /** Settings this module does not translate, which a copy to another tool leaves behind. */
  readonly extras: ReadonlyArray<string>;
}

/** A server as its own file stores it: a JSON value, or the text of its TOML tables. */
export type Raw = unknown;

export interface ConfigContext {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly path: Path.Path;
}

export interface ToolConfig {
  readonly id: McpToolId;
  readonly label: string;
  readonly canDisable: boolean;
  readonly transports: ReadonlyArray<McpTransportKind>;
  /** Candidate files in order: the first that exists is read and written, else the first. */
  readonly files: (context: ConfigContext) => ReadonlyArray<string>;
  /** Throws InvalidConfig for a file its tool could not read either. */
  readonly read: (text: string) => ReadonlyArray<Entry>;
  readonly raw: (text: string, name: string) => Raw | undefined;
  /** The file with `name` set to `raw`, or removed. Throws EditByHand when it will not edit it. */
  readonly put: (text: string, name: string, raw: Raw | undefined) => string;
  readonly setEnabled: (text: string, name: string, enabled: boolean) => string;
  /** The definition in this tool's format, and what it had no place for. */
  readonly encode: (
    name: string,
    definition: Definition,
  ) => { readonly raw: Raw; readonly dropped: ReadonlyArray<string> };
}

function dirFromEnv(context: ConfigContext, key: string, fallback: string): string {
  const value = context.env[key]?.trim();
  return value ? context.path.resolve(expandHome(value, context.home)) : fallback;
}

const xdgConfig = (context: ConfigContext) =>
  dirFromEnv(context, "XDG_CONFIG_HOME", context.path.join(context.home, ".config"));

const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const stringRecord = (value: unknown): Readonly<Record<string, string>> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).flatMap(([key, item]) =>
          typeof item === "string" ? [[key, item]] : [],
        ),
      )
    : {};

const optionalString = (value: unknown) => (typeof value === "string" ? value : undefined);

interface Shape {
  /** `type` values that mean SSE; any other remote is streamable HTTP. */
  readonly sseTypes?: ReadonlyArray<string>;
  /** `type` values this module does not speak, such as websockets. */
  readonly unknownTypes?: ReadonlyArray<string>;
  readonly envKeys?: ReadonlyArray<string>;
  readonly urlKeys?: ReadonlyArray<string>;
  readonly headersKey?: string;
  readonly flag: "enabled" | "disabled";
}

const COMMON_KEYS = ["type", "command", "args", "cwd", "enabled", "disabled"];

/** Reads the stdio-or-URL shape every tool shares, with each one's spelling of it. */
function decode(name: string, value: unknown, shape: Shape): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const type = optionalString(value.type);
  if (type !== undefined && shape.unknownTypes?.includes(type)) return undefined;
  const envKey = (shape.envKeys ?? ["env"]).find((key) => key in value) ?? "env";
  const urlKey = (shape.urlKeys ?? ["url"]).find((key) => typeof value[key] === "string");
  const headersKey = shape.headersKey ?? "headers";
  const known = new Set([...COMMON_KEYS, envKey, headersKey, ...(urlKey ? [urlKey] : [])]);
  const enabled = shape.flag === "enabled" ? value.enabled !== false : value.disabled !== true;
  const command = value.command;
  let definition: Definition | undefined;
  if (typeof command === "string" || (Array.isArray(command) && command.length > 0)) {
    const [first, ...rest] = typeof command === "string" ? [command] : strings(command);
    if (first === undefined) return undefined;
    const cwd = optionalString(value.cwd);
    definition = {
      transport: "stdio",
      command: first,
      args: [...rest, ...strings(value.args)],
      env: stringRecord(value[envKey]),
      ...(cwd === undefined ? {} : { cwd }),
    };
  } else if (urlKey !== undefined) {
    const bearer = optionalString(value.bearer_token_env_var);
    if (bearer !== undefined) known.add("bearer_token_env_var");
    definition = {
      transport: type !== undefined && shape.sseTypes?.includes(type) ? "sse" : "http",
      url: value[urlKey] as string,
      headers: stringRecord(value[headersKey]),
      ...(bearer === undefined ? {} : { bearerTokenEnvVar: bearer }),
    };
  }
  if (!definition) return undefined;
  return { name, definition, enabled, extras: Object.keys(value).filter((key) => !known.has(key)) };
}

const nonEmpty = (record: Readonly<Record<string, string>>) =>
  Object.keys(record).length > 0 ? record : undefined;

/** A JSON object without its undefined fields, so a copy writes only what it has. */
const compact = (value: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));

interface Encoding {
  readonly stdio: (definition: Extract<Definition, { transport: "stdio" }>) => {
    readonly value: Record<string, unknown>;
    readonly dropped?: ReadonlyArray<string>;
  };
  readonly remote: (definition: Extract<Definition, { transport: "http" | "sse" }>) => {
    readonly value: Record<string, unknown>;
    readonly dropped?: ReadonlyArray<string>;
  };
}

function encodeWith(encoding: Encoding, definition: Definition) {
  const { value, dropped = [] } =
    definition.transport === "stdio" ? encoding.stdio(definition) : encoding.remote(definition);
  return { value: compact(value), dropped };
}

const cwdDropped = (definition: { readonly cwd?: string }) =>
  definition.cwd === undefined ? [] : ["cwd"];
const bearerDropped = (definition: { readonly bearerTokenEnvVar?: string }) =>
  definition.bearerTokenEnvVar === undefined ? [] : ["bearer_token_env_var"];

interface JsonToolSpec {
  readonly id: McpToolId;
  readonly label: string;
  readonly canDisable: boolean;
  readonly transports: ReadonlyArray<McpTransportKind>;
  readonly files: ToolConfig["files"];
  readonly comments: boolean;
  /** Where the servers object is in this document, and how its entries mark one off. */
  readonly containers: (document: unknown) => ReadonlyArray<{
    readonly path: ReadonlyArray<string>;
    readonly shape: Shape;
    /** Keys of the container that are settings, not servers. */
    readonly skip?: ReadonlyArray<string>;
  }>;
  /** Documents this module reads but will not write, because the tool would misread the result. */
  readonly refuseWrites?: (document: unknown) => boolean;
  readonly encoding: Encoding;
}

function jsonTool(spec: JsonToolSpec): ToolConfig {
  const entries = (document: unknown) =>
    spec.containers(document).flatMap((container) => {
      const servers = valueAt(document, container.path);
      if (!isRecord(servers)) return [];
      return Object.entries(servers).flatMap(([name, value]) => {
        if (container.skip?.includes(name)) return [];
        const entry = decode(name, value, container.shape);
        return entry ? [{ entry, container, value }] : [];
      });
    });
  const locate = (text: string, name: string) => {
    const document = parseJson(text, spec.comments);
    return { document, found: entries(document).find(({ entry }) => entry.name === name) };
  };
  const writable = (document: unknown) => {
    if (spec.refuseWrites?.(document)) throw new EditByHand();
  };
  return {
    id: spec.id,
    label: spec.label,
    canDisable: spec.canDisable,
    transports: spec.transports,
    files: spec.files,
    read: (text) => entries(parseJson(text, spec.comments)).map(({ entry }) => entry),
    raw: (text, name) => locate(text, name).found?.value,
    put: (text, name, raw) => {
      const { document, found } = locate(text, name);
      writable(document);
      const container = found?.container ?? spec.containers(document)[0]!;
      return setJson(text, [...container.path, name], raw);
    },
    setEnabled: (text, name, enabled) => {
      const { document, found } = locate(text, name);
      writable(document);
      if (!found) throw new EditByHand();
      const flag = found.container.shape.flag;
      const off = flag !== "enabled";
      return setJson(text, [...found.container.path, name, flag], enabled ? undefined : off);
    },
    encode: (_name, definition) => {
      const { value, dropped } = encodeWith(spec.encoding, definition);
      return { raw: value, dropped };
    },
  };
}

interface TomlToolSpec {
  readonly id: McpToolId;
  readonly label: string;
  readonly files: ToolConfig["files"];
  readonly shape: Shape;
  readonly encoding: Encoding;
  /** Servers the file switches off somewhere other than their own table. */
  readonly offElsewhere?: (document: Record<string, unknown>) => ReadonlyArray<string>;
}

function tomlTool(spec: TomlToolSpec): ToolConfig {
  return {
    id: spec.id,
    label: spec.label,
    canDisable: true,
    transports: ["stdio", "http"],
    files: spec.files,
    read: (text) => {
      const document = parseToml(text);
      const off = new Set(spec.offElsewhere?.(document) ?? []);
      return Object.entries(tomlServers(document)).flatMap(([name, value]) => {
        const entry = decode(name, value, spec.shape);
        if (!entry) return [];
        return [off.has(name) ? { ...entry, enabled: false } : entry];
      });
    },
    raw: tomlBlock,
    put: (text, name, raw) => putTomlBlock(text, name, typeof raw === "string" ? raw : undefined),
    setEnabled: (text, name, enabled) => {
      if (enabled && spec.offElsewhere?.(parseToml(text)).includes(name)) {
        throw new EditByHand();
      }
      return setTomlEnabled(text, name, enabled);
    },
    encode: (name, definition) => {
      const { value, dropped } = encodeWith(spec.encoding, definition);
      return { raw: renderTomlBlock(name, value), dropped };
    },
  };
}

const mcpServers = (shape: Shape) => () => [{ path: ["mcpServers"], shape }];

/** Claude Code, Cursor, Antigravity, Kiro and Pi spell a plain server the same way. */
const plainEncoding = (options: {
  readonly cwd: boolean;
  readonly stdioType?: string;
  readonly httpType?: string;
  readonly sseType?: string;
}): Encoding => ({
  stdio: (definition) => ({
    value: {
      type: options.stdioType,
      command: definition.command,
      args: definition.args,
      env: nonEmpty(definition.env),
      cwd: options.cwd ? definition.cwd : undefined,
    },
    dropped: options.cwd ? [] : cwdDropped(definition),
  }),
  remote: (definition) => ({
    value: {
      type: definition.transport === "sse" ? options.sseType : options.httpType,
      url: definition.url,
      headers: nonEmpty(definition.headers),
    },
    dropped: bearerDropped(definition),
  }),
});

const claude = jsonTool({
  id: "claude",
  label: "Claude Code",
  // Claude Code switches servers off per project only, in ~/.claude.json's `projects`.
  canDisable: false,
  transports: ["stdio", "http", "sse"],
  files: (context) => [
    context.path.join(dirFromEnv(context, "CLAUDE_CONFIG_DIR", context.home), ".claude.json"),
  ],
  comments: false,
  containers: mcpServers({ sseTypes: ["sse"], unknownTypes: ["ws", "sdk"], flag: "enabled" }),
  encoding: plainEncoding({ cwd: false, stdioType: "stdio", httpType: "http", sseType: "sse" }),
});

const codex = tomlTool({
  id: "codex",
  label: "Codex",
  files: (context) => [
    context.path.join(
      dirFromEnv(context, "CODEX_HOME", context.path.join(context.home, ".codex")),
      "config.toml",
    ),
  ],
  shape: { headersKey: "http_headers", flag: "enabled" },
  encoding: {
    stdio: (definition) => ({
      value: {
        command: definition.command,
        args: definition.args,
        cwd: definition.cwd,
        env: nonEmpty(definition.env),
      },
    }),
    remote: (definition) => ({
      value: {
        url: definition.url,
        bearer_token_env_var: definition.bearerTokenEnvVar,
        http_headers: nonEmpty(definition.headers),
      },
    }),
  },
});

const cursor = jsonTool({
  id: "cursor",
  label: "Cursor",
  // Cursor keeps switched-off servers per project, in ~/.cursor/projects/<slug>/mcp-disabled.json.
  canDisable: false,
  transports: ["stdio", "http", "sse"],
  files: (context) => [context.path.join(context.home, ".cursor", "mcp.json")],
  comments: true,
  containers: mcpServers({ sseTypes: ["sse"], flag: "enabled" }),
  encoding: plainEncoding({ cwd: true, sseType: "sse" }),
});

const grok = tomlTool({
  id: "grok",
  label: "Grok",
  files: (context) => [
    context.path.join(
      dirFromEnv(context, "GROK_HOME", context.path.join(context.home, ".grok")),
      "config.toml",
    ),
  ],
  shape: { sseTypes: ["sse"], flag: "enabled" },
  offElsewhere: (document) => strings(document.disabled_mcp_servers),
  encoding: {
    stdio: (definition) => ({
      value: {
        command: definition.command,
        args: definition.args,
        cwd: definition.cwd,
        env: nonEmpty(definition.env),
      },
    }),
    remote: (definition) => ({
      value: {
        url: definition.url,
        bearer_token_env_var: definition.bearerTokenEnvVar,
        headers: nonEmpty(definition.headers),
      },
    }),
  },
});

const OPENCODE_V1: Shape = { envKeys: ["environment"], flag: "enabled" };
const OPENCODE_V2: Shape = { envKeys: ["environment"], flag: "disabled" };

const opencode = jsonTool({
  id: "opencode",
  label: "OpenCode",
  canDisable: true,
  transports: ["stdio", "http"],
  files: (context) => {
    const directory = context.path.join(xdgConfig(context), "opencode");
    return [
      context.path.join(directory, "opencode.json"),
      context.path.join(directory, "opencode.jsonc"),
    ];
  },
  comments: true,
  // OpenCode 2 keeps servers in `mcp.servers` and marks one off with `disabled`; 1 used `mcp`
  // itself and `enabled`. A file can hold both.
  containers: (document) => {
    const servers = valueAt(document, ["mcp", "servers"]);
    const v2 = isRecord(servers) && typeof servers.type !== "string";
    return v2
      ? [
          { path: ["mcp", "servers"], shape: OPENCODE_V2 },
          { path: ["mcp"], shape: OPENCODE_V1, skip: ["servers", "timeout"] },
        ]
      : [{ path: ["mcp"], shape: OPENCODE_V1 }];
  },
  encoding: {
    stdio: (definition) => ({
      value: {
        type: "local",
        command: [definition.command, ...definition.args],
        environment: nonEmpty(definition.env),
        cwd: definition.cwd,
      },
    }),
    remote: (definition) => ({
      value: { type: "remote", url: definition.url, headers: nonEmpty(definition.headers) },
      dropped: bearerDropped(definition),
    }),
  },
});

const antigravity = jsonTool({
  id: "antigravity",
  label: "Antigravity",
  canDisable: true,
  transports: ["stdio", "http"],
  files: (context) => [context.path.join(context.home, ".gemini", "config", "mcp_config.json")],
  comments: true,
  containers: mcpServers({ urlKeys: ["url", "serverUrl"], flag: "disabled" }),
  encoding: plainEncoding({ cwd: true }),
});

const kiro = jsonTool({
  id: "kiro",
  label: "Kiro",
  canDisable: true,
  transports: ["stdio", "http"],
  files: (context) => [context.path.join(context.home, ".kiro", "settings", "mcp.json")],
  comments: false,
  containers: mcpServers({ flag: "disabled" }),
  encoding: plainEncoding({ cwd: false }),
});

const pi = jsonTool({
  id: "pi",
  label: "Pi",
  canDisable: true,
  transports: ["stdio", "http"],
  files: (context) => [
    context.path.join(
      dirFromEnv(context, "PI_CODING_AGENT_DIR", context.path.join(context.home, ".pi", "agent")),
      "mcp.json",
    ),
  ],
  comments: false,
  containers: mcpServers({ flag: "enabled" }),
  encoding: plainEncoding({ cwd: true }),
});

const muse = jsonTool({
  id: "muse",
  label: "Muse Code",
  // Muse's own docs never show `enabled = false` taking effect, so nothing here writes it.
  canDisable: false,
  transports: ["stdio", "http"],
  files: (context) => [context.path.join(xdgConfig(context), "muse", "settings.json")],
  comments: false,
  containers: mcpServers({ flag: "enabled" }),
  // Muse drops every server when the old `mcp_servers` key sits beside `mcpServers`.
  refuseWrites: (document) => valueAt(document, ["mcp_servers"]) !== undefined,
  encoding: plainEncoding({ cwd: false, stdioType: "stdio", httpType: "streamable-http" }),
});

const fx = jsonTool({
  id: "fx",
  label: "fx",
  canDisable: true,
  transports: ["stdio", "http"],
  files: (context) => [
    context.path.join(
      dirFromEnv(context, "FX_HOME", context.path.join(context.home, ".fx")),
      "mcp.json",
    ),
  ],
  comments: false,
  // fx reads `mcp` when the file has it and ignores `mcpServers` then.
  containers: (document) => [
    {
      path: [valueAt(document, ["mcp"]) === undefined ? "mcpServers" : "mcp"],
      shape: { envKeys: ["env", "environment"], flag: "enabled" },
    },
  ],
  refuseWrites: (document) =>
    valueAt(document, ["mcp"]) !== undefined && valueAt(document, ["mcpServers"]) !== undefined,
  encoding: plainEncoding({ cwd: false, httpType: "http" }),
});

export const TOOL_CONFIGS: ReadonlyArray<ToolConfig> = [
  claude,
  codex,
  cursor,
  grok,
  opencode,
  antigravity,
  kiro,
  pi,
  muse,
  fx,
];
