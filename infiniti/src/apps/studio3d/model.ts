// Scene document of the 3D Studio. Treated as immutable: every change
// produces new objects, so undo snapshots share unchanged data. Saved as
// `.i3d` (JSON with a format/version header).
import { uid } from '../../core/util';
import { makePrimitive, type PolyMesh, type PrimitiveKind } from './mesh';
import type { NodeGraph } from './nodes';

export type Vec3 = [number, number, number];

export type ObjType = 'mesh' | 'light' | 'camera' | 'empty' | 'curve' | 'text' | 'armature' | 'particles';

export type ModifierType = 'mirror' | 'array' | 'solidify' | 'subsurf';

export interface Modifier {
  id: string;
  type: ModifierType;
  enabled: boolean;
  /** mirror */
  axis?: 0 | 1 | 2;
  merge?: boolean;
  /** array */
  count?: number;
  offset?: Vec3;
  /** solidify */
  thickness?: number;
  /** subsurf */
  levels?: number;
}

export type ProcTexture = 'checker' | 'noise' | 'gradient' | 'bricks';

export interface MaterialDef {
  id: string;
  name: string;
  color: string;
  metalness: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  transmission: number;
  ior: number;
  doubleSided: boolean;
  /** Simple texture shortcut (the node editor can do more). */
  texture: null | { kind: ProcTexture | 'image'; scale: number; color2: string; path?: string };
  /** Shader node graph; when present it drives the material. */
  nodes: NodeGraph | null;
}

export type LightKind = 'point' | 'spot' | 'directional' | 'hemisphere' | 'area';

export interface LightDef {
  kind: LightKind;
  color: string;
  intensity: number;
  distance: number;
  angle: number;
  penumbra: number;
  castShadow: boolean;
  groundColor: string;
  width: number;
  height: number;
}

export interface CameraDef {
  fov: number;
  near: number;
  far: number;
}

export interface CurveDef {
  points: Vec3[];
  closed: boolean;
  radius: number;
  tubularSegments: number;
  radialSegments: number;
}

export interface TextDef {
  text: string;
  size: number;
  depth: number;
  font: string;
  bold: boolean;
}

export interface BoneDef {
  id: string;
  name: string;
  parent: string | null;
  head: Vec3;
  tail: Vec3;
}

export interface ArmatureDef {
  bones: BoneDef[];
  /** Pose rotation (euler XYZ, radians) per bone id. */
  pose: Record<string, Vec3>;
}

export interface SkinDef {
  armature: string;
  /** Bone ids in skeleton order. */
  boneIds: string[];
  /** Bone heads in the mesh's local space at bind time (skeleton order). */
  heads: Vec3[];
  /** Per vertex: 4 bone indices and 4 weights (flattened). */
  indices: number[];
  weights: number[];
}

export interface PhysicsDef {
  kind: 'rigid' | 'cloth' | 'collider';
  mass: number;
  dynamic: boolean;
  friction: number;
  restitution: number;
  /** cloth */
  stiffness: number;
  pinTop: boolean;
}

export interface ParticleDef {
  count: number;
  rate: number;
  speed: number;
  spread: number;
  gravity: number;
  lifetime: number;
  size: number;
  color: string;
  seed: number;
}

