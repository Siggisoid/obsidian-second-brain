// Synthesised drum kit (no samples). Pieces follow General MIDI note numbers so
// drum tracks import and export cleanly.
import { noiseSource } from '../dsp';
import { safeStop, type Instrument, type VoiceHandle } from './types';

export type DrumPiece = 'kick' | 'snare' | 'clap' | 'hhClosed' | 'hhOpen' | 'tomLow' | 'tomMid' | 'tomHigh' | 'crash' | 'ride';

export const DRUM_PIECES: { id: DrumPiece; label: string; midi: number; color: string }[] = [
  { id: 'kick', label: 'Kick', midi: 36, color: '#ff5c7a' },
  { id: 'snare', label: 'Snare', midi: 38, color: '#fbbf24' },
  { id: 'clap', label: 'Clap', midi: 39, color: '#f97316' },
  { id: 'hhClosed', label: 'Hi-Hat zu', midi: 42, color: '#22d3ee' },
  { id: 'hhOpen', label: 'Hi-Hat offen', midi: 46, color: '#38bdf8' },
  { id: 'tomLow', label: 'Tom tief', midi: 45, color: '#a78bfa' },
  { id: 'tomMid', label: 'Tom mittel', midi: 47, color: '#8b5cf6' },
  { id: 'tomHigh', label: 'Tom hoch', midi: 50, color: '#c084fc' },
  { id: 'crash', label: 'Crash', midi: 49, color: '#34d399' },
  { id: 'ride', label: 'Ride', midi: 51, color: '#10b981' },
];

const BY_MIDI = new Map<number, DrumPiece>(DRUM_PIECES.map((p) => [p.midi, p.id]));
// Common GM neighbours mapped onto the kit.
const ALIASES: Record<number, DrumPiece> = {
  35: 'kick',
  37: 'snare',
  40: 'snare',
  41: 'tomLow',
  43: 'tomLow',
  44: 'hhClosed',
  48: 'tomMid',
  52: 'crash',
  53: 'ride',
  55: 'crash',
  57: 'crash',
  59: 'ride',
};

export function drumForMidi(m: number): DrumPiece | null {
  return BY_MIDI.get(m) ?? ALIASES[m] ?? null;
}

export function drumMidi(p: DrumPiece): number {
  return DRUM_PIECES.find((d) => d.id === p)!.midi;
}

const METAL = [2, 3, 4.16, 5.43, 6.79, 8.21];

function env(g: AudioParam, when: number, peak: number, tau: number, attack = 0.0008) {
  g.setValueAtTime(0, when);
  g.linearRampToValueAtTime(peak, when + attack);
  g.setTargetAtTime(0, when + attack, tau);
}

