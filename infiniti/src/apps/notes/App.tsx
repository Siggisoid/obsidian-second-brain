// Notizen: Markdown notes, tasks, folders, tags and sketches.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppProps } from '../types';
import { logAction } from '../../core/actionlog';
import { confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { basename, dirname, joinPath, useVfsVersion, validateName, vfs, vfsVersion, type VNode } from '../../core/storage/vfs';
import { useStore } from '../../core/store';
import { extOf, formatDate, formatDateTime, localDateStamp, parseJSON, safeStorage } from '../../core/util';
import { setCloseGuard, setWindowTitle, useWindowArgs } from '../../shell/wm';
import { Empty, Icon, IconButton, openContextMenu, Segmented, Select, type MenuItem } from '../../ui';
import { useElementSize } from '../files/hooks';
import { parseTags } from '../files/logic';
import { markdownToHtmlDocument, markdownToText, snippetOf } from './markdown';
import { allNotes, isNoteName, NOTES_DIR, noteTitle, safeTitle, SKETCH_EXT } from './notesFs';
import { parseSketch, renderSketch, emptySketch } from './sketch';
import { SketchEditor, type EditorHandle } from './SketchEditor';
import { TextEditor, type EditMode } from './TextEditor';
import './notes.css';

type Filter = { kind: 'all' } | { kind: 'pinned' } | { kind: 'fav' } | { kind: 'folder'; path: string } | { kind: 'tag'; tag: string };
type SortKey = 'modified' | 'title' | 'created';
type Status = 'saved' | 'dirty' | 'saving' | 'error';

interface Prefs {
  mode: EditMode;
  sort: SortKey;
}
const PREFS_KEY = 'infiniti.notes.prefs.v1';
const LAST_KEY = 'infiniti.notes.last';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

interface CacheEntry {
  mod: number;
  text?: string;
  preview?: string;
}

/** Text snippets (and sketch thumbnails) of the given notes, loaded lazily. */
function useNoteCache(notes: VNode[]) {
  const [cache, setCache] = useState<Map<string, CacheEntry>>(() => new Map());
  const sig = notes.map((n) => `${n.id}:${n.modified}`).join('|');
  useEffect(() => {
    let alive = true;
    void (async () => {
      const next = new Map<string, CacheEntry>();
      let changed = false;
      for (const n of notes) {
        const old = cache.get(n.id);
        if (old && old.mod === n.modified) {
          next.set(n.id, old);
          continue;
        }
        changed = true;
        const entry: CacheEntry = { mod: n.modified };
        try {
          if (extOf(n.name) === SKETCH_EXT) {
            if (n.size < 8_000_000) entry.preview = parseSketch(await vfs.readText(vfs.pathOf(n))).preview;
          } else if (n.size < 1_000_000) entry.text = await vfs.readText(vfs.pathOf(n));
        } catch {
          /* unreadable */
        }
        next.set(n.id, entry);
        if (!alive) return;
      }
      if (alive && (changed || next.size !== cache.size)) setCache(next);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return cache;
}

function noteFolders(): string[] {
  return vfs
    .walk(NOTES_DIR, (n) => n.kind === 'dir')
    .map((n) => vfs.pathOf(n))
    .filter((p) => !p.split('/').some((s) => s.startsWith('.')))
    .sort((a, b) => collator.compare(a, b));
}

export default function NotesApp({ winId }: AppProps) {
  const { args, rev } = useWindowArgs(winId);
  const v = useVfsVersion();
  const ready = useStore(vfsVersion, (s) => s.ready);
  const [prefs, setPrefsState] = useState<Prefs>(() => ({ mode: 'split', sort: 'modified', ...parseJSON<Partial<Prefs>>(safeStorage.get(PREFS_KEY), {}) }));
  const setPrefs = (p: Partial<Prefs>) =>
    setPrefsState((cur) => {
      const next = { ...cur, ...p };
      safeStorage.set(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('saved');
  const [stats, setStats] = useState({ words: 0, chars: 0 });
  const [titleDraft, setTitleDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [showList, setShowList] = useState(true);
  const editorRef = useRef<EditorHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const { w } = useElementSize(rootRef);
  const compact = w > 0 && w < 700;

  const notes = useMemo(() => (ready ? allNotes() : []), [ready, v]);
  const cache = useNoteCache(notes);
  const folders = useMemo(() => (ready ? noteFolders() : []), [ready, v]);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of notes) for (const t of n.tags) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => collator.compare(a[0], b[0]));
  }, [notes]);

  const currentNode = current ? vfs.resolve(current) : null;
  const isSketch = !!current && extOf(current) === SKETCH_EXT;
  const pinned = !!currentNode?.meta?.pinned;
  const favorite = !!currentNode?.meta?.favorite;

  // ---- open / switch notes ----
  const openNote = useCallback(async (path: string | null) => {
    if (path === current) return;
    if (editorRef.current) await editorRef.current.flush();
    setCurrent(path);
    setStatus('saved');
    if (path) safeStorage.set(LAST_KEY, path);
    setShowList(false);
  }, [current]);

  // Launch args or first start.
  useEffect(() => {
    if (!ready) return;
    const p = typeof args?.path === 'string' ? args.path : null;
    if (p && vfs.resolve(p)?.kind === 'file') {
      void openNote(p);
      return;
    }
    if (current) return;
    const last = safeStorage.get(LAST_KEY);
    const fallback = [last, '/Notizen/Willkommen.md'].find((x) => x && vfs.resolve(x)?.kind === 'file') ?? (notes[0] ? vfs.pathOf(notes[0]) : null);
    if (fallback) void openNote(fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ready]);

  // Current note renamed/moved/deleted elsewhere.
  useEffect(() => {
    if (!ready || !current || vfs.resolve(current)) return;
    setCurrent(null);
  }, [v, ready, current]);

  useEffect(() => {
    setTitleDraft(current ? noteTitle(current) : '');
    setTagDraft(currentNode?.tags.join(', ') ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, currentNode?.modified]);

  useEffect(() => {
    setWindowTitle(winId, current ? `${noteTitle(current)} - Notizen` : 'Notizen');
  }, [winId, current]);

  useEffect(() => {
    setCloseGuard(winId, async () => {
      const ok = (await editorRef.current?.flush()) ?? true;
      if (ok) return true;
      return confirmDialog({ title: 'Nicht gespeichert', message: 'Die Notiz konnte nicht gespeichert werden. Trotzdem schließen?', confirmLabel: 'Schließen', danger: true });
    });
    return () => setCloseGuard(winId, null);
  }, [winId]);

  // ---- list ----
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = notes.filter((n) => {
      if (filter.kind === 'pinned' && !n.meta?.pinned) return false;
      if (filter.kind === 'fav' && !n.meta?.favorite) return false;
      if (filter.kind === 'tag' && !n.tags.includes(filter.tag)) return false;
      if (filter.kind === 'folder') {
        const p = vfs.pathOf(n);
        if (!p.startsWith(filter.path + '/')) return false;
      }
      if (!q) return true;
      if (noteTitle(n.name).toLowerCase().includes(q) || n.tags.some((t) => t.includes(q))) return true;
      return !!cache.get(n.id)?.text?.toLowerCase().includes(q);
    });
    list = [...list].sort((a, b) => {
      const pa = a.meta?.pinned ? 1 : 0;
      const pb = b.meta?.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (prefs.sort === 'title') return collator.compare(noteTitle(a.name), noteTitle(b.name));
      if (prefs.sort === 'created') return b.created - a.created;
      return b.modified - a.modified;
    });
    return list;
  }, [notes, filter, query, cache, prefs.sort]);

  const targetDir = filter.kind === 'folder' ? filter.path : NOTES_DIR;

  // ---- actions ----
  const newNote = async () => {
    try {
      await vfs.mkdir(targetDir, true);
      const name = vfs.uniqueName(targetDir, 'Neue Notiz.md');
      const path = joinPath(targetDir, name);
      await vfs.write(path, '', { mime: 'text/markdown', tags: filter.kind === 'tag' ? [filter.tag] : [] });
      await openNote(path);
      setTimeout(() => {
        titleRef.current?.focus();
        titleRef.current?.select();
      }, 60);
    } catch (e) {
      notify({ title: 'Notiz nicht erstellt', body: errMsg(e), tone: 'error' });
    }
  };

  const newSketch = async () => {
    try {
      const name = vfs.uniqueName(targetDir, `Skizze ${localDateStamp()}${SKETCH_EXT}`);
      const path = joinPath(targetDir, name);
      await vfs.write(path, JSON.stringify(emptySketch('dark')), { mime: 'application/json' });
      await openNote(path);
    } catch (e) {
      notify({ title: 'Skizze nicht erstellt', body: errMsg(e), tone: 'error' });
    }
  };

  const newFolder = async () => {
    const base = filter.kind === 'folder' ? filter.path : NOTES_DIR;
    const name = await promptDialog({ title: 'Neuer Notizordner', message: `In ${base}`, value: 'Neuer Ordner', confirmLabel: 'Erstellen' });
    if (name === null) return;
    const clean = name.trim();
    const err = validateName(clean) ?? (clean.startsWith('.') ? 'Name darf nicht mit einem Punkt beginnen' : null);
    if (err) return notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    const path = joinPath(base, clean);
    if (vfs.resolve(path)) return notify({ title: 'Name vergeben', body: `"${clean}" existiert bereits.`, tone: 'warn' });
    await vfs.mkdir(path);
    setFilter({ kind: 'folder', path });
  };

  const commitTitle = async () => {
    if (!current) return;
    const ext = extOf(current);
    const t = safeTitle(titleDraft, noteTitle(current));
    if (t === noteTitle(current)) {
      setTitleDraft(t);
      return;
    }
    const newName = t + ext;
    const err = validateName(newName);
    if (err) {
      notify({ title: 'Ungültiger Titel', body: err, tone: 'warn' });
      setTitleDraft(noteTitle(current));
      return;
    }
    if (vfs.resolve(joinPath(dirname(current), newName))) {
      notify({ title: 'Titel vergeben', body: `In diesem Ordner gibt es schon "${t}".`, tone: 'warn' });
      setTitleDraft(noteTitle(current));
      return;
    }
    try {
      await editorRef.current?.flush();
      await vfs.rename(current, newName);
      const np = joinPath(dirname(current), newName);
      setCurrent(np);
      safeStorage.set(LAST_KEY, np);
    } catch (e) {
      notify({ title: 'Umbenennen fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const commitTags = async () => {
    if (!current || !currentNode) return;
    const next = parseTags(tagDraft);
    if (next.join(',') === currentNode.tags.join(',')) return;
    await editorRef.current?.flush();
    await vfs.setMeta(current, {}, next);
  };

  const toggleMeta = async (path: string, key: 'pinned' | 'favorite') => {
    const n = vfs.resolve(path);
    if (!n) return;
    if (path === current) await editorRef.current?.flush();
    await vfs.setMeta(path, { [key]: !n.meta?.[key] });
  };

  const deleteNote = async (path: string) => {
    const ok = await confirmDialog({
      title: `"${noteTitle(path)}" löschen?`,
      message: 'Die Notiz wird in den Papierkorb verschoben und kann dort wiederhergestellt werden.',
      confirmLabel: 'In den Papierkorb',
    });
    if (!ok) return;
    if (path === current) {
      await editorRef.current?.flush();
      const idx = visible.findIndex((n) => vfs.pathOf(n) === path);
      const next = visible[idx + 1] ?? visible[idx - 1];
      setCurrent(next ? vfs.pathOf(next) : null);
    }
    try {
      await vfs.trash(path);
      logAction('notizen', `Notiz gelöscht: ${basename(path)}`);
    } catch (e) {
      notify({ title: 'Löschen fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const duplicateNote = async (path: string) => {
    if (path === current) await editorRef.current?.flush();
    try {
      const n = await vfs.copy(path, dirname(path), `${noteTitle(path)} (Kopie)${extOf(path)}`);
      await openNote(vfs.pathOf(n));
    } catch (e) {
      notify({ title: 'Duplizieren fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const moveNote = async (path: string, dest: string) => {
    if (path === current) await editorRef.current?.flush();
    try {
      const n = await vfs.move(path, dest);
      if (path === current) setCurrent(vfs.pathOf(n));
    } catch (e) {
      notify({ title: 'Verschieben fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const exportNote = async (path: string, format: 'md' | 'txt' | 'html' | 'png' | 'isketch') => {
    if (path === current) await editorRef.current?.flush();
    const title = noteTitle(path);
    try {
      if (format === 'png' || format === 'isketch') {
        const raw = await vfs.readText(path);
        if (format === 'isketch') {
          await saveFile(new Blob([raw], { type: 'application/json' }), basename(path));
          return;
        }
        const canvas = renderSketch(parseSketch(raw), 1600);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
        if (blob) await saveFile(blob, `${title}.png`);
        return;
      }
      const text = await vfs.readText(path);
      if (format === 'md') await saveFile(new Blob([text], { type: 'text/markdown' }), `${title}.md`);
      else if (format === 'txt') await saveFile(new Blob([extOf(path) === '.md' ? markdownToText(text) : text], { type: 'text/plain' }), `${title}.txt`);
      else await saveFile(new Blob([markdownToHtmlDocument(title, text)], { type: 'text/html' }), `${title}.html`);
    } catch (e) {
      notify({ title: 'Export fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const exportItems = (path: string): MenuItem[] =>
    extOf(path) === SKETCH_EXT
      ? [
          { label: 'Als PNG-Bild exportieren', icon: 'image', onSelect: () => void exportNote(path, 'png') },
          { label: 'Als Skizzendatei (.isketch)', icon: 'download', onSelect: () => void exportNote(path, 'isketch') },
        ]
      : [
          ...(extOf(path) === '.md' ? [{ label: 'Als Markdown (.md)', icon: 'download', onSelect: () => void exportNote(path, 'md') }] : []),
          { label: 'Als Text (.txt)', icon: 'file', onSelect: () => void exportNote(path, 'txt') },
          { label: 'Als Webseite (.html)', icon: 'globe', onSelect: () => void exportNote(path, 'html') },
        ];

  const noteMenu = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    const n = vfs.resolve(path);
    if (!n) return;
    const dests = [NOTES_DIR, ...folders].filter((f) => f !== dirname(path)).slice(0, 12);
    openContextMenu(e, [
      { label: 'Öffnen', icon: 'note', onSelect: () => void openNote(path) },
      { label: n.meta?.pinned ? 'Nicht mehr anheften' : 'Anheften', icon: 'target', onSelect: () => void toggleMeta(path, 'pinned') },
      { label: n.meta?.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten', icon: 'star', onSelect: () => void toggleMeta(path, 'favorite') },
      { label: 'Duplizieren', icon: 'copy', onSelect: () => void duplicateNote(path) },
      { separator: true, label: '' },
      ...dests.map((d) => ({ label: `Verschieben nach ${d === NOTES_DIR ? 'Notizen' : d.slice(NOTES_DIR.length + 1)}`, icon: 'move', onSelect: () => void moveNote(path, d) })),
      { separator: true, label: '' },
      ...exportItems(path),
      { separator: true, label: '' },
      { label: 'In den Papierkorb', icon: 'trash', danger: true, onSelect: () => void deleteNote(path) },
    ]);
  };

  const folderMenu = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    openContextMenu(e, [
      {
        label: 'Umbenennen',
        icon: 'edit',
        onSelect: async () => {
          const name = await promptDialog({ title: 'Ordner umbenennen', value: basename(path), confirmLabel: 'Umbenennen' });
          if (name === null || !name.trim() || name.trim() === basename(path)) return;
          if (current?.startsWith(path + '/')) await editorRef.current?.flush();
          try {
            await vfs.rename(path, name.trim());
            const np = joinPath(dirname(path), name.trim());
            if (current?.startsWith(path + '/')) setCurrent(np + current.slice(path.length));
            setFilter({ kind: 'folder', path: np });
          } catch (err) {
            notify({ title: 'Umbenennen fehlgeschlagen', body: errMsg(err), tone: 'error' });
          }
        },
      },
      {
        label: 'Ordner löschen',
        icon: 'trash',
        danger: true,
        onSelect: async () => {
          const count = vfs.walk(path, (n) => n.kind === 'file').length;
          const ok = await confirmDialog({
            title: `Ordner "${basename(path)}" löschen?`,
            message: `Der Ordner und ${count} Datei(en) darin werden in den Papierkorb verschoben.`,
            confirmLabel: 'In den Papierkorb',
          });
          if (!ok) return;
          if (current?.startsWith(path + '/')) {
            await editorRef.current?.flush();
            setCurrent(null);
          }
          await vfs.trash(path);
          setFilter({ kind: 'all' });
        },
      },
    ]);
  };

  const importNotes = async () => {
    const files = await pickFiles({ accept: '.md,.txt,.isketch,text/markdown,text/plain', multiple: true });
    const ok = files.filter((f) => isNoteName(f.name));
    if (files.length && !ok.length) return notify({ title: 'Nicht unterstützt', body: 'Importiert werden .md, .txt und .isketch.', tone: 'warn' });
    if (!ok.length) return;
    const nodes = await importFiles(ok, targetDir);
    if (nodes[0]) await openNote(vfs.pathOf(nodes[0]));
  };

  // ---- render ----
  const statusLabel = { saved: 'Gespeichert', dirty: 'Ungespeichert', saving: 'Speichert...', error: 'Fehler beim Speichern' }[status];
  const showSidebar = !compact && w >= 860;
  const listVisible = !compact || showList || !current;
  const editorVisible = !compact || (!showList && !!current);
  const onStatus = useCallback((s: Status) => setStatus(s), []);
  const onStats = useCallback((words: number, chars: number) => setStats({ words, chars }), []);

  const filterLabel =
    filter.kind === 'all' ? 'Alle Notizen' : filter.kind === 'pinned' ? 'Angeheftet' : filter.kind === 'fav' ? 'Favoriten' : filter.kind === 'tag' ? `#${filter.tag}` : basename(filter.path);

  return (
    <div className="app-root nt-root" ref={rootRef}>
      <div className="app-body">
        {showSidebar && (
          <nav className="nt-side" aria-label="Notizen filtern">
            <button type="button" className={`nt-side-item ${filter.kind === 'all' ? 'on' : ''}`} onClick={() => setFilter({ kind: 'all' })}>
              <Icon name="note" size={16} /> Alle Notizen <span className="nt-count">{notes.length}</span>
            </button>
            <button type="button" className={`nt-side-item ${filter.kind === 'pinned' ? 'on' : ''}`} onClick={() => setFilter({ kind: 'pinned' })}>
              <Icon name="target" size={16} /> Angeheftet <span className="nt-count">{notes.filter((n) => n.meta?.pinned).length}</span>
            </button>
            <button type="button" className={`nt-side-item ${filter.kind === 'fav' ? 'on' : ''}`} onClick={() => setFilter({ kind: 'fav' })}>
              <Icon name="star" size={16} /> Favoriten <span className="nt-count">{notes.filter((n) => n.meta?.favorite).length}</span>
            </button>
            <div className="nt-side-head">
              Ordner
              <IconButton icon="plus" label="Neuer Ordner" onClick={() => void newFolder()} />
            </div>
            {folders.length === 0 && <div className="nt-side-hint">Noch keine Ordner.</div>}
            {folders.map((f) => {
              const depth = f.split('/').length - 3;
              return (
                <button
                  key={f}
                  type="button"
                  className={`nt-side-item ${filter.kind === 'folder' && filter.path === f ? 'on' : ''}`}
                  style={{ paddingLeft: 10 + depth * 14 }}
                  onClick={() => setFilter({ kind: 'folder', path: f })}
                  onContextMenu={(e) => folderMenu(e, f)}
                >
                  <Icon name="folder" size={15} /> <span className="nt-ellipsis">{basename(f)}</span>
                </button>
              );
            })}
            {tags.length > 0 && <div className="nt-side-head">Tags</div>}
            <div className="nt-tags">
              {tags.map(([t, c]) => (
                <button key={t} type="button" className={`nt-tag ${filter.kind === 'tag' && filter.tag === t ? 'on' : ''}`} onClick={() => setFilter({ kind: 'tag', tag: t })} title={`${c} Notiz(en)`}>
                  #{t}
                </button>
              ))}
            </div>
          </nav>
        )}
        {listVisible && (
          <section className="nt-list" aria-label="Notizliste">
            <div className="nt-list-head">
              <div className="nt-list-title">
                <h3>{filterLabel}</h3>
                <span className="ui-muted">{visible.length}</span>
                {!showSidebar && (
                  <IconButton
                    icon="sliders"
                    label="Filter"
                    onClick={(e) =>
                      openContextMenu(e, [
                        { label: 'Alle Notizen', icon: 'note', onSelect: () => setFilter({ kind: 'all' }) },
                        { label: 'Angeheftet', icon: 'target', onSelect: () => setFilter({ kind: 'pinned' }) },
                        { label: 'Favoriten', icon: 'star', onSelect: () => setFilter({ kind: 'fav' }) },
                        ...folders.map((f) => ({ label: f.slice(NOTES_DIR.length + 1), icon: 'folder', onSelect: () => setFilter({ kind: 'folder', path: f }) })),
                        ...tags.map(([t]) => ({ label: `#${t}`, icon: 'tag', onSelect: () => setFilter({ kind: 'tag', tag: t }) })),
                        { separator: true, label: '' },
                        { label: 'Neuer Ordner', icon: 'plus', onSelect: () => void newFolder() },
                      ])
                    }
                  />
                )}
              </div>
              <div className="nt-search">
                <Icon name="search" size={14} />
                <input className="ui-input" placeholder="Titel, Inhalt, Tags" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Notizen durchsuchen" />
              </div>
              <div className="nt-list-actions">
                <button type="button" className="ui-btn primary sm" onClick={() => void newNote()}>
                  <Icon name="plus" size={14} /> Notiz
                </button>
                <button type="button" className="ui-btn sm" onClick={() => void newSketch()}>
                  <Icon name="pen" size={14} /> Skizze
                </button>
                <IconButton icon="upload" label="Notizen importieren (.md, .txt, .isketch)" onClick={() => void importNotes()} />
                <span className="ui-spacer" />
                <Select
                  value={prefs.sort}
                  onChange={(sort) => setPrefs({ sort })}
                  options={[
                    { value: 'modified', label: 'Geändert' },
                    { value: 'created', label: 'Erstellt' },
                    { value: 'title', label: 'Titel' },
                  ]}
                />
              </div>
            </div>
            <div className="nt-items">
              {visible.length === 0 ? (
                <Empty icon={query ? 'search' : 'note'} title={query ? 'Keine Treffer' : 'Keine Notizen'}>
                  {query ? `Keine Notiz enthält "${query}".` : 'Lege mit "Notiz" oder "Skizze" eine neue an.'}
                </Empty>
              ) : (
                visible.map((n) => {
                  const p = vfs.pathOf(n);
                  const c = cache.get(n.id);
                  const sketch = extOf(n.name) === SKETCH_EXT;
                  const folder = dirname(p) !== NOTES_DIR && filter.kind !== 'folder' ? dirname(p).slice(NOTES_DIR.length + 1) : '';
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={`nt-item ${p === current ? 'on' : ''}`}
                      onClick={() => void openNote(p)}
                      onContextMenu={(e) => noteMenu(e, p)}
                    >
                      <div className="nt-item-main">
                        <div className="nt-item-title">
                          {!!n.meta?.pinned && <Icon name="target" size={12} className="nt-pin" />}
                          {sketch && <Icon name="pen" size={12} className="ui-muted" />}
                          <span className="nt-ellipsis">{noteTitle(n.name)}</span>
                          {!!n.meta?.favorite && <Icon name="star" size={12} className="nt-star" />}
                        </div>
                        {!sketch && <div className="nt-item-snippet">{c?.text !== undefined ? snippetOf(c.text) || 'Leer' : ' '}</div>}
                        <div className="nt-item-meta">
                          {formatDate(n.modified)}
                          {folder && (
                            <span>
                              <Icon name="folder" size={11} /> {folder}
                            </span>
                          )}
                          {n.tags.slice(0, 3).map((t) => (
                            <span key={t} className="nt-item-tag">
                              #{t}
                            </span>
                          ))}
                        </div>
                      </div>
                      {sketch && c?.preview && <img className="nt-item-thumb" src={c.preview} alt="" draggable={false} />}
                    </button>
                  );
                })
              )}
            </div>
          </section>
        )}
        {editorVisible && (
          <section className="nt-main">
            {current && currentNode ? (
              <>
                <header className="nt-head">
                  {compact && <IconButton icon="arrowLeft" label="Zur Liste" onClick={() => setShowList(true)} />}
                  <input
                    ref={titleRef}
                    className="nt-title"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => void commitTitle()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') {
                        setTitleDraft(noteTitle(current));
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    aria-label="Titel der Notiz"
                  />
                  <IconButton icon="target" label={pinned ? 'Nicht mehr anheften' : 'Anheften'} active={pinned} onClick={() => void toggleMeta(current, 'pinned')} />
                  <IconButton icon="star" label={favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten'} active={favorite} onClick={() => void toggleMeta(current, 'favorite')} />
                  {!isSketch && extOf(current) === '.md' && (
                    <Segmented
                      value={prefs.mode}
                      onChange={(mode) => setPrefs({ mode })}
                      label="Ansicht"
                      options={[
                        { value: 'edit', label: 'Text', icon: 'edit' },
                        { value: 'split', label: 'Geteilt', icon: 'tile' },
                        { value: 'preview', label: 'Lesen', icon: 'eye' },
                      ]}
                    />
                  )}
                  <IconButton icon="download" label="Exportieren" onClick={(e) => openContextMenu(e, exportItems(current))} />
                  <IconButton icon="trash" label="In den Papierkorb" onClick={() => void deleteNote(current)} />
                </header>
                <div className="nt-subhead">
                  <Icon name="tag" size={13} />
                  <input
                    className="nt-taginput"
                    value={tagDraft}
                    placeholder="Tags hinzufügen, durch Komma getrennt"
                    onChange={(e) => setTagDraft(e.target.value)}
                    onBlur={() => void commitTags()}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    aria-label="Tags"
                  />
                  <span className="nt-path" title={current}>
                    {dirname(current)}
                  </span>
                </div>
                <div className="nt-editor-wrap">
                  {isSketch ? (
                    <SketchEditor key={current} ref={editorRef} path={current} onStatus={onStatus} />
                  ) : (
                    <TextEditor key={current} ref={editorRef} path={current} mode={prefs.mode} onStatus={onStatus} onStats={onStats} />
                  )}
                </div>
                <footer className="nt-foot">
                  <span className={`nt-status s-${status}`}>
                    <i /> {statusLabel}
                  </span>
                  {!isSketch && (
                    <span>
                      {stats.words} Wörter, {stats.chars} Zeichen
                    </span>
                  )}
                  <span className="ui-spacer" />
                  <span className="ui-muted">Geändert {formatDateTime(currentNode.modified)}</span>
                </footer>
              </>
            ) : (
              <Empty icon="note" title="Keine Notiz geöffnet">
                <div className="nt-empty-actions">
                  <button type="button" className="ui-btn primary" onClick={() => void newNote()}>
                    <Icon name="plus" size={15} /> Neue Notiz
                  </button>
                  <button type="button" className="ui-btn" onClick={() => void newSketch()}>
                    <Icon name="pen" size={15} /> Neue Skizze
                  </button>
                </div>
              </Empty>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
