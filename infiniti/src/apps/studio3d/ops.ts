// Object-level operations (adding, grouping, parenting, applying
// transforms, converting, joining) shared by menus, shortcuts and actions.
import * as THREE from 'three';
import { notify } from '../../core/notifications';
import { uid } from '../../core/util';
import { bbox, joinMeshes, transformMesh, type PolyMesh, type PrimitiveKind } from './mesh';
import {
  defaultMaterial,
  newArmature,
  newCamera,
  newCurve,
  newEmpty,
  newLight,
  newMeshObject,
  newParticles,
  newText,
  type LightKind,
  type SceneDoc,
  type SObject,
  type Vec3,
} from './model';
import { worldMatrix } from './physics';
import { activeId, addObjects, commit, getDoc, mapObjects, objById, studio } from './store';
import { finalMesh } from './view';

export const PRIMITIVES: PrimitiveKind[] = ['cube', 'sphere', 'icosphere', 'cylinder', 'cone', 'torus', 'plane', 'grid'];

/** Euler (XYZ) that points -Z from `pos` towards `target` (cameras, lights). */
export function aimRotation(pos: Vec3, target: Vec3 = [0, 0, 0]): Vec3 {
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...pos), new THREE.Vector3(...target), new THREE.Vector3(0, 1, 0));
  const e = new THREE.Euler().setFromRotationMatrix(m, 'XYZ');
  return [e.x, e.y, e.z];
}

function firstMaterial(): string | null {
  const d = getDoc();
  return d.materials[0]?.id ?? null;
}

export function addPrimitive(kind: PrimitiveKind, at: Vec3 = [0, 0, 0]): string {
  const o = newMeshObject(kind, firstMaterial());
  o.position = [at[0], at[1] + (kind === 'plane' || kind === 'grid' ? 0 : 1), at[2]];
  addObjects([o], `${o.name} hinzufügen`);
  return o.id;
}

export function addLight(kind: LightKind): string {
  const o = newLight(kind);
  if (kind === 'directional' || kind === 'spot' || kind === 'area') o.rotation = aimRotation(o.position);
  addObjects([o], `${o.name} hinzufügen`);
  return o.id;
}

export function addCamera(): string {
  const o = newCamera();
  o.rotation = aimRotation(o.position, [0, 0.8, 0]);
  const doc = getDoc();
  addObjects([o], 'Kamera hinzufügen');
  if (!doc.activeCamera) commit((d) => ({ ...d, activeCamera: o.id }), 'Aktive Kamera');
  return o.id;
}

export function addText(text = 'INFINITI'): string {
  const o = newText(text, firstMaterial());
  o.position = [0, 0.6, 0];
  addObjects([o], 'Text hinzufügen');
  return o.id;
}

export function addCurve(): string {
  const o = newCurve();
  o.material = firstMaterial();
  o.position = [0, 1, 0];
  addObjects([o], 'Kurve hinzufügen');
  return o.id;
}

export function addEmpty(): string {
  const o = newEmpty();
  addObjects([o], 'Leeres Objekt hinzufügen');
  return o.id;
}

export function addArmature(): string {
  const o = newArmature();
  addObjects([o], 'Skelett hinzufügen');
  return o.id;
}

export function addParticles(): string {
  const o = newParticles();
  addObjects([o], 'Partikelsystem hinzufügen');
  return o.id;
}

/** Add by a loose kind name (used by actions and the assistant). */
export function addByKind(kind: string): string | null {
  const k = kind.toLowerCase();
  if ((PRIMITIVES as string[]).includes(k)) return addPrimitive(k as PrimitiveKind);
  if (k === 'text') return addText();
  if (k === 'curve') return addCurve();
  if (k === 'light') return addLight('point');
  if (k === 'camera') return addCamera();
  if (k === 'empty') return addEmpty();
  return null;
}

export function setActiveCamera(id: string) {
  commit((d) => ({ ...d, activeCamera: id }), 'Aktive Kamera setzen');
}

export function toggleVisibility(ids: string[], visible?: boolean) {
  const set = new Set(ids);
  commit((d) => mapObjects(d, set, (o) => ({ ...o, visible: visible ?? !o.visible })), visible === false ? 'Ausblenden' : 'Sichtbarkeit');
}

