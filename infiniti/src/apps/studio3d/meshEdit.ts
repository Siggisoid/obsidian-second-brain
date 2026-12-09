// Edit-mode mesh operations on the PolyMesh. Pure functions (no three.js),
// so they can be unit tested. Selection is a set of vertex indices; a face
// counts as selected when all its corners are selected, an edge when both
// of its vertices are.
import { cleanFaces, compact, edgeKey, faceNormal, flipFaces, vertexNeighbors, type PolyMesh, type V3 } from './mesh';

export interface EditResult {
  mesh: PolyMesh;
  /** Vertex selection after the operation. */
  sel: number[];
}

const vpos = (m: PolyMesh, i: number): V3 => [m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]];

function pushV(v: number[], p: V3): number {
  v.push(p[0], p[1], p[2]);
  return v.length / 3 - 1;
}

/** Faces whose corners are all selected. */
export function selectedFaces(m: PolyMesh, sel: Set<number>): number[] {
  const out: number[] = [];
  m.f.forEach((face, fi) => {
    if (face.every((i) => sel.has(i))) out.push(fi);
  });
  return out;
}

/** Unique edges with both vertices selected. */
export function selectedEdges(m: PolyMesh, sel: Set<number>): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const face of m.f) {
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      if (!sel.has(a) || !sel.has(b)) continue;
      const key = edgeKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  }
  return out;
}

function withUv(m: PolyMesh, f: number[][], keepUvFor: (newFace: number) => number | null): (number[] | null)[] | undefined {
  if (!m.uv) return undefined;
  return f.map((_, i) => {
    const src = keepUvFor(i);
    return src === null ? null : (m.uv![src] ?? null);
  });
}

/**
 * Extrude the selected faces as one region: the faces get new vertices,
 * side quads join them to the old boundary. Without selected faces, open
 * boundary edges are extruded into new quads. Returns null when nothing
 * suitable is selected.
 */
export function extrude(m: PolyMesh, selArr: number[]): EditResult | null {
  const sel = new Set(selArr);
  const faces = selectedFaces(m, sel);
  const v = m.v.slice();
  const f = m.f.map((x) => x.slice());
  const uvSrc: (number | null)[] = m.f.map((_, i) => i);
  const map = new Map<number, number>();
  const nv = (i: number) => {
    let j = map.get(i);
    if (j === undefined) {
      j = pushV(v, vpos(m, i));
      map.set(i, j);
    }
    return j;
  };
  if (faces.length) {
    const faceSet = new Set(faces);
    // count each undirected edge among the selected faces
    const count = new Map<string, number>();
    for (const fi of faces) {
      const face = m.f[fi];
      for (let k = 0; k < face.length; k++) {
        const key = edgeKey(face[k], face[(k + 1) % face.length]);
        count.set(key, (count.get(key) ?? 0) + 1);
      }
    }
    const sides: number[][] = [];
    for (const fi of faces) {
      const face = m.f[fi];
      for (let k = 0; k < face.length; k++) {
        const a = face[k];
        const b = face[(k + 1) % face.length];
        if (count.get(edgeKey(a, b)) === 1) sides.push([a, b, nv(b), nv(a)]);
      }
    }
    for (const fi of faceSet) f[fi] = m.f[fi].map(nv);
    for (const s of sides) {
      f.push(s);
      uvSrc.push(null);
    }
    return { mesh: { v, f, uv: withUv(m, f, (i) => uvSrc[i]) }, sel: [...map.values()] };
  }
  // boundary edges: edges used by exactly one face
  const edges = selectedEdges(m, sel);
  if (!edges.length) return null;
  const use = new Map<string, { a: number; b: number; n: number }>();
  for (const face of m.f) {
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      const key = edgeKey(a, b);
      const u = use.get(key);
      if (u) u.n++;
      else use.set(key, { a, b, n: 1 });
    }
  }
  let added = 0;
  for (const [x, y] of edges) {
    const u = use.get(edgeKey(x, y));
    if (!u || u.n !== 1) continue;
    // the existing face runs a -> b, the new quad must run b -> a
    f.push([u.b, u.a, nv(u.a), nv(u.b)]);
    uvSrc.push(null);
    added++;
  }
  if (!added) return null;
  return { mesh: { v, f, uv: withUv(m, f, (i) => uvSrc[i]) }, sel: [...map.values()] };
}

