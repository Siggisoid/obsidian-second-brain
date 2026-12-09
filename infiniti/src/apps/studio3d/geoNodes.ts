// Geometry nodes: a node graph that generates the object's mesh from
// primitives, point sets, instancing, transforms and random offsets.
import { uid } from '../../core/util';
import { joinMeshes, makeCone, makeCube, makeCylinder, makeGrid, makeIcosphere, makeTorus, makeUVSphere, transformMesh, vertexNormals, type PolyMesh, type V3 } from './mesh';
import { subdivideSurface } from './modifiers';
import { defaultParams, inputLink, type GNode, type NodeDef, type NodeGraph } from './nodes';

const num = (id: string, label: string, def: number, min: number, max: number, step = 0.01) => ({ id, label, kind: 'number' as const, def, min, max, step });

export const GEO_NODES: NodeDef[] = [
  { type: 'out_geometry', label: 'Geometrieausgabe', category: 'Ausgabe', output: true, inputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }], outputs: [], params: [] },
  { type: 'object_input', label: 'Objektgeometrie', category: 'Eingabe', inputs: [], outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }], params: [] },
  {
    type: 'primitive',
    label: 'Grundkörper',
    category: 'Geometrie',
    inputs: [],
    outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    params: [
      {
        id: 'kind',
        label: 'Form',
        kind: 'select',
        options: [
          { value: 'cube', label: 'Würfel' },
          { value: 'sphere', label: 'UV-Kugel' },
          { value: 'icosphere', label: 'Ikosphäre' },
          { value: 'cylinder', label: 'Zylinder' },
          { value: 'cone', label: 'Kegel' },
          { value: 'torus', label: 'Torus' },
          { value: 'plane', label: 'Ebene' },
        ],
        def: 'cube',
      },
      num('size', 'Größe', 1, 0.01, 20),
      num('detail', 'Auflösung', 16, 3, 64, 1),
    ],
  },
  {
    type: 'transform',
    label: 'Transformieren',
    category: 'Geometrie',
    inputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    params: [num('tx', 'Versatz X', 0, -50, 50), num('ty', 'Versatz Y', 0, -50, 50), num('tz', 'Versatz Z', 0, -50, 50), num('ry', 'Drehung Y (°)', 0, -360, 360, 1), num('s', 'Skalierung', 1, 0.01, 20)],
  },
  {
    type: 'subdivide',
    label: 'Glätten (Subdivision)',
    category: 'Geometrie',
    inputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    params: [num('levels', 'Stufen', 1, 0, 3, 1)],
  },
  {
    type: 'join',
    label: 'Zusammenführen',
    category: 'Geometrie',
    inputs: [
      { id: 'a', label: 'Geometrie A', type: 'geometry' },
      { id: 'b', label: 'Geometrie B', type: 'geometry' },
    ],
    outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    params: [],
  },
  { type: 'grid_points', label: 'Punkteraster', category: 'Punkte', inputs: [], outputs: [{ id: 'pts', label: 'Punkte', type: 'points' }], params: [num('nx', 'Anzahl X', 5, 1, 100, 1), num('nz', 'Anzahl Z', 5, 1, 100, 1), num('spacing', 'Abstand', 1.2, 0.01, 20)] },
  {
    type: 'line_points',
    label: 'Punktlinie',
    category: 'Punkte',
    inputs: [],
    outputs: [{ id: 'pts', label: 'Punkte', type: 'points' }],
    params: [num('count', 'Anzahl', 8, 1, 500, 1), num('length', 'Länge', 8, 0.01, 100), { id: 'axis', label: 'Achse', kind: 'select', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }], def: 'x' }],
  },
  { type: 'circle_points', label: 'Punktkreis', category: 'Punkte', inputs: [], outputs: [{ id: 'pts', label: 'Punkte', type: 'points' }], params: [num('count', 'Anzahl', 12, 1, 500, 1), num('radius', 'Radius', 3, 0.01, 100)] },
  {
    type: 'mesh_points',
    label: 'Punkte auf Geometrie',
    category: 'Punkte',
    inputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    outputs: [{ id: 'pts', label: 'Punkte', type: 'points' }],
    params: [{ id: 'mode', label: 'Quelle', kind: 'select', options: [{ value: 'verts', label: 'Eckpunkte' }, { value: 'faces', label: 'Flächenmitten' }], def: 'verts' }],
  },
  {
    type: 'random_offset',
    label: 'Zufälliger Versatz',
    category: 'Punkte',
    inputs: [{ id: 'pts', label: 'Punkte', type: 'points' }],
    outputs: [{ id: 'pts', label: 'Punkte', type: 'points' }],
    params: [num('amount', 'Stärke', 0.4, 0, 10), num('seed', 'Zufallswert', 1, 0, 999, 1), { id: 'flat', label: 'Nur waagerecht', kind: 'bool', def: false }],
  },
  {
    type: 'instance',
    label: 'Auf Punkten instanzieren',
    category: 'Instanzen',
    inputs: [
      { id: 'pts', label: 'Punkte', type: 'points' },
      { id: 'geo', label: 'Instanz', type: 'geometry' },
    ],
    outputs: [{ id: 'geo', label: 'Geometrie', type: 'geometry' }],
    params: [num('scale', 'Skalierung', 0.4, 0.01, 10), num('randScale', 'Zufällige Größe', 0, 0, 1), { id: 'randRot', label: 'Zufällige Drehung', kind: 'bool', def: false }, { id: 'align', label: 'An Normale ausrichten', kind: 'bool', def: false }, num('seed', 'Zufallswert', 3, 0, 999, 1)],
  },
];

