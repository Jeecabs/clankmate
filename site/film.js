// The page as one shot. Each tall `.act` pins its `.stage` while you scroll through it, and its
// parts are drawn wherever the stage's `[data-spot]` box sits. Layout stays in the stylesheet.
//
// The big moves follow the scroll. The last inch does not: once a joint is close enough it lets go
// and slams, and that clank knocks the page, throws sparks and floods the room with a new colour.

import { createBody, createPile } from "./blocks.js";
import { createWorld, FIELDS, loadMachine } from "./world.js";

const root = document.documentElement;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const mix = (from, to, amount) => from + (to - from) * amount;
const smooth = (value) => value * value * (3 - 2 * value);
const between = (value, from, to) => smooth(clamp((value - from) / (to - from)));
const follow = (value, goal, rate, seconds) => mix(value, goal, 1 - Math.exp(-seconds * rate));
const TURN = Math.PI / 180;

const AGENTS = [
  "Claude Code",
  "Codex",
  "Cursor",
  "Antigravity",
  "OpenCode",
  "Grok Build",
  "Muse Code",
  "Kiro",
  "Pi",
  "fx",
  "GitHub Copilot",
];

// Matrices are column major, as WebGL reads them.
const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const grow = (s) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
function turn(axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === "x") return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
function times(...all) {
  return all.reduce((a, b) => {
    const out = new Array(16);
    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 4; row++) {
        out[column * 4 + row] =
          a[row] * b[column * 4] +
          a[4 + row] * b[column * 4 + 1] +
          a[8 + row] * b[column * 4 + 2] +
          a[12 + row] * b[column * 4 + 3];
      }
    }
    return out;
  });
}

/** A gap that tracks the scroll while open and falls shut, faster and faster, once released. */
function createJoint(weight) {
  return {
    weight,
    gap: Infinity,
    speed: 0,
    /** Returns true on the frame the joint slams. */
    step(seconds, wanted, released, force = 34) {
      // Not placed yet: start wherever the scroll already is.
      if (this.gap === Infinity) {
        this.gap = released ? 0 : wanted;
        return false;
      }
      if (!released) {
        this.speed = 0;
        this.gap = follow(this.gap, wanted, 13, seconds);
        return false;
      }
      if (this.gap === 0) return false;
      this.speed += force * seconds;
      this.gap -= this.speed * seconds;
      if (this.gap > 0) return false;
      this.gap = 0;
      this.speed = 0;
      return true;
    },
    moving(wanted, released) {
      return released ? this.gap > 0 : Math.abs(this.gap - wanted) > 0.002;
    },
  };
}

const fit = (box, width, height) => Math.min(box.width / width, box.height / height);

/** Faded words stay in the page for screen readers, and tabbing to them scrolls them back. */
function fade(element, shown) {
  element.style.opacity = String(shown);
  element.style.pointerEvents = shown < 0.5 ? "none" : "";
}

const signals = (levels) => {
  const all = new Float32Array(16).fill(1);
  for (const [index, level] of Object.entries(levels)) all[index] = level;
  return all;
};

