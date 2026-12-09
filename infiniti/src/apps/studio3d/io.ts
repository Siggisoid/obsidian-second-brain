// Import and export: OBJ, STL, PLY, glTF/GLB (export and import), FBX
// (import only; three.js has no FBX exporter) and the studio's own `.i3d`.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { PLYExporter } from 'three/examples/jsm/exporters/PLYExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { vfs } from '../../core/storage/vfs';
import { baseName, uid } from '../../core/util';
import { geometryToPoly, polyToGeometry, trisToQuads } from './convert';
import { bbox, transformMesh, type PolyMesh } from './mesh';
import { defaultMaterial, newMeshFrom, parseSceneDoc, type MaterialDef, type SceneDoc, type SObject } from './model';
import { worldMatrix } from './physics';
import { finalMesh } from './view';

export type ExportFormat = 'obj' | 'stl' | 'ply' | 'gltf' | 'glb';

export const EXPORT_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'glb', label: 'GLB (glTF binär)' },
  { value: 'gltf', label: 'glTF (JSON)' },
  { value: 'obj', label: 'OBJ' },
  { value: 'stl', label: 'STL (binär)' },
  { value: 'ply', label: 'PLY (binär)' },
];

export const IMPORT_EXT = ['.obj', '.stl', '.ply', '.gltf', '.glb', '.fbx'];

// ---------------------------------------------------------------- .i3d

function round(v: number) {
  return Math.round(v * 1e5) / 1e5;
}

export function serializeScene(doc: SceneDoc): string {
  return JSON.stringify(doc, (key, value) => {
    if ((key === 'v' || key === 'weights') && Array.isArray(value)) return value.map((x: number) => round(x));
    return value;
  });
}

export function deserializeScene(text: string): SceneDoc {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist kein gültiges JSON');
  }
  return parseSceneDoc(data);
}

// ---------------------------------------------------------------- export

