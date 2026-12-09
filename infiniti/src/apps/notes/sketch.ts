// Sketch note format (.isketch) and its renderer. Strokes are stored as
// vectors in a fixed logical canvas, so they stay sharp at every size.

export const SKETCH_W = 1600;
export const SKETCH_H = 1000;

export type SketchTool = 'pen' | 'highlighter' | 'eraser';

export interface Stroke {
  tool: SketchTool;
  color: string;
  size: number;
  /** Flat list of x, y, pressure triples in logical coordinates. */
  pts: number[];
}

export interface SketchDoc {
  format: 'infiniti-sketch';
  version: 1;
  width: number;
  height: number;
  paper: 'dark' | 'light' | 'grid';
  strokes: Stroke[];
  /** Small PNG data URL for lists and thumbnails. */
  preview?: string;
  modified?: number;
}

export function emptySketch(paper: SketchDoc['paper'] = 'dark'): SketchDoc {
  return { format: 'infiniti-sketch', version: 1, width: SKETCH_W, height: SKETCH_H, paper, strokes: [] };
}

/** Parse and validate a sketch document; throws on foreign data. */
export function parseSketch(text: string): SketchDoc {
  if (!text.trim()) return emptySketch();
  const raw = JSON.parse(text) as Partial<SketchDoc>;
  if (raw.format !== 'infiniti-sketch') throw new Error('Keine INFINITI-Skizze');
  if (raw.version !== 1) throw new Error(`Skizzen-Version ${String(raw.version)} wird nicht unterstützt`);
  const strokes = Array.isArray(raw.strokes)
    ? raw.strokes
        .filter((s) => s && Array.isArray(s.pts) && s.pts.length >= 3)
        .map((s) => ({
          tool: (['pen', 'highlighter', 'eraser'] as const).includes(s.tool) ? s.tool : 'pen',
          color: typeof s.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(s.color) ? s.color : '#ffffff',
          size: Math.min(200, Math.max(0.5, Number(s.size) || 4)),
          pts: s.pts.map((v) => (Number.isFinite(v) ? v : 0)),
        }))
    : [];
  return {
    format: 'infiniti-sketch',
    version: 1,
    width: Number(raw.width) || SKETCH_W,
    height: Number(raw.height) || SKETCH_H,
    paper: raw.paper === 'light' || raw.paper === 'grid' ? raw.paper : 'dark',
    strokes,
    preview: typeof raw.preview === 'string' && raw.preview.startsWith('data:image/png;base64,') ? raw.preview : undefined,
    modified: Number(raw.modified) || undefined,
  };
}

export const PAPER: Record<SketchDoc['paper'], { bg: string; line?: string; ink: string }> = {
  dark: { bg: '#0d1124', ink: '#eef1ff' },
  light: { bg: '#fbfaf5', ink: '#1b1f3a' },
  grid: { bg: '#f6f8ff', line: 'rgba(80, 110, 200, 0.16)', ink: '#1b1f3a' },
};

export function drawPaper(ctx: CanvasRenderingContext2D, paper: SketchDoc['paper'], w: number, h: number, scale: number) {
  const p = PAPER[paper];
  ctx.save();
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);
  if (p.line) {
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 1;
    const step = 40 * scale;
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(w, Math.round(y) + 0.5);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw one stroke. `scale` maps logical to canvas pixels. */
export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, scale: number) {
  const n = s.pts.length / 3;
  if (n < 1) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
  if (s.tool === 'highlighter') ctx.globalAlpha = 0.35;
  ctx.strokeStyle = s.tool === 'eraser' ? '#000' : s.color;
  ctx.fillStyle = ctx.strokeStyle;
  const X = (i: number) => s.pts[i * 3] * scale;
  const Y = (i: number) => s.pts[i * 3 + 1] * scale;
  const P = (i: number) => s.pts[i * 3 + 2];
  if (n === 1) {
    ctx.beginPath();
    ctx.arc(X(0), Y(0), (s.size * scale * (s.tool === 'pen' ? 0.4 + 0.6 * P(0) : 1)) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (s.tool === 'pen') {
    // Pressure-sensitive: segment by segment with varying width.
    for (let i = 1; i < n; i++) {
      const w = s.size * scale * (0.35 + 0.65 * ((P(i - 1) + P(i)) / 2));
      ctx.lineWidth = Math.max(0.5, w);
      ctx.beginPath();
      if (i === 1) ctx.moveTo(X(0), Y(0));
      else ctx.moveTo((X(i - 2) + X(i - 1)) / 2, (Y(i - 2) + Y(i - 1)) / 2);
      ctx.quadraticCurveTo(X(i - 1), Y(i - 1), (X(i - 1) + X(i)) / 2, (Y(i - 1) + Y(i)) / 2);
      if (i === n - 1) ctx.lineTo(X(i), Y(i));
      ctx.stroke();
    }
  } else {
    ctx.lineWidth = Math.max(0.5, s.size * scale * (s.tool === 'highlighter' ? 2.4 : 1));
    if (s.tool === 'highlighter') ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2);
    ctx.lineTo(X(n - 1), Y(n - 1));
    ctx.stroke();
  }
  ctx.restore();
}

/** Render strokes on a transparent layer (eraser cuts through ink only). */
export function renderInk(ctx: CanvasRenderingContext2D, strokes: Stroke[], scale: number) {
  for (const s of strokes) drawStroke(ctx, s, scale);
}

/** Full image (paper + ink) as a canvas of the given width. */
export function renderSketch(doc: SketchDoc, width: number): HTMLCanvasElement {
  const scale = width / doc.width;
  const w = Math.round(doc.width * scale);
  const h = Math.round(doc.height * scale);
  const ink = document.createElement('canvas');
  ink.width = w;
  ink.height = h;
  renderInk(ink.getContext('2d')!, doc.strokes, scale);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  drawPaper(ctx, doc.paper, w, h, scale);
  ctx.drawImage(ink, 0, 0);
  return out;
}

export function sketchPreview(doc: SketchDoc): string {
  return renderSketch(doc, 320).toDataURL('image/png');
}

/** Drop near-duplicate points (keeps files small). */
export function simplifyPoints(pts: number[], minDist = 0.8): number[] {
  if (pts.length <= 6) return pts;
  const out = [pts[0], pts[1], pts[2]];
  for (let i = 3; i < pts.length - 3; i += 3) {
    const dx = pts[i] - out[out.length - 3];
    const dy = pts[i + 1] - out[out.length - 2];
    if (dx * dx + dy * dy >= minDist * minDist) out.push(pts[i], pts[i + 1], pts[i + 2]);
  }
  out.push(pts[pts.length - 3], pts[pts.length - 2], pts[pts.length - 1]);
  return out.map((v) => Math.round(v * 100) / 100);
}
