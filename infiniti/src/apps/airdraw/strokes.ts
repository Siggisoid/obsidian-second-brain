// AIR Draw 2D model: strokes, smoothing, rendering and the .idraw format.
// Pure functions (no DOM state) so they can be unit-tested.

export type Brush2D = 'pen' | 'marker' | 'neon' | 'spray' | 'calligraphy' | 'eraser';

export const BRUSHES: { id: Brush2D; label: string; icon: string; key: string }[] = [
  { id: 'pen', label: 'Stift', icon: 'pen', key: 'b' },
  { id: 'marker', label: 'Marker', icon: 'brush', key: 'm' },
  { id: 'neon', label: 'Neon', icon: 'sparkle', key: 'n' },
  { id: 'spray', label: 'Spray', icon: 'wave', key: 's' },
  { id: 'calligraphy', label: 'Kalligrafie', icon: 'type', key: 'k' },
  { id: 'eraser', label: 'Radierer', icon: 'eraser', key: 'e' },
];

export interface Stroke {
  id: string;
  brush: Brush2D;
  color: string;
  size: number;
  /** Flat [x, y, pressure, x, y, pressure, ...] in document units. */
  points: number[];
  seed: number;
}

export interface DrawDoc {
  format: 'infiniti-airdraw';
  version: 1;
  width: number;
  height: number;
  /** CSS hex colour or 'transparent'. */
  background: string;
  strokes: Stroke[];
}

export const DOC_W = 1600;
export const DOC_H = 1000;
export const MAX_STROKES = 20000;
export const MAX_POINTS = 60000;

export function newDoc(background = '#0b0e1c'): DrawDoc {
  return { format: 'infiniti-airdraw', version: 1, width: DOC_W, height: DOC_H, background, strokes: [] };
}

/** Deterministic PRNG (mulberry32), used so spray strokes re-render identically. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Input smoothing: exponential follow with a minimum step. `amount` 0 = raw,
 * 1 = very smooth. Returns null while the point is too close to the last one.
 */
export class StrokeSmoother {
  private last: { x: number; y: number; p: number } | null = null;
  constructor(
    private amount: number,
    private minDist = 0.75,
  ) {}
  push(x: number, y: number, p: number): { x: number; y: number; p: number } | null {
    if (!this.last) {
      this.last = { x, y, p };
      return { x, y, p };
    }
    const k = 1 - Math.min(0.92, Math.max(0, this.amount) * 0.88);
    const nx = this.last.x + (x - this.last.x) * k;
    const ny = this.last.y + (y - this.last.y) * k;
    const np = this.last.p + (p - this.last.p) * Math.max(k, 0.3);
    if (Math.hypot(nx - this.last.x, ny - this.last.y) < this.minDist) return null;
    this.last = { x: nx, y: ny, p: np };
    return { ...this.last };
  }
  /** Final point: pull the stroke end to the true input position. */
  finish(x: number, y: number, p: number): { x: number; y: number; p: number } | null {
    if (!this.last) return null;
    if (Math.hypot(x - this.last.x, y - this.last.y) < this.minDist) return null;
    this.last = { x, y, p };
    return { x, y, p };
  }
}

