// AIR DJ analysis (pure, no Web Audio): tempo and beat-grid detection,
// waveform peaks, beat-sync math, crossfader curve and WAV streaming helpers.

export interface BeatInfo {
  /** Beats per minute at playback rate 1. */
  bpm: number;
  /** Time of the first downbeat-candidate in seconds (beat grid anchor). */
  firstBeat: number;
  /** 0..1, how clearly one tempo stood out. */
  confidence: number;
}

export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  const k = 1 / channels.length;
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] * k;
  return out;
}

/**
 * Onset strength per hop: positive change of log energy of a low band (kick,
 * bass) and of the full band. Returns the envelope and its frame rate.
 */
export function onsetEnvelope(mono: Float32Array, sampleRate: number, hop = Math.max(32, Math.round(sampleRate / 200))): { low: Float32Array; full: Float32Array; rate: number } {
  const frames = Math.floor(mono.length / hop);
  const eLow = new Float32Array(frames);
  const eFull = new Float32Array(frames);
  // one-pole low-pass around 160 Hz
  const a = Math.exp((-2 * Math.PI * 160) / sampleRate);
  let lp = 0;
  for (let f = 0; f < frames; f++) {
    let sl = 0;
    let sf = 0;
    const o = f * hop;
    for (let i = 0; i < hop; i++) {
      const x = mono[o + i];
      lp = (1 - a) * x + a * lp;
      sl += lp * lp;
      sf += x * x;
    }
    eLow[f] = Math.log1p(1000 * (sl / hop));
    eFull[f] = Math.log1p(1000 * (sf / hop));
  }
  const rate = sampleRate / hop;
  return { low: positiveFlux(eLow, rate), full: positiveFlux(eFull, rate), rate };
}

/** Half-wave rectified difference minus a moving average (adaptive threshold). */
function positiveFlux(e: Float32Array, rate: number): Float32Array {
  const n = e.length;
  const d = new Float32Array(n);
  for (let i = 1; i < n; i++) d[i] = Math.max(0, e[i] - e[i - 1]);
  const win = Math.max(1, Math.round(rate * 0.25));
  const out = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += d[i];
    if (i >= win) sum -= d[i - win];
    const mean = sum / Math.min(i + 1, win);
    out[i] = Math.max(0, d[i] - mean);
  }
  return out;
}

/** Linear-interpolated read of an envelope at a fractional index (0 outside). */
function at(env: Float32Array, x: number): number {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= env.length) return 0;
  const f = x - i;
  return env[i] * (1 - f) + env[i + 1] * f;
}

function autocorr(env: Float32Array, lag: number): number {
  let s = 0;
  const n = env.length - Math.ceil(lag) - 1;
  for (let i = 0; i < n; i++) s += env[i] * at(env, i + lag);
  return n > 0 ? s / n : 0;
}

/** Best comb alignment (sum of envelope at phase + k * period) over all phases. */
function combScore(env: Float32Array, period: number, step = 0.5): { score: number; phase: number } {
  let best = -1;
  let phase = 0;
  for (let ph = 0; ph < period; ph += step) {
    let s = 0;
    let k = 0;
    for (let x = ph; x < env.length; x += period) {
      s += at(env, x);
      k++;
    }
    s /= Math.max(1, k);
    if (s > best) {
      best = s;
      phase = ph;
    }
  }
  return { score: best, phase };
}

/** Tempo score of one BPM: autocorrelation at 1, 2 and 4 beats. */
function tempoScore(env: Float32Array, rate: number, bpm: number): number {
  const lag = (60 * rate) / bpm;
  return autocorr(env, lag) + 0.5 * autocorr(env, lag * 2) + 0.25 * autocorr(env, lag * 4);
}

/** Fold a tempo into the usual dance range 75..175 BPM. */
export function foldBpm(bpm: number): number {
  if (!(bpm > 0) || !Number.isFinite(bpm)) return 0;
  let b = bpm;
  while (b < 75) b *= 2;
  while (b > 175) b /= 2;
  return b;
}

