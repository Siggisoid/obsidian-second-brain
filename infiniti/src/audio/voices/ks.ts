// Karplus-Strong plucked string, rendered in JavaScript into an AudioBuffer.
// Includes the Jaffe-Smith extensions: fractional-delay allpass for exact
// tuning, decay-time control per pitch, pick position comb and brightness.
// Rendering one note takes well under a millisecond; buffers are cached.

export interface KSOptions {
  /** Seconds to render. */
  seconds: number;
  /** Time for the string to decay by 60 dB. */
  t60: number;
  /** 0 = dark, 1 = bright excitation. */
  brightness: number;
  /** Pick position along the string, 0..0.5 (0.5 = middle, softer). */
  pickPos: number;
  /** Loop lowpass weight 0..1 (0.5 = classic average; lower = brighter sustain). */
  stretch: number;
  seed?: number;
}

export function renderKS(sampleRate: number, freq: number, o: KSOptions): Float32Array<ArrayBuffer> {
  const len = Math.max(1, Math.round(sampleRate * o.seconds));
  const out = new Float32Array(len);
  const P = sampleRate / freq;
  const S = Math.min(0.95, Math.max(0.05, o.stretch));
  let N = Math.floor(P - S - 0.1);
  let d = P - S - N;
  if (N < 2) {
    N = 2;
    d = Math.max(0.1, P - S - 2);
  }
  const C = (1 - d) / (1 + d);
  const buf = new Float32Array(N);
  // excitation: filtered noise, shaped by brightness and pick position
  let seed = (o.seed ?? 22222) | 0 || 1;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 4294967295) * 2 - 1;
  };
  const k = 0.08 + 0.9 * Math.min(1, Math.max(0, o.brightness));
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp += (rnd() - lp) * k;
    buf[i] = lp;
  }
  const pick = Math.max(1, Math.round(Math.min(0.5, Math.max(0.02, o.pickPos)) * N));
  const tmp = Float32Array.from(buf);
  for (let i = 0; i < N; i++) buf[i] = tmp[i] - (i >= pick ? tmp[i - pick] : 0) * 0.9;
  // remove DC and normalise the excitation
  let mean = 0;
  for (let i = 0; i < N; i++) mean += buf[i];
  mean /= N;
  let peak = 1e-9;
  for (let i = 0; i < N; i++) {
    buf[i] -= mean;
    peak = Math.max(peak, Math.abs(buf[i]));
  }
  for (let i = 0; i < N; i++) buf[i] /= peak;
  // loop gain for the requested T60 (fundamental)
  const rho = Math.min(0.99999, Math.pow(0.001, 1 / Math.max(0.05, o.t60 * freq)));
  let ptr = 0;
  let prev = 0;
  let apIn = 0;
  let apOut = 0;
  for (let i = 0; i < len; i++) {
    const x = buf[ptr];
    out[i] = x;
    const lpv = rho * ((1 - S) * x + S * prev);
    prev = x;
    const ap = C * lpv + apIn - C * apOut;
    apIn = lpv;
    apOut = ap;
    buf[ptr] = ap;
    ptr++;
    if (ptr >= N) ptr = 0;
  }
  // gentle fade at the very end
  const fade = Math.min(len, Math.round(sampleRate * 0.05));
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  return out;
}

const cache = new Map<string, AudioBuffer>();
const MAX_CACHE = 160;

/**
 * Cached KS render as an AudioBuffer. AudioBuffers are not bound to a context,
 * so the cache is shared by live playback and offline renders of the same rate.
 */
export function ksBuffer(ctx: BaseAudioContext, key: string, freq: number, o: KSOptions): AudioBuffer {
  const full = `${ctx.sampleRate}|${key}|${freq.toFixed(3)}`;
  let b = cache.get(full);
  if (b) {
    cache.delete(full);
    cache.set(full, b);
    return b;
  }
  const data = renderKS(ctx.sampleRate, freq, o);
  b = ctx.createBuffer(1, data.length, ctx.sampleRate);
  b.copyToChannel(data, 0);
  cache.set(full, b);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  return b;
}
