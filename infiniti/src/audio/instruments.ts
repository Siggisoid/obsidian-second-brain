// Instrument patches: serialisable descriptions of a sound, stored in projects,
// presets and custom instruments. createInstrument() turns a patch into a
// playable instrument for any context (live or offline).
import { CustomInstrument, isDrumKit, normalizeInstrument, templateInstrument, type CustomInstrumentDef } from './custom';
import { GuitarInstrument, type GuitarType } from './voices/guitar';
import { DrumInstrument } from './voices/drums';
import { KeysInstrument, KEYS_PRESETS, type KeysPreset } from './voices/piano';
import { SampleInstrument } from './voices/sampler';
import { normalizeSynth, SynthInstrument, synthPreset, SYNTH_PRESETS, type SynthParams } from './voices/synth';
import type { Instrument } from './voices/types';
import { TUNINGS } from './theory';

export type InstrumentPatch =
  | { engine: 'keys'; preset: KeysPreset }
  | { engine: 'guitar'; type: GuitarType; tuning: string; capo: number }
  | { engine: 'drums' }
  | { engine: 'synth'; preset: string; params: SynthParams }
  | { engine: 'sample'; path: string; root: number; name: string }
  | { engine: 'custom'; def: CustomInstrumentDef; path: string | null };

export type InstrumentKind = 'piano' | 'guitar' | 'drums' | 'synth' | 'custom';

export function defaultPatch(kind: InstrumentKind): InstrumentPatch {
  switch (kind) {
    case 'guitar':
      return { engine: 'guitar', type: 'acoustic', tuning: 'standard', capo: 0 };
    case 'drums':
      return { engine: 'drums' };
    case 'synth':
      return { engine: 'synth', preset: SYNTH_PRESETS[0].id, params: synthPreset(SYNTH_PRESETS[0].id).params };
    case 'custom':
      return { engine: 'custom', def: templateInstrument('drumPads'), path: null };
    default:
      return { engine: 'keys', preset: 'grand' };
  }
}

export function kindOfPatch(p: InstrumentPatch): InstrumentKind {
  if (p.engine === 'guitar') return 'guitar';
  if (p.engine === 'drums') return 'drums';
  if (p.engine === 'synth') return 'synth';
  if (p.engine === 'custom') return 'custom';
  return 'piano';
}

export function tuningNotes(p: { type: GuitarType; tuning: string }): number[] {
  const t = TUNINGS[p.tuning];
  if (t && (p.type === 'bass') === p.tuning.startsWith('bass')) return t.notes;
  return p.type === 'bass' ? TUNINGS.bass.notes : TUNINGS.standard.notes;
}

export function createInstrument(ctx: BaseAudioContext, dest: AudioNode, patch: InstrumentPatch): Instrument {
  switch (patch.engine) {
    case 'guitar':
      return new GuitarInstrument(ctx, dest, patch.type, tuningNotes(patch), patch.capo);
    case 'drums':
      return new DrumInstrument(ctx, dest);
    case 'synth':
      return new SynthInstrument(ctx, dest, patch.params);
    case 'sample':
      return new SampleInstrument(ctx, dest, patch.path, patch.root);
    case 'custom':
      return new CustomInstrument(ctx, dest, patch.def);
    default:
      return new KeysInstrument(ctx, dest, patch.preset);
  }
}

export function patchLabel(p: InstrumentPatch): string {
  switch (p.engine) {
    case 'keys':
      return KEYS_PRESETS.find((k) => k.id === p.preset)?.label ?? 'Klavier';
    case 'guitar':
      return p.type === 'bass' ? 'Bass' : p.type === 'electric' ? 'E-Gitarre' : 'Akustikgitarre';
    case 'drums':
      return 'Schlagzeug';
    case 'synth':
      return SYNTH_PRESETS.find((s) => s.id === p.preset)?.label ?? 'Synthesizer';
    case 'sample':
      return `Sample: ${p.name}`;
    case 'custom':
      return p.def.name;
  }
}

