// Drawing editor for .isketch notes. Works with mouse, pen (pressure), touch
// and the global hand cursor (pinch draws).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { confirmDialog } from '../../core/dialogs';
import { notify } from '../../core/notifications';
import { vfs } from '../../core/storage/vfs';
import { capturePointer, Icon, IconButton, Segmented, Slider, Swatches } from '../../ui';
import { drawPaper, drawStroke, emptySketch, PAPER, parseSketch, renderInk, simplifyPoints, sketchPreview, type SketchDoc, type SketchTool, type Stroke } from './sketch';

export interface EditorHandle {
  flush: () => Promise<boolean>;
}

const INK = ['#eef1ff', '#1b1f3a', '#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee'];

export const SketchEditor = forwardRef<EditorHandle, { path: string; onStatus: (s: 'saved' | 'dirty' | 'saving' | 'error') => void }>(function SketchEditor(
  { path, onStatus },
  ref,
) {
  const [doc, setDoc] = useState<SketchDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<SketchTool>('pen');
  const [color, setColor] = useState('#4f8cff');
  const [size, setSize] = useState(6);
  const [redo, setRedo] = useState<Stroke[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef(0);
  const current = useRef<Stroke | null>(null);
  const activePointer = useRef<number | null>(null);
  const docRef = useRef<SketchDoc | null>(null);
  const dirty = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const view = useRef({ scale: 1, w: 0, h: 0, dpr: 1 });

  docRef.current = doc;

  // ---- load ----
  useEffect(() => {
    let alive = true;
    setDoc(null);
    setError(null);
    setRedo([]);
    dirty.current = false;
    vfs
      .readText(path)
      .then((t) => {
        if (!alive) return;
        const d = parseSketch(t);
        setDoc(d);
        setColor(d.paper === 'dark' ? '#4f8cff' : '#1b1f3a');
        onStatus('saved');
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // ---- save ----
  const save = useCallback(async (): Promise<boolean> => {
    const d = docRef.current;
    if (!d || !dirty.current) return true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    onStatus('saving');
    try {
      const out: SketchDoc = { ...d, preview: sketchPreview(d), modified: Date.now() };
      dirty.current = false;
      await vfs.write(path, JSON.stringify(out), { mime: 'application/json' });
      onStatus('saved');
      return true;
    } catch (e) {
      dirty.current = true;
      onStatus('error');
      notify({ title: 'Skizze nicht gespeichert', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  }, [path, onStatus]);

  useImperativeHandle(ref, () => ({ flush: save }), [save]);

  const markDirty = () => {
    dirty.current = true;
    onStatus('dirty');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void save(), 900);
  };

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (dirty.current) void save();
    },
    [save],
  );

  // ---- rendering ----
  const renderCommitted = useCallback(() => {
    const d = docRef.current;
    const { w, h, scale, dpr } = view.current;
    if (!d || !w) return;
    let ink = inkRef.current;
    if (!ink) ink = inkRef.current = document.createElement('canvas');
    ink.width = Math.round(w * dpr);
    ink.height = Math.round(h * dpr);
    const ictx = ink.getContext('2d')!;
    ictx.clearRect(0, 0, ink.width, ink.height);
    renderInk(ictx, d.strokes, scale * dpr);
  }, []);

  const paint = useCallback(() => {
    const c = canvasRef.current;
    const d = docRef.current;
    if (!c || !d) return;
    const { scale, dpr } = view.current;
    const ctx = c.getContext('2d')!;
    drawPaper(ctx, d.paper, c.width, c.height, scale * dpr);
    if (inkRef.current) {
      if (current.current) {
        // Compose committed ink + live stroke on a scratch layer so the eraser only cuts ink.
        let tmp = scratchRef.current;
        if (!tmp) tmp = scratchRef.current = document.createElement('canvas');
        if (tmp.width !== c.width || tmp.height !== c.height) {
          tmp.width = c.width;
          tmp.height = c.height;
        }
        const t = tmp.getContext('2d')!;
        t.clearRect(0, 0, tmp.width, tmp.height);
        t.drawImage(inkRef.current, 0, 0);
        drawStroke(t, current.current, scale * dpr);
        ctx.drawImage(tmp, 0, 0);
      } else ctx.drawImage(inkRef.current, 0, 0);
    }
  }, []);

  const schedulePaint = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      paint();
    });
  }, [paint]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  const layout = useCallback(() => {
    const wrap = wrapRef.current;
    const c = canvasRef.current;
    const d = docRef.current;
    if (!wrap || !c || !d) return;
    const pad = 16;
    const availW = Math.max(50, wrap.clientWidth - pad * 2);
    const availH = Math.max(50, wrap.clientHeight - pad * 2);
    const scale = Math.min(availW / d.width, availH / d.height);
    const w = Math.round(d.width * scale);
    const h = Math.round(d.height * scale);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    view.current = { scale, w, h, dpr };
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    renderCommitted();
    paint();
  }, [paint, renderCommitted]);

  useLayoutEffect(() => {
    if (!doc) return;
    layout();
    const ro = new ResizeObserver(() => layout());
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.paper, doc?.width, !!doc, layout]);

  useEffect(() => {
    if (!doc) return;
    renderCommitted();
    paint();
  }, [doc, renderCommitted, paint]);

  // ---- input ----
  const toLogical = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const { scale } = view.current;
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const pressureOf = (e: React.PointerEvent) => (e.pointerType === 'pen' ? Math.max(0.05, e.pressure || 0.5) : 0.6);

  const onDown = (e: React.PointerEvent) => {
    if (!doc || e.button > 0 || activePointer.current !== null) return;
    e.preventDefault();
    capturePointer(e.currentTarget, e);
    activePointer.current = e.pointerId;
    const p = toLogical(e);
    current.current = { tool, color, size, pts: [p.x, p.y, pressureOf(e)] };
    schedulePaint();
  };
  const onMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId || !current.current) return;
    const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
    const list = events.length ? events : [e.nativeEvent];
    for (const ev of list) {
      const p = toLogical(ev);
      current.current.pts.push(p.x, p.y, ev.pointerType === 'pen' ? Math.max(0.05, ev.pressure || 0.5) : 0.6);
    }
    schedulePaint();
  };
  const onUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    const s = current.current;
    current.current = null;
    if (!s || !docRef.current) return;
    const stroke = { ...s, pts: simplifyPoints(s.pts) };
    setDoc({ ...docRef.current, strokes: [...docRef.current.strokes, stroke] });
    setRedo([]);
    markDirty();
  };

  const undo = () => {
    if (!doc?.strokes.length) return;
    const last = doc.strokes[doc.strokes.length - 1];
    setRedo((r) => [...r, last]);
    setDoc({ ...doc, strokes: doc.strokes.slice(0, -1) });
    markDirty();
  };
  const redoStroke = () => {
    if (!doc || !redo.length) return;
    const s = redo[redo.length - 1];
    setRedo(redo.slice(0, -1));
    setDoc({ ...doc, strokes: [...doc.strokes, s] });
    markDirty();
  };
  const clear = async () => {
    if (!doc?.strokes.length) return;
    const ok = await confirmDialog({ title: 'Skizze leeren?', message: 'Alle Striche werden entfernt. Mit "Rückgängig" lassen sie sich nicht einzeln zurückholen.', confirmLabel: 'Leeren', danger: true });
    if (!ok) return;
    setRedo([]);
    setDoc({ ...doc, strokes: [] });
    markDirty();
  };
  const setPaper = (paper: SketchDoc['paper']) => {
    if (!doc || doc.paper === paper) return;
    setDoc({ ...doc, paper });
    markDirty();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redoStroke();
      else undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redoStroke();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      dirty.current = true;
      void save();
    } else if (!mod && e.key.toLowerCase() === 'p') setTool('pen');
    else if (!mod && e.key.toLowerCase() === 'm') setTool('highlighter');
    else if (!mod && e.key.toLowerCase() === 'e') setTool('eraser');
  };

  if (error) {
    return (
      <div className="nt-sketch-error">
        <Icon name="alert" size={28} />
        <span>Skizze konnte nicht geladen werden: {error}</span>
      </div>
    );
  }

  return (
    <div className="nt-sketch" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ui-toolbar nt-sketch-tools">
        <Segmented
          value={tool}
          onChange={setTool}
          label="Werkzeug"
          options={[
            { value: 'pen', label: 'Stift', icon: 'pen' },
            { value: 'highlighter', label: 'Marker', icon: 'brush' },
            { value: 'eraser', label: 'Radierer', icon: 'eraser' },
          ]}
        />
        <span className="ui-sep" />
        <div className="nt-sketch-colors" style={tool === 'eraser' ? { opacity: 0.4, pointerEvents: 'none' } : undefined}>
          <Swatches value={color} onChange={setColor} colors={INK} />
        </div>
        <span className="ui-sep" />
        <div className="nt-sketch-size">
          <Slider value={size} onChange={setSize} min={1} max={48} step={1} label="Größe" format={(v) => `${v} px`} />
        </div>
        <span className="ui-spacer" />
        <IconButton icon="undo" label="Rückgängig (Strg+Z)" onClick={undo} disabled={!doc?.strokes.length} />
        <IconButton icon="redo" label="Wiederholen (Strg+Y)" onClick={redoStroke} disabled={!redo.length} />
        <IconButton icon="trash" label="Skizze leeren" onClick={() => void clear()} disabled={!doc?.strokes.length} />
        <span className="ui-sep" />
        <Segmented
          value={doc?.paper ?? 'dark'}
          onChange={setPaper}
          label="Papier"
          options={[
            { value: 'dark', label: 'Dunkel' },
            { value: 'light', label: 'Hell' },
            { value: 'grid', label: 'Raster' },
          ]}
        />
      </div>
      <div className="nt-sketch-stage" ref={wrapRef} style={{ background: doc ? `color-mix(in srgb, ${PAPER[doc.paper].bg} 30%, transparent)` : undefined }}>
        {doc ? (
          <canvas
            ref={canvasRef}
            className={`nt-sketch-canvas tool-${tool}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            aria-label="Zeichenfläche"
          />
        ) : (
          <div className="nt-loading">Lade Skizze...</div>
        )}
      </div>
    </div>
  );
});

export { emptySketch };
