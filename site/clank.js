// The dithered 3D on this site, with no dependencies.
//
// `createMark` ray-marches the Clankmate mark as two machined halves. `createScene` plays an atlas
// of pre-rendered frames. Both draw one fragment per dither cell and let CSS scale the canvas up,
// so a full-screen hero costs about as much as a thumbnail, and nothing draws while nothing moves.

export const RAMPS = `
const float STOPS[8] = float[8](0., .14, .28, .42, .58, .74, .89, 1.);
const vec3 ELECTRIC[8] = vec3[8](
  vec3(7., 17., 38.), vec3(11., 30., 102.), vec3(21., 53., 208.), vec3(34., 87., 255.),
  vec3(26., 140., 255.), vec3(34., 221., 245.), vec3(125., 251., 196.), vec3(214., 255., 107.));
const vec3 ULTRAVIOLET[8] = vec3[8](
  vec3(7., 17., 38.), vec3(26., 15., 82.), vec3(63., 23., 184.), vec3(110., 43., 255.),
  vec3(155., 85., 255.), vec3(192., 124., 255.), vec3(227., 166., 255.), vec3(251., 220., 255.));

float bayer(ivec2 cell) {
  int x = cell.x & 7, y = cell.y & 7, xy = x ^ y;
  int v = ((xy & 1) << 5) | ((y & 1) << 4) | ((xy & 2) << 2) | ((y & 2) << 1) | ((xy & 4) >> 1) | ((y & 4) >> 2);
  return (float(v) + .5) / 64.;
}

// Brightness picks the step on a ramp and hue picks the ramp. Both are dithered, so the two
// lights weave where they meet instead of blending to grey.
vec4 finish(vec2 light, float coverage, ivec2 cell) {
  float value = clamp(light.x + light.y, 0., .999);
  float hue = light.y / max(light.x + light.y, 1e-4);
  bool violet = hue > bayer(cell + ivec2(5, 3));
  int step_ = 0;
  for (int i = 1; i < 8; i++) if (value >= STOPS[i]) step_ = i;
  float within = (value - STOPS[step_]) / (STOPS[min(step_ + 1, 7)] - STOPS[step_] + 1e-5);
  if (within > bayer(cell)) step_ = min(step_ + 1, 7);
  if (step_ == 0 && coverage < bayer(cell)) return vec4(0.);
  return vec4((violet ? ULTRAVIOLET[step_] : ELECTRIC[step_]) / 255., 1.);
}
`;

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.;
  gl_Position = vec4(corner, 0., 1.);
}`;

const MARK_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D outline;
uniform vec2 size;
uniform vec4 pose;   // centre x, centre y, scale, separation
uniform vec4 turn;   // yaw, pitch, roll, light angle
uniform vec2 impact; // flash, ring radius
uniform vec4 sparks[24];
uniform int sparkCount;
out vec4 colour;
${RAMPS}

const float DEPTH = .36;

float half2(vec2 p) {
  vec2 inside = clamp(p, -1.55, 1.55);
  return texture(outline, inside / 3.2 + .5).r + length(p - inside);
}

// One half: the outline extruded, bevelled, with a milled pocket in each face.
float solid(vec3 p) {
  float d = half2(p.xy);
  float pocket = smoothstep(-.115, -.135, d) * .055;
  vec2 w = vec2(d, abs(p.z) - DEPTH + pocket);
  float bevel = (w.x + w.y + .05) * .7071;
  return max(max(w.x, w.y), bevel);
}

vec2 both(vec3 p) {
  vec3 apart = vec3(-.7071, .7071, .22) * pose.w;
  vec3 b = p + apart;
  return vec2(solid(p - apart), solid(vec3(-b.xy, b.z)));
}

float map(vec3 p) { vec2 d = both(p); return min(d.x, d.y); }

vec3 normal(vec3 p) {
  const vec2 e = vec2(.004, -.004);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

// A rectangular studio light, seen by direction only.
float softbox(vec3 ray, vec3 at, vec2 extent, float soft) {
  vec3 z = normalize(at), x = normalize(cross(vec3(0., 1., .001), z)), y = cross(z, x);
  float facing = dot(ray, z);
  if (facing <= 0.) return 0.;
  vec2 q = abs(vec2(dot(ray, x), dot(ray, y)) / facing) - extent;
  return smoothstep(soft, -soft, max(q.x, q.y));
}

vec2 studio(vec3 ray, float soft, float aim) {
  float c = cos(aim), s = sin(aim);
  ray.xz = mat2(c, -s, s, c) * ray.xz;
  float electric =
    softbox(ray, vec3(-1.1, 1.2, 1.1), vec2(.75, .34), soft) * .8 +
    softbox(ray, vec3(-1.6, -.1, .35), vec2(.16, 1.3), soft) * .8 +
    softbox(ray, vec3(.25, 1.6, -.5), vec2(1.2, .2), soft) * .55;
  float violet =
    softbox(ray, vec3(1.3, -.8, 1.), vec2(.55, .26), soft) * .42 +
    softbox(ray, vec3(1.7, .5, .1), vec2(.14, 1.5), soft) * .8 +
    softbox(ray, vec3(-.3, -1.6, .3), vec2(1.3, .25), soft) * .5;
  // Two broad cards give the flat faces a long gradient to carry.
  electric += .62 * pow(max(dot(ray, normalize(vec3(-.75, .55, 1.))), 0.), 5.);
  violet += .5 * pow(max(dot(ray, normalize(vec3(.8, -.5, .95))), 0.), 4.);
  float wash = .5 + .5 * ray.y;
  return vec2(electric + .16 * wash, violet + .16 * (1. - wash));
}

float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(41.3, 289.1))) * 43758.5); }

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec2 uv = (gl_FragCoord.xy - size * .5) / size.y;
  vec2 q = (uv - pose.xy) / pose.z;

  float cy = cos(turn.x), sy = sin(turn.x), cx = cos(turn.y), sx = sin(turn.y), cz = cos(turn.z), sz = sin(turn.z);
  mat3 spin = mat3(cy, 0., -sy, 0., 1., 0., sy, 0., cy) * mat3(1., 0., 0., 0., cx, sx, 0., -sx, cx) * mat3(cz, sz, 0., -sz, cz, 0., 0., 0., 1.);
  vec3 origin = vec3(0., 0., 7.) * spin;
  vec3 ray = normalize(vec3(q * 2.6, -7.)) * spin;

  vec2 light = vec2(0.);
  float coverage = 0.;

  // Skip straight to the block the two halves can occupy.
  vec3 reach = vec3(1.16 + pose.w * .72, 1.16 + pose.w * .72, DEPTH + .04 + pose.w * .23);
  vec3 a = (-reach - origin) / ray, b = (reach - origin) / ray;
  float near = max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z));
  float far = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));

  if (near < far) {
    float t = near, glow = 0.;
    bool hit = false;
    for (int i = 0; i < 72; i++) {
      vec2 d = both(origin + ray * t);
      float closest = min(d.x, d.y);
      glow += exp(-9. * (abs(d.x) + abs(d.y))) * min(closest, .06);
      if (closest < .0016) { hit = true; break; }
      t += closest * .86;
      if (t > far) break;
    }
    if (hit) {
      vec3 p = origin + ray * t, n = normal(p);
      vec2 d = both(p);
      bool left = d.x < d.y;
      vec3 local = left ? p : vec3(-p.xy, p.z);
      bool face = abs(n.z) > .9;
      // Brushing runs across the flat faces; the bevels stay polished.
      float brush = grain(vec2(local.x * 3., local.y * 90.)) - .5;
      n = normalize(n + (face ? vec3(0., brush * .07, 0.) : vec3(0.)));
      vec3 bounce = reflect(ray, n);
      float rough = face ? .42 : .12;

      float open = 1.;
      float s = .05;
      for (int i = 0; i < 14; i++) {
        float ahead = map(p + n * .012 + bounce * s);
        open = min(open, 9. * ahead / s);
        if (ahead < .004 || s > 2.4) break;
        s += max(ahead, .03);
      }
      open = clamp(open, 0., 1.);

      // Position bends the reflection a little, as a near light would, so no face is one flat tone.
      vec3 warped = normalize(bounce + vec3(clamp(local.xy, -1., 1.) * (left ? .6 : -.6), 0.) * (face ? 1. : .35));
      // Each half has its own light, aimed so both front faces catch one at rest.
      float aim = turn.w + (left ? -.62 : .82);
      vec2 seen = studio(warped, rough, aim) * mix(.22, 1., open);
      vec2 spread = studio(normalize(n + vec3(p.xy * .3, 0.)), 1.1, aim) * .3;
      float rim = pow(1. - max(dot(-ray, n), 0.), 4.);
      vec2 metal = seen * (.78 + .5 * rim) + spread;
      // Each half belongs to one light, with a little of the other on its edges.
      metal *= left ? vec2(1.16, .3) : vec2(.24, 1.12);

      float between = left ? d.y : d.x;
      float spill = exp(-between * 7.) * (.25 + 2.6 * impact.x) * (face ? .25 : 1.);
      metal += left ? vec2(spill, 0.) : vec2(spill * .55, spill * .45);
      // A soft shoulder: highlights reach the top of the ramp without flattening a whole face.
      metal = pow(metal, vec2(1.12));
      light = metal / (1. + metal * .34) * (face ? 1. : 1.16);
      coverage = 1.;
    }
    float haze = glow * (.9 + 7. * impact.x);
    light += vec2(haze * .8, haze * .35);
  }

  // The clank: a ring through the grid, and the sparks.
  vec2 off = uv - pose.xy;
  float ring = abs(length(off) - impact.y);
  float wave = impact.x > .001 && coverage < .5 ? exp(-ring * 46.) * impact.x * .5 : 0.;
  light += vec2(wave * .5, wave * .7) * smoothstep(.02, .3, impact.y);
  for (int i = 0; i < sparkCount; i++) {
    vec4 spark = sparks[i];
    vec2 to = spark.zw - spark.xy;
    float along = clamp(dot(gl_FragCoord.xy - spark.xy, to) / max(dot(to, to), 1e-3), 0., 1.);
    float away = length(gl_FragCoord.xy - spark.xy - to * along);
    if (away < .72) light = vec2(mix(.6, 1.1, along), 0.);
  }
  colour = finish(light, coverage, cell);
}`;

