// Non-destructive modifier stack: mirror, array, solidify and Catmull-Clark
// subdivision surface. Evaluated meshes are cached per (mesh, stack).
import { bbox, edgeKey, edgeMap, vcount, vertexNormals, weld, type PolyMesh } from './mesh';
import type { Modifier, SObject } from './model';

export function mirrorMesh(m: PolyMesh, axis: 0 | 1 | 2, merge = true): PolyMesh {
  const n = vcount(m);
  const v = m.v.slice();
  const map = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const c = m.v[i * 3 + axis];
    if (merge && Math.abs(c) < 1e-4) {
      map[i] = i;
      continue;
    }
    map[i] = v.length / 3;
    v.push(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]);
    v[v.length - 3 + axis] = -c;
  }
  const f = m.f.slice();
  const uv = m.uv ? m.uv.slice() : undefined;
  m.f.forEach((face, fi) => {
    f.push(face.map((i) => map[i]).reverse());
    if (uv) {
      const u = m.uv![fi];
      if (!u) uv.push(null);
      else {
        const out: number[] = [];
        for (let k = u.length - 2; k >= 0; k -= 2) out.push(u[k], u[k + 1]);
        uv.push(out);
      }
    }
  });
  return { v, f, uv };
}

export function arrayMesh(m: PolyMesh, count: number, offset: [number, number, number]): PolyMesh {
  const { min, max } = bbox(m);
  const step = [offset[0] * (max[0] - min[0]), offset[1] * (max[1] - min[1]), offset[2] * (max[2] - min[2])];
  const v: number[] = [];
  const f: number[][] = [];
  const uv: (number[] | null)[] | undefined = m.uv ? [] : undefined;
  const n = vcount(m);
  for (let c = 0; c < Math.max(1, Math.min(200, Math.round(count))); c++) {
    for (let i = 0; i < n; i++) v.push(m.v[i * 3] + step[0] * c, m.v[i * 3 + 1] + step[1] * c, m.v[i * 3 + 2] + step[2] * c);
    for (const face of m.f) f.push(face.map((i) => i + c * n));
    if (uv) for (const u of m.uv!) uv.push(u ? u.slice() : null);
  }
  return { v, f, uv };
}

export function solidifyMesh(m: PolyMesh, thickness: number): PolyMesh {
  const n = vcount(m);
  const vn = vertexNormals(m);
  const v = m.v.slice();
  for (let i = 0; i < n; i++) v.push(m.v[i * 3] - vn[i * 3] * thickness, m.v[i * 3 + 1] - vn[i * 3 + 1] * thickness, m.v[i * 3 + 2] - vn[i * 3 + 2] * thickness);
  const f = m.f.slice();
  const uv = m.uv ? m.uv.slice() : undefined;
  m.f.forEach((face, fi) => {
    f.push(face.map((i) => i + n).reverse());
    if (uv) {
      const u = m.uv![fi];
      if (!u) uv.push(null);
      else {
        const out: number[] = [];
        for (let k = u.length - 2; k >= 0; k -= 2) out.push(u[k], u[k + 1]);
        uv.push(out);
      }
    }
  });
  // Rim faces along boundary edges.
  const directed = new Set<string>();
  for (const face of m.f) for (let i = 0; i < face.length; i++) directed.add(`${face[i]}>${face[(i + 1) % face.length]}`);
  for (const face of m.f) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      if (directed.has(`${b}>${a}`)) continue;
      f.push([b, a, a + n, b + n]);
      uv?.push(null);
    }
  }
  return { v, f, uv };
}

