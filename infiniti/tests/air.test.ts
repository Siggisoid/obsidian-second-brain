import { describe, expect, it } from 'vitest';
import { exampleLayouts, fitPanel, mapValue, paramsFor, parseLayout, serializeLayout, sliderValueAt, snap, unmapValue, type Widget } from '../src/apps/aircontrol/layout';
import { addPoint3D, newDoc3D, parseDoc3D, serializeDoc3D } from '../src/apps/airdraw/stroke3d';
import { History, newDoc, parseDoc, rng, serializeDoc, simplify, StrokeSmoother } from '../src/apps/airdraw/strokes';

describe('AIR Draw strokes', () => {
  it('smoother starts at the first point and filters tiny moves', () => {
    const s = new StrokeSmoother(0.5, 1);
    expect(s.push(10, 10, 1)).toEqual({ x: 10, y: 10, p: 1 });
    expect(s.push(10.2, 10.1, 1)).toBeNull();
    const p = s.push(20, 10, 1)!;
    expect(p.x).toBeGreaterThan(10);
    expect(p.x).toBeLessThan(20);
  });

  it('smoothing amount 0 follows the input exactly', () => {
    const s = new StrokeSmoother(0, 0.1);
    s.push(0, 0, 1);
    expect(s.push(5, 5, 1)).toEqual({ x: 5, y: 5, p: 1 });
  });

  it('simplify keeps end points and drops collinear points', () => {
    const pts = [0, 0, 1, 1, 0, 1, 2, 0, 1, 3, 0, 1, 4, 0, 1];
    expect(simplify(pts, 0.1)).toEqual([0, 0, 1, 4, 0, 1]);
    const corner = [0, 0, 1, 5, 0, 1, 5, 5, 1];
    expect(simplify(corner, 0.1)).toEqual(corner);
  });

  it('seeded rng is deterministic', () => {
    const a = rng(42);
    const b = rng(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('round-trips and validates .idraw documents', () => {
    const doc = newDoc('#ffffff');
    doc.strokes.push({ id: 's1', brush: 'neon', color: '#22d3ee', size: 8, points: [1.234, 2.345, 0.5], seed: 7 });
    const back = parseDoc(JSON.parse(serializeDoc(doc)));
    expect(back.background).toBe('#ffffff');
    expect(back.strokes[0].points).toEqual([1.2, 2.3, 0.5]);
    expect(() => parseDoc({ format: 'other' })).toThrow();
    const dirty = parseDoc({
      format: 'infiniti-airdraw',
      version: 1,
      background: 'url(javascript:alert(1))',
      strokes: [
        { brush: 'pen', color: 'red; x', size: 9999, points: [1, 2, 3, 'x', 1, 1] },
        { brush: 'laser', points: [1, 1, 1] },
      ],
    });
    expect(dirty.background).toBe('#0b0e1c');
    expect(dirty.strokes).toHaveLength(1);
    expect(dirty.strokes[0].color).toBe('#ffffff');
    expect(dirty.strokes[0].size).toBe(200);
    expect(dirty.strokes[0].points).toEqual([1, 2, 1]);
  });

  it('history supports undo and redo', () => {
    const h = new History<number[]>();
    let cur: number[] = [];
    h.push(cur);
    cur = [1];
    h.push(cur);
    cur = [1, 2];
    cur = h.undo(cur)!;
    expect(cur).toEqual([1]);
    cur = h.redo(cur)!;
    expect(cur).toEqual([1, 2]);
    expect(h.redo(cur)).toBeNull();
  });
});

describe('AIR Draw 3D model', () => {
  it('adds points only beyond the minimum distance', () => {
    const pts: number[] = [];
    expect(addPoint3D(pts, 0, 0, 0, 0.1)).toBe(true);
    expect(addPoint3D(pts, 0.05, 0, 0, 0.1)).toBe(false);
    expect(addPoint3D(pts, 0.2, 0, 0, 0.1)).toBe(true);
    expect(pts).toHaveLength(6);
  });

  it('round-trips .idraw3d and rejects bad data', () => {
    const d = newDoc3D();
    d.strokes.push({ id: 't', brush: 'tube', color: '#ff0000', size: 0.05, points: [0.12345, 1, 2] });
    d.camera = { position: [0, 1, 5], target: [0, 0, 0] };
    const back = parseDoc3D(JSON.parse(serializeDoc3D(d)));
    expect(back.strokes[0].points).toEqual([0.123, 1, 2]);
    expect(back.camera?.position).toEqual([0, 1, 5]);
    expect(() => parseDoc3D({ format: 'infiniti-airdraw3d', version: 9 })).toThrow();
    const bad = parseDoc3D({ format: 'infiniti-airdraw3d', version: 1, strokes: [{ brush: 'neon', points: [1, 2, Infinity, 4, 5, 6] }], camera: { position: [1, 2], target: [0, 0, 0] } });
    expect(bad.strokes[0].points).toEqual([4, 5, 6]);
    expect(bad.camera).toBeUndefined();
  });
});

describe('AIR Control layouts', () => {
  it('maps control values to parameter ranges with steps', () => {
    expect(mapValue(0, 0, 100, 1)).toBe(0);
    expect(mapValue(1, 0, 100, 1)).toBe(100);
    expect(mapValue(0.333, 0, 100, 1)).toBe(33);
    expect(mapValue(0.5, 0, 1, 0.1)).toBe(0.5);
    expect(mapValue(2, 10, 20, 1)).toBe(20);
    expect(mapValue(0.31, 0, 1, 0.1)).toBe(0.3);
    expect(unmapValue(25, 0, 100)).toBe(0.25);
    expect(snap(13)).toBe(16);
  });

  it('builds parameters per widget kind', () => {
    const base: Widget = { id: 'a', kind: 'button', label: 'x', color: '#fff', x: 0, y: 0, w: 10, h: 10, action: 'system.theme', params: { mode: 'dark' } };
    expect(paramsFor(base)).toEqual({ mode: 'dark' });
    const toggle: Widget = { ...base, kind: 'toggle', onParams: { mode: 'light' }, on: true };
    expect(paramsFor(toggle)).toEqual({ mode: 'light' });
    expect(paramsFor({ ...toggle, on: false })).toEqual({ mode: 'dark' });
    const slider: Widget = { ...base, kind: 'slider', action: 'system.volume', params: {}, param: 'percent', min: 0, max: 100, step: 5, value: 0.42 };
    expect(paramsFor(slider)).toEqual({ percent: 40 });
    const xy: Widget = { ...slider, kind: 'xy', paramY: 'y', minY: -1, maxY: 1, step: 0.5, value: 1, valueY: 0 };
    expect(paramsFor(xy)).toEqual({ percent: 100, y: -1 });
  });

  it('computes slider values from positions', () => {
    expect(sliderValueAt({ vertical: false }, 14, 0, 128, 40)).toBe(0);
    expect(sliderValueAt({ vertical: false }, 114, 0, 128, 40)).toBe(1);
    expect(sliderValueAt({ vertical: true }, 0, 14, 40, 128)).toBe(1);
  });

  it('example layouts serialise and parse cleanly', () => {
    for (const l of exampleLayouts()) {
      const back = parseLayout(JSON.parse(serializeLayout(l)));
      expect(back.panels.length).toBe(l.panels.length);
      expect(back.panels.flatMap((p) => p.widgets).every((w) => w.action)).toBe(true);
      for (const p of back.panels) {
        const fit = fitPanel(p);
        expect(p.w).toBeGreaterThanOrEqual(fit.w - 16);
        expect(p.h).toBeGreaterThanOrEqual(fit.h - 16);
      }
    }
  });

  it('sanitises untrusted layout files', () => {
    const l = parseLayout({
      format: 'infiniti-aircontrol',
      version: 1,
      name: 'x'.repeat(500),
      panels: [{ name: 'P', color: 'javascript:1', widgets: [{ kind: 'button', action: 'system.tile', params: { 'bad key': 1, ok: 'v', fn: { a: 1 } }, x: -50, w: 1 }, { kind: 'evil' }] }],
    });
    expect(l.name.length).toBe(80);
    expect(l.panels[0].color).toBe('#8b5cf6');
    expect(l.panels[0].widgets).toHaveLength(1);
    expect(l.panels[0].widgets[0].params).toEqual({ ok: 'v' });
    expect(l.panels[0].widgets[0].x).toBe(0);
    expect(l.panels[0].widgets[0].w).toBe(40);
    expect(() => parseLayout({ format: 'infiniti-aircontrol', version: 2 })).toThrow();
  });
});
