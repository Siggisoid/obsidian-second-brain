// AIR Draw 2D: draw with pinch in the air, or with mouse, pen and touch.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { useSettings } from '../../core/settings';
import { joinPath, vfs } from '../../core/storage/vfs';
import { baseName, parseJSON, safeStorage, uid } from '../../core/util';
import { confirmDialog } from '../../core/dialogs';
import { basename } from '../../core/storage/vfs';
import { Button, IconButton, Slider, Swatches, capturePointer, openContextMenu } from '../../ui';
import { askFileName, openFileMenu, PinchEdges, stampName, toLocal, useAutosave, useHands, useStageCursor } from './airkit';
import { BRUSHES, DOC_H, DOC_W, History, INCREMENTAL, newDoc, parseDoc, renderStroke, serializeDoc, simplify, StrokeSmoother, type Brush2D, type DrawDoc, type Stroke } from './strokes';

export const DRAW_DIR = '/Projekte/AIR Draw';
const TOOL_KEY = 'infiniti.airdraw.tools.v1';

export interface DocApi {
  save(): Promise<boolean>;
  isDirty(): boolean;
}

export interface DocState {
  dirty: boolean;
  name: string;
}

interface Active {
  stroke: Stroke;
  smoother: StrokeSmoother;
  drawn: number;
  last: { x: number; y: number; p: number };
}

const BACKGROUNDS = ['#0b0e1c', '#1a1d33', '#ffffff', '#f4efe6', '#000000', 'transparent'];
const COLORS = ['#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee', '#ffffff', '#11152e'];

