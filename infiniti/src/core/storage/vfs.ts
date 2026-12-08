// INFINITI virtual file system: folders and files stored locally in IndexedDB.
// Metadata is mirrored in memory for fast listing and search; file contents are
// stored as ArrayBuffers (portable across browsers) and loaded on demand.
import { useEffect, useState } from 'react';
import { bus, EV } from '../bus';
import { createStore, useStore } from '../store';
import { extOf, uid } from '../util';
import { openDB, reqToPromise, txDone } from './idb';

export type NodeKind = 'dir' | 'file';

export interface VNode {
  id: string;
  parent: string | null;
  name: string;
  kind: NodeKind;
  mime: string;
  size: number;
  created: number;
  modified: number;
  tags: string[];
  meta?: Record<string, unknown>;
  trashedFrom?: string;
  trashedAt?: number;
}

export interface VfsChange {
  type: 'create' | 'write' | 'rename' | 'move' | 'delete' | 'trash' | 'restore' | 'meta' | 'reset';
  path: string;
  oldPath?: string;
}

interface StoredBlob {
  type: string;
  data: ArrayBuffer;
}

export const ROOT_ID = 'root';
export const TRASH_PATH = '/Papierkorb';
export const DEFAULT_DIRS = [
  '/Dokumente',
  '/Bilder',
  '/Musik',
  '/Modelle',
  '/Notizen',
  '/Projekte',
  '/Downloads',
  TRASH_PATH,
];

const MIME: Record<string, string> = {
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.obj': 'model/obj',
  '.stl': 'model/stl',
  '.ply': 'model/ply',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.fbx': 'model/fbx',
  '.zip': 'application/zip',
};

export function mimeFor(name: string, fallback = 'application/octet-stream'): string {
  return MIME[extOf(name)] ?? fallback;
}

export function isTextMime(mime: string): boolean {
  return mime.startsWith('text/') || mime.includes('json') || mime === 'model/obj' || mime === 'image/svg+xml';
}

export function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

export function joinPath(dir: string, name: string): string {
  return (dir.endsWith('/') ? dir : dir + '/') + name;
}

export function dirname(path: string): string {
  const parts = splitPath(path);
  parts.pop();
  return '/' + parts.join('/');
}

export function basename(path: string): string {
  const parts = splitPath(path);
  return parts[parts.length - 1] ?? '';
}

export function validateName(name: string): string | null {
  if (!name || !name.trim()) return 'Name darf nicht leer sein';
  if (name.includes('/') || name.includes('\\')) return 'Name darf keine Schraegstriche enthalten';
  if (name === '.' || name === '..') return 'Ungueltiger Name';
  if (name.length > 200) return 'Name ist zu lang (max. 200 Zeichen)';
  return null;
}

/** Version counter so React views can re-render on any file system change. */
export const vfsVersion = createStore({ v: 0, persistent: true, ready: false });

class VirtualFS {
  private nodes = new Map<string, VNode>();
  private kids = new Map<string, Set<string>>();
  private db: IDBDatabase | null = null;
  private mem = new Map<string, StoredBlob>();
  private readyP: Promise<void> | null = null;
  persistent = false;

  ready(): Promise<void> {
    if (!this.readyP) this.readyP = this.init();
    return this.readyP;
  }

