// Procedural texture functions (pure, sampled per pixel). Used by simple
// material textures, the shader node graph and the UV checker.

export type RGB = [number, number, number];

export function hexToRgb01(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(c: RGB): string {
  const t = (x: number) =>
    Math.round(Math.max(0, Math.min(1, x)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${t(c[0])}${t(c[1])}${t(c[2])}`;
}

function hash2(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

/** Tileable value noise in [0, 1] with `period` cells. */
export function valueNoise(u: number, v: number, period: number, seed = 0): number {
  const x = u * period;
  const y = v * period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smooth(x - xi);
  const fy = smooth(y - yi);
  const p = Math.max(1, Math.round(period));
  const w = (a: number) => ((a % p) + p) % p;
  const a = hash2(w(xi), w(yi), seed);
  const b = hash2(w(xi + 1), w(yi), seed);
  const c = hash2(w(xi), w(yi + 1), seed);
  const d = hash2(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Fractal noise (4 octaves), tileable. */
export function fbm(u: number, v: number, scale: number, seed = 0, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = Math.max(1, Math.round(scale));
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(u, v, freq, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function checker(u: number, v: number, scale: number): number {
  const s = Math.max(1, Math.round(scale));
  return (Math.floor(u * s) + Math.floor(v * s)) % 2 === 0 ? 1 : 0;
}

/** Returns 1 on bricks, 0 on mortar. */
export function bricks(u: number, v: number, scale: number, mortar = 0.06): number {
  const rows = Math.max(1, Math.round(scale));
  const cols = Math.max(1, Math.round(scale / 2));
  const y = v * rows;
  const row = Math.floor(y);
  const x = u * cols + (row % 2 ? 0.5 : 0);
  const fx = x - Math.floor(x);
  const fy = y - row;
  const mx = mortar * 0.5 * (rows / cols);
  return fx < mx || fx > 1 - mx || fy < mortar || fy > 1 - mortar ? 0 : 1;
}

export function gradient(u: number, v: number, kind: 'linear' | 'radial' = 'linear'): number {
  if (kind === 'radial') return Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.5) * 2);
  return u;
}

/** Fill RGBA pixels by sampling fn(u, v) -> RGB. */
export function fillPixels(size: number, fn: (u: number, v: number) => RGB): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = fn((x + 0.5) / size, 1 - (y + 0.5) / size);
      const o = (y * size + x) * 4;
      data[o] = c[0] * 255;
      data[o + 1] = c[1] * 255;
      data[o + 2] = c[2] * 255;
      data[o + 3] = 255;
    }
  }
  return data;
}

export function pixelsToCanvas(size: number, data: Uint8ClampedArray): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return c;
}

export function procTexturePixels(kind: 'checker' | 'noise' | 'gradient' | 'bricks', scale: number, c1: string, c2: string, size = 256): Uint8ClampedArray {
  const a = hexToRgb01(c1);
  const b = hexToRgb01(c2);
  const mix = (t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return fillPixels(size, (u, v) => {
    switch (kind) {
      case 'checker':
        return mix(checker(u, v, scale));
      case 'noise':
        return mix(fbm(u, v, scale));
      case 'gradient':
        return mix(gradient(u, v));
      case 'bricks':
        return mix(1 - bricks(u, v, scale));
    }
  });
}
