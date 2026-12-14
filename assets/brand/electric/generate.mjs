import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

const require = NodeModule.createRequire(new URL("../../../scripts/package.json", import.meta.url));
const sharp = require("sharp");
const output = new URL("./", import.meta.url);
const repo = new URL("../../../", import.meta.url);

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
  mask,
}) {
  const channels = mask ? 4 : 3;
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
      if (mask && !mask(x, y)) continue;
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
          if (mask) pixels[offset + 3] = 255;
          offset += channels;
        }
      }
    }
  }

  return sharp(pixels, { raw: { width, height, channels } });
}

function orbit(x, y, angle, flatten, radius, width) {
  const u = x * Math.cos(angle) + y * Math.sin(angle);
  const v = -x * Math.sin(angle) + y * Math.cos(angle);
  const arc = Math.hypot(u, v / flatten);
  return ridge(arc - radius, width);
}

function induction(x, y) {
  const r = Math.hypot(x, y);
  const z = Math.sqrt(Math.max(0, 1 - r * r));
  const latitude = 0.63 * x + 0.74 * y - 0.36 * z + 0.17 * Math.sin(3 * x - 2.2 * z);
  const key = smooth(-0.86, 0.68, -0.45 * x - 0.8 * y + 0.41 * z);
  const front = smooth(0, 0.075, 1 - r);
  const belt = ridge(latitude + 0.1, 0.115);
  const returnBelt = ridge(latitude - 0.37, 0.18);
  const edge = ridge(r - 0.976, 0.07) * smooth(-0.75, 0.68, x - y);
  const body = front * (0.12 + 0.31 * key + (0.5 + 0.12 * key) * belt + 0.33 * returnBelt);
  const ring = 0.48 * orbit(x, y, -0.46, 0.48, 1.5, 0.036);
  const echo = 0.17 * orbit(x, y, -0.46, 0.48, 1.66, 0.023);
  const foreground = smooth(-0.17, 0.09, y + x * 0.45);
  const energy = (ring + echo) * mix(1 - front, 1, foreground);
  return Math.max(body + 0.4 * edge, energy, 0.15 * ridge(r - 1.02, 0.19));
}

function flux(x, y) {
  const radius = Math.hypot(x, y);
  const u = 0.96 * x - 0.28 * y;
  const v = 0.28 * x + 0.96 * y;
  const warpedX = u + 0.23 * Math.sin(2.5 * v + 0.8) + 0.12 * Math.sin(4 * u + 2 * v);
  const warpedY = 1.15 * v - 0.19 * Math.cos(3.3 * u - 0.5);
  const distance = Math.hypot(warpedX, warpedY);
  const angle = Math.atan2(warpedY, warpedX);
  const crest = 0.78 + 0.12 * Math.cos(2 * angle + 0.24);
  const light = 0.36 + 0.64 * smooth(-0.98, 0.56, Math.sin(angle - 0.71));
  const shell =
    (0.31 * ridge(distance - crest, 0.35) + 0.71 * ridge(distance - crest, 0.11)) * light;
  const folds =
    0.54 *
    ridge(distance - crest - 0.28 - 0.045 * Math.sin(3 * angle), 0.068) *
    smooth(-0.8, 0.6, -Math.sin(angle + 0.67));
  const filaments =
    0.37 * ridge(distance - crest - 0.43, 0.026) * smooth(-0.35, 0.74, Math.cos(angle + 0.6));
  const inner = 0.32 * ridge(distance - crest + 0.3, 0.09) * smooth(-0.5, 0.9, Math.sin(angle + 1));
  const jolt = 0.05 * ridge(angle - 1.95, 0.29) * ridge(distance - crest, 0.06);
  return (0.943 * shell + jolt + folds + inner + filaments) * (1 - smooth(1.2, 1.7, radius));
}

