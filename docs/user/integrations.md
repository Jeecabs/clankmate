# Integrations

An integration is a program of your own that T3 Code runs and draws a page for: your issue tracker, your on-call alerts, the other agents on your machine. You write it in any language. It speaks MCP on stdio, and marks its tools to say what each one is for.

Open **Integrations** from the sidebar or the command palette to see the ones on an environment, set them up and open their pages. On mobile they are under Settings.

Agents can use them too: an agent in a thread can list integrations, read their views and items, and run their actions. Installing, setting up and removing an integration stay with you.

## Add one

Save a manifest as `~/.t3/integrations/<id>.json` on the environment's machine. The server reads the folder when it starts.

```json
{
  "id": "alerts",
  "name": "Alerts",
  "description": "What is paging right now.",
  "icon": "alert",
  "run": { "command": "node", "args": ["/path/to/alerts-integration.js"] },
  "install": { "command": "npm", "args": ["install", "-g", "alerts-integration"] }
}
```

- `id` is lowercase letters, digits and hyphens. A manifest with the id of a built-in integration replaces it.
- `run` is the program. It is started with the server and restarted if it exits. `run.env` adds environment variables.
- `install` is optional. When `run.command` is not on the machine, the Integrations page offers to run it. `install.fallbacks` lists other commands to try if it fails.

An integration runs as you, with everything your account can reach. Add only programs you trust.

## What the program does

It is an MCP server on stdio: one JSON-RPC message per line. T3 Code calls `initialize`, `tools/list`, `tools/call` and, for a custom view, `resources/read`.

A tool becomes part of the page when its `_meta` carries a role under `t3/integration`. Tools without one are ignored. Every tool answers in `structuredContent`.

```json
{
  "name": "open_alerts",
  "description": "Alerts that are firing.",
  "inputSchema": { "type": "object" },
  "_meta": { "t3/integration": { "role": "view", "title": "Firing" } }
}
```

### Views

`{ "role": "view", "title": "…" }`. Called with no arguments. Answers:

```json
{ "items": [], "summary": "2 firing", "empty": "Nothing is firing." }
```

Add `"inbox": true` for the view of what wants the person's attention. Its items show at the top of the page, and the sidebar icon is marked while there are any.

An item:

| Field      | Meaning                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| `ref`      | Required. Your id for it, up to 200 characters.                                                       |
| `title`    | Required.                                                                                             |
| `subtitle` | One or two lines under the title.                                                                     |
| `icon`     | `claude`, `codex`, `person`, `bot`, `issue`, `message` or `alert`.                                    |
| `status`   | `{ "label": "Working", "tone": "active" }`. Tones: `active`, `attention`, `idle`, `off`.              |
| `group`    | A heading. Items sharing one sit together, in the order groups first appear.                          |
| `facts`    | Up to four `{ "text": "…", "icon": "folder" }`. Icons: `folder`, `branch`, `link`, `person`, `clock`. |
| `at`       | Epoch milliseconds of its latest activity.                                                            |
| `count`    | A number that wants attention, such as unread messages.                                               |
| `note`     | A few words on what kind of item it is.                                                               |
| `body`     | Longer text. Shown for inbox items.                                                                   |
| `opens`    | The `ref` to open instead of this one. An inbox message can open its sender.                          |
| `threadId` | The T3 Code thread this item is, if you looked one up (see below).                                    |

### Item detail

`{ "role": "item" }`, on one tool. Called with `{ "ref": "…" }` when an item is opened, and again every few seconds while it stays open. Answers:

```json
{
  "item": { "ref": "a1", "title": "Disk full on db-2" },
  "timeline": [
    { "kind": "message", "side": "end", "text": "Is this the same as last week?" },
    { "kind": "message", "text": "No. A different volume." },
    { "kind": "message", "author": "Sam", "text": "I am on it." },
    { "kind": "event", "label": "Paged", "text": "the database rota" }
  ],
  "live": false,
  "notes": ["Acknowledged 4 minutes ago."],
  "actions": ["acknowledge", "reply"]
}
```

`actions` names the reply, starter and on-item button tools that apply to this item now. Leave it out and every one of them shows on every item.

A `message` with `"side": "end"` reads as said by the person, one with an `author` as said by someone else, and one with neither as said by the item itself. A run of `event` entries folds into one line.

### Actions

`{ "role": "action", "title": "…", "kind": "…", "scope": "…" }`.