export interface SObject {
  id: string;
  name: string;
  type: ObjType;
  parent: string | null;
  visible: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  mesh?: PolyMesh;
  smooth?: boolean;
  material?: string | null;
  modifiers?: Modifier[];
  light?: LightDef;
  camera?: CameraDef;
  curve?: CurveDef;
  text?: TextDef;
  armature?: ArmatureDef;
  skin?: SkinDef;
  physics?: PhysicsDef;
  particles?: ParticleDef;
  geoNodes?: NodeGraph | null;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export type Interp = 'linear' | 'bezier' | 'constant';

export interface Keyframe {
  f: number;
  v: number[];
  interp: Interp;
}

export type TrackProp = 'position' | 'rotation' | 'scale' | 'color' | `bone:${string}`;

export interface Track {
  obj: string;
  prop: TrackProp;
  keys: Keyframe[];
}

export interface AnimationDef {
  fps: number;
  start: number;
  end: number;
  tracks: Track[];
}

export interface WorldDef {
  background: string;
  ambient: number;
  environment: boolean;
  grid: boolean;
}

export type PostEffectType = 'bloom' | 'vignette' | 'grade' | 'sharpen' | 'grain' | 'chromatic';

export interface PostEffect {
  id: string;
  type: PostEffectType;
  enabled: boolean;
  amount: number;
  /** bloom threshold, grade contrast */
  p1: number;
  /** bloom radius, grade saturation */
  p2: number;
  /** grade temperature */
  p3: number;
}

export interface RenderSettings {
  width: number;
  height: number;
  samples: number;
  transparent: boolean;
}

export interface SeqClip {
  id: string;
  path: string;
  kind: 'image' | 'video';
  /** Seconds trimmed from the start (video). */
  trimIn: number;
  /** Duration in seconds on the timeline. */
  duration: number;
}

export interface SimCache {
  /** Per frame (from animation.start) per object id: position+quaternion (rigid) or flat positions (cloth). */
  frames: Record<string, number[]>[];
  start: number;
}

export interface SceneDoc {
  format: 'infiniti-3d';
  version: 1;
  name: string;
  objects: SObject[];
  materials: MaterialDef[];
  activeCamera: string | null;
  world: WorldDef;
  animation: AnimationDef;
  render: RenderSettings;
  compositing: PostEffect[];
  sequencer: SeqClip[];
}

export const PRIMITIVE_LABEL: Record<PrimitiveKind, string> = {
  cube: 'Würfel',
  sphere: 'UV-Kugel',
  icosphere: 'Ikosphäre',
  cylinder: 'Zylinder',
  cone: 'Kegel',
  torus: 'Torus',
  plane: 'Ebene',
  grid: 'Raster',
};

export const LIGHT_LABEL: Record<LightKind, string> = {
  point: 'Punktlicht',
  spot: 'Spotlicht',
  directional: 'Sonne',
  hemisphere: 'Himmelslicht',
  area: 'Flächenlicht',
};

export const MODIFIER_LABEL: Record<ModifierType, string> = {
  mirror: 'Spiegeln',
  array: 'Anordnung',
  solidify: 'Verdicken',
  subsurf: 'Subdivision Surface',
};

export function defaultMaterial(name = 'Material', color = '#8fa8ff'): MaterialDef {
  return {
    id: uid('mat'),
    name,
    color,
    metalness: 0,
    roughness: 0.5,
    emissive: '#000000',
    emissiveIntensity: 1,
    opacity: 1,
    transmission: 0,
    ior: 1.45,
    doubleSided: false,
    texture: null,
    nodes: null,
  };
}

function baseObject(type: ObjType, name: string): SObject {
  return { id: uid('o'), name, type, parent: null, visible: true, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], castShadow: true, receiveShadow: true };
}

export function newMeshObject(kind: PrimitiveKind, material: string | null): SObject {
  const o = baseObject('mesh', PRIMITIVE_LABEL[kind]);
  o.mesh = makePrimitive(kind);
  o.smooth = kind === 'sphere' || kind === 'icosphere' || kind === 'torus';
  o.material = material;
  o.modifiers = [];
  if (kind === 'plane' || kind === 'grid') o.castShadow = false;
  return o;
}

export function newMeshFrom(name: string, mesh: PolyMesh, material: string | null): SObject {
  const o = baseObject('mesh', name);
  o.mesh = mesh;
  o.material = material;
  o.modifiers = [];
  return o;
}

export function defaultLight(kind: LightKind): LightDef {
  return {
    kind,
    color: '#ffffff',
    intensity: kind === 'directional' ? 2.5 : kind === 'hemisphere' ? 1 : kind === 'area' ? 6 : 40,
    distance: 0,
    angle: Math.PI / 6,
    penumbra: 0.3,
    castShadow: kind !== 'hemisphere' && kind !== 'area',
    groundColor: '#2a2440',
    width: 2,
    height: 2,
  };
}

export function newLight(kind: LightKind): SObject {
  const o = baseObject('light', LIGHT_LABEL[kind]);
  o.light = defaultLight(kind);
  o.position = kind === 'hemisphere' ? [0, 6, 0] : [3, 5, 3];
  if (kind === 'area') o.rotation = [-Math.PI / 2, 0, 0];
  return o;
}

export function newCamera(): SObject {
  const o = baseObject('camera', 'Kamera');
  o.camera = { fov: 45, near: 0.1, far: 500 };
  o.position = [7, 4.5, 7];
  o.rotation = [-0.48, 0.785, 0.36];
  return o;
}

export function newEmpty(): SObject {
  return baseObject('empty', 'Leeres Objekt');
}

export function newCurve(): SObject {
  const o = baseObject('curve', 'Kurve');
  o.curve = {
    points: [
      [-2, 0, 0],
      [-0.8, 1.2, 0.6],
      [0.8, -0.6, -0.6],
      [2, 0.6, 0],
    ],
    closed: false,
    radius: 0.12,
    tubularSegments: 96,
    radialSegments: 12,
  };
  o.modifiers = [];
  return o;
}

export function newText(text = 'INFINITI', material: string | null = null): SObject {
  const o = baseObject('text', 'Text');
  o.text = { text, size: 1, depth: 0.25, font: 'Inter Variable, Segoe UI, sans-serif', bold: true };
  o.material = material;
  o.modifiers = [];
  return o;
}