function shear(x, y) {
  const r = Math.hypot(x, y);
  const angle = Math.atan2(y, x) - 0.8 * Math.exp(-r * r);
  const u = r * Math.cos(angle);
  const v = r * Math.sin(angle);
  const thick = Math.hypot(0.9 * u, 1.24 * v);
  const center = 0.67 + 0.15 * Math.sin(3 * angle);
  const first = ridge(thick - center, 0.16) * (0.55 + 0.45 * Math.sin(angle * 2 - 0.85));
  const second = ridge(thick - center - 0.34, 0.115) * (0.5 + 0.5 * Math.cos(angle + 1.35));
  const light = 0.33 * ridge(thick - center, 0.4) * smooth(-0.8, 0.65, -x - y);
  return (first + 0.58 * second + light) * (1 - smooth(1.12, 1.55, r));
}

function contact(x, y) {
  const a = Math.hypot(x + 0.35, y - 0.27);
  const b = Math.hypot(x - 0.34, y + 0.23);
  const r = Math.hypot(x, y);
  const squeeze = 0.052 * Math.sin(7.5 * x + 4 * y);
  const first = ridge(a - 0.83 - squeeze, 0.14) * smooth(-0.73, 0.37, x - y);
  const second = ridge(b - 0.9 + squeeze, 0.15) * smooth(-0.75, 0.38, y - 0.47 * x);
  const moire = Math.cos(21 * (a - b) - 4.5 * r);
  const crossing = first * second * (0.52 + 0.25 * moire);
  const halo = 0.22 * ridge(r - 0.68, 0.39) * smooth(-0.85, 0.7, x - y);
  return 0.78 * Math.max(first, second) + crossing + halo;
}

const studies = [
  { name: "induction", field: induction, cell: 5, stops: ramp },
  {
    name: "flux",
    field: flux,
    cell: 7,
    stops: ramp.map(([at, hex], i) => [at, i === 3 ? "#314CF5" : hex]),
  },
  {
    name: "shear",
    field: shear,
    cell: 9,
    bayer: bayer8,
    stops: ramp.map(([at, hex], i) => [at, i === 5 ? "#10BDEB" : hex]),
  },
  {
    name: "contact",
    field: contact,
    cell: 4,
    bayer: bayer8,
    stops: ramp.map(([at, hex], i) => [at, i === 6 ? "#92E7FD" : hex]),
  },
];

function fieldAt(field, centerX, centerY, radius) {
  return (x, y) => field((x - centerX) / radius, (y - centerY) / radius);
}

function save(image, name) {
  return image.png().toFile(NodeURL.fileURLToPath(new URL(name, output)));
}

async function renderStudies() {
  await NodeFSP.mkdir(new URL(".studies/", output), { recursive: true });
  for (const study of studies) {
    const image = drawField({
      ...study,
      width: 960,
      height: 760,
      field: fieldAt(study.field, 480, 380, 278),
    });
    await save(image, `.studies/${study.name}.png`);
  }
}

const tooth = [
  [3, 9],
  [8, 4],
  [25, 4],
  [26, 5],
  [20, 11],
  [15, 11],
  [15, 16],
  [6, 25],
  [3, 22],
];
// The jaws sit apart along the seam so the split survives at 32 px.
const seamGap = 0.6;
const jaws = [
  tooth.map(([x, y]) => [x - seamGap, y - seamGap]),
  tooth.map(([x, y]) => [32 - x + seamGap, 32 - y + seamGap]),
];
const jawHue = (x, y) => (x + y > 1024 ? 1 : 0);
// The ultraviolet jaw runs darker so it stays saturated beside the cyan one.
const jawLight = (x, y) => markLight(x, y) - 0.2 * jawHue(x, y);
function fluxHue(x, y) {
  return smooth(-0.55, 0.75, 0.6 * x - 0.75 * y + 0.25 * Math.sin(2.4 * x + 1.3 * y));
}
const jawPaths = jaws.map((shape) => `M${shape.map((point) => point.join(" ")).join("L")}Z`);
const markPath = jawPaths.join("");

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, previous = polygon.length - 1; i < polygon.length; previous = i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[previous];
    if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
  }
  return inside;
}

