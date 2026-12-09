// Arrangement: all tracks as lanes with their notes, plus a piano roll for the
// selected track. Ruler click sets the playhead, ruler drag sets the loop.
// Notes: click selects, drag moves, right edge resizes, double click adds or
// deletes, rubber band selects; quantize, velocity and keyboard editing.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { NoteEv, Track } from '../../audio/project';
import { nid } from '../../audio/project';
import { isBlack, midiToName } from '../../audio/theory';
import { DRUM_PIECES } from '../../audio/voices/drums';
import { Button, capturePointer, IconButton, Select, Slider, Toggle } from '../../ui';
import { averageVelocity, chromaticRows, deleteNotes, GRIDS, moveNotes, notesInRect, quantizeNotes, resizeNotes, setVelocity } from './roll';
import { commit, getEngine, redo, selectTrack, studio, undo, useEngine, useStudio } from './state';

const LEFT = 132;
const RULER = 22;
const GAP = 6;
const EDGE = 7;

interface RowInfo {
  rows: number[];
  labels: Map<number, string>;
  chromatic: boolean;
}

function rowInfo(track: Track): RowInfo {
  const p = track.patch;
  if (p.engine === 'drums') {
    const sorted = [...DRUM_PIECES].sort((a, b) => b.midi - a.midi);
    return { rows: sorted.map((d) => d.midi), labels: new Map(sorted.map((d) => [d.midi, d.label])), chromatic: false };
  }
  if (p.engine === 'custom' && p.def.elements.length) {
    const els = [...p.def.elements].sort((a, b) => b.note - a.note);
    return { rows: els.map((e) => e.note), labels: new Map(els.map((e) => [e.note, e.label])), chromatic: false };
  }
  const center = p.engine === 'sample' ? p.root : p.engine === 'guitar' ? 52 : 60;
  const rows = chromaticRows(track.notes, 24, center);
  return { rows, labels: new Map(rows.map((m) => [m, midiToName(m)])), chromatic: true };
}

type Drag =
  | { kind: 'move'; x0: number; y0: number; dt: number; drow: number; moved: boolean; hitId: string; additive: boolean }
  | { kind: 'resize'; x0: number; dd: number }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | { kind: 'ruler'; x0: number; b0: number; b1: number; moved: boolean }
  | null;

