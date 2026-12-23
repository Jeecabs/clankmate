import { createMark, createScene } from "./clank.js";

const root = document.documentElement;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = (value) => value * value * (3 - 2 * value);
const between = (value, from, to) => ease(clamp((value - from) / (to - from)));
const mix = (from, to, amount) => from + (to - from) * amount;

/** Snaps a cell to whole device pixels, so every dither cell is the same size. */
const snapCell = (size) => Math.max(1, Math.round(size * devicePixelRatio)) / devicePixelRatio;

/**
 * Runs `step(seconds)` once per frame while it returns true, then stops. Nothing on this page
 * repaints on its own: scrolling, pointing or a clank wakes it.
 */
function loop(step) {
  let last = 0;
  let queued = 0;
  const frame = (now) => {
    queued = 0;
    const seconds = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    if (step(seconds)) queued = requestAnimationFrame(frame);
    else last = 0;
  };
  return () => {
    if (!queued) queued = requestAnimationFrame(frame);
  };
}

function startHero() {
  const hero = document.getElementById("hero");
  const holder = document.getElementById("mark");
  const app = document.getElementById("window");
  const copy = hero.querySelector(".hero-copy");
  const title = copy.querySelector("h1");
  const narrow = matchMedia("(max-width: 900px)");
  const mark = createMark(holder.querySelector("canvas"), snapCell(narrow.matches ? 2 : 3));
  if (!mark) return;
  holder.classList.add("live");
  if (!calm.matches) root.classList.add("pinned");

  const view = { width: 0, height: 0, scroll: 0 };
  const pointer = { x: 0, y: 0 };
  const pose = { yaw: -0.5, pitch: 0.28, light: -0.15, scroll: 0 };
  // How far the halves are held open by a strike, how fast they are closing, and what follows.
  const strike = { apart: 0, speed: 0, closing: false, flash: 0, ring: 0, knock: 0, knockSpeed: 0 };
  let sparks = [];
  let visible = true;

  function burst(x, y, unit) {
    const columns = mark.columns();
    const rows = mark.rows();
    sparks = Array.from({ length: 22 }, (_, index) => {
      // Sparks leave along the seam, which runs from lower left to upper right.
      const along = index % 2 ? 1 : -1;
      const angle = Math.PI / 4 + (along < 0 ? Math.PI : 0) + (Math.random() - 0.5) * 1.1;
      const speed = rows * (0.5 + Math.random() * 1.1);
      return {
        x: columns / 2 + x * rows + along * unit * 0.5 * Math.random(),
        y: rows / 2 + y * rows + along * unit * 0.5 * Math.random(),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.35 + Math.random() * 0.5,
      };
    });
  }

  function layout() {
    const progress = root.classList.contains("pinned")
      ? clamp(pose.scroll / Math.max(1, hero.offsetHeight - view.height))
      : 0;
    const wide = view.width / view.height;
    // One unit of the model covers scale / 2.6 of the stage height.
    const rest = narrow.matches
      ? { x: 0, y: -0.25, scale: Math.min(0.62, wide * 1.02) }
      : { x: Math.min(wide * 0.235, 0.46), y: -0.025, scale: Math.min(0.96, wide * 0.58) };
    const centred = between(progress, 0.04, 0.3);
    const parting = between(progress, 0.2, 0.82);
    const scale = mix(rest.scale, narrow.matches ? wide * 1.35 : 1.12, centred);
    return {
      progress,
      parting,
      x: mix(rest.x, 0, centred),
      y: mix(rest.y, 0, centred),
      scale,
      face: centred,
      apart: parting * (narrow.matches ? 3.1 : Math.max(2.5, 1.25 + wide * 1.0)),
    };
  }

  const wake = loop((seconds) => {
    if (!visible) return false;
    const follow = 1 - Math.exp(-seconds * 7);
    pose.scroll = mix(pose.scroll, view.scroll, 1 - Math.exp(-seconds * 14));
    if (Math.abs(pose.scroll - view.scroll) < 0.3) pose.scroll = view.scroll;
    const at = layout();

    if (strike.closing) {
      strike.speed += seconds * 26;
      strike.apart -= strike.speed * seconds;
      if (strike.apart <= 0) {
        strike.apart = 0;
        strike.closing = false;
        strike.flash = 1;
        strike.ring = 0.05;
        strike.knockSpeed = 260;
        burst(at.x, at.y, (mark.rows() * at.scale) / 2.6);
      }
    }
    strike.flash *= Math.exp(-seconds * 4.2);
    if (strike.flash < 0.002) strike.flash = 0;
    strike.ring += seconds * 1.5;
    // The headline takes the knock and settles.
    strike.knockSpeed += (-strike.knock * 620 - strike.knockSpeed * 26) * seconds;
    strike.knock += strike.knockSpeed * seconds;
    const rows = mark.rows();
    sparks = sparks.filter((spark) => (spark.life -= seconds) > 0);
    for (const spark of sparks) {
      spark.vy -= rows * 2.4 * seconds;
      spark.x += spark.vx * seconds;
      spark.y += spark.vy * seconds;
    }

    const yaw = mix(-0.5 + pointer.x * 0.42, 0, at.face);
    const pitch = mix(0.28 - pointer.y * 0.3, 0, at.face);
    const light = -0.15 - pointer.x * 0.45 + at.progress * 0.5;
    pose.yaw = mix(pose.yaw, yaw, follow);
    pose.pitch = mix(pose.pitch, pitch, follow);
    pose.light = mix(pose.light, light, follow);

    mark.draw({
      x: at.x,
      y: at.y,
      scale: at.scale,
      apart: at.apart + strike.apart,
      yaw: pose.yaw,
      pitch: pose.pitch,
      roll: 0,
      light: pose.light,
      flash: strike.flash,
      ring: strike.ring,
      sparks: sparks.map((spark) => [
        spark.x,
        spark.y,
        spark.x - spark.vx * 0.022,
        spark.y - spark.vy * 0.022,
      ]),
    });

    const leaving = between(at.progress, 0.02, 0.2);
    copy.style.opacity = String(1 - leaving);
    copy.style.transform = `translateY(${-leaving * 80}px)`;
    copy.style.visibility = leaving === 1 ? "hidden" : "visible";
    title.style.transform = `translateX(${-strike.knock}px)`;

    if (root.classList.contains("pinned")) {
      // The app shows only between the halves: a band along the seam, as wide as the gap.
      const reach = ((at.apart * at.scale) / 2.6) * view.height * 1.04;
      const { offsetWidth: width, offsetHeight: height } = app;
      const size = mix(0.7, 1, at.parting);
      const half = (reach / size) * Math.SQRT1_2;
      const far = width + height;
      const point = (side, end) =>
        `${width / 2 + side * half + end * far}px ${height / 2 + side * half - end * far}px`;
      app.style.visibility = at.parting > 0.001 ? "visible" : "hidden";
      app.style.opacity = String(between(at.parting, 0.06, 0.3));
      app.style.transform = `scale(${size})`;
      app.style.clipPath =
        at.parting > 0.995
          ? "none"
          : `polygon(${point(-1, -1)}, ${point(-1, 1)}, ${point(1, 1)}, ${point(1, -1)})`;
    }

    return (
      strike.closing ||
      strike.flash > 0 ||
      sparks.length > 0 ||
      Math.abs(strike.knock) > 0.05 ||
      Math.abs(strike.knockSpeed) > 1 ||
      pose.scroll !== view.scroll ||
      Math.abs(pose.yaw - yaw) + Math.abs(pose.pitch - pitch) + Math.abs(pose.light - light) > 0.002
    );
  });

  function clank(from) {
    if (calm.matches) return;
    Object.assign(strike, { apart: from, speed: 0, closing: true });
    wake();
  }

  const measure = () => {
    const box = holder.getBoundingClientRect();
    view.width = box.width;
    view.height = box.height;
    view.scroll = scrollY;
    mark.resize();
    wake();
  };
  new ResizeObserver(measure).observe(holder);
  addEventListener(
    "scroll",
    () => {
      view.scroll = scrollY;
      wake();
    },
    { passive: true },
  );
  hero.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || calm.matches) return;
    pointer.x = (event.clientX / view.width) * 2 - 1;
    pointer.y = (event.clientY / view.height) * 2 - 1;
    wake();
  });
  document.getElementById("strike").addEventListener("click", () => clank(0.42));
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  }).observe(hero);

  view.scroll = pose.scroll = scrollY;
  measure();
  if (scrollY < 40) document.fonts.ready.then(() => clank(1.5));
}