  private async init() {
    try {
      this.db = await openDB('infiniti-vfs', 1, (db) => {
        if (!db.objectStoreNames.contains('nodes')) db.createObjectStore('nodes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      });
      const tx = this.db.transaction('nodes', 'readonly');
      const all = (await reqToPromise(tx.objectStore('nodes').getAll())) as VNode[];
      for (const n of all) this.index(n);
      this.persistent = true;
    } catch (err) {
      console.warn('[vfs] IndexedDB nicht verfuegbar, Dateien bleiben nur bis zum Schliessen erhalten', err);
      this.db = null;
      this.persistent = false;
    }
    if (!this.nodes.has(ROOT_ID)) {
      const now = Date.now();
      await this.saveNode({
        id: ROOT_ID,
        parent: null,
        name: '',
        kind: 'dir',
        mime: 'inode/directory',
        size: 0,
        created: now,
        modified: now,
        tags: [],
      });
    }
    for (const d of DEFAULT_DIRS) await this.mkdir(d, true);
    vfsVersion.set({ ready: true, persistent: this.persistent, v: vfsVersion.get().v + 1 });
  }

  private index(n: VNode) {
    this.nodes.set(n.id, n);
    if (n.parent) {
      let set = this.kids.get(n.parent);
      if (!set) this.kids.set(n.parent, (set = new Set()));
      set.add(n.id);
    }
  }

  private unindex(n: VNode) {
    this.nodes.delete(n.id);
    if (n.parent) this.kids.get(n.parent)?.delete(n.id);
    this.kids.delete(n.id);
  }

  private async saveNode(n: VNode) {
    const old = this.nodes.get(n.id);
    if (old && old.parent !== n.parent && old.parent) this.kids.get(old.parent)?.delete(n.id);
    this.index(n);
    if (this.db) {
      const tx = this.db.transaction('nodes', 'readwrite');
      tx.objectStore('nodes').put(n);
      await txDone(tx);
    }
  }

  private changed(c: VfsChange) {
    vfsVersion.set((s) => ({ v: s.v + 1 }));
    bus.emit(EV.vfsChange, c);
  }

  // ---- lookup -------------------------------------------------------------

  resolve(path: string): VNode | null {
    let cur = this.nodes.get(ROOT_ID) ?? null;
    for (const part of splitPath(path)) {
      if (!cur) return null;
      const ids = this.kids.get(cur.id);
      let found: VNode | null = null;
      if (ids) {
        for (const id of ids) {
          const n = this.nodes.get(id)!;
          if (n.name === part) {
            found = n;
            break;
          }
        }
      }
      cur = found;
    }
    return cur;
  }

  pathOf(n: VNode | string): string {
    let node = typeof n === 'string' ? this.nodes.get(n) : n;
    const parts: string[] = [];
    while (node && node.id !== ROOT_ID) {
      parts.unshift(node.name);
      node = node.parent ? this.nodes.get(node.parent) : undefined;
    }
    return '/' + parts.join('/');
  }

  stat(path: string): VNode | null {
    return this.resolve(path);
  }

  exists(path: string): boolean {
    return !!this.resolve(path);
  }

  /** Children of a folder, folders first, then by name. */
  list(path: string): VNode[] {
    const dir = this.resolve(path);
    if (!dir || dir.kind !== 'dir') return [];
    const ids = this.kids.get(dir.id) ?? new Set();
    return [...ids]
      .map((id) => this.nodes.get(id)!)
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'de') : a.kind === 'dir' ? -1 : 1));
  }

  /** All files below a folder (recursive). */
  walk(path = '/', filter?: (n: VNode) => boolean): VNode[] {
    const start = this.resolve(path);
    if (!start) return [];
    const out: VNode[] = [];
    const stack = [start.id];
    while (stack.length) {
      const id = stack.pop()!;
      for (const cid of this.kids.get(id) ?? []) {
        const n = this.nodes.get(cid)!;
        if (n.kind === 'dir') stack.push(n.id);
        if (!filter || filter(n)) out.push(n);
      }
    }
    return out;
  }

  uniqueName(dirPath: string, name: string): string {
    const dir = this.resolve(dirPath);
    if (!dir) return name;
    const taken = new Set(this.list(dirPath).map((n) => n.name));
    if (!taken.has(name)) return name;
    const ext = extOf(name);
    const base = ext ? name.slice(0, -ext.length) : name;
    for (let i = 2; i < 10000; i++) {
      const c = `${base} (${i})${ext}`;
      if (!taken.has(c)) return c;
    }
    return `${base}-${uid()}${ext}`;
  }

  // ---- folders ------------------------------------------------------------

