// Music project model (.imusic, JSON). Times are in beats (quarter notes).
import { DEFAULT_FX, normalizeFx, type FxParams } from './fx';
import { defaultPatch, kindOfPatch, normalizePatch, patchLabel, type InstrumentKind, type InstrumentPatch } from './instruments';
import { synthPreset } from './voices/synth';

export const MUSIC_FORMAT = 'infiniti-music';
export const MUSIC_VERSION = 1;

export interface NoteEv {
  id: string;
  /** Start in beats. */
  t: number;
  /** Duration in beats. */
  d: number;
  /** MIDI note. */
  m: number;
  /** Velocity 0..1. */
  v: number;
}

export interface Track {
  id: string;
  name: string;
  color: string;
  patch: InstrumentPatch;
  notes: NoteEv[];
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  fx: FxParams;
}

export interface MusicProject {
  format: typeof MUSIC_FORMAT;
  version: number;
  name: string;
  bpm: number;
  beatsPerBar: number;
  loop: { on: boolean; start: number; end: number };
  tracks: Track[];
  created: number;
  modified: number;
}

export const TRACK_COLORS = ['#4f8cff', '#ff5c7a', '#34d399', '#fbbf24', '#a78bfa', '#22d3ee', '#f97316', '#e86bff'];

let counter = 0;
export function nid(prefix = 'n'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function newTrack(kind: InstrumentKind, index = 0, patch?: InstrumentPatch): Track {
  const p = patch ?? defaultPatch(kind);
  const fx = p.engine === 'synth' ? normalizeFx({ ...DEFAULT_FX, ...synthPreset(p.preset).fx }) : p.engine === 'drums' ? normalizeFx({ reverbMix: 0.06 }) : { ...DEFAULT_FX };
  return {
    id: nid('t'),
    name: patchLabel(p),
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    patch: p,
    notes: [],
    volume: kind === 'drums' ? 0.75 : 0.8,
    pan: 0,
    mute: false,
    solo: false,
    fx,
  };
}

export function newProject(name = 'Neuer Song'): MusicProject {
  const now = Date.now();
  return {
    format: MUSIC_FORMAT,
    version: MUSIC_VERSION,
    name,
    bpm: 100,
    beatsPerBar: 4,
    loop: { on: false, start: 0, end: 16 },
    tracks: [newTrack('piano', 0), newTrack('drums', 1), newTrack('guitar', 2), newTrack('synth', 3)],
    created: now,
    modified: now,
  };
}

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

/** Validate an untrusted project file and fill in defaults. Throws on wrong format. */
export function normalizeProject(x: unknown): MusicProject {
  const o = (x && typeof x === 'object' ? x : null) as Record<string, unknown> | null;
  if (!o || o.format !== MUSIC_FORMAT) throw new Error('Keine INFINITI-Musikdatei');
  if (Number(o.version) > MUSIC_VERSION) throw new Error('Diese Datei stammt aus einer neueren INFINITI-Version');
  const tracksIn = Array.isArray(o.tracks) ? o.tracks.slice(0, 64) : [];
  const tracks: Track[] = tracksIn.map((t, i) => {
    const tr = (t ?? {}) as Record<string, unknown>;
    const notes = (Array.isArray(tr.notes) ? tr.notes : [])
      .slice(0, 50000)
      .map((n) => {
        const e = (n ?? {}) as Record<string, unknown>;
        return { id: typeof e.id === 'string' ? e.id : nid(), t: num(e.t, 0, 0, 1e5), d: num(e.d, 0.25, 0.01, 1e4), m: Math.round(num(e.m, 60, 0, 127)), v: num(e.v, 0.8, 0.01, 1) };
      });
    const patch = normalizePatch(tr.patch);
    return {
      id: typeof tr.id === 'string' ? tr.id : nid('t'),
      name: typeof tr.name === 'string' ? tr.name.slice(0, 80) : patchLabel(patch),
      color: typeof tr.color === 'string' && /^#[0-9a-f]{6}$/i.test(tr.color) ? tr.color : TRACK_COLORS[i % TRACK_COLORS.length],
      patch,
      notes,
      volume: num(tr.volume, 0.8, 0, 1.5),
      pan: num(tr.pan, 0, -1, 1),
      mute: !!tr.mute,
      solo: !!tr.solo,
      fx: normalizeFx(tr.fx as Partial<FxParams>),
    };
  });
  const loop = (o.loop ?? {}) as Record<string, unknown>;
  return {
    format: MUSIC_FORMAT,
    version: MUSIC_VERSION,
    name: typeof o.name === 'string' ? o.name.slice(0, 120) : 'Song',
    bpm: num(o.bpm, 100, 30, 300),
    beatsPerBar: Math.round(num(o.beatsPerBar, 4, 1, 12)),
    loop: { on: !!loop.on, start: num(loop.start, 0, 0, 1e5), end: Math.max(num(loop.start, 0, 0, 1e5) + 1, num(loop.end, 16, 1, 1e5)) },
    tracks: tracks.length ? tracks : newProject().tracks,
    created: num(o.created, Date.now(), 0, 1e15),
    modified: num(o.modified, Date.now(), 0, 1e15),
  };
}

/** Last beat that contains a note (song length). */
export function projectLength(p: MusicProject): number {
  let end = 0;
  for (const t of p.tracks) for (const n of t.notes) end = Math.max(end, n.t + n.d);
  return end;
}

export function trackKind(t: Track): InstrumentKind {
  return kindOfPatch(t.patch);
}

export function audibleTracks(p: MusicProject): Set<string> {
  const solo = p.tracks.some((t) => t.solo);
  return new Set(p.tracks.filter((t) => !t.mute && (!solo || t.solo)).map((t) => t.id));
}
