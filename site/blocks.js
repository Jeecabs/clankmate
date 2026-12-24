// Rigid boxes in a plane: sequential impulses with warm starting, after Erin Catto's Box2D Lite.
// Small on purpose. It only has to stack a few steel blocks and let you throw them about.

const GRAVITY = -26;
const STEP = 1 / 120;
const ITERATIONS = 12;
const SLOP = 0.008;

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

export function createBody({ x, y, width, height, angle = 0, still = false }) {
  const mass = still ? Infinity : width * height;
  return {
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    spin: 0,
    halfWidth: width / 2,
    halfHeight: height / 2,
    inverseMass: still ? 0 : 1 / mass,
    inverseInertia: still ? 0 : 12 / (mass * (width * width + height * height)),
    quiet: 0,
  };
}

/** Clips the segment a-b to the half plane normal . p <= offset. */
function clip(points, nx, ny, offset, edge) {
  const [a, b] = points;
  const da = nx * a.x + ny * a.y - offset;
  const db = nx * b.x + ny * b.y - offset;
  const kept = [];
  if (da <= 0) kept.push(a);
  if (db <= 0) kept.push(b);
  if (da * db < 0) {
    const t = da / (da - db);
    kept.push({
      x: a.x + t * (b.x - a.x),
      y: a.y + t * (b.y - a.y),
      id: `${(da > 0 ? a : b).id}${edge}`,
    });
  }
  return kept;
}

/** The edge of a box that faces most directly against a normal. */
function incidentEdge(body, nx, ny) {
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  const lx = -(c * nx + s * ny);
  const ly = -(-s * nx + c * ny);
  const { halfWidth: w, halfHeight: h } = body;
  let corners;
  if (Math.abs(lx) > Math.abs(ly)) {
    corners = lx > 0 ? [w, -h, "a", w, h, "b"] : [-w, h, "c", -w, -h, "d"];
  } else {
    corners = ly > 0 ? [w, h, "b", -w, h, "c"] : [-w, -h, "d", w, -h, "a"];
  }
  const [ax, ay, aid, bx, by, bid] = corners;
  return [
    { x: body.x + c * ax - s * ay, y: body.y + s * ax + c * ay, id: aid },
    { x: body.x + c * bx - s * by, y: body.y + s * bx + c * by, id: bid },
  ];
}

/** Contact points between two boxes, with the normal pointing from a to b. */
function collide(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let best = null;
  for (const [index, body, other, sign] of [
    [0, a, b, 1],
    [1, b, a, -1],
  ]) {
    const c = Math.cos(body.angle);
    const s = Math.sin(body.angle);
    const relative = other.angle - body.angle;
    const rc = Math.abs(Math.cos(relative));
    const rs = Math.abs(Math.sin(relative));
    const axes = [
      [c, s, body.halfWidth, other.halfWidth * rc + other.halfHeight * rs, body.halfHeight],
      [-s, c, body.halfHeight, other.halfWidth * rs + other.halfHeight * rc, body.halfWidth],
    ];
    for (const [ax, ay, reach, otherReach, side] of axes) {
      const along = (dx * ax + dy * ay) * sign;
      const separation = Math.abs(along) - reach - otherReach;
      if (separation > 0) return null;
      if (!best || separation > best.separation * 0.95 + 0.01 * reach) {
        const facing = along >= 0 ? 1 : -1;
        best = { separation, index, body, other, nx: ax * facing, ny: ay * facing, reach, side };
      }
    }
  }
  const { body, other, nx, ny, reach, side, index } = best;
  const tx = -ny;
  const ty = nx;
  const middle = body.x * tx + body.y * ty;
  let points = clip(incidentEdge(other, nx, ny), tx, ty, middle + side, "+");
  if (points.length < 2) return null;
  points = clip(points, -tx, -ty, -middle + side, "-");
  const front = body.x * nx + body.y * ny + reach;
  const flip = index ? -1 : 1;
  return points
    .map((point) => ({ ...point, separation: point.x * nx + point.y * ny - front }))
    .filter((point) => point.separation <= 0)
    .map((point) => ({
      x: point.x - (index ? point.separation * nx : 0),
      y: point.y - (index ? point.separation * ny : 0),
      nx: nx * flip,
      ny: ny * flip,
      separation: point.separation,
      id: `${index}${point.id}`,
      push: 0,
      drag: 0,
    }));
}

function impulse(a, b, contact, ix, iy) {
  a.vx -= a.inverseMass * ix;
  a.vy -= a.inverseMass * iy;
  a.spin -= a.inverseInertia * cross(contact.ax, contact.ay, ix, iy);
  b.vx += b.inverseMass * ix;
  b.vy += b.inverseMass * iy;
  b.spin += b.inverseInertia * cross(contact.bx, contact.by, ix, iy);
}

const relative = (a, b, c) => [
  b.vx - b.spin * c.by - a.vx + a.spin * c.ay,
  b.vy + b.spin * c.bx - a.vy - a.spin * c.ax,
];

/**
 * A pile of boxes. `onHit({ x, y, speed })` fires when two of them meet hard enough to hear.
 * Lengths are in world units and y points up.
 */
