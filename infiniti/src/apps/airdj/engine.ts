// AIR DJ audio engine: two decks, three-band EQ, filter, per-deck FX
// (echo, hall, sweep), constant-power crossfader, master meter and a WAV
// recorder of the mix. All sound goes through INFINITI's master bus.
import { getAudioContext, getMasterInput, resumeAudio } from '../../core/audio';
import { createStore } from '../../core/store';
import { impulseResponse } from '../../audio/dsp';
import { beatLen, crossfadeGains, filterCutoffs, loopRange, syncPosition, toPcm16, wavHeader, wrapLoop, type Peaks } from './analysis';

export type DeckId = 'A' | 'B';
export const DECKS: DeckId[] = ['A', 'B'];
export const HOT_CUES = 4;
/** Longest mix recording (memory guard): 15 minutes. */
export const MAX_REC_SECONDS = 15 * 60;

export interface LoadedTrack {
  path: string;
  name: string;
  buffer: AudioBuffer;
  peaks: Peaks;
  bpm: number;
  firstBeat: number;
}

export interface FxState {
  echo: boolean;
  hall: boolean;
  sweep: boolean;
  /** 0..1 */
  amount: number;
}

export interface DeckState {
  id: DeckId;
  track: { path: string; name: string; duration: number; bpm: number; firstBeat: number } | null;
  loading: string | null;
  playing: boolean;
  cue: number;
  /** Playback rate (1 = original tempo). */
  rate: number;
  pitchRange: 8 | 16;
  loop: { start: number; end: number; beats: number } | null;
  hotCues: (number | null)[];
  fx: FxState;
  /** EQ gain in dB, -26 (kill) .. +6. */
  eq: { high: number; mid: number; low: number };
  /** -1 low-pass .. 0 off .. 1 high-pass */
  filter: number;
  /** Trim in dB. */
  gain: number;
  /** Channel fader 0..1 */
  volume: number;
}

export interface MixState {
  A: DeckState;
  B: DeckState;
  /** 0 = A, 1 = B */
  xfade: number;
  master: number;
  rec: { on: boolean; startedAt: number };
}

const newDeck = (id: DeckId): DeckState => ({
  id,
  track: null,
  loading: null,
  playing: false,
  cue: 0,
  rate: 1,
  pitchRange: 8,
  loop: null,
  hotCues: Array(HOT_CUES).fill(null),
  fx: { echo: false, hall: false, sweep: false, amount: 0.5 },
  eq: { high: 0, mid: 0, low: 0 },
  filter: 0,
  gain: 0,
  volume: 0.85,
});

const T = 0.012; // smoothing time constant for parameter changes

class DeckEngine {
  readonly id: DeckId;
  private ctx: AudioContext;
  private source: AudioBufferSourceNode | null = null;
  private srcGain: GainNode | null = null;
  private trim: GainNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private lp: BiquadFilterNode;
  private hp: BiquadFilterNode;
  private sweepF: BiquadFilterNode;
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;
  readonly fader: GainNode;
  readonly xf: GainNode;
  readonly analyser: AnalyserNode;
  private echoSend: GainNode;
  private echoDelay: DelayNode;
  private echoFb: GainNode;
  private echoTone: BiquadFilterNode;
  readonly hallSend: GainNode;
  track: LoadedTrack | null = null;
  private startedAt = 0;
  private startOffset = 0;
  private nudge = 1;
  private meterBuf: Float32Array<ArrayBuffer>;
  onEnded: (() => void) | null = null;