/** Inset each selected face individually by `amount` (0..1 towards its centre). */
export function insetFaces(m: PolyMesh, selArr: number[], amount = 0.2): EditResult | null {
  const sel = new Set(selArr);
  const faces = selectedFaces(m, sel);
  if (!faces.length) return null;
  const t = Math.min(0.95, Math.max(0.01, amount));
  const v = m.v.slice();
  const f = m.f.map((x) => x.slice());
  const uvSrc: (number | null)[] = m.f.map((_, i) => i);
  const out: number[] = [];
  for (const fi of faces) {
    const face = m.f[fi];
    const c: V3 = [0, 0, 0];
    for (const i of face) {
      const p = vpos(m, i);
      c[0] += p[0] / face.length;
      c[1] += p[1] / face.length;
      c[2] += p[2] / face.length;
    }
    const inner = face.map((i) => {
      const p = vpos(m, i);
      return pushV(v, [p[0] + (c[0] - p[0]) * t, p[1] + (c[1] - p[1]) * t, p[2] + (c[2] - p[2]) * t]);
    });
    for (let k = 0; k < face.length; k++) {
      const k1 = (k + 1) % face.length;
      f.push([face[k], face[k1], inner[k1], inner[k]]);
      uvSrc.push(null);
    }
    f[fi] = inner;
    uvSrc[fi] = null;
    out.push(...inner);
  }
  return { mesh: { v, f, uv: withUv(m, f, (i) => uvSrc[i]) }, sel: out };
}

/** Delete selected vertices (and every face using them). */
export function deleteVerts(m: PolyMesh, selArr: number[]): EditResult | null {
  const sel = new Set(selArr);
  if (!sel.size) return null;
  const keep: number[] = [];
  m.f.forEach((face, fi) => {
    if (!face.some((i) => sel.has(i))) keep.push(fi);
  });
  return { mesh: compact({ v: m.v, f: keep.map((fi) => m.f[fi]), uv: m.uv ? keep.map((fi) => m.uv![fi] ?? null) : undefined }), sel: [] };
}

/** Delete only the selected faces; vertices still used elsewhere stay. */
export function deleteFaces(m: PolyMesh, selArr: number[]): EditResult | null {
  const faces = new Set(selectedFaces(m, new Set(selArr)));
  if (!faces.size) return null;
  const keep = m.f.map((_, fi) => fi).filter((fi) => !faces.has(fi));
  return { mesh: compact({ v: m.v, f: keep.map((fi) => m.f[fi]), uv: m.uv ? keep.map((fi) => m.uv![fi] ?? null) : undefined }), sel: [] };
}

/** Merge the selected vertices into one at their centre. */
export function mergeAtCenter(m: PolyMesh, selArr: number[]): EditResult | null {
  if (selArr.length < 2) return null;
  const c: V3 = [0, 0, 0];
  for (const i of selArr) {
    const p = vpos(m, i);
    c[0] += p[0] / selArr.length;
    c[1] += p[1] / selArr.length;
    c[2] += p[2] / selArr.length;
  }
  const target = selArr[0];
  const sel = new Set(selArr);
  const v = m.v.slice();
  v[target * 3] = c[0];
  v[target * 3 + 1] = c[1];
  v[target * 3 + 2] = c[2];
  const f = m.f.map((face) => face.map((i) => (sel.has(i) ? target : i)));
  const cleaned = cleanFaces({ v, f, uv: m.uv });
  // compact remaps indices; find where the target went
  const used = new Map<number, number>();
  for (const face of cleaned.f) for (const i of face) if (!used.has(i)) used.set(i, used.size);
  const mesh = compact(cleaned);
  const t = used.get(target);
  return { mesh, sel: t === undefined ? [] : [t] };
}

/**
 * Subdivide the selected faces once: every face becomes one quad per corner
 * around a centre vertex. Neighbouring faces get the new edge midpoints
 * inserted, so the mesh stays connected.
 */
export function subdivideFaces(m: PolyMesh, selArr: number[]): EditResult | null {
  const faces = selectedFaces(m, new Set(selArr));
  if (!faces.length) return null;
  const faceSet = new Set(faces);
  const v = m.v.slice();
  const mid = new Map<string, number>();
  const midOf = (a: number, b: number) => {
    const key = edgeKey(a, b);
    let j = mid.get(key);
    if (j === undefined) {
      const pa = vpos(m, a);
      const pb = vpos(m, b);
      j = pushV(v, [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]);
      mid.set(key, j);
    }
    return j;
  };
  const f: number[][] = [];
  const uvSrc: (number | null)[] = [];
  const out = new Set<number>();
  // first pass creates midpoints so neighbours can use them
  for (const fi of faces) {
    const face = m.f[fi];
    for (let k = 0; k < face.length; k++) midOf(face[k], face[(k + 1) % face.length]);
  }
  m.f.forEach((face, fi) => {
    if (faceSet.has(fi)) {
      const c: V3 = [0, 0, 0];
      for (const i of face) {
        const p = vpos(m, i);
        c[0] += p[0] / face.length;
        c[1] += p[1] / face.length;
        c[2] += p[2] / face.length;
      }
      const ci = pushV(v, c);
      out.add(ci);
      for (let k = 0; k < face.length; k++) {
        const prev = face[(k - 1 + face.length) % face.length];
        const cur = face[k];
        const next = face[(k + 1) % face.length];
        const q = [cur, midOf(cur, next), ci, midOf(prev, cur)];
        q.forEach((i) => out.add(i));
        f.push(q);
        uvSrc.push(null);
      }
      return;
    }
    // neighbour: insert midpoints of split edges
    const poly: number[] = [];
    let changed = false;
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      poly.push(a);
      const j = mid.get(edgeKey(a, b));
      if (j !== undefined) {
        poly.push(j);
        changed = true;
      }
    }
    f.push(poly);
    uvSrc.push(changed ? null : fi);
  });
  return { mesh: { v, f, uv: withUv(m, f, (i) => uvSrc[i]) }, sel: [...out] };
}

