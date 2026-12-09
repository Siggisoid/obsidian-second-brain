// Subtractive synthesizer: two oscillators, noise, multimode filter with its
// own envelope and key tracking, amp ADSR and an LFO for pitch, filter or
// amplitude. Presets carry matching effect settings.
import type { FxParams } from '../fx';
import { applyRelease, noiseSource } from '../dsp';
import { midiToFreq } from '../theory';
import { safeStop, VoicePool, type Instrument, type VoiceHandle } from './types';

export type Wave = 'sine' | 'sawtooth' | 'square' | 'triangle';

export interface ADSR {
  a: number;
  d: number;
  s: number;
  r: number;
}

export interface SynthParams {
  osc1: { wave: Wave; octave: number; detune: number; level: number };
  osc2: { wave: Wave; octave: number; detune: number; level: number };
  noise: number;
  filter: { type: 'lowpass' | 'highpass' | 'bandpass'; cutoff: number; resonance: number; envAmount: number; keyTrack: number };
  amp: ADSR;
  fenv: ADSR;
  lfo: { wave: Wave; rate: number; depth: number; target: 'off' | 'pitch' | 'filter' | 'amp' };
  glide: number;
  gain: number;
}

export interface SynthPreset {
  id: string;
  label: string;
  params: SynthParams;
  fx?: Partial<FxParams>;
}

const base: SynthParams = {
  osc1: { wave: 'sawtooth', octave: 0, detune: -6, level: 0.7 },
  osc2: { wave: 'square', octave: 0, detune: 6, level: 0.45 },
  noise: 0,
  filter: { type: 'lowpass', cutoff: 1800, resonance: 4, envAmount: 2.2, keyTrack: 0.4 },
  amp: { a: 0.005, d: 0.25, s: 0.7, r: 0.25 },
  fenv: { a: 0.005, d: 0.3, s: 0.25, r: 0.3 },
  lfo: { wave: 'sine', rate: 5, depth: 0, target: 'off' },
  glide: 0,
  gain: 0.5,
};

const p = (over: Partial<SynthParams>): SynthParams => ({
  ...base,
  ...over,
  osc1: { ...base.osc1, ...over.osc1 },
  osc2: { ...base.osc2, ...over.osc2 },
  filter: { ...base.filter, ...over.filter },
  amp: { ...base.amp, ...over.amp },
  fenv: { ...base.fenv, ...over.fenv },
  lfo: { ...base.lfo, ...over.lfo },
});