export const geoNodeDef = (type: string) => GEO_NODES.find((d) => d.type === type);

interface Points {
  p: number[];
  n: number[];
}

function rnd(seed: number, i: number) {
  let h = (seed * 2654435761) ^ (i * 40503);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const EMPTY: PolyMesh = { v: [], f: [] };

function primitive(kind: string, size: number, detail: number): PolyMesh {
  const d = Math.max(3, Math.round(detail));
  const h = size / 2;
  switch (kind) {
    case 'sphere':
      return makeUVSphere(h, d * 2, d);
    case 'icosphere':
      return makeIcosphere(h, Math.min(4, Math.max(0, Math.round(d / 8))));
    case 'cylinder':
      return makeCylinder(h, size, d * 2);
    case 'cone':
      return makeCone(h, size, d * 2);
    case 'torus':
      return makeTorus(h, h * 0.3, d * 3, d);
    case 'plane':
      return makeGrid(size, 1, 1);
    default:
      return makeCube(size);
  }
}

function rotY(p: V3, a: number): V3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}

/** Rotation that maps +Y to the normal n (Rodrigues). */
function alignTo(p: V3, n: V3): V3 {
  const up: V3 = [0, 1, 0];
  const d = up[0] * n[0] + up[1] * n[1] + up[2] * n[2];
  if (d > 0.9999) return p;
  if (d < -0.9999) return [p[0], -p[1], -p[2]];
  const k: V3 = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
  const s = Math.hypot(k[0], k[1], k[2]);
  k[0] /= s;
  k[1] /= s;
  k[2] /= s;
  const ang = Math.acos(d);
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  const kd = k[0] * p[0] + k[1] * p[1] + k[2] * p[2];
  const kx: V3 = [k[1] * p[2] - k[2] * p[1], k[2] * p[0] - k[0] * p[2], k[0] * p[1] - k[1] * p[0]];
  return [p[0] * c + kx[0] * sn + k[0] * kd * (1 - c), p[1] * c + kx[1] * sn + k[1] * kd * (1 - c), p[2] * c + kx[2] * sn + k[2] * kd * (1 - c)];
}

const cache = new WeakMap<NodeGraph, { input: PolyMesh | null; out: PolyMesh }>();