export function newArmature(): SObject {
  const o = baseObject('armature', 'Skelett');
  const root: BoneDef = { id: uid('b'), name: 'Knochen', parent: null, head: [0, 0, 0], tail: [0, 1, 0] };
  o.armature = { bones: [root], pose: {} };
  o.castShadow = false;
  return o;
}

export function newParticles(): SObject {
  const o = baseObject('particles', 'Partikel');
  o.particles = { count: 600, rate: 120, speed: 3, spread: 0.6, gravity: -4, lifetime: 2.5, size: 0.08, color: '#7fb2ff', seed: 1 };
  o.castShadow = false;
  return o;
}

export function defaultPhysics(kind: PhysicsDef['kind']): PhysicsDef {
  return { kind, mass: 1, dynamic: kind === 'rigid', friction: 0.4, restitution: 0.2, stiffness: 0.9, pinTop: true };
}

export function newEffect(type: PostEffectType): PostEffect {
  const d: Record<PostEffectType, [number, number, number, number]> = {
    bloom: [0.8, 0.7, 12, 0],
    vignette: [0.5, 0, 0, 0],
    grade: [0, 1.1, 1.15, 0],
    sharpen: [0.5, 0, 0, 0],
    grain: [0.15, 0, 0, 0],
    chromatic: [0.4, 0, 0, 0],
  };
  const [amount, p1, p2, p3] = d[type];
  return { id: uid('fx'), type, enabled: true, amount, p1, p2, p3 };
}

export function newScene(name = 'Unbenannt'): SceneDoc {
  const mat = defaultMaterial('Material', '#8fa8ff');
  const ground = defaultMaterial('Boden', '#3b4266');
  ground.roughness = 0.85;
  const cube = newMeshObject('cube', mat.id);
  cube.position = [0, 1, 0];
  const floor = newMeshObject('plane', ground.id);
  floor.name = 'Boden';
  floor.scale = [6, 1, 6];
  const sun = newLight('directional');
  sun.position = [4, 8, 3];
  const fill = newLight('hemisphere');
  const cam = newCamera();
  return {
    format: 'infiniti-3d',
    version: 1,
    name,
    objects: [cube, floor, sun, fill, cam],
    materials: [mat, ground],
    activeCamera: cam.id,
    world: { background: '#0b0f22', ambient: 0.25, environment: true, grid: true },
    animation: { fps: 24, start: 1, end: 120, tracks: [] },
    render: { width: 1280, height: 720, samples: 8, transparent: false },
    compositing: [],
    sequencer: [],
  };
}

/** Validate and normalise a parsed `.i3d` document. Throws with a German message. */
export function parseSceneDoc(data: unknown): SceneDoc {
  if (!data || typeof data !== 'object') throw new Error('Keine gültige INFINITI-3D-Datei');
  const d = data as Partial<SceneDoc>;
  if (d.format !== 'infiniti-3d') throw new Error('Unbekanntes Format (erwartet infiniti-3d)');
  if (typeof d.version !== 'number' || d.version > 1) throw new Error(`Nicht unterstützte Version ${String(d.version)}`);
  if (!Array.isArray(d.objects)) throw new Error('Die Datei enthält keine Objekte');
  const base = newScene(d.name ?? 'Unbenannt');
  const objects = d.objects.filter((o): o is SObject => !!o && typeof o === 'object' && typeof o.id === 'string' && typeof o.type === 'string');
  for (const o of objects) {
    o.position = vec3(o.position, [0, 0, 0]);
    o.rotation = vec3(o.rotation, [0, 0, 0]);
    o.scale = vec3(o.scale, [1, 1, 1]);
    o.visible = o.visible !== false;
    o.parent = o.parent ?? null;
    if (o.mesh && (!Array.isArray(o.mesh.v) || !Array.isArray(o.mesh.f))) delete o.mesh;
  }
  return {
    format: 'infiniti-3d',
    version: 1,
    name: String(d.name ?? 'Unbenannt'),
    objects,
    materials: Array.isArray(d.materials) ? d.materials.map((m) => ({ ...defaultMaterial(), ...m })) : [],
    activeCamera: d.activeCamera ?? null,
    world: { ...base.world, ...(d.world ?? {}) },
    animation: { ...base.animation, ...(d.animation ?? {}), tracks: Array.isArray(d.animation?.tracks) ? d.animation.tracks : [] },
    render: { ...base.render, ...(d.render ?? {}) },
    compositing: Array.isArray(d.compositing) ? d.compositing : [],
    sequencer: Array.isArray(d.sequencer) ? d.sequencer : [],
  };
}

function vec3(v: unknown, def: Vec3): Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : def;
}

/** Children of an object (direct). */
export function childrenOf(doc: SceneDoc, id: string | null): SObject[] {
  return doc.objects.filter((o) => o.parent === id);
}

/** Object and all its descendants. */
export function subtreeIds(doc: SceneDoc, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const c of childrenOf(doc, out[i])) out.push(c.id);
  return out;
}
