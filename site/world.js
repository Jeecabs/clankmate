// The live 3D behind the page: machined parts, two coloured lights and one fragment per dither cell.
//
// A frame is drawn small, in three steps. Parts write how much electric and ultraviolet light they
// catch, a blur of that becomes glow and shadow, and the last step adds contact shading, lets a
// new colour flood the room and finishes everything on the brand's two dither ramps.

import { RAMPS } from "./clank.js";

export const FIELDS = { ink: 0, lime: 1, lilac: 2, ice: 3 };
const SPARKS = 40;

const PART_VERTEX = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in uvec2 kind;
layout(location = 2) in vec3 facing;
layout(location = 3) in float open;
uniform mat4 model;
uniform vec4 lens;      // scale x, scale y, offset x, offset y
uniform vec2 size;      // part scale, sideways stretch
out vec3 at;
out vec3 local;
out vec3 normal;
out float cavity;
flat out uvec2 surface;
void main() {
  local = position * size.x;
  local.x += sign(local.x) * size.y;
  vec4 view = model * vec4(local, 1.);
  at = view.xyz;
  normal = mat3(model) * facing;
  cavity = open;
  surface = kind;
  float far = -view.z;
  gl_Position = vec4(view.xy * lens.xy + lens.zw * far, (far - 2.) / 118. * 2. * far - far, far);
}`;

const PART_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec3 at;
in vec3 local;
in vec3 normal;
in float cavity;
flat in uvec2 surface;
uniform mat4 model;
uniform vec4 mood;      // electric gain, violet gain, light turn, position warp
uniform float signals[16];
uniform vec4 label;     // middle of the atlas row, atlas units per world unit, half width, on
uniform sampler2D labels;
layout(location = 0) out vec4 light;
layout(location = 1) out vec4 shape;

float softbox(vec3 ray, vec3 where, vec2 extent, float soft) {
  vec3 z = normalize(where), x = normalize(cross(vec3(0., 1., .001), z)), y = cross(z, x);
  float ahead = dot(ray, z);
  if (ahead <= 0.) return 0.;
  vec2 q = abs(vec2(dot(ray, x), dot(ray, y)) / ahead) - extent;
  return smoothstep(soft, -soft, max(q.x, q.y));
}

// The studio hangs off the camera, so a part is well lit from anywhere and glints as it turns.
vec2 studio(vec3 ray, float soft) {
  float c = cos(mood.z), s = sin(mood.z);
  ray.xz = mat2(c, -s, s, c) * ray.xz;
  float electric =
    softbox(ray, vec3(-1.1, 1.2, 1.1), vec2(.75, .3), soft) * .85 +
    softbox(ray, vec3(-1.6, -.1, .35), vec2(.2, 1.3), soft) * .8 +
    softbox(ray, vec3(-.2, 1.6, -.5), vec2(1.3, .22), soft) * .75;
  float violet =
    softbox(ray, vec3(1.25, -.7, 1.), vec2(.6, .28), soft) * .7 +
    softbox(ray, vec3(1.7, .4, .15), vec2(.2, 1.5), soft) * .95 +
    softbox(ray, vec3(.2, -1.6, .3), vec2(1.3, .25), soft) * .6;
  electric += .66 * pow(max(dot(ray, normalize(vec3(-.85, .6, .9))), 0.), 4.);
  violet += .6 * pow(max(dot(ray, normalize(vec3(.9, -.35, .85))), 0.), 4.);
  float wash = .5 + .5 * normalize(vec3(-.6, .8, 0.)).x * ray.x + .4 * ray.y;
  return vec2(electric + .13 * wash, violet + .13 * (1. - wash));
}

// Reflectance and roughness: alloy, edge, steel, graphite, black, face, two glows, name panel.
const vec2 METAL[9] = vec2[9](
  vec2(.84, .2), vec2(1.25, .11), vec2(.66, .28), vec2(.3, .26), vec2(.07, .34), vec2(1., .36),
  vec2(.1, .3), vec2(.1, .3), vec2(.2, .3));

float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(41.3, 289.1))) * 43758.5); }

void main() {
  int kind = int(surface.x);
  int signal = int(surface.y);
  vec3 n = normalize(normal);
  vec3 ray = normalize(at);
  if (dot(n, ray) > 0.) n = -n;
  vec3 middle = model[3].xyz;
  vec3 offset = (at - middle) / length(model[0].xyz);
  vec2 metal = METAL[kind];
  float brush = grain(vec2(local.x * 5., local.y * 60. + local.z * 9.)) - .5;
  n = normalize(n + vec3(0., brush * .05, 0.));
  vec3 bounce = reflect(ray, n);
  // Position bends the reflection a little, as a near light would, so no face is one flat tone.
  vec3 warped = normalize(bounce + vec3(offset.xy * mood.w, 0.));
  float shut = cavity * cavity;
  vec2 seen = studio(warped, metal.y) * mix(.16, 1., shut);
  vec2 spread = studio(n, 1.1) * .34 * cavity;
  float rim = pow(1. - max(dot(-ray, n), 0.), 4.) * .5;
  vec2 lit = (seen * (.85 + rim) + spread) * metal.x;
  // The two lights divide the work: electric leads on the left, violet on the right.
  float lean = clamp(.5 + offset.x * .3 * mood.w * 2.6 - offset.y * .12, 0., 1.);
  lit *= vec2(mix(1.25, .42, lean), mix(.34, 1.2, lean)) * mood.xy;
  lit = pow(lit, vec2(1.08));
  lit = lit / (1. + lit * .3);
  float burn = 0.;
  if (kind == 6 || kind == 7) {
    // Glowing vertices carry their own strength where the others carry shade.
    float level = signals[signal] * sqrt(cavity);
    // Window glass is lit from its top edge.
    if (signal == 5) level *= .3 + .5 * smoothstep(-2.6, 1.2, local.y + local.x * .18);
    burn = level;
    lit = lit * .4 + (kind == 6 ? vec2(level, 0.) : vec2(level * .12, level * .9));
  }
  if (kind == 8 && label.w > 0. && normal.z > .5) {
    vec2 uv = vec2(local.x, -local.y) * label.y;
    float ink = texture(labels, vec2(.5 + uv.x, label.x + uv.y)).r;
    burn = ink * .75;
    lit = mix(lit * .5, mood.x > mood.y ? vec2(1.02, 0.) : vec2(.02, 1.05), ink);
  }
  light = vec4(lit * .5, min(burn, 1.), 1.);
  float far = clamp(-at.z / 120., 0., .9999) * 255.;
  shape = vec4(n.xy * .5 + .5, floor(far) / 255., fract(far));
}`;