export function createPile(onHit) {
  let bodies = [];
  let pairs = new Map();
  let held = null;
  let spare = 0;

  function step() {
    for (const body of bodies) {
      if (!body.inverseMass) continue;
      body.vy += GRAVITY * STEP;
      body.spin *= 0.998;
    }
    const next = new Map();
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        if (!a.inverseMass && !b.inverseMass) continue;
        const contacts = collide(a, b);
        if (!contacts?.length) continue;
        const key = `${i}:${j}`;
        const before = pairs.get(key);
        for (const contact of contacts) {
          const old = before?.contacts.find(({ id }) => id === contact.id);
          contact.push = old?.push ?? 0;
          contact.drag = old?.drag ?? 0;
          contact.ax = contact.x - a.x;
          contact.ay = contact.y - a.y;
          contact.bx = contact.x - b.x;
          contact.by = contact.y - b.y;
          const { nx, ny, ax, ay, bx, by } = contact;
          const an = cross(ax, ay, nx, ny);
          const bn = cross(bx, by, nx, ny);
          const at = cross(ax, ay, -ny, nx);
          const bt = cross(bx, by, -ny, nx);
          const mass = a.inverseMass + b.inverseMass;
          contact.normalMass = 1 / (mass + a.inverseInertia * an * an + b.inverseInertia * bn * bn);
          contact.tangentMass =
            1 / (mass + a.inverseInertia * at * at + b.inverseInertia * bt * bt);
          contact.bias = (-0.18 / STEP) * Math.min(0, contact.separation + SLOP);
          const [vx, vy] = relative(a, b, contact);
          const closing = -(vx * nx + vy * ny);
          // Steel rings but barely bounces.
          if (closing > 1.6) contact.bias = Math.max(contact.bias, closing * 0.2);
          if (!before && closing > 1.4) onHit({ x: contact.x, y: contact.y, speed: closing });
        }
        next.set(key, { a, b, contacts });
      }
    }
    pairs = next;
    for (const { a, b, contacts } of pairs.values()) {
      for (const contact of contacts) {
        const { nx, ny, push, drag } = contact;
        impulse(a, b, contact, nx * push - ny * drag, ny * push + nx * drag);
      }
    }
    for (let pass = 0; pass < ITERATIONS; pass++) {
      if (held) pull(held);
      for (const { a, b, contacts } of pairs.values()) {
        for (const contact of contacts) {
          const { nx, ny } = contact;
          let [vx, vy] = relative(a, b, contact);
          const before = contact.push;
          const wanted = contact.normalMass * (contact.bias - (vx * nx + vy * ny));
          contact.push = Math.max(0, before + wanted);
          const push = contact.push - before;
          impulse(a, b, contact, nx * push, ny * push);
          [vx, vy] = relative(a, b, contact);
          const limit = 0.55 * contact.push;
          const slid = contact.drag;
          const grip = contact.tangentMass * (vx * ny - vy * nx);
          contact.drag = Math.min(limit, Math.max(-limit, slid + grip));
          const drag = contact.drag - slid;
          impulse(a, b, contact, -ny * drag, nx * drag);
        }
      }
    }
    for (const body of bodies) {
      if (!body.inverseMass) continue;
      body.x += body.vx * STEP;
      body.y += body.vy * STEP;
      body.angle += body.spin * STEP;
      const moving = Math.abs(body.vx) + Math.abs(body.vy) + Math.abs(body.spin);
      body.quiet = moving < 0.22 ? body.quiet + STEP : 0;
    }
  }

  /** Draws the held point of a block towards the pointer, with a limit on its strength. */
  function pull({ body, localX, localY, x, y }) {
    const c = Math.cos(body.angle);
    const s = Math.sin(body.angle);
    const rx = c * localX - s * localY;
    const ry = s * localX + c * localY;
    const vx = body.vx - body.spin * ry;
    const vy = body.vy + body.spin * rx;
    const wantedX = Math.max(-30, Math.min(30, (x - body.x - rx) * 16));
    const wantedY = Math.max(-30, Math.min(30, (y - body.y - ry) * 16));
    const softness = 0.22 / (body.inverseMass + body.inverseInertia * (rx * rx + ry * ry));
    const ix = (wantedX - vx) * softness;
    const iy = (wantedY - vy) * softness;
    body.vx += ix * body.inverseMass;
    body.vy += iy * body.inverseMass;
    body.spin += cross(rx, ry, ix, iy) * body.inverseInertia;
    body.spin *= 0.985;
  }

  return {
    set(list) {
      bodies = list;
      pairs = new Map();
      held = null;
      spare = 0;
    },
    /** Puts one more body in without disturbing the ones already resting. */
    add(body) {
      bodies = [...bodies, body];
    },
    /** Advances in fixed steps. Returns true while anything is still moving. */
    advance(seconds) {
      spare = Math.min(spare + seconds, 0.05);
      while (spare >= STEP) {
        step();
        spare -= STEP;
      }
      return Boolean(held) || bodies.some((body) => body.inverseMass && body.quiet < 0.4);
    },
    grab(x, y) {
      for (const body of bodies.toReversed()) {
        if (!body.inverseMass) continue;
        const c = Math.cos(body.angle);
        const s = Math.sin(body.angle);
        const localX = c * (x - body.x) + s * (y - body.y);
        const localY = -s * (x - body.x) + c * (y - body.y);
        if (Math.abs(localX) > body.halfWidth || Math.abs(localY) > body.halfHeight) continue;
        held = { body, localX, localY, x, y };
        return true;
      }
      return false;
    },
    drag(x, y) {
      if (held) Object.assign(held, { x, y });
    },
    release() {
      held = null;
    },
  };
}