  async mkdir(path: string, silent = false): Promise<VNode> {
    let cur = this.nodes.get(ROOT_ID)!;
    let created = false;
    for (const part of splitPath(path)) {
      const err = validateName(part);
      if (err) throw new Error(err);
      const existing = this.list(this.pathOf(cur)).find((n) => n.name === part);
      if (existing) {
        if (existing.kind !== 'dir') throw new Error(`"${part}" ist eine Datei`);
        cur = existing;
        continue;
      }
      const now = Date.now();
      const n: VNode = {
        id: uid('d'),
        parent: cur.id,
        name: part,
        kind: 'dir',
        mime: 'inode/directory',
        size: 0,
        created: now,
        modified: now,
        tags: [],
      };
      await this.saveNode(n);
      cur = n;
      created = true;
    }
    if (created && !silent) this.changed({ type: 'create', path });
    return cur;
  }

  // ---- files --------------------------------------------------------------

  async write(
    path: string,
    data: Blob | string | ArrayBuffer | Uint8Array,
    opts: { mime?: string; meta?: Record<string, unknown>; tags?: string[] } = {},
  ): Promise<VNode> {
    await this.ready();
    const name = basename(path);
    const err = validateName(name);
    if (err) throw new Error(err);
    const dir = await this.mkdir(dirname(path), true);
    const mime = opts.mime ?? (data instanceof Blob && data.type ? data.type : mimeFor(name, typeof data === 'string' ? 'text/plain' : 'application/octet-stream'));
    let buf: ArrayBuffer;
    if (typeof data === 'string') buf = new TextEncoder().encode(data).buffer as ArrayBuffer;
    else if (data instanceof Blob) buf = await data.arrayBuffer();
    else if (data instanceof Uint8Array) buf = data.slice().buffer as ArrayBuffer;
    else buf = data;
    const existing = this.list(this.pathOf(dir)).find((n) => n.name === name);
    if (existing && existing.kind === 'dir') throw new Error(`"${name}" ist ein Ordner`);
    const now = Date.now();
    const node: VNode = existing
      ? { ...existing, mime, size: buf.byteLength, modified: now, meta: opts.meta ?? existing.meta, tags: opts.tags ?? existing.tags }
      : { id: uid('f'), parent: dir.id, name, kind: 'file', mime, size: buf.byteLength, created: now, modified: now, tags: opts.tags ?? [], meta: opts.meta };
    const stored: StoredBlob = { type: mime, data: buf };
    if (this.db) {
      const tx = this.db.transaction(['nodes', 'blobs'], 'readwrite');
      tx.objectStore('blobs').put(stored, node.id);
      tx.objectStore('nodes').put(node);
      await txDone(tx);
      this.index(node);
    } else {
      this.mem.set(node.id, stored);
      this.index(node);
    }
    this.changed({ type: existing ? 'write' : 'create', path: this.pathOf(node) });
    return node;
  }

  writeJSON(path: string, value: unknown, meta?: Record<string, unknown>) {
    return this.write(path, JSON.stringify(value, null, 2), { mime: 'application/json', meta });
  }

  private async rawBlob(id: string): Promise<StoredBlob | undefined> {
    if (!this.db) return this.mem.get(id);
    const tx = this.db.transaction('blobs', 'readonly');
    return (await reqToPromise(tx.objectStore('blobs').get(id))) as StoredBlob | undefined;
  }

  async readBuffer(path: string): Promise<ArrayBuffer> {
    await this.ready();
    const n = this.resolve(path);
    if (!n || n.kind !== 'file') throw new Error(`Datei nicht gefunden: ${path}`);
    const b = await this.rawBlob(n.id);
    return b?.data ?? new ArrayBuffer(0);
  }

  async readBlob(path: string): Promise<Blob> {
    const n = this.resolve(path);
    const buf = await this.readBuffer(path);
    return new Blob([buf], { type: n?.mime ?? 'application/octet-stream' });
  }

