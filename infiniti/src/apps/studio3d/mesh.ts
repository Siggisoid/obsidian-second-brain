// Polygon (n-gon) mesh: the source of truth for every editable mesh in the
// 3D Studio. Faces are lists of vertex indices, counter-clockwise when seen
// from outside. Optional per-face-corner UVs run parallel to the faces.
// Everything here is pure (no three.js) so it can be unit tested.

export interface PolyMesh {
  /** Flat xyz positions. */
  v: number[];
  /** Polygons as vertex index lists. */
  f: number[][];
  /** Per face: flat [u0, v0, u1, v1, ...] per corner, or null. */
  uv?: (number[] | null)[];
}

export type V3 = [number, number, number];

export const vget = (m: PolyMesh, i: number): V3 => [m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]];
export const vcount = (m: PolyMesh) => m.v.length / 3;

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function cloneMesh(m: PolyMesh): PolyMesh {
  return { v: m.v.slice(), f: m.f.map((f) => f.slice()), uv: m.uv ? m.uv.map((u) => (u ? u.slice() : null)) : undefined };
}

/** Newell normal (unnormalised; length is twice the polygon area). */
export function faceNormalRaw(m: PolyMesh, face: number[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < face.length; i++) {
    const a = face[i] * 3;
    const b = face[(i + 1) % face.length] * 3;
    const v = m.v;
    x += (v[a + 1] - v[b + 1]) * (v[a + 2] + v[b + 2]);
    y += (v[a + 2] - v[b + 2]) * (v[a] + v[b]);
    z += (v[a] - v[b]) * (v[a + 1] + v[b + 1]);
  }
  return [x, y, z];
}

export const faceNormal = (m: PolyMesh, face: number[]) => norm(faceNormalRaw(m, face));

export function faceCenter(m: PolyMesh, face: number[]): V3 {
  const c: V3 = [0, 0, 0];
  for (const i of face) {
    c[0] += m.v[i * 3];
    c[1] += m.v[i * 3 + 1];
    c[2] += m.v[i * 3 + 2];
  }
  return scale(c, 1 / face.length);
}

export function bbox(m: PolyMesh): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.v.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (m.v[i + k] < min[k]) min[k] = m.v[i + k];
      if (m.v[i + k] > max[k]) max[k] = m.v[i + k];
    }
  }
  if (!m.v.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

export const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

export interface EdgeInfo {
  a: number;
  b: number;
  faces: number[];
}

/** Unique edges with the faces using them. */
export function edgeMap(m: PolyMesh): Map<string, EdgeInfo> {
  const map = new Map<string, EdgeInfo>();
  m.f.forEach((face, fi) => {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      const k = edgeKey(a, b);
      let e = map.get(k);
      if (!e) {
        e = { a: Math.min(a, b), b: Math.max(a, b), faces: [] };
        map.set(k, e);
      }
      e.faces.push(fi);
    }
  });
  return map;
}

/** Vertex -> neighbouring vertices. */
export function vertexNeighbors(m: PolyMesh): number[][] {
  const n: Set<number>[] = Array.from({ length: vcount(m) }, () => new Set<number>());
  for (const face of m.f) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      n[a].add(b);
      n[b].add(a);
    }
  }
  return n.map((s) => [...s]);
}

