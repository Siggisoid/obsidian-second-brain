// Builds three.js materials from MaterialDefs (with procedural, image and
// node-compiled textures) and caches them per definition object.
import * as THREE from 'three';
import { vfs } from '../../core/storage/vfs';
import type { MaterialDef } from './model';
import { compileShaderGraph } from './shaderNodes';
import { pixelsToCanvas, procTexturePixels } from './textures';

export type ShadingMode = 'solid' | 'wire' | 'material' | 'rendered';

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

export class MaterialCache {
  private full = new Map<string, { def: MaterialDef; mat: THREE.Material; textures: THREE.Texture[] }>();
  private solid = new Map<string, { def: MaterialDef; mat: THREE.MeshStandardMaterial }>();
  private fallback = new THREE.MeshStandardMaterial({ color: 0x9aa4c8, roughness: 0.6 });
  private wire = new THREE.MeshBasicMaterial({ color: 0x9fb4ff, wireframe: true, transparent: true, opacity: 0.85 });
  constructor(private onUpdate: () => void) {}

  get(def: MaterialDef | undefined, shading: ShadingMode): THREE.Material {
    if (shading === 'wire') return this.wire;
    if (!def) return this.fallback;
    if (shading === 'solid') {
      const hit = this.solid.get(def.id);
      if (hit && hit.def === def) return hit.mat;
      hit?.mat.dispose();
      const mat = new THREE.MeshStandardMaterial({ color: def.color, roughness: Math.max(0.35, def.roughness), metalness: def.metalness * 0.5, side: def.doubleSided ? THREE.DoubleSide : THREE.FrontSide });
      this.solid.set(def.id, { def, mat });
      return mat;
    }
    const hit = this.full.get(def.id);
    if (hit && hit.def === def) return hit.mat;
    if (hit) this.disposeEntry(hit);
    const entry = this.build(def);
    this.full.set(def.id, entry);
    return entry.mat;
  }

  private build(def: MaterialDef): { def: MaterialDef; mat: THREE.Material; textures: THREE.Texture[] } {
    const physical = def.transmission > 0 || def.ior !== 1.45;
    const params: THREE.MeshPhysicalMaterialParameters = {
      color: def.color,
      metalness: def.metalness,
      roughness: def.roughness,
      emissive: def.emissive,
      emissiveIntensity: def.emissiveIntensity,
      opacity: def.opacity,
      transparent: def.opacity < 1,
      side: def.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    };
    const mat = physical ? new THREE.MeshPhysicalMaterial({ ...params, transmission: def.transmission, ior: def.ior, thickness: 0.5 }) : new THREE.MeshStandardMaterial(params);
    const textures: THREE.Texture[] = [];
    if (def.nodes) {
      const out = compileShaderGraph(def.nodes, 256);
      mat.color.set(out.color);
      mat.roughness = out.roughness;
      mat.metalness = out.metalness;
      mat.emissive.set(out.emissive);
      mat.emissiveIntensity = out.emissiveStrength;
      mat.opacity = out.alpha;
      mat.transparent = out.alpha < 1 || !!out.alphaMap;
      if (out.colorMap) {
        const t = canvasTexture(out.colorMap, true);
        mat.map = t;
        mat.color.set('#ffffff');
        textures.push(t);
      }
      if (out.roughMetalMap) {
        const t = canvasTexture(out.roughMetalMap, false);
        mat.roughnessMap = t;
        mat.metalnessMap = t;
        mat.roughness = 1;
        mat.metalness = 1;
        textures.push(t);
      }
      if (out.emissiveMap) {
        const t = canvasTexture(out.emissiveMap, true);
        mat.emissiveMap = t;
        mat.emissive.set('#ffffff');
        textures.push(t);
      }
      if (out.alphaMap) {
        const t = canvasTexture(out.alphaMap, false);
        mat.alphaMap = t;
        textures.push(t);
      }
      if (out.bumpMap) {
        const t = canvasTexture(out.bumpMap, false);
        mat.bumpMap = t;
        mat.bumpScale = out.bumpScale;
        textures.push(t);
      }
      for (const name of out.imagePaths) this.loadImageInto(name, mat, textures);
    } else if (def.texture) {
      const tx = def.texture;
      if (tx.kind === 'image') {
        if (tx.path) this.loadImageInto(tx.path, mat, textures, tx.scale);
      } else {
        const t = canvasTexture(pixelsToCanvas(256, procTexturePixels(tx.kind, tx.scale, def.color, tx.color2, 256)), true);
        mat.map = t;
        mat.color.set('#ffffff');
        textures.push(t);
      }
    }
    return { def, mat, textures };
  }

  private loadImageInto(path: string, mat: THREE.MeshStandardMaterial, textures: THREE.Texture[], repeat = 1) {
    const tex = new THREE.Texture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.repeat.set(repeat, repeat);
    textures.push(tex);
    mat.map = tex;
    mat.color.set('#ffffff');
    void loadVfsImage(path)
      .then((img) => {
        tex.image = img;
        tex.needsUpdate = true;
        mat.needsUpdate = true;
        this.onUpdate();
      })
      .catch(() => {
        mat.map = null;
        mat.needsUpdate = true;
        this.onUpdate();
      });
  }

  private disposeEntry(e: { mat: THREE.Material; textures: THREE.Texture[] }) {
    e.mat.dispose();
    for (const t of e.textures) t.dispose();
  }

  /** Drop entries for materials no longer in the document. */
  prune(ids: Set<string>) {
    for (const [id, e] of this.full) if (!ids.has(id)) (this.disposeEntry(e), this.full.delete(id));
    for (const [id, e] of this.solid) if (!ids.has(id)) (e.mat.dispose(), this.solid.delete(id));
  }

  dispose() {
    for (const e of this.full.values()) this.disposeEntry(e);
    for (const e of this.solid.values()) e.mat.dispose();
    this.full.clear();
    this.solid.clear();
    this.fallback.dispose();
    this.wire.dispose();
  }
}

const imageCache = new Map<string, Promise<HTMLImageElement | ImageBitmap>>();

export function loadVfsImage(path: string): Promise<HTMLImageElement | ImageBitmap> {
  let p = imageCache.get(path);
  if (!p) {
    p = vfs.readBlob(path).then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }).catch(() => blobToImage(blob)));
    imageCache.set(path, p);
    p.catch(() => imageCache.delete(path));
  }
  return p;
}

function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Bild konnte nicht geladen werden'));
    };
    img.src = url;
  });
}
