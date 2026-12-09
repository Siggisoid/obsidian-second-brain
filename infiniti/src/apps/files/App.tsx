// Dateien: the INFINITI file manager.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { appForFile, appsForFile } from '../registry';
import type { AppProps } from '../types';
import { logAction } from '../../core/actionlog';
import { confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { isArtifact, saveFile } from '../../core/platform';
import { DEFAULT_DIRS, joinPath, TRASH_PATH, useVfsVersion, validateName, vfs, vfsVersion, type VNode } from '../../core/storage/vfs';
import { createZip, type ZipEntry } from '../../core/storage/zip';
import { createStore, useStore } from '../../core/store';
import { formatBytes, formatDateTime, localDateStamp, parseJSON, safeStorage } from '../../core/util';
import { openApp, openFile, setWindowTitle, useWindowArgs } from '../../shell/wm';
import { Empty, Icon, IconButton, openContextMenu, Segmented, type MenuItem } from '../../ui';
import { useBlobUrl, useElementSize, useScrollTop, windowRange } from './hooks';
import { crumbs, iconFor, isInsidePath, KIND_COLOR, kindOf, rangeSelect, sortNodes, type SortDir, type SortKey } from './logic';
import { Preview, type Entry } from './Preview';
import './files.css';

// ---- shared state across Files windows --------------------------------------

const clipboard = createStore<{ mode: 'copy' | 'cut' | null; paths: string[] }>({ mode: null, paths: [] });

interface Prefs {
  view: 'list' | 'grid';
  sortKey: SortKey;
  sortDir: SortDir;
  preview: boolean;
  hidden: boolean;
}
const PREFS_KEY = 'infiniti.files.prefs.v1';
const DEFAULT_PREFS: Prefs = { view: 'list', sortKey: 'name', sortDir: 'asc', preview: true, hidden: false };

const SIDEBAR: { path: string; label: string; icon: string }[] = [
  { path: '/', label: 'Start', icon: 'home' },
  { path: '/Dokumente', label: 'Dokumente', icon: 'file' },
  { path: '/Bilder', label: 'Bilder', icon: 'image' },
  { path: '/Musik', label: 'Musik', icon: 'music' },
  { path: '/Modelle', label: 'Modelle', icon: 'cube' },
  { path: '/Notizen', label: 'Notizen', icon: 'note' },
  { path: '/Projekte', label: 'Projekte', icon: 'layers' },
  { path: '/Downloads', label: 'Downloads', icon: 'download' },
];

const ROW_H = 34;
const CELL_W = 118;
const CELL_H = 128;
const HAND_POINTER = 9001;
const MAX_FOLDER_IMPORT = 3000;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function parentOf(path: string) {
  const i = path.lastIndexOf('/');
  return i <= 0 ? '/' : path.slice(0, i);
}

/** Files below the given paths as ZIP entries with paths relative to the selection. */
async function zipEntriesFor(paths: string[]): Promise<ZipEntry[]> {
  const out: ZipEntry[] = [];
  for (const p of paths) {
    const n = vfs.resolve(p);
    if (!n) continue;
    if (n.kind === 'file') {
      out.push({ name: n.name, data: new Uint8Array(await vfs.readBuffer(p)), date: new Date(n.modified) });
      continue;
    }
    const base = parentOf(p);
    for (const c of vfs.walk(p, (x) => x.kind === 'file')) {
      const cp = vfs.pathOf(c);
      const rel = cp.slice(base === '/' ? 1 : base.length + 1);
      out.push({ name: rel, data: new Uint8Array(await vfs.readBuffer(cp)), date: new Date(c.modified) });
    }
  }
  return out;
}

// ---- host folder import (drag and drop of folders, directory picker) -------

interface HostFile {
  file: File;
  rel: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function readDropped(dt: DataTransfer): Promise<HostFile[]> {
  const items = [...dt.items].filter((i) => i.kind === 'file');
  const entries = items.map((i) => (i as any).webkitGetAsEntry?.() ?? null);
  if (!entries.some((e) => e?.isDirectory)) return [...dt.files].map((file) => ({ file, rel: '' }));
  const out: HostFile[] = [];
  const walk = async (entry: any, rel: string): Promise<void> => {
    if (out.length > MAX_FOLDER_IMPORT) return;
    if (entry.isFile) {
      const file: File = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ file, rel });
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    const sub = rel ? `${rel}/${entry.name}` : entry.name;
    for (;;) {
      const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const b of batch) await walk(b, sub);
    }
  };
  for (const e of entries) if (e) await walk(e, '');
  return out;
}

