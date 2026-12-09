// Conversions between the studio's PolyMesh and three.js geometry, plus
// curve and text geometry builders.
import * as THREE from 'three';
import { buildBuffers, weld, type PolyMesh } from './mesh';
import type { CurveDef } from './model';

export function polyToGeometry(m: PolyMesh, smooth: boolean): { geo: THREE.BufferGeometry; triFace: Int32Array; cornerVert: Int32Array } {
  const b = buildBuffers(m, smooth);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return { geo, triFace: b.triFace, cornerVert: b.cornerVert };
}

/** Indexed geometry sharing mesh vertices (used for sculpting and skinning). */
export function polyToIndexedGeometry(m: PolyMesh): THREE.BufferGeometry {
  const idx: number[] = [];
  for (const face of m.f) {
    if (face.length === 3) idx.push(face[0], face[1], face[2]);
    else for (let k = 1; k < face.length - 1; k++) idx.push(face[0], face[k], face[k + 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.v), 3));
  // Per-vertex UVs: take the first corner that has one.
  if (m.uv) {
    const uv = new Float32Array((m.v.length / 3) * 2);
    m.f.forEach((face, fi) => {
      const u = m.uv![fi];
      if (u) face.forEach((vi, c) => ((uv[vi * 2] = u[c * 2]), (uv[vi * 2 + 1] = u[c * 2 + 1])));
    });
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Convert any three.js geometry into a welded PolyMesh (triangles). */
export function geometryToPoly(geo: THREE.BufferGeometry, matrix?: THREE.Matrix4): PolyMesh {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return { v: [], f: [] };
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const v: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (matrix) p.applyMatrix4(matrix);
    v.push(p.x, p.y, p.z);
  }
  const index = geo.getIndex();
  const f: number[][] = [];
  const uv: number[][] = [];
  const triCount = index ? index.count / 3 : pos.count / 3;
  const flip = matrix ? matrix.determinant() < 0 : false;
  for (let t = 0; t < triCount; t++) {
    let a = index ? index.getX(t * 3) : t * 3;
    let b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    if (flip) [a, b] = [b, a];
    f.push([a, b, c]);
    if (uvAttr) uv.push([uvAttr.getX(a), uvAttr.getY(a), uvAttr.getX(b), uvAttr.getY(b), uvAttr.getX(c), uvAttr.getY(c)]);
  }
  return weld({ v, f, uv: uvAttr ? uv : undefined }, 1e-6);
}

/** Merge coplanar triangle pairs back into quads where they form a convex quad. */
export function trisToQuads(m: PolyMesh): PolyMesh {
  const used = new Set<number>();
  const edgeTri = new Map<string, number>();
  m.f.forEach((face, fi) => {
    if (face.length !== 3) return;
    for (let i = 0; i < 3; i++) edgeTri.set(`${face[i]}>${face[(i + 1) % 3]}`, fi);
  });
  const normalOf = (face: number[]) => {
    const [a, b, c] = face.map((i) => new THREE.Vector3(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]));
    return new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
  };
  const f: number[][] = [];
  const uv: (number[] | null)[] = [];
  m.f.forEach((face, fi) => {
    if (used.has(fi)) return;
    if (face.length !== 3) {
      f.push(face);
      uv.push(m.uv?.[fi] ?? null);
      return;
    }
    const n0 = normalOf(face);
    let best = -1;
    let bestQuad: number[] | null = null;
    let bestUv: number[] | null = null;
    for (let i = 0; i < 3; i++) {
      const a = face[i];
      const b = face[(i + 1) % 3];
      const other = edgeTri.get(`${b}>${a}`);
      if (other === undefined || used.has(other) || other === fi) continue;
      const of = m.f[other];
      if (n0.dot(normalOf(of)) < 0.9995) continue;
      const opp = of.find((x) => x !== a && x !== b)!;
      const c = face[(i + 2) % 3];
      const quad = [c, a, opp, b];
      // convexity check
      const P = quad.map((k) => new THREE.Vector3(m.v[k * 3], m.v[k * 3 + 1], m.v[k * 3 + 2]));
      let convex = true;
      for (let k = 0; k < 4; k++) {
        const e1 = P[(k + 1) % 4].clone().sub(P[k]);
        const e2 = P[(k + 2) % 4].clone().sub(P[(k + 1) % 4]);
        if (new THREE.Vector3().crossVectors(e1, e2).dot(n0) <= 1e-9) convex = false;
      }
      if (!convex) continue;
      const score = 1;
      if (score > best) {
        best = score;
        bestQuad = quad;
        const fu = m.uv?.[fi];
        const ou = m.uv?.[other];
        if (fu && ou) {
          const uvOf = (vi: number) => {
            const k = face.indexOf(vi);
            if (k >= 0) return [fu[k * 2], fu[k * 2 + 1]];
            const j = of.indexOf(vi);
            return [ou[j * 2], ou[j * 2 + 1]];
          };
          bestUv = quad.flatMap(uvOf);
        } else bestUv = null;
        used.add(other);
        break;
      }
    }
    used.add(fi);
    if (bestQuad) {
      f.push(bestQuad);
      uv.push(bestUv);
    } else {
      f.push(face);
      uv.push(m.uv?.[fi] ?? null);
    }
  });
  return { v: m.v, f, uv: m.uv ? uv : undefined };
}

export function curveToPoly(c: CurveDef): PolyMesh {
  if (c.points.length < 2) return { v: [], f: [] };
  const curve = new THREE.CatmullRomCurve3(
    c.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    c.closed,
    'centripetal',
  );
  const tube = new THREE.TubeGeometry(curve, Math.max(8, c.tubularSegments), Math.max(0.001, c.radius), Math.max(3, c.radialSegments), c.closed);
  const poly = trisToQuads(geometryToPoly(tube));
  tube.dispose();
  if (!c.closed) {
    // cap both ends
    return capOpenEnds(poly);
  }
  return poly;
}

/** Close boundary loops with n-gons (tube ends). */
export function capOpenEnds(m: PolyMesh): PolyMesh {
  const dir = new Set<string>();
  for (const face of m.f) for (let i = 0; i < face.length; i++) dir.add(`${face[i]}>${face[(i + 1) % face.length]}`);
  const next = new Map<number, number>();
  for (const face of m.f) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      if (!dir.has(`${b}>${a}`)) next.set(b, a);
    }
  }
  const f = m.f.slice();
  const uv = m.uv ? m.uv.slice() : undefined;
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let cur: number | undefined = start;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      loop.push(cur);
      cur = next.get(cur);
    }
    if (loop.length >= 3 && cur === start) {
      f.push(loop);
      uv?.push(null);
    }
  }
  return { v: m.v, f, uv };
}