export function Arrangement({ paused }: { paused: boolean }) {
  const project = useStudio((s) => s.project);
  const trackId = useStudio((s) => s.trackId);
  const engine = useEngine();
  const track = project.tracks.find((t) => t.id === trackId) ?? project.tracks[0];
  const info = useMemo(() => rowInfo(track), [track]);
  const [grid, setGrid] = useState('0.25');
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [follow, setFollow] = useState(true);
  const g = Number(grid);

  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 0, ppb: 40, rowY: 0, w: 0, h: 0 });
  const drag = useRef<Drag>(null);
  const dirty = useRef(true);
  const centerRows = useRef(true);
  const velSession = useRef(false);
  const state = useRef({ project, track, info, sel, g });
  state.current = { project, track, info, sel, g };

  useEffect(() => {
    centerRows.current = true;
  }, [track.id]);

  // keep selection valid for the current track
  useEffect(() => {
    setSel((s) => {
      const ids = new Set(track.notes.map((n) => n.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
    dirty.current = true;
  }, [track]);
  useEffect(() => {
    velSession.current = false;
    dirty.current = true;
  }, [sel]);
  useEffect(() => {
    dirty.current = true;
  }, [project, grid]);

  const editNotes = (fn: (n: NoteEv[]) => NoteEv[], undo = true) => {
    const id = state.current.track.id;
    commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, notes: fn(t.notes) } : t)) }), undo);
  };

  // ---------------------------------------------------------------- geometry
  const laneArea = () => {
    const n = state.current.project.tracks.length;
    const laneH = Math.max(9, Math.min(16, 96 / Math.max(1, n)));
    return { top: RULER, laneH, h: laneH * n };
  };
  const rollArea = () => {
    const la = laneArea();
    const top = la.top + la.h + GAP;
    const h = Math.max(40, view.current.h - top);
    const rows = state.current.info.rows.length;
    const rowH = Math.max(12, Math.min(22, h / Math.max(1, rows)));
    const maxScroll = Math.max(0, rows * rowH - h);
    view.current.rowY = Math.min(maxScroll, Math.max(0, view.current.rowY));
    return { top, h, rowH, maxScroll };
  };
  const xOf = (beat: number) => LEFT + (beat - view.current.x) * view.current.ppb;
  const beatOf = (x: number) => view.current.x + (x - LEFT) / view.current.ppb;
  const rowAt = (y: number) => {
    const r = rollArea();
    return Math.floor((y - r.top + view.current.rowY) / r.rowH);
  };
  const noteAt = (x: number, y: number): { n: NoteEv; edge: boolean } | null => {
    const r = rollArea();
    if (y < r.top || x < LEFT) return null;
    const row = rowAt(y);
    const m = state.current.info.rows[row];
    if (m === undefined) return null;
    const b = beatOf(x);
    const notes = state.current.track.notes;
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      if (n.m !== m || b < n.t || b > n.t + n.d + 2 / view.current.ppb) continue;
      const right = xOf(n.t + n.d);
      return { n, edge: right - x <= EDGE && n.d * view.current.ppb > 12 };
    }
    return null;
  };

  // ---------------------------------------------------------------- drawing
  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const ro = new ResizeObserver(() => {
      view.current.w = w.clientWidth;
      view.current.h = w.clientHeight;
      dirty.current = true;
    });
    ro.observe(w);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const e = getEngine();
      const playing = !!e?.state.playing;
      if (!dirty.current && !playing) return;
      dirty.current = false;
      draw(playing);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paused, follow]); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = (playing: boolean) => {
    const c = canvas.current;
    if (!c) return;
    const { w, h } = view.current;
    if (w < 10 || h < 10) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(c);
    const accent = cs.getPropertyValue('--accent').trim() || '#4f8cff';
    const text = cs.getPropertyValue('--text').trim() || '#eef1ff';
    const text3 = cs.getPropertyValue('--text-3').trim() || '#707aa8';
    const light = document.documentElement.dataset.theme === 'light';
    const line = light ? 'rgba(40,60,140,0.10)' : 'rgba(150,170,255,0.08)';
    const lineStrong = light ? 'rgba(40,60,140,0.22)' : 'rgba(160,180,255,0.2)';
    const { project: p, track: t, info: ri, sel: s, g: gridB } = state.current;
    if (centerRows.current) {
      // show the notes of a newly selected track (or the middle of the range)
      centerRows.current = false;
      const r0 = rollArea();
      const idx = t.notes.length ? t.notes.reduce((a, n) => a + Math.max(0, ri.rows.indexOf(n.m)), 0) / t.notes.length : ri.rows.length / 2;
      view.current.rowY = idx * r0.rowH - r0.h / 2;
      rollArea();
    }
    const e = getEngine();
    const pos = e ? e.position() : 0;
    const v = view.current;

    // follow the playhead
    if (playing && follow) {
      const right = beatOf(w - 30);
      if (pos > right || pos < v.x) v.x = Math.max(0, pos - 1);
    }

    ctx.clearRect(0, 0, w, h);
    ctx.font = '600 11px Inter Variable, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const bpb = p.beatsPerBar;
    const b0 = Math.max(0, Math.floor(v.x));
    const b1 = beatOf(w) + 1;

    // ruler
    ctx.fillStyle = light ? 'rgba(220,226,250,0.8)' : 'rgba(10,14,32,0.6)';
    ctx.fillRect(0, 0, w, RULER);
    if (p.loop.end > p.loop.start) {
      const lx0 = Math.max(LEFT, xOf(p.loop.start));
      const lx1 = Math.min(w, xOf(p.loop.end));
      if (lx1 > lx0) {
        ctx.fillStyle = p.loop.on ? accent : text3;
        ctx.globalAlpha = p.loop.on ? 0.35 : 0.15;
        ctx.fillRect(lx0, 2, lx1 - lx0, RULER - 4);
        ctx.globalAlpha = 1;
      }
    }
    const d = drag.current;
    if (d?.kind === 'ruler' && d.moved) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.5;
      const a = xOf(Math.min(d.b0, d.b1));
      ctx.fillRect(a, 2, Math.abs(d.b1 - d.b0) * v.ppb, RULER - 4);
      ctx.globalAlpha = 1;
    }
    for (let b = b0; b < b1; b++) {
      const x = xOf(b);
      if (x < LEFT) continue;
      const bar = b % bpb === 0;
      if (!bar && v.ppb < 14) continue;
      ctx.fillStyle = bar ? text : text3;
      ctx.fillRect(x, bar ? 4 : 12, 1, bar ? RULER - 4 : RULER - 12);
      if (bar && (v.ppb * bpb > 28 || (b / bpb) % 4 === 0)) ctx.fillText(String(b / bpb + 1), x + 4, 9);
    }

    // lanes (all tracks)
    const la = laneArea();
    p.tracks.forEach((tr, i) => {
      const y = la.top + i * la.laneH;
      if (tr.id === t.id) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(0, y, w, la.laneH);
        ctx.globalAlpha = 1;
      } else if (i % 2) {
        ctx.fillStyle = line;
        ctx.fillRect(0, y, w, la.laneH);
      }
      ctx.fillStyle = tr.color;
      ctx.fillRect(8, y + la.laneH / 2 - 3, 6, 6);
      ctx.fillStyle = tr.id === t.id ? text : text3;
      ctx.font = `${la.laneH >= 13 ? 600 : 500} ${la.laneH >= 13 ? 11 : 9}px Inter Variable, system-ui, sans-serif`;
      ctx.fillText(tr.name.length > 16 ? `${tr.name.slice(0, 15)}.` : tr.name, 20, y + la.laneH / 2 + 0.5);
      if (!tr.notes.length) return;
      let lo = 127;
      let hi = 0;
      for (const n of tr.notes) {
        lo = Math.min(lo, n.m);
        hi = Math.max(hi, n.m);
      }
      const span = Math.max(1, hi - lo);
      ctx.fillStyle = tr.color;
      ctx.globalAlpha = tr.mute ? 0.3 : 0.9;
      for (const n of tr.notes) {
        const x = xOf(n.t);
        const x2 = xOf(n.t + n.d);
        if (x2 < LEFT || x > w) continue;
        const ny = y + 2 + (1 - (n.m - lo) / span) * (la.laneH - 6);
        ctx.fillRect(Math.max(LEFT, x), ny, Math.max(2, x2 - Math.max(LEFT, x)), 2);
      }
      ctx.globalAlpha = 1;
    });
    ctx.font = '600 11px Inter Variable, system-ui, sans-serif';

    // piano roll
    const r = rollArea();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, r.top, w, r.h);
    ctx.clip();
    ctx.fillStyle = lineStrong;
    ctx.fillRect(0, r.top - GAP / 2 - 0.5, w, 1);
    ri.rows.forEach((m, i) => {
      const y = r.top + i * r.rowH - v.rowY;
      if (y + r.rowH < r.top || y > r.top + r.h) return;
      if (ri.chromatic && isBlack(m)) {
        ctx.fillStyle = light ? 'rgba(40,60,140,0.06)' : 'rgba(0,0,0,0.22)';
        ctx.fillRect(0, y, w, r.rowH);
      }
      if (ri.chromatic ? m % 12 === 0 : true) {
        ctx.fillStyle = line;
        ctx.fillRect(LEFT, y + r.rowH - 1, w - LEFT, 1);
      }
      const show = !ri.chromatic || m % 12 === 0 || r.rowH >= 16;
      if (show) {
        ctx.fillStyle = ri.chromatic && m % 12 !== 0 ? text3 : text;
        const lbl = ri.labels.get(m) ?? midiToName(m);
        ctx.fillText(lbl.length > 17 ? `${lbl.slice(0, 16)}.` : lbl, 10, y + r.rowH / 2 + 0.5);
      }
    });
    // vertical grid
    const step = gridB * v.ppb >= 7 ? gridB : v.ppb >= 7 ? 1 : bpb;
    const first = Math.floor(v.x / step) * step;
    for (let b = first; b < b1; b += step) {
      const x = xOf(b);
      if (x < LEFT) continue;
      const isBar = Math.abs(b / bpb - Math.round(b / bpb)) < 1e-6;
      const isBeat = Math.abs(b - Math.round(b)) < 1e-6;
      ctx.fillStyle = isBar ? lineStrong : isBeat ? line : line;
      ctx.globalAlpha = isBar || isBeat ? 1 : 0.55;
      ctx.fillRect(x, r.top, 1, r.h);
    }
    ctx.globalAlpha = 1;
    // notes
    const rowIdx = new Map(ri.rows.map((m, i) => [m, i]));
    const mv = d?.kind === 'move' ? d : null;
    const rs = d?.kind === 'resize' ? d : null;
    for (const n of t.notes) {
      let nt = n.t;
      let nd = n.d;
      let idx = rowIdx.get(n.m);
      if (idx === undefined) continue;
      if (s.has(n.id) && mv) {
        nt = Math.max(0, n.t + mv.dt);
        idx = Math.max(0, Math.min(ri.rows.length - 1, idx + mv.drow));
      }
      if (s.has(n.id) && rs) nd = Math.max(1 / 32, n.d + rs.dd);
      const x = xOf(nt);
      const x2 = xOf(nt + nd);
      if (x2 < LEFT || x > w) continue;
      const y = r.top + idx * r.rowH - v.rowY;
      const xx = Math.max(LEFT, x);
      const ww = Math.max(3, x2 - xx - 1);
      ctx.fillStyle = t.color;
      ctx.globalAlpha = 0.4 + 0.6 * n.v;
      ctx.fillRect(xx, y + 1, ww, r.rowH - 2);
      ctx.globalAlpha = 1;
      if (s.has(n.id)) {
        ctx.strokeStyle = text;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(xx + 0.75, y + 1.75, ww - 1.5, r.rowH - 3.5);
      }
      if (ww > 8) {
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillRect(xx + ww - 3, y + 3, 1.5, r.rowH - 6);
      }
    }
    if (!t.notes.length) {
      ctx.fillStyle = text3;
      ctx.textAlign = 'center';
      ctx.fillText('Doppelklick setzt eine Note. Oder nimm mit dem roten Knopf auf.', LEFT + (w - LEFT) / 2, r.top + Math.min(r.h, ri.rows.length * r.rowH) / 2);
      ctx.textAlign = 'left';
    }
    if (d?.kind === 'marquee') {
      ctx.strokeStyle = accent;
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.15;
      ctx.fillRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.min(d.x0, d.x1) + 0.5, Math.min(d.y0, d.y1) + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    ctx.restore();

    // gutter separator and playhead
    ctx.fillStyle = lineStrong;
    ctx.fillRect(LEFT - 1, 0, 1, h);
    const px = xOf(pos);
    if (px >= LEFT && px <= w) {
      ctx.fillStyle = e?.state.recording ? '#ff5c7a' : accent;
      ctx.fillRect(px - 0.5, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 6, 0);
      ctx.lineTo(px + 0.5, 7);
      ctx.fill();
    }
  };

  // ---------------------------------------------------------------- input
  const preview = (m: number, vel: number) => {
    const e = getEngine();
    if (!e || e.state.playing) return;
    const rel = e.play(state.current.track.id, m, vel);
    setTimeout(rel, 220);
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button > 0) return;
    canvas.current?.focus();
    const { x, y } = local(e);
    capturePointer(e.currentTarget, e);
    const la = laneArea();
    if (y < RULER) {
      if (x < LEFT) return;
      const b = Math.max(0, Math.round(beatOf(x) / state.current.g) * state.current.g);
      drag.current = { kind: 'ruler', x0: x, b0: b, b1: b, moved: false };
      return;
    }
    if (y < la.top + la.h) {
      const i = Math.floor((y - la.top) / la.laneH);
      const tr = state.current.project.tracks[i];
      if (tr && tr.id !== state.current.track.id) selectTrack(tr.id);
      return;
    }
    if (x < LEFT) {
      const m = state.current.info.rows[rowAt(y)];
      if (m !== undefined) preview(m, 0.8);
      return;
    }
    const hit = noteAt(x, y);
    if (hit) {
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      let next = sel;
      if (additive) {
        next = new Set(sel);
        if (next.has(hit.n.id)) next.delete(hit.n.id);
        else next.add(hit.n.id);
      } else if (!sel.has(hit.n.id)) next = new Set([hit.n.id]);
      setSel(next);
      state.current.sel = next;
      if (hit.edge) drag.current = { kind: 'resize', x0: x, dd: 0 };
      else drag.current = { kind: 'move', x0: x, y0: y, dt: 0, drow: 0, moved: false, hitId: hit.n.id, additive };
      if (!additive) preview(hit.n.m, hit.n.v);
    } else {
      drag.current = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, additive: e.shiftKey || e.ctrlKey || e.metaKey };
    }
    dirty.current = true;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const d = drag.current;
    const c = canvas.current;
    if (!d) {
      if (c) {
        const hit = y > rollArea().top && x > LEFT ? noteAt(x, y) : null;
        c.style.cursor = hit ? (hit.edge ? 'ew-resize' : 'grab') : y < RULER && x > LEFT ? 'col-resize' : 'default';
      }
      return;
    }
    const gb = state.current.g;
    const ppb = view.current.ppb;
    if (d.kind === 'ruler') {
      d.b1 = Math.max(0, Math.round(beatOf(x) / gb) * gb);
      d.moved = d.moved || Math.abs(x - d.x0) > 4;
    } else if (d.kind === 'move') {
      const dt = Math.round((x - d.x0) / ppb / gb) * gb;
      const drow = Math.round((y - d.y0) / rollArea().rowH);
      if (dt !== d.dt || drow !== d.drow) {
        d.dt = dt;
        d.drow = drow;
        d.moved = true;
      }
    } else if (d.kind === 'resize') {
      d.dd = Math.round((x - d.x0) / ppb / gb) * gb;
    } else {
      d.x1 = x;
      d.y1 = y;
    }
    dirty.current = true;
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    dirty.current = true;
    if (!d) return;
    const { info: ri, track: t } = state.current;
    if (d.kind === 'ruler') {
      const e = getEngine();
      if (d.moved && Math.abs(d.b1 - d.b0) >= state.current.g) {
        const start = Math.min(d.b0, d.b1);
        const end = Math.max(d.b0, d.b1);
        commit((p) => ({ ...p, loop: { on: true, start, end } }));
      } else e?.setCursor(d.b0);
      return;
    }
    if (d.kind === 'move') {
      if (d.moved) {
        const ids = state.current.sel;
        editNotes((n) => moveNotes(n, ids, d.dt, d.drow, ri.rows));
      } else if (!d.additive && state.current.sel.size > 1) {
        const only = new Set([d.hitId]);
        setSel(only);
      }
      return;
    }
    if (d.kind === 'resize') {
      if (d.dd !== 0) {
        const ids = state.current.sel;
        editNotes((n) => resizeNotes(n, ids, d.dd));
      }
      return;
    }
    // marquee
    const r = rollArea();
    if (Math.abs(d.x1 - d.x0) < 3 && Math.abs(d.y1 - d.y0) < 3) {
      if (!d.additive) setSel(new Set());
      return;
    }
    const i0 = Math.max(0, Math.floor((Math.min(d.y0, d.y1) - r.top + view.current.rowY) / r.rowH));
    const i1 = Math.min(ri.rows.length - 1, Math.floor((Math.max(d.y0, d.y1) - r.top + view.current.rowY) / r.rowH));
    const pitches = new Set(ri.rows.slice(i0, i1 + 1));
    const ids = notesInRect(t.notes, beatOf(d.x0), beatOf(d.x1), pitches);
    setSel((s) => new Set(d.additive ? [...s, ...ids] : ids));
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    if (y < rollArea().top || x < LEFT) return;
    const hit = noteAt(x, y);
    if (hit) {
      const id = hit.n.id;
      editNotes((n) => n.filter((k) => k.id !== id));
      return;
    }
    const m = state.current.info.rows[rowAt(y)];
    if (m === undefined) return;
    const gb = state.current.g;
    const t = Math.max(0, Math.floor(beatOf(x) / gb) * gb);
    const note: NoteEv = { id: nid(), t: Math.round(t * 1000) / 1000, d: gb, m, v: 0.8 };
    editNotes((n) => [...n, note]);
    setSel(new Set([note.id]));
    preview(m, 0.8);
  };

  // wheel: scroll rows, Shift scrolls time, Ctrl zooms (non-passive listener)
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (e.ctrlKey || e.metaKey) {
        const anchor = beatOf(x);
        v.ppb = Math.max(6, Math.min(240, v.ppb * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        v.x = Math.max(0, anchor - (x - LEFT) / v.ppb);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        v.x = Math.max(0, v.x + (e.shiftKey ? e.deltaY : e.deltaX) / v.ppb);
      } else {
        v.rowY += e.deltaY * 0.5;
        rollArea();
      }
      dirty.current = true;
    };
    c.addEventListener('wheel', wheel, { passive: false });
    return () => c.removeEventListener('wheel', wheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: React.KeyboardEvent) => {
    const ids = state.current.sel;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo();
      else undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && ids.size) {
      e.preventDefault();
      editNotes((n) => deleteNotes(n, ids));
      setSel(new Set());
    } else if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSel(new Set(state.current.track.notes.map((n) => n.id)));
    } else if (e.key === 'Escape') {
      setSel(new Set());
    } else if (ids.size && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const gb = state.current.g;
      if (e.altKey) editNotes((n) => resizeNotes(n, ids, e.key === 'ArrowLeft' ? -gb : gb));
      else editNotes((n) => moveNotes(n, ids, e.key === 'ArrowLeft' ? -gb : gb, 0, state.current.info.rows));
    } else if (ids.size && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const step = e.shiftKey && state.current.info.chromatic ? 12 : 1;
      editNotes((n) => moveNotes(n, ids, 0, e.key === 'ArrowUp' ? -step : step, state.current.info.rows));
    }
  };

  const zoom = (f: number) => {
    const v = view.current;
    const mid = beatOf(LEFT + (v.w - LEFT) / 2);
    v.ppb = Math.max(6, Math.min(240, v.ppb * f));
    v.x = Math.max(0, mid - (v.w - LEFT) / 2 / v.ppb);
    dirty.current = true;
  };

  const vel = averageVelocity(track.notes, sel);

  return (
    <div className="mus-arr">
      <div className="ui-toolbar mus-arr-bar">
        <span className="mus-arr-title" style={{ '--trk': track.color } as React.CSSProperties}>
          {track.name}
          <small>
            {track.notes.length} Noten{sel.size ? `, ${sel.size} ausgewählt` : ''}
          </small>
        </span>
        <span className="ui-sep" />
        <span className="ui-label">Raster</span>
        <Select<string> value={grid} onChange={setGrid} options={GRIDS} />
        <Button size="sm" icon="grid" onClick={() => editNotes((n) => quantizeNotes(n, g, sel.size ? sel : null))} disabled={!track.notes.length} title={sel.size ? 'Ausgewählte Noten auf das Raster setzen' : 'Alle Noten dieser Spur auf das Raster setzen'}>
          Quantisieren
        </Button>
        <div className="mus-arr-vel" title="Anschlagstärke der ausgewählten Noten">
          <Slider
            label="Anschlag"
            min={0.05}
            max={1}
            value={vel ?? 0.8}
            disabled={vel === null}
            format={(v) => `${Math.round(v * 100)} %`}
            onChange={(v) => {
              const first = !velSession.current;
              velSession.current = true;
              editNotes((n) => setVelocity(n, sel, v), first);
            }}
          />
        </div>
        <IconButton
          icon="trash"
          label="Ausgewählte Noten löschen (Entf)"
          disabled={!sel.size}
          onClick={() => {
            editNotes((n) => deleteNotes(n, sel));
            setSel(new Set());
          }}
        />
        <span className="ui-spacer" />
        <Toggle checked={follow} onChange={setFollow} label="Folgen" />
        <IconButton icon="zoomOut" label="Herauszoomen (Strg+Mausrad)" onClick={() => zoom(1 / 1.4)} />
        <IconButton icon="zoomIn" label="Hineinzoomen (Strg+Mausrad)" onClick={() => zoom(1.4)} />
        <IconButton
          icon="skipBack"
          label="Zum Anfang scrollen"
          onClick={() => {
            view.current.x = 0;
            dirty.current = true;
          }}
        />
      </div>
      <div className="mus-arr-canvas" ref={wrap}>
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label={`Arrangement und Piano Roll für ${track.name}. Doppelklick setzt oder löscht Noten, Entf löscht die Auswahl, Pfeiltasten verschieben.`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      <p className="mus-hint mus-arr-hint">
        Lineal klicken setzt die Abspielposition, ziehen setzt die Schleife. Noten: Doppelklick setzt oder löscht, ziehen verschiebt, rechter Rand ändert die Länge, Umschalttaste wählt mehrere. {engine?.state.recording ? 'Aufnahme läuft.' : ''}
      </p>
    </div>
  );
}

export function useStudioPanel() {
  return useStudio((s) => s.panel);
}

export function setStudioPanel(panel: 'tracks' | 'roll') {
  studio.set({ panel });
}
