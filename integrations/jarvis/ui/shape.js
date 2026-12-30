// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// The shape of the memory and of the core. It is nothing but numbers, so that Jarvis can build himself any other one (himself.py):
// solids: kind (ball, box, cone, ring), at (middle), size (from the middle to the edge), turn (degrees around x, y, z);
// dots: free points of any surface, each with where it faces [x, y, z, a, b, c].
// x runs to the right, y up, z towards the eye. However large they are, together they get fitted into the same room.

const TAU = Math.PI * 2;
export const BRAIN = [
  ...[-1, 1].flatMap((side) => [
    { kind: "ball", at: [0, 0.18, side * 0.39], size: [1, 0.72, 0.37], down: 0.44, fold: "worms" },
    { kind: "ball", at: [-0.2, -0.17, side * 0.5], size: [0.58, 0.27, 0.25], fold: "worms" },
    { kind: "ball", at: [0.63, -0.34, side * 0.2], size: [0.35, 0.27, 0.32], fold: "stripes" },
  ]),
  { kind: "ball", at: [0.33, -0.6, 0], size: [0.13, 0.42, 0.13] },
];
const ROOM = [1, 0.95, 0.85], MOST = 42000; // half of the room, and how many dots are tried

function turned([x, y, z], [a, b, c]) {
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)];
  return [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c), z];
}
function turnedBack([x, y, z], [a, b, c]) {
  [x, y] = [x * Math.cos(c) + y * Math.sin(c), y * Math.cos(c) - x * Math.sin(c)];
  [x, z] = [x * Math.cos(b) - z * Math.sin(b), z * Math.cos(b) + x * Math.sin(b)];
  return [x, y * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - y * Math.sin(a)];
}

/** Below 1 a point is inside the solid. */
function depth(solid, point) {
  const { kind, at, size, turn, down, top } = solid;
  const [x, y, z] = turnedBack(point.map((v, k) => v - at[k]), turn);
  if (kind === "box") return Math.max(Math.abs(x) / size[0], Math.abs(y) / size[1], Math.abs(z) / size[2]) ** 2;
  if (kind === "ring") return ((Math.hypot(x / size[0], y / size[1]) - 1) * Math.min(size[0], size[1]) / size[2]) ** 2 + (z / size[2]) ** 2;
  if (kind === "cone") {
    const wide = 1 + (top - 1) * (y / size[1] + 1) / 2;
    return Math.abs(y) > size[1] ? 9 : Math.max((y / size[1]) ** 2, wide > 0.001 ? ((x / size[0]) ** 2 + (z / size[2]) ** 2) / wide ** 2 : 9);
  }
  return (x / size[0]) ** 2 + (y / (y < 0 ? down : size[1])) ** 2 + (z / size[2]) ** 2;
}

/** Points all over the surface of a solid, each with where it faces, around its own middle. */
function* surface({ kind, size, down, top }, count) {
  const [a, b, c] = size;
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count, v = i * 0.6180339887 % 1, angle = v * TAU, cos = Math.cos(angle), sin = Math.sin(angle);
    if (kind === "box") {
      const areas = [b * c, a * c, a * b], whole = areas[0] + areas[1] + areas[2];
      let at = u * whole, k = 0;
      while (k < 2 && at > areas[k]) at -= areas[k++];
      const side = i % 2 ? 1 : -1, p = [0, 0, 0], n = [0, 0, 0];
      p[k] = side * size[k]; n[k] = side;
      p[(k + 1) % 3] = (at / areas[k] * 2 - 1) * size[(k + 1) % 3]; p[(k + 2) % 3] = (v * 2 - 1) * size[(k + 2) % 3];
      yield [p, n];
    } else if (kind === "ring") {
      const round = i * 0.7548776662 % 1 * TAU, out = Math.cos(round) * c, thick = [cos * (a + out), sin * (b + out), Math.sin(round) * c];
      yield [thick, [cos * Math.cos(round), sin * Math.cos(round), Math.sin(round)]];
    } else if (kind === "cone") {
      const cap = a * c, whole = cap * (1 + top * top) + (1 + top) * b * (a + c), at = u * whole; // the bottom, the lid, then the side
      if (at < cap) { const r = Math.sqrt(at / cap); yield [[cos * r * a, -b, sin * r * c], [0, -1, 0]]; continue; }
      if (at < cap * (1 + top * top)) { const r = Math.sqrt((at / cap - 1)); yield [[cos * r * a, b, sin * r * c], [0, 1, 0]]; continue; }
      const k = (at - cap * (1 + top * top)) / (whole - cap * (1 + top * top)); // more of them where it is wide
      const wide = Math.abs(top - 1) < 0.001 ? 1 : Math.sqrt(1 + k * (top * top - 1)), up = Math.abs(top - 1) < 0.001 ? k : (wide - 1) / (top - 1);
      yield [[cos * a * wide, (up * 2 - 1) * b, sin * c * wide], [cos * b * 2 / a, 1 - top, sin * b * 2 / c]];
    } else {
      const y = 1 - 2 * u, r = Math.sqrt(1 - y * y), high = y < 0 ? down : b;
      yield [[cos * r * a, y * high, sin * r * c], [cos * r / a, y / high, sin * r / c]];
    }
  }
}

