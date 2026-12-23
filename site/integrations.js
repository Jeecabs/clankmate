// The same two ramps and Bayer matrix the app draws integrations with.
const INK = [7, 17, 38];
const ELECTRIC = [
  INK,
  [11, 30, 74],
  [23, 71, 209],
  [25, 184, 242],
  [79, 240, 194],
  [214, 255, 107],
];
const ULTRAVIOLET = [
  INK,
  [19, 11, 58],
  [58, 26, 166],
  [149, 96, 255],
  [201, 168, 255],
  [241, 230, 255],
];
const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28,
  52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7,
  39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];
const pickFrom = (ramp, value, column, row) => {
  const level = Math.min(Math.max(value, 0), 0.999) * (ramp.length - 1);
  const lower = Math.floor(level);
  const threshold = (BAYER[(row % 8) * 8 + (column % 8)] + 0.5) / 64;
  return ramp[level - lower > threshold ? lower + 1 : lower];
};
const ARTS = {
  // What a custom page might draw: a few hot spots on a map.
  map: (x, y, aspect) => {
    const spots = [
      [0.22, 0.4, 0.9],
      [0.58, 0.62, 0.6],
      [0.8, 0.3, 0.75],
    ];
    let value = 0.06 + 0.04 * Math.sin(x * 40) * Math.sin(y * 18);
    for (const [sx, sy, power] of spots) {
      value += power * Math.exp(-Math.hypot((x - sx) * aspect, y - sy) * 7);
    }
    return { value, hue: x > 0.45 && x < 0.7 ? 1 : 0 };
  },
};
function paint(canvas) {
  const field = ARTS[canvas.dataset.art];
  const context = canvas.getContext("2d");
  const { width, height } = canvas;
  const image = context.createImageData(width, height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const { value, hue } = field(column / width, row / height, width / height);
      // The hue is dithered too, so the two ramps weave where they meet.
      const threshold = (BAYER[((row + 3) % 8) * 8 + ((column + 5) % 8)] + 0.5) / 64;
      const [r, g, b] = pickFrom(hue > threshold ? ULTRAVIOLET : ELECTRIC, value, column, row);
      const offset = (row * width + column) * 4;
      image.data[offset] = r;
      image.data[offset + 1] = g;
      image.data[offset + 2] = b;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}
const paintAll = (root) => root.querySelectorAll("canvas.dither").forEach(paint);

const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function show(value, marks = []) {
  return JSON.stringify(value, null, 2)
    .split("\n")
    .map((line) => {
      const html = escapeHtml(line)
        .replace(/^(\s*)("[^"]+")(:)/, '$1<span class="k">$2</span>$3')
        .replace(/(: |^\s*)("[^"]*")(,?)$/, '$1<span class="s">$2</span>$3')
        .replace(/: (-?\d[\d.]*|true|false|null)(,?)$/, ': <span class="n">$1</span>$2');
      return marks.some((mark) => line.includes(mark)) ? `<span class="hl">${html}</span>` : html;
    })
    .join("\n");
}
const tool = (name, description, meta, schema = { type: "object" }) => ({
  name,
  description,
  inputSchema: schema,
  _meta: { "t3/integration": meta },
});
const refSchema = {
  type: "object",
  properties: { ref: { type: "string" } },
  required: ["ref"],
};

// In the mock page, `data-p` names the part of the page a tool is responsible for.
const row = (title, sub, time, tags = "", cls = "") => `
  <div class="row ${cls}">
    <div class="t"><span>${title}</span><time>${time}</time></div>
    <div class="sub">${sub}</div>
    <div class="facts">${tags}</div>
  </div>`;
const band = `
  <div class="band">
    <div class="stat" data-p="inbox"><b class="lime">2</b><span>For you</span></div>
    <div class="stat" data-p="view"><b>3</b><span>Firing</span></div>
    <div class="sum">3 firing</div>
    <span class="mini" data-p="status">Setup</span>
  </div>`;
const list = (selected) => `
  <div class="list" data-p="view">
    <div class="tabs"><span class="on">Firing</span><span>Resolved</span></div>
    <div class="group"><span class="tag attention">Paging</span><span>2</span><i></i></div>
    ${row("Disk full on db-2", "/var is at 97% and growing", "4m", "<span>db-2</span><span>storage</span>", selected ? "sel" : "")}
    ${row("Checkout latency", "p95 above 2 s for ten minutes", "11m", "<span>api</span>")}
    <div class="group"><span>Warning</span><span>1</span><i></i></div>
    ${row("Certificate expires soon", "billing.internal, in 6 days", "2h", "<span>billing</span>", "quiet")}
  </div>`;
const overview = `
  <div class="detail"><div class="over">
    <div class="d-actions" data-p="button"><span class="mini">Mute everything for an hour</span></div>
    <div data-p="inbox" style="display:grid;gap:10px;padding:2px">
      <div class="heading"><span>For you</span><span class="tag accent">2</span></div>
      <div class="card"><b>Sam asked about db-2</b><p>Is this the same volume as last week?</p></div>
      <div class="card"><b>You are next on the rota</b><p>Your shift starts at 18:00.</p></div>
    </div>
    <div data-p="custom" style="display:grid;gap:8px;padding:2px">
      <div class="heading">Map</div>
      <div class="embed">
        <canvas class="dither" data-art="map" width="128" height="56" aria-hidden="true"></canvas>
        <footer>Your HTML, in a sandboxed frame</footer>
      </div>
    </div>
  </div></div>`;
const item = `
  <div class="detail" data-p="item">
    <div class="d-head">
      <h4>Disk full on db-2</h4>
      <div class="facts"><span class="tag attention">Paging</span><span>db-2</span><span>storage</span></div>
      <div class="d-actions">
        <span class="mini solid" data-p="starter">Start a thread</span>
        <span class="mini" data-p="button">Acknowledge</span>
      </div>
    </div>
    <div class="timeline">
      <div class="event"><span>Paged</span><span>the database rota</span></div>
      <div class="msg"><span><span class="tag">Sam</span></span><p>I am on it.</p></div>
      <div class="msg"><span><span class="tag accent">You</span></span><p>Is this the same as last week?</p></div>
      <div class="msg"><p>No. A different volume.</p></div>
      <p class="note">Acknowledged 4 minutes ago.</p>
    </div>
    <div class="reply" data-p="reply"><span>Reply</span><span class="mini solid">Send</span></div>
  </div>`;
const setupScreen = `
  <div class="setup" data-p="status">
    <h4>Finish setting up Alerts</h4>
    <p>Sign in to finish.</p>
    <div class="step"><span>API token</span><span class="tag">To do</span></div>
    <div class="step"><span>Pick a rota</span><span class="tag">To do</span></div>
    <div><span class="mini solid">Sign in</span></div>
  </div>`;
const screens = {
  overview: band + `<div class="panes">${list(false)}${overview}</div>`,
  item: band + `<div class="panes">${list(true)}${item}</div>`,
  setup: setupScreen,
};

const PARTS = [
  {
    id: "view",
    label: "A list",
    screen: "overview",
    title: "A view is a list",
    text: "Called with no arguments. Each view becomes a tab, and items sharing a group sit under one heading. The summary goes in the band at the top.",
    tool: tool("open_alerts", "Alerts that are firing.", { role: "view", title: "Firing" }),
    marks: ['"role"', '"title"'],
    head: "What it answers",
    answer: {
      items: [
        {
          ref: "a1",
          title: "Disk full on db-2",
          subtitle: "/var is at 97% and growing",
          group: "Paging",
          status: { label: "Paging", tone: "attention" },
          facts: [{ text: "db-2" }, { text: "storage" }],
        },
      ],
      summary: "3 firing",
      empty: "Nothing is firing.",
    },
  },
  {
    id: "inbox",
    label: "The inbox",
    screen: "overview",
    title: "The inbox is a view that wants you",
    text: "Add inbox to a view and its items show at the top of the page. The sidebar icon is marked while there are any, so you see it without opening the page.",
    tool: tool("for_me", "What wants the person's attention.", {
      role: "view",
      title: "For you",
      inbox: true,
    }),
    marks: ['"inbox"'],
    head: "What it answers",
    answer: {
      items: [
        {
          ref: "m7",
          title: "Sam asked about db-2",
          body: "Is this the same volume as last week?",
          opens: "a1",
        },
      ],
    },
  },
  {
    id: "item",
    label: "An open item",
    screen: "item",
    title: "One tool opens any item",
    text: "Called with the item's ref when it is opened, and again every few seconds while it stays open. Messages and events make the timeline; actions names the buttons that apply right now.",
    tool: tool("alert", "One alert and what has happened to it.", { role: "item" }, refSchema),
    marks: ['"role"'],
    head: "What it answers",
    answer: {
      item: { ref: "a1", title: "Disk full on db-2" },
      timeline: [
        { kind: "event", label: "Paged", text: "the database rota" },
        { kind: "message", author: "Sam", text: "I am on it." },
        { kind: "message", side: "end", text: "Is this the same as last week?" },
        { kind: "message", text: "No. A different volume." },
      ],
      notes: ["Acknowledged 4 minutes ago."],
      actions: ["acknowledge", "reply", "investigate"],
    },
  },
  {
    id: "reply",
    label: "A reply box",
    screen: "item",
    title: "A reply action is a message box",
    text: "It sits under the open item and is called with the ref and what the person typed. Answer with a new detail and the timeline updates at once.",
    tool: tool("reply", "Say something on an alert.", {
      role: "action",
      title: "Reply",
      kind: "reply",
    }),
    marks: ['"kind"'],
    head: "Called with",
    answer: { ref: "a1", text: "Extending the volume now." },
  },
  {
    id: "starter",
    label: "Start a thread",
    screen: "item",
    title: "A starter hands the item to an agent",
    text: "The button opens a new thread with your prompt in the composer, for the person to read and send. Put what the agent needs to know about the item in it.",
    tool: tool("investigate", "Start a thread about an alert.", {
      role: "action",
      title: "Start a thread",
      kind: "starter",
    }),
    marks: ['"kind"'],
    head: "What it answers",
    answer: {
      prompt:
        "Alert a1: disk full on db-2. /var is at 97% and growing about 1% an hour. Find what is writing and suggest a fix.",
    },
  },
  {
    id: "button",
    label: "Buttons",
    screen: "item",
    title: "A button runs a tool",
    text: "With onItem it shows on an open item, otherwise on the page. It can ask a question first with confirm, or ask for up to six fields in a small form.",
    tool: tool("acknowledge", "Acknowledge an alert.", {
      role: "action",
      title: "Acknowledge",
      kind: "button",
      onItem: true,
      confirm: "Stop paging the rota for this alert?",
    }),
    marks: ['"onItem"', '"confirm"'],
    head: "What it answers",
    answer: { message: "Acknowledged." },
  },
  {
    id: "status",
    label: "Setup",
    screen: "setup",
    title: "Status decides what the page shows",
    text: "Until the state is ready, the page shows your steps and your setup action instead of your views. Without a status tool the integration is ready as soon as it starts.",
    tool: tool("status", "Whether Alerts is signed in.", { role: "status" }),
    marks: ['"role"'],
    head: "What it answers",
    answer: {
      state: "setup",
      message: "Sign in to finish.",
      steps: [
        { id: "token", title: "API token", state: "todo" },
        { id: "rota", title: "Pick a rota", state: "todo" },
      ],
    },
  },
  {
    id: "custom",
    label: "A page of your own",
    screen: "overview",
    title: "Or draw the view yourself",
    text: "Give a view a custom layout and a page. Clankmate reads that resource once for its HTML and shows it in a sandboxed frame with no access to the app or the network. It gets the app's theme as CSS variables and the view's answer by postMessage.",
    tool: tool("alert_map", "Where alerts are firing.", {
      role: "view",
      title: "Map",
      layout: "custom",
      page: "ui://alerts/map",
    }),
    marks: ['"layout"', '"page"'],
    head: "What the page receives",
    answer: {
      jsonrpc: "2.0",
      method: "t3/integration/view",
      params: { items: [], data: {} },
    },
  },
];

const app = document.getElementById("app");
const chips = document.getElementById("chips");
let shown = null;
function select(id) {
  const part = PARTS.find((candidate) => candidate.id === id);
  if (shown !== part.screen) {
    app.innerHTML =
      `<div class="app-bar"><span>Alerts</span><small>Integrations</small></div>` +
      screens[part.screen];
    paintAll(app);
    shown = part.screen;
  }
  app.querySelectorAll("[data-p]").forEach((node) => {
    node.classList.toggle("lit", node.dataset.p === id);
  });
  chips.querySelectorAll("button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.id === id));
  });
  document.getElementById("say-title").textContent = part.title;
  document.getElementById("say-text").textContent = part.text;
  document.getElementById("say-tool").innerHTML = show(part.tool, part.marks);
  document.getElementById("say-answer-head").textContent = part.head;
  document.getElementById("say-answer").innerHTML = show(part.answer);
}
for (const part of PARTS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "part";
  button.dataset.id = part.id;
  button.textContent = part.label;
  button.addEventListener("click", () => select(part.id));
  chips.append(button);
}
// Clicking the sketch selects the part under the pointer, innermost first.
app.addEventListener("click", (event) => {
  const node = event.target.closest("[data-p]");
  if (node) select(node.dataset.p);
});
select("view");

document.getElementById("manifest").innerHTML = show({
  id: "alerts",
  name: "Alerts",
  description: "What is paging right now.",
  icon: "alert",
  run: { command: "node", args: ["/path/to/alerts-integration.js"] },
  install: { command: "npm", args: ["install", "-g", "alerts-integration"] },
});

const right =
  '<svg viewBox="0 0 100 14" preserveAspectRatio="none"><path d="M0 7H98M92 2l6 5-6 5" fill="none" stroke="#D6FF6B" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>';
const left =
  '<svg viewBox="0 0 100 14" preserveAspectRatio="none"><path d="M100 7H2M8 2l-6 5 6 5" fill="none" stroke="#C9A8FF" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>';
const steps = [
  ["Starts your program and calls <code>initialize</code>", right, "Says it is an MCP server"],
  ["Calls <code>tools/list</code>", right, "Lists its tools, each with a role"],
  ["Calls your status tool, then your inbox view", right, "Answers, and the page appears"],
  [
    "Someone opens a list or an item: <code>tools/call</code>",
    right,
    "Answers with items, or a timeline",
  ],
  [
    "Reads the tool list, status, inbox and any open view again",
    left,
    "Something changed: <code>notifications/t3/integration/changed</code>",
  ],
  [
    "Answers with the threads that run those sessions",
    left,
    "Asks <code>t3/host/threads</code> to link items to threads",
  ],
];
document.getElementById("seq").innerHTML =
  '<div class="col">Clankmate</div><div class="col mid"></div><div class="col right">Your program</div>' +
  steps
    .map(
      ([from, arrow, to]) =>
        `<div class="cell"><span>${from}</span></div><div class="arrow">${arrow}</div><div class="cell right"><span>${to}</span></div>`,
    )
    .join("");

paintAll(document);
