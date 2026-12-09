// Effect chain and mixer channel. One chain per track:
// input -> EQ (low/high shelf) -> drive -> chorus -> (dry + delay + reverb) -> output
import { driveCurve, impulseResponse } from './dsp';

export interface FxParams {
  /** Low and high shelf gain in dB (-12..12). */
  eqLow: number;
  eqHigh: number;
  /** Distortion amount 0..1 (0 = off). */
  drive: number;
  /** Chorus mix 0..1. */
  chorus: number;
  delayMix: number;
  /** Delay time in seconds. */
  delayTime: number;
  delayFeedback: number;
  reverbMix: number;
  /** Reverb length in seconds. */
  reverbSize: number;
}

export const DEFAULT_FX: FxParams = {
  eqLow: 0,
  eqHigh: 0,
  drive: 0,
  chorus: 0,
  delayMix: 0,
  delayTime: 0.32,
  delayFeedback: 0.35,
  reverbMix: 0.12,
  reverbSize: 2.2,
};

export function normalizeFx(p: Partial<FxParams> | undefined): FxParams {
  const out = { ...DEFAULT_FX };
  if (p) for (const k of Object.keys(DEFAULT_FX) as (keyof FxParams)[]) if (typeof p[k] === 'number' && Number.isFinite(p[k])) out[k] = p[k] as number;
  return out;
}

export class FxChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private ctx: BaseAudioContext;
  private low: BiquadFilterNode;
  private high: BiquadFilterNode;
  private pre: GainNode;
  private shaper: WaveShaperNode;
  private post: GainNode;
  private chorusDry: GainNode;
  private chorusWet: GainNode;
  private chorusDelays: DelayNode[] = [];
  private lfos: OscillatorNode[] = [];
  private delay: DelayNode;
  private feedback: GainNode;
  private delayTone: BiquadFilterNode;
  private delayWet: GainNode;
  private convolver: ConvolverNode;
  private reverbWet: GainNode;
  private params: FxParams;

  constructor(ctx: BaseAudioContext, params: Partial<FxParams> = {}) {
    this.ctx = ctx;
    this.params = normalizeFx(params);
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 220;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 4200;
    this.pre = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';
    this.post = ctx.createGain();
    this.input.connect(this.low).connect(this.high).connect(this.pre).connect(this.shaper).connect(this.post);

    // chorus: two modulated short delays
    const chorusOut = ctx.createGain();
    this.chorusDry = ctx.createGain();
    this.chorusWet = ctx.createGain();
    this.post.connect(this.chorusDry).connect(chorusOut);
    [0.017, 0.023].forEach((base, i) => {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = base;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = i ? 0.43 : 0.29;
      const depth = ctx.createGain();
      depth.gain.value = 0.0028;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start();
      this.lfos.push(lfo);
      this.chorusDelays.push(d);
      this.post.connect(d).connect(this.chorusWet);
    });
    this.chorusWet.connect(chorusOut);

    chorusOut.connect(this.output);

    // feedback delay with darker repeats
    this.delay = ctx.createDelay(2);
    this.feedback = ctx.createGain();
    this.delayTone = ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayTone.frequency.value = 3800;
    this.delayWet = ctx.createGain();
    chorusOut.connect(this.delay);
    this.delay.connect(this.delayTone);
    this.delayTone.connect(this.feedback).connect(this.delay);
    this.delayTone.connect(this.delayWet).connect(this.output);

    // convolution reverb
    this.convolver = ctx.createConvolver();
    this.reverbWet = ctx.createGain();
    chorusOut.connect(this.convolver).connect(this.reverbWet).connect(this.output);

    this.apply(true);
  }

  get value(): FxParams {
    return { ...this.params };
  }

  set(p: Partial<FxParams>) {
    const prevSize = this.params.reverbSize;
    const prevDrive = this.params.drive;
    this.params = normalizeFx({ ...this.params, ...p });
    this.apply(false, prevSize !== this.params.reverbSize, prevDrive !== this.params.drive);
  }

  private apply(initial: boolean, sizeChanged = false, driveChanged = false) {
    const p = this.params;
    const t = this.ctx.currentTime;
    const set = (param: AudioParam, v: number) => (initial ? (param.value = v) : param.setTargetAtTime(v, t, 0.02));
    set(this.low.gain, p.eqLow);
    set(this.high.gain, p.eqHigh);
    if (initial || driveChanged) {
      this.shaper.curve = p.drive > 0.001 ? driveCurve(p.drive) : null;
      set(this.pre.gain, 1 + p.drive * 2);
      set(this.post.gain, p.drive > 0.001 ? 0.75 / (1 + p.drive * 1.2) : 1);
    }
    set(this.chorusDry.gain, 1 - p.chorus * 0.45);
    set(this.chorusWet.gain, p.chorus * 0.7);
    set(this.delay.delayTime, Math.min(1.9, Math.max(0.02, p.delayTime)));
    set(this.feedback.gain, Math.min(0.85, Math.max(0, p.delayFeedback)));
    set(this.delayWet.gain, p.delayMix);
    if (initial || sizeChanged) this.convolver.buffer = impulseResponse(this.ctx, Math.min(6, Math.max(0.3, p.reverbSize)));
    set(this.reverbWet.gain, p.reverbMix * 0.9);
  }

  dispose() {
    for (const l of this.lfos) {
      try {
        l.stop();
      } catch {
        /* already stopped */
      }
    }
    this.input.disconnect();
    this.output.disconnect();
  }
}

/** A mixer channel: instrument -> FX -> volume -> pan -> meter -> destination. */
export class Channel {
  readonly input: GainNode;
  readonly fx: FxChain;
  readonly analyser: AnalyserNode;
  private vol: GainNode;
  private pan: StereoPannerNode;
  private ctx: BaseAudioContext;
  private volume = 0.8;
  private audible = true;

  constructor(ctx: BaseAudioContext, dest: AudioNode, fx?: Partial<FxParams>) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.fx = new FxChain(ctx, fx);
    this.vol = ctx.createGain();
    this.pan = ctx.createStereoPanner();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.input.connect(this.fx.input);
    this.fx.output.connect(this.vol).connect(this.pan).connect(dest);
    this.pan.connect(this.analyser);
  }

  setVolume(v: number) {
    this.volume = v;
    this.update();
  }

  setPan(p: number) {
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, p)), this.ctx.currentTime, 0.02);
  }

  setAudible(on: boolean) {
    this.audible = on;
    this.update();
  }

  private update() {
    this.vol.gain.setTargetAtTime(this.audible ? this.volume : 0, this.ctx.currentTime, 0.015);
  }

  /** Peak level 0..1 of the last analyser block. */
  level(buf?: Float32Array<ArrayBuffer>): number {
    const b = buf ?? new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(b);
    let peak = 0;
    for (let i = 0; i < b.length; i++) peak = Math.max(peak, Math.abs(b[i]));
    return peak;
  }

  dispose() {
    this.fx.dispose();
    this.input.disconnect();
    this.vol.disconnect();
    this.pan.disconnect();
  }
}