| Kind          | Where it shows                                               | Called with      | Answer              |
| ------------- | ------------------------------------------------------------ | ---------------- | ------------------- |
| `reply`       | A message box under an open item                             | `ref`, `text`    | `message`, `detail` |
| `starter`     | A button on an open item                                     | `ref`            | `prompt`            |
| `acknowledge` | A button on the view named by `view`                         | nothing          | `message`           |
| `setup`       | The main button of the setup panel                           | nothing          | `message`           |
| `remove`      | The remove button of the setup panel                         | nothing          | `message`           |
| `button`      | On an open item with `"onItem": true`, otherwise on the page | `ref` or nothing | `message`           |

- `message` is shown to the person when the action finishes. To refuse, answer with `isError: true`; the first text block is shown.
- A `starter` opens a new thread with `prompt` in the composer, for the person to read and send. Put what the agent needs to know about the item in it.
- `scope` is what a connected client must be allowed to do: `read`, `operate` (the default, the same as sending a prompt) or `manage` (installing software). `setup` and `remove` are always `manage`.
- `confirm` is a question asked before the action runs. `hint` is small print beside it.
- `fields` asks the person for something first, in a small form, or beside the message box for a `reply`. Each answer arrives as a string argument under the field's `name`:

```json
{
  "role": "action",
  "title": "Close",
  "onItem": true,
  "fields": [
    {
      "name": "how",
      "label": "How it ended",
      "type": "choice",
      "options": [
        { "value": "fixed", "label": "Fixed" },
        { "value": "noise", "label": "False alarm" }
      ]
    },
    { "name": "note", "label": "Note", "type": "text", "multiline": true, "required": true }
  ]
}
```

A field is `text` or `choice`; a choice starts on its first option. Names are lowercase letters, digits and underscores, and cannot be `ref` or `text`. An action takes up to six fields and a choice up to twelve options. A `setup` action with a required field is never run for the person; it waits for them to fill it in.

### Status and setup

`{ "role": "status" }`, on one tool. Without one the integration is ready as soon as it starts. Answers:

```json
{
  "state": "setup",
  "message": "Sign in to finish.",
  "steps": [{ "id": "token", "title": "API token", "state": "todo" }]
}
```

`state` is `ready`, `setup` or `error`. Each step's `state` is `done`, `todo`, `unavailable`, `queued`, `running` or `failed`; a failed step can carry the `command` that failed and the end of its `output`. Until the state is `ready` the page shows the steps and your `setup` action instead of your views.

### Saying that something changed

Send this notification whenever a view, the inbox or the status may have changed:

```json
{ "jsonrpc": "2.0", "method": "notifications/t3/integration/changed" }
```

T3 Code then reads your tool list, the status, the inbox and any view someone has open again, so a title or a set of views can change too. Views are not polled, so a view that never announces a change never updates.

### A page of your own

Give a view `"layout": "custom"` and `"page": "ui://alerts/map"`. T3 Code reads that resource once for its HTML and shows it under the view's title, in a sandboxed frame with no access to the app or the network. The page gets the app's theme as CSS variables (`--background`, `--foreground`, `--muted-foreground`, `--card`, `--border`, `--accent`, `--success`, `--warning`, `--info`, `--font-sans`, `--font-mono` and the rest of the set HTML renders use), and talks to the app with `postMessage`:

- It receives `{ "jsonrpc": "2.0", "method": "t3/integration/view", "params": { "items": [], "data": {} } }` with what the view tool answered, once after it posts `{ "jsonrpc": "2.0", "method": "t3/integration/ready" }` and again on every change.
- It posts `{ "jsonrpc": "2.0", "method": "t3/integration/open", "params": { "ref": "…" } }` to open an item.

### Asking T3 Code about threads

The program can send requests of its own on the same connection. `t3/host/threads` finds the threads that run given provider sessions:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "t3/host/threads", "params": { "providerSessions": ["…"] } }
```

The result is `{ "threads": [{ "providerSession": "…", "threadId": "…", "title": "…" }] }`, with one entry per session that is a thread here. `title` is left out while the thread has no title of its own yet. Set an item's `threadId` and the page links to the thread.

## Limits

- Text is clipped: titles to 200 characters, subtitles to 400, an item's `body` to 4,000 and each timeline entry to 8,000. A view shows its first 200 items and a timeline its last 400 entries.
- A call that takes longer than 30 seconds is abandoned. `manage` actions get 10 minutes.
- Agents reach an integration through T3 Code's own tools, which cover list views, items and actions but not custom pages. They do not get your program's tools directly; to give an agent those, add your program to that agent as an MCP server too.
