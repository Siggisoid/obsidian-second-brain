// Sample instrument: plays an audio file from the INFINITI file system,
// pitched by playback rate relative to its root note.
import { applyRelease } from '../dsp';
import { safeStop, VoicePool, type Instrument, type VoiceHandle } from './types';

const decoded = new Map<string, Promise<AudioBuffer>>();

/** Decode a VFS audio file once (keyed by path and modification time). */
export async function loadSample(ctx: BaseAudioContext, path: string): Promise<AudioBuffer> {
  const { vfs } = await import('../../core/storage/vfs');
  await vfs.ready();
  const node = vfs.resolve(path);
  if (!node || node.kind !== 'file') throw new Error(`Sample nicht gefunden: ${path}`);
  const key = `${path}|${node.modified}`;
  let p = decoded.get(key);
  if (!p) {
    p = vfs.readBuffer(path).then((buf) => ctx.decodeAudioData(buf.slice(0)));
    decoded.set(key, p);
    p.catch(() => decoded.delete(key));
  }
  return p;
}

export class SampleInstrument implements Instrument {
  readonly kind = 'sample';
  readonly tail = 0.5;
  private pool = new VoicePool();
  private out: GainNode;
  private buffer: AudioBuffer | null = null;
  private loading: Promise<void>;
  error: string | null = null;

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    readonly path: string,
    readonly root = 60,
    readonly oneShot = true,
    private env: { attack?: number; release?: number } = {},
  ) {
    this.out = ctx.createGain();
    this.out.connect(dest);
    this.loading = loadSample(ctx, path)
      .then((b) => {
        this.buffer = b;
      })
      .catch((e: Error) => {
        this.error = e.message;
      });
  }

  ready() {
    return this.loading;
  }

  noteOn(midi: number, velocity: number, when?: number): VoiceHandle {
    const ctx = this.ctx;
    if (!this.buffer) return { release: () => undefined, stop: () => undefined };
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.value = Math.pow(2, (midi - this.root) / 12);
    const g = ctx.createGain();
    const peak = 0.2 + 0.8 * Math.min(1, Math.max(0, velocity));
    const attack = Math.max(0.001, this.env.attack ?? 0.003);
    const rel = Math.max(0.01, this.env.release ?? 0.15);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    src.connect(g).connect(this.out);
    src.start(t);
    const voice: VoiceHandle = {
      release: (at) => {
        if (this.oneShot) return;
        const rt = Math.max(at ?? ctx.currentTime, t + 0.01);
        applyRelease(g.gain, rt, rel);
        safeStop(src, rt + rel * 3 + 0.1);
      },
      stop: (at) => {
        const st = at ?? ctx.currentTime;
        g.gain.setTargetAtTime(0, st, 0.008);
        safeStop(src, st + 0.06);
      },
    };
    return this.pool.add(midi, voice);
  }

  allOff(when?: number) {
    this.pool.stopAll(when);
  }

  dispose() {
    this.pool.stopAll();
    setTimeout(() => this.out.disconnect(), 200);
  }
}
