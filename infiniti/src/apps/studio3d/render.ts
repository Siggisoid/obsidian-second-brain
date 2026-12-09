// Final renders: stills and animations from the active scene camera with a
// dedicated offscreen renderer (alpha, supersampling, shadows always on),
// followed by the compositing effects of the document.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createZip } from '../../core/storage/zip';
import { joinPath, vfs } from '../../core/storage/vfs';
import { downloadName } from '../../core/util';
import type { PostEffect, SceneDoc } from './model';
import { studio } from './store';
import type { SceneView } from './view';

export const RENDER_DIR = '/Bilder';
export const VIDEO_DIR = '/Projekte/3D/Renders';

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Session {
  renderer: THREE.WebGLRenderer;
  env: THREE.Texture;
  out: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  ss: number;
  w: number;
  h: number;
  restore: () => void;
}

/** Prepare the scene for final rendering. Call `restore()` when done. */
async function begin(view: SceneView, doc: SceneDoc, maxW = 4096): Promise<Session> {
  const k = Math.min(1, maxW / Math.max(1, doc.render.width));
  const w = Math.max(16, Math.min(4096, Math.round(doc.render.width * k)));
  const h = Math.max(16, Math.min(4096, Math.round(doc.render.height * k)));
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  const maxTex = renderer.capabilities.maxTextureSize;
  const ss = doc.render.samples >= 4 && w * 2 <= maxTex && h * 2 <= maxTex && w * h <= 2_400_000 ? 2 : 1;
  renderer.setPixelRatio(1);
  renderer.setSize(w * ss, h * ss, false);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const prevShading = studio.get().shading;
  if (prevShading !== 'rendered') studio.set({ shading: 'rendered' });
  // let materials and image textures settle in the viewport first
  await nextFrame();
  await nextFrame();
  await sleep(120);
  return {
    renderer,
    env,
    out,
    ctx,
    ss,
    w,
    h,
    restore: () => {
      if (studio.get().shading !== prevShading) studio.set({ shading: prevShading });
      view.setHelpersVisible(true);
      view.requestRender();
      env.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

function sceneCamera(view: SceneView, doc: SceneDoc, aspect: number): THREE.PerspectiveCamera {
  const e = doc.activeCamera ? view.entry(doc.activeCamera) : undefined;
  const cam = new THREE.PerspectiveCamera(45, aspect, 0.05, 2000);
  if (e?.cam && e.obj.camera) {
    e.node.updateWorldMatrix(true, true);
    cam.fov = e.obj.camera.fov;
    cam.near = e.obj.camera.near;
    cam.far = e.obj.camera.far;
    e.cam.getWorldPosition(cam.position);
    e.cam.getWorldQuaternion(cam.quaternion);
  } else {
    const v = view.camera;
    cam.position.copy(v.position);
    cam.quaternion.copy(v.quaternion);
    if ((v as THREE.PerspectiveCamera).isPerspectiveCamera) cam.fov = (v as THREE.PerspectiveCamera).fov;
  }
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  return cam;
}

/** Render the current frame into the session's output canvas. */
function renderInto(view: SceneView, doc: SceneDoc, ses: Session) {
  const scene = view.scene;
  const prevEnv = scene.environment;
  const prevBg = scene.background;
  view.setHelpersVisible(false);
  if (prevEnv) scene.environment = ses.env;
  if (doc.render.transparent) {
    scene.background = null;
    ses.renderer.setClearColor(0x000000, 0);
  } else {
    scene.background = new THREE.Color(doc.world.background);
    ses.renderer.setClearColor(doc.world.background, 1);
  }
  const cam = sceneCamera(view, doc, ses.w / ses.h);
  try {
    ses.renderer.render(scene, cam);
  } finally {
    scene.environment = prevEnv;
    scene.background = prevBg;
    view.setHelpersVisible(true);
  }
  ses.ctx.clearRect(0, 0, ses.w, ses.h);
  ses.ctx.imageSmoothingEnabled = true;
  ses.ctx.imageSmoothingQuality = 'high';
  ses.ctx.drawImage(ses.renderer.domElement, 0, 0, ses.w, ses.h);
  applyCompositing(ses.out, doc.compositing, doc.animation.start);
}

// ---------------------------------------------------------------- compositing

function rand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Apply the enabled post effects in order, in place. */
export function applyCompositing(canvas: HTMLCanvasElement, effects: PostEffect[], seed = 1) {
  const list = effects.filter((e) => e.enabled && (e.type === 'grade' || e.amount > 0));
  if (!list.length) return;
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  for (const fx of list) {
    if (fx.type === 'bloom') {
      // bright pass, blur, add
      const bright = document.createElement('canvas');
      const scale = 0.5;
      bright.width = Math.max(1, Math.round(w * scale));
      bright.height = Math.max(1, Math.round(h * scale));
      const b = bright.getContext('2d', { willReadFrequently: true })!;
      b.drawImage(canvas, 0, 0, bright.width, bright.height);
      const img = b.getImageData(0, 0, bright.width, bright.height);
      const d = img.data;
      const th = Math.max(0, Math.min(1, fx.p1)) * 255;
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        const k = l > th ? (l - th) / Math.max(1, 255 - th) : 0;
        d[i] *= k;
        d[i + 1] *= k;
        d[i + 2] *= k;
      }
      b.putImageData(img, 0, 0);
      const blurred = document.createElement('canvas');
      blurred.width = bright.width;
      blurred.height = bright.height;
      const bl = blurred.getContext('2d')!;
      bl.filter = `blur(${Math.max(1, fx.p2 * scale)}px)`;
      bl.drawImage(bright, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, fx.amount);
      ctx.drawImage(blurred, 0, 0, w, h);
      if (fx.amount > 1) {
        ctx.globalAlpha = Math.min(1, fx.amount - 1);
        ctx.drawImage(blurred, 0, 0, w, h);
      }
      ctx.restore();
      continue;
    }
    if (fx.type === 'vignette') {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) / 2);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${Math.min(1, fx.amount)})`);
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      continue;
    }
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    if (fx.type === 'grade') {
      const contrast = fx.p1;
      const sat = fx.p2;
      const temp = fx.p3;
      for (let i = 0; i < d.length; i += 4) {
        let r = d[i] / 255;
        let g = d[i + 1] / 255;
        let bb = d[i + 2] / 255;
        r = (r - 0.5) * contrast + 0.5;
        g = (g - 0.5) * contrast + 0.5;
        bb = (bb - 0.5) * contrast + 0.5;
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * bb;
        r = l + (r - l) * sat + temp * 0.08;
        g = l + (g - l) * sat;
        bb = l + (bb - l) * sat - temp * 0.08;
        d[i] = r * 255;
        d[i + 1] = g * 255;
        d[i + 2] = bb * 255;
      }
    } else if (fx.type === 'grain') {
      const rnd = rand(seed * 7919 + 13);
      const a = fx.amount * 90;
      for (let i = 0; i < d.length; i += 4) {
        const n = (rnd() - 0.5) * a;
        d[i] += n;
        d[i + 1] += n;
        d[i + 2] += n;
      }
    } else if (fx.type === 'sharpen') {
      const src = new Uint8ClampedArray(d);
      const k = fx.amount;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const o = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) {
            const lap = 4 * src[o + c] - src[o + c - 4] - src[o + c + 4] - src[o + c - w * 4] - src[o + c + w * 4];
            d[o + c] = src[o + c] + lap * k;
          }
        }
      }
    } else if (fx.type === 'chromatic') {
      const src = new Uint8ClampedArray(d);
      const maxShift = fx.amount * Math.max(w, h) * 0.006;
      const cx = w / 2;
      const cy = h / 2;
      const rmax = Math.hypot(cx, cy);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const r = Math.hypot(dx, dy) / rmax;
          const s = (maxShift * r) / (Math.hypot(dx, dy) || 1);
          const rx = Math.round(x + dx * s);
          const ry = Math.round(y + dy * s);
          const bx = Math.round(x - dx * s);
          const by = Math.round(y - dy * s);
          const o = (y * w + x) * 4;
          if (rx >= 0 && rx < w && ry >= 0 && ry < h) d[o] = src[(ry * w + rx) * 4];
          if (bx >= 0 && bx < w && by >= 0 && by < h) d[o + 2] = src[(by * w + bx) * 4 + 2];
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }
}

// ---------------------------------------------------------------- public API

export interface StillResult {
  path: string;
  blob: Blob;
  width: number;
  height: number;
  ms: number;
}

/** Render the current frame to a PNG in /Bilder. */
export async function renderStill(view: SceneView): Promise<StillResult> {
  const t0 = performance.now();
  const doc = studio.get().doc;
  const ses = await begin(view, doc);
  try {
    renderInto(view, doc, ses);
    const blob = await new Promise<Blob | null>((r) => ses.out.toBlob(r, 'image/png'));
    if (!blob) throw new Error('Das Bild konnte nicht erzeugt werden.');
    const name = vfs.uniqueName(RENDER_DIR, downloadName(`${doc.name || 'Szene'} Render`, '.png'));
    const path = joinPath(RENDER_DIR, name);
    await vfs.write(path, blob, { mime: 'image/png', meta: { app: 'studio3d', width: ses.w, height: ses.h } });
    return { path, blob, width: ses.w, height: ses.h, ms: performance.now() - t0 };
  } finally {
    ses.restore();
  }
}

/** Small render with compositing for the compositing panel (not saved). */
export async function renderPreview(view: SceneView, maxW = 640): Promise<string> {
  const doc = studio.get().doc;
  const ses = await begin(view, doc, maxW);
  try {
    renderInto(view, doc, ses);
    return ses.out.toDataURL('image/png');
  } finally {
    ses.restore();
  }
}

export type AnimFormat = 'webm' | 'png-zip';

export function webmSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].some((t) => MediaRecorder.isTypeSupported(t));
}

/**
 * Render the frame range. WebM is recorded in real time (each frame is held
 * for 1/fps seconds), so slow scenes take at least the clip length. A PNG
 * sequence in a ZIP has exact frames at any speed.
 */
export async function renderAnimation(
  view: SceneView,
  format: AnimFormat,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ path: string; blob: Blob; frames: number }> {
  const s0 = studio.get();
  const doc = s0.doc;
  const { start, end, fps } = doc.animation;
  const total = Math.max(1, end - start + 1);
  const ses = await begin(view, doc);
  const prevFrame = s0.frame;
  studio.set({ playing: false });
  try {
    if (format === 'png-zip') {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (let i = 0; i < total; i++) {
        if (signal.aborted) throw new DOMException('Abgebrochen', 'AbortError');
        studio.set({ frame: start + i });
        renderInto(view, studio.get().doc, ses);
        const blob = await new Promise<Blob | null>((r) => ses.out.toBlob(r, 'image/png'));
        if (!blob) throw new Error('Bild konnte nicht erzeugt werden.');
        entries.push({ name: `frame_${String(start + i).padStart(4, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
        onProgress(i + 1, total);
        await nextFrame();
      }
      const zip = createZip(entries);
      const name = vfs.uniqueName(VIDEO_DIR, downloadName(`${doc.name || 'Szene'} Frames`, '.zip'));
      const path = joinPath(VIDEO_DIR, name);
      await vfs.write(path, zip, { mime: 'application/zip', meta: { app: 'studio3d', frames: total } });
      return { path, blob: zip, frames: total };
    }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) throw new Error('Dieser Browser kann kein WebM-Video aufnehmen. Nutze die PNG-Sequenz.');
    const stream = ses.out.captureStream(0);
    const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(16_000_000, ses.w * ses.h * fps * 0.12) });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.start(250);
    const frameMs = 1000 / fps;
    let t = performance.now();
    for (let i = 0; i < total; i++) {
      if (signal.aborted) {
        rec.stop();
        await stopped;
        throw new DOMException('Abgebrochen', 'AbortError');
      }
      studio.set({ frame: start + i });
      renderInto(view, studio.get().doc, ses);
      track.requestFrame?.();
      onProgress(i + 1, total);
      t += frameMs;
      const wait = t - performance.now();
      if (wait > 0) await sleep(wait);
      else await nextFrame();
    }
    await sleep(frameMs);
    rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const name = vfs.uniqueName(VIDEO_DIR, downloadName(`${doc.name || 'Szene'} Animation`, '.webm'));
    const path = joinPath(VIDEO_DIR, name);
    await vfs.write(path, blob, { mime: 'video/webm', meta: { app: 'studio3d', frames: total, fps } });
    return { path, blob, frames: total };
  } finally {
    studio.set({ frame: prevFrame });
    ses.restore();
  }
}
