// Keyboard instruments, all synthesised:
//  grand  - Konzertflügel: additive partials with string inharmonicity,
//           hammer-position comb, two-stage decay, beating string pairs and
//           hammer noise; dampers stop the note on release (none in the top octaves)
//  honky  - the same model with strongly detuned string pairs
//  epiano - two-operator FM with a short "tine" modulator
//  organ  - drawbar organ as one PeriodicWave per note with key click
//  harpsi - Cembalo: bright Karplus-Strong plucks (8' and 4' choir)
import { applyRelease, noiseSource } from '../dsp';
import { midiToFreq } from '../theory';
import { ksBuffer } from './ks';
import { safeStop, VoicePool, type Instrument, type VoiceHandle } from './types';

export type KeysPreset = 'grand' | 'honky' | 'epiano' | 'organ' | 'harpsi';

export const KEYS_PRESETS: { id: KeysPreset; label: string }[] = [
  { id: 'grand', label: 'Konzertflügel' },
  { id: 'epiano', label: 'E-Piano' },
  { id: 'honky', label: 'Honky-Tonk' },
  { id: 'organ', label: 'Orgel' },
  { id: 'harpsi', label: 'Cembalo' },
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function grandVoice(ctx: BaseAudioContext, out: AudioNode, midi: number, vel: number, when: number, detuneCents: number): VoiceHandle {
  const f0 = midiToFreq(midi);
  const nyq = ctx.sampleRate * 0.45;
  const B = 0.00032 * Math.pow(2, (midi - 60) / 22);
  const maxK = midi < 45 ? 16 : midi < 64 ? 12 : midi < 80 ? 9 : 6;
  const alpha = lerp(0.72, 0.26, vel) * (midi > 76 ? 1.25 : 1);
  const tau2 = 4.2 * Math.pow(2, -(midi - 21) / 21);
  const attack = lerp(0.006, 0.0015, vel);
  const partials: { f: number; a: number }[] = [];
  for (let n = 1; n <= maxK; n++) {
    const f = n * f0 * Math.sqrt(1 + B * n * n);
    if (f > nyq) break;
    let a = Math.exp(-alpha * (n - 1)) * (0.2 + 0.8 * Math.abs(Math.sin((Math.PI * n) / 7.3)));
    if (n === 1 && midi < 40) a *= 0.55;
    partials.push({ f, a });
  }
  const sum = partials.reduce((s, p) => s + p.a, 0) || 1;
  const voice = ctx.createGain();
  voice.gain.value = (0.1 + 0.9 * Math.pow(vel, 1.5)) * 0.32;
  voice.connect(out);
  const oscs: OscillatorNode[] = [];
  const gains: GainNode[] = [];
  let end = when;
  partials.forEach((p, i) => {
    const n = i + 1;
    const g = ctx.createGain();
    const amp = p.a / sum;
    const t2 = tau2 / (1 + 0.28 * (n - 1));
    const t1 = t2 * 0.16;
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(amp, when + attack);
    g.gain.setTargetAtTime(amp * 0.38, when + attack, t1);
    g.gain.setTargetAtTime(0, when + attack + t1 * 2.5, t2);
    end = Math.max(end, when + attack + t1 * 2.5 + t2 * 7);
    g.connect(voice);
    gains.push(g);
    const strings = n <= 3 ? 2 : 1;
    for (let s = 0; s < strings; s++) {
      const o = ctx.createOscillator();
      o.frequency.value = p.f;
      if (strings === 2) o.detune.value = s === 0 ? -detuneCents / 2 : detuneCents / 2;
      o.connect(g);
      o.start(when);
      oscs.push(o);
    }
  });
  // hammer noise
  const nz = noiseSource(ctx, false);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = Math.min(5000, f0 * 5 + 400);
  bp.Q.value = 0.7;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0, when);
  ng.gain.linearRampToValueAtTime(0.05 * vel * vel, when + 0.001);
  ng.gain.setTargetAtTime(0, when + 0.001, 0.012);
  nz.connect(bp).connect(ng).connect(voice);
  nz.start(when);
  safeStop(nz, when + 0.15);
  for (const o of oscs) safeStop(o, end);
  const hasDamper = midi <= 88;
  return {
    release(at) {
      const t = Math.max(at ?? ctx.currentTime, when + 0.01);
      if (!hasDamper) return;
      const r = midi < 48 ? 0.32 : 0.2;
      for (const g of gains) applyRelease(g.gain, t, r);
      for (const o of oscs) safeStop(o, t + r * 2.5);
    },
    stop(at) {
      const t = at ?? ctx.currentTime;
      voice.gain.setTargetAtTime(0, t, 0.01);
      for (const o of oscs) safeStop(o, t + 0.08);
    },
  };
}

