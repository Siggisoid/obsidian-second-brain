// Shared Web Audio context with a master bus. Every app routes its sound into
// getMasterInput() so volume, metering and the emergency stop apply globally.
import { registerStopper } from './killswitch';
import { getSettings, settingsStore } from './settings';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let limiter: DynamicsCompressorNode | null = null;
let analyser: AnalyserNode | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) {
    const s = getSettings();
    ctx = new AudioContext({ latencyHint: s.audio.latency });
    master = ctx.createGain();
    master.gain.value = s.audio.master;
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    master.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(ctx.destination);
    settingsStore.subscribe((st) => {
      if (master && ctx) master.gain.setTargetAtTime(st.audio.master, ctx.currentTime, 0.02);
    });
  }
  return ctx;
}

/** Connect app audio here (not to ctx.destination). */
export function getMasterInput(): GainNode {
  getAudioContext();
  return master!;
}

export function getMasterAnalyser(): AnalyserNode {
  getAudioContext();
  return analyser!;
}

/** Call from a click/touch handler: browsers start audio only after a gesture. */
export async function resumeAudio(): Promise<AudioContext> {
  const c = getAudioContext();
  if (c.state !== 'running') {
    try {
      await c.resume();
    } catch {
      /* needs a user gesture */
    }
  }
  return c;
}

/** Measured output latency in ms (base + output where the browser reports it). */
export function audioLatencyMs(): number {
  if (!ctx) return 0;
  const out = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
  return Math.round((ctx.baseLatency + out) * 1000);
}

registerStopper('audio', () => {
  if (ctx && ctx.state === 'running') void ctx.suspend();
});
