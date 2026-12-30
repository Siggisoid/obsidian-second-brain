// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// The face of Jarvis: moods, zoom and the memory. core.js draws the core on the
// canvas behind; here the notes are drawn over it, on a 1600-unit square.

import { createCore } from "./core.js";

const SIZE = 1600, CX = 800, CY = 800, BEZEL = 590, TAU = Math.PI * 2;

const MOODS = { //  spin, light, thinking
  idle: [0.06, 0.1, 0],
  listen: [0.18, 1, 0],
  think: [0.5, 0.85, 1],
  speak: [0.24, 1, 0],
};

const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

// The memory is a brain. Its parts are ellipsoids: middle, radii (up and down differ), how the surface is folded.
// x runs from the forehead (left) to the back, y down, z from one ear to the other. One unit is SCALE.
const SCALE = 270;
const BRAIN = [
  ...[-1, 1].flatMap((side) => [
    { at: [0, -0.18, side * 0.39], r: [1, 0.72, 0.44, 0.37], fold: "worms" },
    { at: [-0.2, 0.17, side * 0.5], r: [0.58, 0.27, 0.27, 0.25], fold: "worms" },
    { at: [0.63, 0.34, side * 0.2], r: [0.35, 0.27, 0.27, 0.32], fold: "stripes" },
  ]),
  { at: [0.33, 0.6, 0], r: [0.13, 0.42, 0.42, 0.13], fold: "" },
];
const within = ({ at, r }, p, grown = 1) => {
  const y = p[1] - at[1];
  return ((p[0] - at[0]) / r[0]) ** 2 + (y / (y < 0 ? r[1] : r[2])) ** 2 + ((p[2] - at[2]) / r[3]) ** 2 < grown;
};
export const inBrain = (p) => BRAIN.some((part) => within(part, p));

const halton = (i, b) => { let f = 1, x = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; x += f * (i % b); } return x; };
/** Neighbours in space become neighbours in the list. */
function inOrder(points) {
  if (points.length < 3) return points;
  const wide = [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (const p of points) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return hi - lo; });
  const k = wide.indexOf(Math.max(...wide)), sorted = [...points].sort((a, b) => a[k] - b[k]), half = points.length >> 1;
  return [...inOrder(sorted.slice(0, half)), ...inOrder(sorted.slice(half))];
}

/** Every note gets a place in the brain, every folder a region of its own. */
export function layoutMemory(graph) {
  const nodes = graph.nodes.map((n) => ({ ...n, degree: 0, links: [] }));
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const edges = [];
  for (const { from, to } of graph.edges) {
    const a = byPath.get(from), b = byPath.get(to);
    if (!a || !b) continue;
    a.degree++; b.degree++;
    a.links.push(b); b.links.push(a);
    edges.push([a, b]);
  }
  const groups = new Map();
  for (const n of nodes) groups.has(n.folder) ? groups.get(n.folder).push(n) : groups.set(n.folder, [n]);
  let points = [];
  for (let i = 1; points.length < nodes.length; i++) {
    const p = [halton(i, 2) * 2 - 1, halton(i, 3) * 2 - 0.95, halton(i, 5) * 1.6 - 0.8];
    if (inBrain(p)) points.push(p);
  }
  points = inOrder(points);
  const spacing = SCALE * Math.sqrt(2.4 / Math.max(12, nodes.length)); // as seen from outside
  let next = 0;
  const folders = [...groups].sort((a, b) => b[1].length - a[1].length).map(([name, list]) => {
    const middle = [0, 0, 0];
    for (const n of list) {
      n.home = points[next++].map((v) => v * SCALE);
      n.p = [...n.home];
      n.size = Math.min(2.6, 1 + Math.sqrt(n.degree) * 0.28) * spacing / 10;
      n.home.forEach((v, k) => { middle[k] += v / list.length; });
    }
    return { name, p: middle };
  });
  return { nodes, edges, folders, spacing };
}

