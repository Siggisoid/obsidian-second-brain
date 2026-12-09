// Pure helpers for the Galerie app: media classification, grouping, search,
// image adjustments and output naming. No DOM, VFS or three.js access here so
// everything stays unit-testable.
import { extOf } from '../../core/util';

export type MediaKind = 'image' | 'video' | 'model';
export type MediaFilter = 'all' | MediaKind;
export type GroupMode = 'folder' | 'month';

export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.avif'];
export const VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.m4v'];
export const MODEL_EXTS = ['.glb', '.gltf', '.obj', '.stl', '.ply'];
/** Extensions the gallery claims as the default app (no other app opens these). */
export const GALLERY_FILE_TYPES = [...IMAGE_EXTS, '.mp4', '.mov', '.m4v'];
/** Folder where imported audio/video recordings live: .webm there is audio. */
const AUDIO_DIRS = ['/Musik'];

export interface MediaLike {
  name: string;
  mime: string;
  path: string;
  modified: number;
  created: number;
  size: number;
  tags?: string[];
}

/** Kind of a media file, or null if the gallery does not show it. */
export function mediaKind(n: Pick<MediaLike, 'name' | 'mime' | 'path'>): MediaKind | null {
  const ext = extOf(n.name);
  if (IMAGE_EXTS.includes(ext)) return 'image';
  if (MODEL_EXTS.includes(ext)) return 'model';
  if (VIDEO_EXTS.includes(ext)) {
    // WebM is used for both video and audio-only recordings.
    if (ext === '.webm') {
      if (n.mime.startsWith('audio/')) return null;
      if (AUDIO_DIRS.some((d) => n.path === d || n.path.startsWith(d + '/'))) return null;
    }
    return 'video';
  }
  if (n.mime.startsWith('image/') && n.mime !== 'image/x-icon') return 'image';
  if (n.mime.startsWith('video/')) return 'video';
  return null;
}

/** Hidden or trashed paths are never shown. */
export function isVisiblePath(path: string, trashPath = '/Papierkorb'): boolean {
  if (path === trashPath || path.startsWith(trashPath + '/')) return false;
  return !path.split('/').some((p) => p.startsWith('.'));
}

export function matchesFilter(kind: MediaKind, filter: MediaFilter): boolean {
  return filter === 'all' || filter === kind;
}

/** Case-insensitive search over name, folder and tags; all words must match. */
export function matchesQuery(n: MediaLike, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${n.path} ${(n.tags ?? []).join(' ')}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function monthLabel(t: number): string {
  const d = new Date(t);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i <= 0 ? '/' : path.slice(0, i);
}

export interface MediaGroup<T extends MediaLike> {
  key: string;
  label: string;
  items: T[];
}

/**
 * Group media by folder (alphabetical, newest first inside) or by month of the
 * last change (newest month first).
 */
export function groupMedia<T extends MediaLike>(items: T[], mode: GroupMode): MediaGroup<T>[] {
  const map = new Map<string, MediaGroup<T>>();
  const sorted = [...items].sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name, 'de'));
  for (const it of sorted) {
    let key: string;
    let label: string;
    if (mode === 'folder') {
      key = folderOf(it.path);
      label = key === '/' ? 'Hauptordner' : key.slice(1).replace(/\//g, ' / ');
    } else {
      const d = new Date(it.modified);
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      label = monthLabel(it.modified);
    }
    let g = map.get(key);
    if (!g) map.set(key, (g = { key, label, items: [] }));
    g.items.push(it);
  }
  const groups = [...map.values()];
  if (mode === 'folder') groups.sort((a, b) => a.key.localeCompare(b.key, 'de', { numeric: true }));
  else groups.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  return groups;
}

// ---- adjustments ---------------------------------------------------------------

export interface Adjust {
  /** Quarter turns clockwise, 0..3. */
  rotate: number;
  flipH: boolean;
  flipV: boolean;
  /** 1 = unchanged. Range 0..2. */
  brightness: number;
  contrast: number;
  saturation: number;
}

export const NO_ADJUST: Adjust = { rotate: 0, flipH: false, flipV: false, brightness: 1, contrast: 1, saturation: 1 };

