// Galerie: all images, videos and 3D models of INFINITI in one place, grouped
// by folder or month, with search, lightbox, slideshow and simple edits.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../core/store';
import { useVfsVersion, vfs, vfsVersion } from '../../core/storage/vfs';
import { parseJSON, safeStorage } from '../../core/util';
import { setWindowTitle, useIsFocused, useWindowArgs } from '../../shell/wm';
import { Button, Empty, Icon, IconButton, openContextMenu, Segmented, Slider, type MenuItem } from '../../ui';
import type { AppProps } from '../types';
import { useBlobUrl, useElementSize } from '../files/hooks';
import { folderOf, groupMedia, isVisiblePath, matchesFilter, matchesQuery, mediaKind, type GroupMode, type MediaFilter } from './logic';
import { modelThumb } from './model3d';
import {
  canOpenInStudio,
  exportItems,
  importMedia,
  openInStudio,
  pickAndImport,
  renameItem,
  revealInFiles,
  setAsWallpaper,
  trashItems,
  type MediaItem,
} from './ops';
import { Viewer } from './Viewer';
import './gallery.css';

interface Prefs {
  filter: MediaFilter;
  group: GroupMode;
  size: number;
}
const PREFS_KEY = 'infiniti.gallery.prefs.v1';
const DEFAULT_PREFS: Prefs = { filter: 'all', group: 'folder', size: 150 };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const FILTERS: { value: MediaFilter; label: string; icon: string }[] = [
  { value: 'all', label: 'Alle', icon: 'grid' },
  { value: 'image', label: 'Bilder', icon: 'image' },
  { value: 'video', label: 'Videos', icon: 'video' },
  { value: 'model', label: '3D', icon: 'cube' },
];

// ---- lazy loading: one shared IntersectionObserver ------------------------------

const watchers = new Map<Element, (v: boolean) => void>();
let observer: IntersectionObserver | null = null;
function observe(el: Element, cb: (v: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') {
    cb(true);
    return () => {};
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) watchers.get(e.target)?.(true);
    },
    { rootMargin: '400px 0px' },
  );
  watchers.set(el, cb);
  observer.observe(el);
  return () => {
    watchers.delete(el);
    observer?.unobserve(el);
  };
}

function useSeen(ref: React.RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    return observe(el, (v) => v && setSeen(true));
  }, [ref, seen]);
  return seen;
}

function ModelThumb({ item, seen }: { item: MediaItem; seen: boolean }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!seen) return;
    let alive = true;
    void modelThumb(item.path, item).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [seen, item.path, item.modified]);
  if (src) return <img src={src} alt="" draggable={false} className="gl-thumb-model" />;
  return (
    <div className="gl-thumb-icon">
      <Icon name="cube" size={36} stroke={1.3} />
      {src === undefined && seen && <small>Vorschau...</small>}
    </div>
  );
}

function Tile({
  item,
  selected,
  selecting,
  onOpen,
  onToggle,
  onMenu,
}: {
  item: MediaItem;
  selected: boolean;
  selecting: boolean;
  onOpen: (it: MediaItem) => void;
  onToggle: (it: MediaItem, range: boolean) => void;
  onMenu: (e: React.MouseEvent, it: MediaItem) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const seen = useSeen(ref);
  const url = useBlobUrl(item.path, item, seen && item.media !== 'model');
  const [dur, setDur] = useState<number | null>(null);
  return (
    <button
      ref={ref}
      type="button"
      className={`gl-tile ${selected ? 'sel' : ''}`}
      title={item.path}
      aria-label={`${item.name}${selected ? ', ausgewählt' : ''}`}
      aria-pressed={selecting ? selected : undefined}
      onClick={(e) => {
        if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) onToggle(item, e.shiftKey);
        else onOpen(item);
      }}
      onContextMenu={(e) => onMenu(e, item)}
    >
      {item.media === 'image' && (url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : <div className="gl-thumb-icon" />)}
      {item.media === 'video' &&
        (url ? (
          <video src={url + '#t=0.5'} preload="metadata" muted playsInline onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
        ) : (
          <div className="gl-thumb-icon" />
        ))}
      {item.media === 'model' && <ModelThumb item={item} seen={seen} />}
      {item.media === 'video' && (
        <span className="gl-badge">
          <Icon name="play" size={11} />
          {dur !== null && Number.isFinite(dur) ? `${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, '0')}` : 'Video'}
        </span>
      )}
      {item.media === 'model' && <span className="gl-badge">3D</span>}
      <span className="gl-tile-name">{item.name}</span>
      {(selecting || selected) && (
        <span className={`gl-check ${selected ? 'on' : ''}`} aria-hidden>
          {selected && <Icon name="check" size={13} />}
        </span>
      )}
    </button>
  );
}