const PICTURE_VERTEX = `#version 300 es
uniform mat4 model;
uniform vec4 lens;
uniform vec2 size;
out vec2 uv;
out float far;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec4 view = model * vec4((uv - .5) * size, 0., 1.);
  uv.y = 1. - uv.y;
  far = -view.z;
  gl_Position = vec4(view.xy * lens.xy + lens.zw * far, (far - 2.) / 118. * 2. * far - far, far);
}`;

const PICTURE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
in float far;
uniform sampler2D picture;
uniform float drawn;    // how much of the picture has been drawn in, tile by tile
layout(location = 0) out vec4 light;
layout(location = 1) out vec4 shape;
void main() {
  // Tiles land roughly from the top left, and each one flashes as it arrives.
  vec2 tile = floor(uv * vec2(40., 26.));
  float chance = fract(sin(dot(tile, vec2(41.3, 289.1))) * 43758.5);
  float since = drawn * 1.25 - (chance * .55 + (tile.x / 40. + tile.y / 26.) * .225);
  if (since < 0.) discard;
  float flash = exp(-since * 24.) * step(drawn, .995);
  vec3 seen = texture(picture, uv).rgb;
  light = vec4(mix(seen, vec3(.1, .34, 1.), flash * .85), .5);
  float deep = clamp(far / 120., 0., .9999) * 255.;
  shape = vec4(.5, .5, floor(deep) / 255., fract(deep));
}`;

const COVER_VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.;
  gl_Position = vec4(corner, 0., 1.);
}`;