export function unhideAll() {
  commit((d) => ({ ...d, objects: d.objects.map((o) => (o.visible ? o : { ...o, visible: true })) }), 'Alles einblenden');
}

function isAncestor(doc: SceneDoc, maybeAncestor: string, id: string): boolean {
  let o = doc.objects.find((x) => x.id === id);
  let guard = 0;
  while (o?.parent && guard++ < 200) {
    if (o.parent === maybeAncestor) return true;
    const pid: string = o.parent;
    o = doc.objects.find((x) => x.id === pid);
  }
  return false;
}

function decompose(m: THREE.Matrix4): { p: Vec3; r: Vec3; s: Vec3 } {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return { p: [p.x, p.y, p.z], r: [e.x, e.y, e.z], s: [s.x, s.y, s.z] };
}

/** Parent objects to `parentId`, keeping their world transforms. */
export function parentTo(ids: string[], parentId: string | null): boolean {
  const doc = getDoc();
  const valid = ids.filter((id) => id !== parentId && !(parentId && isAncestor(doc, id, parentId)));
  if (!valid.length) return false;
  const pInv = parentId ? worldMatrix(doc, parentId).invert() : new THREE.Matrix4();
  const updates = new Map<string, { p: Vec3; r: Vec3; s: Vec3 }>();
  for (const id of valid) updates.set(id, decompose(pInv.clone().multiply(worldMatrix(doc, id))));
  commit(
    (d) =>
      mapObjects(d, new Set(valid), (o) => {
        const u = updates.get(o.id)!;
        return { ...o, parent: parentId, position: u.p, rotation: u.r, scale: u.s };
      }),
    parentId ? 'Elternobjekt setzen' : 'Elternobjekt entfernen',
  );
  return true;
}

export function groupSelected(): string | null {
  const s = studio.get();
  if (!s.selected.length) return null;
  const doc = s.doc;
  const ids = s.selected.filter((id) => !s.selected.some((p) => p !== id && isAncestor(doc, p, id)));
  const center = new THREE.Vector3();
  for (const id of ids) center.add(new THREE.Vector3().setFromMatrixPosition(worldMatrix(doc, id)));
  center.multiplyScalar(1 / ids.length);
  const group = newEmpty();
  group.name = 'Gruppe';
  group.position = [center.x, center.y, center.z];
  const inv = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
  const updates = new Map<string, { p: Vec3; r: Vec3; s: Vec3 }>();
  for (const id of ids) updates.set(id, decompose(inv.clone().multiply(worldMatrix(doc, id))));
  commit(
    (d) => ({
      ...d,
      objects: [
        ...d.objects.map((o) => {
          const u = updates.get(o.id);
          return u ? { ...o, parent: group.id, position: u.p, rotation: u.r, scale: u.s } : o;
        }),
        group,
      ],
    }),
    'Gruppieren',
    { selected: [group.id] },
  );
  return group.id;
}

export function ungroup(id: string) {
  const doc = getDoc();
  const o = doc.objects.find((x) => x.id === id);
  if (!o) return;
  const kids = doc.objects.filter((x) => x.parent === id).map((x) => x.id);
  if (!kids.length) return;
  parentTo(kids, o.parent);
  if (o.type === 'empty') {
    commit((d) => ({ ...d, objects: d.objects.filter((x) => x.id !== id) }), 'Gruppe auflösen', { selected: kids });
  }
}

/** Bake rotation and scale into the mesh (position stays as origin). */
export function applyTransform(id: string, what: { rotation: boolean; scale: boolean }) {
  const o = objById(id);
  if (!o?.mesh) return;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation[0], o.rotation[1], o.rotation[2], 'XYZ'));
  const m = new THREE.Matrix4().compose(new THREE.Vector3(), what.rotation ? q : new THREE.Quaternion(), what.scale ? new THREE.Vector3(...o.scale) : new THREE.Vector3(1, 1, 1));
  const v = new THREE.Vector3();
  const mesh = transformMesh(o.mesh, (p) => {
    v.set(p[0], p[1], p[2]).applyMatrix4(m);
    return [v.x, v.y, v.z];
  });
  const flip = what.scale && o.scale[0] * o.scale[1] * o.scale[2] < 0;
  const out: PolyMesh = flip ? { ...mesh, f: mesh.f.map((f) => f.slice().reverse()) } : mesh;
  commit(
    (d) =>
      mapObjects(d, id, (x) => ({
        ...x,
        mesh: out,
        rotation: what.rotation ? [0, 0, 0] : x.rotation,
        scale: what.scale ? [1, 1, 1] : x.scale,
      })),
    'Transformation anwenden',
  );
}

