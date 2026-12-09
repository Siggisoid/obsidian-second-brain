// Guitars on Karplus-Strong strings: acoustic (body resonances), electric
// (drive and cabinet) and bass. Supports per-string plucks, strums with
// direction and speed, tunings and capo.
import { applyRelease, driveCurve } from '../dsp';
import { midiToFreq, TUNINGS } from '../theory';
import { ksBuffer } from './ks';
import { safeStop, VoicePool, type Instrument, type VoiceHandle } from './types';

export type GuitarType = 'acoustic' | 'electric' | 'bass';

export const GUITAR_TYPES: { id: GuitarType; label: string }[] = [
  { id: 'acoustic', label: 'Akustikgitarre' },
  { id: 'electric', label: 'E-Gitarre' },
  { id: 'bass', label: 'Bass' },
];

interface Tone {
  t60: (midi: number) => number;
  brightness: number;
  pickPos: number;
  stretch: number;
  gain: number;
}

const TONES: Record<GuitarType, Tone> = {
  acoustic: { t60: (m) => 5 * Math.pow(2, -(m - 40) / 30), brightness: 0.75, pickPos: 0.14, stretch: 0.5, gain: 0.55 },
  electric: { t60: (m) => 7 * Math.pow(2, -(m - 40) / 34), brightness: 0.55, pickPos: 0.18, stretch: 0.45, gain: 0.5 },
  bass: { t60: (m) => 5.5 * Math.pow(2, -(m - 28) / 30), brightness: 0.45, pickPos: 0.2, stretch: 0.5, gain: 0.85 },
};

export class GuitarInstrument implements Instrument {
  readonly kind = 'guitar';
  readonly tail = 4;
  readonly input: GainNode;
  private out: GainNode;
  private pool = new VoicePool();
  private strings: (VoiceHandle | null)[] = [];
  private nodes: AudioNode[] = [];
  tuning: number[];
  capo: number;

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    readonly type: GuitarType,
    tuning?: number[],
    capo = 0,
  ) {
    this.tuning = tuning ?? (type === 'bass' ? TUNINGS.bass.notes : TUNINGS.standard.notes);
    this.capo = capo;
    this.input = ctx.createGain();
    this.out = ctx.createGain();
    this.out.connect(dest);
    this.buildChain();
  }

  private buildChain() {
    const ctx = this.ctx;
    const chain: AudioNode[] = [];
    const peak = (f: number, g: number, q: number) => {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking';
      b.frequency.value = f;
      b.gain.value = g;
      b.Q.value = q;
      return b;
    };
    if (this.type === 'acoustic') {
      chain.push(peak(105, 5, 1.4), peak(215, 3, 1.2), peak(2600, 2.5, 0.9));
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 70;
      chain.push(hp);
    } else if (this.type === 'electric') {
      const pre = ctx.createGain();
      pre.gain.value = 2.2;
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve(0.45);
      sh.oversample = '4x';
      const post = ctx.createGain();
      post.gain.value = 0.55;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 90;
      const cab = ctx.createBiquadFilter();
      cab.type = 'lowpass';
      cab.frequency.value = 4600;
      cab.Q.value = 0.9;
      chain.push(pre, sh, post, hp, peak(1800, 3.5, 1), cab);
    } else {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve(0.12);
      chain.push(peak(80, 3, 1), sh, lp);
    }
    let prev: AudioNode = this.input;
    for (const n of chain) {
      prev.connect(n);
      prev = n;
    }
    prev.connect(this.out);
    this.nodes = chain;
  }

  private voice(midi: number, vel: number, when: number): VoiceHandle {
    const ctx = this.ctx;
    const tone = TONES[this.type];
    const f = midiToFreq(midi);
    const bucket = vel > 0.75 ? 2 : vel > 0.4 ? 1 : 0;
    const bright = tone.brightness * (0.6 + bucket * 0.2);
    const t60 = tone.t60(midi);
    const buf = ksBuffer(ctx, `${this.type}:${bucket}`, f, {
      seconds: Math.min(7, t60 * 1.05),
      t60,
      brightness: bright,
      pickPos: tone.pickPos,
      stretch: tone.stretch,
      seed: midi * 7919 + bucket,
    });
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = tone.gain * (0.25 + 0.75 * vel);
    src.connect(g).connect(this.input);
    src.start(when);
    return {
      release: (at) => {
        // strings keep ringing until muted; a release only damps slightly
        const t = Math.max(at ?? ctx.currentTime, when + 0.02);
        applyRelease(g.gain, t, this.type === 'bass' ? 0.25 : 0.6);
        safeStop(src, t + 1.5);
      },
      stop: (at) => {
        const t = at ?? ctx.currentTime;
        g.gain.setTargetAtTime(0, t, 0.008);
        safeStop(src, t + 0.06);
      },
    };
  }

  /** Free polyphonic note (keyboard, MIDI, sequencer). */
  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const t = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime);
    return this.pool.add(midi, this.voice(midi, Math.min(1, Math.max(0.05, velocity)), t));
  }

  /** Pluck one string at a fret; a new pluck on the same string mutes the old one. */
  pluckString(index: number, fret: number, velocity: number, when?: number): number | null {
    if (index < 0 || index >= this.tuning.length) return null;
    const t = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime);
    this.strings[index]?.stop(t);
    const midi = this.tuning[index] + this.capo + fret;
    this.strings[index] = this.voice(midi, Math.min(1, Math.max(0.05, velocity)), t);
    return midi;
  }

  /** Mute a string (palm or fretting hand). */
  muteString(index: number, when?: number) {
    this.strings[index]?.stop(when);
    this.strings[index] = null;
  }

  /**
   * Strum a voicing (fret per string, null = muted). Down strokes go from the
   * low string to the high string. `spread` is the time between strings in seconds.
   */
  strum(frets: (number | null)[], direction: 'down' | 'up', velocity: number, spread = 0.012, when?: number): number[] {
    const t0 = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime);
    const order = frets.map((_, i) => i);
    if (direction === 'up') order.reverse();
    const played: number[] = [];
    let k = 0;
    for (const i of order) {
      const f = frets[i];
      if (f === null || f === undefined) continue;
      const v = velocity * (direction === 'up' ? 0.85 : 1) * (1 - k * 0.03);
      const m = this.pluckString(i, f, v, t0 + k * spread);
      if (m !== null) played.push(m);
      k++;
    }
    return played;
  }

  allOff(when?: number) {
    this.pool.allOff(when);
    for (let i = 0; i < this.strings.length; i++) this.muteString(i, when);
  }

  ready() {
    return Promise.resolve();
  }

  dispose() {
    this.pool.stopAll();
    for (let i = 0; i < this.strings.length; i++) this.muteString(i);
    setTimeout(() => {
      this.input.disconnect();
      for (const n of this.nodes) n.disconnect();
      this.out.disconnect();
    }, 200);
  }
}
