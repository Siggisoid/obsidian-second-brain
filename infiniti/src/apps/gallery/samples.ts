// Procedurally generated sample content for the gallery's first start:
// three images in the INFINITI style and one 3D model (an infinity tube).

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 1600;
const H = 1000;

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return [c, c.getContext('2d')!];
}

function stars(ctx: CanvasRenderingContext2D, r: () => number, n: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * W;
    const y = r() * H;
    const s = r() ** 3 * 2.2 + 0.3;
    ctx.globalAlpha = 0.35 + r() * 0.65;
    ctx.fillStyle = r() > 0.85 ? '#c7b8ff' : '#e8eeff';
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Point on a lemniscate of Bernoulli (the infinity sign), t in 0..2pi. */
export function lemniscate(t: number, a = 1): [number, number] {
  const s = Math.sin(t);
  const c = Math.cos(t);
  const d = 1 + s * s;
  return [(a * c) / d, (a * s * c) / d];
}

function infinity(ctx: CanvasRenderingContext2D, cx: number, cy: number, a: number, width: number) {
  const path = new Path2D();
  for (let i = 0; i <= 400; i++) {
    const [x, y] = lemniscate((i / 400) * Math.PI * 2, a);
    if (i === 0) path.moveTo(cx + x, cy + y);
    else path.lineTo(cx + x, cy + y);
  }
  const g = ctx.createLinearGradient(cx - a, cy - a / 2, cx + a, cy + a / 2);
  g.addColorStop(0, '#6fa6ff');
  g.addColorStop(1, '#b38bff');
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [blur, alpha, w] of [
    [60, 0.35, width * 3],
    [24, 0.6, width * 1.6],
    [0, 1, width],
  ] as const) {
    ctx.shadowColor = '#7f8cff';
    ctx.shadowBlur = blur;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.stroke(path);
  }
  ctx.globalAlpha = 0.9;
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = width * 0.18;
  ctx.stroke(path);
  ctx.restore();
}