/** Area-weighted vertex normals. */
export function vertexNormals(m: PolyMesh): Float32Array {
  const out = new Float32Array(m.v.length);
  for (const face of m.f) {
    const n = faceNormalRaw(m, face);
    for (const i of face) {
      out[i * 3] += n[0];
      out[i * 3 + 1] += n[1];
      out[i * 3 + 2] += n[2];
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= l;
    out[i + 1] /= l;
    out[i + 2] /= l;
  }
  return out;
}

// ---------------------------------------------------------------- triangulation

function pointInTri(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** Triangulate one polygon; returns corner indices (into the face) in triples. */
export function triangulateFace(m: PolyMesh, face: number[]): number[] {
  const n = face.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];
  const nr = faceNormalRaw(m, face);
  if (n === 4) {
    // Pick the diagonal whose two triangles both face the polygon normal.
    const p = face.map((i) => vget(m, i));
    const ok = (a: number, b: number, c: number) => dot(cross(sub(p[b], p[a]), sub(p[c], p[a])), nr) > 0;
    if (ok(0, 1, 2) && ok(0, 2, 3)) return [0, 1, 2, 0, 2, 3];
    return [1, 2, 3, 1, 3, 0];
  }
  // Project to the dominant plane and ear-clip.
  const ax = Math.abs(nr[0]);
  const ay = Math.abs(nr[1]);
  const az = Math.abs(nr[2]);
  const [u, w] = ax > ay && ax > az ? [1, 2] : ay > az ? [2, 0] : [0, 1];
  const sign = (ax > ay && ax > az ? nr[0] : ay > az ? nr[1] : nr[2]) >= 0 ? 1 : -1;
  const xs = face.map((i) => m.v[i * 3 + u]);
  const ys = face.map((i) => m.v[i * 3 + w] * sign);
  const idx = face.map((_, i) => i);
  const out: number[] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length];
      const b = idx[k];
      const c = idx[(k + 1) % idx.length];
      const crossz = (xs[b] - xs[a]) * (ys[c] - ys[a]) - (ys[b] - ys[a]) * (xs[c] - xs[a]);
      if (crossz <= 1e-12) continue;
      let inside = false;
      for (const o of idx) {
        if (o === a || o === b || o === c) continue;
        if (pointInTri(xs[o], ys[o], xs[a], ys[a], xs[b], ys[b], xs[c], ys[c])) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(a, b, c);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  else for (let k = 1; k < idx.length - 1; k++) out.push(idx[0], idx[k], idx[k + 1]);
  return out;
}

export interface BuiltGeometry {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Face index for every triangle. */
  triFace: Int32Array;
  /** Mesh vertex index for every rendered corner. */
  cornerVert: Int32Array;
}

/** Non-indexed triangle buffers for rendering (flat or smooth normals). */
export function buildBuffers(m: PolyMesh, smooth: boolean): BuiltGeometry {
  const tris: number[][] = m.f.map((face) => triangulateFace(m, face));
  let count = 0;
  for (const t of tris) count += t.length;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const triFace = new Int32Array(count / 3);
  const cornerVert = new Int32Array(count);
  const vn = smooth ? vertexNormals(m) : null;
  let o = 0;
  m.f.forEach((face, fi) => {
    const t = tris[fi];
    const fn = smooth ? null : faceNormal(m, face);
    const fuv = m.uv?.[fi];
    for (let k = 0; k < t.length; k++) {
      const corner = t[k];
      const vi = face[corner];
      position[o * 3] = m.v[vi * 3];
      position[o * 3 + 1] = m.v[vi * 3 + 1];
      position[o * 3 + 2] = m.v[vi * 3 + 2];
      if (vn) {
        normal[o * 3] = vn[vi * 3];
        normal[o * 3 + 1] = vn[vi * 3 + 1];
        normal[o * 3 + 2] = vn[vi * 3 + 2];
      } else if (fn) {
        normal[o * 3] = fn[0];
        normal[o * 3 + 1] = fn[1];
        normal[o * 3 + 2] = fn[2];
      }
      if (fuv && fuv.length >= face.length * 2) {
        uv[o * 2] = fuv[corner * 2];
        uv[o * 2 + 1] = fuv[corner * 2 + 1];
      }
      cornerVert[o] = vi;
      if (k % 3 === 0) triFace[o / 3] = fi;
      o++;
    }
  });
  return { position, normal, uv, triFace, cornerVert };
}

/** Signed volume (positive for closed, outward-facing meshes). */
export function signedVolume(m: PolyMesh): number {
  let vol = 0;
  for (const face of m.f) {
    const t = triangulateFace(m, face);
    for (let k = 0; k < t.length; k += 3) {
      const a = vget(m, face[t[k]]);
      const b = vget(m, face[t[k + 1]]);
      const c = vget(m, face[t[k + 2]]);
      vol += dot(a, cross(b, c)) / 6;
    }
  }
  return vol;
}

/** True if every edge is shared by exactly two faces in opposite directions. */
export function isClosedManifold(m: PolyMesh): boolean {
  const dir = new Map<string, number>();
  for (const face of m.f) {
    for (let i = 0; i < face.length; i++) {
      const k = `${face[i]}>${face[(i + 1) % face.length]}`;
      dir.set(k, (dir.get(k) ?? 0) + 1);
    }
  }
  for (const [k, c] of dir) {
    if (c !== 1) return false;
    const [a, b] = k.split('>');
    if (dir.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

/** Remove unused vertices and remap faces. */
export function compact(m: PolyMesh): PolyMesh {
  const used = new Int32Array(vcount(m)).fill(-1);
  const v: number[] = [];
  for (const face of m.f) {
    for (const i of face) {
      if (used[i] < 0) {
        used[i] = v.length / 3;
        v.push(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]);
      }
    }
  }
  return { v, f: m.f.map((face) => face.map((i) => used[i])), uv: m.uv ? m.uv.slice() : undefined };
}

/** Drop repeated consecutive indices and faces with fewer than three corners. */
export function cleanFaces(m: PolyMesh): PolyMesh {
  const f: number[][] = [];
  const uv: (number[] | null)[] = [];
  m.f.forEach((face, fi) => {
    const keep: number[] = [];
    const kuv: number[] = [];
    const fuv = m.uv?.[fi];
    face.forEach((idx, c) => {
      if (keep.length && keep[keep.length - 1] === idx) return;
      keep.push(idx);
      if (fuv) kuv.push(fuv[c * 2], fuv[c * 2 + 1]);
    });
    while (keep.length > 1 && keep[0] === keep[keep.length - 1]) {
      keep.pop();
      if (fuv) kuv.splice(-2, 2);
    }
    if (new Set(keep).size >= 3) {
      f.push(keep);
      uv.push(fuv ? kuv : null);
    }
  });
  return { v: m.v, f, uv: m.uv ? uv : undefined };
}

/** Merge vertices closer than `eps` (welding). */
export function weld(m: PolyMesh, eps = 1e-5): PolyMesh {
  const map = new Map<string, number>();
  const remap = new Int32Array(vcount(m));
  const v: number[] = [];
  const q = 1 / eps;
  for (let i = 0; i < vcount(m); i++) {
    const k = `${Math.round(m.v[i * 3] * q)},${Math.round(m.v[i * 3 + 1] * q)},${Math.round(m.v[i * 3 + 2] * q)}`;
    let j = map.get(k);
    if (j === undefined) {
      j = v.length / 3;
      map.set(k, j);
      v.push(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]);
    }
    remap[i] = j;
  }
  return cleanFaces({ v, f: m.f.map((face) => face.map((i) => remap[i])), uv: m.uv });
}

export function transformMesh(m: PolyMesh, fn: (p: V3) => V3): PolyMesh {
  const v = m.v.slice();
  for (let i = 0; i < v.length; i += 3) {
    const p = fn([v[i], v[i + 1], v[i + 2]]);
    v[i] = p[0];
    v[i + 1] = p[1];
    v[i + 2] = p[2];
  }
  return { v, f: m.f, uv: m.uv };
}

/** Concatenate meshes. */
export function joinMeshes(list: PolyMesh[]): PolyMesh {
  const v: number[] = [];
  const f: number[][] = [];
  const uv: (number[] | null)[] = [];
  let anyUv = false;
  for (const m of list) {
    const off = v.length / 3;
    for (const x of m.v) v.push(x);
    m.f.forEach((face, fi) => {
      f.push(face.map((i) => i + off));
      const u = m.uv?.[fi] ?? null;
      if (u) anyUv = true;
      uv.push(u);
    });
  }
  return { v, f, uv: anyUv ? uv : undefined };
}

/** Reverse winding of the given faces (all when omitted). */
export function flipFaces(m: PolyMesh, faces?: Set<number>): PolyMesh {
  return {
    v: m.v,
    f: m.f.map((face, fi) => (!faces || faces.has(fi) ? face.slice().reverse() : face)),
    uv: m.uv?.map((u, fi) => {
      if (!u || (faces && !faces.has(fi))) return u;
      const out: number[] = [];
      for (let k = u.length - 2; k >= 0; k -= 2) out.push(u[k], u[k + 1]);
      return out;
    }),
  };
}

// ---------------------------------------------------------------- primitives

export type PrimitiveKind = 'cube' | 'sphere' | 'icosphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'grid';

const quadUV = [0, 0, 1, 0, 1, 1, 0, 1];

export function makeCube(size = 2): PolyMesh {
  const h = size / 2;
  const v: number[] = [];
  for (let i = 0; i < 8; i++) v.push(i & 1 ? h : -h, i & 2 ? h : -h, i & 4 ? h : -h);
  const f = [
    [1, 3, 7, 5],
    [0, 4, 6, 2],
    [2, 6, 7, 3],
    [0, 1, 5, 4],
    [4, 5, 7, 6],
    [0, 2, 3, 1],
  ];
  return { v, f, uv: f.map(() => quadUV.slice()) };
}

export function makeGrid(size = 2, sx = 1, sz = 1): PolyMesh {
  const v: number[] = [];
  const f: number[][] = [];
  const uv: number[][] = [];
  const h = size / 2;
  for (let i = 0; i <= sx; i++) for (let j = 0; j <= sz; j++) v.push(-h + (size * i) / sx, 0, -h + (size * j) / sz);
  const id = (i: number, j: number) => i * (sz + 1) + j;
  for (let i = 0; i < sx; i++) {
    for (let j = 0; j < sz; j++) {
      f.push([id(i, j), id(i, j + 1), id(i + 1, j + 1), id(i + 1, j)]);
      uv.push([i / sx, 1 - j / sz, i / sx, 1 - (j + 1) / sz, (i + 1) / sx, 1 - (j + 1) / sz, (i + 1) / sx, 1 - j / sz]);
    }
  }
  return { v, f, uv };
}

export function makeUVSphere(radius = 1, segments = 32, rings = 16): PolyMesh {
  const v: number[] = [0, radius, 0];
  for (let r = 1; r < rings; r++) {
    const th = (Math.PI * r) / rings;
    for (let s = 0; s < segments; s++) {
      const ph = (2 * Math.PI * s) / segments;
      v.push(radius * Math.sin(th) * Math.cos(ph), radius * Math.cos(th), -radius * Math.sin(th) * Math.sin(ph));
    }
  }
  v.push(0, -radius, 0);
  const bottom = v.length / 3 - 1;
  const id = (r: number, s: number) => 1 + (r - 1) * segments + (s % segments);
  const f: number[][] = [];
  const uv: number[][] = [];
  for (let s = 0; s < segments; s++) {
    f.push([0, id(1, s), id(1, s + 1)]);
    uv.push([(s + 0.5) / segments, 1, s / segments, 1 - 1 / rings, (s + 1) / segments, 1 - 1 / rings]);
  }
  for (let r = 1; r < rings - 1; r++) {
    for (let s = 0; s < segments; s++) {
      f.push([id(r, s), id(r + 1, s), id(r + 1, s + 1), id(r, s + 1)]);
      const u0 = s / segments;
      const u1 = (s + 1) / segments;
      const v0 = 1 - r / rings;
      const v1 = 1 - (r + 1) / rings;
      uv.push([u0, v0, u0, v1, u1, v1, u1, v0]);
    }
  }
  for (let s = 0; s < segments; s++) {
    f.push([bottom, id(rings - 1, s + 1), id(rings - 1, s)]);
    uv.push([(s + 0.5) / segments, 0, (s + 1) / segments, 1 / rings, s / segments, 1 / rings]);
  }
  return { v, f, uv };
}

export function makeIcosphere(radius = 1, detail = 2): PolyMesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let v: number[] = [-1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0, 0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1];
  let f = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let d = 0; d < detail; d++) {
    const mid = new Map<string, number>();
    const nv = v.slice();
    const midpoint = (a: number, b: number) => {
      const k = edgeKey(a, b);
      let i = mid.get(k);
      if (i === undefined) {
        i = nv.length / 3;
        nv.push((v[a * 3] + v[b * 3]) / 2, (v[a * 3 + 1] + v[b * 3 + 1]) / 2, (v[a * 3 + 2] + v[b * 3 + 2]) / 2);
        mid.set(k, i);
      }
      return i;
    };
    const nf: number[][] = [];
    for (const [a, b, c] of f) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    v = nv;
    f = nf;
  }
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i], v[i + 1], v[i + 2]);
    v[i] = (v[i] / l) * radius;
    v[i + 1] = (v[i + 1] / l) * radius;
    v[i + 2] = (v[i + 2] / l) * radius;
  }
  const uv = f.map((face) =>
    face.flatMap((i) => {
      const x = v[i * 3] / radius;
      const y = v[i * 3 + 1] / radius;
      const z = v[i * 3 + 2] / radius;
      return [0.5 + Math.atan2(-z, x) / (2 * Math.PI), 0.5 + Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI];
    }),
  );
  return { v, f, uv };
}