const BLUR_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec4 reach;     // step x, step y, first pass, pixel ratio
out vec4 result;
void main() {
  vec2 pixel = 1. / vec2(textureSize(source, 0));
  vec2 uv = gl_FragCoord.xy * reach.w * pixel;
  const float WEIGHT[5] = float[5](.227, .194, .121, .054, .016);
  vec4 sum = vec4(0.);
  for (int i = -4; i <= 4; i++) {
    vec4 tap = texture(source, uv + reach.xy * float(i) * pixel);
    if (reach.z > .5) {
      float lit = tap.a > .75 ? 1. : 0.;
      float heat = max(tap.b, smoothstep(.42, .62, tap.r + tap.g) * .5) * lit;
      tap = vec4(tap.rg * 2. * heat, 0., tap.a > .25 ? 1. : 0.);
    }
    sum += tap * WEIGHT[abs(i)];
  }
  result = sum;
}`;

const FINISH_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D light;
uniform sampler2D shape;
uniform sampler2D glow;
uniform vec2 size;
uniform vec4 flood;     // centre x, centre y, radius, edge width, all in cells
uniform ivec2 fields;   // the colour being covered, the colour covering it
uniform vec4 ring;      // centre x, centre y, radius, strength
uniform vec4 sparks[${SPARKS}];
uniform int sparkCount;
uniform float grit;     // how much ink the shadow puts on a bright field
uniform float ceiling;  // the height of the nav: parts dissolve before they reach it
out vec4 colour;
${RAMPS}
const vec3 ROOM[4] = vec3[4](
  vec3(7., 17., 38.), vec3(214., 255., 107.), vec3(201., 168., 255.), vec3(173., 243., 255.));

float depthAt(ivec2 cell) {
  vec2 packed_ = texelFetch(shape, clamp(cell, ivec2(0), ivec2(size) - 1) * 2, 0).ba;
  return (packed_.x * 255. + packed_.y) / 255. * 120.;
}

const ivec2 AROUND[10] = ivec2[10](
  ivec2(2, 1), ivec2(-2, 1), ivec2(1, -3), ivec2(-1, 3), ivec2(5, -1), ivec2(-5, -2),
  ivec2(3, 6), ivec2(-3, -6), ivec2(9, 4), ivec2(-8, 5));

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  // Four samples a cell: enough that a thin bevel stays a line instead of breaking into dashes.
  vec3 metal = vec3(0.), shown = vec3(0.);
  float metals = 0., pictures = 0.;
  for (int i = 0; i < 4; i++) {
    vec4 tap = texelFetch(light, cell * 2 + ivec2(i & 1, i >> 1), 0);
    if (tap.a > .75) { metal += tap.rgb; metals++; }
    else if (tap.a > .25) { shown += tap.rgb; pictures++; }
  }
  vec4 here = metals >= 2. ? vec4(metal / metals, 1.)
    : pictures >= 2. ? vec4(shown / pictures, .5) : vec4(0.);
  vec4 haze = texture(glow, gl_FragCoord.xy / size);
  float order = bayer(cell);
  float open = smoothstep(ceiling, ceiling * 1.7, size.y - gl_FragCoord.y);
  if (open <= order) here.a = 0.;
  haze *= open;

  float front = distance(gl_FragCoord.xy, flood.xy) - flood.z;
  bool covered = -front / flood.w > order;
  int room = covered ? fields.y : fields.x;
  float crest = flood.z > 0. ? exp(-abs(front) * .06) : 0.;
  float wave = ring.w * exp(-abs(distance(gl_FragCoord.xy, ring.xy) - ring.z) * .12);

  if (here.a < .25) {
    if (room == 0) {
      vec2 air = haze.rg * vec2(.62, .72) + vec2(.34, .3) * wave + vec2(.2, .3) * crest * float(fields.x != fields.y);
      colour = finish(air, 0., cell);
      if (colour.a < .5) colour = vec4(ROOM[0] / 255., 1.);
    } else {
      float under = texture(glow, (gl_FragCoord.xy + vec2(-5., 17.)) / size).a * open;
      bool dark = max(0., under * 1.25 - .25) * grit + wave * .5 > order;
      colour = vec4((dark ? ROOM[0] : ROOM[room]) / 255., 1.);
    }
  } else if (here.a < .75) {
    vec3 levels = here.rgb * 9.;
    colour = vec4((floor(levels) + step(vec3(order), fract(levels))) / 9., 1.);
  } else {
    float deep = depthAt(cell), hidden = 0.;
    for (int i = 0; i < 10; i++) {
      float nearer = deep - depthAt(cell + AROUND[i]);
      hidden += smoothstep(.04, .3, nearer) * smoothstep(2.4, .8, nearer);
    }
    vec2 lit = here.rg * 2. * (1. - .062 * hidden * (1. - here.b)) + haze.rg * .16 + wave * vec2(.3, .2);
    colour = finish(lit, 1., cell);
    if (colour.a < .5) colour = vec4(ROOM[0] / 255., 1.);
  }

  for (int i = 0; i < sparkCount; i++) {
    vec4 spark = sparks[i];
    vec2 to = spark.zw - spark.xy;
    float along = clamp(dot(gl_FragCoord.xy - spark.xy, to) / max(dot(to, to), 1e-3), 0., 1.);
    vec2 away = gl_FragCoord.xy - spark.xy - to * along;
    if (dot(away, away) < .6) colour = room == 0
      ? finish(vec2(mix(.62, 1.1, along), 0.), 1., cell)
      : vec4((along > .5 ? ULTRAVIOLET[3] : ROOM[0]) / 255., 1.);
  }
}`;