/** Evaluate a geometry node graph. `input` is the object's own mesh. */
export function evalGeoNodes(g: NodeGraph, input: PolyMesh | null): PolyMesh {
  const hit = cache.get(g);
  if (hit && hit.input === input) return hit.out;
  const memo = new Map<string, PolyMesh | Points>();
  const P = (n: GNode, id: string, def: number | string | boolean) => n.params[id] ?? def;

  const geoIn = (n: GNode, socket: string, depth: number): PolyMesh => {
    const l = inputLink(g, n.id, socket);
    if (!l || depth > 64) return EMPTY;
    const r = evalNode(l.from, depth + 1);
    return 'f' in r ? r : EMPTY;
  };
  const ptsIn = (n: GNode, socket: string, depth: number): Points => {
    const l = inputLink(g, n.id, socket);
    if (!l || depth > 64) return { p: [], n: [] };
    const r = evalNode(l.from, depth + 1);
    return 'f' in r ? { p: r.v.slice(), n: Array.from(vertexNormals(r)) } : r;
  };

  const evalNode = (id: string, depth: number): PolyMesh | Points => {
    const m = memo.get(id);
    if (m) return m;
    const n = g.nodes.find((x) => x.id === id);
    let r: PolyMesh | Points = EMPTY;
    if (n) {
      switch (n.type) {
        case 'object_input':
          r = input ?? EMPTY;
          break;
        case 'primitive':
          r = primitive(String(P(n, 'kind', 'cube')), Number(P(n, 'size', 1)), Number(P(n, 'detail', 16)));
          break;
        case 'transform': {
          const src = geoIn(n, 'geo', depth);
          const t: V3 = [Number(P(n, 'tx', 0)), Number(P(n, 'ty', 0)), Number(P(n, 'tz', 0))];
          const ry = (Number(P(n, 'ry', 0)) * Math.PI) / 180;
          const s = Number(P(n, 's', 1));
          r = transformMesh(src, (p) => {
            const q = rotY([p[0] * s, p[1] * s, p[2] * s], ry);
            return [q[0] + t[0], q[1] + t[1], q[2] + t[2]];
          });
          break;
        }
        case 'subdivide':
          r = subdivideSurface(geoIn(n, 'geo', depth), Number(P(n, 'levels', 1)));
          break;
        case 'join':
          r = joinMeshes([geoIn(n, 'a', depth), geoIn(n, 'b', depth)]);
          break;
        case 'grid_points': {
          const nx = Math.max(1, Math.round(Number(P(n, 'nx', 5))));
          const nz = Math.max(1, Math.round(Number(P(n, 'nz', 5))));
          const sp = Number(P(n, 'spacing', 1.2));
          const pts: Points = { p: [], n: [] };
          for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) pts.p.push((i - (nx - 1) / 2) * sp, 0, (j - (nz - 1) / 2) * sp), pts.n.push(0, 1, 0);
          r = pts;
          break;
        }
        case 'line_points': {
          const c = Math.max(1, Math.round(Number(P(n, 'count', 8))));
          const L = Number(P(n, 'length', 8));
          const ax = String(P(n, 'axis', 'x'));
          const pts: Points = { p: [], n: [] };
          for (let i = 0; i < c; i++) {
            const t = c === 1 ? 0 : (i / (c - 1) - 0.5) * L;
            pts.p.push(ax === 'x' ? t : 0, ax === 'y' ? t : 0, ax === 'z' ? t : 0);
            pts.n.push(0, 1, 0);
          }
          r = pts;
          break;
        }
        case 'circle_points': {
          const c = Math.max(1, Math.round(Number(P(n, 'count', 12))));
          const rad = Number(P(n, 'radius', 3));
          const pts: Points = { p: [], n: [] };
          for (let i = 0; i < c; i++) {
            const a = (i / c) * Math.PI * 2;
            pts.p.push(Math.cos(a) * rad, 0, -Math.sin(a) * rad);
            pts.n.push(Math.cos(a), 0, -Math.sin(a));
          }
          r = pts;
          break;
        }
        case 'mesh_points': {
          const src = geoIn(n, 'geo', depth);
          if (String(P(n, 'mode', 'verts')) === 'faces') {
            const pts: Points = { p: [], n: [] };
            for (const face of src.f) {
              let x = 0;
              let y = 0;
              let z = 0;
              for (const i of face) {
                x += src.v[i * 3];
                y += src.v[i * 3 + 1];
                z += src.v[i * 3 + 2];
              }
              pts.p.push(x / face.length, y / face.length, z / face.length);
              // Newell normal
              let nx = 0;
              let ny = 0;
              let nz = 0;
              for (let k = 0; k < face.length; k++) {
                const a = face[k] * 3;
                const b = face[(k + 1) % face.length] * 3;
                nx += (src.v[a + 1] - src.v[b + 1]) * (src.v[a + 2] + src.v[b + 2]);
                ny += (src.v[a + 2] - src.v[b + 2]) * (src.v[a] + src.v[b]);
                nz += (src.v[a] - src.v[b]) * (src.v[a + 1] + src.v[b + 1]);
              }
              const l = Math.hypot(nx, ny, nz) || 1;
              pts.n.push(nx / l, ny / l, nz / l);
            }
            r = pts;
          } else r = { p: src.v.slice(), n: Array.from(vertexNormals(src)) };
          break;
        }
        case 'random_offset': {
          const src = ptsIn(n, 'pts', depth);
          const amt = Number(P(n, 'amount', 0.4));
          const seed = Number(P(n, 'seed', 1));
          const flat = !!P(n, 'flat', false);
          const p = src.p.slice();
          for (let i = 0; i < p.length / 3; i++) {
            p[i * 3] += (rnd(seed, i * 3) - 0.5) * 2 * amt;
            if (!flat) p[i * 3 + 1] += (rnd(seed, i * 3 + 1) - 0.5) * 2 * amt;
            p[i * 3 + 2] += (rnd(seed, i * 3 + 2) - 0.5) * 2 * amt;
          }
          r = { p, n: src.n };
          break;
        }
        case 'instance': {
          const pts = ptsIn(n, 'pts', depth);
          const inst = geoIn(n, 'geo', depth);
          const sc = Number(P(n, 'scale', 0.4));
          const rs = Number(P(n, 'randScale', 0));
          const rr = !!P(n, 'randRot', false);
          const align = !!P(n, 'align', false);
          const seed = Number(P(n, 'seed', 3));
          const parts: PolyMesh[] = [];
          const count = Math.min(pts.p.length / 3, Math.floor(400_000 / Math.max(1, inst.f.length)));
          for (let i = 0; i < count; i++) {
            const s = sc * (1 - rs * rnd(seed, i * 7));
            const ang = rr ? rnd(seed, i * 7 + 1) * Math.PI * 2 : 0;
            const nrm: V3 = [pts.n[i * 3] ?? 0, pts.n[i * 3 + 1] ?? 1, pts.n[i * 3 + 2] ?? 0];
            const o: V3 = [pts.p[i * 3], pts.p[i * 3 + 1], pts.p[i * 3 + 2]];
            parts.push(
              transformMesh(inst, (p) => {
                let q = rotY([p[0] * s, p[1] * s, p[2] * s], ang);
                if (align) q = alignTo(q, nrm);
                return [q[0] + o[0], q[1] + o[1], q[2] + o[2]];
              }),
            );
          }
          r = joinMeshes(parts);
          break;
        }
      }
    }
    memo.set(id, r);
    return r;
  };

  const out = g.nodes.find((n) => n.type === 'out_geometry');
  const res = out ? geoIn(out, 'geo', 0) : EMPTY;
  cache.set(g, { input, out: res });
  return res;
}

