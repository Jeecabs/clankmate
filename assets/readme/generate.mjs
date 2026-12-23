// Renders the README banners, the site's social card and its touch icon from the live art in
// site/clank.js. Run it again after changing the mark, a scene or the display type:
//   node assets/readme/generate.mjs
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

const require = NodeModule.createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright");

const site = new URL("../../site/", import.meta.url);
const readme = new URL("./", import.meta.url);
const media = new URL("media/", site);
const ink = "#071126";
const text = "#e9f1ff";
const ice = "#adf3ff";
const lilac = "#c9a8ff";
const hero = ["Your agents,", "on the tools."];

const outputs = [
  { file: new URL("hero.png", readme), width: 1600, height: 680, cell: 4, lines: hero, logo: true },
  {
    file: new URL("social.png", media),
    width: 1200,
    height: 630,
    cell: 3,
    lines: hero,
    logo: true,
  },
  { file: new URL("touch-icon.png", media), width: 180, height: 180, cell: 1, lines: [] },
  scene("integrations", "plug", ink, text, ["Write a", "program.", "Get a page."]),
  scene("skills", "skills", lilac, ink, ["One skill.", "Every agent."]),
  scene("browser", "pinned", ink, text, ["Your browser.", "Their own tab."]),
  scene("no-telemetry", "sealed", ice, ink, ["It doesn’t", "phone home."]),
];

function scene(name, art, field, colour, lines) {
  const file = new URL(`${name}.png`, readme);
  return { file, width: 1600, height: 560, cell: 2, lines, art, field, colour };
}

function page({ width, height, lines, logo, art, field = ink, colour = text }) {
  const size = art ? 104 : Math.round(width * 0.076);
  const edge = Math.round(width * 0.052);
  return `<!doctype html><meta charset="utf-8" /><style>
    @font-face { font-family: Display; src: url(/fonts/clankmate-display.woff2); }
    * { margin: 0; }
    body { position: relative; width: ${width}px; height: ${height}px; overflow: hidden;
      background: ${field}; color: ${colour}; font-family: Display; }
    .art { position: absolute; ${art ? "right: 40px; top: 12px; width: 714px; height: 536px" : "inset: 0"}; }
    canvas { position: absolute; top: 0; left: 0; image-rendering: pixelated; }
    h1 { position: absolute; left: ${edge}px; font: 400 ${size}px / 1 Display; white-space: nowrap;
      ${art ? "top: 50%; translate: 0 -50%" : `bottom: ${edge}px`}; }
    .logo { position: absolute; left: ${edge}px; top: ${edge}px; display: flex; align-items: center;
      gap: 0.35em; color: ${ice}; font-size: ${Math.round(size * 0.47)}px; line-height: 1; }
    .logo img { width: 1.12em; }
  </style>
  <div class="art"><canvas></canvas></div>
  ${logo ? `<div class="logo"><img src="/mark.svg" alt="" />Clankmate</div>` : ""}
  <h1>${lines.join("<br />")}</h1>`;
}

/** Runs in the page: draws the settled pose and keeps it on screen until the capture. */
async function draw({ art, cell, lines }) {
  const { createMark, createScene } = await import("/clank.js");
  const canvas = document.querySelector("canvas");
  await document.fonts.ready;
  const source = `/media/${art}.avif`;
  const stage = art
    ? await createScene(canvas, { source, columns: 8, rows: 4, cell })
    : createMark(canvas, cell);
  const rest = { apart: 0, roll: 0, flash: 0, ring: 9, sparks: [] };
  const pose = lines.length
    ? {
        ...rest,
        x: innerWidth / innerHeight / 4,
        y: 0,
        scale: 1.04,
        yaw: -0.5,
        pitch: 0.28,
        light: -0.1,
      }
    : { ...rest, x: 0, y: 0, scale: 0.98, yaw: -0.3, pitch: 0.18, light: 0 };
  stage.resize();
  const paint = () => {
    stage.draw(art ? 31 : pose);
    requestAnimationFrame(paint);
  };
  paint();
}

const types = {
  js: "text/javascript",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  avif: "image/avif",
};
const browser = await chromium.launch({ args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
await Promise.all(
  outputs.map(async (output) => {
    const { width, height, file } = output;
    const tab = await browser.newPage({ viewport: { width, height } });
    await tab.route("http://site.local/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: page(output) });
      const body = await NodeFSP.readFile(new URL(`.${pathname}`, site));
      return route.fulfill({ contentType: types[pathname.split(".").at(-1)], body });
    });
    await tab.goto("http://site.local/");
    await tab.evaluate(draw, output);
    await tab.waitForTimeout(400);
    await tab.screenshot({ path: NodeURL.fileURLToPath(file) });
  }),
);
await browser.close();