  constructor(ctx: AudioContext, id: DeckId, out: AudioNode) {
    this.ctx = ctx;
    this.id = id;
    this.trim = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 220;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1000;
    this.mid.Q.value = 0.8;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 3200;
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 20000;
    this.lp.Q.value = 0.9;
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 10;
    this.hp.Q.value = 0.9;
    this.sweepF = ctx.createBiquadFilter();
    this.sweepF.type = 'lowpass';
    this.sweepF.frequency.value = 20000;
    this.sweepF.Q.value = 0.7;
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = 0.5;
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth).connect(this.sweepF.frequency);
    this.lfo.start();
    this.fader = ctx.createGain();
    this.xf = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.meterBuf = new Float32Array(this.analyser.fftSize);
    this.trim.connect(this.low).connect(this.mid).connect(this.high).connect(this.lp).connect(this.hp).connect(this.sweepF).connect(this.fader).connect(this.xf).connect(out);
    this.fader.connect(this.analyser);
    // echo send (post fader, pre crossfader so it follows the channel)
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.echoDelay = ctx.createDelay(4);
    this.echoFb = ctx.createGain();
    this.echoTone = ctx.createBiquadFilter();
    this.echoTone.type = 'lowpass';
    this.echoTone.frequency.value = 3600;
    this.xf.connect(this.echoSend).connect(this.echoDelay).connect(this.echoTone).connect(this.echoFb).connect(this.echoDelay);
    this.echoTone.connect(out);
    this.hallSend = ctx.createGain();
    this.hallSend.gain.value = 0;
    this.xf.connect(this.hallSend);
  }

  get duration() {
    return this.track?.buffer.duration ?? 0;
  }

  /** Current playhead in track seconds. */
  position(st: DeckState): number {
    if (!this.track) return 0;
    if (!this.source) return Math.min(this.startOffset, this.duration);
    const p = this.startOffset + (this.ctx.currentTime - this.startedAt) * st.rate * this.nudge;
    return Math.min(this.duration, wrapLoop(p, st.loop));
  }

  /** Re-anchor the position before rate or loop changes. */
  private anchor(st: DeckState) {
    this.startOffset = this.position(st);
    this.startedAt = this.ctx.currentTime;
  }

  load(t: LoadedTrack) {
    this.stopSource();
    this.track = t;
    this.startOffset = 0;
  }

  unload() {
    this.stopSource();
    this.track = null;
    this.startOffset = 0;
  }

  play(st: DeckState) {
    if (!this.track) return;
    if (this.source) return;
    let offset = this.startOffset;
    if (offset >= this.duration - 0.01) offset = st.loop ? st.loop.start : 0;
    const src = this.ctx.createBufferSource();
    src.buffer = this.track.buffer;
    src.playbackRate.value = st.rate * this.nudge;
    if (st.loop) {
      src.loop = true;
      src.loopStart = st.loop.start;
      src.loopEnd = st.loop.end;
    }
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 0.006);
    src.connect(g).connect(this.trim);
    src.onended = () => {
      if (this.source !== src) return;
      this.source = null;
      this.srcGain = null;
      this.startOffset = this.duration;
      this.onEnded?.();
    };
    src.start(now, offset);
    this.source = src;
    this.srcGain = g;
    this.startOffset = offset;
    this.startedAt = now;
  }

  pause(st: DeckState) {
    if (!this.source) return;
    this.startOffset = this.position(st);
    this.stopSource();
  }

  private stopSource() {
    const src = this.source;
    const g = this.srcGain;
    this.source = null;
    this.srcGain = null;
    if (!src) return;
    src.onended = null;
    const now = this.ctx.currentTime;
    try {
      if (g) {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0, now + 0.006);
      }
      src.stop(now + 0.01);
    } catch {
      /* already stopped */
    }
    setTimeout(() => g?.disconnect(), 60);
  }

  seek(st: DeckState, t: number) {
    if (!this.track) return;
    const to = Math.max(0, Math.min(this.duration - 0.001, t));
    const wasPlaying = !!this.source;
    this.stopSource();
    this.startOffset = to;
    if (wasPlaying) this.play(st);
  }

  setRate(st: DeckState, rate: number) {
    this.anchor(st);
    if (this.source) this.source.playbackRate.setValueAtTime(rate * this.nudge, this.ctx.currentTime);
  }

  /** Temporary pitch bend (+-4 %) while a nudge button is held. */
  setNudge(st: DeckState, factor: number) {
    this.anchor(st);
    this.nudge = factor;
    if (this.source) this.source.playbackRate.setValueAtTime(st.rate * factor, this.ctx.currentTime);
  }

  /** Apply a new loop (or none) to the running source. `st` is the state before the change. */
  setLoop(st: DeckState, loop: { start: number; end: number } | null) {
    this.anchor(st);
    if (!this.source) return;
    if (loop) {
      this.source.loopStart = loop.start;
      this.source.loopEnd = loop.end;
      this.source.loop = true;
    } else this.source.loop = false;
  }

  get playing() {
    return !!this.source;
  }

  applyMix(st: DeckState) {
    const now = this.ctx.currentTime;
    const db = (v: number) => Math.pow(10, v / 20);
    this.trim.gain.setTargetAtTime(db(st.gain), now, T);
    this.low.gain.setTargetAtTime(st.eq.low, now, T);
    this.mid.gain.setTargetAtTime(st.eq.mid, now, T);
    this.high.gain.setTargetAtTime(st.eq.high, now, T);
    const f = filterCutoffs(st.filter);
    this.lp.frequency.setTargetAtTime(f.lp, now, T * 2);
    this.hp.frequency.setTargetAtTime(f.hp, now, T * 2);
    // perceptual fader curve
    this.fader.gain.setTargetAtTime(st.volume * st.volume, now, T);
    this.applyFx(st);
  }

  applyFx(st: DeckState) {
    const now = this.ctx.currentTime;
    const a = Math.max(0, Math.min(1, st.fx.amount));
    const bpm = (st.track?.bpm || 120) * st.rate;
    // echo: 3/4 beat, feedback grows with the amount
    this.echoDelay.delayTime.setTargetAtTime(Math.min(3.9, beatLen(bpm) * 0.75), now, 0.05);
    this.echoSend.gain.setTargetAtTime(st.fx.echo ? 0.25 + 0.55 * a : 0, now, T);
    this.echoFb.gain.setTargetAtTime(st.fx.echo ? 0.25 + 0.5 * a : 0, now, T);
    this.hallSend.gain.setTargetAtTime(st.fx.hall ? 0.15 + 0.85 * a : 0, now, T);
    // sweep: resonant low-pass moving once per 4 beats
    if (st.fx.sweep) {
      this.lfo.frequency.setTargetAtTime(bpm / 60 / 4, now, 0.05);
      this.sweepF.frequency.setTargetAtTime(2300, now, 0.05);
      this.lfoDepth.gain.setTargetAtTime(2100, now, 0.05);
      this.sweepF.Q.setTargetAtTime(1.5 + 9 * a, now, 0.05);
    } else {
      this.lfoDepth.gain.setTargetAtTime(0, now, 0.03);
      this.sweepF.frequency.setTargetAtTime(20000, now, 0.03);
      this.sweepF.Q.setTargetAtTime(0.7, now, 0.03);
    }
  }

  setXfadeGain(g: number) {
    this.xf.gain.setTargetAtTime(g, this.ctx.currentTime, T);
  }

  /** Peak level 0..1 after the channel fader. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let m = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs(this.meterBuf[i]);
      if (v > m) m = v;
    }
    return m;
  }

  dispose() {
    this.stopSource();
    try {
      this.lfo.stop();
    } catch {
      /* ignore */
    }
    for (const n of [this.trim, this.low, this.mid, this.high, this.lp, this.hp, this.sweepF, this.lfoDepth, this.fader, this.xf, this.analyser, this.echoSend, this.echoDelay, this.echoFb, this.echoTone, this.hallSend]) n.disconnect();
  }
}