function inMark(x, y, size) {
  const u = 16 + ((x - 512) * 32) / size;
  const v = 16 + ((y - 512) * 32) / size;
  return jaws.some((shape) => pointInPolygon(u, v, shape));
}

function markLight(x, y) {
  const u = (x - 512) / 400;
  const v = (y - 512) / 400;
  const seam = v + 0.56 * u + 0.16 * Math.sin(3.6 * u) + 0.04;
  const beam = ridge(seam, 0.55);
  const jolt = ridge(u + 0.1, 0.34) * ridge(seam, 0.19);
  const returnLight = ridge(seam + 0.78, 0.44) * smooth(0.03, 0.8, -u);
  return (
    0.55 + 0.35 * beam + 0.095 * jolt + 0.146 * returnLight + 0.04 * smooth(-0.8, 0.65, -u - v)
  );
}

// Cap height 76, x-height 56, with shared chamfers and staggered joins.
const glyphs = {
  C: [60, "M15 0H53L60 7V21H45V15H22L15 22V54L22 61H45V55H60V69L53 76H15L0 61V15Z"],
  l: [24, "M0 0H15V59L18 62H24V76H8L0 68Z"],
  a: [
    53,
    "M12 20H42L53 31V76H42L38 72L33 76H10L0 66V51L10 41H38V36L35 33H16L12 37H1V31ZM18 53L14 57V61L18 65H32L38 60V53Z",
  ],
  n: [54, "M0 20H12L16 25L22 20H41L54 33V76H39V40L33 34H23L15 41V76H0Z"],
  k: [55, "M0 0H15V45H19L37 20H54L35 47L55 76H37L20 55H15V76H0Z"],
  m: [
    77,
    "M0 20H12L16 25L22 20H34L43 27L51 20H65L77 32V76H62V39L57 34H51L46 39V76H31V39L26 34H21L15 40V76H0Z",
  ],
  t: [40, "M10 8H25V20H40V33H25V58L29 62H40V76H21L10 65V33H0V20H10Z"],
  e: [
    53,
    "M12 20H41L53 32V53H15V59L20 64H36L41 59H53V65L42 76H12L0 64V32ZM19 33L15 37V42H39V37L35 33Z",
  ],
};
const spacing = [7, 7, 6, 7, 6, 7, 5, 6, 0];
let wordWidth = 0;
const wordGlyphs = Array.from("Clankmate", (letter, index) => {
  const [width, path] = glyphs[letter];
  const glyph = { x: wordWidth, path };
  wordWidth += width + spacing[index];
  return glyph;
});
const wordPaths = wordGlyphs
  .map(({ x, path }) => `<path transform="translate(${x} 0)" d="${path}"/>`)
  .join("");

function svg(width, height, content, attributes = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${attributes}>${content}</svg>\n`;
}

function symbol(x, y, size, fill = ice) {
  return `<path transform="translate(${x} ${y}) scale(${size / 32})" fill="${fill}" d="${markPath}"/>`;
}

function wordmark(x, y, scale, fill = ice) {
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="${fill}" fill-rule="evenodd">${wordPaths}</g>`;
}

function type(
  x,
  y,
  text,
  size,
  { fill = muted, weight = 500, tracking = 0, anchor = "start" } = {},
) {
  return `<text x="${x}" y="${y}" font-family="Avenir Next, Avenir" font-size="${size}" font-weight="${weight}" fill="${fill}" letter-spacing="${tracking}" text-anchor="${anchor}">${text}</text>`;
}

const overlay = (width, height, content) => ({
  input: Buffer.from(svg(width, height, content)),
  top: 0,
  left: 0,
});
const layer = (input, left, top) => ({ input, left, top });
const panelShape =
  "M318 100H706C847 100 924 177 924 318V706C924 847 847 924 706 924H318C177 924 100 847 100 706V318C100 177 177 100 318 100Z";