function nebula(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  const r = rng(7);
  ctx.fillStyle = '#04050d';
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  const colors = ['#2b4cff', '#7a3cff', '#c13cff', '#1fb6ff', '#3d2bff'];
  for (let i = 0; i < 46; i++) {
    const x = W * (0.15 + r() * 0.7);
    const y = H * (0.2 + r() * 0.6);
    const rad = 120 + r() * 380;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const col = colors[Math.floor(r() * colors.length)];
    g.addColorStop(0, col + '55');
    g.addColorStop(0.5, col + '18');
    g.addColorStop(1, col + '00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.globalCompositeOperation = 'source-over';
  stars(ctx, r, 900);
  infinity(ctx, W / 2, H / 2, 360, 16);
  return c;
}

function horizon(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  const r = rng(21);
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  sky.addColorStop(0, '#050719');
  sky.addColorStop(0.6, '#1b1450');
  sky.addColorStop(1, '#4a2a8f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  stars(ctx, r, 420);
  // Sun with horizontal cuts.
  const sx = W / 2;
  const sy = H * 0.52;
  const sr = 230;
  const sun = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
  sun.addColorStop(0, '#9fc2ff');
  sun.addColorStop(0.55, '#8b6bff');
  sun.addColorStop(1, '#e86bff');
  ctx.save();
  ctx.shadowColor = '#8b6bff';
  ctx.shadowBlur = 80;
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(sx, sy, sr, Math.PI, 0);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#1b1450';
  for (let i = 0; i < 7; i++) {
    const y = sy - 120 + i * 20 + i * i * 1.6;
    ctx.fillRect(sx - sr, y, sr * 2, 3 + i * 1.3);
  }
  // Ground with perspective grid.
  const gy = H * 0.62;
  const ground = ctx.createLinearGradient(0, gy, 0, H);
  ground.addColorStop(0, '#120a35');
  ground.addColorStop(1, '#03040c');
  ctx.fillStyle = ground;
  ctx.fillRect(0, gy, W, H - gy);
  ctx.strokeStyle = 'rgba(122, 140, 255, 0.55)';
  ctx.lineWidth = 2;
  ctx.shadowColor = '#5b7bff';
  ctx.shadowBlur = 12;
  for (let i = -24; i <= 24; i++) {
    ctx.beginPath();
    ctx.moveTo(W / 2 + i * 8, gy);
    ctx.lineTo(W / 2 + i * 150, H);
    ctx.stroke();
  }
  for (let k = 1; k < 16; k++) {
    const y = gy + (H - gy) * ((k / 16) ** 2.2);
    ctx.globalAlpha = 0.25 + (k / 16) * 0.75;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  // Mountains silhouette.
  ctx.fillStyle = '#0a0824';
  ctx.beginPath();
  ctx.moveTo(0, gy);
  let x = 0;
  while (x < W) {
    x += 40 + r() * 90;
    const far = Math.abs(x - W / 2) / (W / 2);
    ctx.lineTo(x, gy - (20 + r() * 120) * far);
  }
  ctx.lineTo(W, gy);
  ctx.closePath();
  ctx.fill();
  return c;
}

function crystal(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  const r = rng(99);
  const cols = 22;
  const rows = 14;
  const pts: [number, number][][] = [];
  for (let j = 0; j <= rows; j++) {
    const row: [number, number][] = [];
    for (let i = 0; i <= cols; i++) {
      const jitter = i > 0 && i < cols && j > 0 && j < rows ? 0.42 : 0;
      row.push([((i + (r() - 0.5) * jitter) / cols) * W, ((j + (r() - 0.5) * jitter) / rows) * H]);
    }
    pts.push(row);
  }
  const color = (x: number, y: number) => {
    const dx = x / W - 0.5;
    const dy = y / H - 0.5;
    const d = Math.sqrt(dx * dx + dy * dy);
    const t = Math.min(1, d * 1.7);
    const a = [111, 166, 255];
    const b = [179, 139, 255];
    const k = (x / W) * 0.8 + r() * 0.2;
    const mix = a.map((v, i) => v + (b[i] - v) * k);
    const light = (1 - t) * 0.95 + 0.08 + r() * 0.12;
    return `rgb(${mix.map((v) => Math.round(Math.min(255, v * light * 0.9 + 6))).join(',')})`;
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p00 = pts[j][i];
      const p10 = pts[j][i + 1];
      const p01 = pts[j + 1][i];
      const p11 = pts[j + 1][i + 1];
      const tris = r() > 0.5 ? [[p00, p10, p11], [p00, p11, p01]] : [[p00, p10, p01], [p10, p11, p01]];
      for (const t of tris) {
        const cx = (t[0][0] + t[1][0] + t[2][0]) / 3;
        const cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
        ctx.fillStyle = color(cx, cy);
        ctx.strokeStyle = 'rgba(5, 8, 25, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(t[0][0], t[0][1]);
        ctx.lineTo(t[1][0], t[1][1]);
        ctx.lineTo(t[2][0], t[2][1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }
  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.75);
  vignette.addColorStop(0, 'rgba(3,4,12,0)');
  vignette.addColorStop(1, 'rgba(3,4,12,0.78)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  infinity(ctx, W / 2, H / 2, 250, 10);
  return c;
}

export function sampleImages(): { name: string; canvas: () => HTMLCanvasElement }[] {
  return [
    { name: 'Beispiel Nebel.png', canvas: nebula },
    { name: 'Beispiel Horizont.png', canvas: horizon },
    { name: 'Beispiel Kristall.png', canvas: crystal },
  ];
}

/**
 * Wavefront OBJ of a smooth tube along the infinity curve (with normals).
 * Pure function, also used by tests.
 */
export function infinityTubeObj(segments = 220, radial = 20, a = 1.6, radius = 0.17): string {
  const centers: [number, number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const [x, y] = lemniscate(t, a);
    centers.push([x, y, Math.sin(t) * 0.26]);
  }
  const sub = (p: number[], q: number[]) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const norm = (p: number[]) => {
    const l = Math.hypot(p[0], p[1], p[2]) || 1;
    return [p[0] / l, p[1] / l, p[2] / l];
  };
  const lines: string[] = ['# INFINITI Beispielmodell: Unendlich-Röhre', 'o Unendlich'];
  const normals: number[][] = [];
  for (let i = 0; i < segments; i++) {
    const prev = centers[(i - 1 + segments) % segments];
    const next = centers[(i + 1) % segments];
    const tan = norm(sub(next, prev));
    const up = Math.abs(tan[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
    const n1 = norm(cross(tan, up));
    const n2 = norm(cross(tan, n1));
    for (let j = 0; j < radial; j++) {
      const ang = (j / radial) * Math.PI * 2;
      const nx = n1[0] * Math.cos(ang) + n2[0] * Math.sin(ang);
      const ny = n1[1] * Math.cos(ang) + n2[1] * Math.sin(ang);
      const nz = n1[2] * Math.cos(ang) + n2[2] * Math.sin(ang);
      const c = centers[i];
      lines.push(`v ${(c[0] + nx * radius).toFixed(5)} ${(c[1] + ny * radius).toFixed(5)} ${(c[2] + nz * radius).toFixed(5)}`);
      normals.push([nx, ny, nz]);
    }
  }
  for (const n of normals) lines.push(`vn ${n[0].toFixed(4)} ${n[1].toFixed(4)} ${n[2].toFixed(4)}`);
  for (let i = 0; i < segments; i++) {
    const i2 = (i + 1) % segments;
    for (let j = 0; j < radial; j++) {
      const j2 = (j + 1) % radial;
      const a1 = i * radial + j + 1;
      const b1 = i2 * radial + j + 1;
      const c1 = i2 * radial + j2 + 1;
      const d1 = i * radial + j2 + 1;
      lines.push(`f ${a1}//${a1} ${b1}//${b1} ${c1}//${c1}`, `f ${a1}//${a1} ${c1}//${c1} ${d1}//${d1}`);
    }
  }
  return lines.join('\n') + '\n';
}