/** Move the origin to the centre of the geometry. */
export function originToGeometry(id: string) {
  const o = objById(id);
  if (!o?.mesh) return;
  const { min, max } = bbox(o.mesh);
  const c: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const mesh = transformMesh(o.mesh, (p) => [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
  const off = new THREE.Vector3(...c).multiply(new THREE.Vector3(...o.scale)).applyEuler(new THREE.Euler(o.rotation[0], o.rotation[1], o.rotation[2], 'XYZ'));
  commit((d) => mapObjects(d, id, (x) => ({ ...x, mesh, position: [x.position[0] + off.x, x.position[1] + off.y, x.position[2] + off.z] })), 'Ursprung zur Geometrie');
}

/** Text, curve or geometry-node objects become plain editable meshes. */
export function convertToMesh(id: string) {
  const o = objById(id);
  if (!o) return;
  const mesh = finalMesh(o);
  if (!mesh) return;
  commit(
    (d) =>
      mapObjects(d, id, (x) => ({
        ...x,
        type: 'mesh',
        mesh,
        modifiers: [],
        text: undefined,
        curve: undefined,
        geoNodes: null,
        smooth: x.smooth ?? x.type === 'curve',
      })),
    'In Mesh umwandeln',
  );
}

/** Apply all modifiers into the mesh. */
export function applyAllModifiers(id: string) {
  const o = objById(id);
  if (!o?.mesh) return;
  const mesh = finalMesh(o);
  if (!mesh) return;
  commit((d) => mapObjects(d, id, (x) => ({ ...x, mesh, modifiers: [] })), 'Modifikatoren anwenden');
}

/** Join selected meshes into the active one (world transforms preserved). */
export function joinSelected(): boolean {
  const s = studio.get();
  const aid = activeId();
  const active = aid ? objById(aid) : null;
  if (!active || active.type !== 'mesh' || !active.mesh) return false;
  const others = s.selected.filter((id) => id !== aid).map((id) => objById(id)).filter((o): o is SObject => !!o && o.type === 'mesh' && !!o.mesh);
  if (!others.length) return false;
  const inv = worldMatrix(s.doc, active.id).invert();
  const v = new THREE.Vector3();
  const parts: PolyMesh[] = [active.mesh];
  for (const o of others) {
    const m = inv.clone().multiply(worldMatrix(s.doc, o.id));
    const base = finalMesh(o) ?? o.mesh!;
    parts.push(
      transformMesh(base, (p) => {
        v.set(p[0], p[1], p[2]).applyMatrix4(m);
        return [v.x, v.y, v.z];
      }),
    );
  }
  const joined = joinMeshes(parts);
  const gone = new Set(others.map((o) => o.id));
  commit(
    (d) => ({
      ...mapObjects(d, active.id, (x) => ({ ...x, mesh: joined })),
      objects: d.objects.filter((o) => !gone.has(o.id)).map((o) => (o.id === active.id ? { ...o, mesh: joined } : o)),
      animation: { ...d.animation, tracks: d.animation.tracks.filter((t) => !gone.has(t.obj)) },
    }),
    'Vereinigen',
    { selected: [active.id] },
  );
  return true;
}

export function newMaterialFor(id: string) {
  const m = defaultMaterial(`Material.${getDoc().materials.length + 1}`, '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'));
  commit((d) => mapObjects({ ...d, materials: [...d.materials, m] }, id, (o) => ({ ...o, material: m.id })), 'Neues Material');
  return m.id;
}

export function assignMaterial(ids: string[], matId: string | null) {
  commit((d) => mapObjects(d, new Set(ids), (o) => ({ ...o, material: matId })), 'Material zuweisen');
}

export function renameObject(id: string, name: string) {
  const n = name.trim();
  if (!n) return;
  commit((d) => mapObjects(d, id, (o) => ({ ...o, name: n })), 'Umbenennen');
}

export function reportNoSelection() {
  notify({ title: 'Keine Auswahl', body: 'Wähle zuerst ein Objekt aus.', tone: 'info', duration: 2000 });
}

export { uid };
