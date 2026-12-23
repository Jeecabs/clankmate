#!/usr/bin/env node
// A whole Clankmate integration in one file. To add it, save ~/.t3/integrations/alerts.json with:
//   { "id": "alerts", "name": "Alerts", "icon": "alert", "description": "What is paging now.",
//     "run": { "command": "node", "args": ["/path/to/alerts.mjs"] } }
import * as NodeReadline from "node:readline";

const minutesAgo = (minutes) => Date.now() - minutes * 60_000;

const alerts = [
  {
    ref: "a1",
    title: "Disk full on db-2",
    subtitle: "/var is at 97% and growing about 1% an hour",
    group: "Paging",
    icon: "alert",
    status: { label: "Paging", tone: "attention" },
    facts: [{ text: "db-2" }, { text: "storage", icon: "folder" }],
    at: minutesAgo(4),
    log: [
      { kind: "event", label: "Paged", text: "the database rota", at: minutesAgo(4) },
      { kind: "message", author: "Sam", text: "On it. Is this the same volume as last week?" },
      { kind: "message", text: "No. Last week was /data. This one is /var, and it is all logs." },
    ],
  },
  {
    ref: "a2",
    title: "Checkout is slow",
    subtitle: "p95 above 2 s for ten minutes",
    group: "Paging",
    icon: "alert",
    status: { label: "Paging", tone: "attention" },
    facts: [{ text: "api" }, { text: "eu-west", icon: "link" }],
    at: minutesAgo(11),
    log: [{ kind: "event", label: "Paged", text: "the web rota", at: minutesAgo(11) }],
  },
  {
    ref: "a3",
    title: "Certificate expires soon",
    subtitle: "billing.internal, in 6 days",
    group: "Warning",
    icon: "issue",
    status: { label: "Warning", tone: "idle" },
    facts: [{ text: "billing" }, { text: "6 days", icon: "clock" }],
    at: minutesAgo(130),
    log: [{ kind: "event", label: "Noticed", text: "by the nightly check", at: minutesAgo(130) }],
  },
];

const find = (ref) => alerts.find((alert) => alert.ref === ref);
const listed = ({ log: _log, ...item }) => item;

// Each tool says what it is for with a role. Clankmate draws the page from that.
const tools = {
  open_alerts: {
    meta: { role: "view", title: "Firing" },
    run: () => ({ items: alerts.map(listed), summary: `${alerts.length} firing` }),
  },
  for_me: {
    meta: { role: "view", title: "For you", inbox: true },
    run: () => ({
      items: [
        {
          ref: "m1",
          title: "Sam asked about db-2",
          body: "Is this the same volume as last week?",
          icon: "person",
          opens: "a1",
          at: minutesAgo(3),
        },
      ],
    }),
  },
  alert: {
    meta: { role: "item" },
    input: ["ref"],
    run: ({ ref }) => ({ item: listed(find(ref)), timeline: find(ref).log }),
  },
  investigate: {
    meta: { role: "action", kind: "starter", title: "Start a thread" },
    input: ["ref"],
    run: ({ ref }) => ({
      prompt: `${find(ref).title}: ${find(ref).subtitle}. Find the cause and suggest a fix.`,
    }),
  },
  reply: {
    meta: { role: "action", kind: "reply", title: "Reply" },
    input: ["ref", "text"],
    run: ({ ref, text }) => {
      find(ref).log.push({ kind: "message", side: "end", text });
      changed();
      return { message: "Sent." };
    },
  },
};

const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const changed = () => send({ method: "notifications/t3/integration/changed" });

const describe = ([name, { meta, input = [] }]) => ({
  name,
  inputSchema: {
    type: "object",
    properties: Object.fromEntries(input.map((key) => [key, { type: "string" }])),
    required: input,
  },
  _meta: { "t3/integration": meta },
});

const methods = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "alerts", version: "1.0.0" },
  }),
  "tools/list": () => ({ tools: Object.entries(tools).map(describe) }),
  "tools/call": ({ name, arguments: input }) => {
    const structuredContent = tools[name].run(input ?? {});
    return { content: [], structuredContent };
  },
};

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined || !method) return;
  const answer = methods[method];
  if (answer) send({ id, result: answer(params ?? {}) });
  else send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
});
