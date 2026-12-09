// AIR Control: build floating control panels whose buttons, switches,
// sliders and XY pads run actions from the INFINITI action registry. Operated
// by mouse, touch or a pinch of the hand.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAction, runAction } from '../../core/actions';
import { choiceDialog, confirmDialog } from '../../core/dialogs';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { useSettings } from '../../core/settings';
import { basename, joinPath, vfs } from '../../core/storage/vfs';
import { baseName } from '../../core/util';
import { setCloseGuard, setWindowTitle, useIsFocused } from '../../shell/wm';
import { Button, IconButton, Segmented, Toggle } from '../../ui';
import type { AppProps } from '../types';
import { askFileName, HandBar, openFileMenu, PinchEdges, toLocal, useAutosave, useHands, useMinimized, useStageCursor } from '../airdraw/airkit';
import { History } from '../airdraw/strokes';
import { LayoutInspector, PanelInspector, WidgetInspector } from './Inspector';
import {
  clamp01,
  fitPanel,
  GRID,
  KIND_LABEL,
  makeId,
  PANEL_HEADER,
  paramsFor,
  parseLayout,
  serializeLayout,
  sliderValueAt,
  snap,
  WIDGET_DEFAULTS,
  type ControlLayout,
  type Panel,
  type Widget,
  type WidgetKind,
} from './layout';
import './aircontrol.css';

export const CONTROL_DIR = '/Projekte/AIR Control';

type Mode = 'live' | 'edit';
type Drag =
  | { kind: 'press'; pid: string; wid: string }
  | { kind: 'slide'; pid: string; wid: string; last: number }
  | { kind: 'move-w'; pid: string; wid: string; sx: number; sy: number; ox: number; oy: number }
  | { kind: 'size-w'; pid: string; wid: string; sx: number; sy: number; ow: number; oh: number }
  | { kind: 'move-p'; pid: string; sx: number; sy: number; ox: number; oy: number }
  | { kind: 'size-p'; pid: string; sx: number; sy: number; ow: number; oh: number };

function emptyLayout(): ControlLayout {
  return {
    format: 'infiniti-aircontrol',
    version: 1,
    name: 'Neues Layout',
    panels: [{ id: makeId('p'), name: 'Panel 1', color: '#8b5cf6', x: 24, y: 24, w: 312, h: 200, widgets: [] }],
  };
}