function epianoVoice(ctx: BaseAudioContext, out: AudioNode, midi: number, vel: number, when: number): VoiceHandle {
  const f = midiToFreq(midi);
  const car = ctx.createOscillator();
  car.frequency.value = f;
  const mod = ctx.createOscillator();
  mod.frequency.value = f;
  const modGain = ctx.createGain();
  const idx = (0.8 + 2.6 * vel) * f;
  modGain.gain.setValueAtTime(idx, when);
  modGain.gain.setTargetAtTime(idx * 0.18, when, 0.35);
  mod.connect(modGain).connect(car.frequency);
  const tine = ctx.createOscillator();
  tine.frequency.value = f * 14;
  const tineGain = ctx.createGain();
  tineGain.gain.setValueAtTime(f * 1.4 * vel, when);
  tineGain.gain.setTargetAtTime(0, when, 0.025);
  tine.connect(tineGain).connect(car.frequency);
  // second, slightly detuned carrier for warmth
  const car2 = ctx.createOscillator();
  car2.frequency.value = f;
  car2.detune.value = 6;
  modGain.connect(car2.frequency);
  const amp = ctx.createGain();
  const peak = (0.15 + 0.85 * Math.pow(vel, 1.3)) * 0.22;
  const decay = 2.2 * Math.pow(2, -(midi - 48) / 24);
  amp.gain.setValueAtTime(0, when);
  amp.gain.linearRampToValueAtTime(peak, when + 0.003);
  amp.gain.setTargetAtTime(peak * 0.5, when + 0.003, 0.25);
  amp.gain.setTargetAtTime(0, when + 0.6, decay);
  const mix = ctx.createGain();
  mix.gain.value = 0.6;
  car.connect(amp);
  car2.connect(mix).connect(amp);
  amp.connect(out);
  const nodes = [car, car2, mod, tine];
  for (const n of nodes) n.start(when);
  const end = when + 0.6 + decay * 7;
  for (const n of nodes) safeStop(n, end);
  return {
    release(at) {
      const t = Math.max(at ?? ctx.currentTime, when + 0.01);
      applyRelease(amp.gain, t, 0.28);
      for (const n of nodes) safeStop(n, t + 0.6);
    },
    stop(at) {
      const t = at ?? ctx.currentTime;
      amp.gain.setTargetAtTime(0, t, 0.01);
      for (const n of nodes) safeStop(n, t + 0.08);
    },
  };
}

const organWaves = new WeakMap<BaseAudioContext, PeriodicWave>();
function organWave(ctx: BaseAudioContext): PeriodicWave {
  let w = organWaves.get(ctx);
  if (!w) {
    // Drawbars 88 8800 000 style relative to a sub-octave fundamental:
    // 16' (h1), 8' (h2), 5 1/3' (h3), 4' (h4), 2 2/3' (h6), 2' (h8), 1 3/5' (h10), 1 1/3' (h12), 1' (h16)
    const n = 17;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    const bars: [number, number][] = [
      [1, 0.8],
      [2, 1],
      [3, 0.75],
      [4, 0.6],
      [6, 0.3],
      [8, 0.35],
      [10, 0.12],
      [12, 0.12],
      [16, 0.18],
    ];
    for (const [h, a] of bars) imag[h] = a;
    w = ctx.createPeriodicWave(real, imag);
    organWaves.set(ctx, w);
  }
  return w;
}

