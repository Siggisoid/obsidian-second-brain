// Lightbox of the Galerie: images with zoom and pan, videos, 3D models,
// slideshow, file info and non-destructive edits saved as a new copy.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../../core/dialogs';
import { formatBytes, formatDateTime } from '../../core/util';
import { subscribeHands } from '../../input/hands/service';
import { setFullscreen, useWindow } from '../../shell/wm';
import { Button, Icon, IconButton, openContextMenu, Segmented, Slider, type MenuItem } from '../../ui';
import { useBlobUrl } from '../files/hooks';
import {
  cssFilter,
  cssTransform,
  folderOf,
  isIdentity,
  NO_ADJUST,
  outputSize,
  rotateBy,
  swipeDir,
  zoomAt,
  type Adjust,
  type View,
} from './logic';
import { ModelView, type ModelStats } from './ModelView';
import {
  canOpenInStudio,
  exportItems,
  openInStudio,
  renameItem,
  revealInFiles,
  saveEditedCopy,
  setAsWallpaper,
  trashItems,
  type MediaItem,
} from './ops';

type Panel = 'none' | 'info' | 'edit';
const FIT: View = { zoom: 1, x: 0, y: 0 };
const INTERVALS = ['3', '5', '8'] as const;
type Interval = (typeof INTERVALS)[number];

const pct = (v: number) => `${Math.round(v * 100)} %`;

function useStageSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function Viewer({
  winId,
  items,
  path,
  onNavigate,
  onClose,
  focused,
  startSlideshow,
}: {
  winId: string;
  items: MediaItem[];
  path: string;
  onNavigate: (path: string) => void;
  onClose: () => void;
  focused: boolean;
  startSlideshow: boolean;
}) {
  const index = Math.max(0, items.findIndex((i) => i.path === path));
  const item = items[index] as MediaItem | undefined;
  const win = useWindow(winId);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stage = useStageSize(stageRef);

  const [view, setView] = useState<View>(FIT);
  const [adjust, setAdjust] = useState<Adjust>(NO_ADJUST);
  const [panel, setPanel] = useState<Panel>('none');
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [videoMeta, setVideoMeta] = useState<{ w: number; h: number; dur: number } | null>(null);
  const [modelStats, setModelStats] = useState<ModelStats | null>(null);
  const [dragX, setDragX] = useState(0);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState(startSlideshow);
  const [interval, setIntervalSec] = useState<Interval>('5');
  const [chromeHidden, setChromeHidden] = useState(false);

  const url = useBlobUrl(item?.path ?? null, item ?? null, !!item && item.media !== 'model');
  const images = useMemo(() => items.filter((i) => i.media === 'image'), [items]);
  const dirty = !isIdentity(adjust);

  // Reset per item.
  useEffect(() => {
    setView(FIT);
    setAdjust(NO_ADJUST);
    setNat(null);
    setVideoMeta(null);
    setModelStats(null);
    setDragX(0);
  }, [item?.path, item?.modified]);

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  // ---- navigation ----
  const guardLeave = useCallback(async () => {
    if (!dirty) return true;
    return confirmDialog({ title: 'Änderungen verwerfen?', message: 'Die Bearbeitung ist noch nicht gespeichert.', confirmLabel: 'Verwerfen', danger: true });
  }, [dirty]);

  const go = useCallback(
    async (dir: number) => {
      if (items.length < 2) return;
      if (!(await guardLeave())) return;
      const list = playing ? images : items;
      if (!list.length) return;
      const cur = list.findIndex((i) => i.path === path);
      const base = cur < 0 ? (dir > 0 ? -1 : 0) : cur;
      const next = list[(base + dir + list.length) % list.length];
      if (next) onNavigate(next.path);
    },
    [items, images, playing, path, onNavigate, guardLeave],
  );

  const close = useCallback(async () => {
    if (!(await guardLeave())) return;
    if (win?.fullscreen) void setFullscreen(winId, false);
    onClose();
  }, [guardLeave, onClose, win?.fullscreen, winId]);

  // ---- slideshow ----
  useEffect(() => {
    if (!playing) return;
    if (!images.length) {
      setPlaying(false);
      return;
    }
    if (item?.media !== 'image') {
      onNavigate(images[0].path);
      return;
    }
    if (images.length < 2) return;
    const t = setTimeout(() => void go(1), Number(interval) * 1000);
    return () => clearTimeout(t);
  }, [playing, interval, item?.path, item?.media, images, go, onNavigate]);

  // Hide the controls during a slideshow when the pointer rests.
  useEffect(() => {
    if (!playing) {
      setChromeHidden(false);
      return;
    }
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setChromeHidden(false);
      clearTimeout(t);
      t = setTimeout(() => setChromeHidden(true), 2500);
    };
    wake();
    const el = rootRef.current;
    el?.addEventListener('pointermove', wake);
    el?.addEventListener('keydown', wake);
    return () => {
      clearTimeout(t);
      el?.removeEventListener('pointermove', wake);
      el?.removeEventListener('keydown', wake);
    };
  }, [playing]);

  const toggleSlideshow = () => {
    if (!playing && dirty) setAdjust(NO_ADJUST);
    setPanel('none');
    setPlaying((p) => !p);
  };

  // ---- hand swipe (open palm moved quickly sideways) ----
  const swipeState = useRef({ focused, zoomed: false, last: 0, go });
  swipeState.current = { ...swipeState.current, focused, zoomed: view.zoom > 1.02, go };
  useEffect(
    () =>
      subscribeHands((frame) => {
        const s = swipeState.current;
        if (!s.focused || s.zoomed) return;
        const now = performance.now();
        if (now - s.last < 900) return;
        for (const h of frame.hands) {
          if (h.gesture !== 'open') continue;
          const vx = h.velocity.x;
          if (Math.abs(vx) > 1500 && Math.abs(vx) > 2 * Math.abs(h.velocity.y)) {
            s.last = now;
            void s.go(vx < 0 ? 1 : -1);
            return;
          }
        }
      }),
    [],
  );

  // ---- image geometry ----
  const fit = useMemo(() => {
    if (!nat || !stage.w || !stage.h) return 1;
    const o = outputSize(nat.w, nat.h, adjust.rotate);
    return Math.min(stage.w / o.w, stage.h / o.h, 1);
  }, [nat, stage.w, stage.h, adjust.rotate]);

  const setZoom = (factor: number, px = 0, py = 0) => setView((v) => (factor === 0 ? FIT : zoomAt(v, factor, px, py)));
  const actualSize = () => setView({ zoom: 1 / fit, x: 0, y: 0 });

  // Wheel zoom (needs a non-passive listener to stop page scrolling).
  useEffect(() => {
    const el = stageRef.current;
    if (!el || item?.media !== 'image') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - r.width / 2;
      const py = e.clientY - r.top - r.height / 2;
      const factor = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) * 0.0016);
      setView((v) => {
        const n = zoomAt(v, factor, px, py);
        return n.zoom < 1.001 ? FIT : n;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [item?.media]);

  // Pointer: pan when zoomed, swipe when fitted, pinch with two pointers.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ sx: number; sy: number; t: number; view: View; dist?: number; mx?: number; my?: number } | null>(null);
  const rel = (x: number, y: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: x - r.left - r.width / 2, y: y - r.top - r.height / 2 };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (item?.media !== 'image' || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (pts.length === 1) gesture.current = { sx: e.clientX, sy: e.clientY, t: performance.now(), view };
    else if (pts.length === 2) {
      const m = rel((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      gesture.current = { sx: 0, sy: 0, t: performance.now(), view, dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), mx: m.x, my: m.y };
      setDragX(0);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (pts.length >= 2 && g.dist) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const n = zoomAt(g.view, d / g.dist, g.mx ?? 0, g.my ?? 0);
      setView(n.zoom < 1.001 ? FIT : n);
      return;
    }
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (g.view.zoom > 1.02) setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    else if (items.length > 1 && !playing) setDragX(dx);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const had = pointers.current.size;
    pointers.current.delete(e.pointerId);
    if (!g) return;
    if (had === 1 && !g.dist && g.view.zoom <= 1.02) {
      const dir = swipeDir(e.clientX - g.sx, e.clientY - g.sy, performance.now() - g.t);
      setDragX(0);
      if (dir) void go(dir);
    }
    if (pointers.current.size === 0) gesture.current = null;
    else {
      const [p] = [...pointers.current.values()];
      gesture.current = { sx: p.x, sy: p.y, t: performance.now(), view };
    }
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    if (item?.media !== 'image') return;
    const p = rel(e.clientX, e.clientY);
    setView((v) => (v.zoom > 1.02 ? FIT : zoomAt(v, 2.5, p.x, p.y)));
  };

  // ---- keyboard ----
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const k = e.key;
    if (k === 'ArrowRight') void go(1);
    else if (k === 'ArrowLeft') void go(-1);
    else if (k === 'Escape') {
      if (playing) setPlaying(false);
      else if (panel !== 'none') setPanel('none');
      else void close();
    } else if (k === '+' || k === '=') setZoom(1.25);
    else if (k === '-') setZoom(0.8);
    else if (k === '0') setZoom(0);
    else if (k === ' ' && item?.media === 'image') toggleSlideshow();
    else if (k === 'i' || k === 'I') setPanel((p) => (p === 'info' ? 'none' : 'info'));
    else if ((k === 'e' || k === 'E') && item?.media === 'image') setPanel((p) => (p === 'edit' ? 'none' : 'edit'));
    else if (k === 'Delete' && item) void doTrash();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- actions ----
  const doTrash = async () => {
    if (!item) return;
    const nextPath = items[index + 1]?.path ?? items[index - 1]?.path ?? null;
    if (await trashItems([item])) {
      if (nextPath) onNavigate(nextPath);
      else onClose();
    }
  };
  const doRename = async () => {
    if (!item) return;
    const p = await renameItem(item);
    if (p) onNavigate(p);
  };
  const doSave = async () => {
    if (!item) return;
    setSaving(true);
    const p = await saveEditedCopy(item, adjust);
    setSaving(false);
    rootRef.current?.focus();
    if (p) {
      setAdjust(NO_ADJUST);
      onNavigate(p);
    }
  };

  const moreMenu = (e: React.MouseEvent): void => {
    if (!item) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const menu: MenuItem[] = [];
    if (item.media === 'image') menu.push({ label: 'Als Hintergrund festlegen', icon: 'image', onSelect: () => setAsWallpaper(item) });
    if (canOpenInStudio(item)) menu.push({ label: 'Im 3D Studio öffnen', icon: 'cube', onSelect: () => openInStudio(item) });
    menu.push(
      { label: 'Umbenennen', icon: 'edit', onSelect: () => void doRename() },
      { label: 'Exportieren', icon: 'download', onSelect: () => void exportItems([item]) },
      { label: 'Im Ordner zeigen', icon: 'folderOpen', onSelect: () => revealInFiles(item) },
      { separator: true, label: '' },
      { label: 'In Papierkorb', icon: 'trash', danger: true, shortcut: 'Entf', onSelect: () => void doTrash() },
    );
    openContextMenu({ clientX: r.right - 8, clientY: r.bottom + 4 }, menu);
  };

  if (!item) {
    return (
      <div className="gl-viewer" ref={rootRef} tabIndex={-1}>
        <div className="gl-center-msg">Diese Datei gibt es nicht mehr.</div>
        <div className="gl-vbar">
          <IconButton icon="arrowLeft" label="Zurück zur Übersicht" onClick={onClose} />
        </div>
      </div>
    );
  }

  const displayed = nat ? { w: nat.w * fit, h: nat.h * fit } : null;
  const showPanel = panel !== 'none' && !playing;
  const zoomPct = Math.round(view.zoom * fit * 100);

  return (
    <div className={`gl-viewer ${playing ? 'playing' : ''} ${chromeHidden ? 'chrome-hidden' : ''}`} ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="gl-vbar">
        <IconButton icon="arrowLeft" label="Zurück zur Übersicht (Esc)" onClick={() => void close()} />
        <div className="gl-vtitle">
          <b title={item.path}>{item.name}</b>
          <span>
            {index + 1} von {items.length}
          </span>
        </div>
        <div className="ui-spacer" />
        {item.media === 'image' && !playing && (
          <>
            <IconButton icon="zoomOut" label="Verkleinern (-)" onClick={() => setZoom(0.8)} />
            <button type="button" className="gl-zoom-label" onClick={() => (view.zoom > 1.02 ? setZoom(0) : actualSize())} title="Einpassen oder Originalgröße">
              {zoomPct} %
            </button>
            <IconButton icon="zoomIn" label="Vergrößern (+)" onClick={() => setZoom(1.25)} />
            <span className="ui-sep" />
          </>
        )}
        {playing ? (
          <>
            <Segmented value={interval} onChange={setIntervalSec} options={INTERVALS.map((s) => ({ value: s, label: `${s} s` }))} label="Bilddauer" />
            <IconButton icon={win?.fullscreen ? 'exitFullscreen' : 'fullscreen'} label={win?.fullscreen ? 'Vollbild beenden' : 'Vollbild'} onClick={() => void setFullscreen(winId, !win?.fullscreen)} />
            <Button size="sm" icon="stop" onClick={toggleSlideshow}>
              Diashow beenden
            </Button>
          </>
        ) : (
          <>
            {images.length > 0 && <IconButton icon="play" label="Diashow (Leertaste)" onClick={toggleSlideshow} />}
            {item.media === 'image' && <IconButton icon="sliders" label="Bearbeiten (E)" active={panel === 'edit'} onClick={() => setPanel((p) => (p === 'edit' ? 'none' : 'edit'))} />}
            <IconButton icon="info" label="Informationen (I)" active={panel === 'info'} onClick={() => setPanel((p) => (p === 'info' ? 'none' : 'info'))} />
            <MoreButton onClick={moreMenu} />
          </>
        )}
      </div>

      <div className="gl-vmain">
        <div
          className={`gl-stage ${item.media} ${view.zoom > 1.02 ? 'zoomed' : ''}`}
          ref={stageRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        >
          {item.media === 'image' &&
            (url ? (
              <img
                key={item.path + item.modified}
                className="gl-img gl-fade"
                src={url}
                alt={item.name}
                draggable={false}
                onLoad={(e) => {
                  const im = e.currentTarget;
                  setNat({ w: im.naturalWidth || 1024, h: im.naturalHeight || 1024 });
                }}
                style={
                  displayed
                    ? {
                        width: displayed.w,
                        height: displayed.h,
                        marginLeft: -displayed.w / 2,
                        marginTop: -displayed.h / 2,
                        transform: `translate(${view.x + dragX}px, ${view.y}px) scale(${view.zoom}) ${cssTransform(adjust)}`,
                        filter: cssFilter(adjust),
                      }
                    : { visibility: 'hidden' }
                }
              />
            ) : (
              <div className="gl-center-msg">Lade Bild...</div>
            ))}
          {item.media === 'video' &&
            (url ? (
              <video
                key={item.path}
                className="gl-video"
                src={url}
                controls
                playsInline
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setVideoMeta({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
                }}
              />
            ) : (
              <div className="gl-center-msg">Lade Video...</div>
            ))}
          {item.media === 'model' && <ModelView path={item.path} modified={item.modified} onStats={setModelStats} />}

          {items.length > 1 && !playing && (
            <>
              <button type="button" className="gl-nav prev" aria-label="Vorheriges (Pfeil links)" onClick={() => void go(-1)}>
                <Icon name="chevronLeft" size={26} />
              </button>
              <button type="button" className="gl-nav next" aria-label="Nächstes (Pfeil rechts)" onClick={() => void go(1)}>
                <Icon name="chevronRight" size={26} />
              </button>
            </>
          )}
          {playing && images.length > 1 && <div className="gl-progress" key={item.path + interval} style={{ animationDuration: `${interval}s` }} />}
        </div>

        {showPanel && (
          <aside className="gl-panel" aria-label={panel === 'edit' ? 'Bearbeiten' : 'Informationen'}>
            {panel === 'info' && (
              <InfoPanel item={item} nat={nat} videoMeta={videoMeta} modelStats={modelStats} />
            )}
            {panel === 'edit' && item.media === 'image' && (
              <div className="gl-edit">
                <h3>Bearbeiten</h3>
                <p className="gl-hint">Das Original bleibt unverändert. Gespeichert wird eine Kopie im selben Ordner.</p>
                <div className="gl-edit-grid">
                  <Button size="sm" icon="undo" onClick={() => setAdjust((a) => rotateBy(a, -1))}>
                    Links drehen
                  </Button>
                  <Button size="sm" icon="redo" onClick={() => setAdjust((a) => rotateBy(a, 1))}>
                    Rechts drehen
                  </Button>
                  <Button size="sm" active={adjust.flipH} onClick={() => setAdjust((a) => ({ ...a, flipH: !a.flipH }))}>
                    ↔ Spiegeln
                  </Button>
                  <Button size="sm" active={adjust.flipV} onClick={() => setAdjust((a) => ({ ...a, flipV: !a.flipV }))}>
                    ↕ Spiegeln
                  </Button>
                </div>
                <Slider label="Helligkeit" min={0} max={2} step={0.01} value={adjust.brightness} format={pct} onChange={(v) => setAdjust((a) => ({ ...a, brightness: v }))} />
                <Slider label="Kontrast" min={0} max={2} step={0.01} value={adjust.contrast} format={pct} onChange={(v) => setAdjust((a) => ({ ...a, contrast: v }))} />
                <Slider label="Sättigung" min={0} max={2} step={0.01} value={adjust.saturation} format={pct} onChange={(v) => setAdjust((a) => ({ ...a, saturation: v }))} />
                <div className="gl-presets">
                  <span>Vorlagen</span>
                  <button type="button" onClick={() => setAdjust((a) => ({ ...a, brightness: 1, contrast: 1.08, saturation: 0 }))}>
                    Schwarzweiß
                  </button>
                  <button type="button" onClick={() => setAdjust((a) => ({ ...a, brightness: 1.04, contrast: 1.12, saturation: 1.35 }))}>
                    Lebendig
                  </button>
                  <button type="button" onClick={() => setAdjust((a) => ({ ...a, brightness: 1.08, contrast: 0.88, saturation: 0.85 }))}>
                    Sanft
                  </button>
                </div>
                {/\.(gif|svg)$/i.test(item.name) && <p className="gl-hint">Wird als PNG gespeichert{/\.gif$/i.test(item.name) ? ' (nur das erste Bild der Animation)' : ''}.</p>}
                <div className="gl-edit-actions">
                  <Button variant="primary" icon="save" disabled={!dirty || saving} onClick={() => void doSave()}>
                    {saving ? 'Speichert...' : 'Als Kopie speichern'}
                  </Button>
                  <Button variant="ghost" disabled={!dirty || saving} onClick={() => setAdjust(NO_ADJUST)}>
                    Zurücksetzen
                  </Button>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Icon button with three dots (the icon set has no "more" glyph). */
export function MoreButton({ onClick }: { onClick: (e: React.MouseEvent) => void }) {
  return (
    <button type="button" className="ui-icon-btn" title="Weitere Aktionen" aria-label="Weitere Aktionen" aria-haspopup="menu" onClick={onClick}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <circle cx="5" cy="12" r="1.8" />
        <circle cx="12" cy="12" r="1.8" />
        <circle cx="19" cy="12" r="1.8" />
      </svg>
    </button>
  );
}

function InfoPanel({
  item,
  nat,
  videoMeta,
  modelStats,
}: {
  item: MediaItem;
  nat: { w: number; h: number } | null;
  videoMeta: { w: number; h: number; dur: number } | null;
  modelStats: ModelStats | null;
}) {
  const rows: [string, string][] = [
    ['Typ', item.media === 'image' ? 'Bild' : item.media === 'video' ? 'Video' : '3D-Modell'],
    ['Größe', formatBytes(item.size)],
  ];
  if (item.media === 'image' && nat) rows.push(['Abmessungen', `${nat.w} × ${nat.h} px`]);
  if (item.media === 'video' && videoMeta) {
    rows.push(['Auflösung', `${videoMeta.w} × ${videoMeta.h} px`]);
    if (Number.isFinite(videoMeta.dur)) {
      const s = Math.round(videoMeta.dur);
      rows.push(['Dauer', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`]);
    }
  }
  if (item.media === 'model' && modelStats) {
    rows.push(['Punkte', modelStats.vertices.toLocaleString('de-DE')]);
    rows.push(['Dreiecke', modelStats.triangles.toLocaleString('de-DE')]);
    rows.push(['Objekte', String(modelStats.meshes)]);
  }
  rows.push(['Erstellt', formatDateTime(item.created)], ['Geändert', formatDateTime(item.modified)]);
  return (
    <div className="gl-info">
      <h3>Informationen</h3>
      <div className="gl-info-name">{item.name}</div>
      <button type="button" className="gl-info-folder" onClick={() => revealInFiles(item)} title="In Dateien zeigen">
        <Icon name="folder" size={14} /> {folderOf(item.path)}
      </button>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {item.tags.length > 0 && (
        <div className="gl-tags">
          {item.tags.map((t) => (
            <span key={t} className="ui-badge">
              #{t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