function link(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  const at = {};
  return {
    use() {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const logs = gl.getAttachedShaders(program).map((shader) => gl.getShaderInfoLog(shader));
        throw new Error(`A world shader did not link: ${logs.join(" ")}`);
      }
      this.use = () => gl.useProgram(program);
      this.use();
    },
    at: (name) => (at[name] ??= gl.getUniformLocation(program, name)),
  };
}

function target(gl, width, height, count, depth) {
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  const textures = Array.from({ length: count }, (_, index) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    const slot = gl.COLOR_ATTACHMENT0 + index;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, texture, 0);
    return texture;
  });
  gl.drawBuffers(textures.map((_, index) => gl.COLOR_ATTACHMENT0 + index));
  let buffer;
  if (depth) {
    buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer);
  }
  return {
    frame,
    textures,
    width,
    height,
    free() {
      textures.forEach((texture) => gl.deleteTexture(texture));
      if (buffer) gl.deleteRenderbuffer(buffer);
      gl.deleteFramebuffer(frame);
    },
  };
}

/** The machine's meshes, unpacked. Rejects when the browser cannot inflate them. */
export async function loadMachine() {
  const [manifest, packed] = await Promise.all([
    fetch("./media/machine.json").then((response) => response.json()),
    fetch("./media/machine.bin.gz"),
  ]);
  const inflated = packed.body.pipeThrough(new DecompressionStream("gzip"));
  return { manifest, bytes: await new Response(inflated).arrayBuffer() };
}

const ALL_ON = new Float32Array(16).fill(1);

/**
 * Null without WebGL2. Otherwise a renderer for `machine`: call `begin`, any number of `part` and
 * `picture`, then `finish`. Matrices take a part straight to camera space.
 */
