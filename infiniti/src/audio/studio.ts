// Live studio engine: one mixer channel and instrument per track, live
// playing, a lookahead transport (play, loop, metronome, count-in) and note
// recording with output-latency compensation.
import { audioLatencyMs, getAudioContext, getMasterInput } from '../core/audio';
import { Channel } from './fx';
import { CustomInstrument } from './custom';
import { createInstrument } from './instruments';
import { audibleTracks, nid, type MusicProject, type NoteEv, type Track } from './project';
import { SynthInstrument } from './voices/synth';
import type { Instrument, VoiceHandle } from './voices/types';
import { resumeAudio } from '../core/activation';

interface Slot {
  channel: Channel;
  inst: Instrument;
  patchKey: string;
  fx: Track['fx'] | null;
  volume: number;
  pan: number;
}

export interface TransportState {
  playing: boolean;
  recording: boolean;
  countIn: boolean;
  metronome: boolean;
  recordTrack: string | null;
}

const LOOKAHEAD = 0.12;
const TICK_MS = 25;

export class StudioEngine {
  readonly ctx: AudioContext;
  private master: AudioNode;
  private slots = new Map<string, Slot>();
  private project: MusicProject;
  private audible = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private segments: { time: number; beat: number }[] = [];
  private schedTime = 0;
  private schedBeat = 0;
  private recordFrom = 0;
  private scheduled: { h: VoiceHandle; end: number }[] = [];
  private pending = new Map<string, { trackId: string; m: number; v: number; t: number }>();
  private listeners = new Set<() => void>();
  private noteListeners = new Set<(trackId: string, n: NoteEv) => void>();
  private playListeners = new Set<(trackId: string, m: number, v: number, on: boolean) => void>();
  private clickGain: GainNode;
  state: TransportState = { playing: false, recording: false, countIn: false, metronome: true, recordTrack: null };
  metronomeVolume = 0.6;
  /** Playhead (beats) used when the transport starts. */
  cursor = 0;

  constructor(project: MusicProject) {
    this.ctx = getAudioContext();
    this.master = getMasterInput();
    this.clickGain = this.ctx.createGain();
    this.clickGain.connect(this.master);
    this.project = project;
    this.sync(project);
  }

  // ------------------------------------------------------------ tracks

  private patchKey(t: Track) {
    return JSON.stringify(t.patch);
  }

  /** Bring channels and instruments in line with the project (cheap when unchanged). */
  sync(p: MusicProject) {
    this.project = p;
    const seen = new Set<string>();
    for (const t of p.tracks) {
      seen.add(t.id);
      let s = this.slots.get(t.id);
      const key = this.patchKey(t);
      if (!s) {
        const channel = new Channel(this.ctx, this.master, t.fx);
        s = { channel, inst: createInstrument(this.ctx, channel.input, t.patch), patchKey: key, fx: t.fx, volume: NaN, pan: NaN };
        this.slots.set(t.id, s);
      } else if (s.patchKey !== key && t.patch.engine === 'synth' && s.inst instanceof SynthInstrument) {
        // knob changes: update the running synth instead of rebuilding it
        s.inst.set(t.patch.params);
        s.patchKey = key;
      } else if (s.patchKey !== key && t.patch.engine === 'custom' && s.inst instanceof CustomInstrument) {
        // editor changes: update elements in place
        s.inst.set(t.patch.def);
        s.patchKey = key;
      } else if (s.patchKey !== key) {
        s.inst.dispose();
        s.inst = createInstrument(this.ctx, s.channel.input, t.patch);
        s.patchKey = key;
      }
      if (s.fx !== t.fx) {
        s.channel.fx.set(t.fx);
        s.fx = t.fx;
      }
      if (s.volume !== t.volume) {
        s.channel.setVolume(t.volume);
        s.volume = t.volume;
      }
      if (s.pan !== t.pan) {
        s.channel.setPan(t.pan);
        s.pan = t.pan;
      }
    }
    for (const [id, s] of this.slots) {
      if (!seen.has(id)) {
        s.inst.dispose();
        s.channel.dispose();
        this.slots.delete(id);
      }
    }
    this.audible = audibleTracks(p);
    for (const [id, s] of this.slots) s.channel.setAudible(this.audible.has(id));
  }

  instrument(trackId: string): Instrument | null {
    return this.slots.get(trackId)?.inst ?? null;
  }

  channel(trackId: string): Channel | null {
    return this.slots.get(trackId)?.channel ?? null;
  }