/** Plays a scene's frames as it is scrolled through the middle of the screen. */
function startScene(holder) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  let scene;
  let shown = -1;
  let position = 0;

  const target = () => {
    if (calm.matches) return 1;
    const box = holder.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    return clamp((innerHeight * 1.02 - middle) / (innerHeight * 0.52));
  };
  const wake = loop((seconds) => {
    if (!scene) return false;
    const goal = target();
    const move = (goal - position) * (1 - Math.exp(-seconds * 12));
    position += clamp(move, -seconds * 1.5, seconds * 1.5);
    if (Math.abs(position - goal) < 0.004) position = goal;
    const frame = Math.round(position * 31);
    if (frame !== shown) scene.draw(frame);
    shown = frame;
    return position !== goal;
  });

  const load = new IntersectionObserver(
    async ([entry]) => {
      if (!entry.isIntersecting) return;
      load.disconnect();
      const small = holder.clientWidth < 600;
      scene = await createScene(canvas, {
        source: `./media/${holder.dataset.scene}.avif`,
        columns: 8,
        rows: 4,
        cell: snapCell(small ? 1.5 : 2),
      }).catch(() => null);
      // No WebGL or no AVIF: the poster is already in place.
      if (!scene) return;
      // Already on screen at load: let it assemble once. Otherwise it follows the scroll.
      position = calm.matches || scrollY > 0 ? target() : 0;
      holder.append(canvas);
      new ResizeObserver(() => {
        scene.resize();
        shown = -1;
        wake();
      }).observe(holder);
      holder.classList.add("live");
      addEventListener("scroll", wake, { passive: true });
    },
    { rootMargin: "900px 0px" },
  );
  load.observe(holder);
}