/**
 * Detect tempo and beat-grid anchor. Analyses at most `maxSeconds` from
 * `startSec` on (default: the first 90 s).
 */
export function detectBeat(mono: Float32Array, sampleRate: number, opts: { maxSeconds?: number; startSec?: number } = {}): BeatInfo {
  const start = Math.max(0, Math.floor((opts.startSec ?? 0) * sampleRate));
  const end = Math.min(mono.length, start + Math.floor((opts.maxSeconds ?? 90) * sampleRate));
  const slice = mono.subarray(start, end);
  if (slice.length < sampleRate * 3) return { bpm: 0, firstBeat: 0, confidence: 0 };
  const { low, full, rate } = onsetEnvelope(slice, sampleRate);
  const env = new Float32Array(low.length);
  for (let i = 0; i < env.length; i++) env[i] = low[i] * 1.5 + full[i];

  // coarse scan with a mild preference for ~120 BPM to pick the right octave
  let best = 0;
  let bestW = -1;
  let total = 0;
  let count = 0;
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const s = tempoScore(env, rate, bpm);
    total += s;
    count++;
    const w = s * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    if (w > bestW) {
      bestW = w;
      best = bpm;
    }
  }
  if (bestW <= 0) return { bpm: 0, firstBeat: 0, confidence: 0 };
  // fine scan without the prior: comb alignment over the whole slice, so a
  // slightly wrong tempo drifts out of phase and loses
  const smooth = new Float32Array(env.length);
  for (let i = 1; i < env.length - 1; i++) smooth[i] = env[i - 1] * 0.25 + env[i] * 0.5 + env[i + 1] * 0.25;
  let fine = best;
  let fineS = -1;
  for (let cand = best - 1; cand <= best + 1; cand += 0.02) {
    const s = combScore(smooth, (60 * rate) / cand).score;
    if (s > fineS) {
      fineS = s;
      fine = cand;
    }
  }
  let bpm = foldBpm(fine);
  if (Math.abs(bpm - Math.round(bpm)) < 0.15) bpm = Math.round(bpm);
  else bpm = Math.round(bpm * 10) / 10;
  const mean = total / Math.max(1, count);
  const confidence = Math.max(0, Math.min(1, (tempoScore(env, rate, best) / Math.max(1e-9, mean) - 1) / 3));

  // beat phase: comb over the low band (kick) first, full band as fallback
  const period = (60 * rate) / bpm;
  const phaseEnv = low.some((v) => v > 0) ? low : full;
  const bestPhase = combScore(phaseEnv, period, 0.25).phase;
  // the flux peaks one frame after the energy rise; shift back by half a hop
  const firstBeat = Math.max(0, (bestPhase - 0.5) / rate + start / sampleRate);
  return { bpm, firstBeat, confidence };
}

export interface Peaks {
  /** Max absolute amplitude per bucket. */
  max: Float32Array;
  /** Max absolute amplitude of the low band per bucket. */
  low: Float32Array;
  /** Buckets per second. */
  rate: number;
  duration: number;
}

/** Waveform overview data at `rate` buckets per second. */
export function computePeaks(channels: Float32Array[], sampleRate: number, rate = 100): Peaks {
  const mono = mixToMono(channels);
  const size = Math.max(1, Math.round(sampleRate / rate));
  const n = Math.ceil(mono.length / size);
  const max = new Float32Array(n);
  const low = new Float32Array(n);
  const a = Math.exp((-2 * Math.PI * 200) / sampleRate);
  let lp = 0;
  for (let b = 0; b < n; b++) {
    let m = 0;
    let l = 0;
    const end = Math.min(mono.length, (b + 1) * size);
    for (let i = b * size; i < end; i++) {
      const x = mono[i];
      lp = (1 - a) * x + a * lp;
      const ax = x < 0 ? -x : x;
      const al = lp < 0 ? -lp : lp;
      if (ax > m) m = ax;
      if (al > l) l = al;
    }
    max[b] = m;
    low[b] = Math.min(1, l * 1.6);
  }
  return { max, low, rate: sampleRate / size, duration: mono.length / sampleRate };
}