/** Reverse the winding of the selected faces. */
export function flipSelected(m: PolyMesh, selArr: number[]): EditResult | null {
  const faces = selectedFaces(m, new Set(selArr));
  if (!faces.length) return null;
  return { mesh: flipFaces(m, new Set(faces)), sel: selArr };
}

/**
 * Create a face from the selected vertices (3 or more), ordered around
 * their centre in the best-fit plane.
 */
export function makeFace(m: PolyMesh, selArr: number[]): EditResult | null {
  const ids = [...new Set(selArr)];
  if (ids.length < 3) return null;
  const key = [...ids].sort((a, b) => a - b).join(',');
  if (m.f.some((face) => face.length === ids.length && [...face].sort((a, b) => a - b).join(',') === key)) return null;
  const pts = ids.map((i) => vpos(m, i));
  const c: V3 = [0, 0, 0];
  for (const p of pts) {
    c[0] += p[0] / pts.length;
    c[1] += p[1] / pts.length;
    c[2] += p[2] / pts.length;
  }
  // Newell normal of the point cloud around its centre
  const n = faceNormal({ v: pts.flat(), f: [] }, pts.map((_, i) => i));
  const ax: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u: V3 = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]];
  const w: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const ang = (p: V3) => {
    const d: V3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    return Math.atan2(d[0] * w[0] + d[1] * w[1] + d[2] * w[2], d[0] * u[0] + d[1] * u[1] + d[2] * u[2]);
  };
  const order = ids.map((id, i) => ({ id, a: ang(pts[i]) })).sort((a, b) => a.a - b.a).map((x) => x.id);
  const f = [...m.f.map((x) => x.slice()), order];
  return { mesh: { v: m.v, f, uv: m.uv ? [...m.uv, null] : undefined }, sel: ids };
}

/** Grow the selection to everything connected to it. */
export function selectLinked(m: PolyMesh, selArr: number[]): number[] {
  const nb = vertexNeighbors(m);
  const seen = new Set(selArr);
  const stack = [...selArr];
  while (stack.length) {
    const i = stack.pop()!;
    for (const j of nb[i] ?? []) {
      if (!seen.has(j)) {
        seen.add(j);
        stack.push(j);
      }
    }
  }
  return [...seen];
}

/** Every vertex index that is used by at least one face. */
export function allVerts(m: PolyMesh): number[] {
  const s = new Set<number>();
  for (const face of m.f) for (const i of face) s.add(i);
  return [...s];
}

/**
 * Knife on one face: split the edges (a0,b0) at t0 and (a1,b1) at t1 and,
 * when both edges belong to the same face, cut that face in two.
 * Edge splits are inserted into every face that uses the edge.
 */
export function knifeCut(m: PolyMesh, e0: [number, number, number], e1: [number, number, number]): EditResult | null {
  const [a0, b0, t0] = e0;
  const [a1, b1, t1] = e1;
  if (edgeKey(a0, b0) === edgeKey(a1, b1)) return null;
  const v = m.v.slice();
  const lerp = (a: number, b: number, t: number): V3 => {
    const pa = vpos(m, a);
    const pb = vpos(m, b);
    return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  };
  const n0 = pushV(v, lerp(a0, b0, t0));
  const n1 = pushV(v, lerp(a1, b1, t1));
  const splits = new Map<string, { a: number; n: number }>([
    [edgeKey(a0, b0), { a: a0, n: n0 }],
    [edgeKey(a1, b1), { a: a1, n: n1 }],
  ]);
  const f: number[][] = [];
  const uvSrc: (number | null)[] = [];
  let cut = false;
  m.f.forEach((face, fi) => {
    const poly: number[] = [];
    let changed = false;
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      poly.push(a);
      const s = splits.get(edgeKey(a, b));
      if (s) {
        poly.push(s.n);
        changed = true;
      }
    }
    const i0 = poly.indexOf(n0);
    const i1 = poly.indexOf(n1);
    if (i0 >= 0 && i1 >= 0 && !cut) {
      cut = true;
      const lo = Math.min(i0, i1);
      const hi = Math.max(i0, i1);
      f.push(poly.slice(lo, hi + 1));
      f.push([...poly.slice(hi), ...poly.slice(0, lo + 1)]);
      uvSrc.push(null, null);
      return;
    }
    f.push(poly);
    uvSrc.push(changed ? null : fi);
  });
  if (!cut) return null;
  return { mesh: { v, f, uv: withUv(m, f, (i) => uvSrc[i]) }, sel: [n0, n1] };
}