const channels = {
  prod: { base: ink, rim: rule, macIcon: "app-icon.png", flatJaws: ["#7DFBC4", "#C07CFF"] },
  nightly: {
    base: "#211140",
    rim: "#573580",
    macIcon: "app-icon-nightly.png",
    flatJaws: ["#E3A6FF", "#9B55FF"],
  },
  dev: {
    base: "#0A2F56",
    rim: "#21618C",
    macIcon: "app-icon-dev.png",
    flatJaws: ["#22DDF5", "#D9FF5E"],
  },
};

function makePlate(channel) {
  // Low-lit plate: ultraviolet behind the cyan jaw, blue behind the violet one.
  const withBase = (stops) => [[0, channel.base], [0.14, channel.base], ...stops.slice(2)];
  return drawField({
    width: 1024,
    height: 1024,
    cell: 8,
    ...(channel === channels.prod ? {} : { stops: withBase(ramp), stopsB: withBase(rampB) }),
    field: (x, y) =>
      0.04 +
      0.15 * ridge(Math.hypot(x - 170, y - 150) / 620, 0.8) +
      0.13 * ridge(Math.hypot(x - 880, y - 900) / 620, 0.8),
    hue: (x, y) => 1 - smooth(-0.25, 0.25, (x + y - 1024) / 1024),
  });
}

async function makeIcon(channel, plate, shape) {
  const crop = overlay(1024, 1024, `<path fill="${ice}" d="${panelShape}"/>`);
  const rim = `<path d="${panelShape}" transform="translate(5 5) scale(.99)" fill="none" stroke="${channel.rim}" stroke-width="8"/>`;
  return sharp(
    await sharp(plate)
      .ensureAlpha()
      .composite([{ ...crop, blend: "dest-in" }])
      .png()
      .toBuffer(),
  ).composite([overlay(1024, 1024, rim), layer(shape, 0, 0)]);
}

function embeddedPng(png, width, height) {
  return `<image width="${width}" height="${height}" xlink:href="data:image/png;base64,${png.toString("base64")}"/>`;
}

const xlink = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

function composerProject(base) {
  const p3 = rgb(base)
    .map((component) => (component / 255).toFixed(5))
    .join(",");
  return `{
  "fill": {
    "solid": "display-p3:${p3},1.00000"
  },
  "groups": [
    {
      "layers": [
        {
          "glass": false,
          "image-name": "text.svg",
          "name": "Mark",
          "position": {
            "scale": 1,
            "translation-in-points": [0, 0]
          }
        },
        {
          "glass": false,
          "image-name": "background.svg",
          "name": "Background",
          "position": {
            "scale": 1,
            "translation-in-points": [0, 0]
          }
        }
      ],
      "shadow": { "kind": "neutral", "opacity": 0 },
      "translucency": { "enabled": false, "value": 0.5 }
    }
  ],
  "supported-platforms": {
    "circles": ["watchOS"],
    "squares": "shared"
  }
}
`;
}

async function renderChannelIcons() {
  const shape = await drawField({
    width: 1024,
    height: 1024,
    cell: 8,
    field: jawLight,
    hue: jawHue,
    mask: (x, y) => inMark(x, y, 760),
  })
    .png()
    .toBuffer();
  for (const [channel, palette] of Object.entries(channels)) {
    const plate = await makePlate(palette).png().toBuffer();
    const project = new URL(`assets/${channel}/app-icon.icon/`, repo);
    const smallIcon = svg(
      32,
      32,
      [
        "<title>Clankmate</title>",
        `<rect width="32" height="32" rx="7" fill="${palette.base}"/>`,
        ...jawPaths.map((path, index) => `<path fill="${palette.flatJaws[index]}" d="${path}"/>`),
      ].join(""),
      'role="img"',
    );
    const smallIconPath = channel === "prod" ? "logo.svg" : "favicon.svg";
    const macIcon = await makeIcon(palette, plate, shape);
    await Promise.all([
      save(macIcon, palette.macIcon),
      NodeFSP.writeFile(new URL("icon.json", project), composerProject(palette.base)),
      NodeFSP.writeFile(
        new URL("Assets/background.svg", project),
        svg(1024, 1024, embeddedPng(plate, 1024, 1024), xlink),
      ),
      NodeFSP.writeFile(
        new URL("Assets/text.svg", project),
        svg(1024, 1024, embeddedPng(shape, 1024, 1024), xlink),
      ),
      NodeFSP.writeFile(new URL(`assets/${channel}/${smallIconPath}`, repo), smallIcon),
    ]);
  }
}