export function makeCylinder(radius = 1, depth = 2, segments = 32, topRadius = radius): PolyMesh {
  const h = depth / 2;
  const v: number[] = [];
  for (let s = 0; s < segments; s++) {
    const a = (2 * Math.PI * s) / segments;
    v.push(radius * Math.cos(a), -h, -radius * Math.sin(a));
  }
  for (let s = 0; s < segments; s++) {
    const a = (2 * Math.PI * s) / segments;
    v.push(topRadius * Math.cos(a), h, -topRadius * Math.sin(a));
  }
  const f: number[][] = [];
  const uv: number[][] = [];
  for (let s = 0; s < segments; s++) {
    const n = (s + 1) % segments;
    f.push([s, n, segments + n, segments + s]);
    uv.push([s / segments, 0, (s + 1) / segments, 0, (s + 1) / segments, 0.5, s / segments, 0.5]);
  }
  const top: number[] = [];
  const bottom: number[] = [];
  const tuv: number[] = [];
  const buv: number[] = [];
  for (let s = 0; s < segments; s++) {
    const a = (2 * Math.PI * s) / segments;
    top.push(segments + s);
    tuv.push(0.25 + 0.24 * Math.cos(a), 0.75 + 0.24 * Math.sin(a));
  }
  for (let s = segments - 1; s >= 0; s--) {
    const a = (2 * Math.PI * s) / segments;
    bottom.push(s);
    buv.push(0.75 + 0.24 * Math.cos(a), 0.75 - 0.24 * Math.sin(a));
  }
  f.push(top, bottom);
  uv.push(tuv, buv);
  return { v, f, uv };
}