export default function GalleryApp({ winId }: AppProps) {
  const v = useVfsVersion();
  const ready = useStore(vfsVersion, (s) => s.ready);
  const { args, rev } = useWindowArgs(winId);
  const focused = useIsFocused(winId);
  const rootRef = useRef<HTMLDivElement>(null);
  const { w } = useElementSize(rootRef);

  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...parseJSON<Partial<Prefs>>(safeStorage.get(PREFS_KEY), {}) }));
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<string | null>(null);
  const [viewPath, setViewPath] = useState<string | null>(null);
  const [slideshow, setSlideshow] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [dropping, setDropping] = useState(false);
  const anchor = useRef<string | null>(null);

  useEffect(() => {
    safeStorage.set(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);
  const patchPrefs = (p: Partial<Prefs>) => setPrefs((s) => ({ ...s, ...p }));

  // Every media file in the VFS (outside the trash and hidden folders).
  const all = useMemo<MediaItem[]>(() => {
    if (!ready) return [];
    const out: MediaItem[] = [];
    for (const n of vfs.walk('/', (x) => x.kind === 'file')) {
      const path = vfs.pathOf(n);
      if (!isVisiblePath(path)) continue;
      const kind = mediaKind({ name: n.name, mime: n.mime, path });
      if (kind) out.push({ ...n, path, media: kind });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, ready]);

  const counts = useMemo(() => {
    const c = { image: 0, video: 0, model: 0 };
    for (const i of all) c[i.media]++;
    return c;
  }, [all]);

  const folders = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of all) {
      const f = folderOf(i.path);
      m.set(f, (m.get(f) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de', { numeric: true }));
  }, [all]);

  const visible = useMemo(
    () =>
      all.filter(
        (i) => matchesFilter(i.media, prefs.filter) && matchesQuery(i, query) && (!scope || folderOf(i.path) === scope || i.path.startsWith(scope + '/')),
      ),
    [all, prefs.filter, query, scope],
  );
  const groups = useMemo(() => groupMedia(visible, prefs.group), [visible, prefs.group]);
  const ordered = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  // Launch args: a file to show, a filter, or a slideshow.
  useEffect(() => {
    if (!ready || !args) return;
    if (typeof args.filter === 'string' && ['all', 'image', 'video', 'model'].includes(args.filter)) patchPrefs({ filter: args.filter as MediaFilter });
    if (typeof args.path === 'string' && vfs.resolve(args.path)) {
      const n = vfs.resolve(args.path)!;
      if (mediaKind({ name: n.name, mime: n.mime, path: args.path })) {
        setQuery('');
        setScope(null);
        patchPrefs({ filter: 'all' });
        setSlideshow(false);
        setViewPath(args.path);
      }
    }
    if (args.slideshow) {
      const folder = typeof args.folder === 'string' && vfs.resolve(args.folder) ? args.folder : null;
      setScope(folder);
      setQuery('');
      patchPrefs({ filter: 'image' });
      setSlideshow(true);
      setViewPath('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ready]);

  // Start the slideshow at the first image once the list is known.
  useEffect(() => {
    if (viewPath !== '' || !slideshow) return;
    const first = ordered.find((i) => i.media === 'image');
    if (first) setViewPath(first.path);
    else if (ready) {
      setSlideshow(false);
      setViewPath(null);
    }
  }, [viewPath, slideshow, ordered, ready]);

  // Keep the viewer on a valid item when files vanish.
  const lastIndex = useRef(0);
  useEffect(() => {
    if (!viewPath) return;
    const i = ordered.findIndex((x) => x.path === viewPath);
    if (i >= 0) {
      lastIndex.current = i;
      return;
    }
    // Item no longer listed (trashed, renamed or filtered out elsewhere).
    const fallback = ordered[Math.min(lastIndex.current, ordered.length - 1)];
    setViewPath(fallback ? fallback.path : null);
  }, [ordered, viewPath]);

  const viewItems = useMemo(() => {
    if (!viewPath) return ordered;
    // A file opened directly might be filtered out: show it anyway.
    if (ordered.some((i) => i.path === viewPath)) return ordered;
    const extra = all.find((i) => i.path === viewPath);
    return extra ? [extra, ...ordered] : ordered;
  }, [ordered, all, viewPath]);

  useEffect(() => {
    const it = viewPath ? all.find((i) => i.path === viewPath) : null;
    setWindowTitle(winId, it ? `${it.name} - Galerie` : 'Galerie');
  }, [winId, viewPath, all]);

  // Drop selection entries that no longer exist.
  useEffect(() => {
    setSelected((s) => {
      const alive = new Set([...s].filter((p) => all.some((i) => i.path === p)));
      return alive.size === s.size ? s : alive;
    });
  }, [all]);

  const toggle = useCallback(
    (it: MediaItem, range: boolean) => {
      setSelecting(true);
      setSelected((s) => {
        const next = new Set(s);
        if (range && anchor.current) {
          const a = ordered.findIndex((i) => i.path === anchor.current);
          const b = ordered.findIndex((i) => i.path === it.path);
          if (a >= 0 && b >= 0) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(ordered[i].path);
            return next;
          }
        }
        if (next.has(it.path)) next.delete(it.path);
        else next.add(it.path);
        anchor.current = it.path;
        return next;
      });
    },
    [ordered],
  );

  const endSelect = () => {
    setSelecting(false);
    setSelected(new Set());
    anchor.current = null;
  };
  const selectedItems = useMemo(() => all.filter((i) => selected.has(i.path)), [all, selected]);

  const open = useCallback((it: MediaItem) => {
    setSlideshow(false);
    setViewPath(it.path);
  }, []);

  const tileMenu = useCallback(
    (e: React.MouseEvent, it: MediaItem) => {
      const items: MenuItem[] = [{ label: 'Öffnen', icon: 'eye', onSelect: () => open(it) }];
      if (it.media === 'image') items.push({ label: 'Als Hintergrund festlegen', icon: 'image', onSelect: () => setAsWallpaper(it) });
      if (canOpenInStudio(it)) items.push({ label: 'Im 3D Studio öffnen', icon: 'cube', onSelect: () => openInStudio(it) });
      items.push(
        { label: 'Umbenennen', icon: 'edit', onSelect: () => void renameItem(it) },
        { label: 'Exportieren', icon: 'download', onSelect: () => void exportItems([it]) },
        { label: 'Im Ordner zeigen', icon: 'folderOpen', onSelect: () => revealInFiles(it) },
        { label: selected.has(it.path) ? 'Auswahl aufheben' : 'Auswählen', icon: 'check', onSelect: () => toggle(it, false) },
        { separator: true, label: '' },
        { label: 'In Papierkorb', icon: 'trash', danger: true, onSelect: () => void trashItems([it]) },
      );
      openContextMenu(e, items);
    },
    [open, selected, toggle],
  );

  // ---- drag and drop from the host system ----
  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };
  const onDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    setDropping(false);
    void importMedia([...e.dataTransfer.files]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (viewPath !== null) return;
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.key === 'Escape' && selecting) {
      endSelect();
      e.preventDefault();
    } else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
      setSelecting(true);
      setSelected(new Set(ordered.map((i) => i.path)));
      e.preventDefault();
    } else if (e.key === 'Delete' && selectedItems.length) {
      void trashItems(selectedItems).then((ok) => ok && endSelect());
      e.preventDefault();
    }
  };

  const showSide = w >= 820;
  const total = all.length;

  return (
    <div
      className="app-root gl-root"
      ref={rootRef}
      style={{ '--gl-size': `${prefs.size}px` } as React.CSSProperties}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={onDrop}
    >
      <div className="app-body">
        {showSide && (
          <nav className="gl-side" aria-label="Ordner">
            <button type="button" className={`gl-side-item ${scope === null ? 'on' : ''}`} onClick={() => setScope(null)}>
              <Icon name="grid" size={16} /> Alle Medien <span className="gl-count">{total}</span>
            </button>
            <div className="gl-side-head">Ordner</div>
            {folders.map(([f, n]) => (
              <button key={f} type="button" className={`gl-side-item ${scope === f ? 'on' : ''}`} onClick={() => setScope(f)} title={f}>
                <Icon name="folder" size={16} />
                <span className="gl-side-label">{f === '/' ? 'Hauptordner' : f.slice(f.lastIndexOf('/') + 1)}</span>
                <span className="gl-count">{n}</span>
              </button>
            ))}
            {folders.length === 0 && <div className="gl-side-hint">Noch keine Medien.</div>}
          </nav>
        )}

        <div className="gl-main">
          <div className="ui-toolbar gl-toolbar">
            {selecting ? (
              <>
                <IconButton icon="close" label="Auswahl beenden (Esc)" onClick={endSelect} />
                <b className="gl-selcount">{selected.size} ausgewählt</b>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(ordered.map((i) => i.path)))}>
                  Alle
                </Button>
                <div className="ui-spacer" />
                <Button size="sm" icon="download" disabled={!selected.size} onClick={() => void exportItems(selectedItems)}>
                  Exportieren
                </Button>
                <Button size="sm" variant="danger" icon="trash" disabled={!selected.size} onClick={() => void trashItems(selectedItems).then((ok) => ok && endSelect())}>
                  Papierkorb
                </Button>
              </>
            ) : (
              <>
                <Segmented value={prefs.filter} onChange={(f) => patchPrefs({ filter: f })} options={w < 560 ? FILTERS.map((f) => ({ value: f.value, label: f.label })) : FILTERS} label="Medientyp" />
                <div className="gl-search">
                  <Icon name="search" size={15} />
                  <input
                    className="ui-input"
                    type="search"
                    placeholder="Suchen"
                    aria-label="Medien suchen"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <div className="ui-spacer" />
                {w >= 700 && (
                  <div className="gl-size" title="Vorschaugröße">
                    <Icon name="zoomOut" size={14} />
                    <Slider min={90} max={280} step={10} value={prefs.size} onChange={(s) => patchPrefs({ size: s })} />
                    <Icon name="zoomIn" size={14} />
                  </div>
                )}
                <IconButton
                  icon={prefs.group === 'folder' ? 'folder' : 'calendar'}
                  label={prefs.group === 'folder' ? 'Gruppiert nach Ordner (umschalten auf Monat)' : 'Gruppiert nach Monat (umschalten auf Ordner)'}
                  onClick={() => patchPrefs({ group: prefs.group === 'folder' ? 'month' : 'folder' })}
                />
                <IconButton icon="check" label="Auswählen" onClick={() => setSelecting(true)} disabled={!ordered.length} />
                <IconButton
                  icon="play"
                  label="Diashow"
                  disabled={!ordered.some((i) => i.media === 'image')}
                  onClick={() => {
                    const first = ordered.find((i) => i.media === 'image');
                    if (first) {
                      setSlideshow(true);
                      setViewPath(first.path);
                    }
                  }}
                />
                <Button size="sm" icon="upload" onClick={() => void pickAndImport()}>
                  {w >= 560 ? 'Importieren' : ''}
                </Button>
              </>
            )}
          </div>

          {!showSide && scope && (
            <div className="gl-scope">
              <Icon name="folder" size={14} /> {scope}
              <IconButton icon="close" label="Alle Ordner zeigen" onClick={() => setScope(null)} />
            </div>
          )}

          <div className="gl-scroll ui-scroll">
            {!ready ? (
              <div className="gl-center-msg">Lade Medien...</div>
            ) : total === 0 ? (
              <Empty icon="image" title="Noch keine Bilder, Videos oder 3D-Modelle">
                <p>Importiere Dateien oder ziehe sie hierher. Zeichnungen aus AIR Draw und Renderings aus dem 3D Studio erscheinen automatisch.</p>
                <Button variant="primary" icon="upload" onClick={() => void pickAndImport()}>
                  Dateien importieren
                </Button>
              </Empty>
            ) : groups.length === 0 ? (
              <Empty icon="search" title="Keine Treffer">
                <p>Kein Medium passt zu Suche und Filter.</p>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setQuery('');
                    setScope(null);
                    patchPrefs({ filter: 'all' });
                  }}
                >
                  Filter zurücksetzen
                </Button>
              </Empty>
            ) : (
              groups.map((g) => (
                <section key={g.key} className="gl-group">
                  <h3 className="gl-group-head">
                    {prefs.group === 'folder' ? (
                      <button type="button" onClick={() => setScope(g.key)} title="Nur diesen Ordner zeigen">
                        {g.label}
                      </button>
                    ) : (
                      g.label
                    )}
                    <span>{g.items.length}</span>
                  </h3>
                  <div className="gl-grid">
                    {g.items.map((it) => (
                      <Tile key={it.id} item={it} selected={selected.has(it.path)} selecting={selecting} onOpen={open} onToggle={toggle} onMenu={tileMenu} />
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>

          <div className="gl-status">
            {plural(counts.image, 'Bild', 'Bilder')} · {plural(counts.video, 'Video', 'Videos')} · {plural(counts.model, '3D-Modell', '3D-Modelle')}
            {visible.length !== total && ` · ${visible.length} angezeigt`}
          </div>
        </div>
      </div>

      {viewPath && (
        <Viewer
          key={slideshow ? 'show' : 'view'}
          winId={winId}
          items={viewItems}
          path={viewPath}
          focused={focused}
          startSlideshow={slideshow}
          onNavigate={setViewPath}
          onClose={() => {
            setViewPath(null);
            setSlideshow(false);
            rootRef.current?.focus();
          }}
        />
      )}

      {dropping && (
        <div className="gl-drop">
          <Icon name="upload" size={40} />
          <b>Loslassen zum Importieren</b>
          <span>Bilder und Videos nach /Bilder, 3D-Modelle nach /Modelle</span>
        </div>
      )}
    </div>
  );
}
