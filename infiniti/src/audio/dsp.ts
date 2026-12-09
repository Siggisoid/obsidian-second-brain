// Small DSP helpers shared by all voices. Every function takes the target
// context, so the same code renders live (AudioContext) and offline
// (OfflineAudioContext for WAV export).

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Two seconds of white noise, cached per context. */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.round(ctx.sampleRate * 2), ctx.sampleRate);
    const d = b.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < d.length; i++) {
      // xorshift: deterministic, so offline renders match live playback
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      d[i] = ((seed >>> 0) / 4294967295) * 2 - 1;
    }
    noiseCache.set(ctx, b);
  }
  return b;
}

export function noiseSource(ctx: BaseAudioContext, loop = true): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = loop;
  return src;
}

const irCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/** Stereo reverb impulse: decaying, slightly filtered noise with early reflections. */
export function impulseResponse(ctx: BaseAudioContext, seconds: number, decay = 3, damping = 0.5): AudioBuffer {
  const key = `${seconds.toFixed(2)}:${decay}:${damping}`;
  let map = irCache.get(ctx);
  if (!map) irCache.set(ctx, (map = new Map()));
  const hit = map.get(key);
  if (hit) return hit;
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.round(sr * seconds));
  const b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let seed = ch ? 987654321 : 192837465;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const n = ((seed >>> 0) / 4294967295) * 2 - 1;
      const t = i / len;
      // damping: later parts of the tail get darker
      const k = 0.15 + (1 - damping * t) * 0.85;
      lp += (n - lp) * k;
      d[i] = lp * Math.pow(1 - t, decay);
    }
    // a few early reflections
    for (const [ms, g] of [
      [11, 0.5],
      [19, 0.35],
      [29, 0.28],
      [41, 0.2],
    ] as const) {
      const at = Math.round(((ms + ch * 3) / 1000) * sr);
      if (at < len) d[at] += g;
    }
  }
  map.set(key, b);
  return b;
}

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

/** Soft clipping curve for WaveShaperNode; amount 0..1. */
export function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(amount * 100);
  const hit = curveCache.get(key);
  if (hit) return hit;
  const k = 1 + key * 0.6;
  const n = 2048;
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  curveCache.set(key, c);
  return c;
}

/** Linear-attack, exponential-decay envelope on an AudioParam (ADSR without release). */
export function applyADS(p: AudioParam, when: number, peak: number, a: number, d: number, s: number) {
  p.cancelScheduledValues(when);
  p.setValueAtTime(0.00001, when);
  p.linearRampToValueAtTime(peak, when + Math.max(0.001, a));
  p.setTargetAtTime(peak * s, when + Math.max(0.001, a), Math.max(0.005, d / 3));
}

/** Release from the current value (works mid-attack via cancelAndHold where available). */
export function applyRelease(p: AudioParam, when: number, r: number, target = 0) {
  const anyP = p as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
  if (anyP.cancelAndHoldAtTime) anyP.cancelAndHoldAtTime(when);
  else {
    const v = p.value;
    p.cancelScheduledValues(when);
    p.setValueAtTime(v, when);
  }
  p.setTargetAtTime(target, when, Math.max(0.005, r / 4));
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);
