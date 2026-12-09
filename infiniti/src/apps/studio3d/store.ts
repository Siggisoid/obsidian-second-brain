// Studio state: the immutable scene document, selection, modes and the
// undo/redo history. Every document change goes through commit().
import { createStore, useStore } from '../../core/store';
import { uid } from '../../core/util';
import { cloneMesh, type PolyMesh } from './mesh';
import { defaultMaterial, newScene, subtreeIds, type MaterialDef, type SceneDoc, type SObject, type Track, type Vec3 } from './model';

export type Mode = 'object' | 'edit' | 'sculpt' | 'pose';
export type SelectMode = 'vert' | 'edge' | 'face';
export type Workspace =
  | 'modeling'
  | 'sculpting'
  | 'animation'
  | 'materials'
  | 'lighting'
  | 'rendering'
  | 'uv'
  | 'compositing'
  | 'geonodes'
  | 'video';
export type Shading = 'solid' | 'wire' | 'material' | 'rendered';
export type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'knife';
export type SculptBrush = 'draw' | 'smooth' | 'inflate' | 'grab' | 'flatten' | 'pinch';

export interface SculptSettings {
  brush: SculptBrush;
  radius: number;
  strength: number;
  falloff: 'smooth' | 'linear' | 'sharp';
  symmetry: boolean;
  invert: boolean;
}

export interface StudioState {
  doc: SceneDoc;
  /** Selected object ids; the last one is active. */
  selected: string[];
  mode: Mode;
  selectMode: SelectMode;
  /** Selected vertex indices of the active mesh (edit mode). */
  editVerts: number[];
  activeBone: string | null;
  workspace: Workspace;
  shading: Shading;
  tool: Tool;
  frame: number;
  playing: boolean;
  autoKey: boolean;
  dirty: boolean;
  path: string | null;
  undoCount: number;
  redoCount: number;
  sculpt: SculptSettings;
  air: boolean;
  /** Increments when a live (uncommitted) preview changes, for panels. */
  liveRev: number;
  /** Physics simulation cache available. */
  simBaked: boolean;
}

interface Snapshot {
  doc: SceneDoc;
  selected: string[];
  editVerts: number[];
  label: string;
  merge?: string;
  t?: number;
}

const MAX_HISTORY = 80;
let past: Snapshot[] = [];
let future: Snapshot[] = [];

function initial(): StudioState {
  return {
    doc: newScene(),
    selected: [],
    mode: 'object',
    selectMode: 'vert',
    editVerts: [],
    activeBone: null,
    workspace: 'modeling',
    shading: 'solid',
    tool: 'move',
    frame: 1,
    playing: false,
    autoKey: false,
    dirty: false,
    path: null,
    undoCount: 0,
    redoCount: 0,
    sculpt: { brush: 'draw', radius: 0.35, strength: 0.5, falloff: 'smooth', symmetry: true, invert: false },
    air: false,
    liveRev: 0,
    simBaked: false,
  };
}

export const studio = createStore<StudioState>(initial());

export function useStudio<S>(sel: (s: StudioState) => S): S {
  return useStore(studio, sel);
}

export const getDoc = () => studio.get().doc;
export const activeId = () => {
  const s = studio.get().selected;
  return s.length ? s[s.length - 1] : null;
};
export const activeObject = (): SObject | null => {
  const id = activeId();
  return id ? (getDoc().objects.find((o) => o.id === id) ?? null) : null;
};
export const objById = (id: string | null | undefined) => (id ? (getDoc().objects.find((o) => o.id === id) ?? null) : null);

export function resetStudio(doc?: SceneDoc, path: string | null = null) {
  past = [];
  future = [];
  const st = initial();
  studio.replace({ ...st, doc: doc ?? st.doc, path, frame: (doc ?? st.doc).animation.start });
}

/**
 * Apply a document change with an undo step. Changes with the same `merge`
 * key within a second (slider drags, colour pickers) share one undo step.
 */
export function commit(next: SceneDoc | ((d: SceneDoc) => SceneDoc), label: string, extra: Partial<StudioState> = {}, merge?: string) {
  const s = studio.get();
  const doc = typeof next === 'function' ? next(s.doc) : next;
  if (doc === s.doc && !Object.keys(extra).length) return;
  const last = past[past.length - 1];
  const now = performance.now();
  if (merge && last && last.merge === merge && now - (last.t ?? 0) < 1000 && !future.length) {
    last.t = now;
    studio.set({ ...extra, doc, dirty: true });
    return;
  }
  past.push({ doc: s.doc, selected: s.selected, editVerts: s.editVerts, label, merge, t: now });
  if (past.length > MAX_HISTORY) past.shift();
  future = [];
  studio.set({ ...extra, doc, dirty: true, undoCount: past.length, redoCount: 0 });
}

export function undo(): string | null {
  const snap = past.pop();
  if (!snap) return null;
  const s = studio.get();
  future.push({ doc: s.doc, selected: s.selected, editVerts: s.editVerts, label: snap.label });
  const sel = snap.selected.filter((id) => snap.doc.objects.some((o) => o.id === id));
  studio.set({ doc: snap.doc, selected: sel, editVerts: snap.editVerts, dirty: true, undoCount: past.length, redoCount: future.length });
  return snap.label;
}

export function redo(): string | null {
  const snap = future.pop();
  if (!snap) return null;
  const s = studio.get();
  past.push({ doc: s.doc, selected: s.selected, editVerts: s.editVerts, label: snap.label });
  studio.set({ doc: snap.doc, selected: snap.selected, editVerts: snap.editVerts, dirty: true, undoCount: past.length, redoCount: future.length });
  return snap.label;
}

