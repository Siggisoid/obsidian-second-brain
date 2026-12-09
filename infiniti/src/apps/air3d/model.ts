// AIR 3D scene model and the .iair3d format (pure, testable).

export type Shape = 'cube' | 'sphere' | 'cone' | 'torus' | 'cylinder' | 'capsule' | 'crystal';
export type Preset = 'matt' | 'glanz' | 'metall' | 'chrom' | 'gold' | 'glas' | 'glow' | 'holo';

export const SHAPES: { id: Shape; label: string }[] = [
  { id: 'cube', label: 'Würfel' },
  { id: 'sphere', label: 'Kugel' },
  { id: 'cone', label: 'Kegel' },
  { id: 'cylinder', label: 'Zylinder' },
  { id: 'torus', label: 'Torus' },
  { id: 'capsule', label: 'Kapsel' },
  { id: 'crystal', label: 'Kristall' },
];

export interface MaterialData {
  preset: Preset;
  color: string;
  metalness: number;
  roughness: number;
  /** Emissive intensity (glow), 0..3. */
  emissive: number;
  opacity: number;
  transmission: number;
}

export interface ObjData {
  id: string;
  shape: Shape;
  name: string;
  position: [number, number, number];
  /** Quaternion x, y, z, w. */
  quaternion: [number, number, number, number];
  scale: number;
  material: MaterialData;
}

export interface Air3DDoc {
  format: 'infiniti-air3d';
  version: 1;
  objects: ObjData[];
  camera?: { position: [number, number, number]; target: [number, number, number] };
}

export const PRESETS: { id: Preset; label: string; apply: (color: string) => MaterialData }[] = [
  { id: 'matt', label: 'Matt', apply: (color) => ({ preset: 'matt', color, metalness: 0, roughness: 0.85, emissive: 0, opacity: 1, transmission: 0 }) },
  { id: 'glanz', label: 'Glänzend', apply: (color) => ({ preset: 'glanz', color, metalness: 0, roughness: 0.12, emissive: 0, opacity: 1, transmission: 0 }) },
  { id: 'metall', label: 'Metall', apply: (color) => ({ preset: 'metall', color, metalness: 1, roughness: 0.32, emissive: 0, opacity: 1, transmission: 0 }) },
  { id: 'chrom', label: 'Chrom', apply: () => ({ preset: 'chrom', color: '#ffffff', metalness: 1, roughness: 0.04, emissive: 0, opacity: 1, transmission: 0 }) },
  { id: 'gold', label: 'Gold', apply: () => ({ preset: 'gold', color: '#ffc85a', metalness: 1, roughness: 0.22, emissive: 0, opacity: 1, transmission: 0 }) },
  { id: 'glas', label: 'Glas', apply: (color) => ({ preset: 'glas', color, metalness: 0, roughness: 0.04, emissive: 0, opacity: 1, transmission: 1 }) },
  { id: 'glow', label: 'Glühen', apply: (color) => ({ preset: 'glow', color, metalness: 0, roughness: 0.4, emissive: 2.2, opacity: 1, transmission: 0 }) },
  { id: 'holo', label: 'Hologramm', apply: (color) => ({ preset: 'holo', color, metalness: 0, roughness: 0.3, emissive: 0.8, opacity: 0.42, transmission: 0 }) },
];

export function presetMaterial(id: Preset, color: string): MaterialData {
  return (PRESETS.find((p) => p.id === id) ?? PRESETS[1]).apply(color);
}

export function newAir3DDoc(): Air3DDoc {
  return { format: 'infiniti-air3d', version: 1, objects: [] };
}

export const GRID_STEP = 0.25;
export const ANGLE_STEP = Math.PI / 12;

export function snapValue(v: number, step: number): number {
  return Math.round(v / step) * step;
}

/** Clamp a uniform scale to a sensible range. */
export function clampScale(s: number): number {
  return Math.min(8, Math.max(0.08, s));
}

/** Depth after moving the hand towards or away from the camera. */
export function depthFromHand(d0: number, size0: number, size: number, min = 1, max = 30): number {
  if (size0 <= 0 || size <= 0) return d0;
  const ratio = Math.min(2.5, Math.max(0.4, size0 / size));
  return Math.min(max, Math.max(min, d0 * Math.pow(ratio, 1.6)));
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const SHAPE_IDS = new Set(SHAPES.map((s) => s.id));
const PRESET_IDS = new Set(PRESETS.map((p) => p.id));

function nums<T extends number[]>(v: unknown, n: number, fallback: T, lim = 1e4): T {
  if (!Array.isArray(v) || v.length !== n) return fallback;
  const out = v.map(Number);
  return (out.every((x) => Number.isFinite(x) && Math.abs(x) <= lim) ? out : fallback) as T;
}

function unit(v: unknown, d: number, lo = 0, hi = 1): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}

export function parseAir3D(value: unknown): Air3DDoc {
  const v = value as Partial<Air3DDoc> | null;
  if (!v || typeof v !== 'object' || v.format !== 'infiniti-air3d') throw new Error('Keine AIR-3D-Datei');
  if (typeof v.version !== 'number' || v.version > 1) throw new Error('Diese AIR-3D-Version wird nicht unterstützt');
  const objects: ObjData[] = [];
  for (const o of Array.isArray(v.objects) ? v.objects.slice(0, 500) : []) {
    if (!o || typeof o !== 'object' || !SHAPE_IDS.has(o.shape)) continue;
    const m = (o.material ?? {}) as Partial<MaterialData>;
    const q = nums<[number, number, number, number]>(o.quaternion, 4, [0, 0, 0, 1], 2);
    const len = Math.hypot(...q) || 1;
    objects.push({
      id: typeof o.id === 'string' ? o.id.slice(0, 40) : `o${objects.length}`,
      shape: o.shape,
      name: typeof o.name === 'string' && o.name.trim() ? o.name.slice(0, 60) : (SHAPES.find((s) => s.id === o.shape)?.label ?? 'Objekt'),
      position: nums<[number, number, number]>(o.position, 3, [0, 0, 0], 500),
      quaternion: q.map((x) => x / len) as [number, number, number, number],
      scale: clampScale(Number(o.scale) || 1),
      material: {
        preset: PRESET_IDS.has(m.preset as Preset) ? (m.preset as Preset) : 'glanz',
        color: typeof m.color === 'string' && HEX.test(m.color) ? m.color : '#4f8cff',
        metalness: unit(m.metalness, 0),
        roughness: unit(m.roughness, 0.3),
        emissive: unit(m.emissive, 0, 0, 3),
        opacity: unit(m.opacity, 1, 0.05, 1),
        transmission: unit(m.transmission, 0),
      },
    });
  }
  const cam = v.camera;
  const camera =
    cam && Array.isArray(cam.position) && Array.isArray(cam.target)
      ? { position: nums<[number, number, number]>(cam.position, 3, [0, 3, 8], 500), target: nums<[number, number, number]>(cam.target, 3, [0, 0.8, 0], 500) }
      : undefined;
  return { format: 'infiniti-air3d', version: 1, objects, camera };
}

export function serializeAir3D(doc: Air3DDoc): string {
  const r = (n: number) => Math.round(n * 10000) / 10000;
  return JSON.stringify({
    ...doc,
    objects: doc.objects.map((o) => ({ ...o, position: o.position.map(r), quaternion: o.quaternion.map(r), scale: r(o.scale) })),
  });
}