export default function AirControlApp({ winId, args, argsRev }: AppProps) {
  const [layout, setLayoutState] = useState<ControlLayout>(emptyLayout);
  const layoutRef = useRef(layout);
  const [mode, setMode] = useState<Mode>('live');
  const [sel, setSel] = useState<{ pid: string; wid?: string } | null>(null);
  const [snapOn, setSnapOn] = useState(true);
  const [status, setStatus] = useState<{ text: string; tone: 'ok' | 'err' | 'info' } | null>(null);
  const [pressed, setPressed] = useState<Record<string, boolean>>({});
  const [flash, setFlash] = useState<Record<string, 'ok' | 'err'>>({});
  const [stageSize, setStageSize] = useState({ w: 800, h: 600 });
  const pathRef = useRef<string | null>(null);
  const structDirty = useRef(false);
  const stateDirty = useRef(false);
  const [, setVer] = useState(0);
  const bump = () => setVer((v) => v + 1);
  const hist = useRef(new History<ControlLayout>(150));
  const drags = useRef(new Map<string, Drag>());
  const edges = useRef(new PinchEdges());
  const hover = useRef(new Map<string, Element>());
  const stageRef = useRef<HTMLDivElement>(null);
  const markers = useRef<(HTMLDivElement | null)[]>([]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const snapRef = useRef(snapOn);
  snapRef.current = snapOn;
  const minimized = useMinimized(winId);
  const focused = useIsFocused(winId);
  const autosaveSec = useSettings((s) => s.storage.autosaveSec);

  const title = useCallback(() => {
    const name = pathRef.current ? baseName(basename(pathRef.current)) : layoutRef.current.name;
    setWindowTitle(winId, `AIR Control - ${name}${structDirty.current ? ' *' : ''}`);
  }, [winId]);

  /** Replace the layout. `kind` decides what kind of change it is for saving. */
  const commit = useCallback(
    (next: ControlLayout, kind: 'struct' | 'state' | 'none' = 'struct') => {
      layoutRef.current = next;
      setLayoutState(next);
      if (kind === 'struct' && !structDirty.current) {
        structDirty.current = true;
        title();
      }
      if (kind === 'state') stateDirty.current = true;
    },
    [title],
  );
  /** Snapshot for undo before a structural edit. */
  const checkpoint = () => hist.current.push(layoutRef.current);

  const mapPanel = (l: ControlLayout, pid: string, fn: (p: Panel) => Panel): ControlLayout => ({ ...l, panels: l.panels.map((p) => (p.id === pid ? fn(p) : p)) });
  const mapWidget = (l: ControlLayout, pid: string, wid: string, fn: (w: Widget) => Widget) =>
    mapPanel(l, pid, (p) => ({ ...p, widgets: p.widgets.map((w) => (w.id === wid ? fn(w) : w)) }));
  const findWidget = (pid: string, wid: string) => layoutRef.current.panels.find((p) => p.id === pid)?.widgets.find((w) => w.id === wid);

  // ---- files -----------------------------------------------------------------

  const load = useCallback(
    async (path: string) => {
      try {
        const l = parseLayout(await vfs.readJSON(path));
        pathRef.current = path;
        structDirty.current = false;
        stateDirty.current = false;
        hist.current.clear();
        setSel(null);
        commit(l, 'none');
        title();
      } catch (e) {
        notify({ title: 'Layout konnte nicht geöffnet werden', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      }
    },
    [commit, title],
  );

  const writeTo = async (path: string) => {
    await vfs.write(path, serializeLayout(layoutRef.current), { mime: 'application/json', meta: { app: 'aircontrol', panels: layoutRef.current.panels.length } });
    pathRef.current = path;
    structDirty.current = false;
    stateDirty.current = false;
    title();
  };
  const save = async (asNew = false): Promise<boolean> => {
    let path = pathRef.current;
    if (!path || asNew) {
      const name = await askFileName(asNew ? 'Layout speichern unter' : 'Layout speichern', path ? baseName(basename(path)) : layoutRef.current.name);
      if (!name) return false;
      path = joinPath(CONTROL_DIR, vfs.uniqueName(CONTROL_DIR, `${name}.icontrol`));
      if (layoutRef.current.name === 'Neues Layout') commit({ ...layoutRef.current, name }, 'none');
    }
    try {
      await writeTo(path);
      notify({ title: 'Layout gespeichert', body: path, tone: 'success', duration: 2200 });
      return true;
    } catch (e) {
      notify({ title: 'Speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  };
  useAutosave(autosaveSec, true, async () => {
    if (!(structDirty.current || stateDirty.current) || drags.current.size) return;
    const path = pathRef.current;
    if (!path) return;
    try {
      await writeTo(path);
    } catch {
      /* retried */
    }
  });

  // Initial content: the requested file, else the most recent layout.
  const started = useRef(false);
  useEffect(() => {
    if (args?.path) {
      started.current = true;
      void load(args.path);
      return;
    }
    if (started.current) return;
    started.current = true;
    void (async () => {
      await vfs.ready();
      const recent = vfs
        .list(CONTROL_DIR)
        .filter((n) => n.kind === 'file' && n.name.endsWith('.icontrol'))
        .sort((a, b) => b.modified - a.modified)[0];
      if (recent) await load(joinPath(CONTROL_DIR, recent.name));
      else {
        setMode('edit');
        title();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args?.path, argsRev]);

  const newLayout = async () => {
    if (structDirty.current) {
      const ok = await confirmDialog({ title: 'Neues Layout', message: 'Ungespeicherte Änderungen gehen verloren.', confirmLabel: 'Verwerfen', danger: true });
      if (!ok) return;
    }
    pathRef.current = null;
    structDirty.current = false;
    stateDirty.current = false;
    hist.current.clear();
    setSel(null);
    commit(emptyLayout(), 'none');
    setMode('edit');
    title();
  };

  const guard = useCallback(async () => {
    if (!structDirty.current) {
      if (stateDirty.current && pathRef.current) await writeTo(pathRef.current).catch(() => undefined);
      return true;
    }
    const r = await choiceDialog({
      title: 'Ungespeichertes Layout',
      message: 'Möchtest du das Layout speichern, bevor AIR Control geschlossen wird?',
      tone: 'warn',
      buttons: [
        { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
        { label: 'Verwerfen', value: 'discard', variant: 'danger' },
        { label: 'Speichern', value: 'save', variant: 'primary' },
      ],
    });
    if (r === 'discard') return true;
    if (r !== 'save') return false;
    return save(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setCloseGuard(winId, guard);
    return () => setCloseGuard(winId, null);
  }, [winId, guard]);

  // ---- running actions -------------------------------------------------------

  const flashWidget = (wid: string, tone: 'ok' | 'err') => {
    setFlash((f) => ({ ...f, [wid]: tone }));
    setTimeout(() => setFlash((f) => {
      const n = { ...f };
      delete n[wid];
      return n;
    }), 650);
  };
  const runWidget = useCallback(async (w: Widget) => {
    if (!w.action) {
      setStatus({ text: `"${w.label}" hat keine Aktion. Wechsle zu "Bearbeiten", um eine zuzuweisen.`, tone: 'info' });
      return;
    }
    const def = getAction(w.action);
    if (!def) {
      setStatus({ text: `Aktion ${w.action} ist nicht verfügbar.`, tone: 'err' });
      flashWidget(w.id, 'err');
      return;
    }
    const res = await runAction(w.action, paramsFor(w), 'aircontrol');
    setStatus({ text: `${def.title}: ${res.ok ? (res.message ?? 'ausgeführt') : (res.message ?? 'fehlgeschlagen')}`, tone: res.ok ? 'ok' : 'err' });
    flashWidget(w.id, res.ok ? 'ok' : 'err');
  }, []);

  // ---- interaction engine (pointer and hands) ---------------------------------

  const stagePoint = (cx: number, cy: number) => {
    const el = stageRef.current!;
    const l = toLocal(el, cx, cy);
    return { x: l.x, y: l.y };
  };
  const sliderUpdate = (d: Extract<Drag, { kind: 'slide' }>, cx: number, cy: number, final: boolean) => {
    const el = stageRef.current?.querySelector<HTMLElement>(`[data-wid="${d.wid}"] .actl-track`);
    const w = findWidget(d.pid, d.wid);
    if (!el || !w) return;
    const r = el.getBoundingClientRect();
    const lx = cx - r.left;
    const ly = cy - r.top;
    let patch: Partial<Widget>;
    if (w.kind === 'xy') patch = { value: clamp01(lx / r.width), valueY: clamp01(1 - ly / r.height) };
    else patch = { value: sliderValueAt(w, lx, ly, r.width, r.height, 0) };
    const next = mapWidget(layoutRef.current, d.pid, d.wid, (x) => ({ ...x, ...patch }));
    commit(next, 'state');
    const nw = findWidget(d.pid, d.wid)!;
    const critical = !!getAction(nw.action)?.critical;
    const now = performance.now();
    if (final || (!critical && now - d.last > 120)) {
      d.last = now;
      if (nw.action) void runWidget(nw);
    }
  };

  const down = (key: string, cx: number, cy: number, target: Element | null) => {
    if (!target || !stageRef.current?.contains(target)) return;
    const handle = (target.closest('[data-handle]') as HTMLElement | null)?.dataset.handle;
    const wEl = target.closest<HTMLElement>('[data-wid]');
    const pEl = target.closest<HTMLElement>('[data-pid]');
    const pid = pEl?.dataset.pid;
    const p = stagePoint(cx, cy);
    if (!pid) {
      if (modeRef.current === 'edit') setSel(null);
      return;
    }
    const panel = layoutRef.current.panels.find((x) => x.id === pid);
    if (!panel) return;
    // Bring the panel to the front.
    if (layoutRef.current.panels[layoutRef.current.panels.length - 1]?.id !== pid) {
      commit({ ...layoutRef.current, panels: [...layoutRef.current.panels.filter((x) => x.id !== pid), panel] }, 'none');
    }
    if (handle === 'panel-move') {
      if (modeRef.current === 'edit') {
        setSel({ pid });
        checkpoint();
      }
      drags.current.set(key, { kind: 'move-p', pid, sx: p.x, sy: p.y, ox: panel.x, oy: panel.y });
      return;
    }
    if (modeRef.current === 'edit') {
      if (handle === 'panel-size') {
        checkpoint();
        setSel({ pid });
        drags.current.set(key, { kind: 'size-p', pid, sx: p.x, sy: p.y, ow: panel.w, oh: panel.h });
        return;
      }
      const wid = wEl?.dataset.wid;
      const w = wid ? panel.widgets.find((x) => x.id === wid) : undefined;
      if (w) {
        checkpoint();
        setSel({ pid, wid: w.id });
        if (handle === 'widget-size') drags.current.set(key, { kind: 'size-w', pid, wid: w.id, sx: p.x, sy: p.y, ow: w.w, oh: w.h });
        else drags.current.set(key, { kind: 'move-w', pid, wid: w.id, sx: p.x, sy: p.y, ox: w.x, oy: w.y });
        return;
      }
      setSel({ pid });
      return;
    }
    // Live mode
    const wid = wEl?.dataset.wid;
    const w = wid ? panel.widgets.find((x) => x.id === wid) : undefined;
    if (!w) return;
    if (w.kind === 'slider' || w.kind === 'xy') {
      const d: Extract<Drag, { kind: 'slide' }> = { kind: 'slide', pid, wid: w.id, last: 0 };
      drags.current.set(key, d);
      sliderUpdate(d, cx, cy, false);
    } else {
      drags.current.set(key, { kind: 'press', pid, wid: w.id });
      setPressed((s) => ({ ...s, [w.id]: true }));
    }
  };

  const move = (key: string, cx: number, cy: number) => {
    const d = drags.current.get(key);
    if (!d) return;
    const p = stagePoint(cx, cy);
    const sn = (v: number) => (snapRef.current ? snap(v) : Math.round(v));
    const l = layoutRef.current;
    switch (d.kind) {
      case 'slide':
        sliderUpdate(d, cx, cy, false);
        break;
      case 'move-p':
        commit(mapPanel(l, d.pid, (x) => ({ ...x, x: Math.max(0, sn(d.ox + p.x - d.sx)), y: Math.max(0, sn(d.oy + p.y - d.sy)) })), modeRef.current === 'edit' ? 'struct' : 'state');
        break;
      case 'size-p':
        commit(mapPanel(l, d.pid, (x) => {
          const min = fitPanel(x);
          return { ...x, w: Math.max(min.w, sn(d.ow + p.x - d.sx)), h: Math.max(min.h, sn(d.oh + p.y - d.sy)) };
        }));
        break;
      case 'move-w':
        commit(mapPanel(l, d.pid, (pn) => {
          const widgets = pn.widgets.map((w) => {
            if (w.id !== d.wid) return w;
            const x = Math.max(0, Math.min(pn.w - w.w - GRID, sn(d.ox + p.x - d.sx)));
            const y = Math.max(0, Math.min(pn.h - PANEL_HEADER - w.h - GRID, sn(d.oy + p.y - d.sy)));
            return { ...w, x, y };
          });
          return { ...pn, widgets };
        }));
        break;
      case 'size-w':
        commit(mapPanel(l, d.pid, (pn) => {
          const widgets = pn.widgets.map((w) => (w.id === d.wid ? { ...w, w: Math.max(48, sn(d.ow + p.x - d.sx)), h: Math.max(40, sn(d.oh + p.y - d.sy)) } : w));
          const grown = { ...pn, widgets };
          const min = fitPanel(grown);
          return { ...grown, w: Math.max(pn.w, min.w), h: Math.max(pn.h, min.h) };
        }));
        break;
    }
  };

  const up = (key: string, cx: number, cy: number, over: Element | null) => {
    const d = drags.current.get(key);
    if (!d) return;
    drags.current.delete(key);
    if (d.kind === 'press') {
      setPressed((s) => {
        const n = { ...s };
        delete n[d.wid];
        return n;
      });
      const stillOver = over?.closest<HTMLElement>('[data-wid]')?.dataset.wid === d.wid;
      const w = findWidget(d.pid, d.wid);
      if (!w || !stillOver) return;
      if (w.kind === 'toggle') {
        commit(mapWidget(layoutRef.current, d.pid, d.wid, (x) => ({ ...x, on: !x.on })), 'state');
        void runWidget(findWidget(d.pid, d.wid)!);
      } else void runWidget(w);
    } else if (d.kind === 'slide') sliderUpdate(d, cx, cy, true);
  };

  // Pointer events
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest('input, select, textarea')) return;
    down(`p${e.pointerId}`, e.clientX, e.clientY, target);
    if (drags.current.has(`p${e.pointerId}`)) {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => move(`p${e.pointerId}`, e.clientX, e.clientY);
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => up(`p${e.pointerId}`, e.clientX, e.clientY, document.elementFromPoint(e.clientX, e.clientY));

  // Hands
  useStageCursor(stageRef, !minimized);
  useHands(
    (f) => {
      const stage = stageRef.current;
      if (!stage) return;
      f.hands.slice(0, 2).forEach((h, i) => {
        const key = `h${h.id}`;
        const { x, y } = h.screen;
        const inside = toLocal(stage, x, y).inside;
        const el = inside ? document.elementFromPoint(x, y) : null;
        const edge = edges.current.step(h);
        if (edge === 'down' && inside) down(key, x, y, el);
        else if (edge === 'hold') move(key, x, y);
        else if (edge === 'up') up(key, x, y, el);
        // Hover highlight
        const prev = hover.current.get(key);
        const cur = el?.closest('[data-wid]') ?? null;
        if (prev !== cur) {
          prev?.classList.remove('hand-hover');
          if (cur) {
            cur.classList.add('hand-hover');
            hover.current.set(key, cur);
          } else hover.current.delete(key);
        }
        const m = markers.current[i];
        if (m) {
          const l = toLocal(stage, x, y);
          m.hidden = !l.inside;
          m.style.transform = `translate(${l.x}px, ${l.y}px)`;
          m.classList.toggle('down', h.pinch.active);
        }
      });
      for (let i = f.hands.length; i < 2; i++) if (markers.current[i]) markers.current[i]!.hidden = true;
      for (const id of edges.current.lost(f)) {
        const d = drags.current.get(`h${id}`);
        if (d?.kind === 'press') up(`h${id}`, 0, 0, null);
        else drags.current.delete(`h${id}`);
        hover.current.get(`h${id}`)?.classList.remove('hand-hover');
        hover.current.delete(`h${id}`);
      }
    },
    !minimized,
  );

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- editing commands --------------------------------------------------------

  const addPanel = () => {
    checkpoint();
    const l = layoutRef.current;
    const n = l.panels.length;
    const p: Panel = { id: makeId('p'), name: `Panel ${n + 1}`, color: '#8b5cf6', x: 24 + (n % 4) * 32, y: 24 + (n % 4) * 32, w: 312, h: 200, widgets: [] };
    commit({ ...l, panels: [...l.panels, p] });
    setSel({ pid: p.id });
    setMode('edit');
  };
  const addWidget = (kind: WidgetKind) => {
    checkpoint();
    let l = layoutRef.current;
    let pid = sel?.pid && l.panels.some((p) => p.id === sel.pid) ? sel.pid : l.panels[l.panels.length - 1]?.id;
    if (!pid) {
      const p: Panel = { id: makeId('p'), name: 'Panel 1', color: '#8b5cf6', x: 24, y: 24, w: 312, h: 200, widgets: [] };
      l = { ...l, panels: [p] };
      pid = p.id;
    }
    const d = WIDGET_DEFAULTS[kind];
    const w: Widget = { id: makeId('w'), kind, label: d.label, color: '#4f8cff', x: GRID, y: GRID, w: d.w, h: d.h, action: '', params: {}, onParams: kind === 'toggle' ? {} : undefined, value: kind === 'slider' ? 0.5 : kind === 'xy' ? 0.5 : undefined, valueY: kind === 'xy' ? 0.5 : undefined, min: kind === 'slider' || kind === 'xy' ? 0 : undefined, max: kind === 'slider' || kind === 'xy' ? 100 : undefined, step: kind === 'slider' || kind === 'xy' ? 1 : undefined };
    const next = mapPanel(l, pid, (p) => {
      const bottom = p.widgets.reduce((m, x) => Math.max(m, x.y + x.h), 0);
      const placed = { ...w, y: p.widgets.length ? bottom + GRID : GRID };
      const np = { ...p, widgets: [...p.widgets, placed] };
      const min = fitPanel(np);
      return { ...np, w: Math.max(np.w, min.w), h: Math.max(np.h, min.h) };
    });
    commit(next);
    setSel({ pid, wid: w.id });
    setMode('edit');
  };
  const patchSelWidget = (patch: Partial<Widget>) => {
    if (!sel?.wid) return;
    checkpointDebounced();
    commit(mapWidget(layoutRef.current, sel.pid, sel.wid, (w) => ({ ...w, ...patch })));
  };
  const lastCp = useRef(0);
  const checkpointDebounced = () => {
    const now = performance.now();
    if (now - lastCp.current > 800) checkpoint();
    lastCp.current = now;
  };
  const deleteSel = async () => {
    if (!sel) return;
    if (sel.wid) {
      checkpoint();
      commit(mapPanel(layoutRef.current, sel.pid, (p) => ({ ...p, widgets: p.widgets.filter((w) => w.id !== sel.wid) })));
      setSel({ pid: sel.pid });
      return;
    }
    const p = layoutRef.current.panels.find((x) => x.id === sel.pid);
    if (!p) return;
    if (p.widgets.length) {
      const ok = await confirmDialog({ title: `Panel "${p.name}" entfernen?`, message: `Das Panel und seine ${p.widgets.length} Elemente werden entfernt. Mit "Rückgängig" holst du es zurück.`, confirmLabel: 'Entfernen', danger: true });
      if (!ok) return;
    }
    checkpoint();
    commit({ ...layoutRef.current, panels: layoutRef.current.panels.filter((x) => x.id !== sel.pid) });
    setSel(null);
  };
  const duplicateSel = () => {
    if (!sel?.wid) return;
    const w = findWidget(sel.pid, sel.wid);
    if (!w) return;
    checkpoint();
    const copy = { ...w, id: makeId('w'), x: w.x + GRID * 2, y: w.y + GRID * 2 };
    commit(mapPanel(layoutRef.current, sel.pid, (p) => {
      const np = { ...p, widgets: [...p.widgets, copy] };
      const min = fitPanel(np);
      return { ...np, w: Math.max(np.w, min.w), h: Math.max(np.h, min.h) };
    }));
    setSel({ pid: sel.pid, wid: copy.id });
  };
  const undo = () => {
    const prev = hist.current.undo(layoutRef.current);
    if (prev) commit(prev);
    bump();
  };
  const redo = () => {
    const next = hist.current.redo(layoutRef.current);
    if (next) commit(next);
    bump();
  };

  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        void save(e.shiftKey);
      } else if (mod && k === 'z' && modeRef.current === 'edit') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === 'y' && modeRef.current === 'edit') {
        e.preventDefault();
        redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && modeRef.current === 'edit' && sel) {
        e.preventDefault();
        void deleteSel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- render --------------------------------------------------------------------

  const selPanel = sel ? layout.panels.find((p) => p.id === sel.pid) : undefined;
  const selWidget = sel?.wid ? selPanel?.widgets.find((w) => w.id === sel.wid) : undefined;
  const editing = mode === 'edit';

  return (
    <div className="app-root actl-root">
      <div className="actl-top">
        <Segmented
          value={mode}
          onChange={(m) => {
            setMode(m);
            if (m === 'live') setSel(null);
          }}
          label="Modus"
          options={[
            { value: 'live', label: 'Bedienen', icon: 'hand' },
            { value: 'edit', label: 'Bearbeiten', icon: 'edit' },
          ]}
        />
        <Button size="sm" icon="plus" onClick={newLayout}>
          Neu
        </Button>
        <Button size="sm" icon="folderOpen" onClick={(e) => openFileMenu(e, CONTROL_DIR, ['.icontrol'], (p) => void load(p), '.icontrol,application/json')}>
          Öffnen
        </Button>
        <Button size="sm" icon="save" onClick={() => void save(false)} title="Speichern (Strg+S)">
          Speichern
        </Button>
        <IconButton icon="download" label="Als .icontrol exportieren" onClick={() => void saveFile(new Blob([serializeLayout(layoutRef.current)], { type: 'application/json' }), `${layoutRef.current.name || 'Layout'}.icontrol`)} />
        <HandBar compact />
      </div>
      {editing && (
        <div className="actl-editbar">
          <Button size="sm" icon="window" onClick={addPanel}>
            Panel
          </Button>
          <span className="actl-sep" />
          {(['button', 'toggle', 'slider', 'xy'] as WidgetKind[]).map((k) => (
            <Button key={k} size="sm" icon="plus" onClick={() => addWidget(k)}>
              {KIND_LABEL[k]}
            </Button>
          ))}
          <span className="actl-sep" />
          <IconButton icon="undo" label="Rückgängig (Strg+Z)" onClick={undo} disabled={!hist.current.past.length} />
          <IconButton icon="redo" label="Wiederholen" onClick={redo} disabled={!hist.current.future.length} />
          <Toggle checked={snapOn} onChange={setSnapOn} label="Raster" />
        </div>
      )}
      <div className="app-body">
        <div
          ref={stageRef}
          className={`actl-stage ${editing ? 'editing' : 'live'}`}
          data-hand-mode="raw"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {layout.panels.map((p) => {
            const x = Math.max(0, Math.min(p.x, stageSize.w - 120));
            const y = Math.max(0, Math.min(p.y, stageSize.h - PANEL_HEADER - 10));
            const isSel = editing && sel?.pid === p.id && !sel.wid;
            return (
              <section
                key={p.id}
                data-pid={p.id}
                className={`actl-panel ${isSel ? 'sel' : ''}`}
                style={{ left: x, top: y, width: p.w, height: p.h, ['--pc' as string]: p.color }}
                aria-label={p.name}
              >
                <header className="actl-phead" data-handle="panel-move">
                  <span className="actl-pdot" />
                  <span className="actl-pname">{p.name}</span>
                </header>
                <div className="actl-pbody">
                  {p.widgets.map((w) => (
                    <WidgetView key={w.id} w={w} editing={editing} selected={editing && sel?.wid === w.id} pressed={!!pressed[w.id]} flash={flash[w.id]} />
                  ))}
                  {!p.widgets.length && editing && <div className="actl-pempty">Leeres Panel: füge oben Knöpfe, Schalter oder Regler hinzu.</div>}
                </div>
                {editing && <div className="actl-resize" data-handle="panel-size" title="Größe ändern" />}
              </section>
            );
          })}
          {!layout.panels.length && (
            <div className="actl-empty">
              <b>Keine Panels.</b>
              <span>Wechsle zu "Bearbeiten" und lege ein Panel an.</span>
            </div>
          )}
          <div ref={(el) => void (markers.current[0] = el)} className="airk-marker" hidden />
          <div ref={(el) => void (markers.current[1] = el)} className="airk-marker" hidden />
          {status && (
            <div className={`actl-status ${status.tone}`} role="status">
              {status.text}
            </div>
          )}
        </div>
        {editing && (
          <aside className="actl-insp">
            {selWidget && selPanel ? (
              <WidgetInspector w={selWidget} onChange={patchSelWidget} onRun={() => void runWidget(selWidget)} onDuplicate={duplicateSel} onDelete={() => void deleteSel()} />
            ) : selPanel ? (
              <PanelInspector
                p={selPanel}
                onChange={(patch) => {
                  checkpointDebounced();
                  commit(mapPanel(layoutRef.current, selPanel.id, (p) => ({ ...p, ...patch })));
                }}
                onFit={() => {
                  checkpoint();
                  commit(mapPanel(layoutRef.current, selPanel.id, (p) => ({ ...p, ...fitPanel(p) })));
                }}
                onDelete={() => void deleteSel()}
              />
            ) : (
              <LayoutInspector
                layout={layout}
                onRename={(name) => {
                  checkpointDebounced();
                  commit({ ...layoutRef.current, name });
                }}
              />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function WidgetView({ w, editing, selected, pressed, flash }: { w: Widget; editing: boolean; selected: boolean; pressed: boolean; flash?: 'ok' | 'err' }) {
  const missing = !!w.action && !getAction(w.action);
  const cls = `actl-w k-${w.kind} ${selected ? 'sel' : ''} ${pressed ? 'pressed' : ''} ${flash ? `flash-${flash}` : ''} ${w.kind === 'toggle' && w.on ? 'on' : ''} ${missing ? 'missing' : ''} ${!w.action ? 'unbound' : ''}`;
  const style = { left: w.x, top: w.y, width: w.w, height: w.h, ['--wc' as string]: w.color };
  let body: React.ReactNode;
  if (w.kind === 'button') body = <span className="actl-wlabel">{w.label}</span>;
  else if (w.kind === 'toggle')
    body = (
      <>
        <span className="actl-wlabel">{w.label}</span>
        <span className="actl-switch" aria-hidden>
          <span />
        </span>
      </>
    );
  else if (w.kind === 'slider') {
    const v = w.value ?? 0;
    const shown = w.param ? paramsFor(w)[w.param] : Math.round(v * 100);
    body = (
      <>
        <span className="actl-wlabel">
          {w.label} <b>{String(shown)}</b>
        </span>
        <span className={`actl-track ${w.vertical ? 'v' : 'h'}`}>
          <span className="actl-fill" style={w.vertical ? { height: `${v * 100}%` } : { width: `${v * 100}%` }} />
          <span className="actl-thumb" style={w.vertical ? { bottom: `calc(${v * 100}% - 9px)` } : { left: `calc(${v * 100}% - 9px)` }} />
        </span>
      </>
    );
  } else {
    const vx = w.value ?? 0.5;
    const vy = w.valueY ?? 0.5;
    body = (
      <>
        <span className="actl-wlabel">{w.label}</span>
        <span className="actl-track xy">
          <span className="actl-cross" style={{ left: `${vx * 100}%`, top: `${(1 - vy) * 100}%` }} />
        </span>
      </>
    );
  }
  return (
    <div
      className={cls}
      data-wid={w.id}
      style={style}
      role={w.kind === 'slider' || w.kind === 'xy' ? 'slider' : w.kind === 'toggle' ? 'switch' : 'button'}
      aria-checked={w.kind === 'toggle' ? !!w.on : undefined}
      aria-valuenow={w.kind === 'slider' ? Math.round((w.value ?? 0) * 100) : undefined}
      aria-label={w.label}
      title={missing ? `Aktion ${w.action} nicht verfügbar` : w.action ? `${w.label}: ${getAction(w.action)?.title ?? w.action}` : `${w.label}: keine Aktion`}
    >
      {body}
      {editing && <span className="actl-wresize" data-handle="widget-size" />}
    </div>
  );
}
