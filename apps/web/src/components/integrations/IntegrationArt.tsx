import { useEffect, useRef } from "react";

import { cn } from "../../lib/utils";

type Rgb = readonly [number, number, number];

// The brand's two ramps, each climbing out of the same ink.
const INK: Rgb = [7, 17, 38];
const ELECTRIC: ReadonlyArray<Rgb> = [
  INK,
  [11, 30, 74],
  [23, 71, 209],
  [25, 184, 242],
  [79, 240, 194],
  [214, 255, 107],
];
const ULTRAVIOLET: ReadonlyArray<Rgb> = [
  INK,
  [19, 11, 58],
  [58, 26, 166],
  [149, 96, 255],
  [201, 168, 255],
  [241, 230, 255],
];

const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28,
  52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7,
  39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

const COLUMNS = 144;
const ROWS = 54;

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return value >>> 0;
}

/** A repeatable stream of numbers in [0, 1), so one id always draws the same picture. */
function stream(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

type Field = (x: number, y: number) => number;

/** Broadcast rings spreading from a point near one edge. */
function rings(next: () => number): Field {
  const cx = 0.62 + next() * 0.3;
  const cy = 0.15 + next() * 0.5;
  const pitch = 20 + next() * 10;
  return (x, y) => {
    const distance = Math.hypot((x - cx) * (COLUMNS / ROWS), y - cy);
    const wave = 0.5 + 0.5 * Math.cos(distance * pitch);
    return Math.exp(-distance * 1.25) * (0.42 + 0.58 * wave) * 1.25;
  };
}

/** Ribbons that cross and part like lines of talk. */
function bands(next: () => number): Field {
  const phase = next() * 6;
  const sway = 0.7 + next() * 0.6;
  const lean = 0.5 + next() * 0.5;
  return (x, y) => {
    const ribbon = Math.sin(y * 13 + Math.sin(x * 4.2 + phase) * sway * 2.2 + x * lean * 5);
    const crest = (0.5 + 0.5 * ribbon) ** 1.6;
    return 0.1 + crest * (0.3 + 0.7 * x) * 0.95;
  };
}

/** Soft lights against the ink, for anything without a motif of its own. */
function glows(next: () => number): Field {
  const lights = [0, 1, 2].map(() => ({
    x: next(),
    y: next(),
    reach: 1.4 + next() * 1.6,
    power: 0.45 + next() * 0.5,
  }));
  return (x, y) =>
    lights.reduce(
      (total, light) =>
        total +
        light.power *
          Math.exp(-Math.hypot((x - light.x) * (COLUMNS / ROWS), y - light.y) * light.reach),
      0,
    );
}

/**
 * Which of the brand's two ramps an integration is drawn in. The two built-in motifs keep one
 * each, so they read as a pair; the rest fall where their id puts them.
 */
export function integrationRamp(id: string, icon: string | undefined): "electric" | "ultraviolet" {
  if (icon === "radio") return "electric";
  if (icon === "message") return "ultraviolet";
  return hash(id) % 2 === 0 ? "ultraviolet" : "electric";
}

function paint(canvas: HTMLCanvasElement, id: string, icon: string | undefined): void {
  const context = canvas.getContext("2d");
  if (context === null) return;
  const next = stream(hash(id));
  const motif = icon === "radio" ? rings(next) : icon === "message" ? bands(next) : glows(next);
  // Sinks into the ink toward the lower left, where the integration's name is set over it.
  const field: Field = (x, y) => motif(x, y) * Math.min(1, 0.06 + (1 - y) * 1.25 + x * 0.3);
  const ramp = integrationRamp(id, icon) === "electric" ? ELECTRIC : ULTRAVIOLET;
  const image = context.createImageData(COLUMNS, ROWS);
  const steps = ramp.length - 1;
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const value = Math.min(Math.max(field(column / COLUMNS, row / ROWS), 0), 0.999);
      const level = value * steps;
      const lower = Math.floor(level);
      const threshold = (BAYER_8[(row % 8) * 8 + (column % 8)]! + 0.5) / 64;
      const [red, green, blue] = ramp[level - lower > threshold ? lower + 1 : lower]!;
      const offset = (row * COLUMNS + column) * 4;
      image.data[offset] = red;
      image.data[offset + 1] = green;
      image.data[offset + 2] = blue;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}

/**
 * An integration's picture: a dithered field in the brand's colours, drawn once from its id so
 * each integration keeps a look of its own. Its icon picks the motif.
 */
export function IntegrationArt({
  id,
  icon,
  className,
}: {
  readonly id: string;
  readonly icon: string | undefined;
  readonly className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- draws into the canvas, which only exists after mount
  useEffect(() => {
    if (canvasRef.current !== null) paint(canvasRef.current, id, icon);
  }, [id, icon]);
  return (
    <canvas
      ref={canvasRef}
      width={COLUMNS}
      height={ROWS}
      aria-hidden
      className={cn("block size-full object-cover [image-rendering:pixelated]", className)}
    />
  );
}
