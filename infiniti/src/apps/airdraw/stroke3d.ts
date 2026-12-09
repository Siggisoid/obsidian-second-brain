// AIR Draw 3D model and the .idraw3d format (pure, testable).

export type Brush3D = 'tube' | 'neon';

export interface Stroke3D {
  id: string;
  brush: Brush3D;
  color: string;
  /** Tube radius in world units. */
  size: number;
  /** Flat [x, y, z, ...]. */
  points: number[];
}

export interface Draw3DDoc {
  format: 'infiniti-airdraw3d';
  version: 1;
  background: string;
  strokes: Stroke3D[];
  camera?: { position: [number, number, number]; target: [number, number, number] };
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
export const MAX_3D_POINTS = 4000;

export function newDoc3D(): Draw3DDoc {
  return { format: 'infiniti-airdraw3d', version: 1, background: '#070a18', strokes: [] };
}

function vec3(v: unknown): [number, number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  const out = v.map(Number) as [number, number, number];
  return out.every((n) => Number.isFinite(n) && Math.abs(n) < 1e4) ? out : undefined;
}

export function parseDoc3D(value: unknown): Draw3DDoc {
  const v = value as Partial<Draw3DDoc> | null;
  if (!v || typeof v !== 'object' || v.format !== 'infiniti-airdraw3d') throw new Error('Keine AIR-Draw-3D-Datei');
  if (typeof v.version !== 'number' || v.version > 1) throw new Error('Diese AIR-Draw-3D-Version wird nicht unterstützt');
  const strokes: Stroke3D[] = [];
  for (const s of Array.isArray(v.strokes) ? v.strokes.slice(0, 5000) : []) {
    if (!s || typeof s !== 'object' || (s.brush !== 'tube' && s.brush !== 'neon') || !Array.isArray(s.points)) continue;
    const pts: number[] = [];
    for (let i = 0; i + 2 < s.points.length && pts.length < MAX_3D_POINTS * 3; i += 3) {
      const p = [Number(s.points[i]), Number(s.points[i + 1]), Number(s.points[i + 2])];
      if (p.every((n) => Number.isFinite(n) && Math.abs(n) < 1e4)) pts.push(...p);
    }
    if (!pts.length) continue;
    strokes.push({
      id: typeof s.id === 'string' ? s.id.slice(0, 40) : `t${strokes.length}`,
      brush: s.brush,
      color: typeof s.color === 'string' && HEX.test(s.color) ? s.color : '#4f8cff',
      size: Math.min(2, Math.max(0.005, Number(s.size) || 0.05)),
      points: pts,
    });
  }
  const cam = v.camera && vec3(v.camera.position) && vec3(v.camera.target) ? { position: vec3(v.camera.position)!, target: vec3(v.camera.target)! } : undefined;
  return {
    format: 'infiniti-airdraw3d',
    version: 1,
    background: typeof v.background === 'string' && HEX.test(v.background) ? v.background : '#05070f',
    strokes,
    camera: cam,
  };
}

export function serializeDoc3D(doc: Draw3DDoc): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return JSON.stringify({ ...doc, strokes: doc.strokes.map((s) => ({ ...s, points: s.points.map(r) })) });
}

/** Drop points closer than `minDist` to the previous kept point. */
export function addPoint3D(points: number[], x: number, y: number, z: number, minDist: number): boolean {
  const n = points.length;
  if (n >= 3) {
    const dx = x - points[n - 3];
    const dy = y - points[n - 2];
    const dz = z - points[n - 1];
    if (dx * dx + dy * dy + dz * dz < minDist * minDist) return false;
  }
  if (n >= MAX_3D_POINTS * 3) return false;
  points.push(x, y, z);
  return true;
}