  // ------------------------------------------------------------ events

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Recorded notes are delivered here; the app adds them to the project. */
  onRecordedNote(fn: (trackId: string, n: NoteEv) => void): () => void {
    this.noteListeners.add(fn);
    return () => this.noteListeners.delete(fn);
  }

  /** Every note the transport or the player starts or stops (for visuals). */
  onPlayed(fn: (trackId: string, m: number, v: number, on: boolean) => void): () => void {
    this.playListeners.add(fn);
    return () => this.playListeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private emitPlayed(trackId: string, m: number, v: number, on: boolean) {
    for (const fn of this.playListeners) fn(trackId, m, v, on);
  }

  // ------------------------------------------------------------ live playing

  /** Play a note on a track now; returns the release function. Records when armed. */
  play(trackId: string, midi: number, velocity: number): () => void {
    const inst = this.instrument(trackId);
    if (!inst) return () => undefined;
    if (this.ctx.state !== 'running') void resumeAudio(this.ctx);
    const h = inst.noteOn(midi, velocity);
    const end = this.capture(trackId, midi, velocity);
    this.emitPlayed(trackId, midi, velocity, true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      h.release();
      end();
      this.emitPlayed(trackId, midi, velocity, false);
    };
  }

  /**
   * Record a note that the caller plays itself (strums, drum hits). Returns
   * the function that ends the note. Does nothing unless recording.
   */
  capture(trackId: string, midi: number, velocity: number): () => void {
    if (!this.state.recording || this.state.recordTrack !== trackId) return () => undefined;
    const beat = this.beatAt(this.ctx.currentTime - audioLatencyMs() / 1000);
    if (beat < this.recordFrom - 0.05) return () => undefined;
    const key = nid('p');
    this.pending.set(key, { trackId, m: midi, v: velocity, t: Math.max(this.recordFrom, beat) });
    return () => {
      const p = this.pending.get(key);
      if (!p) return;
      this.pending.delete(key);
      this.finishNote(p, this.beatAt(this.ctx.currentTime - audioLatencyMs() / 1000));
    };
  }

  private finishNote(p: { trackId: string; m: number; v: number; t: number }, endBeat: number) {
    let d = endBeat - p.t;
    const loop = this.project.loop;
    if (d < 0 && loop.on) d = loop.end - p.t;
    d = Math.max(0.06, Math.min(64, d));
    const n: NoteEv = { id: nid(), t: Math.round(p.t * 1000) / 1000, d: Math.round(d * 1000) / 1000, m: p.m, v: Math.round(p.v * 100) / 100 };
    for (const fn of this.noteListeners) fn(p.trackId, n);
  }

  setSustain(trackId: string, on: boolean) {
    this.instrument(trackId)?.setSustain?.(on);
  }

  // ------------------------------------------------------------ transport

  get bpm() {
    return this.project.bpm;
  }

  private spb() {
    return 60 / this.project.bpm;
  }

  /** Beat position at a context time (follows loop jumps). */
  beatAt(time: number): number {
    if (!this.state.playing) return this.cursor;
    let seg = this.segments[0];
    for (const s of this.segments) if (s.time <= time) seg = s;
    if (!seg) return this.cursor;
    return seg.beat + (time - seg.time) / this.spb();
  }

  position(): number {
    return this.beatAt(this.ctx.currentTime - (this.state.playing ? audioLatencyMs() / 1000 : 0));
  }

  async start(opts: { record?: boolean; trackId?: string; countIn?: boolean } = {}) {
    if (!(await resumeAudio(this.ctx))) return;
    if (this.state.playing) this.stop();
    const countBeats = opts.record && opts.countIn ? this.project.beatsPerBar : 0;
    const startBeat = this.cursor - countBeats;
    const t0 = this.ctx.currentTime + 0.06;
    this.segments = [{ time: t0, beat: startBeat }];
    this.schedTime = t0;
    this.schedBeat = startBeat;
    this.recordFrom = this.cursor;
    this.state = {
      ...this.state,
      playing: true,
      recording: !!opts.record,
      countIn: countBeats > 0,
      recordTrack: opts.record ? (opts.trackId ?? this.state.recordTrack) : this.state.recordTrack,
    };
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.emit();
  }

  stop() {
    if (!this.state.playing) return;
    const now = this.ctx.currentTime;
    const pos = this.beatAt(now);
    // close notes still held while recording
    for (const p of this.pending.values()) this.finishNote(p, pos);
    this.pending.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const s of this.scheduled) if (s.end > now) s.h.stop(now);
    this.scheduled = [];
    for (const slot of this.slots.values()) slot.inst.allOff(now);
    this.state = { ...this.state, playing: false, recording: false, countIn: false };
    this.segments = [];
    this.emit();
  }