/** The whole DJ setup. Create one per open AIR DJ window. */
export class DjEngine {
  readonly store = createStore<MixState>({ A: newDeck('A'), B: newDeck('B'), xfade: 0.5, master: 0.9, rec: { on: false, startedAt: 0 } });
  readonly ctx: AudioContext;
  private decks: Record<DeckId, DeckEngine>;
  private bus: GainNode;
  private masterGain: GainNode;
  private masterAnalyser: AnalyserNode;
  private hall: ConvolverNode;
  private hallOut: GainNode;
  private masterBuf: Float32Array<ArrayBuffer>;
  private recNode: ScriptProcessorNode | null = null;
  private recSink: GainNode | null = null;
  private recChunks: Int16Array[] = [];
  private recFrames = 0;
  onRecordLimit: (() => void) | null = null;

  constructor() {
    const ctx = getAudioContext();
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.9;
    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 1024;
    this.masterBuf = new Float32Array(this.masterAnalyser.fftSize);
    this.bus.connect(this.masterGain).connect(getMasterInput());
    this.masterGain.connect(this.masterAnalyser);
    this.hall = ctx.createConvolver();
    this.hall.buffer = impulseResponse(ctx, 2.8, 3, 0.55);
    this.hallOut = ctx.createGain();
    this.hallOut.gain.value = 0.8;
    this.hall.connect(this.hallOut).connect(this.bus);
    this.decks = { A: new DeckEngine(ctx, 'A', this.bus), B: new DeckEngine(ctx, 'B', this.bus) };
    for (const id of DECKS) {
      this.decks[id].hallSend.connect(this.hall);
      this.decks[id].onEnded = () => this.patch(id, { playing: false });
      this.decks[id].applyMix(this.store.get()[id]);
    }
    this.applyXfade();
  }

