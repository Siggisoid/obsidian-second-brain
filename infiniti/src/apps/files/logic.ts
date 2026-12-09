// Pure helpers for the Files app: sorting, type labels, icons, selection.
// No DOM or VFS access here so it stays unit-testable.
import type { VNode } from '../../core/storage/vfs';
import { extOf } from '../../core/util';

export type SortKey = 'name' | 'modified' | 'size' | 'type';
export type SortDir = 'asc' | 'desc';

export type FileKind = 'dir' | 'image' | 'audio' | 'video' | 'text' | 'model' | 'archive' | 'project' | 'other';

const KIND_BY_EXT: Record<string, FileKind> = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.bmp': 'image',
  '.avif': 'image',
  '.wav': 'audio',
  '.mp3': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio',
  '.flac': 'audio',
  '.mid': 'audio',
  '.midi': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.txt': 'text',
  '.md': 'text',
  '.json': 'text',
  '.csv': 'text',
  '.html': 'text',
  '.htm': 'text',
  '.xml': 'text',
  '.log': 'text',
  '.obj': 'model',
  '.stl': 'model',
  '.ply': 'model',
  '.gltf': 'model',
  '.glb': 'model',
  '.fbx': 'model',
  '.zip': 'archive',
  '.i3d': 'project',
  '.imusic': 'project',
  '.idraw': 'project',
  '.idraw3d': 'project',
  '.iair3d': 'project',
  '.icontrol': 'project',
  '.iinst': 'project',
  '.isketch': 'project',
  '.idj': 'project',
  '.iproj': 'project',
};

export function kindOf(n: Pick<VNode, 'kind' | 'name' | 'mime'>): FileKind {
  if (n.kind === 'dir') return 'dir';
  const k = KIND_BY_EXT[extOf(n.name)];
  if (k) return k;
  if (n.mime.startsWith('image/')) return 'image';
  if (n.mime.startsWith('audio/')) return 'audio';
  if (n.mime.startsWith('video/')) return 'video';
  if (n.mime.startsWith('text/')) return 'text';
  return 'other';
}

const ICON: Record<FileKind, string> = {
  dir: 'folder',
  image: 'image',
  audio: 'music',
  video: 'video',
  text: 'note',
  model: 'cube',
  archive: 'archive',
  project: 'layers',
  other: 'file',
};

const SPECIAL_DIR_ICON: Record<string, string> = {
  Dokumente: 'file',
  Bilder: 'image',
  Musik: 'music',
  Modelle: 'cube',
  Notizen: 'note',
  Projekte: 'layers',
  Downloads: 'download',
  Papierkorb: 'trash',
};

export function iconFor(n: Pick<VNode, 'kind' | 'name' | 'mime'>, atRoot = false): string {
  if (n.kind === 'dir' && atRoot && SPECIAL_DIR_ICON[n.name]) return SPECIAL_DIR_ICON[n.name];
  return ICON[kindOf(n)];
}

/** Accent colour per kind, used for icon tint. */
export const KIND_COLOR: Record<FileKind, string> = {
  dir: '#60a5fa',
  image: '#c084fc',
  audio: '#f472b6',
  video: '#fb7185',
  text: '#fbbf24',
  model: '#22d3ee',
  archive: '#a3a3a3',
  project: '#34d399',
  other: '#94a3b8',
};

const LABEL_BY_EXT: Record<string, string> = {
  '.md': 'Markdown-Text',
  '.txt': 'Textdatei',
  '.json': 'JSON-Datei',
  '.csv': 'CSV-Tabelle',
  '.html': 'HTML-Datei',
  '.svg': 'SVG-Grafik',
  '.png': 'PNG-Bild',
  '.jpg': 'JPEG-Bild',
  '.jpeg': 'JPEG-Bild',
  '.gif': 'GIF-Bild',
  '.webp': 'WebP-Bild',
  '.wav': 'WAV-Audio',
  '.mp3': 'MP3-Audio',
  '.ogg': 'OGG-Audio',
  '.m4a': 'M4A-Audio',
  '.mid': 'MIDI-Datei',
  '.midi': 'MIDI-Datei',
  '.mp4': 'MP4-Video',
  '.webm': 'WebM-Video',
  '.mov': 'QuickTime-Video',
  '.obj': 'OBJ-Modell',
  '.stl': 'STL-Modell',
  '.ply': 'PLY-Modell',
  '.gltf': 'glTF-Modell',
  '.glb': 'GLB-Modell',
  '.fbx': 'FBX-Modell',
  '.zip': 'ZIP-Archiv',
  '.pdf': 'PDF-Dokument',
  '.i3d': '3D-Studio-Projekt',
  '.imusic': 'Music-Studio-Projekt',
  '.iinst': 'Instrument',
  '.idraw': 'AIR-Draw-Zeichnung',
  '.idraw3d': 'AIR-Draw-3D-Zeichnung',
  '.iair3d': 'AIR-3D-Szene',
  '.icontrol': 'AIR-Control-Layout',
  '.isketch': 'Skizze',
  '.idj': 'AIR-DJ-Set',
};

export function typeLabel(n: Pick<VNode, 'kind' | 'name' | 'mime'>): string {
  if (n.kind === 'dir') return 'Ordner';
  const ext = extOf(n.name);
  return LABEL_BY_EXT[ext] ?? (ext ? `${ext.slice(1).toUpperCase()}-Datei` : 'Datei');
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Sort with folders first; ties fall back to the name. */
export function sortNodes<T extends Pick<VNode, 'kind' | 'name' | 'mime' | 'modified' | 'size'>>(nodes: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...nodes].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    let c = 0;
    if (key === 'modified') c = a.modified - b.modified;
    else if (key === 'size') c = a.size - b.size;
    else if (key === 'type') c = collator.compare(typeLabel(a), typeLabel(b));
    if (c === 0) c = collator.compare(a.name, b.name);
    return c * sign;
  });
}

/** Range selection between anchor and target index (inclusive) in display order. */
export function rangeSelect(order: string[], anchor: string | null, target: string): string[] {
  const t = order.indexOf(target);
  const a = anchor ? order.indexOf(anchor) : -1;
  if (t < 0) return [];
  if (a < 0) return [target];
  const [lo, hi] = a < t ? [a, t] : [t, a];
  return order.slice(lo, hi + 1);
}

/** Parse a comma or space separated tag list into clean, unique, lowercase tags. */
export function parseTags(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.split(/[,;\n]+/)) {
    const t = raw.trim().replace(/^#/, '').toLowerCase().slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 30);
}

/** True if `path` is `dir` itself or lies inside it. */
export function isInsidePath(path: string, dir: string): boolean {
  if (dir === '/') return true;
  return path === dir || path.startsWith(dir.endsWith('/') ? dir : dir + '/');
}

/** Compute breadcrumb segments for a path. */
export function crumbs(path: string): { name: string; path: string }[] {
  const parts = path.split('/').filter(Boolean);
  const out = [{ name: 'Start', path: '/' }];
  let acc = '';
  for (const p of parts) {
    acc += '/' + p;
    out.push({ name: p, path: acc });
  }
  return out;
}
