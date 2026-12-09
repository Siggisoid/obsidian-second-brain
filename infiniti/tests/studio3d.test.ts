import { describe, expect, it } from 'vitest';
import { bbox, flipFaces, isClosedManifold, makeCube, makeGrid, makeIcosphere, makeTorus, signedVolume, vcount, type PolyMesh } from '../src/apps/studio3d/mesh';
import { extrude, insetFaces, knifeCut, mergeAtCenter, subdivideFaces } from '../src/apps/studio3d/meshEdit';
import { arrayMesh, catmullClark, mirrorMesh, solidifyMesh } from '../src/apps/studio3d/modifiers';
import { newScene, parseSceneDoc } from '../src/apps/studio3d/model';

/** Indices of vertices whose y coordinate is (almost) the given value. */
const vertsAtY = (m: PolyMesh, y: number) => Array.from({ length: vcount(m) }, (_, i) => i).filter((i) => Math.abs(m.v[i * 3 + 1] - y) < 1e-6);

describe('3D Studio primitives', () => {
  it('builds a closed cube with outward normals', () => {
    const c = makeCube(2);
    expect(vcount(c)).toBe(8);
    expect(c.f).toHaveLength(6);
    expect(isClosedManifold(c)).toBe(true);
    expect(signedVolume(c)).toBeCloseTo(8, 6);
  });
  it('builds closed icospheres and tori', () => {
    const s = makeIcosphere(1, 2);
    expect(isClosedManifold(s)).toBe(true);
    // Volume approaches 4/3 pi from below as detail grows.
    expect(signedVolume(s)).toBeGreaterThan(3.9);
    expect(signedVolume(s)).toBeLessThan((4 / 3) * Math.PI);
    expect(isClosedManifold(makeTorus())).toBe(true);
  });
  it('flipping all faces negates the volume', () => {
    expect(signedVolume(flipFaces(makeCube(2)))).toBeCloseTo(-8, 6);
  });
});

describe('3D Studio mesh editing', () => {
  it('extrudes the top face into a closed mesh with four new side faces', () => {
    const c = makeCube(2);
    const top = vertsAtY(c, 1);
    const r = extrude(c, top);
    expect(r).not.toBeNull();
    expect(r!.mesh.f).toHaveLength(10);
    expect(vcount(r!.mesh)).toBe(12);
    expect(r!.sel).toHaveLength(4);
    expect(isClosedManifold(r!.mesh)).toBe(true);
  });
  it('insets the top face and keeps the mesh closed', () => {
    const c = makeCube(2);
    const r = insetFaces(c, vertsAtY(c, 1), 0.2);
    expect(r).not.toBeNull();
    expect(r!.mesh.f).toHaveLength(10);
    expect(isClosedManifold(r!.mesh)).toBe(true);
    expect(signedVolume(r!.mesh)).toBeCloseTo(8, 6);
  });
  it('subdivides selected faces without changing the volume', () => {
    const c = makeCube(2);
    const all = Array.from({ length: 8 }, (_, i) => i);
    const r = subdivideFaces(c, all);
    expect(r).not.toBeNull();
    expect(r!.mesh.f.length).toBeGreaterThan(6);
    expect(isClosedManifold(r!.mesh)).toBe(true);
    expect(signedVolume(r!.mesh)).toBeCloseTo(8, 6);
  });
  it('merges selected vertices at their centre', () => {
    const c = makeCube(2);
    const r = mergeAtCenter(c, vertsAtY(c, 1));
    expect(r).not.toBeNull();
    expect(vcount(r!.mesh)).toBe(5);
    // The top collapses into an apex: a pyramid of base 4 and height 2.
    expect(signedVolume(r!.mesh)).toBeCloseTo(8 / 3, 6);
  });
  it('cuts a face in two with the knife', () => {
    // Grid vertices: 0 (-1,-1), 1 (-1,1), 2 (1,-1), 3 (1,1); one quad [0,1,3,2].
    const g = makeGrid(2, 1, 1);
    const r = knifeCut(g, [0, 1, 0.5], [2, 3, 0.5]);
    expect(r).not.toBeNull();
    expect(r!.mesh.f).toHaveLength(2);
    expect(vcount(r!.mesh)).toBe(6);
    expect(r!.mesh.f.every((f) => f.length === 4)).toBe(true);
    expect(knifeCut(g, [0, 1, 0.5], [1, 0, 0.5])).toBeNull();
  });
});

describe('3D Studio modifiers', () => {
  it('Catmull-Clark places the textbook points on a cube', () => {
    const s = catmullClark(makeCube(2));
    expect(s.f).toHaveLength(24);
    expect(vcount(s)).toBe(26);
    expect(isClosedManifold(s)).toBe(true);
    // Per vertex, sorted absolute coordinates: corners move to 5/9, edge
    // points to (0, 3/4, 3/4) and face points stay at the face centres.
    const kinds = new Set<string>();
    for (let i = 0; i < vcount(s); i++) kinds.add([0, 1, 2].map((k) => Math.abs(s.v[i * 3 + k]).toFixed(4)).sort().join(','));
    expect([...kinds].sort()).toEqual(['0.0000,0.0000,1.0000', '0.0000,0.7500,0.7500', '0.5556,0.5556,0.5556']);
    expect(signedVolume(s)).toBeLessThan(8);
  });
  it('mirror doubles a mesh across the axis and welds the seam', () => {
    // A grid shifted so that its left edge lies on x = 0.
    const g = makeGrid(2, 1, 1);
    for (let i = 0; i < vcount(g); i++) g.v[i * 3] += 1;
    const m = mirrorMesh(g, 0, true);
    expect(m.f).toHaveLength(2);
    expect(vcount(m)).toBe(6);
    const b = bbox(m);
    expect(b.min[0]).toBeCloseTo(-2, 6);
    expect(b.max[0]).toBeCloseTo(2, 6);
  });
  it('array repeats the mesh with an offset relative to its size', () => {
    // Relative offset 1.5 of a 2 unit cube: copies 3 units apart.
    const a = arrayMesh(makeCube(2), 3, [1.5, 0, 0]);
    expect(vcount(a)).toBe(24);
    expect(a.f).toHaveLength(18);
    expect(bbox(a).max[0]).toBeCloseTo(7, 6);
  });
  it('solidify turns a single plane into a closed slab', () => {
    const s = solidifyMesh(makeGrid(2, 1, 1), 0.1);
    expect(isClosedManifold(s)).toBe(true);
    expect(Math.abs(signedVolume(s))).toBeCloseTo(0.4, 4);
  });
});

describe('3D Studio documents', () => {
  it('round-trips a new scene through JSON', () => {
    const doc = newScene('Test');
    const back = parseSceneDoc(JSON.parse(JSON.stringify(doc)));
    expect(back.name).toBe('Test');
    expect(back.objects).toHaveLength(doc.objects.length);
    expect(back.activeCamera).toBe(doc.activeCamera);
  });
  it('rejects data that is not a scene', () => {
    expect(() => parseSceneDoc({})).toThrow();
    expect(() => parseSceneDoc(null)).toThrow();
    expect(() => parseSceneDoc({ format: 'infiniti-3d', version: 99, objects: [] })).toThrow();
  });
});