/** Beat period in seconds. */
export const beatLen = (bpm: number) => (bpm > 0 ? 60 / bpm : 0.5);

/** Fraction of the current beat (0..1) at a position on a beat grid. */
export function beatPhase(pos: number, bpm: number, firstBeat: number): number {
  const p = beatLen(bpm);
  const x = (pos - firstBeat) / p;
  return x - Math.floor(x);
}

/**
 * Position the slave deck so its beat phase matches the master's. Keeps the
 * slave within its current beat (moves at most half a beat).
 */
export function syncPosition(master: { pos: number; bpm: number; firstBeat: number }, slave: { pos: number; bpm: number; firstBeat: number }): number {
  const target = beatPhase(master.pos, master.bpm, master.firstBeat);
  const cur = beatPhase(slave.pos, slave.bpm, slave.firstBeat);
  let d = target - cur;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return Math.max(0, slave.pos + d * beatLen(slave.bpm));
}

/** Snap a position to the nearest grid beat at or before it. */
export function snapToBeat(pos: number, bpm: number, firstBeat: number): number {
  const p = beatLen(bpm);
  const k = Math.floor((pos - firstBeat) / p + 1e-6);
  return Math.max(0, firstBeat + k * p);
}

/** Loop of `beats` beats starting at the beat at or before `pos`, clipped to the track. */
export function loopRange(pos: number, bpm: number, firstBeat: number, beats: number, duration: number): { start: number; end: number } {
  let start = snapToBeat(pos, bpm, firstBeat);
  const len = beats * beatLen(bpm);
  if (start + len > duration) start = Math.max(0, duration - len);
  return { start, end: Math.min(duration, start + len) };
}

/** Wrap a running position into an active loop. */
export function wrapLoop(pos: number, loop: { start: number; end: number } | null): number {
  if (!loop || pos < loop.end) return pos;
  const len = loop.end - loop.start;
  if (len <= 0) return loop.start;
  return loop.start + ((pos - loop.start) % len);
}

/** Constant-power crossfader: x 0 = only A, 1 = only B. */
export function crossfadeGains(x: number): [number, number] {
  const t = Math.min(1, Math.max(0, x));
  return [Math.cos((t * Math.PI) / 2), Math.sin((t * Math.PI) / 2)];
}

/** Map a filter knob -1..1 to low-pass / high-pass cutoff (Hz); 0 means off. */
export function filterCutoffs(v: number): { lp: number; hp: number } {
  const t = Math.min(1, Math.max(-1, v));
  const dead = 0.04;
  if (t < -dead) {
    const k = (-t - dead) / (1 - dead);
    return { lp: 20000 * Math.pow(120 / 20000, k), hp: 10 };
  }
  if (t > dead) {
    const k = (t - dead) / (1 - dead);
    return { lp: 20000, hp: 10 * Math.pow(6000 / 10, k) };
  }
  return { lp: 20000, hp: 10 };
}

/** Readable time m:ss (negative values get a minus sign). */
export function fmtTime(sec: number): string {
  const neg = sec < 0;
  const s = Math.floor(Math.abs(sec));
  return `${neg ? '-' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 44-byte RIFF header for 16-bit PCM of a known data size. */
export function wavHeader(dataBytes: number, sampleRate: number, channels: number): ArrayBuffer {
  const b = new ArrayBuffer(44);
  const v = new DataView(b);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  return b;
}

/** Interleave stereo float blocks into 16-bit PCM. */
export function toPcm16(left: Float32Array, right: Float32Array): Int16Array {
  const n = left.length;
  const out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    out[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
    out[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
  }
  return out;
}