function organVoice(ctx: BaseAudioContext, out: AudioNode, midi: number, vel: number, when: number): VoiceHandle {
  const f = midiToFreq(midi);
  const o = ctx.createOscillator();
  o.setPeriodicWave(organWave(ctx));
  o.frequency.value = f / 2;
  const amp = ctx.createGain();
  const peak = 0.11 * (0.7 + 0.3 * vel);
  amp.gain.setValueAtTime(0, when);
  amp.gain.linearRampToValueAtTime(peak, when + 0.006);
  // percussion: a decaying 2 2/3' harmonic on top
  const perc = ctx.createOscillator();
  perc.frequency.value = f * 3;
  const pg = ctx.createGain();
  pg.gain.setValueAtTime(0.05 * vel, when);
  pg.gain.setTargetAtTime(0, when, 0.12);
  perc.connect(pg).connect(amp);
  // key click
  const nz = noiseSource(ctx, false);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2500;
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.04, when);
  cg.gain.setTargetAtTime(0, when, 0.004);
  nz.connect(hp).connect(cg).connect(amp);
  o.connect(amp).connect(out);
  o.start(when);
  perc.start(when);
  nz.start(when);
  safeStop(nz, when + 0.05);
  return {
    release(at) {
      const t = Math.max(at ?? ctx.currentTime, when + 0.01);
      applyRelease(amp.gain, t, 0.06);
      safeStop(o, t + 0.25);
      safeStop(perc, t + 0.25);
    },
    stop(at) {
      const t = at ?? ctx.currentTime;
      amp.gain.setTargetAtTime(0, t, 0.01);
      safeStop(o, t + 0.08);
      safeStop(perc, t + 0.08);
    },
  };
}

function harpsiVoice(ctx: BaseAudioContext, out: AudioNode, midi: number, vel: number, when: number): VoiceHandle {
  const f = midiToFreq(midi);
  const t60 = 4.5 * Math.pow(2, -(midi - 40) / 26);
  const amp = ctx.createGain();
  amp.gain.value = 0.32 * (0.75 + 0.25 * vel);
  amp.connect(out);
  const srcs: AudioBufferSourceNode[] = [];
  const add = (freq: number, gain: number, key: string) => {
    const b = ksBuffer(ctx, key, freq, { seconds: Math.min(5, t60 * 1.1), t60, brightness: 1, pickPos: 0.08, stretch: 0.32 });
    const s = ctx.createBufferSource();
    s.buffer = b;
    const g = ctx.createGain();
    g.gain.value = gain;
    s.connect(g).connect(amp);
    s.start(when);
    srcs.push(s);
  };
  add(f, 1, 'harpsi8');
  if (f * 2 < ctx.sampleRate / 6) add(f * 2, 0.35, 'harpsi4');
  return {
    release(at) {
      const t = Math.max(at ?? ctx.currentTime, when + 0.02);
      applyRelease(amp.gain, t, 0.12);
      for (const s of srcs) safeStop(s, t + 0.4);
    },
    stop(at) {
      const t = at ?? ctx.currentTime;
      amp.gain.setTargetAtTime(0, t, 0.01);
      for (const s of srcs) safeStop(s, t + 0.08);
    },
  };
}

export class KeysInstrument implements Instrument {
  readonly kind = 'keys';
  readonly tail: number;
  private pool = new VoicePool();
  private out: GainNode;
  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    readonly preset: KeysPreset,
  ) {
    this.out = ctx.createGain();
    this.out.connect(dest);
    this.tail = preset === 'grand' || preset === 'honky' ? 6 : preset === 'organ' ? 0.5 : 3;
  }

  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const t = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime);
    const v = Math.min(1, Math.max(0.01, velocity));
    let voice: VoiceHandle;
    switch (this.preset) {
      case 'epiano':
        voice = epianoVoice(this.ctx, this.out, midi, v, t);
        break;
      case 'organ':
        voice = organVoice(this.ctx, this.out, midi, v, t);
        break;
      case 'harpsi':
        voice = harpsiVoice(this.ctx, this.out, midi, v, t);
        break;
      case 'honky':
        voice = grandVoice(this.ctx, this.out, midi, v, t, 16);
        break;
      default:
        voice = grandVoice(this.ctx, this.out, midi, v, t, 0.9);
    }
    return this.pool.add(midi, voice);
  }

  setSustain(on: boolean, when?: number) {
    this.pool.setSustain(on, when);
  }

  allOff(when?: number) {
    this.pool.allOff(when);
  }

  ready() {
    return Promise.resolve();
  }

  dispose() {
    this.pool.stopAll();
    setTimeout(() => this.out.disconnect(), 200);
  }
}
