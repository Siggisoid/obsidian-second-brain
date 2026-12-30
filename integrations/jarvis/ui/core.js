// The core of Jarvis on the graphics card: polished bronze, rings of light and
// veils of gold dust, drawn in high dynamic range with bloom.
// Lengths are in bezel radii: the bezel ends at 1, the light lives inside 0.62.

const QUAD = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`;

const COMMON = `#version 300 es
precision highp float;
uniform vec2 uSize, uCenter, uTilt;
uniform float uRadius, uTime, uFlow, uSpin, uLevel, uBeat, uPower, uThink, uInside;
const float TAU = 6.2831853;
`;

const SCENE = `${COMMON}
out vec4 color;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + 1.), f.x), f.y);
}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
float lobe(float a, float at, float width) { float d = abs(mod(a - at + TAU * .5, TAU) - TAU * .5); return exp(-d * d / (width * width)); }

// Nested circles that shrink towards an off-centre focus: outer xyr, inner xyr.
const int RINGS = 15;
const vec4 R[RINGS] = vec4[RINGS](
  vec4(-.076, .0, .529, 1.), vec4(.037, -.192, .417, 1.), vec4(.054, -.209, .356, .55), vec4(.077, -.232, .284, 1.),
  vec4(.095, -.250, .212, .8), vec4(.122, -.276, .112, 1.7), vec4(-.073, .008, .183, 1.), vec4(-.075, .006, .126, .45),
  vec4(-.076, .003, .085, 1.6), vec4(-.224, .178, .285, .8), vec4(-.229, .188, .24, .45), vec4(-.234, .199, .192, .8),
  vec4(-.239, .209, .147, .5), vec4(-.243, .219, .113, .8), vec4(-.246, .225, .078, 1.5));

vec3 metal(vec2 q, float r, float a, float px) {
  float light = uTilt.x * .9 + uTime * .02;
  // Brushed bronze turns light into bands across the circle.
  float bands = .9 * lobe(a, -.72 + light, .32) + .5 * lobe(a, 2.25 + light, .42) + .35 * lobe(a, -2.0 + light, .2)
    + .28 * lobe(a, 1.1 - light, .16) + .3 * lobe(a, -1.42 + light, .1) + .22 * lobe(a, 2.85 - light, .12);
  vec2 way = q / max(r, .001); // instead of the angle, which has a seam on the left
  float grain = noise(vec2(r * 420., way.x * 3. + way.y)) * .5 + noise(vec2(r * 1300., way.y * 5.)) * .5;
  vec3 c = vec3(.012, .0075, .006) + vec3(.115, .045, .018) * bands * (.75 + .5 * grain);
  // The profile: a dark lip, a step, a dish that falls towards the core.
  c *= mix(1., .32, smoothstep(.90, .925, r));
  c *= .55 + .45 * smoothstep(.62, .80, r);
  c *= 1. - .55 * exp(-pow((r - .845) / .012, 2.)) - .5 * exp(-pow((r - .705) / .01, 2.));
  // What the core throws onto the metal.
  float shine = exp(-max(r - .58, 0.) * 5.5) * (.35 + .65 * fbm(way * 2.2 + vec2(uTime * .03, r * 3.)));
  c += vec3(.62, .25, .07) * shine * (.04 + uPower * (.10 + uLevel * .16));

  // Two polished crescents: the gap between a circle and one shifted inside it.
  vec2 at = q + uTilt * .012;
  float s1 = smoothstep(px, -px, length(at) - .9) * smoothstep(-px, px, length(at - vec2(.026, .0215)) - .866);
  float s2 = smoothstep(px, -px, length(at) - .88) * smoothstep(-px, px, length(at + vec2(.028, .0125)) - .849);
  float bright1 = lobe(a, -1.72 + light, .62) + .95 * lobe(a, 3.0 + light, .5), bright2 = lobe(a, .5 + light, .3);
  float bevel = .82 + .18 * sin((length(at) - .87) * 95.);
  vec3 dark = vec3(.10, .045, .03), cream = vec3(1.02, .70, .44);
  c = mix(c, (dark + cream * pow(min(bright1, 1.), 1.5)) * bevel, s1 * min(1., bright1 * 1.7 + .12));
  c = mix(c, (dark + cream * pow(bright2, 1.3)) * bevel, s2 * min(1., bright2 * 1.8));

  // Fine gold wires, each lit from its own side.
  for (int i = 0; i < 7; i++) {
    float f = float(i), at2 = .665 + .049 * f + .011 * sin(f * 4.7);
    float d = abs(length(q - .006 * vec2(sin(f * 2.4), cos(f * 1.7))) - at2);
    float lit = pow(.5 + .5 * cos(a - f * 1.9 - light * 2.), 3.);
    c += vec3(1.1, .62, .27) * exp(-pow(d / max(px * .9, .0014), 2.)) * (.05 + .75 * lit) * (.45 + .55 * uPower);
  }
  c += vec3(.5, .33, .24) * exp(-pow((r - .997) / max(px, .0022), 2.)) * (.25 + .5 * lobe(a, -2.2, 1.1));
  return c;
}

