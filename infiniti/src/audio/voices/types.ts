// Common voice and instrument contracts. Instruments are bound to a context and
// an output node, so the same code plays live and renders offline.

export interface VoiceHandle {
  /** Note off (key released). */
  release(at?: number): void;
  /** Hard stop with a tiny fade. */
  stop(at?: number): void;
}

export interface Instrument {
  readonly kind: string;
  noteOn(midi: number, velocity: number, when?: number): VoiceHandle;
  allOff(when?: number): void;
  /** Piano-style sustain pedal. */
  setSustain?(on: boolean, when?: number): void;
  /** Resolves when samples or buffers needed for playback are loaded. */
  ready(): Promise<void>;
  /** Longest release/decay tail in seconds (for offline renders). */
  readonly tail: number;
  dispose(): void;
}

export const NOOP_VOICE: VoiceHandle = { release: () => undefined, stop: () => undefined };

/** Bookkeeping shared by polyphonic instruments: retrigger, sustain, all-off. */
export class VoicePool {
  private active = new Map<number, Set<VoiceHandle>>();
  private held = new Set<VoiceHandle>();
  private sustained = new Set<VoiceHandle>();
  sustain = false;

  add(midi: number, v: VoiceHandle): VoiceHandle {
    let set = this.active.get(midi);
    if (!set) this.active.set(midi, (set = new Set()));
    set.add(v);
    this.held.add(v);
    const pool = this;
    return {
      release(at?: number) {
        if (!pool.held.has(v)) return;
        pool.held.delete(v);
        if (pool.sustain) pool.sustained.add(v);
        else {
          v.release(at);
          set!.delete(v);
        }
      },
      stop(at?: number) {
        pool.held.delete(v);
        pool.sustained.delete(v);
        set!.delete(v);
        v.stop(at);
      },
    };
  }

  setSustain(on: boolean, at?: number) {
    this.sustain = on;
    if (!on) {
      for (const v of this.sustained) v.release(at);
      this.sustained.clear();
    }
  }

  allOff(at?: number) {
    for (const set of this.active.values()) for (const v of set) v.release(at);
    this.active.clear();
    this.held.clear();
    this.sustained.clear();
  }

  stopAll(at?: number) {
    for (const set of this.active.values()) for (const v of set) v.stop(at);
    this.active.clear();
    this.held.clear();
    this.sustained.clear();
  }
}

export function safeStop(node: AudioScheduledSourceNode, at: number) {
  try {
    node.stop(at);
  } catch {
    /* already stopped */
  }
}
