# MCP servers

Every agent tool keeps its own list of MCP servers. **Settings → MCP servers** puts them side by side: one row per server, matched across tools by name, and one column per tool on the environment's machine. From there you can check whether a server works, give it to another tool, switch it off, or remove it.

## What the page shows

Each cell says whether that tool has the server **on**, **off**, or not at all, and marks a cell whose definition **differs** from the one most tools share (another command, other arguments, another URL). A row shows how the server starts (its command and arguments) or where it is reached (its URL), and which file holds it.

The `t3-code` row is T3 Code's own server. T3 Code adds it to every session it starts, so it is in no tool's file and cannot be changed here.

Tokens stay on the environment's machine. The page shows the names of a server's environment variables and headers but not their values, and it masks passwords and query values in URLs and arguments that look like keys.

## Where each tool keeps its servers

| Tool        | File                                                          | Notes                                                                                          |
| ----------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Claude Code | `~/.claude.json` (`$CLAUDE_CONFIG_DIR/.claude.json` when set) | User-scope servers only. Claude Code switches servers off per project, so here you remove one. |
| Codex       | `~/.codex/config.toml` (`$CODEX_HOME`)                        | No SSE servers.                                                                                |
| Cursor      | `~/.cursor/mcp.json`                                          | Cursor switches servers off per project, so here you remove one.                               |
| Grok Build  | `~/.grok/config.toml` (`$GROK_HOME`)                          |                                                                                                |
| OpenCode    | `~/.config/opencode/opencode.json` or `opencode.jsonc`        | Reads both the 1.x and 2.x layouts and adds servers in the layout the file already uses.       |
| Antigravity | `~/.gemini/config/mcp_config.json`                            | Used when you run `agy` yourself; see below.                                                   |
| Kiro        | `~/.kiro/settings/mcp.json`                                   |                                                                                                |
| Pi          | `~/.pi/agent/mcp.json` (`$PI_CODING_AGENT_DIR`)               | No SSE servers.                                                                                |
| Muse Code   | `~/.config/muse/settings.json`                                | No off switch; remove a server instead.                                                        |
| fx          | `~/.fx/mcp.json` (`$FX_HOME`)                                 | No SSE servers.                                                                                |

`XDG_CONFIG_HOME` moves the OpenCode and Muse files. The overrides are read from the environment T3 Code's server runs with; a provider instance with its own home in **Settings → Providers** may load servers from somewhere else.

T3 Code runs Antigravity with a profile of its own, which does not include `mcp_config.json`, so servers in that file are not loaded in T3 Code's Antigravity threads.

## Check a server

**Check** starts the server the way its tool would (runs its command, or calls its URL), asks it to introduce itself and list its tools, and shows the answer: its name and version and each tool it offers, or why it failed with the last lines it wrote. A server that wants you to sign in says so. A check gives up after 30 seconds for a command and 15 for a URL, and always stops the server it started.

When tools disagree about a server, check each tool's own copy.

## Change which tools have a server

Turning a server on for a tool that does not have it copies the definition into that tool's file, in that tool's format. Some settings have no equivalent in another tool, such as Codex's `bearer_token_env_var` or a working folder for Claude Code; the preview names what will not be copied. A tool that cannot reach a server over its transport, such as Codex with an SSE server, is not offered.

You can also switch a server off for one tool (where the tool has an off switch), remove it from one tool, or remove it everywhere.

Every change shows what it will do first. If a file changes before you confirm, T3 Code asks you to look again. Only the server's own entry is rewritten: comments, formatting and everything else in the file stay as they were, and a file that is a link keeps its link.

**Undo** reverses the last change, and the one before it after that. If you or the tool edited that server since, undo leaves it alone and says so. A file that does not parse is shown empty and never written.

Agent tools read their MCP servers when a session starts. Start a new thread, or restart the agent session, to use a change.

## What the page leaves out

- Servers configured for one project: a repository's `.mcp.json`, `.codex/config.toml`, `.cursor/mcp.json` and the like, and Claude Code's local scope in `~/.claude.json`.
- Servers that come from plugins or extensions, and connectors added on claude.ai.
- OpenCode's `config.json`, `OPENCODE_CONFIG` and `OPENCODE_CONFIG_DIR`, and Grok Build's managed config.

## Agents

An agent in a thread can list the servers and check one, for example to find out why a server gives it no tools. Adding, switching off and removing servers stay with you.
