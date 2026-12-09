// Operations used by the UI panels: animated transforms, keyframes,
// armature editing and binding, modifiers and compositing stacks.
import * as THREE from 'three';
import { uid } from '../../core/util';
import { evalProp, setKey } from './animation';
import type { BoneDef, Modifier, ModifierType, PostEffect, PostEffectType, SkinDef, Vec3 } from './model';
import { newEffect } from './model';
import { worldMatrix } from './physics';
import { autoWeights, sortBones } from './rig';
import { commit, getDoc, mapObjects, objById, studio } from './store';
import type { SceneView } from './view';

/** The mounted viewport (single-instance app). */
export const viewRef: { current: SceneView | null } = { current: null };

export type TfProp = 'position' | 'rotation' | 'scale';

/** Value shown in the panel: the animated value at the current frame, else the stored one. */
export function shownTransform(id: string, prop: TfProp): Vec3 {
  const s = studio.get();
  const o = objById(id);
  const v = evalProp(s.doc, id, prop, s.frame);
  return (v as Vec3 | null) ?? o?.[prop] ?? [0, 0, 0];
}

/** Change a transform; keyed properties (or auto-key) update the key at the current frame. */
export function setTransform(id: string, prop: TfProp, value: Vec3, final: boolean) {
  const s = studio.get();
  commit(
    (d) => {
      let doc = mapObjects(d, id, (o) => ({ ...o, [prop]: value }));
      const track = doc.animation.tracks.find((t) => t.obj === id && t.prop === prop);
      if (s.autoKey || track) doc = setKey(doc, id, prop, s.frame, value, track?.keys[0]?.interp ?? 'bezier');
      return doc;
    },
    prop === 'position' ? 'Position ändern' : prop === 'rotation' ? 'Drehung ändern' : 'Skalierung ändern',
    {},
    final ? undefined : `tf:${id}:${prop}`,
  );
}

/** Insert position, rotation and scale keys for the given objects at the current frame. */
export function insertKeys(ids: string[]) {
  const s = studio.get();
  commit((d) => {
    let doc = d;
    for (const id of ids) {
      for (const prop of ['position', 'rotation', 'scale'] as const) doc = setKey(doc, id, prop, s.frame, shownTransform(id, prop));
    }
    return doc;
  }, 'Schlüsselbild einfügen');
}

// ---------------------------------------------------------------- bones

export function bonePose(armId: string, boneId: string): Vec3 {
  const s = studio.get();
  const v = evalProp(s.doc, armId, `bone:${boneId}`, s.frame);
  return (v as Vec3 | null) ?? objById(armId)?.armature?.pose[boneId] ?? [0, 0, 0];
}

export function setBonePose(armId: string, boneId: string, rot: Vec3, final: boolean) {
  const s = studio.get();
  commit(
    (d) => {
      let doc = mapObjects(d, armId, (o) => (o.armature ? { ...o, armature: { ...o.armature, pose: { ...o.armature.pose, [boneId]: rot } } } : o));
      const prop = `bone:${boneId}` as const;
      const track = doc.animation.tracks.find((t) => t.obj === armId && t.prop === prop);
      if (s.autoKey || track) doc = setKey(doc, armId, prop, s.frame, rot);
      return doc;
    },
    'Knochen drehen',
    {},
    final ? undefined : `bone:${armId}:${boneId}`,
  );
}

export function keyBone(armId: string, boneId: string) {
  const s = studio.get();
  commit((d) => setKey(d, armId, `bone:${boneId}`, s.frame, bonePose(armId, boneId)), 'Knochen-Schlüsselbild');
}

export function resetPose(armId: string) {
  commit((d) => mapObjects(d, armId, (o) => (o.armature ? { ...o, armature: { ...o.armature, pose: {} } } : o)), 'Pose zurücksetzen');
}

export function updateBone(armId: string, boneId: string, patch: Partial<BoneDef>, label: string, merge?: string) {
  commit((d) => mapObjects(d, armId, (o) => (o.armature ? { ...o, armature: { ...o.armature, bones: o.armature.bones.map((b) => (b.id === boneId ? { ...b, ...patch } : b)) } } : o)), label, {}, merge);
}

/** Add a bone continuing from the tail of `fromId` (or a new root bone). */
export function addBone(armId: string, fromId: string | null): string | null {
  const o = objById(armId);
  if (!o?.armature) return null;
  const from = fromId ? o.armature.bones.find((b) => b.id === fromId) : null;
  const dir: Vec3 = from ? [from.tail[0] - from.head[0], from.tail[1] - from.head[1], from.tail[2] - from.head[2]] : [0, 1, 0];
  const head: Vec3 = from ? [...from.tail] : [0, 0, 0];
  const bone: BoneDef = { id: uid('b'), name: `Knochen.${o.armature.bones.length + 1}`, parent: from?.id ?? null, head, tail: [head[0] + dir[0], head[1] + dir[1], head[2] + dir[2]] };
  commit((d) => mapObjects(d, armId, (x) => (x.armature ? { ...x, armature: { ...x.armature, bones: [...x.armature.bones, bone] } } : x)), 'Knochen hinzufügen', { activeBone: bone.id });
  return bone.id;
}

