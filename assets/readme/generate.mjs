import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

const require = NodeModule.createRequire(new URL("../../scripts/package.json", import.meta.url));
const sharp = require("sharp");

// Palette and ordered dithering from the electric brand generator.
const ink = "#070B22";
const ice = "#ADF3FF";
const muted = "#91AED2";
const rule = "#2A426C";
// Two ramps share the ink floor: electric (blue to cyan to lime) and ultraviolet.
// A hue field picks between them per cell, so forms shift colour as they turn.
const ramp = [
  [0, ink],
  [0.14, "#0B1E66"],
  [0.28, "#1535D0"],
  [0.42, "#2257FF"],
  [0.58, "#1A8CFF"],
  [0.74, "#22DDF5"],
  [0.89, "#7DFBC4"],
  [1, "#D9FF5E"],
];
const rampB = [
  [0, ink],
  [0.14, "#1A0F52"],
  [0.28, "#3F17B8"],
  [0.42, "#6E2BFF"],
  [0.58, "#9B55FF"],
  [0.74, "#C07CFF"],
  [0.89, "#E3A6FF"],
  [1, "#FBDCFF"],
];

const bayer4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];
const bayer2 = [
  [0, 2],
  [3, 1],
];
const bayer8 = Array.from({ length: 8 }, (_, y) =>
  Array.from({ length: 8 }, (_, x) => 4 * bayer4[y % 4][x % 4] + bayer2[y >> 2][x >> 2]),
);