void main() {
  vec2 q = (vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - uCenter) / uRadius;
  float r = length(q), a = atan(q.y, q.x), px = 1. / uRadius;
  float on = uPower, open = 1. - uInside;
  vec3 c = vec3(.0088, .0098, .0122) * (1.1 - .25 * min(r, 2.));

  float out1 = max(r - 1., 0.);
  float breath = .9 + .1 * sin(uTime * .9) + uLevel * .5 + uBeat * .3;
  vec3 halo = vec3(.60, .30, .07) * (exp(-out1 * 8.5) * .20 + exp(-out1 * 3.2) * .035) * (.12 + .88 * on) * breath;
  c += halo * smoothstep(1. - px, 1. + px, r);
  float inDisc = smoothstep(1. + px, 1. - px, r);
  if (r < 1.02) c = mix(c, metal(q, r, a, px), inDisc);
  // Shafts of light over the metal.
  float shaft = pow(noise(q / max(r, .001) * 3.2 + uTime * .05), 3.) * exp(-max(r - .5, 0.) * 2.6);
  c += vec3(.75, .33, .10) * shaft * inDisc * on * (.22 + uLevel * .4);
  c *= mix(1., .25, uInside);

  vec2 e = q - uTilt * .035;
  if (length(e) < .78) {
    float cr = length(e);
    float body = smoothstep(.72, .2, cr);
    float smoke = fbm(e * 4.2 + vec2(uFlow * .11, -uFlow * .07) + fbm(e * 3. - uFlow * .05) * 1.4);
    vec3 warm = vec3(.42, .15, .038) * body * (.12 + 1.3 * smoke * smoke);
    c = mix(c, vec3(.018, .008, .004), smoothstep(.68, .5, cr) * .88 * open);
    c += warm * (.10 + .42 * on) * (1. + uLevel * .9 + uBeat * .5) * mix(1., .22, uInside);

    for (int i = 0; i < RINGS; i++) {
      float f = float(i), late = f * .038;
      float born = smoothstep(late, late + .42, on); // on waking they light up one after another
      if (born <= 0.) continue;
      vec2 sway = vec2(cos(uFlow * .35 + f * .12), sin(uFlow * .29 + f * .15)) * (.010 + uLevel * .03);
      float size = R[i].z * mix(.55, 1., born) * (1. + sin(uFlow * 1.3 - f * .9) * (.012 + uLevel * .10 + uBeat * .04));
      vec2 v = e - R[i].xy - sway;
      float wobble = sin(atan(v.y, v.x) * 5. + uFlow * 3. + f * .5) * uLevel * .03 * size;
      float d = length(v) - size + wobble, w = max(.0021 * (.7 + .4 * R[i].w), px * .8);
      float side = .62 + .38 * cos(atan(v.y, v.x) - f * 1.3 - uFlow * .5);
      float line = exp(-d * d / (w * w)) * 3.4 + .0042 / (abs(d) + .007) * exp(-abs(d) * 13.);
      float film = d < 0. ? exp(d * 20.) * .045 : 0.; // light caught inside the ring, like in a bubble
      c += vec3(1., .56, .20) * (line * side + film) * R[i].w * born * open * (.6 + uLevel * .5);
    }
    vec2 foci[3] = vec2[3](vec2(.122, -.276), vec2(-.076, .003), vec2(-.246, .225));
    for (int i = 0; i < 3; i++) {
      float d = length(e - foci[i]);
      c += vec3(1., .47, .15) * exp(-d * d * 60.) * (.02 + .26 * on) * (1. + uLevel * 1.6) * open;
    }
  }

  // The voice runs around the core; while he thinks, two arcs chase each other.
  float voice = (fbm(vec2(a * 9., uFlow * 1.6)) - .45) * uLevel * .10 * smoothstep(3.14, 2.6, abs(a));
  c += vec3(1., .66, .30) * exp(-pow((r - .632 - voice) / max(.0020, px), 2.)) * (uLevel * 3. + .22 * on) * open;
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? 1. : -1., turn = fract((a * s - uSpin * (2.2 + float(i))) / TAU);
    c += vec3(1., .62, .26) * 3.4 * uThink * smoothstep(.55, 1., turn) * exp(-pow((r - .655 - .022 * float(i)) / max(.0026, px), 2.)) * open;
  }
  color = vec4(max(c, 0.), 1.);
}`;

const DUST = `${COMMON}
uniform float uCount, uDot;
out vec4 vLight;
// Whole-number hash: with this many grains a sine leaves visible stripes.
float hash(uint n) {
  n = (n ^ 61u) ^ (n >> 16u); n *= 9u; n ^= n >> 4u; n *= 0x27d4eb2du; n ^= n >> 15u;
  return float(n >> 8u) / 16777216.;
}
mat3 turn(vec3 a) {
  vec3 s = sin(a), c = cos(a);
  return mat3(c.z, s.z, 0., -s.z, c.z, 0., 0., 0., 1.) * mat3(1., 0., 0., 0., c.x, s.x, 0., -s.x, c.x) * mat3(c.y, 0., -s.y, 0., 1., 0., s.y, 0., c.y);
}
void main() {
  float id = float(gl_VertexID), k = id / uCount;
  uint n = uint(gl_VertexID) * 3u;
  float h1 = hash(n), h2 = hash(n + 1u), h3 = hash(n + 2u);
  vec3 p; float light, big = .7 + 1.1 * h3 * h3;
  if (k < .94) {
    // Veils: threads wound around a sphere that waves like cloth.
    float veil = floor(k / .94 * 4.), strands = 86. + veil * 14.;
    float strand = floor(h1 * strands) / strands, along = h2 * TAU;
    float lat = acos(1. - 2. * (strand + .5 / strands));
    float wave = sin(lat * 5. + along * 2. + uFlow * .45 + veil * 2.) * .055 + sin(along * 3. - lat * 4. - uFlow * .32) * .045;
    float voice = sin(lat * 13. - uFlow * 4. + along) * uLevel * .10 * h3 + uBeat * .025 * h1;
    float radius = (veil < 2. ? .515 : .60) + wave + voice + (h3 - .5) * .008;
    p = vec3(sin(lat) * cos(along), cos(lat), sin(lat) * sin(along)) * radius;
    p = turn(vec3(.5 + veil * .8, uSpin * (veil == 1. || veil == 3. ? -.55 : .7) + veil * 1.7, veil * 1.1)) * p;
    // A veil seen edge-on is dense, seen flat it is thin.
    float edge = 1. - abs(p.z) / radius;
    light = (.05 + 1.15 * pow(max(edge, 0.), 3.2)) * (.45 + .55 * sin(along * 2. + veil + uFlow * .2));
    p.xy += (veil < 2. ? vec2(-.06, .0) : vec2(-.02, -.01));
  } else {
    float a = h1 * TAU + uTime * (.01 + .03 * h2), d = mix(.1, .66, sqrt(h2)) * (1. + uLevel * .25);
    p = vec3(cos(a) * d, sin(a) * d + sin(uTime * .3 + id) * .02, h3 - .5);
    light = .5 * h3; big *= 1.5;
  }
  light *= .55 + .45 * sin(uTime * (1. + 3. * h2) + id);
  p *= mix(.84, 1., smoothstep(0., .8, uPower));
  vec2 q = p.xy * (1. + p.z * .10) - uTilt * (.035 - p.z * .06);
  vec2 at = (uCenter + q * uRadius) / uSize * 2. - 1.;
  gl_Position = vec4(at.x, -at.y, 0., 1.);
  gl_PointSize = max(uDot * big, 1.);
  float strength = max(light, 0.) * (.16 + .84 * uPower) * (1. + uLevel * .9) * (1. - uInside * .72);
  vLight = vec4(mix(vec3(1., .36, .07), vec3(1., .66, .30), h2) * strength, 1.);
}`;
const DOT = `#version 300 es
precision mediump float;
in vec4 vLight; out vec4 color; uniform float uGain;
void main() { vec2 d = gl_PointCoord * 2. - 1.; color = vec4(vLight.rgb * exp(-dot(d, d) * 2.2) * uGain, 0.); }`;

const SMALLER = `#version 300 es
precision highp float; uniform sampler2D uImage; uniform vec2 uTarget; out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget, s = 1. / uTarget;
  vec3 c = texture(uImage, uv).rgb * 4.;
  c += texture(uImage, uv + s * vec2(.5, .5)).rgb + texture(uImage, uv + s * vec2(-.5, .5)).rgb;
  c += texture(uImage, uv + s * vec2(.5, -.5)).rgb + texture(uImage, uv + s * vec2(-.5, -.5)).rgb;
  color = vec4(min(c / 8., 40.), 1.);
}`;
const LARGER = `#version 300 es
precision highp float; uniform sampler2D uImage; uniform vec2 uTarget; out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget, s = 1. / vec2(textureSize(uImage, 0));
  vec3 c = texture(uImage, uv).rgb * 4.;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(i & 1, i >> 1) * 2. - 1.;
    c += texture(uImage, uv + s * d).rgb + texture(uImage, uv + s * (i < 2 ? vec2(d.x, 0.) : vec2(0., d.x))).rgb * 2.;
  }
  color = vec4(c / 16., 1.);
}`;
const FINISH = `#version 300 es
precision highp float; uniform sampler2D uImage, uBloom; uniform vec2 uTarget; uniform float uTime, uTint; uniform vec3 uAccent, uDeep; out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uTarget;
  vec3 c = texture(uImage, uv).rgb + texture(uBloom, uv).rgb * .055;
  // Another colour than gold: how yellow the light is says whether it is shadow, colour or a highlight.
  float k = clamp((c.g / max(c.r, 1e-4) - .30) / .62, 0., 1.);
  float light = max(c.r, max(c.g, c.b));
  vec3 accent = pow(uAccent, vec3(2.2)), deep = pow(uDeep, vec3(2.2)), white = mix(mix(vec3(1.), accent, .4), vec3(1.), smoothstep(.01, .1, light));
  vec3 other = (k < .6 ? mix(deep, accent, k / .6) : mix(accent, white, (k - .6) / .4)) * light;
  c = mix(c, other, uTint);
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); // film curve
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  // A trace of noise keeps the dark gradients free of bands.
  c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61., vec2(12.9898, 78.233))) * 43758.5453) - .5) / 160.;
  color = vec4(c, 1.);
}`;

const BLOOM_STEPS = 6;

/** Returns draw(values), or null when the browser has no WebGL 2. */
export function createCore(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const hdr = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
  const small = matchMedia("(pointer: coarse)").matches;
  const count = small ? 60000 : 170000;

  let programs, sizes = "", scene, steps;
  function program(vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(p, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.linkProgram(p);
    const places = {};
    return (values) => {
      gl.useProgram(p);
      for (const [name, v] of Object.entries(values)) {
        const at = places[name] ??= gl.getUniformLocation(p, name);
        if (Array.isArray(v)) gl[`uniform${v.length}f`](at, ...v); else gl.uniform1f(at, v);
      }
      return p;
    };
  }
  function target(w, h) {
    const texture = gl.createTexture(), buffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, hdr ? gl.RGBA16F : gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, size: [w, h], free() { gl.deleteTexture(texture); gl.deleteFramebuffer(buffer); } };
  }
  function start() {
    programs = {
      scene: program(QUAD, SCENE), dust: program(DUST, DOT), smaller: program(QUAD, SMALLER),
      larger: program(QUAD, LARGER), finish: program(QUAD, FINISH),
    };
    sizes = "";
    gl.bindVertexArray(gl.createVertexArray());
    gl.blendFunc(gl.ONE, gl.ONE);
  }
  start();
  // The driver may drop everything, for example after standby.
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", start);

  function pass(run, from, to, values = {}) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    const size = to?.size ?? [canvas.width, canvas.height];
    gl.viewport(0, 0, ...size);
    gl.bindTexture(gl.TEXTURE_2D, from.texture);
    run({ uTarget: size, ...values });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return function draw(v) {
    if (gl.isContextLost()) return;
    const { width, height } = canvas;
    if (sizes !== `${width}x${height}`) {
      sizes = `${width}x${height}`;
      scene?.free(); steps?.forEach((s) => s.free());
      scene = target(width, height);
      steps = Array.from({ length: BLOOM_STEPS }, (_, i) => target(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
    }
    const values = { uSize: [width, height], ...v };
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.buffer);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    programs.scene(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const zoom = v.uRadius / Math.min(width, height);
    if (zoom < 2.2) {
      const dot = Math.max(1.3, v.uRadius * (small ? .0062 : .0048));
      gl.enable(gl.BLEND);
      programs.dust({ ...values, uCount: count, uDot: dot, uGain: (small ? 1.1 : .5) * Math.min(1, (2.2 - zoom) * 2) });
      gl.drawArrays(gl.POINTS, 0, count);
      gl.disable(gl.BLEND);
    }
    steps.forEach((to, i) => pass(programs.smaller, i ? steps[i - 1] : scene, to));
    gl.enable(gl.BLEND);
    for (let i = BLOOM_STEPS - 1; i > 0; i--) pass(programs.larger, steps[i], steps[i - 1]);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, steps[0].texture); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(programs.finish({}), "uBloom"), 1);
    pass(programs.finish, scene, null, { uTime: v.uTime, uTint: v.uTint, uAccent: v.uAccent, uDeep: v.uDeep });
  };
}
