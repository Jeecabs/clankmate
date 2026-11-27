#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CLANKMATE_MARK_PATH } from "@t3tools/shared/clankmate-brand";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

const ADAPTIVE_CANVAS = 432;
const SPLASH_CANVAS = 1152;
const OUTPUT_DIRECTORY = "apps/mobile/assets";
const CHANNELS = ["dev", "nightly", "prod"] as const;

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const render = (layer: string, toPng: () => Promise<Buffer>) =>
  Effect.tryPromise({ try: toPng, catch: (cause) => new AndroidIconRenderError({ layer, cause }) });

const readLayer = Effect.fn("androidIcons.readLayer")(function* (
  repositoryRoot: string,
  channel: (typeof CHANNELS)[number],
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = yield* fs.readFile(
    path.join(repositoryRoot, "assets", channel, "app-icon.icon", "Assets", file),
  );
  return Buffer.from(source);
});

const renderForeground = (source: Buffer, size: number) => {
  // Keep the whole mark inside Android's 66dp circular safe zone on the 108dp canvas.
  const inset = Math.round(size * 0.11);
  return render("foreground", () =>
    sharp(source)
      .resize(size - 2 * inset, size - 2 * inset)
      .extend({
        top: inset,
        bottom: inset,
        left: inset,
        right: inset,
        background: "#00000000",
      })
      .png()
      .toBuffer(),
  );
};

const renderMonochrome = (size: number, inset: number) =>
  render("monochrome", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-inset} ${-inset} ${32 + 2 * inset} ${32 + 2 * inset}"><path fill="white" d="${CLANKMATE_MARK_PATH}"/></svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
  });

const exportAndroidIcons = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const write = Effect.fn("androidIcons.write")(function* (name: string, contents: Buffer) {
    yield* fs.writeFile(path.join(repositoryRoot, OUTPUT_DIRECTORY, name), contents);
    yield* Console.log(`wrote ${OUTPUT_DIRECTORY}/${name}`);
  });

  const mark = yield* readLayer(repositoryRoot, "prod", "text.svg");
  yield* write("android-icon-foreground.png", yield* renderForeground(mark, ADAPTIVE_CANVAS));
  yield* write("android-icon-mark.png", yield* renderMonochrome(ADAPTIVE_CANVAS, 12));
  yield* write("android-notification-icon.png", yield* renderMonochrome(96, 1));

  const splashMark = yield* renderForeground(mark, SPLASH_CANVAS);
  for (const channel of CHANNELS) {
    const plate = yield* readLayer(repositoryRoot, channel, "background.svg");
    const background = yield* render(`${channel} background`, () =>
      sharp(plate).resize(ADAPTIVE_CANVAS, ADAPTIVE_CANVAS).png().toBuffer(),
    );
    const splash = yield* render(`${channel} splash`, async () => {
      const resized = await sharp(plate).resize(SPLASH_CANVAS, SPLASH_CANVAS).png().toBuffer();
      return sharp(resized)
        .composite([{ input: splashMark }])
        .png()
        .toBuffer();
    });

    yield* write(`android-icon-background-${channel}.png`, background);
    yield* write(`android-splash-icon-${channel}.png`, splash);
  }
});

if (import.meta.main) {
  exportAndroidIcons.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