const SCENE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D atlas;
uniform vec2 size;
uniform float frame;
uniform vec2 grid;
out vec4 colour;
${RAMPS}

void main() {
  vec2 at = clamp(vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size, .003, .997);
  vec2 tile = vec2(mod(frame, grid.x), floor(frame / grid.x));
  vec3 data = texture(atlas, (tile + at) / grid).rgb;
  colour = finish(data.gb, data.r, ivec2(gl_FragCoord.xy));
}`;

function program(gl, fragment) {
  const linked = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(linked, shader);
  }
  gl.linkProgram(linked);
  if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
    const logs = gl.getAttachedShaders(linked).map((shader) => gl.getShaderInfoLog(shader));
    throw new Error(`The dither shader did not link: ${logs.join(" ")}`);
  }
  gl.useProgram(linked);
  return (name) => gl.getUniformLocation(linked, name);
}

const context = (canvas) =>
  canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });

/** Sizes the canvas to whole cells and stretches it so each cell lands on whole pixels. */
function fit(canvas, cell) {
  const { clientWidth, clientHeight } = canvas.parentElement;
  const columns = Math.max(1, Math.ceil(clientWidth / cell));
  const rows = Math.max(1, Math.ceil(clientHeight / cell));
  if (canvas.width !== columns || canvas.height !== rows) {
    canvas.width = columns;
    canvas.height = rows;
  }
  canvas.style.width = `${columns * cell}px`;
  canvas.style.height = `${rows * cell}px`;
}

// The upper-left half of the mark, from mark.svg. The other half is this one turned 180 degrees.
const HALF = [
  [2.4, 8.4],
  [7.4, 3.4],
  [24.4, 3.4],
  [25.4, 4.4],
  [19.4, 10.4],
  [14.4, 10.4],
  [14.4, 15.4],
  [5.4, 24.4],
  [2.4, 21.4],
].map(([x, y]) => [(x - 16) / 13.6, (16 - y) / 13.6]);

/** Signed distance to the outline, baked once so the shader never touches the polygon. */
function bakeOutline(resolution) {
  const field = new Float32Array(resolution * resolution);
  for (let row = 0; row < resolution; row++) {
    for (let column = 0; column < resolution; column++) {
      const x = ((column + 0.5) / resolution - 0.5) * 3.2;
      const y = ((row + 0.5) / resolution - 0.5) * 3.2;
      let nearest = Infinity;
      let inside = false;
      for (let i = 0, j = HALF.length - 1; i < HALF.length; j = i++) {
        const [ax, ay] = HALF[i];
        const [bx, by] = HALF[j];
        const ex = bx - ax;
        const ey = by - ay;
        const along = Math.min(
          1,
          Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)),
        );
        nearest = Math.min(nearest, Math.hypot(x - ax - ex * along, y - ay - ey * along));
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      }
      field[row * resolution + column] = inside ? -nearest : nearest;
    }
  }
  return field;
}

/** Returns null when WebGL2 is missing, so the caller can leave the poster in place. */
export function createMark(canvas, cell) {
  const gl = context(canvas);
  if (!gl) return null;
  const uniform = program(gl, MARK_FRAGMENT);
  const at = Object.fromEntries(
    ["size", "pose", "turn", "impact", "sparks", "sparkCount"].map((name) => [name, uniform(name)]),
  );
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 256, 256, 0, gl.RED, gl.FLOAT, bakeOutline(256));
  for (const [key, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ]) {
    gl.texParameteri(gl.TEXTURE_2D, key, value);
  }

  const sparkData = new Float32Array(24 * 4);
  return {
    resize: () => fit(canvas, cell),
    /** Cells per unit of height, for placing sparks. */
    rows: () => canvas.height,
    columns: () => canvas.width,
    draw({ x, y, scale, apart, yaw, pitch, roll, light, flash, ring, sparks }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at.size, canvas.width, canvas.height);
      gl.uniform4f(at.pose, x, y, scale, apart);
      gl.uniform4f(at.turn, yaw, pitch, roll, light);
      gl.uniform2f(at.impact, flash, ring);
      const count = Math.min(sparks.length, 24);
      for (let i = 0; i < count; i++) sparkData.set(sparks[i], i * 4);
      gl.uniform4fv(at.sparks, sparkData);
      gl.uniform1i(at.sparkCount, count);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

/** Plays an atlas of light maps: red is coverage, green and blue are the two lights. */
export async function createScene(canvas, { source, columns, rows, cell }) {
  const response = await fetch(source);
  // From a blob the frames decode off the main thread, so loading a scene does not stall a scroll.
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
  const gl = context(canvas);
  if (!gl) return null;
  const uniform = program(gl, SCENE_FRAGMENT);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  bitmap.close();
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.uniform2f(uniform("grid"), columns, rows);
  const size = uniform("size");
  const frame = uniform("frame");
  return {
    resize: () => fit(canvas, cell),
    draw(index) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform1f(frame, index);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