export const undoLabel = () => past[past.length - 1]?.label ?? null;
export const redoLabel = () => future[future.length - 1]?.label ?? null;

// ---------------------------------------------------------------- object ops

export function mapObjects(doc: SceneDoc, ids: Set<string> | string, fn: (o: SObject) => SObject): SceneDoc {
  const has = typeof ids === 'string' ? (id: string) => id === ids : (id: string) => ids.has(id);
  return { ...doc, objects: doc.objects.map((o) => (has(o.id) ? fn(o) : o)) };
}

export function updateObject(id: string, patch: Partial<SObject> | ((o: SObject) => Partial<SObject>), label: string, merge?: string) {
  commit((d) => mapObjects(d, id, (o) => ({ ...o, ...(typeof patch === 'function' ? patch(o) : patch) })), label, {}, merge);
}

export function select(ids: string[], additive = false) {
  const s = studio.get();
  if (s.mode !== 'object' && s.mode !== 'pose') return;
  if (!additive) {
    studio.set({ selected: ids });
    return;
  }
  const set = s.selected.filter((x) => !ids.includes(x));
  // toggle: if already active, deselect it
  const wasActive = ids.length === 1 && s.selected[s.selected.length - 1] === ids[0];
  studio.set({ selected: wasActive ? set : [...set, ...ids] });
}

export function selectAll() {
  const s = studio.get();
  studio.set({ selected: s.selected.length === s.doc.objects.length ? [] : s.doc.objects.filter((o) => o.visible).map((o) => o.id) });
}

export function addObjects(objs: SObject[], label: string, materials: MaterialDef[] = []) {
  commit((d) => ({ ...d, objects: [...d.objects, ...objs], materials: [...d.materials, ...materials] }), label, {
    selected: objs.filter((o) => !o.parent || !objs.some((p) => p.id === o.parent)).map((o) => o.id),
  });
}

export function deleteSelected() {
  const s = studio.get();
  if (!s.selected.length) return 0;
  const gone = new Set<string>();
  for (const id of s.selected) for (const x of subtreeIds(s.doc, id)) gone.add(x);
  commit(
    (d) => ({
      ...d,
      objects: d.objects.filter((o) => !gone.has(o.id)),
      activeCamera: d.activeCamera && gone.has(d.activeCamera) ? null : d.activeCamera,
      animation: { ...d.animation, tracks: d.animation.tracks.filter((t) => !gone.has(t.obj)) },
    }),
    gone.size === 1 ? 'Objekt löschen' : `${gone.size} Objekte löschen`,
    { selected: [] },
  );
  return gone.size;
}

function cloneObject(o: SObject, idMap: Map<string, string>): SObject {
  const id = uid('o');
  idMap.set(o.id, id);
  return {
    ...o,
    id,
    name: o.name.replace(/(\.\d+)?$/, '') + '.' + String(Math.floor(Math.random() * 900 + 100)),
    mesh: o.mesh ? cloneMesh(o.mesh) : undefined,
    modifiers: o.modifiers?.map((m) => ({ ...m, id: uid('mod') })),
    curve: o.curve ? { ...o.curve, points: o.curve.points.map((p) => [...p] as Vec3) } : undefined,
  };
}

export function duplicateSelected(): string[] {
  const s = studio.get();
  if (!s.selected.length) return [];
  const idMap = new Map<string, string>();
  const all: SObject[] = [];
  for (const id of s.selected) {
    for (const sid of subtreeIds(s.doc, id)) {
      if (idMap.has(sid)) continue;
      const o = s.doc.objects.find((x) => x.id === sid)!;
      all.push(cloneObject(o, idMap));
    }
  }
  for (const o of all) if (o.parent && idMap.has(o.parent)) o.parent = idMap.get(o.parent)!;
  const tracks: Track[] = [];
  for (const t of s.doc.animation.tracks) if (idMap.has(t.obj)) tracks.push({ ...t, obj: idMap.get(t.obj)!, keys: t.keys.map((k) => ({ ...k, v: [...k.v] })) });
  commit(
    (d) => ({ ...d, objects: [...d.objects, ...all], animation: { ...d.animation, tracks: [...d.animation.tracks, ...tracks] } }),
    'Duplizieren',
    { selected: s.selected.map((id) => idMap.get(id)!).filter(Boolean) },
  );
  return all.map((o) => o.id);
}

export function ensureMaterial(objId: string): string {
  const o = objById(objId);
  if (o?.material && getDoc().materials.some((m) => m.id === o.material)) return o.material;
  const m = defaultMaterial(`Material.${getDoc().materials.length + 1}`);
  commit((d) => mapObjects({ ...d, materials: [...d.materials, m] }, objId, (x) => ({ ...x, material: m.id })), 'Material anlegen');
  return m.id;
}

export function updateMaterial(id: string, patch: Partial<MaterialDef>, label = 'Material ändern', merge?: string) {
  commit((d) => ({ ...d, materials: d.materials.map((m) => (m.id === id ? { ...m, ...patch } : m)) }), label, {}, merge);
}

/** Replace the mesh of the active object (edit mode operations). */
export function setActiveMesh(mesh: PolyMesh, label: string, editVerts?: number[]) {
  const id = activeId();
  if (!id) return;
  commit((d) => mapObjects(d, id, (o) => ({ ...o, mesh })), label, editVerts ? { editVerts } : {});
}

export function bumpLive() {
  studio.set((s) => ({ liveRev: s.liveRev + 1 }));
}