export async function startFilm({ canvas }) {
  const [machine] = await Promise.all([
    loadMachine(),
    document.fonts.load("72px 'Clankmate Display'"),
  ]);
  const world = createWorld(canvas, machine);
  if (!world) return false;
  world.warm();
  const { parts } = machine.manifest;

  const phone = matchMedia("(max-width: 900px)");
  const viewport = { width: 0, height: 0, cell: 2, coarse: 0, nav: 0 };
  const pointer = { x: 0, y: 0, atX: 0, atY: 0 };
  const scroll = { y: scrollY, speed: 0 };
  const shake = { x: 0, y: 0, vx: 0, vy: 0 };
  const room = { from: FIELDS.ink, to: FIELDS.ink, age: 9, x: 0, y: 0 };
  let opened = false;
  const ring = { x: 0, y: 0, radius: 0, strength: 0 };
  let sparks = [];
  let heat = 0;
  let awake = 0;
  let last = 0;
  let queued = 0;
  const slow = [];

  const labels = drawLabels();
  world.setLabels(labels.canvas);
  /** A page image as a texture. It fills in when the image arrives, and again if it is swapped. */
  function photo(id) {
    const image = document.getElementById(id);
    const picture = { texture: null };
    const take = () => {
      picture.texture = world.upload(image);
      wake();
    };
    image.loading = "eager";
    image.addEventListener("load", take);
    if (image.complete && image.naturalWidth) take();
    return picture;
  }

  /** A camera `distance` units back that puts the world's origin at a page point. */
  function lensAt({ x, y, scale, distance = 15 }) {
    const width = world.columns() * viewport.cell;
    const height = world.rows() * viewport.cell;
    return {
      lens: [
        (2 * scale * distance) / width,
        (2 * scale * distance) / height,
        (2 * (x + shake.x)) / width - 1,
        1 - (2 * (y + shake.y)) / height,
      ],
      eye: move(0, 0, -distance),
      distance,
      x,
      y,
      scale,
    };
  }
  /** Where a point of a model lands, in page pixels. */
  function project({ lens }, model, [x, y, z] = [0, 0, 0]) {
    const at = [0, 1, 2].map(
      (i) => model[i] * x + model[4 + i] * y + model[8 + i] * z + model[12 + i],
    );
    const width = world.columns() * viewport.cell;
    const height = world.rows() * viewport.cell;
    return {
      x: (((at[0] * lens[0]) / -at[2] + lens[2] + 1) / 2) * width,
      y: ((1 - ((at[1] * lens[1]) / -at[2] + lens[3])) / 2) * height,
    };
  }

  function strike({ x, y, weight, along = Math.PI / 4, spread = 1.1, size = 120, both = true }) {
    if (y < -200 || y > viewport.height + 200) return;
    const { cell } = viewport;
    const count = Math.round(4 + weight * 26);
    for (let i = 0; i < count; i++) {
      const side = both && i % 2 ? Math.PI : 0;
      const angle = along + side + (Math.random() - 0.5) * spread;
      const speed = (320 + Math.random() * 1100) * (0.4 + weight);
      const start = Math.random() * size;
      sparks.push({
        x: x / cell + (Math.cos(along + side) * start) / cell,
        y: world.rows() - y / cell + (Math.sin(along + side) * start) / cell,
        vx: (Math.cos(angle) * speed) / cell,
        vy: (Math.sin(angle) * speed) / cell,
        life: 0.25 + Math.random() * 0.6,
      });
    }
    sparks = sparks.slice(-40);
    if (weight < 0.4) return;
    heat = Math.max(heat, weight);
    Object.assign(ring, { x, y, radius: size * 0.4, strength: weight });
    shake.vx -= 520 * weight;
    shake.vy += 380 * weight;
  }

  function enterRoom(field, x, y) {
    if (room.to === field) return;
    Object.assign(room, { from: room.to, to: field, age: 0, x, y });
    paint();
  }
  function paint() {
    root.dataset.room = Object.keys(FIELDS)[room.to];
    const paper = getComputedStyle(root).getPropertyValue("--room");
    document.querySelector("meta[name=theme-color]").content = paper.trim();
  }

  const acts = [...document.querySelectorAll(".act")].map((element) => {
    const stage = element.querySelector(".stage");
    const play = ACTS[element.dataset.act]({
      world,
      parts,
      element,
      stage,
      labels,
      photo,
      lensAt,
      project,
      strike,
      phone,
      pointer,
      scroll,
      wake: () => wake(),
      heat: () => heat,
    });
    return { element, stage, play, spots: {}, top: 0, height: 0 };
  });

  function measure() {
    viewport.width = root.clientWidth;
    viewport.height = canvas.parentElement.clientHeight;
    const cells = (viewport.width * viewport.height) / (phone.matches ? 200000 : 430000);
    const wanted = Math.max(phone.matches ? 1.5 : 2, Math.sqrt(cells)) + viewport.coarse;
    viewport.cell = Math.max(1, Math.round(wanted * devicePixelRatio)) / devicePixelRatio;
    world.resize(viewport);
    for (const act of acts) {
      act.stage.style.translate = "";
      act.top = act.element.getBoundingClientRect().top + scrollY;
      act.height = act.element.offsetHeight;
      const base = act.stage.getBoundingClientRect();
      act.stageHeight = base.height;
      for (const spot of act.stage.querySelectorAll("[data-spot]")) {
        const box = spot.getBoundingClientRect();
        act.spots[spot.dataset.spot] = {
          x: box.left - base.left + box.width / 2,
          y: box.top - base.top + box.height / 2,
          width: box.width,
          height: box.height,
        };
      }
      act.play.measure?.(act.spots, { ...viewport, stage: act.stageHeight });
    }
    viewport.nav = document.querySelector(".nav").offsetHeight;
    wake();
  }

  function wake() {
    awake = 3;
    if (!queued) queued = requestAnimationFrame(frame);
  }
  function frame(now) {
    queued = 0;
    const gap = last ? (now - last) / 1000 : 1 / 60;
    const seconds = Math.min(0.04, gap);
    last = now;
    let busy = false;

    const before = scroll.y;
    scroll.y = follow(scroll.y, scrollY, 11, seconds);
    if (Math.abs(scroll.y - scrollY) < 0.4) scroll.y = scrollY;
    scroll.speed = follow(
      scroll.speed,
      (scroll.y - before) / seconds / viewport.height,
      9,
      seconds,
    );
    pointer.x = follow(pointer.x, pointer.atX, 6, seconds);
    pointer.y = follow(pointer.y, pointer.atY, 6, seconds);
    shake.vx += (-shake.x * 900 - shake.vx * 24) * seconds;
    shake.vy += (-shake.y * 900 - shake.vy * 24) * seconds;
    shake.x += shake.vx * seconds;
    shake.y += shake.vy * seconds;
    heat *= Math.exp(-seconds * 3.6);
    if (heat < 0.004) heat = 0;
    ring.radius += seconds * 2100;
    ring.strength *= Math.exp(-seconds * 3.4);
    room.age += seconds;
    sparks = sparks.filter((spark) => (spark.life -= seconds) > 0);
    for (const spark of sparks) {
      spark.vy -= (1500 / viewport.cell) * seconds;
      spark.x += spark.vx * seconds;
      spark.y += spark.vy * seconds;
    }

    // Parts dissolve below the nav, so it can hold the room's colour and hide words sliding under
    // it. It lets go while a flood crosses the screen.
    root.classList.toggle("flooding", room.age < 0.95);

    world.begin();
    let latest = { field: FIELDS.ink };
    for (const act of acts) {
      // The stage follows the real scroll, so parts stay locked to the words beside them.
      const travel = act.height - act.stageHeight;
      const top = act.top - scrollY;
      const stageTop = top > 0 ? top : Math.min(0, top + travel);
      const eased = clamp((scroll.y - act.top) / Math.max(1, travel));
      const arriving = clamp((act.top - scroll.y) / viewport.height, 0, 1);
      const entered = clamp((viewport.height - top) / act.stageHeight);
      const shown = stageTop < viewport.height && stageTop > -act.stageHeight;
      if (act.play.step({ seconds, progress: eased, arriving, entered, top: stageTop, shown }))
        busy = true;
      if (act.play.field !== undefined && act.play.closed()) latest = { ...act.play, act };
      if (shown) {
        world.layer();
        act.play.draw({ progress: eased, arriving, top: stageTop });
        act.stage.style.translate = `${shake.x.toFixed(2)}px ${shake.y.toFixed(2)}px`;
      }
    }
    if (!opened) {
      // Arriving part way down the page: the room is already the right colour.
      opened = true;
      room.from = room.to = latest.field;
      paint();
    } else if (latest.field !== room.to) {
      const origin = (latest.act?.play ?? acts.at(0).play).impact?.() ?? {
        x: viewport.width / 2,
        y: viewport.height / 2,
      };
      enterRoom(latest.field, origin.x, clamp(origin.y, -200, viewport.height + 200));
    }

    const { cell } = viewport;
    const farthest = Math.hypot(
      Math.max(room.x, viewport.width - room.x),
      Math.max(room.y, viewport.height - room.y),
    );
    const spreadBy = 1 - (1 - clamp(room.age / 0.95)) ** 2.4;
    world.finish({
      fields: [room.from, room.to],
      ceiling: viewport.nav / cell,
      flood: [
        room.x / cell,
        world.rows() - room.y / cell,
        (spreadBy * (farthest + 260)) / cell,
        220 / cell,
      ],
      ring: [ring.x / cell, world.rows() - ring.y / cell, ring.radius / cell, ring.strength],
      sparks: sparks.map(({ x, y, vx, vy }) => [x, y, x - vx * 0.024, y - vy * 0.024]),
    });

    busy ||=
      scroll.y !== scrollY ||
      sparks.length > 0 ||
      heat > 0 ||
      room.age < 1 ||
      ring.strength > 0.02 ||
      Math.abs(scroll.speed) > 0.004 ||
      Math.abs(shake.x) + Math.abs(shake.y) > 0.06 ||
      Math.abs(shake.vx) + Math.abs(shake.vy) > 2 ||
      Math.abs(pointer.x - pointer.atX) + Math.abs(pointer.y - pointer.atY) > 0.002;
    if (busy) awake = 3;
    // A machine that cannot keep up gets bigger cells rather than fewer frames.
    if (gap < 0.2) slow.push(gap);
    if (slow.length > 50) {
      const typical = slow.toSorted((a, b) => a - b)[25];
      slow.length = 0;
      if (typical > 0.024 && viewport.coarse < 2) {
        viewport.coarse += 1;
        measure();
      }
    }
    if (awake-- > 0) queued = requestAnimationFrame(frame);
    else last = 0;
  }

  addEventListener("scroll", wake, { passive: true });
  addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") {
      pointer.atX = (event.clientX / viewport.width) * 2 - 1;
      pointer.atY = (event.clientY / viewport.height) * 2 - 1;
    }
    for (const act of acts) act.play.drag?.(event);
    wake();
  });
  addEventListener("pointerup", (event) => acts.forEach((act) => act.play.release?.(event)));
  addEventListener("pointercancel", (event) => acts.forEach((act) => act.play.release?.(event)));

  for (const act of acts) {
    act.element.addEventListener("focusin", ({ target }) => {
      const words = target.closest("[data-copy]");
      if (!words || Number(words.style.opacity || 1) > 0.5) return;
      const travel = act.height - act.stageHeight;
      const read = Number(words.dataset.read ?? act.play.read ?? 0);
      scrollTo({ top: act.top + travel * read, behavior: "instant" });
    });
  }
  // A phone may drop the drawing while the page is in the background. Reloading keeps your place.
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => location.reload());

  measure();
  new ResizeObserver(measure).observe(document.body);
  return true;

  /** The agents' names, set once into a texture for the blocks. */
  function drawLabels() {
    const sheet = document.createElement("canvas");
    sheet.width = sheet.height = 1024;
    const pen = sheet.getContext("2d");
    pen.font = "74px 'Clankmate Display'";
    pen.fillStyle = "#fff";
    pen.textAlign = "center";
    pen.textBaseline = "alphabetic";
    const widths = AGENTS.map((name, row) => {
      const size = pen.measureText(name);
      pen.fillText(name, 512, middleOf(row) * 1024 + 27);
      return size.width;
    });
    return { canvas: sheet, widths, perUnit: 128 };
  }
}