export function createWorld(canvas, { manifest, bytes }) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;
  const parts = link(gl, PART_VERTEX, PART_FRAGMENT);
  const pictures = link(gl, PICTURE_VERTEX, PICTURE_FRAGMENT);
  const blur = link(gl, COVER_VERTEX, BLUR_FRAGMENT);
  const finish = link(gl, COVER_VERTEX, FINISH_FRAGMENT);

  const all = Object.values(manifest.parts);
  const vertices = all.reduce((sum, part) => sum + part.vertices, 0);
  const stride = manifest.vertexBytes;
  const mesh = new Uint8Array(bytes);
  for (const { vertex, glow = [] } of all) {
    for (const light of glow) {
      const strength = Math.min(255, (light.strength / 3.1) * 255);
      const first = vertex + light.vertex;
      for (let i = first; i < first + light.vertices; i++) mesh[i * stride + 11] = strength;
    }
  }
  const vertexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.subarray(0, vertices * stride), gl.STATIC_DRAW);
  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.subarray(vertices * stride), gl.STATIC_DRAW);
  for (const part of all) {
    part.shape = gl.createVertexArray();
    gl.bindVertexArray(part.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    const from = part.vertex * stride;
    for (let slot = 0; slot < 4; slot++) gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(0, 3, gl.SHORT, true, stride, from);
    gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_BYTE, stride, from + 6);
    gl.vertexAttribPointer(2, 3, gl.BYTE, true, stride, from + 8);
    gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, true, stride, from + 11);
  }
  gl.bindVertexArray(null);

  let scene;
  let half;
  let other;
  let columns = 1;
  let rows = 1;
  let labels = null;
  let using = null;
  const use = (program) => {
    if (using !== program) program.use();
    using = program;
  };
  const texture = (slot, value) => {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, value);
  };
  function upload(source) {
    const made = gl.createTexture();
    texture(0, made);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return made;
  }

  return {
    manifest,
    columns: () => columns,
    rows: () => rows,
    resize({ width, height, cell }) {
      columns = Math.ceil(width / cell);
      rows = Math.ceil(height / cell);
      canvas.width = columns;
      canvas.height = rows;
      canvas.style.width = `${columns * cell}px`;
      canvas.style.height = `${rows * cell}px`;
      for (const old of [scene, half, other]) old?.free();
      scene = target(gl, columns * 2, rows * 2, 2, true);
      const [w, h] = [Math.max(1, columns >> 2), Math.max(1, rows >> 2)];
      half = target(gl, w, h, 1, false);
      other = target(gl, w, h, 1, false);
    },
    upload,
    setLabels(source) {
      labels = upload(source);
    },
    begin() {
      // Also unhooks last frame's scene, which cannot be read while it is drawn into.
      texture(0, labels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.frame);
      gl.viewport(0, 0, scene.width, scene.height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
      gl.clearBufferfv(gl.COLOR, 1, [0.5, 0.5, 1, 0]);
      gl.clearBufferfv(gl.DEPTH, 0, [1]);
    },
    /** Later parts cover earlier ones, however deep they sit. */
    layer: () => gl.clearBufferfv(gl.DEPTH, 0, [1]),
    part(name, { model, lens, mood = [1, 1, 0, 0.3], signals = ALL_ON, stretch = 0, label }) {
      const part = manifest.parts[name];
      use(parts);
      gl.uniformMatrix4fv(parts.at("model"), false, model);
      gl.uniform4fv(parts.at("lens"), lens);
      gl.uniform2f(parts.at("size"), part.scale, stretch);
      gl.uniform4fv(parts.at("mood"), mood);
      gl.uniform1fv(parts.at("signals"), signals);
      if (label) {
        gl.uniform4f(parts.at("label"), label.middle, label.scale, label.half, 1);
      } else {
        gl.uniform4f(parts.at("label"), 0, 0, 0, 0);
      }
      gl.bindVertexArray(part.shape);
      gl.drawElements(gl.TRIANGLES, part.indices, gl.UNSIGNED_SHORT, part.index * 2);
    },
    picture(source, { model, lens, width, height, developed = 1 }) {
      use(pictures);
      gl.bindVertexArray(null);
      texture(1, source);
      gl.uniform1i(pictures.at("picture"), 1);
      gl.uniformMatrix4fv(pictures.at("model"), false, model);
      gl.uniform4fv(pictures.at("lens"), lens);
      gl.uniform2f(pictures.at("size"), width, height);
      gl.uniform1f(pictures.at("drawn"), developed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    finish({ fields, flood, ring, sparks, ceiling, grit = 0.5 }) {
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(null);
      use(blur);
      gl.viewport(0, 0, half.width, half.height);
      let from = scene.textures[0];
      const passes = [
        [half, 4, 0, 1, 8],
        [other, 0, 1, 0, 1],
        [half, 2.4, 0, 0, 1],
        [other, 0, 2.4, 0, 1],
      ];
      for (const [to, x, y, first, ratio] of passes) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame);
        texture(0, from);
        gl.uniform4f(blur.at("reach"), x, y, first, ratio);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        from = to.textures[0];
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, columns, rows);
      use(finish);
      texture(0, scene.textures[0]);
      texture(1, scene.textures[1]);
      texture(2, from);
      gl.uniform1i(finish.at("light"), 0);
      gl.uniform1i(finish.at("shape"), 1);
      gl.uniform1i(finish.at("glow"), 2);
      gl.uniform2f(finish.at("size"), columns, rows);
      gl.uniform2iv(finish.at("fields"), fields);
      gl.uniform4fv(finish.at("flood"), flood);
      gl.uniform4fv(finish.at("ring"), ring);
      gl.uniform1f(finish.at("grit"), grit);
      gl.uniform1f(finish.at("ceiling"), ceiling);
      const shown = sparks.slice(-SPARKS);
      gl.uniform1i(finish.at("sparkCount"), shown.length);
      if (shown.length) gl.uniform4fv(finish.at("sparks"), shown.flat());
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    /** Compiles and draws everything once, so the first scroll does not wait for the driver. */
    warm() {
      [parts, pictures, blur, finish].forEach(use);
    },
  };
}