async function readDirectoryHandle(handle: any): Promise<HostFile[]> {
  const out: HostFile[] = [];
  const walk = async (h: any, rel: string): Promise<void> => {
    for await (const [name, child] of h.entries()) {
      if (out.length > MAX_FOLDER_IMPORT) return;
      if (child.kind === 'file') out.push({ file: await child.getFile(), rel });
      else await walk(child, rel ? `${rel}/${name}` : name);
    }
  };
  await walk(handle, handle.name);
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const canPickDirectory = () => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function' && !isArtifact();

async function importHostFiles(list: HostFile[], dest: string): Promise<VNode[]> {
  if (list.length > MAX_FOLDER_IMPORT) {
    notify({ title: 'Zu viele Dateien', body: `Es werden höchstens ${MAX_FOLDER_IMPORT} Dateien auf einmal importiert.`, tone: 'warn' });
    return [];
  }
  const groups = new Map<string, File[]>();
  for (const h of list) {
    const g = groups.get(h.rel) ?? [];
    g.push(h.file);
    groups.set(h.rel, g);
  }
  const out: VNode[] = [];
  for (const [rel, files] of groups) {
    const dir = rel ? joinPath(dest, rel) : dest;
    try {
      if (rel) await vfs.mkdir(dir, true);
      out.push(...(await importFiles(files, dir)));
    } catch (e) {
      notify({ title: 'Import fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  }
  return out;
}

// ---- components -------------------------------------------------------------

function Thumb({ entry, size }: { entry: Entry; size: number }) {
  const kind = kindOf(entry);
  const url = useBlobUrl(entry.path, entry, kind === 'image' && entry.size < 25 * 1024 * 1024);
  if (url) return <img className="fm-thumb" src={url} alt="" draggable={false} loading="lazy" />;
  return <Icon name={iconFor(entry, parentOf(entry.path) === '/')} size={size} stroke={1.3} style={{ color: KIND_COLOR[kind] }} />;
}

interface DragState {
  x0: number;
  y0: number;
  paths: string[];
  active: boolean;
  armed: boolean;
  pointerId: number;
  timer?: number;
}

export default function FilesApp({ winId }: AppProps) {
  const { args, rev } = useWindowArgs(winId);
  const v = useVfsVersion();
  const ready = useStore(vfsVersion, (s) => s.ready);
  const persistent = useStore(vfsVersion, (s) => s.persistent);
  const clip = useStore(clipboard);

  const [prefs, setPrefsState] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...parseJSON<Partial<Prefs>>(safeStorage.get(PREFS_KEY), {}) }));
  const setPrefs = useCallback((p: Partial<Prefs>) => {
    setPrefsState((cur) => {
      const next = { ...cur, ...p };
      safeStorage.set(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const [cwd, setCwd] = useState('/Dokumente');
  const [hist, setHist] = useState<{ stack: string[]; idx: number }>({ stack: ['/Dokumente'], idx: 0 });
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'here' | 'all'>('all');
  const [results, setResults] = useState<VNode[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [hostDrop, setHostDrop] = useState<string | null>(null);
  const [dragUI, setDragUI] = useState<{ x: number; y: number; count: number; target: string | null } | null>(null);
  const anchor = useRef<string | null>(null);
  const cursor = useRef<string | null>(null);
  const lastPointer = useRef<string>('mouse');
  const suppressClick = useRef(false);
  const drag = useRef<DragState | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const size = useElementSize(scrollRef);
  const scrollTop = useScrollTop(scrollRef);

  const inTrash = isInsidePath(cwd, TRASH_PATH) && !results;
  const searching = results !== null;

  // ---- navigation ----
  const navigate = useCallback((path: string, push = true) => {
    const n = vfs.resolve(path);
    if (!n || n.kind !== 'dir') {
      notify({ title: 'Ordner nicht gefunden', body: path, tone: 'warn' });
      return;
    }
    setCwd(path);
    setSel([]);
    anchor.current = null;
    cursor.current = null;
    setQuery('');
    setResults(null);
    if (push) setHist((h) => ({ stack: [...h.stack.slice(0, h.idx + 1), path].slice(-100), idx: Math.min(h.idx + 1, 99) }));
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const goBack = () => {
    if (hist.idx <= 0) return;
    const idx = hist.idx - 1;
    setHist({ ...hist, idx });
    navigate(hist.stack[idx], false);
  };
  const goForward = () => {
    if (hist.idx >= hist.stack.length - 1) return;
    const idx = hist.idx + 1;
    setHist({ ...hist, idx });
    navigate(hist.stack[idx], false);
  };
  const goUp = () => cwd !== '/' && navigate(parentOf(cwd));

  // Launch args: a folder to show or a file to reveal.
  useEffect(() => {
    if (!ready) return;
    const p = typeof args?.path === 'string' ? args.path : null;
    if (!p) return;
    const n = vfs.resolve(p);
    if (!n) return;
    if (n.kind === 'dir') navigate(p);
    else {
      navigate(parentOf(p));
      setSel([p]);
      anchor.current = p;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ready]);

  // The current folder vanished (renamed or deleted elsewhere): go to its nearest existing parent.
  useEffect(() => {
    if (!ready || vfs.resolve(cwd)) return;
    let p = cwd;
    while (p !== '/' && !vfs.resolve(p)) p = parentOf(p);
    navigate(p, false);
  }, [v, ready, cwd, navigate]);

  useEffect(() => {
    const label = searching ? `Suche "${query}"` : cwd === '/' ? 'Start' : cwd.split('/').pop();
    setWindowTitle(winId, `${label} - Dateien`);
  }, [winId, cwd, searching, query]);

  // ---- search ----
  useEffect(() => {
    if (!query.trim()) {
      setResults(null);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void vfs.search(query, { content: true, limit: 500, under: scope === 'here' ? cwd : '/' }).then((hits) => alive && setResults(hits));
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, scope, cwd, v]);

  // ---- entries ----
  const entries: Entry[] = useMemo(() => {
    const raw: Entry[] = results
      ? results.map((n) => ({ ...n, path: vfs.pathOf(n) }))
      : vfs.list(cwd).map((n) => ({ ...n, path: joinPath(cwd, n.name) }));
    const visible = prefs.hidden ? raw : raw.filter((e) => !e.name.startsWith('.'));
    return sortNodes(visible, prefs.sortKey, prefs.sortDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, v, results, prefs.sortKey, prefs.sortDir, prefs.hidden]);

  const byPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const selection = useMemo(() => sel.filter((p) => byPath.has(p)), [sel, byPath]);
  const selSet = useMemo(() => new Set(selection), [selection]);
  const selected = selection.map((p) => byPath.get(p)!);

  // ---- operations ----
  const select = (paths: string[]) => {
    setSel(paths);
    anchor.current = paths[paths.length - 1] ?? null;
    cursor.current = anchor.current;
  };

  const openEntry = (e: Entry) => {
    if (e.kind === 'dir') {
      navigate(e.path);
      return;
    }
    if (isInsidePath(e.path, TRASH_PATH)) {
      notify({ title: 'Im Papierkorb', body: 'Stelle die Datei zuerst wieder her, um sie zu öffnen.', tone: 'info' });
      select([e.path]);
      return;
    }
    if (appForFile(e.name)) openFile(e.path);
    else {
      select([e.path]);
      if (!prefs.preview) setPrefs({ preview: true });
      notify({ title: 'Keine passende App', body: `${e.name} wird in der Vorschau angezeigt.`, tone: 'info' });
    }
  };

  const newFolder = async () => {
    const name = await promptDialog({ title: 'Neuer Ordner', message: `In ${cwd}`, value: vfs.uniqueName(cwd, 'Neuer Ordner'), confirmLabel: 'Erstellen' });
    if (name === null) return;
    const clean = name.trim();
    const err = validateName(clean);
    if (err) return notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    if (vfs.resolve(joinPath(cwd, clean))) return notify({ title: 'Name vergeben', body: `"${clean}" existiert bereits.`, tone: 'warn' });
    try {
      await vfs.mkdir(joinPath(cwd, clean));
      select([joinPath(cwd, clean)]);
    } catch (e) {
      notify({ title: 'Ordner nicht erstellt', body: errMsg(e), tone: 'error' });
    }
  };

  const newTextFile = async () => {
    const name = await promptDialog({ title: 'Neue Textdatei', message: `In ${cwd}`, value: vfs.uniqueName(cwd, 'Neues Dokument.txt'), confirmLabel: 'Erstellen' });
    if (name === null) return;
    const clean = name.trim();
    const err = validateName(clean);
    if (err) return notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    if (vfs.resolve(joinPath(cwd, clean))) return notify({ title: 'Name vergeben', body: `"${clean}" existiert bereits.`, tone: 'warn' });
    try {
      await vfs.write(joinPath(cwd, clean), '');
      select([joinPath(cwd, clean)]);
    } catch (e) {
      notify({ title: 'Datei nicht erstellt', body: errMsg(e), tone: 'error' });
    }
  };

  const rename = async (path: string) => {
    const n = vfs.resolve(path);
    if (!n) return;
    if (DEFAULT_DIRS.includes(path)) return notify({ title: 'Systemordner', body: 'Systemordner können nicht umbenannt werden.', tone: 'warn' });
    const name = await promptDialog({ title: 'Umbenennen', value: n.name, confirmLabel: 'Umbenennen' });
    if (name === null || name.trim() === n.name) return;
    const clean = name.trim();
    const err = validateName(clean);
    if (err) return notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    try {
      await vfs.rename(path, clean);
      select([joinPath(parentOf(path), clean)]);
    } catch (e) {
      notify({ title: 'Umbenennen fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const trashPaths = async (paths: string[]) => {
    const list = paths.filter((p) => !DEFAULT_DIRS.includes(p) && p !== '/');
    if (list.length < paths.length) notify({ title: 'Systemordner', body: 'Systemordner bleiben erhalten.', tone: 'info' });
    if (!list.length) return;
    const names = list.map((p) => p.split('/').pop()!);
    const ok = await confirmDialog({
      title: list.length === 1 ? `"${names[0]}" löschen?` : `${list.length} Elemente löschen?`,
      message: 'Die Elemente werden in den Papierkorb verschoben und können dort wiederhergestellt werden.',
      details: list.length > 1 ? names.slice(0, 8).concat(list.length > 8 ? [`... und ${list.length - 8} weitere`] : []) : undefined,
      confirmLabel: 'In den Papierkorb',
    });
    if (!ok) return;
    let done = 0;
    for (const p of list) {
      try {
        await vfs.trash(p);
        done++;
      } catch (e) {
        notify({ title: `Nicht gelöscht: ${p.split('/').pop()}`, body: errMsg(e), tone: 'error' });
      }
    }
    if (done) logAction('dateien', `${done} Element(e) in den Papierkorb verschoben`);
    setSel([]);
  };

  const deletePermanently = async (paths: string[]) => {
    const list = paths.filter((p) => !DEFAULT_DIRS.includes(p) && p !== '/');
    if (!list.length) return;
    const ok = await confirmDialog({
      title: list.length === 1 ? `"${list[0].split('/').pop()}" endgültig löschen?` : `${list.length} Elemente endgültig löschen?`,
      message: 'Dieser Schritt kann nicht rückgängig gemacht werden.',
      confirmLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    for (const p of list) {
      try {
        await vfs.deletePermanent(p);
      } catch (e) {
        notify({ title: 'Löschen fehlgeschlagen', body: errMsg(e), tone: 'error' });
      }
    }
    logAction('dateien', `${list.length} Element(e) endgültig gelöscht`, { level: 'warn' });
    setSel([]);
  };

  const deleteSelection = (permanent = false) => {
    if (!selection.length) return;
    if (permanent || selection.every((p) => isInsidePath(p, TRASH_PATH))) void deletePermanently(selection);
    else void trashPaths(selection);
  };

  const restore = async (paths: string[]) => {
    let n = 0;
    for (const p of paths) {
      try {
        const node = await vfs.restore(p);
        n++;
        if (paths.length === 1) notify({ title: 'Wiederhergestellt', body: `${node.name} liegt wieder in ${parentOf(vfs.pathOf(node))}.`, tone: 'success' });
      } catch (e) {
        notify({ title: 'Wiederherstellen fehlgeschlagen', body: errMsg(e), tone: 'error' });
      }
    }
    if (n > 1) notify({ title: 'Wiederhergestellt', body: `${n} Elemente wurden wiederhergestellt.`, tone: 'success' });
    setSel([]);
  };

  const emptyTrash = async () => {
    const count = vfs.list(TRASH_PATH).length;
    if (!count) return notify({ title: 'Papierkorb ist leer', tone: 'info' });
    const ok = await confirmDialog({
      title: 'Papierkorb leeren?',
      message: `${count} Element(e) werden endgültig gelöscht. Das kann nicht rückgängig gemacht werden.`,
      confirmLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    const n = await vfs.emptyTrash();
    logAction('dateien', `Papierkorb geleert (${n} Elemente)`, { level: 'warn' });
    setSel([]);
  };

  const copyToClipboard = (mode: 'copy' | 'cut', paths = selection) => {
    if (!paths.length || inTrash) return;
    clipboard.set({ mode, paths });
    notify({ title: mode === 'copy' ? 'Kopiert' : 'Ausgeschnitten', body: `${paths.length} Element(e) in der Zwischenablage`, tone: 'info', duration: 1800 });
  };

  const transfer = async (paths: string[], dest: string, mode: 'copy' | 'move'): Promise<string[]> => {
    const out: string[] = [];
    for (const p of paths) {
      try {
        if (!vfs.resolve(p)) continue;
        if (mode === 'move' && parentOf(p) === dest) continue;
        if (isInsidePath(dest, p)) throw new Error('Ein Ordner kann nicht in sich selbst abgelegt werden');
        const node = mode === 'copy' ? await vfs.copy(p, dest) : await vfs.move(p, dest);
        out.push(vfs.pathOf(node));
      } catch (e) {
        notify({ title: `${mode === 'copy' ? 'Kopieren' : 'Verschieben'} fehlgeschlagen`, body: `${p.split('/').pop()}: ${errMsg(e)}`, tone: 'error' });
      }
    }
    return out;
  };

  const paste = async (dest = cwd) => {
    if (!clip.mode || !clip.paths.length || isInsidePath(dest, TRASH_PATH)) return;
    const done = await transfer(clip.paths, dest, clip.mode === 'copy' ? 'copy' : 'move');
    if (clip.mode === 'cut') clipboard.set({ mode: null, paths: [] });
    if (dest === cwd) select(done);
  };

  const duplicate = async (paths = selection) => {
    const out: string[] = [];
    for (const p of paths) {
      try {
        out.push(vfs.pathOf(await vfs.copy(p, parentOf(p))));
      } catch (e) {
        notify({ title: 'Duplizieren fehlgeschlagen', body: errMsg(e), tone: 'error' });
      }
    }
    select(out);
  };

  const exportPaths = async (paths = selection) => {
    if (!paths.length) return;
    try {
      const nodes = paths.map((p) => vfs.resolve(p)).filter(Boolean) as VNode[];
      if (nodes.length === 1 && nodes[0].kind === 'file') {
        await saveFile(await vfs.readBlob(paths[0]), nodes[0].name);
        return;
      }
      const entriesZ = await zipEntriesFor(paths);
      if (!entriesZ.length) return notify({ title: 'Nichts zu exportieren', body: 'Die Auswahl enthält keine Dateien.', tone: 'info' });
      const name = nodes.length === 1 ? nodes[0].name : `INFINITI-Export-${localDateStamp()}`;
      await saveFile(createZip(entriesZ), `${name}.zip`);
    } catch (e) {
      notify({ title: 'Export fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const doImport = async () => {
    if (inTrash || searching) return;
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const nodes = await importFiles(files, cwd);
    if (nodes.length) {
      select(nodes.map((n) => vfs.pathOf(n)));
      notify({ title: 'Importiert', body: `${nodes.length} Datei(en) nach ${cwd}`, tone: 'success' });
    }
  };

  const importFolder = async () => {
    if (inTrash || searching || !canPickDirectory()) return;
    let handle: unknown;
    try {
      handle = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<unknown> }).showDirectoryPicker({ mode: 'read' });
    } catch {
      return; // cancelled
    }
    const list = await readDirectoryHandle(handle);
    if (!list.length) return notify({ title: 'Ordner ist leer', tone: 'info' });
    const bytes = list.reduce((s, h) => s + h.file.size, 0);
    const name = (handle as { name: string }).name;
    const ok = await confirmDialog({
      title: `Ordner "${name}" importieren?`,
      message: `${list.length} Dateien (${formatBytes(bytes)}) werden nach ${cwd} kopiert. Programme und Skripte werden aus Sicherheitsgründen übersprungen.`,
      confirmLabel: 'Importieren',
    });
    if (!ok) return;
    const nodes = await importHostFiles(list, cwd);
    notify({ title: 'Ordner importiert', body: `${nodes.length} von ${list.length} Dateien übernommen.`, tone: nodes.length ? 'success' : 'warn' });
  };

  // ---- pointer drag (mouse, touch long-press and hand pinch) ----
  const dropTargetAt = (x: number, y: number, paths: string[]): string | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    const target = el?.dataset.drop ?? null;
    if (!target) return null;
    const n = vfs.resolve(target);
    if (!n || n.kind !== 'dir') return null;
    if (paths.some((p) => isInsidePath(target, p))) return null;
    if (target !== TRASH_PATH && isInsidePath(target, TRASH_PATH)) return null;
    if (paths.every((p) => parentOf(p) === target)) return null;
    return target;
  };

  const endDrag = useRef<() => void>(() => undefined);

  const onItemPointerDown = (e: React.PointerEvent, entry: Entry) => {
    lastPointer.current = e.pointerId === HAND_POINTER ? 'hand' : e.pointerType;
    if (e.button !== 0 || inTrash) return;
    const realTouch = e.pointerType === 'touch' && e.pointerId !== HAND_POINTER;
    const paths = selSet.has(entry.path) ? selection : [entry.path];
    const st: DragState = { x0: e.clientX, y0: e.clientY, paths, active: false, armed: !realTouch, pointerId: e.pointerId };
    if (realTouch) st.timer = window.setTimeout(() => (st.armed = true), 380);
    drag.current = st;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== st.pointerId) return;
      const d = Math.hypot(ev.clientX - st.x0, ev.clientY - st.y0);
      if (!st.active) {
        if (!st.armed) {
          if (d > 10) cleanup();
          return;
        }
        if (d < 7) return;
        st.active = true;
        if (!st.paths.every((p) => selSet.has(p))) select(st.paths);
      }
      setDragUI({ x: ev.clientX, y: ev.clientY, count: st.paths.length, target: dropTargetAt(ev.clientX, ev.clientY, st.paths) });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== st.pointerId) return;
      const wasActive = st.active;
      cleanup();
      if (!wasActive) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 60);
      const target = dropTargetAt(ev.clientX, ev.clientY, st.paths);
      if (!target) return;
      if (target === TRASH_PATH) void trashPaths(st.paths);
      else void transfer(st.paths, target, ev.ctrlKey || ev.altKey ? 'copy' : 'move');
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === st.pointerId && cleanup();
    const touchMove = (ev: TouchEvent) => {
      if (st.armed) ev.preventDefault();
    };
    function cleanup() {
      if (st.timer) clearTimeout(st.timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('touchmove', touchMove);
      if (drag.current === st) drag.current = null;
      setDragUI(null);
    }
    endDrag.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    if (realTouch) window.addEventListener('touchmove', touchMove, { passive: false });
  };

  useEffect(() => () => endDrag.current(), []);

  // ---- selection by click ----
  const onItemClick = (e: React.MouseEvent, entry: Entry) => {
    e.stopPropagation();
    if (suppressClick.current) return;
    const order = entries.map((x) => x.path);
    if (e.shiftKey) {
      setSel(rangeSelect(order, anchor.current, entry.path));
      cursor.current = entry.path;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      setSel((s) => (s.includes(entry.path) ? s.filter((p) => p !== entry.path) : [...s, entry.path]));
      anchor.current = entry.path;
      cursor.current = entry.path;
      return;
    }
    // Touch and hand: first tap selects, a second tap on the selected item opens it.
    const tapOpen = lastPointer.current === 'touch' || lastPointer.current === 'hand';
    if (tapOpen && selection.length === 1 && selection[0] === entry.path) {
      openEntry(entry);
      return;
    }
    select([entry.path]);
  };

  // ---- context menus ----
  const itemMenu = (e: React.MouseEvent, entry: Entry) => {
    e.preventDefault();
    e.stopPropagation();
    const paths = selSet.has(entry.path) ? selection : [entry.path];
    if (!selSet.has(entry.path)) select([entry.path]);
    const single = paths.length === 1;
    const items: MenuItem[] = [];
    const isTrashed = isInsidePath(entry.path, TRASH_PATH);
    if (isTrashed) {
      const restorable = paths.filter((p) => byPath.get(p)?.trashedFrom);
      if (restorable.length) items.push({ label: 'Wiederherstellen', icon: 'undo', onSelect: () => void restore(restorable) });
      if (single && entry.kind === 'dir') items.push({ label: 'Öffnen', icon: 'folderOpen', onSelect: () => navigate(entry.path) });
      items.push({ separator: true, label: '' });
      items.push({ label: 'Endgültig löschen', icon: 'trash', danger: true, onSelect: () => void deletePermanently(paths) });
      openContextMenu(e, items);
      return;
    }
    if (single) {
      const apps = entry.kind === 'file' ? appsForFile(entry.name) : [];
      const def = entry.kind === 'file' ? appForFile(entry.name) : undefined;
      items.push({ label: entry.kind === 'dir' ? 'Öffnen' : def ? `Öffnen (${def.name})` : 'Vorschau zeigen', icon: entry.kind === 'dir' ? 'folderOpen' : 'play', shortcut: 'Enter', onSelect: () => openEntry(entry) });
      for (const a of apps.filter((x) => x.id !== def?.id)) items.push({ label: `Öffnen mit ${a.name}`, icon: 'window', onSelect: () => openApp(a.id, { path: entry.path }) });
      if (searching) items.push({ label: 'Speicherort öffnen', icon: 'folder', onSelect: () => (navigate(parentOf(entry.path)), select([entry.path])) });
      items.push({ separator: true, label: '' });
    }
    items.push({ label: 'Ausschneiden', icon: 'scissors', shortcut: 'Strg+X', onSelect: () => copyToClipboard('cut', paths) });
    items.push({ label: 'Kopieren', icon: 'copy', shortcut: 'Strg+C', onSelect: () => copyToClipboard('copy', paths) });
    if (single && entry.kind === 'dir' && clip.mode) items.push({ label: 'Hier einfügen', icon: 'layers', onSelect: () => void paste(entry.path) });
    items.push({ label: 'Duplizieren', icon: 'copy', onSelect: () => void duplicate(paths) });
    if (single) items.push({ label: 'Umbenennen', icon: 'edit', shortcut: 'F2', disabled: DEFAULT_DIRS.includes(entry.path), onSelect: () => void rename(entry.path) });
    items.push({ separator: true, label: '' });
    items.push({ label: single && entry.kind === 'file' ? 'Exportieren' : 'Als ZIP exportieren', icon: 'download', onSelect: () => void exportPaths(paths) });
    items.push({ label: 'Eigenschaften', icon: 'info', onSelect: () => (select(paths), setPrefs({ preview: true })) });
    items.push({ separator: true, label: '' });
    items.push({ label: 'In den Papierkorb', icon: 'trash', shortcut: 'Entf', danger: true, disabled: paths.some((p) => DEFAULT_DIRS.includes(p)), onSelect: () => void trashPaths(paths) });
    openContextMenu(e, items);
  };

  const bgMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setSel([]);
    if (inTrash) {
      openContextMenu(e, [{ label: 'Papierkorb leeren', icon: 'trash', danger: true, onSelect: () => void emptyTrash() }]);
      return;
    }
    if (searching) return;
    openContextMenu(e, [
      { label: 'Neuer Ordner', icon: 'folder', shortcut: 'Strg+Umschalt+N', onSelect: () => void newFolder() },
      { label: 'Neue Textdatei', icon: 'file', onSelect: () => void newTextFile() },
      { label: 'Einfügen', icon: 'layers', shortcut: 'Strg+V', disabled: !clip.mode, onSelect: () => void paste() },
      { separator: true, label: '' },
      { label: 'Dateien importieren', icon: 'upload', onSelect: () => void doImport() },
      ...(canPickDirectory() ? [{ label: 'Lokalen Ordner importieren', icon: 'folderOpen', onSelect: () => void importFolder() }] : []),
      { separator: true, label: '' },
      { label: prefs.view === 'list' ? 'Als Raster anzeigen' : 'Als Liste anzeigen', icon: prefs.view === 'list' ? 'grid' : 'list', onSelect: () => setPrefs({ view: prefs.view === 'list' ? 'grid' : 'list' }) },
      { label: prefs.hidden ? 'Versteckte Dateien ausblenden' : 'Versteckte Dateien zeigen', icon: prefs.hidden ? 'eyeOff' : 'eye', onSelect: () => setPrefs({ hidden: !prefs.hidden }) },
    ]);
  };

  // ---- keyboard ----
  const cols = prefs.view === 'grid' ? Math.max(1, Math.floor((size.w - 12) / CELL_W)) : 1;

  const ensureVisible = (path: string) => {
    const i = entries.findIndex((x) => x.path === path);
    const el = scrollRef.current;
    if (i < 0 || !el) return;
    const rowH = prefs.view === 'grid' ? CELL_H : ROW_H;
    const header = prefs.view === 'list' ? ROW_H : 0;
    const top = Math.floor(i / cols) * rowH + header;
    if (top - header < el.scrollTop) el.scrollTop = top - header;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.matches('input, textarea, select, [contenteditable="true"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'a') {
      e.preventDefault();
      setSel(entries.map((x) => x.path));
    } else if (mod && k.toLowerCase() === 'c') copyToClipboard('copy');
    else if (mod && k.toLowerCase() === 'x') copyToClipboard('cut');
    else if (mod && k.toLowerCase() === 'v') void paste();
    else if (mod && k.toLowerCase() === 'f') {
      e.preventDefault();
      searchRef.current?.focus();
    } else if (mod && e.shiftKey && k.toLowerCase() === 'n') {
      e.preventDefault();
      if (!inTrash && !searching) void newFolder();
    } else if (k === 'Delete') deleteSelection(e.shiftKey);
    else if (k === 'F2' && selection.length === 1) void rename(selection[0]);
    else if (k === 'Enter' && selection.length) openEntry(byPath.get(selection[0])!);
    else if (k === 'Backspace' || (e.altKey && k === 'ArrowUp')) {
      e.preventDefault();
      goUp();
    } else if (e.altKey && k === 'ArrowLeft') goBack();
    else if (e.altKey && k === 'ArrowRight') goForward();
    else if (k === 'Escape') {
      if (selection.length) setSel([]);
      else if (query) setQuery('');
    } else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k) && entries.length) {
      e.preventDefault();
      const cur = cursor.current ? entries.findIndex((x) => x.path === cursor.current) : -1;
      const step = k === 'ArrowDown' ? cols : k === 'ArrowUp' ? -cols : k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0;
      let next = k === 'Home' ? 0 : k === 'End' ? entries.length - 1 : cur < 0 ? 0 : Math.min(entries.length - 1, Math.max(0, cur + step));
      if (prefs.view === 'list' && (k === 'ArrowLeft' || k === 'ArrowRight')) next = cur < 0 ? 0 : cur;
      const p = entries[next].path;
      if (e.shiftKey) {
        if (!anchor.current) anchor.current = p;
        setSel(rangeSelect(entries.map((x) => x.path), anchor.current, p));
        cursor.current = p;
      } else select([p]);
      ensureVisible(p);
    }
  };

  // ---- host OS drag and drop ----
  const onHostDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files') || inTrash || searching) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]');
    const dest = el?.dataset.drop && !isInsidePath(el.dataset.drop, TRASH_PATH) && vfs.resolve(el.dataset.drop)?.kind === 'dir' ? el.dataset.drop : cwd;
    if (hostDrop !== dest) setHostDrop(dest);
  };
  const onHostDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files') || inTrash || searching) return;
    e.preventDefault();
    const dest = hostDrop ?? cwd;
    setHostDrop(null);
    const list = await readDropped(e.dataTransfer);
    if (!list.length) return;
    const nodes = await importHostFiles(list, dest);
    if (nodes.length) notify({ title: 'Importiert', body: `${nodes.length} Datei(en) nach ${dest}`, tone: 'success' });
    if (dest === cwd) select(nodes.filter((n) => vfs.pathOf(n).startsWith(cwd)).map((n) => vfs.pathOf(n)).filter((p) => parentOf(p) === cwd));
  };

  // ---- rendering helpers ----
  const sortBy = (key: SortKey) => setPrefs(prefs.sortKey === key ? { sortDir: prefs.sortDir === 'asc' ? 'desc' : 'asc' } : { sortKey: key, sortDir: key === 'name' || key === 'type' ? 'asc' : 'desc' });
  const sortMark = (key: SortKey) => (prefs.sortKey === key ? <Icon name={prefs.sortDir === 'asc' ? 'chevronUp' : 'chevronDown'} size={12} /> : null);

  const itemProps = (entry: Entry) => ({
    'data-drop': entry.kind === 'dir' ? entry.path : undefined,
    'aria-selected': selSet.has(entry.path),
    role: 'option',
    onPointerDown: (e: React.PointerEvent) => onItemPointerDown(e, entry),
    onClick: (e: React.MouseEvent) => onItemClick(e, entry),
    onDoubleClick: () => openEntry(entry),
    onContextMenu: (e: React.MouseEvent) => itemMenu(e, entry),
  });

  const rowCls = (entry: Entry) =>
    `${selSet.has(entry.path) ? 'sel' : ''} ${clip.mode === 'cut' && clip.paths.includes(entry.path) ? 'cut' : ''} ${dragUI?.target === entry.path || hostDrop === entry.path ? 'drop' : ''}`;

  let body: React.ReactNode;
  if (!ready) body = <div className="fm-loading">Dateisystem wird geladen...</div>;
  else if (!entries.length) {
    body = searching ? (
      <Empty icon="search" title="Keine Treffer">
        Weder Namen noch Textinhalte enthalten "{query}".
      </Empty>
    ) : inTrash ? (
      <Empty icon="trash" title="Der Papierkorb ist leer" />
    ) : (
      <Empty icon="folderOpen" title="Dieser Ordner ist leer">
        Ziehe Dateien hierher oder nutze "Importieren".
      </Empty>
    );
  } else if (prefs.view === 'list') {
    const { start, end, padTop, padBottom } = windowRange(entries.length, ROW_H, Math.max(0, scrollTop - ROW_H), size.h);
    const third = searching ? 'Ort' : inTrash ? 'Ursprung' : 'Art';
    body = (
      <div className={`fm-table ${searching || inTrash ? 'wide' : ''}`} role="listbox" aria-multiselectable aria-label="Dateien">
        <div className="fm-thead">
          <button type="button" onClick={() => sortBy('name')}>
            Name {sortMark('name')}
          </button>
          <button type="button" onClick={() => sortBy('modified')}>
            Geändert {sortMark('modified')}
          </button>
          <button type="button" onClick={() => sortBy('size')}>
            Größe {sortMark('size')}
          </button>
          <button type="button" onClick={() => sortBy('type')}>
            {third} {searching || inTrash ? null : sortMark('type')}
          </button>
        </div>
        <div style={{ height: padTop }} />
        {entries.slice(start, end).map((entry) => (
          <div key={entry.id} className={`fm-row ${rowCls(entry)}`} {...itemProps(entry)}>
            <span className="fm-cell-name">
              <Icon name={iconFor(entry, parentOf(entry.path) === '/')} size={17} style={{ color: KIND_COLOR[kindOf(entry)] }} />
              <span className="fm-name" title={entry.name}>
                {entry.name}
              </span>
              {entry.tags.length > 0 && <span className="fm-tagdot" title={entry.tags.map((t) => '#' + t).join(' ')} />}
            </span>
            <span className="fm-cell">{formatDateTime(entry.modified)}</span>
            <span className="fm-cell num">{entry.kind === 'dir' ? `${vfs.list(entry.path).length} El.` : formatBytes(entry.size)}</span>
            <span className="fm-cell muted" title={searching ? parentOf(entry.path) : undefined}>
              {searching ? parentOf(entry.path) : inTrash ? (entry.trashedFrom ?? '-') : entry.kind === 'dir' ? 'Ordner' : (entry.name.split('.').pop() ?? '').toUpperCase()}
            </span>
          </div>
        ))}
        <div style={{ height: padBottom }} />
      </div>
    );
  } else {
    const rows = Math.ceil(entries.length / cols);
    const { start, end, padTop, padBottom } = windowRange(rows, CELL_H, scrollTop, size.h, 2);
    const slice = entries.slice(start * cols, end * cols);
    body = (
      <div role="listbox" aria-multiselectable aria-label="Dateien" className="fm-gridwrap">
        <div style={{ height: padTop }} />
        <div className="fm-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${CELL_W}px)` }}>
          {slice.map((entry) => (
            <div key={entry.id} className={`fm-tile ${rowCls(entry)}`} {...itemProps(entry)} title={entry.name}>
              <div className="fm-tile-icon">
                <Thumb entry={entry} size={46} />
              </div>
              <span className="fm-tile-name">{entry.name}</span>
            </div>
          ))}
        </div>
        <div style={{ height: padBottom }} />
      </div>
    );
  }

  const totalSel = selected.reduce((s, e) => s + (e.kind === 'file' ? e.size : 0), 0);

  return (
    <div
      className="app-root fm-root"
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        const t = e.target as HTMLElement;
        if (!t.closest('input, textarea, select, button')) rootRef.current?.focus({ preventScroll: true });
      }}
    >
      <div className="ui-toolbar fm-toolbar">
        <IconButton icon="arrowLeft" label="Zurück (Alt+Links)" onClick={goBack} disabled={hist.idx <= 0} />
        <IconButton icon="arrowRight" label="Vorwärts (Alt+Rechts)" onClick={goForward} disabled={hist.idx >= hist.stack.length - 1} />
        <IconButton icon="arrowUp" label="Übergeordneter Ordner (Rücktaste)" onClick={goUp} disabled={cwd === '/' || searching} />
        <nav className="fm-crumbs" aria-label="Pfad">
          {searching ? (
            <span className="fm-crumb on">Suchergebnisse ({entries.length})</span>
          ) : (
            crumbs(cwd).map((c, i, all) => (
              <span key={c.path} className="fm-crumb-wrap">
                {i > 0 && <Icon name="chevronRight" size={12} className="fm-crumb-sep" />}
                <button
                  type="button"
                  className={`fm-crumb ${i === all.length - 1 ? 'on' : ''} ${dragUI?.target === c.path ? 'drop' : ''}`}
                  data-drop={c.path}
                  onClick={() => navigate(c.path)}
                >
                  {c.name}
                </button>
              </span>
            ))
          )}
        </nav>
        <div className="fm-search">
          <Icon name="search" size={14} />
          <input
            ref={searchRef}
            className="ui-input"
            placeholder="Namen und Inhalte durchsuchen"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('');
                rootRef.current?.focus();
              }
            }}
            aria-label="Dateien durchsuchen"
          />
          {query && <IconButton icon="close" label="Suche leeren" onClick={() => setQuery('')} />}
        </div>
      </div>
      <div className="ui-toolbar fm-toolbar2">
        {inTrash ? (
          <>
            <button className="ui-btn sm" type="button" disabled={!selection.some((p) => byPath.get(p)?.trashedFrom)} onClick={() => void restore(selection.filter((p) => byPath.get(p)?.trashedFrom))}>
              <Icon name="undo" size={14} /> Wiederherstellen
            </button>
            <button className="ui-btn sm" type="button" disabled={!selection.length} onClick={() => void deletePermanently(selection)}>
              <Icon name="trash" size={14} /> Endgültig löschen
            </button>
            <button className="ui-btn sm danger" type="button" disabled={!entries.length} onClick={() => void emptyTrash()}>
              <Icon name="trash" size={14} /> Papierkorb leeren
            </button>
          </>
        ) : (
          <>
            <IconButton icon="folder" label="Neuer Ordner (Strg+Umschalt+N)" onClick={() => void newFolder()} disabled={searching} />
            <IconButton icon="upload" label="Dateien importieren" onClick={() => void doImport()} disabled={searching} />
            {canPickDirectory() && <IconButton icon="folderOpen" label="Lokalen Ordner importieren" onClick={() => void importFolder()} disabled={searching} />}
            <span className="ui-sep" />
            <IconButton icon="scissors" label="Ausschneiden (Strg+X)" onClick={() => copyToClipboard('cut')} disabled={!selection.length} />
            <IconButton icon="copy" label="Kopieren (Strg+C)" onClick={() => copyToClipboard('copy')} disabled={!selection.length} />
            <IconButton icon="layers" label={clip.mode ? `Einfügen: ${clip.paths.length} Element(e) (Strg+V)` : 'Einfügen (Strg+V)'} onClick={() => void paste()} disabled={!clip.mode || searching} />
            <IconButton icon="edit" label="Umbenennen (F2)" onClick={() => selection[0] && void rename(selection[0])} disabled={selection.length !== 1} />
            <IconButton icon="download" label="Exportieren" onClick={() => void exportPaths()} disabled={!selection.length} />
            <IconButton icon="trash" label="In den Papierkorb (Entf)" onClick={() => deleteSelection()} disabled={!selection.length} />
          </>
        )}
        <span className="ui-spacer" />
        {query && (
          <Segmented
            value={scope}
            onChange={setScope}
            label="Suchbereich"
            options={[
              { value: 'all', label: 'Überall' },
              { value: 'here', label: 'Dieser Ordner' },
            ]}
          />
        )}
        <Segmented
          value={prefs.view}
          onChange={(view) => setPrefs({ view })}
          label="Ansicht"
          options={[
            { value: 'list', label: '', icon: 'list', title: 'Liste' },
            { value: 'grid', label: '', icon: 'grid', title: 'Raster' },
          ]}
        />
        <IconButton icon="eye" label={prefs.preview ? 'Vorschau ausblenden' : 'Vorschau einblenden'} active={prefs.preview} onClick={() => setPrefs({ preview: !prefs.preview })} />
      </div>
      <div className="app-body fm-body">
        <nav className="fm-side" aria-label="Orte">
          {SIDEBAR.map((s) => (
            <button
              key={s.path}
              type="button"
              className={`fm-side-item ${cwd === s.path && !searching ? 'on' : ''} ${dragUI?.target === s.path || hostDrop === s.path ? 'drop' : ''}`}
              data-drop={s.path}
              onClick={() => navigate(s.path)}
            >
              <Icon name={s.icon} size={16} />
              {s.label}
            </button>
          ))}
          <div className="fm-side-sep" />
          <button
            type="button"
            className={`fm-side-item ${inTrash ? 'on' : ''} ${dragUI?.target === TRASH_PATH ? 'drop' : ''}`}
            data-drop={TRASH_PATH}
            onClick={() => navigate(TRASH_PATH)}
          >
            <Icon name="trash" size={16} />
            Papierkorb
            {vfs.list(TRASH_PATH).length > 0 && <span className="fm-count">{vfs.list(TRASH_PATH).length}</span>}
          </button>
          <div className="ui-spacer" />
          <StorageInfo persistent={persistent} v={v} />
        </nav>
        <div
          className={`fm-main ${hostDrop === cwd ? 'hostdrop' : ''}`}
          ref={scrollRef}
          onClick={() => setSel([])}
          onContextMenu={bgMenu}
          onDragOver={onHostDragOver}
          onDragLeave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setHostDrop(null);
          }}
          onDrop={(e) => void onHostDrop(e)}
          data-drop={searching ? undefined : cwd}
        >
          {body}
        </div>
        {prefs.preview && <Preview entries={selected} inTrash={inTrash} onOpen={openEntry} onRestore={(p) => void restore(p)} />}
      </div>
      <footer className="fm-status">
        <span>
          {entries.length} {entries.length === 1 ? 'Element' : 'Elemente'}
          {selection.length > 0 && ` - ${selection.length} ausgewählt${totalSel ? ` (${formatBytes(totalSel)})` : ''}`}
        </span>
        {clip.mode && (
          <span className="fm-clip">
            <Icon name={clip.mode === 'cut' ? 'scissors' : 'copy'} size={12} /> {clip.paths.length} in der Zwischenablage
            <button type="button" onClick={() => clipboard.set({ mode: null, paths: [] })} aria-label="Zwischenablage leeren">
              <Icon name="close" size={11} />
            </button>
          </span>
        )}
        <span className="ui-spacer" />
        <span className="ui-muted">Pinch oder Tippen wählt, zweites Tippen öffnet. Ziehen verschiebt, mit Strg kopiert.</span>
      </footer>
      {dragUI && (
        <div className="fm-ghost" style={{ transform: `translate(${dragUI.x + 14}px, ${dragUI.y + 10}px)` }}>
          <Icon name="layers" size={14} />
          {dragUI.count} {dragUI.count === 1 ? 'Element' : 'Elemente'}
          {dragUI.target ? ` nach ${dragUI.target === TRASH_PATH ? 'Papierkorb' : dragUI.target.split('/').pop() || 'Start'}` : ''}
        </div>
      )}
    </div>
  );
}

function StorageInfo({ persistent, v }: { persistent: boolean; v: number }) {
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const usage = useMemo(() => vfs.usage(), [v]);
  useEffect(() => {
    let alive = true;
    void navigator.storage
      ?.estimate?.()
      .then((e) => alive && setEst({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [v]);
  const pct = est && est.quota ? Math.min(100, (est.usage / est.quota) * 100) : 0;
  return (
    <div className="fm-storage">
      <div className="fm-storage-head">
        <Icon name="storage" size={14} /> {formatBytes(usage.bytes)} in {usage.files} Dateien
      </div>
      {est && est.quota > 0 && (
        <>
          <div className="fm-storage-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <div className="ui-muted fm-storage-sub">
            {formatBytes(est.usage)} von {formatBytes(est.quota)} Browser-Speicher
          </div>
        </>
      )}
      {!persistent && <div className="ui-badge warn">Nur temporär gespeichert</div>}
    </div>
  );
}