function threeMaterial(def: MaterialDef | undefined): THREE.MeshStandardMaterial {
  if (!def) return new THREE.MeshStandardMaterial({ color: 0xcccccc });
  const m = new THREE.MeshStandardMaterial({
    name: def.name,
    color: def.color,
    metalness: def.metalness,
    roughness: def.roughness,
    emissive: def.emissive,
    emissiveIntensity: def.emissiveIntensity,
    opacity: def.opacity,
    transparent: def.opacity < 1,
    side: def.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  return m;
}

/** Build a plain three.js scene with the final meshes (modifiers applied). */
export function exportableScene(doc: SceneDoc, onlyIds?: Set<string>): THREE.Scene {
  const scene = new THREE.Scene();
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  for (const o of doc.objects) {
    if (onlyIds && !onlyIds.has(o.id)) continue;
    if (!o.visible) continue;
    const mesh = finalMesh(o);
    if (!mesh || !mesh.f.length) continue;
    const { geo } = polyToGeometry(mesh, !!o.smooth);
    let mat = o.material ? mats.get(o.material) : undefined;
    if (!mat) {
      mat = threeMaterial(doc.materials.find((m) => m.id === o.material));
      if (o.material) mats.set(o.material, mat);
    }
    const m = new THREE.Mesh(geo, mat);
    m.name = o.name;
    worldMatrix(doc, o.id).decompose(m.position, m.quaternion, m.scale);
    scene.add(m);
  }
  scene.updateMatrixWorld(true);
  return scene;
}

export async function exportScene(doc: SceneDoc, format: ExportFormat, onlyIds?: Set<string>): Promise<{ blob: Blob; ext: string; meshes: number }> {
  const scene = exportableScene(doc, onlyIds);
  const meshes = scene.children.length;
  try {
    switch (format) {
      case 'obj':
        return { blob: new Blob([new OBJExporter().parse(scene)], { type: 'model/obj' }), ext: '.obj', meshes };
      case 'stl': {
        const dv = new STLExporter().parse(scene, { binary: true }) as DataView;
        return { blob: new Blob([dv.buffer as ArrayBuffer], { type: 'model/stl' }), ext: '.stl', meshes };
      }
      case 'ply': {
        const data = await new Promise<ArrayBuffer | string>((resolve) => {
          new PLYExporter().parse(scene, (res) => resolve(res as ArrayBuffer | string), { binary: true });
        });
        return { blob: new Blob([data], { type: 'application/octet-stream' }), ext: '.ply', meshes };
      }
      case 'gltf':
      case 'glb': {
        const res = await new GLTFExporter().parseAsync(scene, { binary: format === 'glb', onlyVisible: true });
        const blob = format === 'glb' ? new Blob([res as ArrayBuffer], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(res)], { type: 'model/gltf+json' });
        return { blob, ext: '.' + format, meshes };
      }
    }
  } finally {
    scene.traverse((x) => {
      const m = x as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
  }
}

// ---------------------------------------------------------------- import

async function textureToVfs(tex: THREE.Texture | null | undefined, name: string): Promise<string | null> {
  const img = tex?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || !img.width) return null;
  try {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) return null;
    const dir = '/Modelle/Texturen';
    const file = vfs.uniqueName(dir, `${name}.png`);
    const path = `${dir}/${file}`;
    await vfs.write(path, blob, { mime: 'image/png' });
    return path;
  } catch {
    return null;
  }
}

async function materialFrom(m: THREE.Material | undefined, cache: Map<THREE.Material, MaterialDef>, baseNameForTex: string): Promise<MaterialDef | null> {
  if (!m) return null;
  const hit = cache.get(m);
  if (hit) return hit;
  const std = m as THREE.MeshStandardMaterial & THREE.MeshPhongMaterial;
  const def = defaultMaterial(m.name || 'Importiert', std.color ? '#' + std.color.getHexString() : '#cccccc');
  if (typeof std.metalness === 'number') def.metalness = std.metalness;
  if (typeof std.roughness === 'number') def.roughness = std.roughness;
  else if (typeof std.shininess === 'number') def.roughness = Math.max(0.05, Math.min(1, 1 - std.shininess / 120));
  if (std.emissive) def.emissive = '#' + std.emissive.getHexString();
  def.opacity = m.opacity ?? 1;
  def.doubleSided = m.side === THREE.DoubleSide;
  if (std.map) {
    const path = await textureToVfs(std.map, `${baseNameForTex}_${def.name}`.replace(/[^\w.-]+/g, '_'));
    if (path) {
      def.texture = { kind: 'image', scale: 1, color2: '#000000', path };
      def.color = '#ffffff';
    }
  }
  cache.set(m, def);
  return def;
}

export interface ImportResult {
  objects: SObject[];
  materials: MaterialDef[];
  triangles: number;
}

export async function importModel(name: string, data: ArrayBuffer): Promise<ImportResult> {
  const ext = name.toLowerCase().slice(name.lastIndexOf('.'));
  let root: THREE.Object3D;
  switch (ext) {
    case '.obj':
      root = new OBJLoader().parse(new TextDecoder().decode(data));
      break;
    case '.stl': {
      const geo = new STLLoader().parse(data);
      root = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
      break;
    }
    case '.ply': {
      const geo = new PLYLoader().parse(data);
      root = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
      break;
    }
    case '.gltf':
    case '.glb': {
      const gltf = await new GLTFLoader().parseAsync(data, '');
      root = gltf.scene;
      break;
    }
    case '.fbx':
      root = new FBXLoader().parse(data, '');
      break;
    default:
      throw new Error(`Format ${ext} wird nicht unterstützt`);
  }
  root.updateMatrixWorld(true);
  // Normalise units: very large imports (FBX in centimetres) are scaled down.
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3()).length();
  const unit = size > 200 ? 0.01 : 1;
  const objects: SObject[] = [];
  const matCache = new Map<THREE.Material, MaterialDef>();
  let triangles = 0;
  const meshes: THREE.Mesh[] = [];
  root.traverse((x) => {
    if ((x as THREE.Mesh).isMesh) meshes.push(x as THREE.Mesh);
  });
  const stem = baseName(name);
  for (const m of meshes) {
    const geo = m.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position');
    if (!pos) continue;
    const matrix = m.matrixWorld.clone().premultiply(new THREE.Matrix4().makeScale(unit, unit, unit));
    let poly = geometryToPoly(geo, matrix);
    triangles += poly.f.length;
    if (poly.f.length < 200_000) poly = trisToQuads(poly);
    const { min, max } = bbox(poly);
    const c: [number, number, number] = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
    poly = transformMesh(poly, (p) => [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const def = await materialFrom(mat, matCache, stem);
    const o = newMeshFrom(m.name || stem, poly, def?.id ?? null);
    o.position = c;
    o.smooth = hasSmoothNormals(geo);
    objects.push(o);
  }
  if (!objects.length) throw new Error('Die Datei enthält keine Meshes');
  // Group multi-mesh imports under an empty.
  if (objects.length > 1) {
    const group: SObject = { id: uid('o'), name: stem, type: 'empty', parent: null, visible: true, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    for (const o of objects) o.parent = group.id;
    objects.unshift(group);
  }
  root.traverse((x) => {
    const mm = x as THREE.Mesh;
    mm.geometry?.dispose?.();
  });
  return { objects, materials: [...new Set(matCache.values())], triangles };
}

function hasSmoothNormals(geo: THREE.BufferGeometry): boolean {
  const n = geo.getAttribute('normal');
  const idx = geo.getIndex();
  if (!n) return false;
  // indexed geometry with shared vertices usually means smooth shading
  if (idx) return true;
  // non-indexed: smooth if normals within triangles differ
  let differ = 0;
  const tris = Math.min(200, n.count / 3);
  for (let t = 0; t < tris; t++) {
    const a = t * 3;
    if (Math.abs(n.getX(a) - n.getX(a + 1)) + Math.abs(n.getY(a) - n.getY(a + 1)) + Math.abs(n.getZ(a) - n.getZ(a + 1)) > 1e-3) differ++;
  }
  return differ > tris * 0.3;
}

export function meshStats(m: PolyMesh | null | undefined): { verts: number; faces: number; tris: number } {
  if (!m) return { verts: 0, faces: 0, tris: 0 };
  let tris = 0;
  for (const f of m.f) tris += Math.max(0, f.length - 2);
  return { verts: m.v.length / 3, faces: m.f.length, tris };
}
