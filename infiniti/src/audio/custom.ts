// Custom instruments (.iinst, JSON): a set of elements (pads, keys or
// strings). Each element is triggered by its own MIDI note and plays a synth
// sound, a drum voice or a sample from the INFINITI file system. The same
// definition is embedded in tracks, so songs stay playable without the file.
import { DRUM_PIECES, DrumInstrument, drumMidi, type DrumPiece } from './voices/drums';
import { SampleInstrument } from './voices/sampler';
import { normalizeSynth, SynthInstrument, synthPreset, SYNTH_PRESETS, type SynthParams } from './voices/synth';
import { NOOP_VOICE, type Instrument, type VoiceHandle } from './voices/types';

export const INSTRUMENT_FORMAT = 'infiniti-instrument';
export const INSTRUMENT_VERSION = 1;
export const MAX_ELEMENTS = 48;

export type CustomLayout = 'pads' | 'keys' | 'strings';

export type ElementSound =
  | { type: 'synth'; preset: string; params: SynthParams }
  | { type: 'drum'; piece: DrumPiece }
  | { type: 'sample'; path: string; name: string; root: number; oneShot: boolean; attack: number; release: number };

export interface InstElement {
  id: string;
  label: string;
  color: string;
  /** KeyboardEvent.code of the computer key that plays it, or ''. */
  key: string;
  /** Trigger note (unique within the instrument): used for recording, MIDI and playback. */
  note: number;
  /** Pitch the synth or sample plays (MIDI note). */
  pitch: number;
  /** 0..1.5 */
  volume: number;
  sound: ElementSound;
}

export interface CustomInstrumentDef {
  format: typeof INSTRUMENT_FORMAT;
  version: number;
  name: string;
  layout: CustomLayout;
  /** Columns of the pad grid. */
  cols: number;
  elements: InstElement[];
  created: number;
  modified: number;
}

export const ELEMENT_COLORS = ['#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee'];

const LAYOUT_KEYS: Record<CustomLayout, string[]> = {
  pads: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma'],
  keys: ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'],
  strings: ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI'],
};