export const SYNTH_PRESETS: SynthPreset[] = [
  { id: 'neonLead', label: 'Neon Lead', params: p({ lfo: { wave: 'sine', rate: 5.5, depth: 0.12, target: 'pitch' } }), fx: { delayMix: 0.22, delayTime: 0.36, reverbMix: 0.18 } },
  {
    id: 'deepBass',
    label: 'Deep Bass',
    params: p({
      osc1: { wave: 'sawtooth', octave: -1, detune: 0, level: 0.75 },
      osc2: { wave: 'square', octave: -2, detune: 0, level: 0.5 },
      filter: { type: 'lowpass', cutoff: 320, resonance: 5, envAmount: 2.6, keyTrack: 0.2 },
      amp: { a: 0.003, d: 0.3, s: 0.8, r: 0.12 },
      fenv: { a: 0.002, d: 0.22, s: 0.1, r: 0.15 },
      gain: 0.62,
    }),
    fx: { reverbMix: 0.03, drive: 0.15 },
  },
  {
    id: 'warmPad',
    label: 'Warm Pad',
    params: p({
      osc1: { wave: 'sawtooth', octave: 0, detune: -11, level: 0.55 },
      osc2: { wave: 'sawtooth', octave: 0, detune: 11, level: 0.55 },
      noise: 0.03,
      filter: { type: 'lowpass', cutoff: 1100, resonance: 1.5, envAmount: 1.2, keyTrack: 0.3 },
      amp: { a: 0.6, d: 1.2, s: 0.8, r: 1.4 },
      fenv: { a: 0.9, d: 1.5, s: 0.5, r: 1.4 },
      lfo: { wave: 'sine', rate: 0.35, depth: 0.25, target: 'filter' },
      gain: 0.38,
    }),
    fx: { chorus: 0.6, reverbMix: 0.45, reverbSize: 4.5 },
  },
  {
    id: 'pluck',
    label: 'Pluck',
    params: p({
      osc1: { wave: 'square', octave: 0, detune: 0, level: 0.6 },
      osc2: { wave: 'triangle', octave: 1, detune: 3, level: 0.35 },
      filter: { type: 'lowpass', cutoff: 600, resonance: 6, envAmount: 3.4, keyTrack: 0.6 },
      amp: { a: 0.002, d: 0.35, s: 0, r: 0.25 },
      fenv: { a: 0.001, d: 0.18, s: 0, r: 0.2 },
    }),
    fx: { delayMix: 0.3, delayTime: 0.27, delayFeedback: 0.42, reverbMix: 0.2 },
  },
  {
    id: 'brass',
    label: 'Brass',
    params: p({
      osc1: { wave: 'sawtooth', octave: 0, detune: -4, level: 0.7 },
      osc2: { wave: 'sawtooth', octave: 0, detune: 4, level: 0.6 },
      filter: { type: 'lowpass', cutoff: 700, resonance: 1.2, envAmount: 2.4, keyTrack: 0.5 },
      amp: { a: 0.04, d: 0.3, s: 0.85, r: 0.2 },
      fenv: { a: 0.08, d: 0.4, s: 0.55, r: 0.25 },
      lfo: { wave: 'sine', rate: 5, depth: 0.06, target: 'pitch' },
    }),
    fx: { reverbMix: 0.22 },
  },
  {
    id: 'glass',
    label: 'Glasglocke',
    params: p({
      osc1: { wave: 'sine', octave: 0, detune: 0, level: 0.7 },
      osc2: { wave: 'triangle', octave: 2, detune: 7, level: 0.3 },
      filter: { type: 'lowpass', cutoff: 5000, resonance: 0.8, envAmount: 0, keyTrack: 0 },
      amp: { a: 0.002, d: 1.6, s: 0, r: 1.2 },
      fenv: { a: 0.001, d: 0.5, s: 0.5, r: 0.5 },
      gain: 0.55,
    }),
    fx: { reverbMix: 0.4, reverbSize: 3.5, delayMix: 0.15 },
  },
  {
    id: 'wobble',
    label: 'Wobble Bass',
    params: p({
      osc1: { wave: 'sawtooth', octave: -1, detune: -8, level: 0.7 },
      osc2: { wave: 'square', octave: -1, detune: 8, level: 0.5 },
      filter: { type: 'lowpass', cutoff: 420, resonance: 9, envAmount: 0.6, keyTrack: 0.2 },
      amp: { a: 0.005, d: 0.2, s: 0.9, r: 0.15 },
      lfo: { wave: 'triangle', rate: 3, depth: 0.85, target: 'filter' },
      gain: 0.55,
    }),
    fx: { drive: 0.3 },
  },
  {
    id: 'arcade',
    label: 'Retro Arcade',
    params: p({
      osc1: { wave: 'square', octave: 0, detune: 0, level: 0.6 },
      osc2: { wave: 'square', octave: 1, detune: 0, level: 0.15 },
      filter: { type: 'lowpass', cutoff: 9000, resonance: 0.5, envAmount: 0, keyTrack: 0 },
      amp: { a: 0.001, d: 0.15, s: 0.6, r: 0.08 },
      lfo: { wave: 'square', rate: 12, depth: 0.08, target: 'pitch' },
      gain: 0.36,
    }),
    fx: { reverbMix: 0.06 },
  },
];

export function synthPreset(id: string): SynthPreset {
  return SYNTH_PRESETS.find((x) => x.id === id) ?? SYNTH_PRESETS[0];
}

/** Fill missing fields from defaults (projects from older versions, imports). */
export function normalizeSynth(params: Partial<SynthParams> | undefined): SynthParams {
  return p((params ?? {}) as Partial<SynthParams>);
}

