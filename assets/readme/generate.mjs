// Renders the README banners, the site's social card and its touch icon from the rendered scenes in
// site/media. Run it again after changing a scene or the display type:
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

// Every scene is drawn four by three, so a width and a corner place it.
const outputs = [
  {
    ...mark(new URL("hero.png", readme), 1600, 680),
    lines: hero,
    box: { right: -62, top: 4, width: 896 },
  },
  {
    ...mark(new URL("social.png", media), 1200, 630),
    lines: hero,
    box: { right: -46, top: 62, width: 676 },
  },
  {
    ...mark(new URL("touch-icon.png", media), 180, 180),
    lines: [],
    cell: 1,
    box: { right: -32, top: -1, width: 244 },
  },
  scene("integrations", "plug", ink, text, ["Write a", "program.", "Get a page."]),
  scene("skills", "skills", lilac, ink, ["One skill.", "Every agent."]),
  scene("browser", "pinned", ink, text, ["Your browser.", "Their own tab."]),
  scene("no-telemetry", "sealed", ice, ink, ["It doesn’t", "phone home."]),
];

function mark(file, width, height) {
  return { file, width, height, art: "mark", cell: 2, field: ink, colour: text, logo: width > 400 };
}
function scene(name, art, field, colour, lines) {
  const file = new URL(`${name}.png`, readme);
  const box = { right: 40, top: 12, width: 714 };
  return { file, width: 1600, height: 560, cell: 2, lines, art, field, colour, box };
}

function page({ width, height, lines, logo, field, colour, box }) {
  const size = logo ? Math.round(width * 0.076) : 104;
  const edge = Math.round(width * 0.052);
  return `<!doctype html><meta charset="utf-8" /><style>
    @font-face { font-family: Display; src: url(/fonts/clankmate-display.woff2); }
    * { margin: 0; }
    body { position: relative; width: ${width}px; height: ${height}px; overflow: hidden;
      background: ${field}; color: ${colour}; font-family: Display; }
    .art { position: absolute; right: ${box.right}px; top: ${box.top}px; width: ${box.width}px; aspect-ratio: 4 / 3; }
    canvas { position: absolute; top: 0; left: 0; image-rendering: pixelated; }
    h1 { position: absolute; left: ${edge}px; font: 400 ${size}px / 1 Display; white-space: nowrap;
      ${logo ? `bottom: ${edge}px` : "top: 50%; translate: 0 -50%"}; }
    .logo { position: absolute; left: ${edge}px; top: ${edge}px; display: flex; align-items: center;
      gap: 0.35em; color: ${ice}; font-size: ${Math.round(size * 0.47)}px; line-height: 1; }
    .logo img { width: 1.12em; }
  </style>
  <div class="art"><canvas></canvas></div>
  ${logo ? `<div class="logo"><img src="/mark.svg" alt="" />Clankmate</div>` : ""}
  <h1>${lines.join("<br />")}</h1>`;
}

/** Runs in the page: draws the scene's last frame and keeps it on screen until the capture. */
async function draw({ art, cell }) {
  const { createScene } = await import("/clank.js");
  await document.fonts.ready;
  const source = `/media/${art}.avif`;
  const stage = await createScene(document.querySelector("canvas"), {
    source,
    columns: 8,
    rows: 4,
    cell,
  });
  stage.resize();
  const paint = () => {
    stage.draw(31);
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