/** Links go to the releases page until GitHub answers with the real files. */
async function startDownloads() {
  const mac = document.getElementById("mac");
  const isMac = /Mac/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const shortcut = document.querySelector("[data-download]");
  if (!isMac) shortcut.textContent = "Get Clankmate";

  const copy = document.getElementById("copy");
  copy.addEventListener("click", async () => {
    const done = await navigator.clipboard
      .writeText(document.getElementById("command").textContent)
      .then(() => true)
      .catch(() => false);
    copy.textContent = done ? "Copied" : "Copy failed";
    setTimeout(() => (copy.textContent = "Copy"), 1600);
  });

  const response = await fetch("https://api.github.com/repos/Jeecabs/clankmate/releases/latest");
  if (!response.ok) return;
  const { tag_name: tag, html_url: notes, published_at: published, assets } = await response.json();
  const find = (pattern) => assets.find(({ name }) => pattern.test(name));
  const size = ({ size: bytes }) => `${Math.round(bytes / 1048576)} MB`;
  const link = (href, text) =>
    Object.assign(document.createElement("a"), { href, textContent: text });

  const dmg = find(/arm64\.dmg$/);
  if (dmg) {
    mac.href = dmg.browser_download_url;
    if (isMac) shortcut.href = dmg.browser_download_url;
    const date = new Date(published).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const sums = find(/^SHA256SUMS$/);
    document
      .getElementById("mac-note")
      .replaceChildren(
        `${tag}, ${size(dmg)}, released ${date}. `,
        link(notes, "Release notes"),
        ...(sums ? [" and ", link(sums.browser_download_url, "checksums")] : []),
        ".",
      );
  }
  const appImage = find(/\.AppImage$/);
  const deb = find(/\.deb$/);
  if (find(/linux-(x64|arm64)\.tar\.gz$/)) {
    document.getElementById("cli-note").textContent = "For Apple silicon Macs and Linux.";
  }
  if (appImage || deb) {
    const links = [
      appImage && link(appImage.browser_download_url, `AppImage (${size(appImage)})`),
      deb && link(deb.browser_download_url, `deb package (${size(deb)})`),
    ].filter(Boolean);
    document
      .getElementById("linux-note")
      .replaceChildren(
        "For x64: ",
        ...links.flatMap((item, i) => (i ? [" or ", item] : [item])),
        ".",
      );
  }
}

/** The page as laid out in the stylesheet, with its pictures played as you scroll past. */
function startPage() {
  if (document.getElementById("hero")) startHero();
  document.querySelectorAll("[data-scene]").forEach(startScene);
}

/** The filmed version, if this browser can draw it. */
async function startFilmed() {
  try {
    const { startFilm } = await import("./film.js");
    if (await startFilm({ canvas: document.getElementById("world") })) return;
  } catch (error) {
    console.warn("Showing the plain page instead of the film.", error);
  }
  root.classList.remove("filming");
  startPage();
}

if (document.getElementById("hero")) startDownloads().catch(() => {});
if (root.classList.contains("filming")) startFilmed();
else startPage();
