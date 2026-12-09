import { describe, expect, it } from 'vitest';
import { freeNote, INSTRUMENT_FORMAT, isDrumKit, newElement, normalizeInstrument, templateInstrument } from '../src/audio/custom';
import { gmProgram, normalizePatch, patchLabel } from '../src/audio/instruments';
import type { NoteEv } from '../src/audio/project';
import { chromaticRows, deleteNotes, moveNotes, notesInRect, quantizeNotes, resizeNotes, setVelocity } from '../src/apps/airmusic/roll';

const note = (id: string, t: number, m: number, d = 0.5, v = 0.8): NoteEv => ({ id, t, d, m, v });

describe('custom instruments', () => {
  it('rejects files that are not instruments', () => {
    expect(() => normalizeInstrument(null)).toThrow();
    expect(() => normalizeInstrument({ format: 'infiniti-music', elements: [] })).toThrow(/Instrumentdatei/);
    expect(() => normalizeInstrument({ format: INSTRUMENT_FORMAT })).toThrow(/Elemente/);
    expect(() => normalizeInstrument({ format: INSTRUMENT_FORMAT, version: 99, elements: [] })).toThrow(/neueren/);
  });

  it('cleans untrusted elements: unique notes, clamped values, safe keys and colours', () => {
    const def = normalizeInstrument({
      format: INSTRUMENT_FORMAT,
      version: 1,
      name: '  Test  ',
      layout: 'weird',
      cols: 99,
      elements: [
        { id: 'a', label: 'Eins', note: 36, volume: 9, color: 'red', key: 'KeyA', sound: { type: 'drum', piece: 'snare' } },
        { id: 'a', label: '', note: 36, key: '<script>', sound: { type: 'sample', path: 'relative.wav' } },
        { note: 300, pitch: -5, sound: { type: 'sample', path: '/Musik/x.wav', root: 200, oneShot: false } },
      ],
    });
    expect(def.name).toBe('Test');
    expect(def.layout).toBe('pads');
    expect(def.cols).toBe(8);
    expect(def.elements).toHaveLength(3);
    const notes = def.elements.map((e) => e.note);
    expect(new Set(notes).size).toBe(3);
    expect(new Set(def.elements.map((e) => e.id)).size).toBe(3);
    expect(def.elements[0].volume).toBe(1.5);
    expect(def.elements[0].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(def.elements[1].key).toBe('');
    expect(def.elements[1].label).toBe('Element 2');
    // a relative sample path is not accepted: falls back to a synth sound
    expect(def.elements[1].sound.type).toBe('synth');
    const s = def.elements[2].sound;
    expect(s.type).toBe('sample');
    if (s.type === 'sample') {
      expect(s.root).toBe(127);
      expect(s.oneShot).toBe(false);
    }
    expect(def.elements[2].note).toBe(127);
    expect(def.elements[2].pitch).toBe(0);
  });

  it('round-trips templates through the normalizer', () => {
    for (const kind of ['drumPads', 'synthKeys', 'pluckStrings'] as const) {
      const t = templateInstrument(kind);
      const back = normalizeInstrument(JSON.parse(JSON.stringify(t)));
      expect(back.elements.map((e) => e.note)).toEqual(t.elements.map((e) => e.note));
      expect(back.layout).toBe(t.layout);
    }
    expect(templateInstrument('synthKeys').elements).toHaveLength(13);
    expect(isDrumKit(templateInstrument('drumPads'))).toBe(true);
    expect(isDrumKit(templateInstrument('synthKeys'))).toBe(false);
  });

  it('gives new elements a free note and key', () => {
    const def = templateInstrument('drumPads');
    const el = newElement(def);
    expect(def.elements.some((e) => e.note === el.note)).toBe(false);
    expect(def.elements.some((e) => e.key && e.key === el.key)).toBe(false);
    expect(freeNote({ elements: [{ note: 36 }, { note: 37 }] as never }, 36)).toBe(38);
  });

  it('stores custom instruments as track patches', () => {
    const def = templateInstrument('pluckStrings');
    const p = normalizePatch({ engine: 'custom', def, path: '/Projekte/Musik/Instrumente/Harfe.iinst' });
    expect(p.engine).toBe('custom');
    expect(patchLabel(p)).toBe(def.name);
    expect(gmProgram(p)).toEqual({ program: 46, drums: false });
    // a broken embedded instrument falls back to a piano instead of failing the song
    expect(normalizePatch({ engine: 'custom', def: { format: 'x' } }).engine).toBe('keys');
    expect(gmProgram(normalizePatch({ engine: 'custom', def: templateInstrument('drumPads'), path: null })).drums).toBe(true);
  });
});

describe('arrangement note editing', () => {
  const notes = [note('a', 0.13, 60), note('b', 1.02, 62), note('c', 2.49, 64)];

  it('quantizes selected notes or all notes', () => {
    const all = quantizeNotes(notes, 0.25);
    expect(all.map((n) => n.t)).toEqual([0.25, 1, 2.5]);
    const one = quantizeNotes(notes, 1, new Set(['c']));
    expect(one.map((n) => n.t)).toEqual([0.13, 1.02, 2]);
    expect(quantizeNotes([note('x', 0, 60, 0.3)], 0.25, null, true)[0].d).toBe(0.25);
  });

  it('moves notes in time and across rows without leaving the range', () => {
    const rows = [64, 63, 62, 61, 60];
    const moved = moveNotes(notes, new Set(['a', 'b']), -5, -10, rows);
    // clamped: the earliest selected note stops at 0, the highest at the top row
    expect(moved.find((n) => n.id === 'a')!.t).toBe(0);
    expect(moved.find((n) => n.id === 'b')!.m).toBe(64);
    expect(moved.find((n) => n.id === 'a')!.m).toBe(62);
    expect(moved.find((n) => n.id === 'c')).toEqual(notes[2]);
  });

  it('resizes, changes velocity, deletes and selects by rectangle', () => {
    expect(resizeNotes(notes, new Set(['a']), -2)[0].d).toBeCloseTo(1 / 32);
    expect(setVelocity(notes, new Set(['b']), 2)[1].v).toBe(1);
    expect(deleteNotes(notes, new Set(['a', 'c'])).map((n) => n.id)).toEqual(['b']);
    expect(notesInRect(notes, 0.9, 3, new Set([62, 64]))).toEqual(['b', 'c']);
  });

  it('builds chromatic rows with headroom, highest first', () => {
    const rows = chromaticRows([note('a', 0, 60), note('b', 0, 67)]);
    expect(rows[0]).toBeGreaterThan(rows[rows.length - 1]);
    expect(rows).toContain(60);
    expect(rows).toContain(67);
    expect(rows.length).toBeGreaterThanOrEqual(25);
    expect(chromaticRows([], 24, 60)).toContain(60);
  });
});