/** The folded surface: only the ridges, as fine dots that know where they face. */
function cortex() {
  const dots = [];
  for (const part of BRAIN) {
    const { at, r, fold } = part, count = Math.round(9500 * (r[0] * r[1] + r[1] * r[3] + r[0] * r[3]));
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * i + 1) / count, ring = Math.sqrt(1 - y * y), a = i * 2.399963;
      const dir = [Math.cos(a) * ring, y, Math.sin(a) * ring], radii = [r[0], y < 0 ? r[1] : r[2], r[3]];
      const p = dir.map((v, k) => at[k] + v * radii[k]);
      if (BRAIN.some((other) => other !== part && within(other, p, 0.98))) continue;
      const [u, v, w] = p.map((x) => x * 1.25);
      const hills = Math.sin(6 * u + 2 * Math.sin(4 * v + 1)) + Math.sin(7 * v + 2 * Math.sin(5 * w + 2)) + Math.sin(6 * w + 2 * Math.sin(5 * u));
      const ridge = fold === "worms" ? Math.abs(Math.sin(hills * 2.3)) : fold ? Math.abs(Math.sin(46 * p[1] + 3 * p[0])) : 0.7;
      if (ridge < 0.55) continue;
      const lift = 1 + (ridge - 0.55) * 0.07, facing = dir.map((x, k) => x / radii[k]), long = Math.hypot(...facing);
      dots.push({ p: p.map((x, k) => (at[k] + (x - at[k]) * lift) * SCALE), facing: facing.map((x) => x / long), ridge });
    }
  }
  return dots;
}

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The dark end of a colour leans towards the next pure red, green or blue: orange gets red shadows, ice gets blue ones. */
export function shade([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return [r * 0.6, g * 0.62, b * 0.66];
  return [r, g, b].map((v) => (v === max ? v : min * 0.2 + (v - min) * 0.42));
}

export function createOrb(canvas, behind, { onZoom, onNote, onTap }) {
  const ctx = canvas.getContext("2d");
  const drawCore = createCore(behind);
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const tilt = [0, 0], lean = [0, 0];
  let mood = [...MOODS.idle], state = "idle";
  let level = 0, levelTarget = null, beat = 0, angle = 0, flow = 0, last = 0;
  let w = 0, h = 0, dpr = 1, base = 1, full = 1, room = Infinity, isBall = false; // room: how large the core may get, so that the menu around it fits
  // View: which world point sits in the screen's focus, and how far we are in.
  const view = { x: CX, y: CY, z: 1 }, goal = { x: CX, y: CY, z: 1 };
  let memory = null, hover = null, open = null, busy = {};
  // The brain turns around `pivot`, a point in it, which is drawn at `spot`.
  let yaw = 0.35, pitch = 0.16, pivot = [0, 0, 0], pivotGoal = [0, 0, 0], spot = [CX, CY], turned = false, surface = null;
  let cy = 1, sy = 0, cp = 1, sp = 0;
  const aim = () => { cy = Math.cos(yaw); sy = Math.sin(yaw); cp = Math.cos(pitch); sp = Math.sin(pitch); };
  const towards = (x, y, z) => (z * cy - x * sy) * cp - y * sp; // the eye
  const turnBack = ([x, y]) => {
    aim();
    return [x * cy - y * sp * sy, y * cp, x * sy + y * sp * cy];
  };
  /** Puts a thing with a place in space (p) onto the screen: x, y, near (how much larger) and seen (0 to 1). */
  function project(thing, reach) {
    const a = thing.p[0] - pivot[0], b = thing.p[1] - pivot[1], c = thing.p[2] - pivot[2];
    const x = a * cy + c * sy, y = b * cp + (c * cy - a * sy) * sp, d = towards(a, b, c);
    const eye = reach * 3.2;
    thing.near = eye / Math.max(eye * 0.3, eye - d);
    thing.x = view.x + (spot[0] + x - view.x) * thing.near;
    thing.y = view.y + (spot[1] + y - view.y) * thing.near;
    thing.depth = d;
    thing.seen = (1 - smooth(reach * 1.1, reach * 1.9, d)) * (1 - 0.92 * smooth(-reach * 0.5, reach * 2.2, -d));
  }
  // Gold is how everything is drawn. Another colour is laid over it: accent and shadow, how much of them, and the busier instruments.
  let look = { accent: [255, 217, 147], deep: [255, 160, 60], tint: 0, hud: 0 }, wanted = look;
  let title = "";
  let wake = calm.matches ? 1 : 0; // the start: 0 is dark, 1 is there
  const rgba = (r, g, b, a) => {
    if (look.tint > 0.004) {
      const k = Math.min(1, Math.max(0, (g / Math.max(r, 1) - 0.45) / 0.5));
      const to = (k < 0.6 ? mix(look.deep, look.accent, k / 0.6) : mix(look.accent, [255, 255, 255], (k - 0.6) / 0.4)).map((v) => v * r / 255);
      [r, g, b] = mix([r, g, b], to, look.tint).map(Math.round);
    }
    return `rgba(${r},${g},${b},${a})`;
  };

  // As a ball in the background, or in a corner, there is nothing but the core.
  const isSmall = () => isBall || w < 420 && h < 420;
  const focus = () => [w / 2, h * (isSmall() ? 0.5 : 0.41)];
  const toWorld = (sx, sy, v = view) => {
    const [fx, fy] = focus();
    return [v.x + (sx - fx) / (base * v.z), v.y + (sy - fy) / (base * v.z)];
  };
  const maxZoom = () => (memory ? Math.max(8, 90 / (memory.spacing * base)) : 8);

  function resize() {
    const nextDpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.clientWidth === w && canvas.clientHeight === h && nextDpr === dpr) return;
    w = canvas.clientWidth; h = canvas.clientHeight; dpr = nextDpr;
    canvas.width = w * dpr; canvas.height = h * dpr;
    full = (isSmall() ? Math.min(w, h) * 1.18 : Math.min(w * 1.26, h * 0.98)) / SIZE;
    base = Math.min(full, room / BEZEL);
    behind.width = canvas.width; behind.height = canvas.height;
  }

  function drawMemory(t, alpha) {
    const px = 1 / (base * view.z); // one screen pixel in world units
    const [left, top] = toWorld(0, 0), [right, bottom] = toWorld(w, h);
    const seen = (n, pad = 20 * px) => n.x > left - pad && n.x < right + pad && n.y > top - pad && n.y < bottom + pad;
    const picked = hover || open;
    const reach = Math.max(h, 500) / 2 * px; // how deep the look goes: the closer, the thinner the slice
    aim();
    for (const n of memory.nodes) project(n, reach);
    for (const f of memory.folders) project(f, reach);
    drawCortex(alpha * (1 - smooth(3.6, 6.5, view.z)), px, reach);

    ctx.lineWidth = px;
    for (const back of [true, false]) {
      ctx.strokeStyle = rgba(255,180,95,alpha * (picked ? 0.08 : 0.2) * (back ? 0.4 : 1));
      ctx.beginPath();
      for (const [a, b] of memory.edges) {
        if (a.depth + b.depth < 0 !== back || a.seen + b.seen < 0.3 || !seen(a) && !seen(b)) continue;
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }
    if (picked) {
      ctx.lineWidth = 1.6 * px;
      ctx.strokeStyle = rgba(255,224,160,alpha * 0.8);
      ctx.beginPath();
      for (const n of picked.links) { ctx.moveTo(picked.x, picked.y); ctx.lineTo(n.x, n.y); }
      ctx.stroke();
    }

    const near = picked && new Set([picked, ...picked.links]);
    const visible = memory.nodes.filter((n) => n.seen > 0.03 && seen(n)).sort((a, b) => a.depth - b.depth);
    const glow = rgba(255,170,80,1), bright = rgba(255,228,170,1);
    for (const n of visible) {
      const r = Math.min(9 * px, Math.max(n.size * n.near, 1.3 * px)) * (1 + level * 0.5 * Math.sin(flow * 3 + n.x));
      const lit = near ? (near.has(n) ? 1 : 0.35 * n.seen) : 0.95 * n.seen;
      for (const spread of r > 4 * px ? [3.4, 2.5, 1.7] : [2.4]) {
        ctx.globalAlpha = alpha * lit * (r > 4 * px ? 0.11 : 0.22); ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(n.x, n.y, r * spread, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = alpha * lit; ctx.fillStyle = bright;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Labels: folders from afar, then as many titles as fit without touching.
    ctx.globalCompositeOperation = "source-over";
    ctx.textAlign = "center";
    const taken = [];
    const label = (text, x, y, size, color, force) => {
      ctx.font = `500 ${size * px}px system-ui, sans-serif`;
      const half = ctx.measureText(text).width / 2 + 5 * px, tall = size * 0.75 * px;
      if (!force && taken.some((o) => Math.abs(o.x - x) < o.half + half && Math.abs(o.y - y) < o.tall + tall)) return;
      taken.push({ x, y, half, tall });
      ctx.lineWidth = 4 * px; ctx.lineJoin = "round";
      ctx.strokeStyle = rgba(25,20,17,alpha * 0.9);
      ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
    };
    const short = (s) => (s.length > 34 ? `${s.slice(0, 33)}...` : s);
    if (picked && seen(picked)) label(picked.title, picked.x, picked.y - 22 * px, 15, rgba(255,240,214,alpha), true);
    const close = memory.spacing / px; // screen distance between neighbouring notes
    const far = 1 - smooth(45, 80, close);
    if (far > 0) for (const f of memory.folders) if (f.depth > -reach * 0.35) label(f.name || "Vault", f.x, f.y, 14, rgba(255,226,175,alpha * far * Math.min(1, f.seen * 1.2)));
    if (close > 26) for (const n of visible.filter((one) => one.seen > 0.45).reverse().slice(0, 300)) { // the nearest first
      if (n !== picked) label(short(n.title), n.x, n.y + Math.min(9 * px, n.size * n.near) + 17 * px, 12, rgba(243,230,210,alpha * n.seen * smooth(26, 45, close)));
    }
  }

  function drawCortex(alpha, px, reach) {
    if (alpha < 0.01) return;
    surface ||= cortex();
    const rows = Array.from({ length: 8 }, () => []); // from the far side to the near one
    for (const dot of surface) {
      project(dot, reach);
      const front = towards(dot.facing[0], dot.facing[1], dot.facing[2]); // the rim shines, as glass does
      rows[Math.min(7, Math.floor((front > 0 ? 3 + 2.5 * (1 - front) + 5 * (dot.ridge - 0.55) : 0.8)))].push(dot);
    }
    rows.forEach((dots, i) => {
      ctx.fillStyle = rgba(255,176,96,alpha * (0.04 + 0.115 * i) * (1 + level * 0.6));
      ctx.beginPath();
      for (const { x, y, near } of dots) { const size = 1.7 * px * near; ctx.rect(x - size / 2, y - size / 2, size, size); }
      ctx.fill();
    });
  }

  // The start: a spark, a line of light, then broken rings that turn in from outside and lock around the core.
  function drawWake() {
    const spark = smooth(0, 0.08, wake) * (1 - smooth(0.2, 0.42, wake)), line = smooth(0.05, 0.22, wake), fade = 1 - smooth(0.82, 1, wake);
    const shine = ctx.createRadialGradient(CX, CY, 0, CX, CY, 260);
    shine.addColorStop(0, rgba(255,236,200,spark)); shine.addColorStop(0.15, rgba(255,190,110,spark * 0.5)); shine.addColorStop(1, rgba(255,150,70,0));
    ctx.fillStyle = shine; ctx.fillRect(CX - 260, CY - 260, 520, 520);
    ctx.fillStyle = rgba(255,214,150,0.9 * line * (1 - smooth(0.24, 0.42, wake)));
    ctx.fillRect(CX - 1500 * line, CY - 1.2, 3000 * line, 2.4);
    ctx.lineCap = "butt";
    for (let i = 0; i < 7; i++) {
      const come = smooth(0.12 + i * 0.05, 0.5 + i * 0.05, wake);
      if (!come) continue;
      const r = BEZEL * (0.5 + i * 0.115) * (1 + 1.6 * (1 - come)), turn = (i % 2 ? -1 : 1) * (1 - come) * (3 + i * 0.7) + i, parts = 3 + i % 3;
      ctx.lineWidth = i % 3 === 0 ? 9 : 2.5;
      ctx.strokeStyle = rgba(255,196,120,fade * come * (i % 3 === 0 ? 0.35 : 0.75));
      for (let k = 0; k < parts; k++) {
        ctx.beginPath(); ctx.arc(CX, CY, r, turn + k * TAU / parts, turn + (k + 0.35 + 0.6 * come) * TAU / parts); ctx.stroke();
      }
    }
    const pulse = (wake - 0.7) / 0.3;
    if (pulse > 0) { // the last ring locks and sends a wave outwards
      ctx.lineWidth = 14 * (1 - pulse); ctx.strokeStyle = rgba(255,224,170,0.7 * (1 - pulse));
      ctx.beginPath(); ctx.arc(CX, CY, BEZEL * (1 + pulse * 1.7), 0, TAU); ctx.stroke();
    }
  }

  // The instruments around the core. In them: how busy the computer is.
  function drawInstruments(t, alpha) {
    const turn = angle * 0.6 + t * 0.03 * (calm.matches ? 0 : 1), gold = (a) => rgba(255,190,110,a * alpha);
    const arc = (r, from, to, width, color) => {
      ctx.lineWidth = width; ctx.strokeStyle = color;
      ctx.beginPath(); ctx.arc(CX, CY, BEZEL * r, from, to); ctx.stroke();
    };
    arc(1.055, 0, TAU, 0.6, gold(0.28));
    ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i < 180; i++) {
      const a = turn + i * TAU / 180, long = i % 15 === 0 ? 0.034 : i % 5 === 0 ? 0.02 : 0.011;
      for (const r of [1.075, 1.075 + long]) ctx[r === 1.075 ? "moveTo" : "lineTo"](CX + Math.cos(a) * BEZEL * r, CY + Math.sin(a) * BEZEL * r);
    }
    ctx.strokeStyle = gold(0.42); ctx.stroke();
    for (const [at, length, r, width, way, a] of [[0, 1.1, 1.135, 3.4, -1, 0.5], [2.3, 0.5, 1.135, 3.4, -1, 0.3], [3.6, 1.6, 1.135, 1.2, -1, 0.45],
      [0.6, 0.35, 1.165, 1.4, 1.7, 0.5], [2.9, 0.9, 1.165, 1.4, 1.7, 0.35]]) arc(r, at + turn * way, at + length + turn * way, width, gold(a * (0.7 + level * 0.6)));
    const px = 1 / (base * view.z);
    ctx.font = `600 ${11 * px}px system-ui, sans-serif`; ctx.textBaseline = "middle";
    [["CPU", busy.cpu, Math.PI - 0.52], ["RAM", busy.ram, Math.PI + 0.04], ["GPU", busy.gpu, -0.56], ["VRAM", busy.vram, 0]].forEach(([name, value, from], i) => {
      if (value === undefined || isTight) return;
      const [start, end] = [from, from + 0.48], left = i < 2;
      arc(1.215, start, end, 5, gold(0.13));
      const share = 0.48 * Math.min(1, value / 100);
      arc(1.215, left ? start : end - share, left ? start + share : end, 5, value > 85 ? rgba(255,120,80,0.9 * alpha) : gold(0.8));
      ctx.textAlign = left ? "right" : "left"; ctx.fillStyle = gold(0.85);
      const middle = (start + end) / 2;
      ctx.fillText(`${name} ${value} %`, CX + Math.cos(middle) * BEZEL * 1.25, CY + Math.sin(middle) * BEZEL * 1.25);
    });
    ctx.textBaseline = "alphabetic";
  }

  // The busier instruments, as on Tony Stark's screens: broken rings that turn against each other, and the voice as a ring of bars.
  function drawHud(t, alpha) {
    const turn = angle * 0.5 + t * 0.06 * (calm.matches ? 0 : 1), light = (a) => rgba(255, 205, 135, a * alpha), pale = (a) => rgba(255, 228, 175, a * alpha);
    const ring = (r, parts, fill, width, way, color, only = () => true) => {
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath();
      for (let i = 0; i < parts; i++) {
        if (!only(i)) continue;
        const from = turn * way + i * TAU / parts;
        ctx.moveTo(CX + Math.cos(from) * BEZEL * r, CY + Math.sin(from) * BEZEL * r);
        ctx.arc(CX, CY, BEZEL * r, from, from + TAU / parts * fill);
      }
      ctx.stroke();
    };
    ring(1.0, 3, 0.86, 2, -0.5, pale(0.55));
    ring(0.925, 48, 0.72, 26, 0.35, light(0.2), (i) => i % 16 > 2);
    ring(0.925, 48, 0.72, 26, 0.35, pale(0.6), (i) => i % 16 > 12);
    ring(0.845, 120, 0.35, 9, -0.7, light(0.5), (i) => i % 40 < 33);
    ring(0.79, 4, 0.55, 5, 1.1, pale(0.6));
    ring(0.765, 2, 0.8, 1.4, -1.4, light(0.6));
    ring(1.5, 6, 0.42, 1.6, 0.25, light(0.5));
    ring(1.53, 3, 0.16, 9, 0.25, light(0.4));
    ring(1.57, 90, 0.2, 5, -0.2, light(0.25), (i) => i % 30 < 18);
    ctx.lineWidth = 5; ctx.strokeStyle = pale(0.5 + level * 0.4); ctx.beginPath();
    for (let i = 0; i < 96; i++) { // the voice; at rest a quiet wave
      const a = i * TAU / 96, wave = Math.abs(Math.sin(a * 5 + flow * 1.7) * Math.sin(a * 3 - flow * 1.1));
      const long = 0.012 + wave * (0.02 + level * 0.13 + mood[2] * 0.03);
      for (const r of [0.66, 0.66 + long]) ctx[r === 0.66 ? "moveTo" : "lineTo"](CX + Math.cos(a) * BEZEL * r, CY + Math.sin(a) * BEZEL * r);
    }
    ctx.stroke();
    ctx.fillStyle = light(0.8); ctx.beginPath();
    for (let i = 0; i < 3; i++) { // pointers that run along the outside
      const a = -turn * 0.8 + i * TAU / 3;
      for (const [r, off] of [[1.035, 0], [1.075, -0.022], [1.075, 0.022]]) ctx[off ? "lineTo" : "moveTo"](CX + Math.cos(a + off) * BEZEL * r, CY + Math.sin(a + off) * BEZEL * r);
    }
    ctx.fill();
    if (!isSmall()) {
      ctx.font = "300 58px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = pale(0.85);
      ctx.fillText(title, CX, CY, BEZEL * 1.05); ctx.textBaseline = "alphabetic";
    }
  }

  // The panels of the menu: a line from the core to each, with a light that runs along it. The words in them are real buttons.
  let panels = [], isTight = false;
  function drawPanels(t, alpha) {
    const [fx, fy] = focus(), R = BEZEL * base * view.z, light = (a) => rgba(255, 196, 116, a * alpha), pale = (a) => rgba(255, 228, 175, a * alpha);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const line = (points, width, color) => {
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath();
      points.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](x, y)); ctx.stroke();
    };
    for (const [i, p] of panels.entries()) {
      p.glow = (p.glow ?? 0) + ((p.lit() ? 1 : 0) - (p.glow ?? 0)) * 0.18;
      const s = p.side, inner = s > 0 ? p.x : p.x + p.w, outer = s > 0 ? p.x + p.w : p.x, low = p.y + p.h, g = p.glow, cut = 13;
      // Frame: open at the outer end, with a cut corner and a bracket.
      ctx.beginPath();
      [[inner, low], [inner, p.y + cut], [inner + s * cut, p.y], [outer, p.y], [outer, low - cut], [outer - s * cut, low]].forEach(([x, y], n) => ctx[n ? "lineTo" : "moveTo"](x, y));
      ctx.closePath();
      const fill = ctx.createLinearGradient(inner, 0, outer, 0);
      fill.addColorStop(0, light(0.2 + g * 0.2)); fill.addColorStop(0.7, light(0.05 + g * 0.1)); fill.addColorStop(1, light(0.02 + g * 0.06));
      ctx.fillStyle = fill; ctx.fill();
      line([[inner, low - 6], [inner, p.y + cut], [inner + s * cut, p.y], [inner + s * p.w * 0.62, p.y]], 1.2, light(0.6 + g * 0.4));
      line([[outer - s * 16, p.y], [outer, p.y], [outer, p.y + 14]], 1.2, light(0.6 + g * 0.4));
      line([[outer, low - 24], [outer, low - cut], [outer - s * cut, low]], 1.2, light(0.6 + g * 0.4));
      line([[inner + s * 1.5, p.y + 20], [inner + s * 1.5, low - 14]], 3, pale(0.55 + g * 0.45));
      for (let n = 0; n < 5; n++) line([[inner + s * (p.w * 0.66 + n * 7), p.y], [inner + s * (p.w * 0.66 + n * 7 + 3), p.y]], 2.4, light(0.3 + 0.6 * ((Math.floor(t * 2) + i) % 5 === n)));
      // The way from the core.
      const a = Math.atan2((low - fy) * 0.62, s * R), from = [fx + Math.cos(a) * R * 1.05, fy + Math.sin(a) * R * 1.05];
      const bend = [inner - s * Math.min(34, Math.abs(inner - from[0]) * 0.35), low], way = [from, bend, [inner, low], [outer - s * cut, low]];
      line(way, 1.2, light(0.5 + g * 0.5));
      line([bend, [bend[0] + s * 12, low]], 3, light(0.7 + g * 0.3));
      ctx.fillStyle = pale(0.9); ctx.beginPath(); ctx.arc(...from, 3.2, 0, TAU); ctx.fill();
      const turn = t * (0.8 + g * 2) + i;
      for (const at of [0, Math.PI]) { ctx.lineWidth = 1.4; ctx.strokeStyle = light(0.8); ctx.beginPath(); ctx.arc(...from, 8 + g * 2, turn + at, turn + at + 1.9); ctx.stroke(); }
      if (calm.matches) continue;
      const parts = way.slice(1).map((to, n) => [way[n], to, Math.hypot(to[0] - way[n][0], to[1] - way[n][1])]), whole = parts.reduce((sum, [, , l]) => sum + l, 0);
      for (let n = 0; n < 9; n++) { // the light and its tail
        let d = ((t * (0.22 + level * 0.3) + i * 0.29) % 1.25) * whole - n * 4;
        if (d < 0 || d > whole) continue;
        const [p1, p2, l] = parts.find(([, , length]) => d <= length || ((d -= length), false)) || parts.at(-1);
        ctx.fillStyle = pale((1 - n / 9) * 0.95); ctx.beginPath(); ctx.arc(p1[0] + (p2[0] - p1[0]) * d / l, p1[1] + (p2[1] - p1[1]) * d / l, 2.6 - n * 0.2, 0, TAU); ctx.fill();
      }
    }
  }

  let page = null, pending = 0;
  // Draws for whichever window holds the canvas: it can move into the overlay.
  function run() {
    page?.cancelAnimationFrame(pending);
    page = canvas.ownerDocument.defaultView;
    pending = page.requestAnimationFrame(frame);
  }

  function frame() {
    const now = performance.now(); // each window counts its own frame time
    // Leave the graphics card to games: full speed only while something happens.
    const resting = Math.abs(look.tint - wanted.tint) + Math.abs(look.hud - wanted.hud) + Math.abs(look.accent[0] - wanted.accent[0]) < 0.5 && wake === 1 && state === "idle" && mood[1] < 0.12 && level < 0.02 && Math.abs(view.z - goal.z) < 0.01;
    if (now - last < (!resting ? 12 : canvas.ownerDocument.hasFocus() ? 30 : 95)) return run();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    resize();
    const speed = calm.matches ? 0.15 : 1;
    base += (Math.min(full, room / BEZEL) - base) * (1 - Math.exp(-dt * 7));
    const ease = 1 - Math.exp(-dt * 2.6);
    mood = mood.map((v, i) => v + (MOODS[state][i] - v) * ease);
    // Browsers do not expose the loudness of their built-in voice, so without a
    // level speech is modelled as syllables inside phrases; word events add the beats.
    const t = now / 1000;
    const spoken = (0.45 + 0.55 * Math.abs(Math.sin(t * 7.3))) * (0.55 + 0.45 * Math.sin(t * 1.9) * Math.sin(t * 0.83 + 1));
    level += ((levelTarget ?? (state === "speak" ? spoken : 0)) * (calm.matches ? 0.25 : 1) - level) * (1 - Math.exp(-dt * 12));
    beat *= Math.exp(-dt * 5);
    angle += dt * (mood[0] + level * 0.5) * speed;
    flow += dt * (0.7 + mood[0] + level * 4) * speed;
    const glide = calm.matches ? 1 : 1 - Math.exp(-dt * 9);
    view.z *= (goal.z / view.z) ** glide;
    view.x += (goal.x - view.x) * glide; view.y += (goal.y - view.y) * glide;

    if (wake < 1) wake = Math.min(1, wake + dt / 3.6);
    const grown = smooth(0.14, 0.72, wake), out = smooth(0.7, 1, wake); // the core opens, then everything around it lights up
    if (wake < 1 && wake > 0.7 && wake - dt / 3.6 <= 0.7) beat = 1;
    const inside = memory ? smooth(1.35, 2, view.z) : 0;
    if (inside > 0) {
      if (!hover && !open && !fingers.size) yaw += dt * 0.16 * speed * Math.min(1, 2.6 / view.z);
      pivot = mix(pivot, pivotGoal, glide);
      for (const n of memory.nodes) if (n.p !== n.home) n.p = Math.hypot(...n.p.map((v, k) => v - n.home[k])) < 0.1 ? n.home : mix(n.p, n.home, glide * 0.4);
    }
    const change = 1 - Math.exp(-dt * 2.2);
    look = { accent: mix(look.accent, wanted.accent, change), deep: mix(look.deep, wanted.deep, change),
      tint: look.tint + (wanted.tint - look.tint) * change, hud: look.hud + (wanted.hud - look.hud) * change };
    const s = base * view.z * dpr, [fx, fy] = focus();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, fx * dpr - view.x * s, fy * dpr - view.y * s);
    tilt.forEach((v, i) => { tilt[i] = v + (lean[i] * speed - v) * (1 - Math.exp(-dt * 3)); });
    drawCore?.({
      uCenter: [fx * dpr + (CX - view.x) * s, fy * dpr + (CY - view.y) * s], uRadius: Math.max(1, BEZEL * s * (0.02 + 0.98 * grown + 0.07 * Math.sin(grown * Math.PI))), uTilt: tilt,
      uTime: t * speed % 3600, uFlow: flow, uSpin: angle + 7 * (1 - wake) ** 2, uLevel: level, uBeat: beat,
      uPower: Math.max(mood[1], grown * (1 - out)), uThink: mood[2], uInside: inside,
      uTint: look.tint, uAccent: look.accent.map((v) => v / 255), uDeep: look.deep.map((v) => v / 255),
    });
    ctx.globalCompositeOperation = "lighter";
    if (inside > 0) drawMemory(t, inside);
    if (wake < 1) drawWake();
    if (inside < 1 && !isSmall() && w > 700) drawInstruments(t, (1 - inside) * out);
    if (inside < 1 && look.hud > 0.01) drawHud(t, (1 - inside) * look.hud * out);
    if (inside < 1 && panels.length) drawPanels(t, (1 - inside) * out);
    ctx.globalCompositeOperation = "source-over";
    run();
  }

  // Zoom around a screen point: what is under the pointer stays there.
  function zoomAt(factor, sx = focus()[0], sy = focus()[1]) {
    const [wx, wy] = toWorld(sx, sy, goal);
    goal.z = Math.min(maxZoom(), Math.max(1, goal.z * factor));
    const [nx, ny] = toWorld(sx, sy, goal);
    goal.x += wx - nx; goal.y += wy - ny;
    settle();
  }
  function settle() {
    // Never lose the core: the closer to the outside view, the closer to its centre.
    const room = 340 * smooth(1, 2.2, goal.z);
    goal.x = Math.min(CX + room, Math.max(CX - room, goal.x));
    goal.y = Math.min(CY + room, Math.max(CY - room, goal.y));
    onZoom(goal.z > 1.35);
  }
  function noteAt(sx, sy) {
    if (!memory || view.z < 1.6) return null;
    const [x, y] = toWorld(sx, sy);
    let best = null, reach = 20 / (base * view.z);
    for (const n of memory.nodes) {
      if (!(n.seen > 0.25)) continue;
      const d = Math.hypot(n.x - x, n.y - y) * (1.6 - 0.6 * n.seen); // rather the one in front
      if (d < reach) { reach = d; best = n; }
    }
    return best;
  }

  const fingers = new Map();
  let moved = 0;
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const step = e.deltaY * (e.deltaMode ? 30 : 1) * (e.ctrlKey ? 5 : 1);
    zoomAt(Math.exp(-Math.max(-300, Math.min(300, step)) * 0.0018), e.clientX, e.clientY);
  }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (!fingers.size) { moved = 0; turned = false; }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener("pointermove", (e) => {
    const from = fingers.get(e.pointerId);
    if (!from) {
      lean[0] = (e.clientX / w - 0.5) * 2; lean[1] = (e.clientY / h - 0.5) * 2;
      hover = noteAt(e.clientX, e.clientY);
      canvas.style.cursor = hover || view.z < 1.35 ? "pointer" : "grab";
      return;
    }
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(from[0] - other[0], from[1] - other[1]);
      const after = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
      if (before > 0 && after > 0) zoomAt(after / before, (e.clientX + other[0]) / 2, (e.clientY + other[1]) / 2);
      moved = 99;
    } else {
      moved += Math.hypot(e.clientX - from[0], e.clientY - from[1]);
      if (moved > 6 && goal.z > 1.35) { // turn the brain around what is in the middle of the view
        if (!turned && !open) {
          const step = [goal.x - spot[0], goal.y - spot[1]], by = turnBack(step);
          spot = [goal.x, goal.y];
          pivot = pivot.map((v, k) => v + by[k]); pivotGoal = pivotGoal.map((v, k) => v + by[k]);
        }
        turned = true;
        const pace = 0.0065 * Math.min(1, 3.5 / goal.z);
        yaw += (e.clientX - from[0]) * pace;
        pitch = Math.max(-1.45, Math.min(1.45, pitch - (e.clientY - from[1]) * pace));
      } else if (moved > 6) {
        goal.x -= (e.clientX - from[0]) / (base * goal.z);
        goal.y -= (e.clientY - from[1]) / (base * goal.z);
        settle();
      }
    }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener("pointerup", (e) => {
    fingers.delete(e.pointerId);
    if (fingers.size || moved > 6) return;
    const note = noteAt(e.clientX, e.clientY);
    if (note) onNote(note);
    else if (goal.z < 1.35) {
      const [x, y] = toWorld(e.clientX, e.clientY);
      if (Math.hypot(x - CX, y - CY) < BEZEL) onTap();
    }
  });
  canvas.addEventListener("pointercancel", (e) => fingers.delete(e.pointerId));
  run();

  return {
    run,
    setState(name) { state = name; },
    setLevel(value) { levelTarget = value; },
    pulse() { beat = 1; },
    setLoad(load) { busy = load; },
    /** Where the core rests: its middle and its radius in pixels. */
    place() { resize(); return [...focus(), BEZEL * full]; },
    /** The core stays smaller than this radius in pixels. */
    setRoom(radius) { room = radius; },
    setBall(on) { isBall = on; w = 0; resize(); },
    /** [{ x, y, w, h, side: 1 or -1, lit() }]; tight: there is no room beside them for how busy the computer is. */
    setPanels(list, tight) { panels = list; isTight = tight; },
    setLook(color, hud, isGold, name) { title = name; const accent = parse(color); wanted = { accent, deep: shade(accent), tint: isGold ? 0 : 1, hud: hud ? 1 : 0 }; },
    setMemory(next) { // what was there glides to its new place
      const old = new Map(memory?.nodes.map((n) => [n.path, n.p]));
      for (const n of next?.nodes || []) n.p = old.get(n.path) || n.home;
      memory = next; hover = null;
      open = open && next?.nodes.find((n) => n.path === open.path) || null;
    },
    enter() {
      spot = [CX, CY]; pivotGoal = [0, 0, 0]; yaw = 0.35; pitch = 0.16;
      Object.assign(goal, { x: CX, y: CY - 38, z: Math.min(2.1, Math.max(1.6, w * 0.9 / (2.1 * SCALE * base))) }); settle();
    },
    leave() { open = null; spot = [CX, CY]; pivotGoal = [0, 0, 0]; Object.assign(goal, { x: CX, y: CY, z: 1 }); settle(); },
    select(note) {
      open = note; hover = null;
      if (!note) return;
      // On wide screens the note covers the right side, so aim left of it.
      const z = Math.min(maxZoom(), Math.max(goal.z, 60 / (memory.spacing * base)));
      pivotGoal = note.home;
      Object.assign(goal, { z, x: spot[0] + (w > 900 ? 210 / (base * z) : 0), y: spot[1] });
      settle();
    },
  };
}
