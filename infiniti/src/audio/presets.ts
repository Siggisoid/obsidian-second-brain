// Preset files (.ipreset, JSON): synthesizer sounds with effects, or effect
// chains alone. Stored in /Projekte/Musik/Presets.
import { normalizeFx, type FxParams } from './fx';
import { normalizeSynth, type SynthParams } from './voices/synth';

export const PRESET_FORMAT = 'infiniti-preset';
export const PRESET_DIR = '/Projekte/Musik/Presets';
export const INSTRUMENT_DIR = '/Projekte/Musik/Instrumente';
export const AUDIO_EXT = ['.wav', '.mp3', '.ogg', '.webm', '.m4a', '.flac', '.aac', '.opus'];

export interface PresetFile {
  format: typeof PRESET_FORMAT;
  version: 1;
  name: string;
  kind: 'synth' | 'fx';
  params?: SynthParams;
  fx: FxParams;
  created: number;
}

export function makePreset(name: string, kind: 'synth' | 'fx', fx: Partial<FxParams>, params?: SynthParams): PresetFile {
  return { format: PRESET_FORMAT, version: 1, name, kind, params: kind === 'synth' ? normalizeSynth(params) : undefined, fx: normalizeFx(fx), created: Date.now() };
}

export function normalizePreset(x: unknown): PresetFile {
  const o = (x && typeof x === 'object' ? x : null) as Record<string, unknown> | null;
  if (!o || o.format !== PRESET_FORMAT) throw new Error('Keine INFINITI-Presetdatei');
  const kind = o.kind === 'fx' ? 'fx' : 'synth';
  return {
    format: PRESET_FORMAT,
    version: 1,
    name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Preset',
    kind,
    params: kind === 'synth' ? normalizeSynth(o.params as Partial<SynthParams>) : undefined,
    fx: normalizeFx(o.fx as Partial<FxParams>),
    created: Number(o.created) || Date.now(),
  };
}