  deck(id: DeckId): DeckState {
    return this.store.get()[id];
  }

  private patch(id: DeckId, p: Partial<DeckState>) {
    this.store.set((s) => ({ [id]: { ...s[id], ...p } }) as Partial<MixState>);
  }

  position(id: DeckId): number {
    return this.decks[id].position(this.deck(id));
  }

  track(id: DeckId): LoadedTrack | null {
    return this.decks[id].track;
  }

  level(id: DeckId): number {
    return this.decks[id].level();
  }

  masterLevel(): number {
    this.masterAnalyser.getFloatTimeDomainData(this.masterBuf);
    let m = 0;
    for (let i = 0; i < this.masterBuf.length; i++) {
      const v = Math.abs(this.masterBuf[i]);
      if (v > m) m = v;
    }
    return m;
  }

  setLoading(id: DeckId, name: string | null) {
    this.patch(id, { loading: name });
  }

  load(id: DeckId, t: LoadedTrack, hotCues: (number | null)[] = []) {
    const d = this.decks[id];
    d.load(t);
    const cues = Array.from({ length: HOT_CUES }, (_, i) => (typeof hotCues[i] === 'number' && hotCues[i]! < t.buffer.duration ? hotCues[i] : null));
    this.patch(id, {
      track: { path: t.path, name: t.name, duration: t.buffer.duration, bpm: t.bpm, firstBeat: t.firstBeat },
      loading: null,
      playing: false,
      cue: t.firstBeat > 0 && t.firstBeat < 2 ? t.firstBeat : 0,
      loop: null,
      hotCues: cues,
    });
    d.seek(this.deck(id), this.deck(id).cue);
    d.applyFx(this.deck(id));
  }

  eject(id: DeckId) {
    this.decks[id].unload();
    this.patch(id, { track: null, playing: false, loop: null, hotCues: Array(HOT_CUES).fill(null), cue: 0 });
  }

  async togglePlay(id: DeckId) {
    if (this.deck(id).playing) this.pause(id);
    else await this.play(id);
  }

  async play(id: DeckId) {
    if (!this.deck(id).track) return;
    await resumeAudio();
    this.decks[id].play(this.deck(id));
    this.patch(id, { playing: this.decks[id].playing });
  }