const clamp = (value) => Math.min(1, Math.max(0, value));
function smooth(lo, hi, value) {
  const t = clamp((value - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}
const ridge = (distance, width) => Math.exp(-((distance / width) ** 2));
const mix = (a, b, balance) => a + (b - a) * balance;
function rgb(hex) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
}

function drawField({
  width,
  height,
  cell,
  bayer = bayer4,
  stops: stopsA = ramp,
  stopsB = rampB,
  field,
  hue,
}) {
  const channels = 3;
  const paletteA = stopsA.map(([, hex]) => rgb(hex));
  const paletteB = stopsB.map(([, hex]) => rgb(hex));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const pixels = Buffer.alloc(width * height * channels);
  const order = bayer.length;

  for (let row = 0; row < rows; row++) {
    const top = row * cell;
    const y = top + cell / 2;
    for (let col = 0; col < cols; col++) {
      const left = col * cell;
      const x = left + cell / 2;
      const value = clamp(field(x, y));
      const useB = hue
        ? clamp(hue(x, y)) > (bayer4[(row + 2) % 4][(col + 1) % 4] + 0.5) / 16
        : false;
      const stops = useB ? stopsB : stopsA;
      const palette = useB ? paletteB : paletteA;
      let upper = 1;
      while (value > stops[upper][0]) upper++;
      const lower = upper - 1;
      const fraction = (value - stops[lower][0]) / (stops[upper][0] - stops[lower][0]);
      const threshold = (bayer[row % order][col % order] + 0.5) / (order * order);
      const [r, g, b] = palette[fraction >= threshold ? upper : lower];
      for (let py = top; py < Math.min(top + cell, height); py++) {
        let offset = (py * width + left) * channels;
        for (let px = left; px < Math.min(left + cell, width); px++) {
          pixels[offset] = r;
          pixels[offset + 1] = g;
          pixels[offset + 2] = b;
          offset += channels;
        }
      }
    }
  }

  return sharp(pixels, { raw: { width, height, channels } });
}

function type(
  x,
  y,
  text,
  size,
  { fill = muted, weight = 500, tracking = 0, anchor = "start", font = "Avenir Next, Avenir" } = {},
) {
  return `<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" letter-spacing="${tracking}" text-anchor="${anchor}">${text}</text>`;
}

const width = 2400;
const height = 1200;
const paper = "#E3F7FF";
const label = (x, y, words, size = 48, fill = muted) =>
  type(x, y, words, size, { fill, weight: 600 });
const centered = (x, y, words, size = 48) =>
  type(x, y, words, size, { fill: paper, weight: 600, anchor: "middle" });
const title = (y, words) => label(120, y, words, 108, paper);
const line = (d, stroke = rule, weight = 4) =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${weight}" stroke-linecap="square" stroke-linejoin="miter"/>`;
const rect = (x, y, w, h, fill = ink, stroke = "none") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="4"/>`;
const mono = (x, y, words, fill = muted) =>
  type(x, y, words, 44, { fill, font: "Menlo, monospace" });
const lime = "#D9FF5E";

const page = [
  rect(1090, 327, 1118, 698, "#101732", "#5477AA"),
  rect(1092, 329, 1114, 195),
  label(1130, 435, "Alerts", 74, paper),
  label(1690, 437, "2", 84, lime),
  mono(1690, 493, "For you"),
  label(2010, 437, "3", 84, paper),
  mono(2010, 493, "Firing"),
  rect(1092, 524, 210, 77, "#243358"),
  mono(1118, 576, "Firing", paper),
  mono(1325, 576, "Resolved"),
  rect(1092, 601, 456, 164, "#1B294C"),
  line("M1092 524H2206M1092 601H1550M1550 524V1025M1092 765H1550M1092 885H1550"),
  label(1130, 662, "Disk full on db-2", 46, paper),
  rect(1130, 685, 183, 56, "#7DFBC4"),
  mono(1142, 728, "Firing", ink),
  label(1130, 837, "API latency", 46, paper),
  label(1130, 956, "Queue backlog", 46, paper),
  label(1590, 615, "Disk full on db-2", 59, paper),
  mono(1590, 699, "Paged", ice),
  label(1750, 699, "Database rota", 46, paper),
  rect(1590, 738, 578, 133, "#1B294C"),
  mono(1615, 790, "Sam", ice),
  label(1615, 846, "I am on it.", 48, paper),
  rect(1590, 912, 161, 77, "#1B294C", rule),
  mono(1604, 966, "Close", paper),
  rect(1771, 912, 397, 77, lime),
  mono(1784, 966, "Start a thread", ink),
].join("");

const programEdge = 434;
const pageOffset = 112;
const pageEdge = 1090 + pageOffset;

function stream(x, y, from, to, bow, rightward) {
  const t = clamp((x - programEdge) / (pageEdge - programEdge));
  const travel = rightward ? t : 1 - t;
  const arc = Math.sin(t * Math.PI);
  const center = mix(from, to, t) + bow * arc;
  const distance = y - center;
  const gather = smooth(0.65, 1, travel);
  const spread = 17 + 59 * smooth(0, 0.66, travel) - 48 * gather;
  const brightness = mix(0.39, 1, smooth(0.04, 0.96, travel));
  const fringe = Math.sign(bow) * arc * (31 + 29 * travel);
  return (
    brightness *
    (0.81 * ridge(distance, spread) +
      0.15 * ridge(distance, spread * 1.75) +
      0.2 * arc * ridge(distance - fringe, 15 + 9 * arc))
  );
}

const integrations = {
  name: "integrations",
  field(x, y) {
    if (x < programEdge - 6 || x >= pageEdge + 6) return 0;
    const calls = stream(x, y, 597, 561, -117, false) * (1 - smooth(655, 674, y));
    const answers = stream(x, y, 769, 785, 113, true) * smooth(742, 758, y);
    return Math.max(calls, answers) * smooth(292, 378, y) * (1 - smooth(980, 1100, y));
  },
  hue: (_x, y) => Number(y > 710),
  art: [
    title(173, "Turn programs into pages"),
    label(124, 258, "Clankmate runs your program and gives it a page.", 51),
    rect(86, 528, 348, 350, "#101732", "#5477AA"),
    mono(112, 613, ">_", ice),
    label(112, 709, "Your program", 48, paper),
    label(112, 781, "Any language", 45),
    type(1040, 389, "Calls", 46, { fill: "#7DFBC4", anchor: "middle" }),
    type(538, 996, "Answers", 46, { fill: "#E3A6FF", anchor: "middle" }),
    centered(818, 723, "MCP on stdio", 48),
    `<g transform="translate(${pageOffset} 0)">${page}</g>`,
    line("M1232 1025V1094H1260", "#5477AA"),
    label(1285, 1111, "Agents read these items and run these actions.", 46, paper),
  ],
};

const branches = [
  { y: 416, name: "Claude Code" },
  { y: 616, name: "Codex" },
  { y: 816, name: "agy" },
  { y: 1016, name: "Pi" },
];

const skills = {
  name: "skills",
  field(x, y) {
    const t = smooth(800, 1770, x);
    return (
      Math.max(
        ...branches.map(({ y: end }, index) => {
          const center = mix(718, end, t);
          const distance = y - center;
          const width = 28 + 48 * Math.sin(t * Math.PI);
          const echo = (index - 1.5) * 27 * Math.sin(t * Math.PI);
          return 0.72 * ridge(distance, width) + 0.22 * ridge(distance - echo, width * 2.2);
        }),
      ) *
      smooth(299, 378, y) *
      smooth(785, 990, x) *
      (1 - smooth(1770, 1875, x))
    );
  },
  hue: (x, y) => smooth(660, 1010, y + 0.15 * (x - 1200)),
  art: [
    title(173, "One copy for all your agents"),
    label(124, 258, "The skills manager fixes broken links, duplicates and drifted copies.", 51),
    line("M792 718H836", ice, 6),
    rect(120, 576, 672, 281, ink, "#5477AA"),
    line("M178 674V626H231L253 648H316V700H178ZM178 674H316", ice, 6),
    label(177, 795, "~/.agents/skills", 68, paper),
    ...branches.map(({ y, name }) => label(1908, y + 20, name, 58, paper)),
  ],
};

const telemetry = {
  name: "no-telemetry",
  field(x, y) {
    const u = (x - 1716) / 515;
    const v = (y - 604) / 443;
    const angle = Math.atan2(v, u);
    const radius = (Math.abs(u) ** 3.6 + Math.abs(v) ** 3.6) ** (1 / 3.6);
    const bend = 0.065 * Math.sin(3 * angle + 0.9);
    const key = 0.6 + 0.4 * smooth(-1, 0.85, Math.cos(angle + 1.75));
    return (
      smooth(0.62, 0.79, radius) *
      (0.93 * ridge(radius - 0.93 - bend, 0.09) +
        0.54 * ridge(radius - 1.105 - bend, 0.046) +
        0.28 * ridge(radius - 1.2 - bend, 0.024)) *
      key
    );
  },
  hue: (x, y) => smooth(1260, 2130, x + 0.45 * (y - 604)),
  art: [
    title(318, "No telemetry sent"),
    label(125, 411, "Diagnostics stay on your machine.", 51),
    label(124, 578, "Removed", 48),
    ...["Product analytics", "Crash reporting", "Relay tracing", "Remote feedback"].map(
      (name, index) => label(124, 660 + index * 83, name, 54, paper),
    ),
    centered(1706, 581, "Local diagnostics", 57),
    centered(1706, 679, "Local trace file", 52),
  ],
};

await Promise.all(
  [integrations, skills, telemetry].map(({ name, art, field, hue }) => {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${art.join("")}</svg>`,
    );
    return drawField({ width, height, cell: 7, bayer: bayer8, field, hue })
      .composite([{ input: svg }])
      .removeAlpha()
      .png()
      .toFile(NodeURL.fileURLToPath(new URL(`${name}.png`, import.meta.url)));
  }),
);