let seq = 0;
export function elementId(): string {
  seq = (seq + 1) % 1e6;
  return `e${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

const clamp = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

export function synthSound(preset = 'glass'): ElementSound {
  const p = synthPreset(preset);
  return { type: 'synth', preset: p.id, params: p.params };
}

/** Lowest note not used by another element, starting at `from`. */
export function freeNote(def: Pick<CustomInstrumentDef, 'elements'>, from = 36): number {
  const used = new Set(def.elements.map((e) => e.note));
  for (let n = from; n < 128; n++) if (!used.has(n)) return n;
  for (let n = from - 1; n >= 0; n--) if (!used.has(n)) return n;
  return from;
}

/** Computer key not used by another element for the given layout. */
export function freeKey(def: Pick<CustomInstrumentDef, 'elements' | 'layout'>): string {
  const used = new Set(def.elements.map((e) => e.key));
  return LAYOUT_KEYS[def.layout].find((k) => !used.has(k)) ?? '';
}

/** A new element that fits the instrument (next note, key and colour). */
export function newElement(def: CustomInstrumentDef, sound?: ElementSound): InstElement {
  const i = def.elements.length;
  const last = def.elements[def.elements.length - 1];
  const from = def.layout === 'pads' ? 36 : last ? last.note + 1 : 60;
  const note = freeNote(def, from);
  const s: ElementSound = sound ?? (last ? structuredClone(last.sound) : def.layout === 'pads' ? { type: 'drum', piece: DRUM_PIECES[i % DRUM_PIECES.length].id } : synthSound(def.layout === 'strings' ? 'pluck' : 'glass'));
  const pitch = def.layout === 'pads' ? (last?.pitch ?? 60) : note;
  return {
    id: elementId(),
    label: s.type === 'drum' ? (DRUM_PIECES.find((d) => d.id === s.piece)?.label ?? `Pad ${i + 1}`) : def.layout === 'strings' ? `Saite ${i + 1}` : def.layout === 'keys' ? `Taste ${i + 1}` : `Pad ${i + 1}`,
    color: ELEMENT_COLORS[i % ELEMENT_COLORS.length],
    key: freeKey(def),
    note,
    pitch,
    volume: 0.9,
    sound: s,
  };
}

/** Ready-made starting points for the editor. */
export function templateInstrument(kind: 'drumPads' | 'synthKeys' | 'pluckStrings' | 'empty', name?: string): CustomInstrumentDef {
  const now = Date.now();
  const base: CustomInstrumentDef = { format: INSTRUMENT_FORMAT, version: INSTRUMENT_VERSION, name: name ?? 'Mein Instrument', layout: 'pads', cols: 4, elements: [], created: now, modified: now };
  if (kind === 'drumPads') {
    const def = { ...base, name: name ?? 'Meine Drum-Pads' };
    for (const piece of ['kick', 'snare', 'clap', 'hhClosed', 'hhOpen', 'tomLow', 'tomHigh', 'crash'] as DrumPiece[]) def.elements.push(newElement(def, { type: 'drum', piece }));
    return def;
  }
  if (kind === 'synthKeys') {
    const def: CustomInstrumentDef = { ...base, name: name ?? 'Glas-Tasten', layout: 'keys' };
    for (let i = 0; i < 13; i++) {
      const el = newElement(def, synthSound('glass'));
      el.note = 60 + i;
      el.pitch = 60 + i;
      el.label = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'H', 'C'][i];
      def.elements.push(el);
    }
    return def;
  }
  if (kind === 'pluckStrings') {
    const def: CustomInstrumentDef = { ...base, name: name ?? 'Neon-Harfe', layout: 'strings' };
    for (const m of [52, 55, 59, 62, 64, 67, 71, 74]) {
      const el = newElement(def, synthSound('pluck'));
      el.note = m;
      el.pitch = m;
      def.elements.push(el);
    }
    return def;
  }
  return base;
}

function normalizeSound(x: unknown): ElementSound {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  if (o.type === 'drum') {
    const piece = DRUM_PIECES.some((d) => d.id === o.piece) ? (o.piece as DrumPiece) : 'kick';
    return { type: 'drum', piece };
  }
  if (o.type === 'sample' && typeof o.path === 'string' && o.path.startsWith('/')) {
    return {
      type: 'sample',
      path: o.path.slice(0, 1024),
      name: typeof o.name === 'string' ? o.name.slice(0, 120) : (o.path.split('/').pop() ?? 'Sample'),
      root: Math.round(clamp(o.root, 60, 0, 127)),
      oneShot: o.oneShot !== false,
      attack: clamp(o.attack, 0.003, 0.001, 2),
      release: clamp(o.release, 0.15, 0.01, 4),
    };
  }
  const preset = typeof o.preset === 'string' && SYNTH_PRESETS.some((p) => p.id === o.preset) ? o.preset : 'glass';
  return { type: 'synth', preset, params: normalizeSynth((o.params as Partial<SynthParams>) ?? synthPreset(preset).params) };
}

/** Validate an untrusted instrument file and fill in defaults. Throws on a wrong format. */
export function normalizeInstrument(x: unknown): CustomInstrumentDef {
  const o = (x && typeof x === 'object' ? x : null) as Record<string, unknown> | null;
  if (!o || o.format !== INSTRUMENT_FORMAT) throw new Error('Keine INFINITI-Instrumentdatei');
  if (Number(o.version) > INSTRUMENT_VERSION) throw new Error('Dieses Instrument stammt aus einer neueren INFINITI-Version');
  if (!Array.isArray(o.elements)) throw new Error('Instrumentdatei ohne Elemente');
  const layout: CustomLayout = o.layout === 'keys' || o.layout === 'strings' ? o.layout : 'pads';
  const usedNotes = new Set<number>();
  const usedIds = new Set<string>();
  const elements: InstElement[] = [];
  for (const raw of o.elements.slice(0, MAX_ELEMENTS)) {
    const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    let note = Math.round(clamp(e.note, 36 + elements.length, 0, 127));
    if (usedNotes.has(note)) note = freeNote({ elements }, note);
    usedNotes.add(note);
    let id = typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) ? e.id : elementId();
    if (usedIds.has(id)) id = elementId();
    usedIds.add(id);
    elements.push({
      id,
      label: typeof e.label === 'string' && e.label.trim() ? e.label.trim().slice(0, 24) : `Element ${elements.length + 1}`,
      color: typeof e.color === 'string' && /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : ELEMENT_COLORS[elements.length % ELEMENT_COLORS.length],
      key: typeof e.key === 'string' && /^[A-Za-z0-9]{1,20}$/.test(e.key) ? e.key : '',
      note,
      pitch: Math.round(clamp(e.pitch, note, 0, 127)),
      volume: clamp(e.volume, 0.9, 0, 1.5),
      sound: normalizeSound(e.sound),
    });
  }
  return {
    format: INSTRUMENT_FORMAT,
    version: INSTRUMENT_VERSION,
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : 'Instrument',
    layout,
    cols: Math.round(clamp(o.cols, 4, 1, 8)),
    elements,
    created: clamp(o.created, Date.now(), 0, 1e15),
    modified: clamp(o.modified, Date.now(), 0, 1e15),
  };
}

/** Sample files an instrument needs (to warn about missing files). */
export function samplePaths(def: CustomInstrumentDef): string[] {
  const out = new Set<string>();
  for (const e of def.elements) if (e.sound.type === 'sample') out.add(e.sound.path);
  return [...out];
}

/** True when every element is a drum voice (exported to the MIDI drum channel). */
export function isDrumKit(def: CustomInstrumentDef): boolean {
  return def.elements.length > 0 && def.elements.every((e) => e.sound.type === 'drum');
}

// ------------------------------------------------------------------ playback

interface Part {
  key: string;
  inst: Instrument;
  gain: GainNode;
  el: InstElement;
}

function soundKey(s: ElementSound): string {
  return s.type === 'synth' ? 'synth' : JSON.stringify(s);
}

/** Plays a custom instrument definition; elements can be changed live with set(). */
export class CustomInstrument implements Instrument {
  readonly kind = 'custom';
  private out: GainNode;
  private parts = new Map<string, Part>();
  private byNote = new Map<number, Part>();
  private loading: Promise<void> = Promise.resolve();

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    def: CustomInstrumentDef,
  ) {
    this.out = ctx.createGain();
    this.out.connect(dest);
    this.set(def);
  }

  private build(el: InstElement): Part {
    const gain = this.ctx.createGain();
    gain.gain.value = el.volume;
    gain.connect(this.out);
    const s = el.sound;
    let inst: Instrument;
    if (s.type === 'drum') inst = new DrumInstrument(this.ctx, gain);
    else if (s.type === 'sample') inst = new SampleInstrument(this.ctx, gain, s.path, s.root, s.oneShot, { attack: s.attack, release: s.release });
    else inst = new SynthInstrument(this.ctx, gain, s.params);
    return { key: soundKey(s), inst, gain, el };
  }

  /** Update the definition, keeping unchanged voices (no clicks while editing). */
  set(def: CustomInstrumentDef) {
    const seen = new Set<string>();
    this.byNote.clear();
    for (const el of def.elements) {
      seen.add(el.id);
      let part = this.parts.get(el.id);
      const key = soundKey(el.sound);
      if (part && part.key !== key) {
        this.drop(part);
        part = undefined;
      }
      if (!part) {
        part = this.build(el);
        this.parts.set(el.id, part);
      } else {
        if (el.sound.type === 'synth' && part.inst instanceof SynthInstrument) part.inst.set(el.sound.params);
        if (part.el.volume !== el.volume) part.gain.gain.setTargetAtTime(el.volume, this.ctx.currentTime, 0.01);
        part.el = el;
      }
      this.byNote.set(el.note, part);
    }
    for (const [id, part] of this.parts) {
      if (!seen.has(id)) {
        this.drop(part);
        this.parts.delete(id);
      }
    }
    this.loading = Promise.all([...this.parts.values()].map((p) => p.inst.ready().catch(() => undefined))).then(() => undefined);
  }

  private drop(part: Part) {
    part.inst.dispose();
    setTimeout(() => part.gain.disconnect(), 250);
  }

  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const part = this.byNote.get(midi);
    if (!part) return NOOP_VOICE;
    const s = part.el.sound;
    if (s.type === 'drum') return part.inst.noteOn(drumMidi(s.piece), velocity, when);
    return part.inst.noteOn(part.el.pitch, velocity, when);
  }

  allOff(when?: number) {
    for (const p of this.parts.values()) p.inst.allOff(when);
  }

  ready() {
    return this.loading;
  }

  get tail() {
    let t = 0.3;
    for (const p of this.parts.values()) t = Math.max(t, p.inst.tail);
    return t;
  }

  dispose() {
    for (const p of this.parts.values()) this.drop(p);
    this.parts.clear();
    this.byNote.clear();
    setTimeout(() => this.out.disconnect(), 300);
  }
}