  pause(id: DeckId) {
    this.decks[id].pause(this.deck(id));
    this.patch(id, { playing: false });
  }

  /**
   * CDJ-style cue: while playing, jump back to the cue point and stop;
   * while paused, set the cue point at the playhead.
   */
  cue(id: DeckId) {
    const st = this.deck(id);
    if (!st.track) return;
    if (st.playing) {
      this.decks[id].pause(st);
      this.decks[id].seek(this.deck(id), st.cue);
      this.patch(id, { playing: false });
    } else {
      const pos = this.position(id);
      if (Math.abs(pos - st.cue) < 0.02) return;
      this.patch(id, { cue: pos });
    }
  }

  seek(id: DeckId, t: number) {
    const st = this.deck(id);
    if (st.loop && (t < st.loop.start - 0.001 || t >= st.loop.end)) this.exitLoop(id);
    this.decks[id].seek(this.deck(id), t);
  }

  /** Jump by beats (negative = back). */
  beatJump(id: DeckId, beats: number) {
    const st = this.deck(id);
    if (!st.track) return;
    this.seek(id, this.position(id) + beats * beatLen(st.track.bpm || 120));
  }

  setRate(id: DeckId, rate: number) {
    const st = this.deck(id);
    const r = Math.max(1 - st.pitchRange / 100, Math.min(1 + st.pitchRange / 100, rate));
    this.decks[id].setRate(st, r);
    this.patch(id, { rate: r });
    this.decks[id].applyFx(this.deck(id));
  }

  setPitchRange(id: DeckId, range: 8 | 16) {
    this.patch(id, { pitchRange: range });
    this.setRate(id, this.deck(id).rate);
  }

  nudge(id: DeckId, dir: -1 | 0 | 1) {
    this.decks[id].setNudge(this.deck(id), 1 + dir * 0.04);
  }

  /**
   * Match tempo (and phase, if both decks play) to the other deck.
   * Returns a message for the UI or null on success.
   */
  sync(id: DeckId): string | null {
    const other: DeckId = id === 'A' ? 'B' : 'A';
    const me = this.deck(id);
    const m = this.deck(other);
    if (!me.track || !m.track) return 'Für Sync müssen beide Decks einen Track haben.';
    if (!me.track.bpm || !m.track.bpm) return 'Für diesen Track ist kein Tempo bekannt.';
    const target = (m.track.bpm * m.rate) / me.track.bpm;
    const need = Math.abs(target - 1) * 100;
    if (need > 16) return `Tempo-Unterschied zu groß (${need.toFixed(1)} %).`;
    if (need > me.pitchRange) this.patch(id, { pitchRange: 16 });
    this.setRate(id, target);
    if (me.playing && m.playing) {
      const pos = syncPosition(
        { pos: this.position(other), bpm: m.track.bpm, firstBeat: m.track.firstBeat },
        { pos: this.position(id), bpm: me.track.bpm, firstBeat: me.track.firstBeat },
      );
      this.decks[id].seek(this.deck(id), pos);
    }
    return null;
  }

  setLoop(id: DeckId, beats: number) {
    const st = this.deck(id);
    if (!st.track) return;
    if (st.loop?.beats === beats) {
      this.exitLoop(id);
      return;
    }
    const r = loopRange(this.position(id), st.track.bpm || 120, st.track.bpm ? st.track.firstBeat : 0, beats, st.track.duration);
    const loop = { ...r, beats };
    this.decks[id].setLoop(st, loop);
    this.patch(id, { loop });
    // a paused deck jumps to the loop start
    if (!st.playing) this.decks[id].seek(this.deck(id), loop.start);
  }

  exitLoop(id: DeckId) {
    const st = this.deck(id);
    if (!st.loop) return;
    this.decks[id].setLoop(st, null);
    this.patch(id, { loop: null });
  }