/** Ramer-Douglas-Peucker simplification on flat [x, y, p] triples. */
export function simplify(points: number[], eps = 0.35): number[] {
  const n = points.length / 3;
  if (n <= 2) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = points[a * 3];
    const ay = points[a * 3 + 1];
    const bx = points[b * 3];
    const by = points[b * 3 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let best = -1;
    let bestD = eps;
    for (let i = a + 1; i < b; i++) {
      const px = points[i * 3];
      const py = points[i * 3 + 1];
      const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      // Keep pressure changes too.
      const dp = Math.abs(points[i * 3 + 2] - (points[a * 3 + 2] + points[b * 3 + 2]) / 2) * 4;
      const score = Math.max(d, dp);
      if (score > bestD) {
        bestD = score;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
  return out;
}

export function hexToRgba(hex: string, alpha: number): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(255,255,255,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Brushes drawn segment by segment straight onto the ink layer. */
export const INCREMENTAL: ReadonlySet<Brush2D> = new Set<Brush2D>(['spray', 'eraser', 'calligraphy']);

function smoothPath(ctx: CanvasRenderingContext2D, pts: number[]) {
  const n = pts.length / 3;
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  if (n === 2) {
    ctx.lineTo(pts[3], pts[4]);
    return;
  }
  for (let i = 1; i < n - 1; i++) {
    const x = pts[i * 3];
    const y = pts[i * 3 + 1];
    const mx = (x + pts[i * 3 + 3]) / 2;
    const my = (y + pts[i * 3 + 4]) / 2;
    ctx.quadraticCurveTo(x, y, mx, my);
  }
  ctx.lineTo(pts[(n - 1) * 3], pts[(n - 1) * 3 + 1]);
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.3, r), 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draw a stroke. For incremental brushes `from` is the first point index to
 * draw (segments start at from-1), so live drawing only adds new parts.
 */
export function renderStroke(ctx: CanvasRenderingContext2D, s: Stroke, from = 0) {
  const pts = s.points;
  const n = pts.length / 3;
  if (n === 0) return;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (s.brush) {
    case 'pen': {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      const uniform = pts.every((_, i) => i % 3 !== 2 || Math.abs(pts[i] - pts[2]) < 0.02);
      if (n === 1) dot(ctx, pts[0], pts[1], (s.size * (0.35 + 0.65 * pts[2])) / 2);
      else if (uniform) {
        ctx.lineWidth = s.size * (0.35 + 0.65 * pts[2]);
        smoothPath(ctx, pts);
        ctx.stroke();
      } else {
        for (let i = 1; i < n; i++) {
          ctx.lineWidth = s.size * (0.35 + 0.65 * (pts[i * 3 + 2] + pts[i * 3 - 1]) * 0.5);
          ctx.beginPath();
          ctx.moveTo(pts[i * 3 - 3], pts[i * 3 - 2]);
          ctx.lineTo(pts[i * 3], pts[i * 3 + 1]);
          ctx.stroke();
        }
      }
      break;
    }
    case 'marker': {
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineCap = 'square';
      ctx.lineWidth = s.size * 2.2;
      if (n === 1) {
        const w = s.size * 2.2;
        ctx.fillRect(pts[0] - w / 2, pts[1] - w / 2, w, w);
      } else {
        smoothPath(ctx, pts);
        ctx.stroke();
      }
      break;
    }
    case 'neon': {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = s.size * 2.6;
      ctx.lineWidth = s.size;
      if (n === 1) dot(ctx, pts[0], pts[1], s.size / 2);
      else {
        smoothPath(ctx, pts);
        ctx.stroke();
        ctx.stroke();
      }
      ctx.shadowBlur = s.size;
      ctx.shadowColor = '#ffffff';
      ctx.strokeStyle = hexToRgba('#ffffff', 0.85);
      ctx.fillStyle = hexToRgba('#ffffff', 0.85);
      ctx.lineWidth = Math.max(1, s.size * 0.32);
      if (n === 1) dot(ctx, pts[0], pts[1], ctx.lineWidth / 2);
      else {
        smoothPath(ctx, pts);
        ctx.stroke();
      }
      break;
    }
    case 'spray': {
      ctx.fillStyle = s.color;
      const radius = s.size * 2.2;
      const count = Math.round(10 + s.size * 1.6);
      const dotSize = Math.max(1.3, s.size * 0.16);
      for (let i = Math.max(0, from); i < n; i++) {
        const r = rng(s.seed + i * 7919);
        const p = pts[i * 3 + 2];
        for (let k = 0; k < count; k++) {
          const a = r() * Math.PI * 2;
          const d = Math.sqrt(r()) * radius * (0.6 + 0.4 * p);
          ctx.globalAlpha = 0.35 + r() * 0.55;
          ctx.fillRect(pts[i * 3] + Math.cos(a) * d, pts[i * 3 + 1] + Math.sin(a) * d, dotSize, dotSize);
        }
      }
      break;
    }
    case 'calligraphy': {
      ctx.fillStyle = s.color;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 0.6;
      const nib = { x: Math.cos(-Math.PI / 4), y: Math.sin(-Math.PI / 4) };
      if (n === 1) {
        const h = s.size * 0.9 * pts[2];
        ctx.beginPath();
        ctx.moveTo(pts[0] - nib.x * h, pts[1] - nib.y * h);
        ctx.lineTo(pts[0] + nib.x * h, pts[1] + nib.y * h);
        ctx.stroke();
      }
      for (let i = Math.max(1, from); i < n; i++) {
        const ax = pts[i * 3 - 3];
        const ay = pts[i * 3 - 2];
        const bx = pts[i * 3];
        const by = pts[i * 3 + 1];
        const ha = s.size * 0.9 * (0.4 + 0.6 * pts[i * 3 - 1]);
        const hb = s.size * 0.9 * (0.4 + 0.6 * pts[i * 3 + 2]);
        ctx.beginPath();
        ctx.moveTo(ax + nib.x * ha, ay + nib.y * ha);
        ctx.lineTo(bx + nib.x * hb, by + nib.y * hb);
        ctx.lineTo(bx - nib.x * hb, by - nib.y * hb);
        ctx.lineTo(ax - nib.x * ha, ay - nib.y * ha);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'eraser': {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000';
      ctx.fillStyle = '#000';
      ctx.lineWidth = s.size * 2.4;
      if (n === 1 || from === 0) dot(ctx, pts[0], pts[1], s.size * 1.2);
      ctx.beginPath();
      const start = Math.max(1, from);
      if (start < n) {
        ctx.moveTo(pts[start * 3 - 3], pts[start * 3 - 2]);
        for (let i = start; i < n; i++) ctx.lineTo(pts[i * 3], pts[i * 3 + 1]);
        ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const BRUSH_IDS = new Set(BRUSHES.map((b) => b.id));

/** Validate and normalise a parsed .idraw document. Throws on wrong format. */
export function parseDoc(value: unknown): DrawDoc {
  const v = value as Partial<DrawDoc> | null;
  if (!v || typeof v !== 'object' || v.format !== 'infiniti-airdraw') throw new Error('Keine AIR-Draw-Datei');
  if (typeof v.version !== 'number' || v.version > 1) throw new Error('Diese AIR-Draw-Version wird nicht unterstützt');
  const bg = typeof v.background === 'string' && (HEX.test(v.background) || v.background === 'transparent') ? v.background : '#0b0e1c';
  const strokes: Stroke[] = [];
  let total = 0;
  for (const s of Array.isArray(v.strokes) ? v.strokes.slice(0, MAX_STROKES) : []) {
    if (!s || typeof s !== 'object' || !BRUSH_IDS.has(s.brush) || !Array.isArray(s.points)) continue;
    const pts: number[] = [];
    for (let i = 0; i + 2 < s.points.length && total < MAX_POINTS * 3; i += 3) {
      const x = Number(s.points[i]);
      const y = Number(s.points[i + 1]);
      const p = Number(s.points[i + 2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(p)) continue;
      pts.push(x, y, Math.min(1, Math.max(0, p)));
      total += 3;
    }
    if (!pts.length) continue;
    strokes.push({
      id: typeof s.id === 'string' ? s.id.slice(0, 40) : `s${strokes.length}`,
      brush: s.brush,
      color: typeof s.color === 'string' && HEX.test(s.color) ? s.color : '#ffffff',
      size: Math.min(200, Math.max(0.5, Number(s.size) || 6)),
      points: pts,
      seed: Number.isFinite(s.seed) ? Number(s.seed) : 1,
    });
  }
  return {
    format: 'infiniti-airdraw',
    version: 1,
    width: Number(v.width) > 0 ? Math.min(8000, Number(v.width)) : DOC_W,
    height: Number(v.height) > 0 ? Math.min(8000, Number(v.height)) : DOC_H,
    background: bg,
    strokes,
  };
}

/** Serialise with rounded coordinates to keep files small. */
export function serializeDoc(doc: DrawDoc): string {
  return JSON.stringify({
    ...doc,
    strokes: doc.strokes.map((s) => ({ ...s, points: s.points.map((n, i) => (i % 3 === 2 ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10)) })),
  });
}

/** Undo/redo history over immutable stroke arrays. */
export class History<T> {
  past: T[] = [];
  future: T[] = [];
  constructor(private limit = 300) {}
  push(prev: T) {
    this.past.push(prev);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(cur: T): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(cur);
    return prev;
  }
  redo(cur: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(cur);
    return next;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
