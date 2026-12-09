// Pure note editing for the arrangement view (unit tested). Times and
// durations are in beats; every function returns a new array.
import type { NoteEv } from '../../audio/project';
import { quantize } from '../../audio/theory';

export const GRIDS: { value: string; label: string }[] = [
  { value: '1', label: '1/4' },
  { value: '0.5', label: '1/8' },
  { value: '0.25', label: '1/16' },
  { value: '0.125', label: '1/32' },
];

export const MIN_LEN = 1 / 32;

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Snap note starts (and optionally lengths) of the given notes, or all notes, to the grid. */
export function quantizeNotes(notes: NoteEv[], grid: number, ids?: Set<string> | null, lengths = false): NoteEv[] {
  return notes.map((n) => {
    if (ids && ids.size && !ids.has(n.id)) return n;
    const t = Math.max(0, round3(quantize(n.t, grid)));
    const d = lengths ? Math.max(grid, round3(quantize(n.d, grid))) : n.d;
    return t === n.t && d === n.d ? n : { ...n, t, d };
  });
}

/**
 * Move notes in time (beats) and across rows. `rows` lists the MIDI note of
 * every row from top to bottom; a note on a pitch outside `rows` keeps it.
 */
export function moveNotes(notes: NoteEv[], ids: Set<string>, dt: number, drow: number, rows: number[]): NoteEv[] {
  if (!ids.size || (dt === 0 && drow === 0)) return notes;
  // keep the whole selection inside the timeline and the row range
  let minT = Infinity;
  let minIdx = Infinity;
  let maxIdx = -Infinity;
  for (const n of notes) {
    if (!ids.has(n.id)) continue;
    minT = Math.min(minT, n.t);
    const i = rows.indexOf(n.m);
    if (i >= 0) {
      minIdx = Math.min(minIdx, i);
      maxIdx = Math.max(maxIdx, i);
    }
  }
  const t = Math.max(dt, -minT);
  let r = drow;
  if (Number.isFinite(minIdx)) r = Math.max(-minIdx, Math.min(rows.length - 1 - maxIdx, drow));
  return notes.map((n) => {
    if (!ids.has(n.id)) return n;
    const i = rows.indexOf(n.m);
    const m = i >= 0 ? rows[i + r] : n.m;
    return { ...n, t: round3(n.t + t), m };
  });
}

/** Change the length of notes by `dd` beats (never shorter than `min`). */
export function resizeNotes(notes: NoteEv[], ids: Set<string>, dd: number, min = MIN_LEN): NoteEv[] {
  if (!ids.size || dd === 0) return notes;
  return notes.map((n) => (ids.has(n.id) ? { ...n, d: round3(Math.max(min, n.d + dd)) } : n));
}

export function setVelocity(notes: NoteEv[], ids: Set<string>, v: number): NoteEv[] {
  const vel = Math.round(Math.min(1, Math.max(0.01, v)) * 100) / 100;
  return notes.map((n) => (ids.has(n.id) ? { ...n, v: vel } : n));
}

export function deleteNotes(notes: NoteEv[], ids: Set<string>): NoteEv[] {
  return notes.filter((n) => !ids.has(n.id));
}

/** Ids of notes that overlap a time range and a set of pitches. */
export function notesInRect(notes: NoteEv[], t0: number, t1: number, pitches: Set<number>): string[] {
  const a = Math.min(t0, t1);
  const b = Math.max(t0, t1);
  return notes.filter((n) => n.t < b && n.t + n.d > a && pitches.has(n.m)).map((n) => n.id);
}

/** Chromatic rows (top = highest) covering the notes with some headroom. */
export function chromaticRows(notes: NoteEv[], minSpan = 24, center = 60): number[] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    lo = Math.min(lo, n.m);
    hi = Math.max(hi, n.m);
  }
  if (!Number.isFinite(lo)) {
    lo = center - Math.floor(minSpan / 2);
    hi = lo + minSpan;
  }
  lo = Math.max(0, lo - 4);
  hi = Math.min(127, hi + 4);
  while (hi - lo < minSpan) {
    if (lo > 0) lo--;
    if (hi - lo < minSpan && hi < 127) hi++;
    if (lo === 0 && hi === 127) break;
  }
  const rows: number[] = [];
  for (let m = hi; m >= lo; m--) rows.push(m);
  return rows;
}

/** Average velocity of the given notes (or null without selection). */
export function averageVelocity(notes: NoteEv[], ids: Set<string>): number | null {
  let s = 0;
  let c = 0;
  for (const n of notes) {
    if (!ids.has(n.id)) continue;
    s += n.v;
    c++;
  }
  return c ? s / c : null;
}