/** One level of Catmull-Clark subdivision (handles boundaries and n-gons). */
export function catmullClark(m: PolyMesh): PolyMesh {
  const n = vcount(m);
  const edges = edgeMap(m);
  const v: number[] = [];
  // face points
  const facePt: number[] = [];
  const fpIndex: number[] = [];
  for (const face of m.f) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const i of face) {
      x += m.v[i * 3];
      y += m.v[i * 3 + 1];
      z += m.v[i * 3 + 2];
    }
    facePt.push(x / face.length, y / face.length, z / face.length);
  }
  // vertex adjacency
  const vFaces: number[][] = Array.from({ length: n }, () => []);
  m.f.forEach((face, fi) => face.forEach((i) => vFaces[i].push(fi)));
  const vEdges: string[][] = Array.from({ length: n }, () => []);
  for (const [k, e] of edges) {
    vEdges[e.a].push(k);
    vEdges[e.b].push(k);
  }
  // new original vertex positions
  for (let i = 0; i < n; i++) {
    const P = [m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]];
    const ek = vEdges[i];
    const boundary = ek.filter((k) => edges.get(k)!.faces.length === 1);
    let out = P;
    if (boundary.length === 2) {
      const nb = boundary.map((k) => {
        const e = edges.get(k)!;
        return e.a === i ? e.b : e.a;
      });
      out = [0, 1, 2].map((c) => 0.75 * P[c] + 0.125 * (m.v[nb[0] * 3 + c] + m.v[nb[1] * 3 + c]));
    } else if (boundary.length === 0 && vFaces[i].length >= 3) {
      const k = vFaces[i].length;
      const F = [0, 0, 0];
      for (const fi of vFaces[i]) for (let c = 0; c < 3; c++) F[c] += facePt[fi * 3 + c] / k;
      const R = [0, 0, 0];
      for (const key of ek) {
        const e = edges.get(key)!;
        for (let c = 0; c < 3; c++) R[c] += (m.v[e.a * 3 + c] + m.v[e.b * 3 + c]) / 2 / ek.length;
      }
      out = [0, 1, 2].map((c) => (F[c] + 2 * R[c] + (k - 3) * P[c]) / k);
    }
    v.push(out[0], out[1], out[2]);
  }
  // edge points
  const epIndex = new Map<string, number>();
  for (const [k, e] of edges) {
    const idx = v.length / 3;
    epIndex.set(k, idx);
    if (e.faces.length === 2) {
      for (let c = 0; c < 3; c++) v.push((m.v[e.a * 3 + c] + m.v[e.b * 3 + c] + facePt[e.faces[0] * 3 + c] + facePt[e.faces[1] * 3 + c]) / 4);
    } else {
      for (let c = 0; c < 3; c++) v.push((m.v[e.a * 3 + c] + m.v[e.b * 3 + c]) / 2);
    }
  }
  for (let fi = 0; fi < m.f.length; fi++) {
    fpIndex.push(v.length / 3);
    v.push(facePt[fi * 3], facePt[fi * 3 + 1], facePt[fi * 3 + 2]);
  }
  const f: number[][] = [];
  const uv: (number[] | null)[] | undefined = m.uv ? [] : undefined;
  m.f.forEach((face, fi) => {
    const L = face.length;
    const fu = m.uv?.[fi];
    let cu = 0;
    let cv = 0;
    if (fu) {
      for (let c = 0; c < L; c++) {
        cu += fu[c * 2] / L;
        cv += fu[c * 2 + 1] / L;
      }
    }
    for (let c = 0; c < L; c++) {
      const prev = face[(c + L - 1) % L];
      const cur = face[c];
      const next = face[(c + 1) % L];
      f.push([cur, epIndex.get(edgeKey(cur, next))!, fpIndex[fi], epIndex.get(edgeKey(prev, cur))!]);
      if (uv) {
        if (!fu) uv.push(null);
        else {
          const pc = (c + L - 1) % L;
          const nc = (c + 1) % L;
          uv.push([
            fu[c * 2],
            fu[c * 2 + 1],
            (fu[c * 2] + fu[nc * 2]) / 2,
            (fu[c * 2 + 1] + fu[nc * 2 + 1]) / 2,
            cu,
            cv,
            (fu[pc * 2] + fu[c * 2]) / 2,
            (fu[pc * 2 + 1] + fu[c * 2 + 1]) / 2,
          ]);
        }
      }
    }
  });
  return { v, f, uv };
}

export function subdivideSurface(m: PolyMesh, levels: number): PolyMesh {
  let out = m;
  for (let i = 0; i < Math.max(0, Math.min(4, levels)); i++) {
    if (out.f.length > 400_000) break;
    out = catmullClark(out);
  }
  return out;
}

export function applyModifier(m: PolyMesh, mod: Modifier): PolyMesh {
  switch (mod.type) {
    case 'mirror':
      return mod.merge === false ? mirrorMesh(m, mod.axis ?? 0, false) : weldSeam(mirrorMesh(m, mod.axis ?? 0, true));
    case 'array':
      return arrayMesh(m, mod.count ?? 3, mod.offset ?? [1.1, 0, 0]);
    case 'solidify':
      return solidifyMesh(m, mod.thickness ?? 0.1);
    case 'subsurf':
      return subdivideSurface(m, mod.levels ?? 1);
  }
}

function weldSeam(m: PolyMesh): PolyMesh {
  return m.f.length < 200_000 ? weld(m, 1e-5) : m;
}

const cache = new WeakMap<PolyMesh, { mods: Modifier[] | undefined; out: PolyMesh }>();

/** The mesh after the enabled modifiers (cached by reference). */
export function evaluateMesh(o: SObject, base: PolyMesh | undefined = o.mesh): PolyMesh | null {
  if (!base) return null;
  const mods = o.modifiers?.filter((x) => x.enabled);
  if (!mods?.length) return base;
  const hit = cache.get(base);
  if (hit && hit.mods === o.modifiers) return hit.out;
  let out = base;
  for (const mod of mods) out = applyModifier(out, mod);
  cache.set(base, { mods: o.modifiers, out });
  return out;
}
