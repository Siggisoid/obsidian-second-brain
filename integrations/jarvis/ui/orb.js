// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// The face of Jarvis: a golden core of light rings and particles in a bronze bezel.
// Drawn on a 1600-unit square; the bezel is painted once, the core every frame.

const SIZE = 1600, CX = 800, CY = 800, TAU = Math.PI * 2;

// Nested rings that shrink from an outer circle towards an off-centre focus.
const NESTS = [
  { from: [822, 687, 246], to: [872, 637, 66], radii: [1, 0.8, 0.54, 0.31, 0], alpha: 1, phase: 0 },
  { from: [757, 805, 108], to: [755, 802, 50], radii: [1, 0.42, 0], alpha: 0.9, phase: 2.1 },
  { from: [668, 905, 168], to: [655, 933, 46], radii: [1, 0.78, 0.55, 0.32, 0.17, 0], alpha: 0.75, phase: 4.2 },
];
const MOODS = { //  spin, glow, swell
  idle: [0.12, 0.8, 0],
  listen: [0.2, 1, 0.03],
  think: [0.9, 1.05, -0.02],
  speak: [0.3, 1.15, 0.02],
};

function paintBezel(ctx) {
  const disc = (r, fill) => { ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.fillStyle = fill; ctx.fill(); };
  const ring = (r, width, style, x = CX, y = CY, a = 0, b = TAU) => {
    ctx.beginPath(); ctx.arc(x, y, r, a, b); ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke();
  };
  const conic = (start, stops) => {
    const g = ctx.createConicGradient(start, CX, CY);
    stops.forEach(([at, color]) => g.addColorStop(at, color));
    return g;
  };

  const halo = ctx.createRadialGradient(CX, CY, 560, CX, CY, 790);
  halo.addColorStop(0, "rgba(196,145,58,.85)");
  halo.addColorStop(0.3, "rgba(150,108,44,.42)");
  halo.addColorStop(0.65, "rgba(100,74,36,.13)");
  halo.addColorStop(1, "rgba(60,46,28,0)");
  disc(790, halo);

  disc(590, "#0e0b0a");
  // Brushed bronze: light falls in from the upper right and lower left.
  disc(586, conic(-1.75, [
    [0, "#1a100b"], [0.06, "#3b2216"], [0.13, "#6e4526"], [0.2, "#4a2b18"], [0.28, "#120d0b"],
    [0.4, "#1b110c"], [0.47, "#3d2416"], [0.53, "#160f0c"], [0.62, "#4a2c1b"], [0.7, "#2a1810"],
    [0.8, "#100c0b"], [0.9, "#2c1a12"], [1, "#1a100b"],
  ]));
  const shade = ctx.createRadialGradient(CX, CY, 380, CX, CY, 590);
  shade.addColorStop(0, "rgba(12,8,6,0)");
  shade.addColorStop(0.72, "rgba(12,8,6,.12)");
  shade.addColorStop(0.9, "rgba(10,8,8,.72)");
  shade.addColorStop(1, "rgba(10,9,9,.9)");
  disc(590, shade);
  ring(589, 3, "rgba(120,98,92,.55)");

  // The two polished crescents: the gap between a circle and one shifted inside it.
  const crescent = (r, width, towards, fill) => {
    const k = width / 2;
    ctx.beginPath();
    ctx.arc(CX, CY, r, 0, TAU);
    ctx.arc(CX - Math.cos(towards) * k, CY - Math.sin(towards) * k, r - k, 0, TAU, true);
    ctx.fillStyle = fill; ctx.fill();
  };
  crescent(531, 40, -2.45, conic(2.2, [
    [0, "rgba(120,78,58,0)"], [0.05, "rgba(150,104,82,.7)"], [0.12, "#e9c9aa"], [0.2, "#f6dcbd"],
    [0.27, "#a07a63"], [0.31, "#6d4c3c"], [0.37, "#b48d73"], [0.42, "#f8e2c4"], [0.5, "#f3d8b8"],
    [0.56, "#9c7156"], [0.62, "rgba(90,58,42,0)"], [1, "rgba(90,58,42,0)"],
  ]));
  crescent(519, 36, 0.42, conic(-0.5, [
    [0, "rgba(90,60,50,0)"], [0.06, "rgba(104,76,68,.8)"], [0.12, "#8d6c5e"], [0.17, "#f3d5b8"],
    [0.21, "#e2bd9c"], [0.27, "rgba(150,110,86,0)"], [1, "rgba(90,60,50,0)"],
  ]));

  const wire = (alpha, start) => conic(start, [
    [0, `rgba(255,214,150,${alpha})`], [0.2, `rgba(190,130,80,${alpha * 0.35})`],
    [0.45, `rgba(255,206,140,${alpha * 0.9})`], [0.7, `rgba(150,98,62,${alpha * 0.3})`],
    [1, `rgba(255,214,150,${alpha})`],
  ]);
  ring(574, 2, wire(0.45, 2.6));
  ring(558, 1.5, wire(0.3, 0.4));
  ring(486, 2.5, wire(0.9, 0.2));
  ring(470, 1.5, wire(0.5, 1.7));
  ring(446, 2, wire(0.6, 4), CX + 3, CY + 6);
  ring(414, 2.5, wire(0.85, 3.4), CX, CY - 3);
  [[540, 1.75, 2.15], [528, 0.9, 1.35], [462, 1.9, 2.5], [500, 2.55, 2.8], [452, 1.2, 1.8]].forEach(([r, a, b]) =>
    ring(r, 2, "rgba(255,206,150,.6)", CX, CY, a, b));

  // Soft beams crossing the metal.
  ctx.save();
  ctx.beginPath(); ctx.arc(CX, CY, 586, 0, TAU); ctx.clip();
  ctx.globalCompositeOperation = "lighter";
  ctx.filter = "blur(14px)";
  [[-0.88, 0.05, 0.2], [-1.42, 0.035, 0.13], [-0.55, 0.06, 0.12], [2.2, 0.07, 0.1], [1.35, 0.05, 0.08], [0.72, 0.05, 0.08]]
    .forEach(([angle, half, alpha]) => {
      const g = ctx.createRadialGradient(CX, CY, 250, CX, CY, 590);
      g.addColorStop(0, `rgba(255,176,88,${alpha})`);
      g.addColorStop(1, "rgba(255,160,80,0.02)");
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.arc(CX, CY, 590, angle - half, angle + half);
      ctx.fillStyle = g; ctx.fill();
    });
  ctx.restore();
}