/** How bright a dot is, from 0 to 7. front: how much it faces the eye. The rim shines, as glass does; a dot that faces nowhere (a star, smoke) looks the same from all sides. */
export const glow = ({ facing, ridge }, front) => Math.min(7, facing.some(Boolean) ? front > 0 ? 3 + 2.5 * (1 - front) + 5 * (ridge - 0.55) : 0.8 : 4);

const whole = (solid) => ({ turn: [0, 0, 0], top: 0, down: solid.size[1], fold: "", ...solid });

/** size: 1 is usual. Returns inside(point), dots (the surface: where they are, where they face, how bright) with y down as the screen has it, room (how far it reaches), free (which part of it is no solid) and hasFront (from the side there would be little to see of it). */
export function makeShape({ solids = [], dots: free = [] } = { solids: BRAIN }, size = 1) {
  solids = solids.map(whole).map((s) => ({ ...s, turn: s.turn.map((v) => v * Math.PI / 180) }));
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], reach = (p) => p.forEach((v, k) => { low[k] = Math.min(low[k], v); high[k] = Math.max(high[k], v); });
  for (const solid of solids) for (const [p] of surface(solid, 300)) reach(turned(p, solid.turn).map((v, k) => v + solid.at[k]));
  const strays = solids.length ? 0 : Math.floor(free.length / 200); // a few single stars far out must not make everything small
  if (free.length) for (const end of [strays, free.length - 1 - strays]) reach([0, 1, 2].map((k) => free.map((dot) => dot[k]).sort((a, b) => a - b)[end]));
  const grow = Math.min(...ROOM.map((r, k) => 2 * r / Math.max(0.01, high[k] - low[k]))) * size, moved = (p) => p.map((v, k) => (v - (low[k] + high[k]) / 2) * grow);
  solids = solids.map((s) => ({ ...s, at: moved(s.at), size: s.size.map((v) => v * grow), down: s.down * grow }));
  const inside = ([x, y, z]) => solids.some((solid) => depth(solid, [x, -y, z]) < 1);

  const wanted = solids.map(({ kind, size: [a, b, c] }) => 9500 * (kind === "ring" ? 2.2 * (a + b) * c : kind === "ball" ? a * b + b * c + a * c : 1.6 * (a * b + b * c + a * c)));
  const fewer = Math.min(1, MOST / wanted.reduce((sum, n) => sum + n, 0)), dots = [];
  solids.forEach((solid, nth) => {
    for (const [local, facing] of surface(solid, Math.max(40, Math.round(wanted[nth] * fewer)))) {
      const p = turned(local, solid.turn).map((v, k) => v + solid.at[k]);
      if (solids.some((other) => other !== solid && depth(other, p) < 0.98)) continue; // hidden in another one
      const [u, v, w] = p.map((x) => x * 1.25);
      const hills = Math.sin(6 * u + 2 * Math.sin(1 - 4 * v)) + Math.sin(2 * Math.sin(5 * w + 2) - 7 * v) + Math.sin(6 * w + 2 * Math.sin(5 * u));
      const ridge = solid.fold === "worms" ? Math.abs(Math.sin(hills * 2.3)) : solid.fold ? Math.abs(Math.sin(46 * p[1] - 3 * p[0])) : 0.75;
      if (ridge < 0.55) continue;
      const lift = 1 + (ridge - 0.55) * 0.07, n = turned(facing, solid.turn), long = Math.hypot(...n) || 1, flip = [1, -1, 1];
      dots.push({ p: p.map((x, k) => (solid.at[k] + (x - solid.at[k]) * lift) * flip[k]), facing: n.map((x, k) => x / long * flip[k]), ridge });
    }
  });
  const ofSolids = dots.length;
  for (const dot of free) {
    const [x, y, z] = moved(dot.slice(0, 3));
    if (!solids.some((solid) => depth(solid, [x, y, z]) < 0.98)) dots.push({ p: [x, -y, z], facing: [dot[3], -dot[4], dot[5]], ridge: 0.75 });
  }
  return { inside, dots, room: ROOM.map((r) => r * size), free: dots.length ? 1 - ofSolids / dots.length : 0, hasFront: !ofSolids || high[2] - low[2] < 0.45 * (high[0] - low[0]) };
}