/** How far down the sheet of names a row sits, from 0 to 1. */
const middleOf = (row) => (row + 0.5) / AGENTS.length;

const HALF = Math.SQRT1_2;
const halves = (apart, model, options, draw) => {
  const { lens, hot, light = 0, gain = 1.3 } = options;
  const levels = signals({ 1: 0.85 + hot * 2.4 });
  draw("halfElectric", {
    model: times(model, move(-apart * HALF, apart * HALF, 0)),
    lens,
    mood: [gain, 0.42, light - 0.62, 0.78],
    signals: levels,
  });
  draw("halfViolet", {
    model: times(model, move(apart * HALF, -apart * HALF, 0)),
    lens,
    mood: [0.34, 1.75, light + 0.82, -0.5],
    signals: levels,
  });
};

const ACTS = {
  /** The mark assembles, opens on the app, then closes on it. */
  open(kit) {
    const { world, stage, lensAt, project, strike, phone, pointer, scroll, heat } = kit;
    const copy = stage.querySelector("[data-copy]");
    const shot = document.getElementById("window");
    const picture = kit.photo("app-shot");
    const joint = createJoint(1);
    const intro = { gap: 1, speed: 0, done: false };
    const tap = createJoint(0.8);
    let tapped = false;
    let spots;
    let size;
    let impact = { x: 0, y: 0 };
    const crowd = [
      ["chassis", 0.2],
      ["hub", 1.3],
      ["window", 2.4],
      ["vault", 3.3],
      ["cutter", 4.2],
      ["cartridge", 5.2],
      ["jaw", 5.9],
    ];
    tap.gap = 0;
    if (scrollY > 60) Object.assign(intro, { gap: 0, done: true });
    document.getElementById("strike").addEventListener("click", () => {
      tap.gap = 0.5;
      tapped = true;
      kit.wake();
    });

    function pose(progress, top) {
      const centred = between(progress, 0.02, 0.2);
      const rest = spots.mark;
      const x = mix(rest.x, size.width / 2, centred);
      const y = mix(rest.y, spots.app.y, centred);
      const scale = mix(fit(rest, 6.4, 6), Math.min(size.width, size.stage * 1.15) / 7.6, centred);
      const view = lensAt({ x, y: y + top, scale });
      const lean = clamp(scroll.speed * 0.08, -0.2, 0.2);
      const model = times(
        view.eye,
        turn("x", mix(0.3 - pointer.y * 0.28, 0, centred) + lean),
        turn("y", mix(-0.52 + pointer.x * 0.42, 0, centred)),
      );
      return { view, model, centred };
    }
    const opening = (progress) =>
      between(progress, 0.12, 0.44) * mix(1, 0.2, between(progress, 0.66, 0.84));
    const widest = () => (phone.matches ? 4.6 : 3.2 + (size.width / size.stage) * 1.5);

    return {
      field: FIELDS.lime,
      measure(boxes, screen) {
        spots = boxes;
        size = screen;
      },
      closed: () => joint.gap === 0 && joint.shut === true,
      impact: () => impact,
      step({ seconds, progress, top, shown }) {
        const released = progress > 0.85;
        const wanted = opening(progress) * widest();
        const slammed = joint.step(seconds, wanted, released, 60);
        joint.shut = released && joint.gap === 0;
        const { view, model } = pose(progress, top);
        impact = project(view, model);
        const blow = { ...impact, size: view.scale * 2.2 };
        if (slammed && shown) strike({ ...blow, weight: 1 });
        if (!intro.done) {
          intro.speed += seconds * 1.5;
          intro.gap -= intro.speed * seconds;
          if (intro.gap <= 0 || progress > 0.05) {
            Object.assign(intro, { gap: 0, done: true });
            strike({ ...blow, weight: 0.9 });
          }
        }
        if (tapped && tap.step(seconds, 0, true, 40)) {
          tapped = false;
          strike({ ...blow, weight: 0.8 });
        }
        fade(copy, 1 - between(progress, 0.015, 0.1));
        shot.style.opacity = String(
          between(progress, 0.45, 0.5) * (1 - between(progress, 0.63, 0.67)),
        );
        return !intro.done || tapped || joint.moving(wanted, released);
      },
      draw({ progress, top }) {
        const { view, model, centred } = pose(progress, top);
        const { lens } = view;
        const apart = joint.gap;
        const draw = world.part;
        if (picture.texture && apart > 0.02) {
          const full = Math.min(1, apart / (widest() * 0.92));
          const width = (spots.app.width / view.scale) * mix(0.16, 1, full);
          // Set a little behind the halves, and drawn larger to land on the same pixels.
          const behind = 1.1;
          const reach = (view.distance + behind) / view.distance;
          world.picture(picture.texture, {
            model: times(model, move(0, 0, -behind)),
            lens,
            width: width * reach,
            height: (width * reach * spots.app.height) / spots.app.width,
            developed: between(full, 0, 0.9),
          });
        }
        if (!intro.done) {
          const away = intro.gap;
          for (const [name, angle] of crowd) {
            const far = (1.5 + away * 9) * away;
            const swing = angle + away * 2.2;
            // They come from the side the words are not on.
            const across = Math.cos(swing) * far * 1.5;
            const up = Math.sin(swing) * far;
            draw(name, {
              model: times(
                model,
                phone.matches
                  ? move(across, -Math.abs(up), away * 4 - 0.2)
                  : move(Math.abs(across), up, away * 4 - 0.2),
                turn("z", swing),
                turn("y", away * 5 + angle),
                grow(mix(0.14, 0.62, away)),
              ),
              lens,
            });
          }
        }
        const extra = tap.gap + (intro.done ? 0 : smooth(clamp(intro.gap * 1.2)) * 6.5);
        // Dimmer face on, or its highlight would vanish into the lime behind it.
        const mood = { lens, hot: heat(), light: progress * 0.5, gain: mix(1.3, 0.74, centred) };
        halves(apart + extra, model, mood, draw);
      },
    };
  },

  /** Each agent gets a steel block. They fall, they stack, and you can throw them. */
  agents(kit) {
    const { world, parts, stage, labels, lensAt, strike, phone, wake } = kit;
    const DISTANCE = 13;
    let size;
    let scale = 100;
    let blocks = [];
    let state = "waiting";
    let moving = false;
    let lidded = false;
    let now = { top: 0 };
    const pile = createPile(({ x, y, speed }) => {
      const weight = clamp(speed / 26, 0.04, 0.34);
      strike({
        ...toPage(x, y),
        weight,
        along: 0.2,
        spread: 2.4,
        size: 10,
      });
    });
    const block = parts.block;
    const high = block.max[1] - block.min[1];
    const wide = block.max[0] - block.min[0];
    // The pile's plane: x from the middle of the stage, y up from its floor.
    const toPage = (x, y) => ({
      x: size.width / 2 + x * scale,
      y: now.top + size.stage - size.floor - y * scale,
    });
    const toPile = (event) => ({
      x: (event.clientX - size.width / 2) / scale,
      y: (now.top + size.stage - size.floor - event.clientY) / scale,
    });

    function drop() {
      const across = size.width / scale;
      const walls = [
        createBody({ x: 0, y: -1, width: across * 3, height: 2, still: true }),
        createBody({ x: -across / 2 - 1, y: 10, width: 2, height: 60, still: true }),
        createBody({ x: across / 2 + 1, y: 10, width: 2, height: 60, still: true }),
      ];
      const order = [1, 0, 3, 7, 4, 10, 5, 9, 2, 6, 8];
      let row = 0;
      let used = -across / 2 + 0.5;
      blocks = order.map((name) => {
        const width = Math.max(1.12, labels.widths[name] / labels.perUnit + 0.62);
        if (used + width > across / 2 - 0.3) {
          used = -across / 2 + 0.4 + (row % 2) * 0.7;
          row += 1;
        }
        const body = createBody({
          x: used + width / 2,
          y: size.stage / scale + 1.4 + row * 2.6 + ((name * 7) % 5) * 0.42,
          width,
          height: high,
          angle: (((name * 13) % 9) - 4) * 0.09,
        });
        body.vy = -7;
        used += width + 0.25;
        return Object.assign(body, { name });
      });
      pile.set([...walls, ...blocks]);
      lidded = false;
    }

    /** Once every block has fallen past the words, close the way back up so none lands on them. */
    function closeLid() {
      const ceiling = (size.stage - size.floor - size.under) / scale;
      const top = ({ y, angle, halfWidth, halfHeight }) =>
        y + Math.abs(Math.sin(angle)) * halfWidth + Math.abs(Math.cos(angle)) * halfHeight;
      if (blocks.some((body) => top(body) > ceiling)) return;
      const width = (size.width / scale) * 3;
      pile.add(createBody({ x: 0, y: ceiling + 2, width, height: 4, still: true }));
      lidded = true;
    }

    stage.addEventListener("pointerdown", (event) => {
      if (event.target.closest("a, button")) return;
      const at = toPile(event);
      if (!pile.grab(at.x, at.y)) return;
      event.preventDefault();
      stage.classList.add("holding");
      moving = true;
      wake();
    });
    stage.addEventListener("touchmove", (event) => {
      if (stage.classList.contains("holding") && event.cancelable) event.preventDefault();
    });

    return {
      drag(event) {
        const at = toPile(event);
        pile.drag(at.x, at.y);
      },
      release() {
        pile.release();
        stage.classList.remove("holding");
      },
      measure(_, screen) {
        size = { ...screen, floor: 26 };
        const words = [...stage.querySelectorAll("h2, .lede")];
        const under = Math.max(...words.map((word) => word.offsetTop + word.offsetHeight));
        size.under = under + 10;
        const area = labels.widths.reduce((sum, w) => sum + w / labels.perUnit + 0.7, 0) * high;
        const free = size.width * (size.stage - under - size.floor) * (phone.matches ? 0.49 : 0.56);
        scale = Math.min(190, Math.sqrt(free / area));
        if (state !== "waiting") state = "waiting";
      },
      step({ seconds, progress, arriving, top, shown }) {
        now = { top };
        const wanted = arriving > 0.45 ? "waiting" : progress > 0.86 ? "leaving" : "resting";
        if (wanted !== state) {
          if (wanted === "resting" && state === "waiting") drop();
          if (wanted === "resting" && state === "leaving") drop();
          if (wanted === "leaving") {
            if (!blocks.length) drop();
            // Take the floor away.
            pile.set(blocks);
          }
          state = wanted;
          moving = true;
        }
        if (!shown || state === "waiting") return false;
        if (moving) moving = pile.advance(seconds);
        if (state === "resting" && !lidded) closeLid();
        if (state === "leaving") moving = blocks.some((body) => body.y > -6);
        return moving;
      },
      draw({ top }) {
        if (state === "waiting") return;
        const view = lensAt({
          x: size.width / 2,
          y: top + size.stage * 0.42,
          scale,
          distance: DISTANCE,
        });
        const floor = (size.stage * 0.58 - size.floor) / scale;
        const depth = block.max[2] - block.min[2];
        for (const body of blocks) {
          if (body.y < -8) continue;
          const warm = body.name % 2 === 0;
          world.part("block", {
            // The front faces sit on the pile's plane, so what you grab is what you see.
            model: times(view.eye, move(body.x, body.y - floor, -depth / 2), turn("z", body.angle)),
            lens: view.lens,
            stretch: body.halfWidth - wide / 2,
            mood: warm ? [1.15, 0.3, -0.3, 0.16] : [0.3, 1.15, 0.5, 0.16],
            label: {
              middle: middleOf(body.name),
              scale: labels.perUnit / 1024,
              half: body.halfWidth,
            },
          });
        }
      },
    };
  },

  /** A cartridge goes in, the screen wakes, and the camera flies into the page it draws. */
  plug(kit) {
    const { world, stage, lensAt, project, strike, pointer, scroll, heat, phone } = kit;
    const copy = stage.querySelector("[data-copy]");
    const shot = document.getElementById("alerts-shot").closest("figure");
    const tour = stage.querySelector(".tour");
    const lines = [...tour.querySelectorAll("li")];
    // The flight is the first 300vh of the act's 360vh. The rest walks through the page.
    const FLIGHT = 300 / 360;
    const LOOKS = [0.67, 0.78, 0.89];
    const picture = kit.photo("alerts-shot");
    const joint = createJoint(0.85);
    const SCREEN = { width: 4.21, height: 2.68, front: 0.52 };
    let spots;
    let impact;
    let lit = 0;
    let looking;

    /** Lights one line, and the stylesheet lights the part of the page it is about. */
    function look(index) {
      if (index === looking) return;
      looking = index;
      stage.dataset.look = String(index);
      lines.forEach((line, at) => line.classList.toggle("lit", at === index));
    }
    function pose(flight, arriving, top) {
      const into = between(flight, 0.38, 0.72);
      const rest = spots.part;
      const goal = spots.page;
      const x = mix(rest.x, goal.x, into);
      const y = mix(rest.y, goal.y, into);
      // Grows on a curve, so the approach feels like speed and not like zooming a picture.
      const from = fit(rest, 7, 6.6);
      const scale = from * (goal.width / SCREEN.width / from) ** (into * into);
      const view = lensAt({ x, y: y + top, scale, distance: 14 });
      const lean = clamp(scroll.speed * 0.1, -0.25, 0.25);
      const away = 1 - into;
      const model = times(
        view.eye,
        turn("z", -0.13 * away),
        turn("x", (0.42 - pointer.y * 0.2 + lean + arriving * 0.7) * away),
        turn("y", (-0.5 + pointer.x * 0.35 - arriving * 1.1) * away),
        move(0, -0.55 * away, -SCREEN.front * into),
      );
      return { view, model, into };
    }
    // On a phone the words are right above, so it comes in from just below them.
    const lift = (flight, arriving) =>
      mix(phone.matches ? 1.6 : 4.4, 1.15, between(flight, 0, 0.17)) +
      arriving * (phone.matches ? 0.4 : 2);

    return {
      field: FIELDS.ink,
      read: 0.2,
      measure(boxes) {
        spots = boxes;
      },
      closed: () => joint.gap === 0,
      impact: () => impact,
      step({ seconds, progress, arriving, top, shown }) {
        const flight = progress / FLIGHT;
        const released = flight > 0.18;
        const wanted = lift(flight, arriving);
        const slammed = joint.step(seconds, wanted, released, 46);
        const { view, model } = pose(flight, arriving, top);
        impact = project(view, model, [0, 1.85, 0]);
        if (slammed && shown) {
          strike({ ...impact, weight: 0.85, along: -0.15, size: view.scale * 1.7 });
        }
        const awake = joint.gap === 0 ? 1 : 0;
        lit = awake ? Math.min(1, lit + seconds * 1.5) : 0;
        fade(copy, 1 - between(flight, 0.32, 0.42));
        shot.style.opacity = String(between(flight, 0.72, 0.76));
        fade(tour, between(progress, 0.63, 0.69));
        look(LOOKS.findLastIndex((from) => progress >= from));
        return joint.moving(wanted, released) || (awake && lit < 1);
      },
      draw({ progress, arriving, top }) {
        const flight = progress / FLIGHT;
        // Landed: the real page covers the drawing.
        if (flight > 0.77) return;
        const { view, model, into } = pose(flight, arriving, top);
        const { lens } = view;
        const develop = between(into, 0.12, 0.92);
        // The page replaces the drawing of a page.
        const drawing = clamp(lit * 1.4) * (1 - develop);
        // At the end the camera goes through the screen, and the frame around it slides past.
        const past = 1 + between(flight, 0.6, 0.76) * 1.6;
        const frame = times(
          model,
          move(0, 0, SCREEN.front),
          grow(past),
          move(0, 0, -SCREEN.front - (past - 1) * 0.2),
        );
        world.part("chassis", {
          model: frame,
          lens,
          signals: signals({
            2: 0.3 + heat() * 3,
            3: drawing,
            4: clamp(lit * 1.6 - 0.5) * (1 - develop),
          }),
        });
        world.part("cartridge", {
          model: times(frame, move(0, 1.95 + joint.gap, 0)),
          lens,
          signals: signals({ 2: 0.3 + heat() * 3, 13: 1 }),
        });
        if (picture.texture && develop > 0) {
          world.picture(picture.texture, {
            model: times(model, move(0, 0, SCREEN.front)),
            lens,
            width: SCREEN.width,
            height: (SCREEN.width * spots.page.height) / spots.page.width,
            developed: develop,
          });
        }
      },
    };
  },

  /** Four tools, one hub. Each arm locks with its own clank; the last changes the room. */
  hub(kit) {
    const { world, stage, lensAt, project, strike, pointer, scroll, heat } = kit;
    const arms = ["jaw", "ring", "cutter", "hammer"].map((name, index) => ({
      name,
      angle: [135, 225, 315, 45][index] * TURN,
      from: [0.03, 0.09, 0.15, 0.21][index],
      joint: createJoint(index === 3 ? 0.9 : 0.42),
      violet: index > 1,
    }));
    let spots;
    let impact;
    let spin = 0;
    let spinning = 0;
    let grip = null;

    function pose(progress, arriving, top) {
      const { part } = spots;
      const view = lensAt({ x: part.x, y: part.y + top, scale: fit(part, 7.4, 7.2), distance: 15 });
      const model = times(
        view.eye,
        turn("x", -0.5 + pointer.y * -0.2 + arriving * 0.8 + clamp(scroll.speed * 0.1, -0.3, 0.3)),
        turn("y", -0.26 + pointer.x * 0.3),
        turn("z", spin + between(progress, 0.3, 1) * 1.9 - arriving * 1.4),
      );
      return { view, model };
    }
    const angleOf = (event) => {
      const box = stage.getBoundingClientRect();
      return Math.atan2(
        -(event.clientY - box.top - spots.part.y),
        event.clientX - box.left - spots.part.x,
      );
    };
    stage.querySelector("[data-spot=part]").addEventListener("pointerdown", (event) => {
      grip = angleOf(event);
      stage.classList.add("holding");
      event.preventDefault();
    });

    return {
      field: FIELDS.lilac,
      measure(boxes) {
        spots = boxes;
      },
      drag(event) {
        if (grip === null) return;
        const at = angleOf(event);
        const by = Math.atan2(Math.sin(at - grip), Math.cos(at - grip));
        spin += by;
        spinning = clamp(by * 60, -22, 22);
        grip = at;
      },
      release() {
        grip = null;
        stage.classList.remove("holding");
      },
      closed: () => arms.at(-1).joint.gap === 0,
      impact: () => impact,
      step({ seconds, progress, arriving, top, shown }) {
        if (grip === null) {
          spin += spinning * seconds;
          spinning *= Math.exp(-seconds * 1.5);
        }
        const { view, model } = pose(progress, arriving, top);
        impact = project(view, model);
        let busy = Math.abs(spinning) > 0.02 || grip !== null;
        for (const arm of arms) {
          const wanted =
            1.3 + 4.6 * (1 - between(progress, arm.from - 0.1, arm.from + 0.06)) + arriving * 3;
          const released = progress > arm.from + 0.055;
          if (arm.joint.step(seconds, wanted, released, 52) && shown) {
            const at = project(view, model, [Math.cos(arm.angle), Math.sin(arm.angle), 0]);
            strike({ ...at, weight: arm.joint.weight, along: arm.angle + Math.PI / 2, size: 40 });
          }
          if (arm.joint.moving(wanted, released)) busy = true;
        }
        return busy;
      },
      draw({ progress, arriving, top }) {
        const { view, model } = pose(progress, arriving, top);
        const { lens } = view;
        const hot = signals({ 2: 0.75 + heat() * 1.6 });
        world.part("hub", { model, lens, signals: hot, mood: [1, 1, 0, 0.3] });
        for (const { name, angle, joint, violet } of arms) {
          world.part(name, {
            model: times(model, turn("z", angle), move(joint.gap, 0, 0)),
            lens,
            signals: hot,
            mood: violet ? [0.6, 1.2, 0.2, 0.16] : [1.2, 0.6, -0.1, 0.16],
          });
        }
      },
    };
  },

  /** One tab is bolted down for one agent. Then the camera pulls back and there are fifteen. */
  tabs(kit) {
    const { world, stage, lensAt, project, strike, pointer, scroll, heat, phone } = kit;
    const words = [...stage.querySelectorAll("[data-copy]")];
    const tab = createJoint(0.35);
    const bolt = createJoint(0.9);
    const TAB = [0.9675, 1.73, 0];
    const BOLT = [0.11, 0.338, 0.54];
    let spots;
    let size;
    let impact;
    let lit = 0;

    const spread = (progress) => between(progress, 0.42, 0.86);
    function pose(progress, arriving, top) {
      const { part } = spots;
      const back = spread(progress);
      const near = fit(part, 9.6, 6.6);
      // Far enough back for the outer windows to run off every edge.
      const wide = phone.matches ? size.stage / 26 : Math.max(size.width / 38, size.stage / 19);
      const view = lensAt({
        x: mix(part.x, size.width / 2, back),
        y: mix(part.y, size.stage / 2, back) + top,
        scale: mix(near, wide, back),
        distance: 34,
      });
      const model = times(
        view.eye,
        turn("x", 0.34 - pointer.y * 0.16 + arriving * 0.9 + clamp(scroll.speed * 0.08, -0.2, 0.2)),
        turn("y", mix(-0.42, -0.4, back) + pointer.x * 0.26),
        turn("z", mix(0.1, 0.17, back)),
        move(0, -0.25, 0),
      );
      return { view, model, back };
    }
    const lift = (progress) => 2.6 * (1 - between(progress, 0.02, 0.21));

    return {
      field: FIELDS.ink,
      read: 0.24,
      measure(boxes, screen) {
        spots = boxes;
        size = screen;
      },
      closed: () => bolt.gap === 0,
      impact: () => impact,
      step({ seconds, progress, arriving, top, shown }) {
        const { view, model } = pose(progress, arriving, top);
        impact = project(view, model, [TAB[0] + BOLT[0], TAB[1] + BOLT[1], 0.6]);
        const seat = 0.9 * (1 - between(progress, 0, 0.06)) + 0.3;
        if (tab.step(seconds, seat, progress > 0.05, 40) && shown) {
          strike({ ...impact, weight: 0.36, along: 0.1, size: 60 });
        }
        const wanted = lift(progress) + 0.5;
        if (bolt.step(seconds, wanted, progress > 0.2, 30) && shown) {
          strike({ ...impact, weight: 0.9, along: 0.3, spread: 5, size: 30 });
        }
        lit = bolt.gap === 0 ? Math.min(1, lit + seconds * 1.6) : 0;
        for (const word of words) fade(word, 1 - between(progress, 0.36, 0.46));
        return (
          tab.moving(seat, progress > 0.05) ||
          bolt.moving(wanted, progress > 0.2) ||
          (bolt.gap === 0 && lit < 1)
        );
      },
      draw({ progress, arriving, top }) {
        const { view, model, back } = pose(progress, arriving, top);
        const { lens } = view;
        const columns = phone.matches ? 3 : 5;
        const rows = 3;
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            const across = column - (columns - 1) / 2;
            const up = row - (rows - 1) / 2;
            const middle = across === 0 && up === 0;
            if (!middle && back < 0.01) continue;
            const far = mix(3.4, 1, back);
            // Its neighbours swing in from behind and settle on a gentle curve.
            const deep = middle ? 0 : -(1 - back) * 22 - (across * across + up * up) * 0.7;
            const at = times(model, move(across * 9 * far, up * 6.6 * far, deep));
            const seed = row * 7 + column * 3;
            const on = middle
              ? lit
              : between(back, 0.25 + ((seed * 5) % 7) * 0.05, 0.6 + ((seed * 5) % 7) * 0.05);
            const glass = signals({
              2: 0.35 + (middle ? heat() * 2.6 : 0),
              5: 0.04 + on * 0.96,
              6: 0.1 + on,
              7: 0.55 + on * 0.45,
              14: 0.8,
            });
            const mood = [1.05, 0.95, middle ? 0 : across * 0.12, 0.13];
            world.part("window", { model: at, lens, signals: glass, mood });
            const pinned = times(at, move(TAB[0], TAB[1] + (middle ? tab.gap : 0), TAB[2]));
            world.part("tab", { model: pinned, lens, signals: glass, mood });
            const gap = middle ? bolt.gap : 0;
            world.part("bolt", {
              model: times(pinned, move(BOLT[0], BOLT[1], BOLT[2] + gap), turn("z", gap * 6 + 0.2)),
              lens,
              signals: glass,
              mood,
            });
            if (on > 0.4) {
              // Every agent is somewhere else on its own page.
              const drift = progress * 9 + seed;
              world.part("cursor", {
                model: times(
                  at,
                  move(Math.sin(drift * 1.3) * 2.4, -0.5 + Math.cos(drift * 1.7 + seed) * 0.8, 0.3),
                  grow(0.95),
                ),
                lens,
              });
            }
          }
        }
      },
    };
  },

  /** The cable comes out, the shutter drops, and nothing leaves. */
  vault(kit) {
    const { world, lensAt, project, strike, pointer, scroll, heat } = kit;
    const shutter = createJoint(0.9);
    const LINKS = 30;
    let spots;
    let impact;

    function pose(progress, arriving, top) {
      const { part } = spots;
      const view = lensAt({ x: part.x, y: part.y + top, scale: fit(part, 7.4, 6.2), distance: 15 });
      const settle = between(progress, 0.3, 0.8);
      const model = times(
        view.eye,
        turn("z", -0.1),
        turn("x", 0.24 - pointer.y * 0.2 + arriving * 0.7 + clamp(scroll.speed * 0.1, -0.25, 0.25)),
        turn("y", mix(-0.86, -0.5, settle) + pointer.x * 0.32),
      );
      return { view, model };
    }
    const port = (model) => times(model, move(2.28, -0.48, -0.185), turn("y", Math.PI / 2));

    return {
      field: FIELDS.ice,
      measure(boxes) {
        spots = boxes;
      },
      closed: () => shutter.gap === 0,
      impact: () => impact,
      step({ seconds, progress, arriving, top, shown }) {
        const { view, model } = pose(progress, arriving, top);
        impact = project(view, port(model), [0, 0, 0.3]);
        const released = progress > 0.27;
        const wanted = 1.392;
        if (shutter.step(seconds, wanted, released, 30) && shown) {
          strike({ ...impact, weight: 0.95, along: 1.4, size: view.scale });
        }
        return shutter.moving(wanted, released);
      },
      draw({ progress, arriving, top }) {
        const { view, model } = pose(progress, arriving, top);
        const { lens } = view;
        const hot = heat();
        const level = signals({ 2: 0.55 + hot * 2.4, 9: 0.7 + hot * 2 });
        const at = port(model);
        world.part("vault", { model, lens, signals: level });
        world.part("dial", {
          model: times(
            model,
            move(0, 0, 1.51),
            turn("z", -between(progress, 0.26, 0.62) * Math.PI * 1.5),
          ),
          lens,
          signals: level,
        });
        world.part("shutter", {
          model: times(at, move(0, shutter.gap, 0.223)),
          lens,
          signals: level,
        });
        const eject = 1 - (1 - between(progress, 0.06, 0.2)) ** 2;
        const fall = Math.max(0, (progress - 0.15) / 0.13) ** 2;
        if (fall > 2.2) return;
        const plug = times(
          at,
          move(0, -5.9 * fall, 1.48 * eject + 0.4 * fall),
          turn("x", fall * 35 * TURN),
        );
        const live = 1 - between(progress, 0.05, 0.12);
        world.part("ferrule", { model: plug, lens, signals: signals({ 10: live, 2: live }) });
        let y = 0;
        let z = 1.14;
        for (let i = 0; i < LINKS; i++) {
          const bend = 0.92 * smooth(clamp(i / 15)) - 1.41 * smooth(clamp((i - 14) / 18));
          const pulse = (0.6 + 0.4 * Math.cos(i * 0.64 - progress * 160 - arriving * 20)) ** 3;
          world.part("link", {
            model: times(plug, move(0, y, z), turn("x", bend)),
            lens,
            signals: signals({ 10: live * pulse * 1.3 }),
          });
          y -= Math.sin(bend) * 0.182;
          z += Math.cos(bend) * 0.182;
        }
      },
    };
  },

  /** Every part you have met comes home, and the halves close on them. */
  finale(kit) {
    const { world, stage, lensAt, project, strike, pointer, scroll, heat, phone } = kit;
    const title = stage.querySelector("[data-copy]");
    const joint = createJoint(1);
    const crowd = [
      ["chassis", 0.78],
      ["hammer", 0.8],
      ["vault", 0.8],
      ["cartridge", 0.85],
      ["hub", 0.95],
      ["cutter", 0.8],
      ["window", 0.62],
      ["ring", 0.8],
      ["dial", 1],
      ["jaw", 0.8],
      ["tab", 0.9],
      ["bolt", 0.9],
      ["ferrule", 0.8],
      ["block", 0.8],
    ];
    let spots;
    let size;
    let impact;

    function pose(progress, arriving, top) {
      const home = between(progress, 0.24, 0.5);
      const { part } = spots;
      const x = mix(size.width / 2, part.x, home);
      // Everything hangs low on the way in, clear of the words it is about to replace.
      const y = mix(size.stage / 2, part.y, home) + arriving * size.stage * 0.6;
      const wide = Math.min(size.width, size.stage * 1.5);
      const scale = mix(wide / 13, fit(part, 6.2, 5.6), home);
      const view = lensAt({ x, y: y + top, scale, distance: 17 });
      const model = times(
        view.eye,
        turn("x", mix(0.1, 0.3, home) - pointer.y * 0.24 + clamp(scroll.speed * 0.06, -0.2, 0.2)),
        turn("y", mix(0.25, -0.52, home) + pointer.x * 0.36),
      );
      return { view, model };
    }
    const wanted = (progress) => mix(5.4, 1.5, between(progress, 0.1, 0.5));

    return {
      field: FIELDS.ink,
      measure(boxes, screen) {
        spots = boxes;
        size = screen;
      },
      closed: () => joint.gap === 0,
      impact: () => impact,
      step({ seconds, progress, arriving, top, shown }) {
        const { view, model } = pose(progress, arriving, top);
        impact = project(view, model);
        const released = progress > 0.52;
        if (joint.step(seconds, wanted(progress), released, 60) && shown) {
          strike({ ...impact, weight: 1, size: view.scale * 2.2 });
        }
        const shut = joint.gap === 0;
        title.classList.toggle("landed", shut);
        return joint.moving(wanted(progress), released);
      },
      draw({ progress, arriving, top }) {
        const { view, model } = pose(progress, arriving, top);
        const { lens } = view;
        const inwards = between(progress, 0.04, 0.54);
        const away = (1 - inwards) ** 1.4;
        if (joint.gap > 0.02) {
          crowd.forEach(([name, own], index) => {
            const swing = (index / crowd.length) * Math.PI * 2 + inwards * 3.4 + arriving * 0.6;
            const orbit = 1 + ((index * 5) % 4) * 0.22;
            const reach = (phone.matches ? 3.6 : 6.4) * orbit * away;
            world.part(name, {
              model: times(
                model,
                move(
                  Math.cos(swing) * reach,
                  Math.sin(swing) * reach * (phone.matches ? 1.35 : 0.62),
                  Math.sin(swing * 2 + index) * 2.6 * away - 0.3,
                ),
                turn("z", swing * 0.7 + index),
                turn("x", index + inwards * 4),
                grow(mix(0.16, own * 0.62, away)),
              ),
              lens,
            });
          });
        }
        halves(joint.gap, model, { lens, hot: heat(), light: 0 }, world.part);
      },
    };
  },

  /** The name, one steel letter at a time. */
  name(kit) {
    const { world, parts, lensAt, project, strike, pointer, heat } = kit;
    const letters = Array.from({ length: 9 }, (_, index) => ({
      name: `letter${index}`,
      joint: createJoint(index === 8 ? 0.5 : 0.24),
    }));
    // They come up from under the page, so they never cross the links above.
    const LOW = 4.2;
    const first = parts.letter0;
    const lastOne = parts.letter8;
    const left = first.x + first.min[0];
    const right = lastOne.x + lastOne.max[0];
    let spots;

    function pose(top) {
      const { part } = spots;
      const scale = part.width / (right - left) / 1.02;
      const view = lensAt({
        x: part.x,
        y: part.y + top,
        scale,
        distance: 26,
      });
      const model = times(
        view.eye,
        turn("x", 0.14 - pointer.y * 0.1),
        turn("y", pointer.x * 0.12),
        move(-(left + right) / 2, -1, 0),
      );
      return { view, model };
    }
    let called = false;

    return {
      measure(boxes) {
        spots = boxes;
      },
      closed: () => false,
      step({ seconds, entered, top, shown }) {
        const { view, model } = pose(top);
        if (entered > 0.62) called = true;
        if (entered < 0.25) called = false;
        let busy = false;
        letters.forEach(({ name, joint }, index) => {
          // Each one waits for the one before it to be nearly home.
          const released = called && (index === 0 || letters[index - 1].joint.gap < LOW * 0.4);
          if (joint.step(seconds, LOW, released, 60) && shown) {
            const at = project(view, model, [parts[name].x, 0, 0.3]);
            strike({ ...at, weight: joint.weight, along: 0, spread: 1.4, size: 40 });
          }
          if (joint.moving(LOW, released)) busy = true;
        });
        return busy;
      },
      draw({ top }) {
        const { view, model } = pose(top);
        letters.forEach(({ name, joint }, index) => {
          const late = index / 8;
          world.part(name, {
            model: times(
              model,
              move(parts[name].x, -joint.gap, 0),
              turn("z", joint.gap * (index % 2 ? 0.05 : -0.05)),
            ),
            lens: view.lens,
            signals: signals({ 12: 0.6 + heat() }),
            mood: [mix(1.45, 0.4, late), mix(0.4, 2.1, late), mix(-0.5, 0.7, late), 0.2],
          });
        });
      },
    };
  },
};