  async readText(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readBuffer(path));
  }

  async readJSON<T = unknown>(path: string): Promise<T> {
    return JSON.parse(await this.readText(path)) as T;
  }

  // ---- organize -----------------------------------------------------------

  async rename(path: string, newName: string): Promise<VNode> {
    const n = this.resolve(path);
    if (!n || n.id === ROOT_ID) throw new Error('Nicht gefunden');
    const err = validateName(newName);
    if (err) throw new Error(err);
    if (newName === n.name) return n;
    const dir = dirname(path);
    if (this.list(dir).some((c) => c.name === newName)) throw new Error(`"${newName}" existiert bereits`);
    const next = { ...n, name: newName, modified: Date.now() };
    await this.saveNode(next);
    this.changed({ type: 'rename', path: this.pathOf(next), oldPath: path });
    return next;
  }

  private isInside(id: string, ancestorId: string): boolean {
    let cur: VNode | undefined = this.nodes.get(id);
    while (cur) {
      if (cur.id === ancestorId) return true;
      cur = cur.parent ? this.nodes.get(cur.parent) : undefined;
    }
    return false;
  }

  async move(path: string, destDir: string): Promise<VNode> {
    const n = this.resolve(path);
    const d = this.resolve(destDir) ?? (await this.mkdir(destDir));
    if (!n || n.id === ROOT_ID) throw new Error('Nicht gefunden');
    if (d.kind !== 'dir') throw new Error('Ziel ist kein Ordner');
    if (this.isInside(d.id, n.id)) throw new Error('Ein Ordner kann nicht in sich selbst verschoben werden');
    if (n.parent === d.id) return n;
    const name = this.uniqueName(destDir, n.name);
    const next = { ...n, parent: d.id, name, modified: Date.now() };
    await this.saveNode(next);
    this.changed({ type: 'move', path: this.pathOf(next), oldPath: path });
    return next;
  }

  async copy(path: string, destDir: string, newName?: string): Promise<VNode> {
    const n = this.resolve(path);
    if (!n) throw new Error('Nicht gefunden');
    const name = this.uniqueName(destDir, newName ?? n.name);
    const target = joinPath(destDir, name);
    if (n.kind === 'file') {
      const b = await this.rawBlob(n.id);
      return this.write(target, b?.data ?? new ArrayBuffer(0), { mime: n.mime, meta: n.meta, tags: n.tags });
    }
    if (this.isInside(this.resolve(destDir)?.id ?? '', n.id)) throw new Error('Ein Ordner kann nicht in sich selbst kopiert werden');
    const created = await this.mkdir(target);
    for (const c of this.list(path)) await this.copy(joinPath(path, c.name), target);
    return created;
  }

  /** Move to the trash (recoverable). */
  async trash(path: string): Promise<void> {
    const n = this.resolve(path);
    if (!n || n.id === ROOT_ID) throw new Error('Nicht gefunden');
    if (path === TRASH_PATH || DEFAULT_DIRS.includes(path)) throw new Error('Systemordner koennen nicht geloescht werden');
    if (path.startsWith(TRASH_PATH + '/')) return this.deletePermanent(path);
    const trash = this.resolve(TRASH_PATH)!;
    const name = this.uniqueName(TRASH_PATH, n.name);
    await this.saveNode({ ...n, parent: trash.id, name, trashedFrom: dirname(path), trashedAt: Date.now() });
    this.changed({ type: 'trash', path: joinPath(TRASH_PATH, name), oldPath: path });
  }

  async restore(path: string): Promise<VNode> {
    const n = this.resolve(path);
    if (!n || !n.trashedFrom) throw new Error('Nicht im Papierkorb');
    const dest = n.trashedFrom;
    const d = this.resolve(dest) ?? (await this.mkdir(dest));
    const name = this.uniqueName(dest, n.name);
    const next: VNode = { ...n, parent: d.id, name, trashedFrom: undefined, trashedAt: undefined };
    await this.saveNode(next);
    this.changed({ type: 'restore', path: this.pathOf(next), oldPath: path });
    return next;
  }

  /** Irreversible. The UI must ask for confirmation before calling this. */
  async deletePermanent(path: string): Promise<void> {
    const n = this.resolve(path);
    if (!n || n.id === ROOT_ID) throw new Error('Nicht gefunden');
    if (DEFAULT_DIRS.includes(path)) throw new Error('Systemordner koennen nicht geloescht werden');
    const all = [n, ...this.walk(path)];
    if (this.db) {
      const tx = this.db.transaction(['nodes', 'blobs'], 'readwrite');
      for (const x of all) {
        tx.objectStore('nodes').delete(x.id);
        if (x.kind === 'file') tx.objectStore('blobs').delete(x.id);
      }
      await txDone(tx);
    }
    for (const x of all) {
      this.mem.delete(x.id);
      this.unindex(x);
    }
    this.changed({ type: 'delete', path });
  }

  async emptyTrash(): Promise<number> {
    const items = this.list(TRASH_PATH);
    for (const i of items) await this.deletePermanent(joinPath(TRASH_PATH, i.name));
    return items.length;
  }

  async setMeta(path: string, meta: Record<string, unknown>, tags?: string[]): Promise<void> {
    const n = this.resolve(path);
    if (!n) throw new Error('Nicht gefunden');
    await this.saveNode({ ...n, meta: { ...(n.meta ?? {}), ...meta }, tags: tags ?? n.tags });
    this.changed({ type: 'meta', path });
  }

  // ---- search & stats -----------------------------------------------------

  async search(query: string, opts: { content?: boolean; limit?: number; under?: string } = {}): Promise<VNode[]> {
    await this.ready();
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const limit = opts.limit ?? 50;
    const hits: VNode[] = [];
    const candidates = this.walk(opts.under ?? '/', (n) => !this.pathOf(n).startsWith(TRASH_PATH));
    for (const n of candidates) {
      if (n.name.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q))) hits.push(n);
      if (hits.length >= limit) return hits;
    }
    if (opts.content) {
      for (const n of candidates) {
        if (hits.includes(n) || n.kind !== 'file' || !isTextMime(n.mime) || n.size > 1_000_000) continue;
        try {
          const text = (await this.readText(this.pathOf(n))).toLowerCase();
          if (text.includes(q)) hits.push(n);
        } catch {
          /* unreadable */
        }
        if (hits.length >= limit) break;
      }
    }
    return hits;
  }

  usage(): { files: number; dirs: number; bytes: number } {
    let files = 0;
    let dirs = 0;
    let bytes = 0;
    for (const n of this.nodes.values()) {
      if (n.kind === 'file') {
        files++;
        bytes += n.size;
      } else dirs++;
    }
    return { files, dirs, bytes };
  }

  // ---- backup support -----------------------------------------------------

  allNodes(): VNode[] {
    return [...this.nodes.values()];
  }

  async blobData(id: string): Promise<StoredBlob | undefined> {
    return this.rawBlob(id);
  }

  /** Replace the whole file system (used by backup restore). */
  async replaceAll(nodes: VNode[], blobs: Map<string, StoredBlob>): Promise<void> {
    if (this.db) {
      const tx = this.db.transaction(['nodes', 'blobs'], 'readwrite');
      tx.objectStore('nodes').clear();
      tx.objectStore('blobs').clear();
      for (const n of nodes) tx.objectStore('nodes').put(n);
      for (const [id, b] of blobs) tx.objectStore('blobs').put(b, id);
      await txDone(tx);
    }
    this.nodes.clear();
    this.kids.clear();
    this.mem.clear();
    for (const n of nodes) this.index(n);
    if (!this.db) for (const [id, b] of blobs) this.mem.set(id, b);
    for (const d of DEFAULT_DIRS) await this.mkdir(d, true);
    this.changed({ type: 'reset', path: '/' });
  }
}

export const vfs = new VirtualFS();

/** React hook: list a folder and re-render on changes. */
export function useVfsDir(path: string): VNode[] {
  useStore(vfsVersion, (s) => s.v);
  return vfs.list(path);
}

/** React hook: re-render on any file system change; returns the version number. */
export function useVfsVersion(): number {
  return useStore(vfsVersion, (s) => s.v);
}

/** React hook: read a text file and keep it in sync with changes. */
export function useVfsText(path: string | null): { text: string | null; error: string | null } {
  const v = useVfsVersion();
  const [state, setState] = useState<{ text: string | null; error: string | null }>({ text: null, error: null });
  useEffect(() => {
    let alive = true;
    if (!path) {
      setState({ text: null, error: null });
      return;
    }
    vfs
      .readText(path)
      .then((text) => alive && setState({ text, error: null }))
      .catch((e: Error) => alive && setState({ text: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [path, v]);
  return state;
}