// Two particle shells, combed into strands along the latitudes of a sphere.
const STRANDS = 64;
const SHELLS = [{ x: 757, y: 800, r: 312 }, { x: 772, y: 786, r: 362 }];
function makeParticles(count) {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - 2 * (((i % STRANDS) + 0.5 + (Math.random() - 0.5) * 0.35) / STRANDS);
    const r = Math.sqrt(1 - y * y), a = Math.random() * TAU;
    return { x: Math.cos(a) * r, y, z: Math.sin(a) * r, shell: SHELLS[Math.random() < 0.45 ? 0 : 1], seed: Math.random() };
  });
}

const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

// Notes laid out without a physics run: every folder is a disc of notes (best
// connected in the middle), the discs sit on a spiral from large to small.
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
  const folders = [...groups].map(([name, list]) => ({ name, list, r: 7 * Math.sqrt(list.length) + 6 }))
    .sort((a, b) => b.r - a.r);
  const placed = [];
  for (const f of folders) {
    for (let i = 0; ; i++) { // first free spot on the spiral
      const d = 5 * Math.sqrt(i), a = i * 2.399963;
      f.x = Math.cos(a) * d; f.y = Math.sin(a) * d;
      if (placed.every((o) => Math.hypot(o.x - f.x, o.y - f.y) > o.r + f.r + 8)) break;
    }
    placed.push(f);
  }
  const extent = Math.max(1, ...placed.map((f) => Math.hypot(f.x, f.y) + f.r));
  const fit = 300 / extent;
  for (const f of folders) {
    f.x = CX - 30 + f.x * fit; f.y = CY + f.y * fit; f.r *= fit;
    f.list.sort((a, b) => b.degree - a.degree).forEach((n, i) => {
      const d = 7 * Math.sqrt(i + 0.3) * fit, a = i * 2.399963;
      n.x = f.x + Math.cos(a) * d; n.y = f.y + Math.sin(a) * d;
      n.size = Math.min(2.6, 1 + Math.sqrt(n.degree) * 0.28) * fit;
    });
  }
  return { nodes: [...nodes].sort((a, b) => b.degree - a.degree), edges, folders, spacing: 7 * fit };
}