async function renderDmgBackground(channel) {
  const nightly = channel === "nightly";
  const glow = await drawField({
    width: 640,
    height: 432,
    cell: 2,
    bayer: bayer8,
    field: (x, y) =>
      0.17 * ridge((y - 315 + 0.16 * (x - 320)) / 82, 0.8) * ridge((x - 330) / 360, 0.85),
    hue: (x) => smooth(90, 530, nightly ? 640 - x : x),
  })
    .png()
    .toBuffer();
  const instructions = { fill: ice, anchor: "middle" };
  const body = [
    embeddedPng(glow, 640, 432),
    symbol(30, 24, 23),
    wordmark(58, 28, 0.2),
    ...(nightly
      ? [type(608, 39, "NIGHTLY", 10, { fill: "#E3A6FF", anchor: "end", tracking: 1.4 })]
      : []),
    type(320, 104, "Drag Clankmate into Applications.", 22, { ...instructions, weight: 600 }),
    `<path d="M270 206Q320 181 370 206M357 190L370 206L350 210" stroke="${ice}" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    type(320, 367, "Once copied, open it from Applications.", 12, { ...instructions, fill: muted }),
  ].join("\n  ");
  await NodeFSP.writeFile(
    new URL(`apps/desktop/resources/dmg/dmg-background-${channel}.svg`, repo),
    `<svg xmlns="http://www.w3.org/2000/svg" ${xlink} width="1280" height="864" viewBox="0 0 640 432">\n  ${body}\n</svg>\n`,
  );
}

async function writeAppBrandPaths() {
  const glyphs = wordGlyphs
    .map(({ x, path }) => {
      const line = `  { x: ${x}, path: "${path}" },`;
      return line.length <= 100 ? line : `  {\n    x: ${x},\n    path: "${path}",\n  },`;
    })
    .join("\n");
  await NodeFSP.writeFile(
    new URL("packages/shared/src/clankmate-brand.ts", repo),
    `// Generated by assets/brand/electric/generate.mjs.
export const CLANKMATE_MARK_PATH =
  "${markPath}";

export const CLANKMATE_WORDMARK_WIDTH = ${wordWidth};
export const CLANKMATE_WORDMARK_HEIGHT = 76;
export const CLANKMATE_WORDMARK_GLYPHS = [
${glyphs}
];
`,
  );
}

function wallpaperField(x, y) {
  const wakeAxis = y + 0.17 + 0.36 * (x + 0.34) + 0.2 * Math.sin(2.2 * x - 0.5);
  const release = smooth(-2.25, -0.83, x) * (1 - smooth(-0.9, -0.36, x));
  const wake = release * (0.24 * ridge(wakeAxis, 0.072) + 0.105 * ridge(wakeAxis - 0.11, 0.044));
  const echo =
    0.18 *
    orbit(x + 0.06, y - 0.1, -0.39, 0.72, 1.27, 0.025) *
    smooth(-1.12, 0.68, x) *
    smooth(-0.28, 0.78, y);
  return Math.max(wake, flux(x, y), echo);
}

async function renderIdentity() {
  await NodeFSP.writeFile(
    new URL("mark.svg", output),
    svg(32, 32, `<title>Clankmate mark</title>${symbol(0, 0, 32)}`, 'role="img"'),
  );
  await NodeFSP.writeFile(
    new URL("wordmark.svg", output),
    svg(wordWidth, 76, `<title>Clankmate</title>${wordmark(0, 0, 1)}`, 'role="img"'),
  );

  await save(
    drawField({
      width: 1024,
      height: 1024,
      cell: 8,
      field: jawLight,
      hue: jawHue,
      mask: (x, y) => inMark(x, y, 1024),
    }),
    "mark.png",
  );
  await renderChannelIcons();
  await Promise.all([
    renderDmgBackground("latest"),
    renderDmgBackground("nightly"),
    writeAppBrandPaths(),
  ]);

  const heroField = drawField({
    width: 2400,
    height: 1200,
    cell: 6,
    field: fieldAt(flux, 1745, 622, 468),
    hue: fieldAt(fluxHue, 1745, 622, 468),
  });
  const heroType = [
    symbol(137, 360, 100),
    wordmark(145, 507, 1.71),
    type(145, 703, "Put your coding agents to work.", 48, { fill: ice }),
  ].join("");
  await save(heroField.composite([overlay(2400, 1200, heroType)]), "hero.png");

  const wallpaper = drawField({
    width: 3840,
    height: 2160,
    cell: 10,
    field: (x, y) => wallpaperField((x - 2200) / 1120, (y - 1084) / 918),
    hue: (x, y) => fluxHue((x - 2200) / 1120, (y - 1084) / 918),
  });
  await save(wallpaper, "wallpaper.png");
  await renderBoard();
}

async function renderBoard() {
  const icon = sharp(NodeURL.fileURLToPath(new URL("app-icon.png", output)));
  const hero = sharp(NodeURL.fileURLToPath(new URL("hero.png", output)));
  const paper = sharp(NodeURL.fileURLToPath(new URL("wallpaper.png", output)));
  const [icon1024, icon128, icon32, heroThumb, crop] = await Promise.all([
    icon.clone().png().toBuffer(),
    icon.clone().resize(128).png().toBuffer(),
    icon.clone().resize(32).png().toBuffer(),
    hero.resize(1040, 520).png().toBuffer(),
    paper.extract({ left: 1460, top: 1360, width: 520, height: 290 }).png().toBuffer(),
  ]);
  const divider = (x1, y1, x2, y2) =>
    `<path d="M${x1} ${y1}H${x2}V${y2}" stroke="${rule}" stroke-width="1" fill="none"/>`;
  const label = (x, y, text) => type(x, y, text, 25, { tracking: 1.6 });
  const swatches = [...ramp, ...rampB.slice(1)]
    .map(([, hex], i, all) => {
      const w = 2200 / all.length;
      const x = 100 + i * w;
      return (
        `<rect x="${x}" y="1350" width="${w + 1}" height="51" fill="${hex}"/>` +
        type(x + 6, 1436, hex, 19)
      );
    })
    .join("");
  const print = [
    symbol(75, 66, 180),
    wordmark(301, 100, 1.64),
    type(1260, 225, "Electric", 76, { fill: ice, weight: 600 }),
    label(100, 264, "FLAT MARK"),
    label(301, 264, "WORDMARK"),
    divider(100, 291, 2300, 291),
    divider(1190, 335, 1190, 1269),
    label(100, 349, "DOCK ICON"),
    label(100, 386, "1024 PX"),
    label(1260, 349, "HERO"),
    `<rect x="1259.5" y="371.5" width="1041" height="521" fill="none" stroke="${rule}"/>`,
    label(1260, 923, "DITHER AT 1:1"),
    label(1840, 923, "SMALL SIZES"),
    type(1840, 1138, "128 px", 25),
    type(2052, 1138, "32 px", 25),
    symbol(2172, 1075, 32),
    type(2172, 1138, "32 px flat", 25),
    divider(100, 1280, 2300, 1280),
    label(100, 1330, "COLOUR RAMP"),
    `<rect x="99.5" y="1349.5" width="2201" height="52" fill="none" stroke="${rule}"/>`,
    swatches,
  ].join("");
  const image = sharp({
    create: { width: 2400, height: 1500, channels: 3, background: ink },
  }).composite([
    layer(icon1024, 82, 280),
    layer(heroThumb, 1260, 372),
    layer(crop, 1260, 946),
    layer(icon128, 1840, 980),
    layer(icon32, 2052, 1075),
    overlay(2400, 1500, print),
  ]);
  await save(image, "board.png");
}

if (process.argv.includes("--studies")) {
  await renderStudies();
} else {
  await renderIdentity();
}
