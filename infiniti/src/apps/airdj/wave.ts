// Canvas drawing for AIR DJ: whole-track overview and the scrolling zoom
// waveform with beat grid, loop and cue markers.
import { beatLen, type Peaks } from './analysis';

export const DECK_COLOR = { A: '#22d3ee', B: '#e86bff' } as const;
export const CUE_COLORS = ['#ff5c7a', '#fbbf24', '#34d399', '#4f8cff'];

/** Size a canvas to its CSS box at device pixel ratio; returns the 2D context. */
export function fitCanvas(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; dpr: number } | null {
  const r = c.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const g = c.getContext('2d');
  return g ? { g, w, h, dpr } : null;
}

/** Static overview image of a whole track. */
export function renderOverview(peaks: Peaks, w: number, h: number, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const g = c.getContext('2d');
  if (!g) return c;
  const n = peaks.max.length;
  const mid = h / 2;
  for (let x = 0; x < w; x++) {
    const b0 = Math.floor((x / w) * n);
    const b1 = Math.max(b0 + 1, Math.floor(((x + 1) / w) * n));
    let m = 0;
    let l = 0;
    for (let b = b0; b < b1 && b < n; b++) {
      if (peaks.max[b] > m) m = peaks.max[b];
      if (peaks.low[b] > l) l = peaks.low[b];
    }
    const a = Math.min(1, m) * 0.92 * (mid - 1);
    g.fillStyle = color;
    g.globalAlpha = 0.85;
    g.fillRect(x, mid - a, 1, a * 2);
    const la = Math.min(1, l * 0.6) * 0.92 * (mid - 1);
    g.globalAlpha = 0.4;
    g.fillStyle = '#0b0e1c';
    g.fillRect(x, mid - la, 1, la * 2);
  }
  g.globalAlpha = 1;
  return c;
}

export interface ZoomView {
  peaks: Peaks;
  pos: number;
  duration: number;
  bpm: number;
  firstBeat: number;
  loop: { start: number; end: number } | null;
  cue: number;
  hotCues: (number | null)[];
  color: string;
  /** Seconds visible across the full width. */
  span: number;
}

/** Scrolling waveform centred on the playhead. */
export function drawZoom(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, v: ZoomView) {
  g.clearRect(0, 0, w, h);
  const pxPerSec = w / v.span;
  const t0 = v.pos - v.span / 2;
  const mid = h / 2;
  const xOf = (t: number) => (t - t0) * pxPerSec;
  // loop region
  if (v.loop) {
    g.fillStyle = 'rgba(52, 211, 153, 0.16)';
    const x0 = xOf(v.loop.start);
    g.fillRect(x0, 0, xOf(v.loop.end) - x0, h);
  }
  // beat grid
  if (v.bpm > 0) {
    const p = beatLen(v.bpm);
    const k0 = Math.ceil((t0 - v.firstBeat) / p);
    const k1 = Math.floor((t0 + v.span - v.firstBeat) / p);
    for (let k = k0; k <= k1; k++) {
      const t = v.firstBeat + k * p;
      if (t < 0 || t > v.duration) continue;
      const bar = ((k % 4) + 4) % 4 === 0;
      g.fillStyle = bar ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.1)';
      g.fillRect(Math.round(xOf(t)), 0, Math.max(1, dpr * (bar ? 1.5 : 1)), h);
    }
  }
  // waveform
  const n = v.peaks.max.length;
  const rate = v.peaks.rate;
  const step = Math.max(1, Math.round(dpr));
  for (let x = 0; x < w; x += step) {
    const ta = t0 + x / pxPerSec;
    const tb = t0 + (x + step) / pxPerSec;
    if (tb < 0 || ta > v.duration) continue;
    const b0 = Math.max(0, Math.floor(ta * rate));
    const b1 = Math.min(n, Math.max(b0 + 1, Math.ceil(tb * rate)));
    let m = 0;
    let l = 0;
    for (let b = b0; b < b1; b++) {
      if (v.peaks.max[b] > m) m = v.peaks.max[b];
      if (v.peaks.low[b] > l) l = v.peaks.low[b];
    }
    const a = Math.min(1, m) * 0.9 * (mid - 2);
    const past = x < w / 2;
    g.fillStyle = v.color;
    g.globalAlpha = past ? 0.4 : 0.9;
    g.fillRect(x, mid - a, step, a * 2);
    // low band (kick, bass) as a darker core, so drums stand out
    const la = Math.min(1, l * 0.6) * 0.9 * (mid - 2);
    g.fillStyle = '#0b0e1c';
    g.globalAlpha = past ? 0.25 : 0.42;
    g.fillRect(x, mid - la, step, la * 2);
  }
  g.globalAlpha = 1;
  // cue markers
  const marker = (t: number, color: string, label: string) => {
    const x = xOf(t);
    if (x < -10 || x > w + 10) return;
    g.fillStyle = color;
    g.fillRect(x - dpr * 0.5, 0, dpr * 1.5, h);
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + 7 * dpr, 0);
    g.lineTo(x, 9 * dpr);
    g.fill();
    if (label) {
      g.font = `600 ${10 * dpr}px Inter Variable, system-ui, sans-serif`;
      g.fillText(label, x + 3 * dpr, h - 4 * dpr);
    }
  };
  marker(v.cue, '#ff9f43', '');
  v.hotCues.forEach((c, i) => c !== null && marker(c, CUE_COLORS[i % CUE_COLORS.length], String(i + 1)));
  // playhead
  g.fillStyle = '#ffffff';
  g.shadowColor = v.color;
  g.shadowBlur = 8 * dpr;
  g.fillRect(Math.round(w / 2) - dpr, 0, dpr * 2, h);
  g.shadowBlur = 0;
}

/** Overview with playhead, loop and cues on top of the cached image. */
export function drawOverview(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  img: HTMLCanvasElement,
  v: { pos: number; duration: number; loop: { start: number; end: number } | null; cue: number; hotCues: (number | null)[]; color: string },
) {
  g.clearRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const xOf = (t: number) => (v.duration > 0 ? (t / v.duration) * w : 0);
  const px = xOf(v.pos);
  g.fillStyle = 'rgba(4, 6, 16, 0.45)';
  g.fillRect(0, 0, px, h);
  if (v.loop) {
    g.fillStyle = 'rgba(52, 211, 153, 0.35)';
    g.fillRect(xOf(v.loop.start), 0, Math.max(dpr, xOf(v.loop.end) - xOf(v.loop.start)), h);
  }
  g.fillStyle = '#ff9f43';
  g.fillRect(xOf(v.cue), 0, dpr, h);
  v.hotCues.forEach((c, i) => {
    if (c === null) return;
    g.fillStyle = CUE_COLORS[i % CUE_COLORS.length];
    g.fillRect(xOf(c) - dpr, 0, dpr * 2, 5 * dpr);
  });
  g.fillStyle = '#ffffff';
  g.fillRect(px - dpr, 0, dpr * 2, h);
}
