// Offline rendering of a project (WAV export, demo sounds). Builds the same
// instruments and effect chains as live playback in an OfflineAudioContext.
import { Channel } from './fx';
import { createInstrument } from './instruments';
import { audibleTracks, projectLength, type MusicProject } from './project';
import type { Instrument } from './voices/types';

export interface RenderOptions {
  sampleRate?: number;
  fromBeat?: number;
  toBeat?: number;
  /** Extra seconds after the last note for reverb and release tails. */
  tail?: number;
  master?: number;
}

const MAX_SECONDS = 20 * 60;

export async function renderProject(p: MusicProject, o: RenderOptions = {}): Promise<AudioBuffer> {
  const sr = o.sampleRate ?? 44100;
  const from = Math.max(0, o.fromBeat ?? 0);
  const to = o.toBeat ?? Math.max(from + 1, projectLength(p));
  const spb = 60 / p.bpm;
  const seconds = Math.min(MAX_SECONDS, (to - from) * spb + (o.tail ?? 2.5));
  if (seconds <= 0) throw new Error('Nichts zu rendern');
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  const master = ctx.createGain();
  master.gain.value = o.master ?? 0.9;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  master.connect(limiter).connect(ctx.destination);
  const audible = audibleTracks(p);
  const insts: Instrument[] = [];
  for (const t of p.tracks) {
    if (!audible.has(t.id) || t.notes.length === 0) continue;
    const ch = new Channel(ctx, master, t.fx);
    ch.setVolume(t.volume);
    ch.setPan(t.pan);
    const inst = createInstrument(ctx, ch.input, t.patch);
    await inst.ready();
    insts.push(inst);
    for (const n of t.notes) {
      if (n.t + n.d < from || n.t >= to) continue;
      const start = Math.max(0, (n.t - from) * spb);
      const end = Math.max(start + 0.01, (Math.min(n.t + n.d, to) - from) * spb);
      if (start >= seconds) continue;
      inst.noteOn(n.m, n.v, start).release(end);
    }
  }
  return ctx.startRendering();
}

/** Peak-normalise a rendered buffer in place to the given peak (default -1 dBFS). */
export function normalizeBuffer(b: AudioBuffer, peak = 0.89): AudioBuffer {
  let max = 0;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++) max = Math.max(max, Math.abs(d[i]));
  }
  if (max > 0.0001 && max < peak) {
    const g = peak / max;
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] *= g;
    }
  }
  return b;
}