/** Render a document to PNG (ink composited over the background). */
export async function renderDocPng(doc: DrawDoc, scale = 1): Promise<Blob> {
  const w = Math.round(doc.width * scale);
  const h = Math.round(doc.height * scale);
  const ink = document.createElement('canvas');
  ink.width = w;
  ink.height = h;
  const ictx = ink.getContext('2d')!;
  ictx.setTransform(scale, 0, 0, scale, 0, 0);
  for (const s of doc.strokes) renderStroke(ictx, s);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  if (doc.background !== 'transparent') {
    octx.fillStyle = doc.background;
    octx.fillRect(0, 0, w, h);
  }
  octx.drawImage(ink, 0, 0);
  return new Promise((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG konnte nicht erzeugt werden'))), 'image/png'));
}

export const Draw2D = forwardRef<DocApi, { active: boolean; paused: boolean; focused: boolean; openPath: { path: string; rev: number } | null; onState: (s: DocState) => void }>(
  function Draw2D({ active, paused, focused, openPath, onState }, ref) {
    const stageRef = useRef<HTMLDivElement>(null);
    const inkRef = useRef<HTMLCanvasElement>(null);
    const liveRef = useRef<HTMLCanvasElement>(null);
    const markers = useRef<(HTMLDivElement | null)[]>([]);
    const docRef = useRef<DrawDoc>(newDoc());
    const hist = useRef(new History<Stroke[]>());
    const activeRef = useRef(new Map<string, Active>());
    const edges = useRef(new PinchEdges());
    const pathRef = useRef<string | null>(null);
    const dirtyRef = useRef(false);
    const fit = useRef({ scale: 0.5, dpr: 1 });
    const raf = useRef(0);
    const [, setVer] = useState(0);
    const bump = () => setVer((v) => v + 1);
    const autosaveSec = useSettings((s) => s.storage.autosaveSec);

    const saved = parseJSON<{ brush: Brush2D; color: string; size: number; smoothing: number }>(safeStorage.get(TOOL_KEY), {
      brush: 'neon',
      color: '#4f8cff',
      size: 8,
      smoothing: 0.5,
    });
    const [brush, setBrush] = useState<Brush2D>(saved.brush);
    const [color, setColor] = useState(saved.color);
    const [size, setSize] = useState(saved.size);
    const [smoothing, setSmoothing] = useState(saved.smoothing);
    const tools = useRef({ brush, color, size, smoothing });
    tools.current = { brush, color, size, smoothing };
    useEffect(() => {
      safeStorage.set(TOOL_KEY, JSON.stringify({ brush, color, size, smoothing }));
    }, [brush, color, size, smoothing]);

    const report = useCallback(() => {
      const p = pathRef.current;
      onState({ dirty: dirtyRef.current, name: p ? baseName(basename(p)) : 'Neue Zeichnung' });
    }, [onState]);
    const setDirty = (d: boolean) => {
      if (dirtyRef.current === d) return;
      dirtyRef.current = d;
      report();
    };

    // ---- rendering ----------------------------------------------------------

    const ctxOf = (c: HTMLCanvasElement | null) => {
      const ctx = c?.getContext('2d');
      if (!ctx) return null;
      const { scale, dpr } = fit.current;
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      return ctx;
    };

    const redrawInk = useCallback(() => {
      const c = inkRef.current;
      const ctx = ctxOf(c);
      if (!c || !ctx) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.restore();
      for (const s of docRef.current.strokes) renderStroke(ctx, s);
    }, []);

    const layout = useCallback(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const r = stage.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return;
      const scale = Math.min((r.width - 24) / DOC_W, (r.height - 24) / DOC_H);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      fit.current = { scale, dpr };
      const cw = DOC_W * scale;
      const ch = DOC_H * scale;
      for (const c of [inkRef.current, liveRef.current]) {
        if (!c) continue;
        c.style.width = `${cw}px`;
        c.style.height = `${ch}px`;
        c.style.left = `${(r.width - cw) / 2}px`;
        c.style.top = `${(r.height - ch) / 2}px`;
        c.width = Math.round(cw * dpr);
        c.height = Math.round(ch * dpr);
      }
      const paper = stage.querySelector<HTMLDivElement>('.adr-paper');
      if (paper) Object.assign(paper.style, { width: `${cw}px`, height: `${ch}px`, left: `${(r.width - cw) / 2}px`, top: `${(r.height - ch) / 2}px` });
      redrawInk();
    }, [redrawInk]);

    useEffect(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const ro = new ResizeObserver(() => layout());
      ro.observe(stage);
      layout();
      return () => ro.disconnect();
    }, [layout]);

    const renderLive = useCallback(() => {
      raf.current = 0;
      const live = liveRef.current;
      const lctx = ctxOf(live);
      const ictx = ctxOf(inkRef.current);
      if (!live || !lctx || !ictx) return;
      lctx.save();
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.clearRect(0, 0, live.width, live.height);
      lctx.restore();
      for (const a of activeRef.current.values()) {
        const n = a.stroke.points.length / 3;
        if (INCREMENTAL.has(a.stroke.brush)) {
          if (n > a.drawn) {
            renderStroke(ictx, a.stroke, a.drawn);
            a.drawn = n;
          }
        } else renderStroke(lctx, a.stroke);
      }
    }, []);
    const schedule = () => {
      if (!raf.current) raf.current = requestAnimationFrame(renderLive);
    };
    useEffect(() => () => cancelAnimationFrame(raf.current), []);

    // ---- stroke lifecycle ---------------------------------------------------

    const begin = (key: string, x: number, y: number, p: number) => {
      if (activeRef.current.has(key)) end(key);
      const t = tools.current;
      const stroke: Stroke = { id: uid('s'), brush: t.brush, color: t.color, size: t.size, points: [], seed: Math.floor(Math.random() * 1e9) };
      const smoother = new StrokeSmoother(t.smoothing);
      const pt = smoother.push(x, y, p)!;
      stroke.points.push(pt.x, pt.y, pt.p);
      activeRef.current.set(key, { stroke, smoother, drawn: 0, last: { x, y, p } });
      schedule();
    };
    const move = (key: string, x: number, y: number, p: number) => {
      const a = activeRef.current.get(key);
      if (!a) return;
      a.last = { x, y, p };
      const pt = a.smoother.push(x, y, p);
      if (!pt) return;
      if (a.stroke.points.length >= 3 * 20000) return;
      a.stroke.points.push(pt.x, pt.y, pt.p);
      schedule();
    };
    const end = (key: string) => {
      const a = activeRef.current.get(key);
      if (!a) return;
      activeRef.current.delete(key);
      const fin = a.smoother.finish(a.last.x, a.last.y, a.last.p);
      if (fin && a.stroke.brush !== 'spray') a.stroke.points.push(fin.x, fin.y, fin.p);
      const ictx = ctxOf(inkRef.current);
      if (ictx) {
        if (INCREMENTAL.has(a.stroke.brush)) renderStroke(ictx, a.stroke, a.drawn);
        else renderStroke(ictx, a.stroke);
      }
      if (a.stroke.brush !== 'spray') a.stroke.points = simplify(a.stroke.points, 0.3);
      const doc = docRef.current;
      hist.current.push(doc.strokes);
      doc.strokes = [...doc.strokes, a.stroke];
      setDirty(true);
      schedule();
      bump();
    };

    // ---- commands -----------------------------------------------------------

    const undo = () => {
      const prev = hist.current.undo(docRef.current.strokes);
      if (!prev) return;
      docRef.current.strokes = prev;
      redrawInk();
      setDirty(true);
      bump();
    };
    const redo = () => {
      const next = hist.current.redo(docRef.current.strokes);
      if (!next) return;
      docRef.current.strokes = next;
      redrawInk();
      setDirty(true);
      bump();
    };
    const clear = async () => {
      if (!docRef.current.strokes.length) return;
      const ok = await confirmDialog({ title: 'Zeichnung leeren?', message: 'Alle Striche werden entfernt. Mit "Rückgängig" holst du sie zurück.', confirmLabel: 'Leeren', danger: true });
      if (!ok) return;
      hist.current.push(docRef.current.strokes);
      docRef.current.strokes = [];
      redrawInk();
      setDirty(true);
      bump();
    };
    const setBackground = (bg: string) => {
      docRef.current.background = bg;
      setDirty(true);
      bump();
    };

    const writeTo = async (path: string) => {
      await vfs.write(path, serializeDoc(docRef.current), { mime: 'application/json', meta: { app: 'airdraw', strokes: docRef.current.strokes.length } });
      pathRef.current = path;
      dirtyRef.current = false;
      report();
    };
    const save = async (asNew = false): Promise<boolean> => {
      let path = pathRef.current;
      if (!path || asNew) {
        const name = await askFileName(asNew ? 'Speichern unter' : 'Zeichnung speichern', path ? baseName(basename(path)) : stampName('Zeichnung'));
        if (!name) return false;
        path = joinPath(DRAW_DIR, vfs.uniqueName(DRAW_DIR, `${name}.idraw`));
      }
      try {
        await writeTo(path);
        notify({ title: 'Gespeichert', body: path, tone: 'success', duration: 2200 });
        return true;
      } catch (e) {
        notify({ title: 'Speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
        return false;
      }
    };
    useAutosave(autosaveSec, true, async () => {
      if (!dirtyRef.current || activeRef.current.size) return;
      const path = pathRef.current ?? joinPath(DRAW_DIR, vfs.uniqueName(DRAW_DIR, `${stampName('Zeichnung')}.idraw`));
      try {
        await writeTo(path);
      } catch {
        /* next interval retries */
      }
    });

    const load = useCallback(
      async (path: string) => {
        try {
          const doc = parseDoc(await vfs.readJSON(path));
          activeRef.current.clear();
          docRef.current = doc;
          hist.current.clear();
          pathRef.current = path;
          dirtyRef.current = false;
          redrawInk();
          report();
          bump();
        } catch (e) {
          notify({ title: 'Öffnen fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
        }
      },
      [redrawInk, report],
    );
    const openPathRev = openPath ? `${openPath.path}#${openPath.rev}` : '';
    useEffect(() => {
      if (!openPath) return;
      void (async () => {
        if (dirtyRef.current && pathRef.current !== openPath.path) {
          const ok = await confirmDialog({ title: 'Ungespeicherte Änderungen', message: 'Die aktuelle Zeichnung hat ungespeicherte Änderungen. Trotzdem öffnen?', confirmLabel: 'Verwerfen und öffnen', danger: true });
          if (!ok) return;
        }
        await load(openPath.path);
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openPathRev]);

    const newDrawing = async () => {
      if (dirtyRef.current) {
        const ok = await confirmDialog({ title: 'Neue Zeichnung', message: 'Ungespeicherte Änderungen gehen verloren.', confirmLabel: 'Verwerfen', danger: true });
        if (!ok) return;
      }
      docRef.current = newDoc(docRef.current.background);
      hist.current.clear();
      pathRef.current = null;
      dirtyRef.current = false;
      redrawInk();
      report();
      bump();
    };

    const saveImage = async () => {
      try {
        const blob = await renderDocPng(docRef.current, 1);
        const name = pathRef.current ? baseName(basename(pathRef.current)) : stampName('Zeichnung');
        const path = joinPath('/Bilder', vfs.uniqueName('/Bilder', `${name}.png`));
        await vfs.write(path, blob, { mime: 'image/png' });
        notify({ title: 'Bild gespeichert', body: path, tone: 'success' });
      } catch (e) {
        notify({ title: 'Bild speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      }
    };
    const exportMenu = (e: React.MouseEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      const name = pathRef.current ? baseName(basename(pathRef.current)) : 'Zeichnung';
      openContextMenu({ clientX: r.left, clientY: r.bottom + 4 }, [
        { label: 'PNG exportieren', icon: 'image', onSelect: async () => void saveFile(await renderDocPng(docRef.current, 1), `${name}.png`) },
        { label: 'PNG in doppelter Größe', icon: 'zoomIn', onSelect: async () => void saveFile(await renderDocPng(docRef.current, 2), `${name}@2x.png`) },
        { label: '.idraw exportieren', icon: 'download', onSelect: () => void saveFile(new Blob([serializeDoc(docRef.current)], { type: 'application/json' }), `${name}.idraw`) },
      ]);
    };

    useImperativeHandle(ref, () => ({ save: () => save(false), isDirty: () => dirtyRef.current }));

    // ---- pointer input ------------------------------------------------------

    const docPoint = (clientX: number, clientY: number) => {
      const c = liveRef.current!;
      const l = toLocal(c, clientX, clientY);
      return { x: l.x / fit.current.scale, y: l.y / fit.current.scale };
    };
    const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      capturePointer(e.currentTarget, e);
      const p = docPoint(e.clientX, e.clientY);
      begin(`p${e.pointerId}`, p.x, p.y, e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 1);
    };
    const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const key = `p${e.pointerId}`;
      if (!activeRef.current.has(key)) return;
      const evs = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
      for (const ev of evs.length ? evs : [e.nativeEvent]) {
        const p = docPoint(ev.clientX, ev.clientY);
        move(key, p.x, p.y, ev.pointerType === 'pen' ? Math.max(0.05, ev.pressure) : 1);
      }
    };
    const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => end(`p${e.pointerId}`);

    // ---- hand input ---------------------------------------------------------

    useStageCursor(stageRef, active && !paused);
    useHands(
      (f) => {
        const live = liveRef.current;
        const stage = stageRef.current;
        if (!live || !stage) return;
        const { scale } = fit.current;
        f.hands.slice(0, 2).forEach((h, i) => {
          const key = `h${h.id}`;
          const loc = toLocal(live, h.screen.x, h.screen.y);
          const x = loc.x / scale;
          const y = loc.y / scale;
          const edge = edges.current.step(h);
          if (edge === 'down' && loc.inside) begin(key, x, y, 1);
          else if (edge === 'hold') move(key, x, y, 1);
          else if (edge === 'up') end(key);
          const m = markers.current[i];
          if (m) {
            const sl = toLocal(stage, h.screen.x, h.screen.y);
            m.hidden = !sl.inside;
            m.style.transform = `translate(${sl.x}px, ${sl.y}px)`;
            const t = tools.current;
            const d = Math.max(12, t.size * scale * (t.brush === 'eraser' ? 2.4 : t.brush === 'spray' ? 4.4 : t.brush === 'marker' ? 2.2 : 1));
            m.style.width = m.style.height = `${d}px`;
            m.style.margin = `${-d / 2}px 0 0 ${-d / 2}px`;
            m.style.setProperty('--marker', t.brush === 'eraser' ? '#ffffff' : t.color);
            m.classList.toggle('down', h.pinch.active);
          }
        });
        for (let i = f.hands.length; i < 2; i++) if (markers.current[i]) markers.current[i]!.hidden = true;
        for (const id of edges.current.lost(f)) end(`h${id}`);
      },
      active && !paused,
    );

    // ---- keyboard -----------------------------------------------------------

    useEffect(() => {
      if (!active || !focused) return;
      const onKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null;
        if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (mod && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          redo();
        } else if (mod && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save(e.shiftKey);
        } else if (!mod && !e.altKey) {
          if (e.key === '[') setSize((s) => Math.max(1, Math.round(s - 1)));
          else if (e.key === ']') setSize((s) => Math.min(60, Math.round(s + 1)));
          else {
            const b = BRUSHES.find((x) => x.key === e.key.toLowerCase());
            if (b) setBrush(b.id);
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    });

    const doc = docRef.current;
    const h = hist.current;
    return (
      <div className="adr-mode" hidden={!active}>
        <div className="adr-filebar">
          <Button size="sm" icon="plus" onClick={newDrawing}>
            Neu
          </Button>
          <Button size="sm" icon="folderOpen" onClick={(e) => openFileMenu(e, DRAW_DIR, ['.idraw'], (p) => void load(p), '.idraw,application/json')}>
            Öffnen
          </Button>
          <Button size="sm" icon="save" onClick={() => void save(false)} title="Speichern (Strg+S)">
            Speichern
          </Button>
          <Button size="sm" icon="image" onClick={saveImage} title="Als PNG in /Bilder ablegen">
            In Bilder
          </Button>
          <Button size="sm" icon="download" onClick={exportMenu}>
            Export
          </Button>
        </div>
        <div className="adr-work">
          <div className="adr-rail" role="toolbar" aria-label="Pinsel">
            {BRUSHES.map((b) => (
              <IconButton key={b.id} icon={b.icon} label={`${b.label} (${b.key.toUpperCase()})`} active={brush === b.id} onClick={() => setBrush(b.id)} />
            ))}
            <div className="adr-rail-sep" />
            <IconButton icon="undo" label="Rückgängig (Strg+Z)" onClick={undo} disabled={!h.past.length} />
            <IconButton icon="redo" label="Wiederholen (Strg+Umschalt+Z)" onClick={redo} disabled={!h.future.length} />
            <IconButton icon="trash" label="Leeren" onClick={clear} disabled={!doc.strokes.length} />
          </div>
          <div ref={stageRef} className="adr-stage" data-hand-mode="raw">
            <div className={`adr-paper ${doc.background === 'transparent' ? 'transparent' : ''}`} style={{ background: doc.background === 'transparent' ? undefined : doc.background }} />
            <canvas ref={inkRef} className="adr-canvas" />
            <canvas
              ref={liveRef}
              className="adr-canvas adr-live"
              data-brush={brush}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              aria-label="Zeichenfläche"
            />
            <div ref={(el) => void (markers.current[0] = el)} className="airk-marker" hidden />
            <div ref={(el) => void (markers.current[1] = el)} className="airk-marker" hidden />
            {!doc.strokes.length && (
              <div className="adr-empty">
                <b>Zeichne mit der Maus, dem Stift oder dem Finger.</b>
                <span>Mit Handsteuerung: Daumen und Zeigefinger zusammen = zeichnen, offene Hand = schweben.</span>
              </div>
            )}
          </div>
        </div>
        <div className="adr-palette glass">
          <Swatches value={color} onChange={setColor} colors={COLORS} />
          <div className="adr-pal-slider">
            <Slider label="Größe" value={size} min={1} max={60} step={1} onChange={setSize} format={(v) => `${v} px`} />
          </div>
          <div className="adr-pal-slider">
            <Slider label="Glättung" value={smoothing} min={0} max={1} step={0.05} onChange={setSmoothing} format={(v) => `${Math.round(v * 100)} %`} />
          </div>
          <div className="adr-bgs" role="radiogroup" aria-label="Hintergrund">
            <span className="ui-label">Hintergrund</span>
            {BACKGROUNDS.map((bg) => (
              <button
                key={bg}
                type="button"
                role="radio"
                aria-checked={doc.background === bg}
                aria-label={bg === 'transparent' ? 'Transparent' : bg}
                title={bg === 'transparent' ? 'Transparent' : bg}
                className={`adr-bg ${doc.background === bg ? 'on' : ''} ${bg === 'transparent' ? 'transparent' : ''}`}
                style={bg === 'transparent' ? undefined : { background: bg }}
                onClick={() => setBackground(bg)}
              />
            ))}
          </div>
        </div>
      </div>
    );
  },
);