export function makeCone(radius = 1, depth = 2, segments = 32): PolyMesh {
  const h = depth / 2;
  const v: number[] = [];
  for (let s = 0; s < segments; s++) {
    const a = (2 * Math.PI * s) / segments;
    v.push(radius * Math.cos(a), -h, -radius * Math.sin(a));
  }
  v.push(0, h, 0);
  const apex = segments;
  const f: number[][] = [];
  const uv: number[][] = [];
  for (let s = 0; s < segments; s++) {
    f.push([s, (s + 1) % segments, apex]);
    uv.push([s / segments, 0, (s + 1) / segments, 0, (s + 0.5) / segments, 1]);
  }
  const bottom: number[] = [];
  const buv: number[] = [];
  for (let s = segments - 1; s >= 0; s--) {
    const a = (2 * Math.PI * s) / segments;
    bottom.push(s);
    buv.push(0.5 + 0.5 * Math.cos(a), 0.5 - 0.5 * Math.sin(a));
  }
  f.push(bottom);
  uv.push(buv);
  return { v, f, uv };
}

export function makeTorus(R = 1, r = 0.3, major = 48, minor = 16): PolyMesh {
  const v: number[] = [];
  for (let i = 0; i < major; i++) {
    const u = (2 * Math.PI * i) / major;
    for (let j = 0; j < minor; j++) {
      const w = (2 * Math.PI * j) / minor;
      const rr = R + r * Math.cos(w);
      v.push(rr * Math.cos(u), r * Math.sin(w), -rr * Math.sin(u));
    }
  }
  const id = (i: number, j: number) => (i % major) * minor + (j % minor);
  const f: number[][] = [];
  const uv: number[][] = [];
  for (let i = 0; i < major; i++) {
    for (let j = 0; j < minor; j++) {
      f.push([id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)]);
      const u0 = i / major;
      const u1 = (i + 1) / major;
      const v0 = j / minor;
      const v1 = (j + 1) / minor;
      uv.push([u0, v0, u1, v0, u1, v1, u0, v1]);
    }
  }
  return { v, f, uv };
}

export function makePrimitive(kind: PrimitiveKind): PolyMesh {
  switch (kind) {
    case 'cube':
      return makeCube(2);
    case 'sphere':
      return makeUVSphere(1, 32, 16);
    case 'icosphere':
      return makeIcosphere(1, 3);
    case 'cylinder':
      return makeCylinder(1, 2, 32);
    case 'cone':
      return makeCone(1, 2, 32);
    case 'torus':
      return makeTorus(1, 0.3, 48, 16);
    case 'plane':
      return makeGrid(2, 1, 1);
    case 'grid':
      return makeGrid(2, 10, 10);
  }
}