export function createOrb(canvas, { onZoom, onNote, onTap }) {
  const ctx = canvas.getContext("2d");
  const bezel = document.createElement("canvas");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const particles = makeParticles(15000);
  let mood = [...MOODS.idle], state = "idle";
  let level = 0, levelTarget = 0, beat = 0, angle = 0, flow = 0, last = 0;
  let w = 0, h = 0, dpr = 1, base = 1;
  // View: which world point sits in the screen's focus, and how far we are in.
  const view = { x: CX, y: CY, z: 1 }, goal = { x: CX, y: CY, z: 1 };
  let memory = null, hover = null, open = null;

  const focus = () => [w / 2, h * 0.41];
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
    base = Math.min(w * 1.18, h * 0.84) / SIZE;
    const px = Math.max(1, Math.round(SIZE * base * dpr));
    bezel.width = bezel.height = px;
    const b = bezel.getContext("2d");
    b.setTransform(px / SIZE, 0, 0, px / SIZE, 0, 0);
    paintBezel(b);
  }

  // Three strokes from wide and faint to thin and bright read as glow, without a slow blur.
  function glowRing(x, y, r, alpha, width = 3) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(r, 1), 0, TAU);
    [[9, 0.07, "255,160,60"], [4, 0.16, "255,190,100"], [1.2, 1, "255,232,176"]].forEach(([lw, a, rgb]) => {
      ctx.lineWidth = width * lw; ctx.strokeStyle = `rgba(${rgb},${Math.min(1, a * alpha)})`; ctx.stroke();
    });
  }

  function drawCore(t, glow, swell, inside) {
    const rings = 1 - inside; // zooming in clears the rings away from the memory
    const size = 1 + swell + level * 0.08 + beat * 0.03;
    const light = ctx.createRadialGradient(CX - 30, CY + 10, 0, CX, CY, 400 * size);
    const warm = glow * (1 - inside * 0.82);
    light.addColorStop(0, `rgba(255,190,104,${0.72 * warm})`);
    light.addColorStop(0.35, `rgba(214,132,60,${0.5 * warm})`);
    light.addColorStop(0.8, `rgba(130,74,34,${0.24 * warm})`);
    light.addColorStop(1, "rgba(90,50,24,0)");
    ctx.fillStyle = light;
    ctx.beginPath(); ctx.arc(CX, CY, 400 * size, 0, TAU); ctx.fill();

    if (view.z < 6) {
      const cosA = Math.cos(angle), sinA = Math.sin(angle), cosB = Math.cos(0.55), sinB = Math.sin(0.55);
      const dot = Math.max(1.9, 1 / (base * dpr)) / Math.sqrt(view.z);
      const swing = 8 + level * 58 + beat * 16;
      for (const [bright, color] of [[false, "rgba(255,176,88,.6)"], [true, "rgba(255,226,160,.9)"]]) {
        ctx.fillStyle = color;
        ctx.globalAlpha = Math.min(1, glow) * (1 - smooth(3, 6, view.z));
        for (const p of particles) {
          if ((p.seed > 0.62) !== bright) continue;
          const x1 = p.x * cosA - p.z * sinA, z1 = p.x * sinA + p.z * cosA;
          const y2 = p.y * cosB - z1 * sinB, z2 = p.y * sinB + z1 * cosB;
          // Keep the centre clear: points gather towards the silhouette.
          // The voice opens it, so particles stream through the core.
          if (Math.abs(z2) > 0.12 + p.seed * p.seed * (0.75 + level * 0.6)) continue;
          const wave = Math.sin(p.y * 9 + p.x * 5 + flow) * swing + Math.sin(p.z * 14 - flow * 1.7) * level * 26 * p.seed;
          const r = (p.shell.r + wave) * size;
          ctx.fillRect(p.shell.x + x1 * r, p.shell.y + y2 * r, dot, dot);
        }
      }
      ctx.globalAlpha = 1;
    }
    if (rings <= 0) return;

    glowRing(CX - 45, CY, 312 * size, 0.75 * glow * rings, 3);
    // Fine strands: great circles seen at an angle.
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 14; i++) {
      const a = angle * 0.6 + i * 0.449;
      ctx.beginPath();
      ctx.ellipse(CX - 30, CY, 318 * size, 318 * size * Math.abs(Math.sin(a * 0.9)), a, 0, TAU);
      ctx.strokeStyle = `rgba(255,190,110,${0.2 * glow * rings})`;
      ctx.stroke();
    }
    for (const n of NESTS) {
      const sway = 9 + level * 26;
      const dx = Math.cos(flow * 0.7 + n.phase) * sway, dy = Math.sin(flow * 0.55 + n.phase) * sway;
      const [fx, fy] = n.to;
      const hot = ctx.createRadialGradient(fx + dx, fy + dy, 0, fx + dx, fy + dy, n.to[2] * 2.6);
      hot.addColorStop(0, `rgba(255,206,128,${0.32 * n.alpha * glow * rings})`);
      hot.addColorStop(1, "rgba(255,170,80,0)");
      ctx.fillStyle = hot;
      ctx.fillRect(fx - 240, fy - 240, 480, 480);
      n.radii.forEach((k, i) => {
        const at = (j) => n.to[j] + (n.from[j] - n.to[j]) * k;
        const ripple = 1 + Math.sin(flow * 2.4 - i * 0.9 + n.phase) * (0.012 + level * 0.13 + beat * 0.04);
        glowRing(at(0) + dx, at(1) + dy, at(2) * size * ripple, n.alpha * glow * rings * (i % 2 ? 0.7 : 1), i === n.radii.length - 1 ? 4.5 : 2.6);
      });
    }
  }

  function drawMemory(t, alpha) {
    const px = 1 / (base * view.z); // one screen pixel in world units
    const [left, top] = toWorld(0, 0), [right, bottom] = toWorld(w, h);
    const seen = (n, pad = 20 * px) => n.x > left - pad && n.x < right + pad && n.y > top - pad && n.y < bottom + pad;
    const picked = hover || open;

    ctx.lineWidth = px;
    ctx.strokeStyle = `rgba(255,180,95,${alpha * (picked ? 0.08 : 0.16)})`;
    ctx.beginPath();
    for (const [a, b] of memory.edges) {
      if (!seen(a) && !seen(b)) continue;
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    if (picked) {
      ctx.lineWidth = 1.6 * px;
      ctx.strokeStyle = `rgba(255,224,160,${alpha * 0.8})`;
      ctx.beginPath();
      for (const n of picked.links) { ctx.moveTo(picked.x, picked.y); ctx.lineTo(n.x, n.y); }
      ctx.stroke();
    }

    const near = picked && new Set([picked, ...picked.links]);
    const visible = memory.nodes.filter((n) => seen(n));
    for (const n of visible) {
      const r = Math.min(9 * px, Math.max(n.size, 1.3 * px)) * (1 + level * 0.5 * Math.sin(flow * 3 + n.x));
      const lit = near ? (near.has(n) ? 1 : 0.35) : 0.9;
      for (const spread of r > 4 * px ? [3.4, 2.5, 1.7] : [2.4]) {
        ctx.fillStyle = `rgba(255,170,80,${alpha * lit * (r > 4 * px ? 0.11 : 0.22)})`;
        ctx.beginPath(); ctx.arc(n.x, n.y, r * spread, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = `rgba(255,228,170,${alpha * lit})`;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.fill();
    }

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
      ctx.strokeStyle = `rgba(25,20,17,${alpha * 0.9})`;
      ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
    };
    const short = (s) => (s.length > 34 ? `${s.slice(0, 33)}...` : s);
    if (picked && seen(picked)) label(picked.title, picked.x, picked.y - 22 * px, 15, `rgba(255,240,214,${alpha})`, true);
    const close = memory.spacing / px; // screen distance between neighbouring notes
    const far = 1 - smooth(45, 80, close);
    if (far > 0) for (const f of memory.folders) label(f.name || "Vault", f.x, f.y - f.r - 6 * px, 14, `rgba(255,214,150,${alpha * far})`);
    if (close > 26) for (const n of visible.slice(0, 400)) {
      if (n !== picked) label(short(n.title), n.x, n.y + Math.min(9 * px, n.size) + 17 * px, 12, `rgba(243,230,210,${alpha * smooth(26, 45, close)})`);
    }
  }

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    resize();
    const speed = calm.matches ? 0.15 : 1;
    const ease = 1 - Math.exp(-dt * 5);
    mood = mood.map((v, i) => v + (MOODS[state][i] - v) * ease);
    // Browsers do not expose the loudness of their own voice, so speech is
    // modelled as syllables inside phrases; word events add the beats.
    const t = now / 1000;
    const spoken = (0.45 + 0.55 * Math.abs(Math.sin(t * 7.3))) * (0.55 + 0.45 * Math.sin(t * 1.9) * Math.sin(t * 0.83 + 1));
    level += ((state === "speak" ? spoken : levelTarget) * (calm.matches ? 0.25 : 1) - level) * (1 - Math.exp(-dt * 12));
    beat *= Math.exp(-dt * 5);
    angle += dt * (mood[0] + level * 0.5) * speed;
    flow += dt * (0.7 + mood[0] + level * 4) * speed;
    const glide = calm.matches ? 1 : 1 - Math.exp(-dt * 9);
    view.z *= (goal.z / view.z) ** glide;
    view.x += (goal.x - view.x) * glide; view.y += (goal.y - view.y) * glide;

    const inside = memory ? smooth(1.35, 2.4, view.z) : 0;
    const s = base * view.z * dpr, [fx, fy] = focus();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, fx * dpr - view.x * s, fy * dpr - view.y * s);
    ctx.globalAlpha = 1 - inside * 0.75;
    if (view.z < 6) ctx.drawImage(bezel, 0, 0, SIZE, SIZE);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "lighter";
    drawCore(t, mood[1] + level * 0.4 + beat * 0.2, mood[2], inside);
    if (inside > 0) drawMemory(t, inside);
    ctx.globalCompositeOperation = "source-over";
    requestAnimationFrame(frame);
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
      const d = Math.hypot(n.x - x, n.y - y);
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
    if (!fingers.size) moved = 0;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener("pointermove", (e) => {
    const from = fingers.get(e.pointerId);
    if (!from) {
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
      if (moved > 6) {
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
      if (Math.hypot(x - CX, y - CY) < 590) onTap();
    }
  });
  canvas.addEventListener("pointercancel", (e) => fingers.delete(e.pointerId));
  requestAnimationFrame(frame);

  return {
    setState(name) { state = name; },
    setLevel(value) { levelTarget = value; },
    pulse() { beat = 1; },
    setMemory(next) { memory = next; hover = open = null; },
    enter() { Object.assign(goal, { x: CX - 30, y: CY, z: 2.6 }); settle(); },
    leave() { open = null; Object.assign(goal, { x: CX, y: CY, z: 1 }); settle(); },
    select(note) {
      open = note;
      if (!note) return;
      // On wide screens the note covers the right side, so aim left of it.
      const z = Math.min(maxZoom(), Math.max(goal.z, 60 / (memory.spacing * base)));
      Object.assign(goal, { z, x: note.x + (w > 900 ? 210 / (base * z) : 0), y: note.y });
      settle();
    },
  };
}