/** Play one drum hit. Returns the time the sound has fully decayed. */
export function playDrum(ctx: BaseAudioContext, out: AudioNode, piece: DrumPiece, vel: number, when: number): { end: number; stop: (t: number) => void } {
  const v = Math.min(1, Math.max(0.05, vel));
  const srcs: AudioScheduledSourceNode[] = [];
  const master = ctx.createGain();
  master.gain.value = 0.25 + 0.75 * v * v;
  master.connect(out);
  let end = when + 0.5;

  const osc = (type: OscillatorType, f: number) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    srcs.push(o);
    return o;
  };
  const noise = () => {
    const n = noiseSource(ctx, true);
    srcs.push(n);
    return n;
  };
  const filter = (type: BiquadFilterType, f: number, q = 0.7) => {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  };
  const gain = () => ctx.createGain();

  switch (piece) {
    case 'kick': {
      const o = osc('sine', 160);
      o.frequency.setValueAtTime(165, when);
      o.frequency.exponentialRampToValueAtTime(46, when + 0.12);
      const g = gain();
      env(g.gain, when, 1, 0.16, 0.001);
      o.connect(g).connect(master);
      const n = noise();
      const hp = filter('highpass', 2800);
      const ng = gain();
      env(ng.gain, when, 0.22 * v, 0.004);
      n.connect(hp).connect(ng).connect(master);
      end = when + 0.9;
      break;
    }
    case 'snare': {
      for (const f of [185, 330]) {
        const o = osc('triangle', f);
        const g = gain();
        env(g.gain, when, f < 200 ? 0.55 : 0.3, 0.055);
        o.connect(g).connect(master);
      }
      const n = noise();
      const hp = filter('highpass', 1300);
      const bp = filter('peaking', 4500, 0.8);
      (bp as BiquadFilterNode).gain.value = 4;
      const ng = gain();
      env(ng.gain, when, 0.55, 0.11);
      n.connect(hp).connect(bp).connect(ng).connect(master);
      end = when + 0.7;
      break;
    }
    case 'clap': {
      const n = noise();
      const bp = filter('bandpass', 1500, 1.1);
      const ng = gain();
      ng.gain.setValueAtTime(0, when);
      for (const [dt, a] of [
        [0, 0.8],
        [0.011, 0.75],
        [0.022, 0.7],
      ] as const) {
        ng.gain.setValueAtTime(a, when + dt);
        ng.gain.setTargetAtTime(0.05, when + dt + 0.001, 0.004);
      }
      ng.gain.setValueAtTime(0.7, when + 0.033);
      ng.gain.setTargetAtTime(0, when + 0.034, 0.1);
      n.connect(bp).connect(ng).connect(master);
      end = when + 0.8;
      break;
    }
    case 'hhClosed':
    case 'hhOpen':
    case 'crash':
    case 'ride': {
      const base = piece === 'ride' ? 46 : 40;
      const sum = gain();
      sum.gain.value = 0.16;
      for (const r of METAL) osc('square', base * r).connect(sum);
      const bp = filter('bandpass', piece === 'ride' ? 7800 : 10000, 0.9);
      const hp = filter('highpass', piece === 'crash' ? 5200 : 7000);
      const g = gain();
      const tau = piece === 'hhClosed' ? 0.028 : piece === 'hhOpen' ? 0.26 : piece === 'crash' ? 0.75 : 0.42;
      env(g.gain, when, piece === 'ride' ? 0.6 : 0.8, tau);
      sum.connect(bp).connect(hp).connect(g).connect(master);
      if (piece === 'crash' || piece === 'hhOpen') {
        const n = noise();
        const nh = filter('highpass', 6000);
        const ng = gain();
        env(ng.gain, when, 0.35, tau * 0.8);
        n.connect(nh).connect(ng).connect(master);
      }
      if (piece === 'ride') {
        const bell = osc('sine', 2480);
        const bg = gain();
        env(bg.gain, when, 0.08, 0.35);
        bell.connect(bg).connect(master);
      }
      end = when + tau * 7 + 0.05;
      break;
    }
    case 'tomLow':
    case 'tomMid':
    case 'tomHigh': {
      const f = piece === 'tomLow' ? 92 : piece === 'tomMid' ? 128 : 170;
      const o = osc('sine', f);
      o.frequency.setValueAtTime(f * 1.65, when);
      o.frequency.exponentialRampToValueAtTime(f, when + 0.09);
      const g = gain();
      env(g.gain, when, 0.9, 0.2);
      o.connect(g).connect(master);
      const n = noise();
      const lp = filter('lowpass', 2200);
      const ng = gain();
      env(ng.gain, when, 0.12, 0.03);
      n.connect(lp).connect(ng).connect(master);
      end = when + 1.3;
      break;
    }
  }
  for (const s of srcs) {
    s.start(when);
    safeStop(s, end);
  }
  return {
    end,
    stop: (t: number) => {
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(0, t, 0.006);
      for (const s of srcs) safeStop(s, t + 0.05);
    },
  };
}

export class DrumInstrument implements Instrument {
  readonly kind = 'drums';
  readonly tail = 2;
  private out: GainNode;
  private openHat: { stop: (t: number) => void; end: number } | null = null;
  private live = new Set<{ stop: (t: number) => void; end: number }>();

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.connect(dest);
  }

  hit(piece: DrumPiece, velocity: number, when?: number) {
    const t = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime);
    // closed hi-hat chokes the open one
    if ((piece === 'hhClosed' || piece === 'hhOpen') && this.openHat && this.openHat.end > t) this.openHat.stop(t);
    const h = playDrum(this.ctx, this.out, piece, velocity, t);
    if (piece === 'hhOpen') this.openHat = h;
    this.live.add(h);
    if (this.live.size > 64) {
      const now = this.ctx.currentTime;
      for (const x of this.live) if (x.end < now) this.live.delete(x);
    }
  }

  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const piece = drumForMidi(midi);
    if (piece) this.hit(piece, velocity, when);
    return { release: () => undefined, stop: () => undefined };
  }

  allOff(when?: number) {
    const t = when ?? this.ctx.currentTime;
    for (const h of this.live) if (h.end > t) h.stop(t);
    this.live.clear();
  }

  ready() {
    return Promise.resolve();
  }

  dispose() {
    this.allOff();
    setTimeout(() => this.out.disconnect(), 200);
  }
}