  /** Hot cue: jump to it (and play), or set it when empty. Returns the new cue list. */
  async hotCue(id: DeckId, i: number): Promise<(number | null)[]> {
    const st = this.deck(id);
    if (!st.track) return st.hotCues;
    const at = st.hotCues[i];
    if (at === null || at === undefined) {
      const cues = st.hotCues.slice();
      cues[i] = this.position(id);
      this.patch(id, { hotCues: cues });
      return cues;
    }
    this.seek(id, at);
    if (!this.deck(id).playing) await this.play(id);
    return st.hotCues;
  }

  clearHotCue(id: DeckId, i: number): (number | null)[] {
    const cues = this.deck(id).hotCues.slice();
    cues[i] = null;
    this.patch(id, { hotCues: cues });
    return cues;
  }

  mix(id: DeckId, p: Partial<Pick<DeckState, 'eq' | 'filter' | 'gain' | 'volume' | 'fx'>>) {
    this.patch(id, p);
    this.decks[id].applyMix(this.deck(id));
  }

  setXfade(x: number) {
    this.store.set({ xfade: Math.max(0, Math.min(1, x)) });
    this.applyXfade();
  }

  private applyXfade() {
    const [a, b] = crossfadeGains(this.store.get().xfade);
    this.decks.A.setXfadeGain(a);
    this.decks.B.setXfadeGain(b);
  }

  setMaster(v: number) {
    const m = Math.max(0, Math.min(1, v));
    this.store.set({ master: m });
    this.masterGain.gain.setTargetAtTime(m, this.ctx.currentTime, T);
  }

  /** Stop both decks (kill switch, window close). */
  stopAll() {
    for (const id of DECKS) if (this.deck(id).playing) this.pause(id);
  }

  // ---- recording --------------------------------------------------------

  get recording() {
    return !!this.recNode;
  }

  recordSeconds(): number {
    return this.recFrames / this.ctx.sampleRate;
  }

  startRecording() {
    if (this.recNode) return;
    const node = this.ctx.createScriptProcessor(4096, 2, 2);
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    this.recChunks = [];
    this.recFrames = 0;
    const maxFrames = MAX_REC_SECONDS * this.ctx.sampleRate;
    node.onaudioprocess = (e) => {
      if (this.recFrames >= maxFrames) return;
      const l = e.inputBuffer.getChannelData(0);
      const r = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : l;
      this.recChunks.push(toPcm16(l, r));
      this.recFrames += l.length;
      if (this.recFrames >= maxFrames) queueMicrotask(() => this.onRecordLimit?.());
    };
    this.masterGain.connect(node);
    node.connect(sink).connect(this.ctx.destination);
    this.recNode = node;
    this.recSink = sink;
    this.store.set({ rec: { on: true, startedAt: Date.now() } });
  }

  /** Stop recording and return the WAV (null if nothing was captured). */
  stopRecording(): Blob | null {
    const node = this.recNode;
    if (!node) return null;
    node.onaudioprocess = null;
    try {
      this.masterGain.disconnect(node);
    } catch {
      /* ignore */
    }
    node.disconnect();
    this.recSink?.disconnect();
    this.recNode = null;
    this.recSink = null;
    this.store.set({ rec: { on: false, startedAt: 0 } });
    const chunks = this.recChunks;
    this.recChunks = [];
    const bytes = chunks.reduce((n, c) => n + c.byteLength, 0);
    this.recFrames = 0;
    if (bytes < this.ctx.sampleRate * 4 * 0.25) return null;
    return new Blob([wavHeader(bytes, this.ctx.sampleRate, 2), ...chunks.map((c) => c.buffer as ArrayBuffer)], { type: 'audio/wav' });
  }

  dispose() {
    this.stopRecording();
    for (const id of DECKS) this.decks[id].dispose();
    this.hall.disconnect();
    this.hallOut.disconnect();
    this.bus.disconnect();
    this.masterGain.disconnect();
    this.masterAnalyser.disconnect();
  }
}
