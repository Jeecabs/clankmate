# batchbox

[batchbox](https://github.com/Jeecabs/batchbox) gives your agents one tool that runs a script of tool calls. An agent can search a repository, read thirty files and pick out the lines it needs in one go. Only what the script prints reaches the thread, so everything else it read stays out of the context window.

## Turn it on

Open **Settings → Tools** and click **Install** next to batchbox, on any device. Clankmate downloads it from GitHub to that environment's machine, checks the download and adds it to your MCP servers. If batchbox is already on the machine, click **Add** instead.

Agents get it when their session next starts. **Update** appears in the same place when Clankmate has a newer version for you. To switch batchbox off or remove it, use its entry under [MCP servers](./tools.md), where a single project can also switch it off.

batchbox runs on macOS and Linux. It has no Windows version.

## Which threads use it

A script can change files and run commands without asking first, so batchbox only runs in threads with [**Full access**](./permission-modes.md). In the other modes, and while planning, agents use their usual tools.

Codex, Pi and OpenCode 2.x have a script tool of their own, so Clankmate doesn't give them batchbox. Muse Code doesn't take MCP servers from Clankmate yet. Every other agent gets it.

## In the thread

A script shows as one row that says how many calls it made, how much they read and how much came back. Open the row for the script, the calls it made and its result.

Stopping the thread stops the script and any command it is running. Calls that already ran are not undone.

## See what it keeps out

- **Kept out**, in thread details on web and desktop, is roughly how many more tokens the thread would hold without batchbox. It sits under the context figure, so turn on **Settings → Appearance → Thread details → Context window** first. It covers the thread's current context, so it starts again when the thread compacts or you switch agents.
- [**Usage**](./usage.md) adds up the scripts from all your threads in the period you pick: how many ran, the calls inside them, what they read and returned, and the tokens they kept out. It hides these figures while you leave out some agents.

Tokens kept out is a careful estimate. A script counts as one ordinary command, however much it read, because an agent working without batchbox would often have trimmed the output itself. Clankmate then takes off what batchbox's own description takes up in every thread that has it. If your agents rarely use batchbox, the figure can fall below zero.

Clankmate works these figures out on the environment's machine from the threads stored there, and sends them nowhere else.