/** General MIDI program (0-based) and drum flag for MIDI export. */
export function gmProgram(p: InstrumentPatch): { program: number; drums: boolean } {
  switch (p.engine) {
    case 'drums':
      return { program: 0, drums: true };
    case 'guitar':
      return { program: p.type === 'bass' ? 33 : p.type === 'electric' ? 29 : 25, drums: false };
    case 'synth':
      return { program: p.preset.toLowerCase().includes('bass') ? 38 : p.preset === 'warmPad' ? 89 : 81, drums: false };
    case 'keys':
      return { program: { grand: 0, honky: 3, epiano: 4, harpsi: 6, organ: 16 }[p.preset] ?? 0, drums: false };
    case 'custom':
      return { program: isDrumKit(p.def) ? 0 : p.def.layout === 'strings' ? 46 : 8, drums: isDrumKit(p.def) };
    default:
      return { program: 0, drums: false };
  }
}

/** Closest INFINITI patch for a General MIDI program (MIDI import). */
export function patchFromGm(program: number, drums: boolean): InstrumentPatch {
  if (drums) return { engine: 'drums' };
  if (program <= 2) return { engine: 'keys', preset: 'grand' };
  if (program === 3) return { engine: 'keys', preset: 'honky' };
  if (program <= 5) return { engine: 'keys', preset: 'epiano' };
  if (program <= 7) return { engine: 'keys', preset: 'harpsi' };
  if (program >= 16 && program <= 23) return { engine: 'keys', preset: 'organ' };
  if (program >= 24 && program <= 26) return { engine: 'guitar', type: 'acoustic', tuning: 'standard', capo: 0 };
  if (program >= 27 && program <= 31) return { engine: 'guitar', type: 'electric', tuning: 'standard', capo: 0 };
  if (program >= 32 && program <= 37) return { engine: 'guitar', type: 'bass', tuning: 'bass', capo: 0 };
  if (program >= 38 && program <= 39) return { engine: 'synth', preset: 'deepBass', params: synthPreset('deepBass').params };
  if (program >= 88 && program <= 95) return { engine: 'synth', preset: 'warmPad', params: synthPreset('warmPad').params };
  if (program >= 56 && program <= 63) return { engine: 'synth', preset: 'brass', params: synthPreset('brass').params };
  if (program >= 8 && program <= 15) return { engine: 'synth', preset: 'glass', params: synthPreset('glass').params };
  if (program >= 80 && program <= 87) return { engine: 'synth', preset: 'neonLead', params: synthPreset('neonLead').params };
  return { engine: 'keys', preset: 'grand' };
}

/** Validate an untrusted patch (from a file) and fill in defaults. */
export function normalizePatch(x: unknown): InstrumentPatch {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  switch (o.engine) {
    case 'guitar': {
      const type = (['acoustic', 'electric', 'bass'] as const).includes(o.type as GuitarType) ? (o.type as GuitarType) : 'acoustic';
      const tuning = typeof o.tuning === 'string' && TUNINGS[o.tuning] ? o.tuning : type === 'bass' ? 'bass' : 'standard';
      const capo = Math.max(0, Math.min(12, Math.round(Number(o.capo) || 0)));
      return { engine: 'guitar', type, tuning, capo };
    }
    case 'drums':
      return { engine: 'drums' };
    case 'synth': {
      const preset = typeof o.preset === 'string' ? o.preset : SYNTH_PRESETS[0].id;
      return { engine: 'synth', preset, params: normalizeSynth((o.params as Partial<SynthParams>) ?? synthPreset(preset).params) };
    }
    case 'custom':
      try {
        return { engine: 'custom', def: normalizeInstrument(o.def), path: typeof o.path === 'string' && o.path.startsWith('/') ? o.path : null };
      } catch {
        return { engine: 'keys', preset: 'grand' };
      }
    case 'sample':
      if (typeof o.path === 'string')
        return { engine: 'sample', path: o.path, root: Math.max(0, Math.min(127, Math.round(Number(o.root) || 60))), name: typeof o.name === 'string' ? o.name : o.path.split('/').pop() ?? 'Sample' };
      return { engine: 'keys', preset: 'grand' };
    default: {
      const preset = KEYS_PRESETS.some((k) => k.id === o.preset) ? (o.preset as KeysPreset) : 'grand';
      return { engine: 'keys', preset };
    }
  }
}