  /** Stop and return the playhead to the beginning (second press of stop). */
  rewind() {
    this.stop();
    this.cursor = this.project.loop.on ? this.project.loop.start : 0;
    this.emit();
  }

  setCursor(beat: number) {
    const wasPlaying = this.state.playing;
    const rec = this.state.recording;
    if (wasPlaying) this.stop();
    this.cursor = Math.max(0, beat);
    if (wasPlaying && !rec) void this.start();
    this.emit();
  }

  setMetronome(on: boolean) {
    this.state = { ...this.state, metronome: on };
    this.emit();
  }

  setRecordTrack(id: string | null) {
    this.state = { ...this.state, recordTrack: id };
    this.emit();
  }

  /** Tempo change keeps the playhead where it is. */
  retime() {
    if (!this.state.playing) return;
    const now = this.ctx.currentTime;
    const b = this.beatAt(now);
    this.segments = [{ time: now, beat: b }];
  }

  private tick() {
    const now = this.ctx.currentTime;
    const horizon = now + LOOKAHEAD;
    const loop = this.project.loop;
    let guard = 0;
    while (this.schedTime < horizon && guard++ < 64) {
      const spb = this.spb();
      const b0 = this.schedBeat;
      let b1 = b0 + (horizon - this.schedTime) / spb;
      let wrap = false;
      if (loop.on && loop.end > loop.start && b0 < loop.end && b1 >= loop.end) {
        b1 = loop.end;
        wrap = true;
      }
      this.scheduleRange(b0, b1, this.schedTime);
      const t1 = this.schedTime + (b1 - b0) * spb;
      if (wrap) {
        this.schedBeat = loop.start;
        this.schedTime = t1;
        this.segments.push({ time: t1, beat: loop.start });
        // the count-in ends with the first loop; keep only recent segments
        if (this.segments.length > 8) this.segments = this.segments.slice(-4);
      } else {
        this.schedBeat = b1;
        this.schedTime = t1;
      }
    }
    if (this.state.countIn && this.beatAt(now) >= this.recordFrom) {
      this.state = { ...this.state, countIn: false };
      this.emit();
    }
    // forget finished voices
    if (this.scheduled.length > 256) this.scheduled = this.scheduled.filter((s) => s.end > now);
  }

  private scheduleRange(b0: number, b1: number, t0: number) {
    const spb = this.spb();
    for (const t of this.project.tracks) {
      if (!this.audible.has(t.id)) continue;
      const inst = this.slots.get(t.id)?.inst;
      if (!inst) continue;
      for (const n of t.notes) {
        if (n.t < b0 || n.t >= b1) continue;
        const when = t0 + (n.t - b0) * spb;
        const h = inst.noteOn(n.m, n.v, when);
        const end = when + n.d * spb;
        h.release(end);
        this.scheduled.push({ h, end: end + inst.tail });
        const delay = Math.max(0, (when - this.ctx.currentTime) * 1000);
        const trackId = t.id;
        setTimeout(() => this.emitPlayed(trackId, n.m, n.v, true), delay);
        setTimeout(() => this.emitPlayed(trackId, n.m, n.v, false), delay + n.d * spb * 1000);
      }
    }
    if (this.state.metronome || this.state.countIn) {
      const bpb = this.project.beatsPerBar;
      for (let k = Math.ceil(b0 - 1e-9); k < b1; k++) {
        const counting = k < this.recordFrom && this.state.recording;
        if (!this.state.metronome && !counting) continue;
        const when = t0 + (k - b0) * spb;
        this.click(when, ((k % bpb) + bpb) % bpb === 0, counting);
      }
    }
  }

  private click(when: number, accent: boolean, countIn: boolean) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = accent ? 1760 : 1175;
    const g = ctx.createGain();
    const peak = this.metronomeVolume * (accent ? 0.5 : 0.32) * (countIn ? 1.2 : 1);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.001);
    g.gain.setTargetAtTime(0, when + 0.001, 0.012);
    o.connect(g).connect(this.clickGain);
    o.start(when);
    o.stop(when + 0.08);
  }

  /** Stop everything immediately (kill switch, window close). */
  panic() {
    this.stop();
    for (const slot of this.slots.values()) slot.inst.allOff();
  }

  dispose() {
    this.panic();
    for (const s of this.slots.values()) {
      s.inst.dispose();
      s.channel.dispose();
    }
    this.slots.clear();
    this.clickGain.disconnect();
    this.listeners.clear();
    this.noteListeners.clear();
    this.playListeners.clear();
  }
}
