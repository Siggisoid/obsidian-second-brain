import { describe, expect, it } from 'vitest';
import {
  beatPhase,
  computePeaks,
  crossfadeGains,
  detectBeat,
  filterCutoffs,
  fmtTime,
  foldBpm,
  loopRange,
  snapToBeat,
  syncPosition,
  toPcm16,
  wavHeader,
  wrapLoop,
} from '../src/apps/airdj/analysis';

const SR = 22050;

/** Synthetic track: kick on every beat, hi-hat noise on the off-beats. */
function track(bpm: number, seconds: number, offset: number, hats = true): Float32Array {
  const out = new Float32Array(Math.floor(seconds * SR));
  const p = 60 / bpm;
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  for (let t = offset; t < seconds; t += p) {
    const s = Math.floor(t * SR);
    for (let i = 0; i < SR * 0.12 && s + i < out.length; i++) {
      const tt = i / SR;
      out[s + i] += Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 18) * 0.9;
    }
    if (hats) {
      const h = Math.floor((t + p / 2) * SR);
      for (let i = 0; i < SR * 0.03 && h + i < out.length; i++) out[h + i] += rnd() * Math.exp(-(i / SR) * 120) * 0.3;
    }
  }
  return out;
}

describe('AIR DJ beat detection', () => {
  it('finds 128 BPM and the first beat of a four-on-the-floor loop', () => {
    const t0 = performance.now();
    const r = detectBeat(track(128, 30, 0.37), SR);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(r.bpm).toBe(128);
    expect(Math.abs(r.bpm - 128)).toBeLessThan(0.6);
    const p = 60 / 128;
    const d = Math.abs(((r.firstBeat - 0.37) / p) - Math.round((r.firstBeat - 0.37) / p)) * p;
    expect(d).toBeLessThan(0.035);
    expect(r.confidence).toBeGreaterThan(0);
  });

  it('handles slower and faster tempos', () => {
    expect(Math.abs(detectBeat(track(96, 30, 0.1), SR).bpm - 96)).toBeLessThan(0.6);
    expect(Math.abs(detectBeat(track(140, 30, 0.2, false), SR).bpm - 140)).toBeLessThan(0.6);
  });

  it('returns 0 BPM for silence or very short audio', () => {
    expect(detectBeat(new Float32Array(SR * 10), SR).bpm).toBe(0);
    expect(detectBeat(new Float32Array(SR), SR).bpm).toBe(0);
  });

  it('folds tempos into the dance range', () => {
    expect(foldBpm(64)).toBe(128);
    expect(foldBpm(250)).toBe(125);
    expect(foldBpm(120)).toBe(120);
  });
});

describe('AIR DJ grid math', () => {
  it('computes beat phase and snaps to beats', () => {
    expect(beatPhase(0.5 + 0.25, 120, 0.5)).toBeCloseTo(0.5);
    expect(snapToBeat(1.74, 120, 0.5)).toBeCloseTo(1.5);
  });

  it('syncs the slave to the master phase by at most half a beat', () => {
    const master = { pos: 10.125, bpm: 120, firstBeat: 0 }; // phase 0.25
    const slave = { pos: 20.0, bpm: 120, firstBeat: 0 }; // phase 0
    const p = syncPosition(master, slave);
    expect(p).toBeCloseTo(20.125);
    expect(beatPhase(p, 120, 0)).toBeCloseTo(0.25);
    const back = syncPosition({ pos: 9.95, bpm: 120, firstBeat: 0 }, { pos: 20.05, bpm: 120, firstBeat: 0 });
    expect(back).toBeCloseTo(19.95);
  });

  it('builds and wraps beat loops', () => {
    const l = loopRange(3.3, 120, 0, 4, 100);
    expect(l.start).toBeCloseTo(3);
    expect(l.end).toBeCloseTo(5);
    expect(wrapLoop(5.5, l)).toBeCloseTo(3.5);
    expect(wrapLoop(4, l)).toBe(4);
    const tail = loopRange(99.6, 120, 0, 8, 100);
    expect(tail.end).toBeCloseTo(100);
    expect(tail.end - tail.start).toBeCloseTo(4);
  });

  it('uses a constant-power crossfader', () => {
    const [a, b] = crossfadeGains(0.5);
    expect(a * a + b * b).toBeCloseTo(1);
    expect(crossfadeGains(0)).toEqual([1, 0]);
    expect(crossfadeGains(1)[0]).toBeCloseTo(0);
  });

  it('maps the filter knob', () => {
    expect(filterCutoffs(0)).toEqual({ lp: 20000, hp: 10 });
    expect(filterCutoffs(-1).lp).toBeCloseTo(120);
    expect(filterCutoffs(1).hp).toBeCloseTo(6000);
  });
});

describe('AIR DJ helpers', () => {
  it('computes peaks with the requested resolution', () => {
    const p = computePeaks([track(120, 4, 0)], SR, 100);
    expect(p.max.length).toBeGreaterThan(390);
    expect(p.duration).toBeCloseTo(4, 1);
    expect(Math.max(...p.max)).toBeGreaterThan(0.5);
  });

  it('writes a valid WAV header and PCM', () => {
    const h = new DataView(wavHeader(400, 44100, 2));
    expect(String.fromCharCode(h.getUint8(0), h.getUint8(1), h.getUint8(2), h.getUint8(3))).toBe('RIFF');
    expect(h.getUint32(4, true)).toBe(436);
    expect(h.getUint32(28, true)).toBe(44100 * 4);
    const pcm = toPcm16(new Float32Array([1, -1, 0]), new Float32Array([0.5, 2, -2]));
    expect(Array.from(pcm)).toEqual([32767, 16383, -32768, 32767, 0, -32768]);
  });

  it('formats times', () => {
    expect(fmtTime(65.4)).toBe('1:05');
    expect(fmtTime(-3)).toBe('-0:03');
  });
});
