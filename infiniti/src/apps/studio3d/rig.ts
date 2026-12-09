// Armatures: bone visuals for the viewport, automatic skin weights and
// skinned meshes driven by pose rotations.
import * as THREE from 'three';
import { polyToIndexedGeometry } from './convert';
import type { PolyMesh, V3 } from './mesh';
import type { ArmatureDef, BoneDef, SkinDef, Vec3 } from './model';

export interface RigVisual {
  root: THREE.Group;
  bones: Map<string, THREE.Bone>;
  pose(p: Record<string, Vec3>): void;
  highlight(boneId: string | null): void;
}

function boneShape(): THREE.BufferGeometry {
  // Octahedral bone along +Y with length 1 (classic rigging look).
  const w = 0.1;
  const pts = [
    [0, 0, 0],
    [w, w, w],
    [-w, w, w],
    [-w, w, -w],
    [w, w, -w],
    [0, 1, 0],
  ];
  const idx = [0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5, 4, 1];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

const SHAPE = boneShape();

/** Ordered so parents come before children. */
export function sortBones(bones: BoneDef[]): BoneDef[] {
  const out: BoneDef[] = [];
  const done = new Set<string>();
  const visit = (b: BoneDef, depth: number) => {
    if (done.has(b.id) || depth > 200) return;
    if (b.parent) {
      const p = bones.find((x) => x.id === b.parent);
      if (p) visit(p, depth + 1);
    }
    done.add(b.id);
    out.push(b);
  };
  for (const b of bones) visit(b, 0);
  return out;
}

function makeBones(bones: BoneDef[], heads?: Map<string, Vec3>): { list: THREE.Bone[]; map: Map<string, THREE.Bone>; roots: THREE.Bone[] } {
  const sorted = sortBones(bones);
  const map = new Map<string, THREE.Bone>();
  const list: THREE.Bone[] = [];
  const roots: THREE.Bone[] = [];
  const headOf = (b: BoneDef) => heads?.get(b.id) ?? b.head;
  for (const b of sorted) {
    const bone = new THREE.Bone();
    bone.name = b.name;
    bone.userData.boneId = b.id;
    const h = headOf(b);
    const parent = b.parent ? map.get(b.parent) : undefined;
    if (parent) {
      const ph = headOf(bones.find((x) => x.id === b.parent)!);
      bone.position.set(h[0] - ph[0], h[1] - ph[1], h[2] - ph[2]);
      parent.add(bone);
    } else {
      bone.position.set(h[0], h[1], h[2]);
      roots.push(bone);
    }
    map.set(b.id, bone);
    list.push(bone);
  }
  return { list, map, roots };
}

export function buildArmatureVisual(arm: ArmatureDef, activeBone: string | null): RigVisual {
  const root = new THREE.Group();
  const { map, roots } = makeBones(arm.bones);
  for (const r of roots) root.add(r);
  const mats = new Map<string, THREE.MeshBasicMaterial>();
  for (const b of arm.bones) {
    const bone = map.get(b.id)!;
    const dir = new THREE.Vector3(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
    const length = Math.max(0.01, dir.length());
    const mat = new THREE.MeshBasicMaterial({ color: b.id === activeBone ? 0x7fd4ff : 0xb9c3ea, wireframe: false, transparent: true, opacity: 0.85, depthTest: false });
    mats.set(b.id, mat);
    const m = new THREE.Mesh(SHAPE, mat);
    m.userData.boneId = b.id;
    m.userData.ownMaterial = true;
    m.renderOrder = 10;
    m.scale.setScalar(length);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    bone.add(m);
  }
  return {
    root,
    bones: map,
    pose(p) {
      for (const [id, bone] of map) {
        const r = p[id] ?? [0, 0, 0];
        bone.rotation.set(r[0], r[1], r[2]);
      }
    },
    highlight(id) {
      for (const [bid, m] of mats) m.color.set(bid === id ? 0x7fd4ff : 0xb9c3ea);
    },
  };
}

function segDist(p: V3, a: V3, b: V3): number {
  const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap: V3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1e-9;
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2));
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

/**
 * Automatic weights by distance to the bone segments (inverse distance to the
 * fourth power, best four bones, normalised). `segments` are in mesh space.
 */
export function autoWeights(mesh: PolyMesh, segments: { head: V3; tail: V3 }[]): { indices: number[]; weights: number[] } {
  const n = mesh.v.length / 3;
  const indices: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < n; i++) {
    const p: V3 = [mesh.v[i * 3], mesh.v[i * 3 + 1], mesh.v[i * 3 + 2]];
    const cand = segments.map((s, bi) => ({ bi, w: 1 / (Math.pow(segDist(p, s.head, s.tail), 4) + 1e-6) }));
    cand.sort((a, b) => b.w - a.w);
    const top = cand.slice(0, 4);
    const sum = top.reduce((s, c) => s + c.w, 0) || 1;
    for (let k = 0; k < 4; k++) {
      indices.push(top[k]?.bi ?? 0);
      weights.push(top[k] ? top[k].w / sum : 0);
    }
  }
  return { indices, weights };
}

export function buildSkinnedMesh(mesh: PolyMesh, skin: SkinDef, arm: ArmatureDef): THREE.SkinnedMesh | null {
  const n = mesh.v.length / 3;
  if (skin.indices.length !== n * 4 || skin.weights.length !== n * 4) return null;
  const geo = polyToIndexedGeometry(mesh);
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin.indices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skin.weights, 4));
  const heads = new Map<string, Vec3>();
  skin.boneIds.forEach((id, i) => heads.set(id, skin.heads[i]));
  const bones = arm.bones.filter((b) => skin.boneIds.includes(b.id));
  const { map, roots } = makeBones(bones, heads);
  const ordered = skin.boneIds.map((id) => map.get(id)).filter((b): b is THREE.Bone => !!b);
  if (ordered.length !== skin.boneIds.length) return null;
  const sk = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  for (const r of roots) sk.add(r);
  sk.bind(new THREE.Skeleton(ordered));
  return sk;
}