export function deleteBone(armId: string, boneId: string) {
  const o = objById(armId);
  if (!o?.armature || o.armature.bones.length <= 1) return;
  const gone = o.armature.bones.find((b) => b.id === boneId);
  if (!gone) return;
  commit(
    (d) =>
      mapObjects(d, armId, (x) => {
        if (!x.armature) return x;
        const bones = x.armature.bones.filter((b) => b.id !== boneId).map((b) => (b.parent === boneId ? { ...b, parent: gone.parent } : b));
        const pose = { ...x.armature.pose };
        delete pose[boneId];
        return { ...x, armature: { bones, pose } };
      }),
    'Knochen löschen',
    { activeBone: null },
  );
}

/** Bind a mesh to an armature with automatic weights. */
export function bindToArmature(meshId: string, armId: string): boolean {
  const doc = getDoc();
  const mo = objById(meshId);
  const ao = objById(armId);
  if (!mo?.mesh || !ao?.armature) return false;
  const m = worldMatrix(doc, meshId).invert().multiply(worldMatrix(doc, armId));
  const sorted = sortBones(ao.armature.bones);
  const v = new THREE.Vector3();
  const tr = (p: Vec3): Vec3 => {
    v.set(p[0], p[1], p[2]).applyMatrix4(m);
    return [v.x, v.y, v.z];
  };
  const segs = sorted.map((b) => ({ head: tr(b.head), tail: tr(b.tail) }));
  const { indices, weights } = autoWeights(mo.mesh, segs);
  const skin: SkinDef = { armature: armId, boneIds: sorted.map((b) => b.id), heads: segs.map((s) => s.head), indices, weights };
  commit((d) => mapObjects(d, meshId, (o) => ({ ...o, skin })), 'An Skelett binden');
  return true;
}

export function unbind(meshId: string) {
  commit((d) => mapObjects(d, meshId, (o) => ({ ...o, skin: undefined })), 'Bindung lösen');
}

// ---------------------------------------------------------------- modifiers

export const MODIFIER_DEFAULTS: Record<ModifierType, Partial<Modifier>> = {
  mirror: { axis: 0, merge: true },
  array: { count: 3, offset: [2.2, 0, 0] },
  solidify: { thickness: 0.1 },
  subsurf: { levels: 1 },
};

export function addModifier(id: string, type: ModifierType) {
  const mod: Modifier = { id: uid('mod'), type, enabled: true, ...MODIFIER_DEFAULTS[type] };
  commit((d) => mapObjects(d, id, (o) => ({ ...o, modifiers: [...(o.modifiers ?? []), mod] })), 'Modifikator hinzufügen');
}

export function updateModifier(id: string, modId: string, patch: Partial<Modifier>, merge?: string) {
  commit((d) => mapObjects(d, id, (o) => ({ ...o, modifiers: (o.modifiers ?? []).map((m) => (m.id === modId ? { ...m, ...patch } : m)) })), 'Modifikator ändern', {}, merge);
}

export function removeModifier(id: string, modId: string) {
  commit((d) => mapObjects(d, id, (o) => ({ ...o, modifiers: (o.modifiers ?? []).filter((m) => m.id !== modId) })), 'Modifikator entfernen');
}

export function moveModifier(id: string, modId: string, dir: -1 | 1) {
  commit(
    (d) =>
      mapObjects(d, id, (o) => {
        const list = (o.modifiers ?? []).slice();
        const i = list.findIndex((m) => m.id === modId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return o;
        [list[i], list[j]] = [list[j], list[i]];
        return { ...o, modifiers: list };
      }),
    'Modifikator verschieben',
  );
}

// ---------------------------------------------------------------- compositing

export const EFFECT_LABEL: Record<PostEffectType, string> = {
  bloom: 'Leuchten (Bloom)',
  vignette: 'Vignette',
  grade: 'Farbkorrektur',
  sharpen: 'Schärfen',
  grain: 'Filmkorn',
  chromatic: 'Chromatische Aberration',
};

export function addEffect(type: PostEffectType) {
  commit((d) => ({ ...d, compositing: [...d.compositing, newEffect(type)] }), 'Effekt hinzufügen');
}

export function updateEffect(fxId: string, patch: Partial<PostEffect>, merge?: string) {
  commit((d) => ({ ...d, compositing: d.compositing.map((e) => (e.id === fxId ? { ...e, ...patch } : e)) }), 'Effekt ändern', {}, merge);
}

export function removeEffect(fxId: string) {
  commit((d) => ({ ...d, compositing: d.compositing.filter((e) => e.id !== fxId) }), 'Effekt entfernen');
}

export function moveEffect(fxId: string, dir: -1 | 1) {
  commit((d) => {
    const list = d.compositing.slice();
    const i = list.findIndex((e) => e.id === fxId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return d;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...d, compositing: list };
  }, 'Effekt verschieben');
}