export class SynthInstrument implements Instrument {
  readonly kind = 'synth';
  private pool = new VoicePool();
  private out: GainNode;
  params: SynthParams;
  private lastFreq = 0;

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    params: SynthParams,
  ) {
    this.params = normalizeSynth(params);
    this.out = ctx.createGain();
    this.out.connect(dest);
  }

  get tail() {
    return Math.max(this.params.amp.r, 0.05) * 4;
  }

  set(params: SynthParams) {
    this.params = normalizeSynth(params);
  }

  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const ctx = this.ctx;
    const P = this.params;
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const vel = Math.min(1, Math.max(0.01, velocity));
    const f = midiToFreq(midi);
    const srcs: AudioScheduledSourceNode[] = [];
    const mix = ctx.createGain();
    const oscs: OscillatorNode[] = [];
    for (const o of [P.osc1, P.osc2]) {
      if (o.level <= 0.001) continue;
      const osc = ctx.createOscillator();
      osc.type = o.wave;
      const target = f * Math.pow(2, o.octave);
      if (P.glide > 0.001 && this.lastFreq > 0) {
        osc.frequency.setValueAtTime(this.lastFreq * Math.pow(2, o.octave), t);
        osc.frequency.exponentialRampToValueAtTime(target, t + P.glide);
      } else osc.frequency.value = target;
      osc.detune.value = o.detune;
      const g = ctx.createGain();
      g.gain.value = o.level;
      osc.connect(g).connect(mix);
      srcs.push(osc);
      oscs.push(osc);
    }
    this.lastFreq = f;
    if (P.noise > 0.001) {
      const n = noiseSource(ctx, true);
      const g = ctx.createGain();
      g.gain.value = P.noise;
      n.connect(g).connect(mix);
      srcs.push(n);
    }
    const filt = ctx.createBiquadFilter();
    filt.type = P.filter.type;
    filt.Q.value = P.filter.resonance;
    const nyq = ctx.sampleRate * 0.45;
    const baseCut = Math.min(nyq, P.filter.cutoff * Math.pow(2, ((midi - 60) / 12) * P.filter.keyTrack));
    const peakCut = Math.min(nyq, baseCut * Math.pow(2, P.filter.envAmount * (0.5 + 0.5 * vel)));
    const susCut = baseCut + (peakCut - baseCut) * P.fenv.s;
    filt.frequency.setValueAtTime(baseCut, t);
    filt.frequency.linearRampToValueAtTime(peakCut, t + Math.max(0.001, P.fenv.a));
    filt.frequency.setTargetAtTime(susCut, t + Math.max(0.001, P.fenv.a), Math.max(0.005, P.fenv.d / 3));
    const amp = ctx.createGain();
    const peak = P.gain * (0.3 + 0.7 * vel) * 0.5;
    amp.gain.setValueAtTime(0.00001, t);
    amp.gain.linearRampToValueAtTime(peak, t + Math.max(0.001, P.amp.a));
    amp.gain.setTargetAtTime(peak * P.amp.s, t + Math.max(0.001, P.amp.a), Math.max(0.005, P.amp.d / 3));
    mix.connect(filt).connect(amp);
    let last: AudioNode = amp;
    if (P.lfo.target !== 'off' && P.lfo.depth > 0.001) {
      const lfo = ctx.createOscillator();
      lfo.type = P.lfo.wave;
      lfo.frequency.value = P.lfo.rate;
      const depth = ctx.createGain();
      srcs.push(lfo);
      if (P.lfo.target === 'pitch') {
        depth.gain.value = P.lfo.depth * 100;
        lfo.connect(depth);
        for (const o of oscs) depth.connect(o.detune);
      } else if (P.lfo.target === 'filter') {
        depth.gain.value = P.lfo.depth * 2400;
        lfo.connect(depth).connect(filt.detune);
      } else {
        const trem = ctx.createGain();
        trem.gain.value = 1 - P.lfo.depth / 2;
        depth.gain.value = P.lfo.depth / 2;
        lfo.connect(depth).connect(trem.gain);
        amp.connect(trem);
        last = trem;
      }
    }
    last.connect(this.out);
    for (const s of srcs) s.start(t);
    // one-shot presets (sustain 0) end on their own
    if (P.amp.s <= 0.001) for (const s of srcs) safeStop(s, t + P.amp.a + P.amp.d * 3 + 0.1);
    const voice: VoiceHandle = {
      release: (at) => {
        const rt = Math.max(at ?? ctx.currentTime, t + 0.005);
        applyRelease(amp.gain, rt, P.amp.r);
        applyRelease(filt.frequency, rt, P.fenv.r, baseCut);
        for (const s of srcs) safeStop(s, rt + P.amp.r * 1.6 + 0.05);
      },
      stop: (at) => {
        const st = at ?? ctx.currentTime;
        amp.gain.cancelScheduledValues(st);
        amp.gain.setTargetAtTime(0, st, 0.008);
        for (const s of srcs) safeStop(s, st + 0.06);
      },
    };
    return this.pool.add(midi, voice);
  }

  allOff(when?: number) {
    this.pool.allOff(when);
  }

  ready() {
    return Promise.resolve();
  }

  dispose() {
    this.pool.stopAll();
    setTimeout(() => this.out.disconnect(), 300);
  }
}