/** Starter graph: the object's geometry passes through unchanged. */
export function defaultGeoGraph(): NodeGraph {
  const inp: GNode = { id: uid('n'), type: 'object_input', x: 60, y: 80, params: {} };
  const out: GNode = { id: uid('n'), type: 'out_geometry', x: 520, y: 80, params: defaultParams(geoNodeDef('out_geometry')!) };
  return { kind: 'geometry', nodes: [inp, out], links: [{ id: uid('l'), from: inp.id, fromSocket: 'geo', to: out.id, toSocket: 'geo' }] };
}

/** Example graph: instanced cubes scattered on a grid. */
export function scatterExampleGraph(): NodeGraph {
  const grid: GNode = { id: uid('n'), type: 'grid_points', x: 40, y: 40, params: { ...defaultParams(geoNodeDef('grid_points')!), nx: 7, nz: 7, spacing: 1 } };
  const jit: GNode = { id: uid('n'), type: 'random_offset', x: 260, y: 40, params: { ...defaultParams(geoNodeDef('random_offset')!), amount: 0.25, flat: true } };
  const prim: GNode = { id: uid('n'), type: 'primitive', x: 260, y: 230, params: { ...defaultParams(geoNodeDef('primitive')!), kind: 'cube', size: 1 } };
  const inst: GNode = { id: uid('n'), type: 'instance', x: 500, y: 120, params: { ...defaultParams(geoNodeDef('instance')!), scale: 0.35, randScale: 0.6, randRot: true } };
  const out: GNode = { id: uid('n'), type: 'out_geometry', x: 760, y: 120, params: {} };
  const L = (from: GNode, fs: string, to: GNode, ts: string) => ({ id: uid('l'), from: from.id, fromSocket: fs, to: to.id, toSocket: ts });
  return {
    kind: 'geometry',
    nodes: [grid, jit, prim, inst, out],
    links: [L(grid, 'pts', jit, 'pts'), L(jit, 'pts', inst, 'pts'), L(prim, 'geo', inst, 'geo'), L(inst, 'geo', out, 'geo')],
  };
}
