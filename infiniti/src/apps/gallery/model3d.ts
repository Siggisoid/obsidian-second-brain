// Loading 3D models from the VFS with three.js loaders, plus cached
// thumbnails rendered on a single shared offscreen renderer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { vfs, type VNode } from '../../core/storage/vfs';
import { extOf } from '../../core/util';

export const MODEL_EXTS = ['.glb', '.gltf', '.obj', '.stl', '.ply'];

function defaultMaterial(vertexColors = false) {
  return new THREE.MeshStandardMaterial({ color: vertexColors ? 0xffffff : 0x8fb4ff, metalness: 0.25, roughness: 0.42, vertexColors, side: THREE.DoubleSide });
}

/** Load a model file from the VFS into a three.js object (centered at origin). */
export async function loadModel(path: string): Promise<THREE.Object3D> {
  const ext = extOf(path);
  const buf = await vfs.readBuffer(path);
  let obj: THREE.Object3D;
  if (ext === '.obj') {
    obj = new OBJLoader().parse(new TextDecoder().decode(buf));
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
        const old = m.material;
        m.material = defaultMaterial(!!m.geometry.attributes.color);
        (Array.isArray(old) ? old : [old]).forEach((x) => x.dispose());
      }
    });
  } else if (ext === '.stl') {
    const geo = new STLLoader().parse(buf);
    geo.computeVertexNormals();
    obj = new THREE.Mesh(geo, defaultMaterial(!!geo.attributes.color));
  } else if (ext === '.ply') {
    const geo = new PLYLoader().parse(buf);
    if (!geo.index && !geo.attributes.normal && geo.attributes.position.count % 3 !== 0) {
      obj = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.01, vertexColors: !!geo.attributes.color, color: geo.attributes.color ? 0xffffff : 0x8fb4ff }));
    } else {
      if (!geo.attributes.normal) geo.computeVertexNormals();
      obj = new THREE.Mesh(geo, defaultMaterial(!!geo.attributes.color));
    }
  } else if (ext === '.glb' || ext === '.gltf') {
    const gltf = await new GLTFLoader().parseAsync(ext === '.gltf' ? new TextDecoder().decode(buf) : buf, '');
    obj = gltf.scene;
  } else {
    throw new Error(`Format ${ext} wird nicht unterstützt`);
  }
  const group = new THREE.Group();
  group.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  if (!box.isEmpty()) {
    const center = box.getCenter(new THREE.Vector3());
    obj.position.sub(center);
  }
  return group;
}

export function modelStats(obj: THREE.Object3D): { vertices: number; triangles: number; meshes: number } {
  let vertices = 0;
  let triangles = 0;
  let meshes = 0;
  obj.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g?.attributes?.position) return;
    meshes++;
    vertices += g.attributes.position.count;
    triangles += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  });
  return { vertices, triangles: Math.round(triangles), meshes };
}

export function disposeObject(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v && typeof v === 'object' && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      mat.dispose();
    }
  });
}

/** Place a camera so the whole object is visible. */
export function frameObject(cam: THREE.PerspectiveCamera, obj: THREE.Object3D, target = new THREE.Vector3()) {
  const box = new THREE.Box3().setFromObject(obj);
  const sphere = box.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 1) : box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 1e-3);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 1.08;
  target.copy(sphere.center);
  cam.position.copy(sphere.center).add(new THREE.Vector3(0.9, 0.55, 1).normalize().multiplyScalar(dist));
  cam.near = Math.max(dist / 1000, 1e-4);
  cam.far = dist * 100;
  cam.updateProjectionMatrix();
  cam.lookAt(sphere.center);
  return target;
}

export function addStudioLights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a1440, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9b6bff, 1.4);
  rim.position.set(-4, 2, -3);
  scene.add(rim);
}

// ---- thumbnails ---------------------------------------------------------------

const THUMB = 256;
let renderer: THREE.WebGLRenderer | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();
const memory = new Map<string, string>();
const failed = new Set<string>();

function getRenderer(): THREE.WebGLRenderer | null {
  if (renderer) return renderer;
  try {
    const c = document.createElement('canvas');
    renderer = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMB, THUMB, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch {
    renderer = null;
  }
  return renderer;
}

function scheduleDispose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = null;
  }, 30_000);
}

async function renderThumb(path: string): Promise<string | null> {
  const r = getRenderer();
  if (!r) return null;
  const obj = await loadModel(path);
  const scene = new THREE.Scene();
  addStudioLights(scene);
  scene.add(obj);
  const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  frameObject(cam, obj);
  r.setClearColor(0x000000, 0);
  r.render(scene, cam);
  const url = r.domElement.toDataURL('image/webp', 0.85);
  disposeObject(obj);
  scheduleDispose();
  return url.startsWith('data:image/webp') ? url : r.domElement.toDataURL('image/png');
}

/**
 * Thumbnail for a model: cached in memory and in the file's metadata
 * (meta.thumb + meta.thumbFor = modified time), rendered one at a time.
 */
export function modelThumb(path: string, n: VNode): Promise<string | null> {
  const key = `${n.id}:${n.modified}`;
  const meta = n.meta as { thumb?: string; thumbFor?: number } | undefined;
  if (meta?.thumb && meta.thumbFor === n.modified) return Promise.resolve(meta.thumb);
  const hit = memory.get(key);
  if (hit) return Promise.resolve(hit);
  if (failed.has(key) || n.size > 60 * 1024 * 1024) return Promise.resolve(null);
  const job = queue.then(async () => {
    if (memory.has(key)) return memory.get(key)!;
    try {
      const url = await renderThumb(path);
      if (!url) {
        failed.add(key);
        return null;
      }
      memory.set(key, url);
      if (vfs.resolve(path)?.modified === n.modified) await vfs.setMeta(path, { thumb: url, thumbFor: n.modified });
      return url;
    } catch {
      failed.add(key);
      return null;
    }
  });
  queue = job.catch(() => null);
  return job;
}
