// 3D text without bundled font files: the text is rasterised with any
// installed font, its outline is traced (pixel-edge contours, simplified)
// and extruded into a closed mesh.
import * as THREE from 'three';
import { geometryToPoly } from './convert';
import type { PolyMesh } from './mesh';
import type { TextDef } from './model';

type Pt = [number, number];

function traceContours(mask: Uint8Array, w: number, h: number): Pt[][] {
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const out = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (w + 2) + x;
  const edges: [number, number, number, number][] = [];
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const k = key(x0, y0);
    const list = out.get(k) ?? [];
    list.push(edges.length);
    out.set(k, list);
    edges.push([x0, y0, x1, y1]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!filled(x, y)) continue;
      if (!filled(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!filled(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (!filled(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (!filled(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }
  const used = new Uint8Array(edges.length);
  const loops: Pt[][] = [];
  for (let s = 0; s < edges.length; s++) {
    if (used[s]) continue;
    const loop: Pt[] = [];
    let e = s;
    let guard = 0;
    while (!used[e] && guard++ < edges.length + 4) {
      used[e] = 1;
      const [x0, y0, x1, y1] = edges[e];
      loop.push([x0, y0]);
      const cand = (out.get(key(x1, y1)) ?? []).filter((i) => !used[i]);
      if (!cand.length) break;
      e = cand[0];
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

function simplify(points: Pt[], eps: number): Pt[] {
  if (points.length < 4) return points;
  const dp = (pts: Pt[]): Pt[] => {
    if (pts.length < 3) return pts;
    const [ax, ay] = pts[0];
    const [bx, by] = pts[pts.length - 1];
    const dx = bx - ax;
    const dy = by - ay;
    const l = Math.hypot(dx, dy) || 1;
    let best = 0;
    let idx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (best <= eps) return [pts[0], pts[pts.length - 1]];
    const left = dp(pts.slice(0, idx + 1));
    return [...left.slice(0, -1), ...dp(pts.slice(idx))];
  };
  // split the closed loop at the point farthest from the first one
  let far = 0;
  let fd = 0;
  for (let i = 0; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = dp(points.slice(0, far + 1));
  const b = dp([...points.slice(far), points[0]]);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function area(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

function inside(pt: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const cache = new Map<string, PolyMesh>();

export function textToPoly(t: TextDef): PolyMesh {
  const key = `${t.text}|${t.font}|${t.bold}|${t.size}|${t.depth}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const px = 128;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !t.text.trim()) return { v: [], f: [] };
  const font = `${t.bold ? 700 : 400} ${px}px ${t.font}`;
  ctx.font = font;
  const lines = t.text.split('\n').slice(0, 8);
  const width = Math.min(4096, Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + 24);
  const lineH = Math.round(px * 1.15);
  canvas.width = width;
  canvas.height = lineH * lines.length + 24;
  ctx.font = font;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, 12, 12 + i * lineH));
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const mask = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < mask.length; i++) mask[i] = img[i * 4 + 3] > 110 ? 1 : 0;
  const loops = traceContours(mask, canvas.width, canvas.height)
    .map((l) => simplify(l, 0.75))
    .filter((l) => l.length >= 3 && Math.abs(area(l)) > 2);
  // nesting depth decides outer contours and holes
  const depth = loops.map((l, i) => loops.reduce((n, o, j) => (i !== j && Math.abs(area(o)) > Math.abs(area(l)) && inside(l[0], o) ? n + 1 : n), 0));
  const s = t.size / px;
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const toV = (p: Pt) => new THREE.Vector2((p[0] - cx) * s, -(p[1] - cy) * s);
  const shapes: THREE.Shape[] = [];
  loops.forEach((l, i) => {
    if (depth[i] % 2 !== 0) return;
    const shape = new THREE.Shape(l.map(toV));
    loops.forEach((h, j) => {
      if (depth[j] === depth[i] + 1 && inside(h[0], l)) shape.holes.push(new THREE.Path(h.map(toV)));
    });
    shapes.push(shape);
  });
  if (!shapes.length) return { v: [], f: [] };
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: Math.max(0.001, t.depth), bevelEnabled: false, curveSegments: 1 });
  geo.translate(0, 0, -t.depth / 2);
  const poly = geometryToPoly(geo);
  geo.dispose();
  if (cache.size > 40) cache.clear();
  cache.set(key, poly);
  return poly;
}