export function isIdentity(a: Adjust): boolean {
  return (
    a.rotate % 4 === 0 &&
    !a.flipH &&
    !a.flipV &&
    Math.abs(a.brightness - 1) < 1e-3 &&
    Math.abs(a.contrast - 1) < 1e-3 &&
    Math.abs(a.saturation - 1) < 1e-3
  );
}

export function rotateBy(a: Adjust, quarterTurns: number): Adjust {
  return { ...a, rotate: (((a.rotate + quarterTurns) % 4) + 4) % 4 };
}

/** CSS filter for the live preview; matches applyAdjustPixels exactly. */
export function cssFilter(a: Adjust): string {
  return `brightness(${a.brightness}) contrast(${a.contrast}) saturate(${a.saturation})`;
}

/** CSS transform for the live preview (rotation and mirroring). */
export function cssTransform(a: Adjust): string {
  return `rotate(${a.rotate * 90}deg) scale(${a.flipH ? -1 : 1}, ${a.flipV ? -1 : 1})`;
}

/** Output size after rotation. */
export function outputSize(w: number, h: number, rotate: number): { w: number; h: number } {
  return rotate % 2 === 1 ? { w: h, h: w } : { w, h };
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/**
 * Apply brightness, contrast and saturation to RGBA pixels in place, in the
 * same order and with the same formulas as the CSS filter functions
 * brightness(), contrast() and saturate() (Filter Effects spec).
 */
export function applyAdjustPixels(data: Uint8ClampedArray | Uint8Array, a: Pick<Adjust, 'brightness' | 'contrast' | 'saturation'>) {
  const b = a.brightness;
  const c = a.contrast;
  const s = a.saturation;
  const intercept = 128 * (1 - c);
  // saturate() matrix
  const rr = 0.213 + 0.787 * s;
  const rg = 0.715 - 0.715 * s;
  const rb = 0.072 - 0.072 * s;
  const gr = 0.213 - 0.213 * s;
  const gg = 0.715 + 0.285 * s;
  const gb = 0.072 - 0.072 * s;
  const br = 0.213 - 0.213 * s;
  const bg = 0.715 - 0.715 * s;
  const bb = 0.072 + 0.928 * s;
  for (let i = 0; i < data.length; i += 4) {
    let r = clamp255(data[i] * b);
    let g = clamp255(data[i + 1] * b);
    let bl = clamp255(data[i + 2] * b);
    r = clamp255(r * c + intercept);
    g = clamp255(g * c + intercept);
    bl = clamp255(bl * c + intercept);
    data[i] = clamp255(r * rr + g * rg + bl * rb);
    data[i + 1] = clamp255(r * gr + g * gg + bl * gb);
    data[i + 2] = clamp255(r * br + g * bg + bl * bb);
  }
}

/** Format and file extension for saving an edited copy. */
export function editedFormat(name: string): { ext: string; mime: string; quality?: number } {
  const ext = extOf(name);
  if (ext === '.jpg' || ext === '.jpeg') return { ext, mime: 'image/jpeg', quality: 0.92 };
  if (ext === '.webp') return { ext, mime: 'image/webp', quality: 0.92 };
  return { ext: '.png', mime: 'image/png' };
}

/** "Foto.jpg" -> "Foto (bearbeitet).jpg" (uniqueness is handled by the VFS). */
export function editedName(name: string, ext: string): string {
  const e = extOf(name);
  const base = (e ? name.slice(0, -e.length) : name).replace(/ \(bearbeitet(?: \d+)?\)$/, '');
  return `${base} (bearbeitet)${ext}`;
}

/** Keep the extension when the user renames a file without typing one. */
export function renameWithExt(oldName: string, input: string): string {
  const t = input.trim();
  const ext = extOf(oldName);
  if (!ext || extOf(t) || !t) return t;
  return t + ext;
}

// ---- zoom -------------------------------------------------------------------------

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 16;

export interface View {
  zoom: number;
  x: number;
  y: number;
}

/** Zoom around a point (relative to the stage centre) keeping it fixed on screen. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
  const k = zoom / v.zoom;
  return { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** Swipe direction from a horizontal drag, or 0 if it is not a swipe. */
export function swipeDir(dx: number, dy: number, dt: number, minDist = 70): -1 | 0 | 1 {
  if (Math.abs(dx) < minDist || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  if (dt > 900 && Math.abs(dx) < minDist * 2.5) return 0;
  return dx < 0 ? 1 : -1;
}
