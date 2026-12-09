// AIR Synthesizer: presets, oscillators, filter, envelopes, LFO, effects,
// oscilloscope and keyboard.
import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeFx, type FxParams } from '../../audio/fx';
import type { Track } from '../../audio/project';
import { midiToName } from '../../audio/theory';
import { normalizeSynth, synthPreset, SYNTH_PRESETS, type SynthParams, type Wave } from '../../audio/voices/synth';
import { Button, IconButton, Knob, Segmented, Select } from '../../ui';
import { savePresetFile } from './instrumentIo';
import { Keyboard } from './Keyboard';
import { PIANO_KEYS, useComputerKeys, useKeyLabels } from './keys';
import { useOctaveCount } from './PianoStage';
import { getEngine, updateTrack, useActiveNotes } from './state';

const WAVES: { value: Wave; label: string }[] = [
  { value: 'sine', label: 'Sinus' },
  { value: 'triangle', label: 'Dreieck' },
  { value: 'sawtooth', label: 'Sägezahn' },
  { value: 'square', label: 'Rechteck' },
];

const pct = (v: number) => `${Math.round(v * 100)} %`;
const sec = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);

export function SynthStage({ track, focused, minimized }: { track: Track; focused: boolean; minimized: boolean }) {
  const params = track.patch.engine === 'synth' ? normalizeSynth(track.patch.params) : synthPreset('neonLead').params;
  const presetId = track.patch.engine === 'synth' ? track.patch.preset : 'neonLead';
  const fx = normalizeFx(track.fx);
  const wrap = useRef<HTMLDivElement>(null);
  const octaves = useOctaveCount(wrap, 1, 3);
  const [base, setBase] = useState(48);
  const active = useActiveNotes(track.id);
  const label = useKeyLabels();
  const held = useRef(new Map<string, () => void>());
  const play = (m: number, v: number) => getEngine()?.play(track.id, m, v) ?? (() => undefined);

  const setParams = (fn: (p: SynthParams) => SynthParams) => updateTrack(track.id, { patch: { engine: 'synth', preset: presetId, params: fn(params) } }, false);
  const setFx = (p: Partial<FxParams>) => updateTrack(track.id, { fx: { ...fx, ...p } }, false);

  const labels = useMemo(() => {
    const m = new Map<number, string>();
    for (const k of PIANO_KEYS) if (!m.has(base + k.offset)) m.set(base + k.offset, label(k.code));
    return m;
  }, [base, label]);

  useComputerKeys(
    focused,
    (code) => {
      const k = PIANO_KEYS.find((x) => x.code === code);
      if (k) {
        held.current.get(code)?.();
        held.current.set(code, play(base + k.offset, 0.8));
        return true;
      }
      if (code === 'Minus') {
        setBase((b) => Math.max(12, b - 12));
        return true;
      }
      if (code === 'Equal' || code === 'BracketRight') {
        setBase((b) => Math.min(96, b + 12));
        return true;
      }
      return false;
    },
    (code) => {
      held.current.get(code)?.();
      held.current.delete(code);
    },
  );

  const loadPreset = (id: string) => {
    const pr = synthPreset(id);
    updateTrack(track.id, { patch: { engine: 'synth', preset: id, params: pr.params }, fx: normalizeFx({ ...pr.fx }), name: pr.label });
  };

  return (
    <div className="mus-stage-inner">
      <div className="mus-controls">
        <Select<string>
          label="Preset"
          value={presetId}
          onChange={loadPreset}
          options={[...(SYNTH_PRESETS.some((p) => p.id === presetId) ? [] : [{ value: presetId, label: `${track.name} (eigener Klang)` }]), ...SYNTH_PRESETS.map((p) => ({ value: p.id, label: p.label }))]}
        />
        <div className="mus-ctl">
          <span className="ui-label">Eigener Klang</span>
          <Button icon="save" onClick={() => void savePresetFile(params, track.fx, track.name)} title="Klang und Effekte als .ipreset in /Projekte/Musik/Presets speichern">
            Als Preset speichern
          </Button>
        </div>
        <div className="mus-ctl">
          <span className="ui-label">Oktave</span>
          <div className="ui-row">
            <IconButton icon="minus" label="Oktave tiefer" onClick={() => setBase((b) => Math.max(12, b - 12))} />
            <b className="mus-num">{midiToName(base)}</b>
            <IconButton icon="plus" label="Oktave höher" onClick={() => setBase((b) => Math.min(96, b + 12))} />
          </div>
        </div>
        <Scope trackId={track.id} paused={minimized} color={track.color} />
      </div>
      <div className="mus-synth">
        <section>
          <h4>Oszillator 1</h4>
          <Segmented<Wave> value={params.osc1.wave} onChange={(w) => setParams((p) => ({ ...p, osc1: { ...p.osc1, wave: w } }))} options={WAVES} label="Wellenform 1" />
          <div className="mus-knobs">
            <Knob label="Pegel" value={params.osc1.level} onChange={(v) => setParams((p) => ({ ...p, osc1: { ...p.osc1, level: v } }))} format={pct} />
            <Knob label="Oktave" min={-2} max={2} value={params.osc1.octave} onChange={(v) => setParams((p) => ({ ...p, osc1: { ...p.osc1, octave: Math.round(v) } }))} format={(v) => String(Math.round(v))} defaultValue={0} />
            <Knob label="Verstimmung" min={-50} max={50} value={params.osc1.detune} onChange={(v) => setParams((p) => ({ ...p, osc1: { ...p.osc1, detune: v } }))} format={(v) => `${Math.round(v)} ct`} defaultValue={0} />
          </div>
        </section>
        <section>
          <h4>Oszillator 2</h4>
          <Segmented<Wave> value={params.osc2.wave} onChange={(w) => setParams((p) => ({ ...p, osc2: { ...p.osc2, wave: w } }))} options={WAVES} label="Wellenform 2" />
          <div className="mus-knobs">
            <Knob label="Pegel" value={params.osc2.level} onChange={(v) => setParams((p) => ({ ...p, osc2: { ...p.osc2, level: v } }))} format={pct} />
            <Knob label="Oktave" min={-2} max={2} value={params.osc2.octave} onChange={(v) => setParams((p) => ({ ...p, osc2: { ...p.osc2, octave: Math.round(v) } }))} format={(v) => String(Math.round(v))} defaultValue={0} />
            <Knob label="Verstimmung" min={-50} max={50} value={params.osc2.detune} onChange={(v) => setParams((p) => ({ ...p, osc2: { ...p.osc2, detune: v } }))} format={(v) => `${Math.round(v)} ct`} defaultValue={0} />
            <Knob label="Rauschen" max={0.6} value={params.noise} onChange={(v) => setParams((p) => ({ ...p, noise: v }))} format={pct} defaultValue={0} />
          </div>
        </section>
        <section>
          <h4>Filter</h4>
          <Segmented<SynthParams['filter']['type']>
            value={params.filter.type}
            onChange={(t) => setParams((p) => ({ ...p, filter: { ...p.filter, type: t } }))}
            options={[
              { value: 'lowpass', label: 'Tiefpass' },
              { value: 'highpass', label: 'Hochpass' },
              { value: 'bandpass', label: 'Bandpass' },
            ]}
            label="Filtertyp"
          />
          <div className="mus-knobs">
            <Knob label="Frequenz" min={40} max={12000} value={params.filter.cutoff} onChange={(v) => setParams((p) => ({ ...p, filter: { ...p.filter, cutoff: v } }))} format={hz} />
            <Knob label="Resonanz" min={0.1} max={18} value={params.filter.resonance} onChange={(v) => setParams((p) => ({ ...p, filter: { ...p.filter, resonance: v } }))} format={(v) => v.toFixed(1)} />
            <Knob label="Hüllkurve" min={0} max={5} value={params.filter.envAmount} onChange={(v) => setParams((p) => ({ ...p, filter: { ...p.filter, envAmount: v } }))} format={(v) => `${v.toFixed(1)} Okt`} />
            <Knob label="Tastatur" value={params.filter.keyTrack} onChange={(v) => setParams((p) => ({ ...p, filter: { ...p.filter, keyTrack: v } }))} format={pct} />
          </div>
        </section>
        <Envelope title="Filter-Hüllkurve" env={params.fenv} onChange={(e) => setParams((p) => ({ ...p, fenv: e }))} />
        <Envelope title="Lautstärke-Hüllkurve" env={params.amp} onChange={(e) => setParams((p) => ({ ...p, amp: e }))} />
        <section>
          <h4>LFO</h4>
          <Segmented<SynthParams['lfo']['target']>
            value={params.lfo.target}
            onChange={(t) => setParams((p) => ({ ...p, lfo: { ...p.lfo, target: t } }))}
            options={[
              { value: 'off', label: 'Aus' },
              { value: 'pitch', label: 'Tonhöhe' },
              { value: 'filter', label: 'Filter' },
              { value: 'amp', label: 'Lautst.' },
            ]}
            label="LFO-Ziel"
          />
          <div className="mus-knobs">
            <Knob label="Tempo" min={0.05} max={20} value={params.lfo.rate} onChange={(v) => setParams((p) => ({ ...p, lfo: { ...p.lfo, rate: v } }))} format={(v) => `${v.toFixed(2)} Hz`} />
            <Knob label="Stärke" value={params.lfo.depth} onChange={(v) => setParams((p) => ({ ...p, lfo: { ...p.lfo, depth: v } }))} format={pct} />
            <Knob label="Gleiten" max={0.6} value={params.glide} onChange={(v) => setParams((p) => ({ ...p, glide: v }))} format={sec} defaultValue={0} />
            <Knob label="Lautstärke" value={params.gain} onChange={(v) => setParams((p) => ({ ...p, gain: v }))} format={pct} />
          </div>
        </section>
        <FxSection fx={fx} onChange={setFx} />
      </div>
      <div className="mus-kb-wrap small" ref={wrap}>
        <Keyboard low={base} octaves={octaves} active={active} onNote={play} labels={labels} color={track.color} />
      </div>
    </div>
  );
}

function Envelope({ title, env, onChange }: { title: string; env: { a: number; d: number; s: number; r: number }; onChange: (e: { a: number; d: number; s: number; r: number }) => void }) {
  return (
    <section>
      <h4>{title}</h4>
      <div className="mus-knobs">
        <Knob label="Attack" min={0.001} max={3} value={env.a} onChange={(v) => onChange({ ...env, a: v })} format={sec} />
        <Knob label="Decay" min={0.01} max={4} value={env.d} onChange={(v) => onChange({ ...env, d: v })} format={sec} />
        <Knob label="Sustain" value={env.s} onChange={(v) => onChange({ ...env, s: v })} format={pct} />
        <Knob label="Release" min={0.01} max={5} value={env.r} onChange={(v) => onChange({ ...env, r: v })} format={sec} />
      </div>
    </section>
  );
}

export function FxSection({ fx, onChange }: { fx: FxParams; onChange: (p: Partial<FxParams>) => void }) {
  return (
    <section className="mus-fx">
      <h4>Effekte</h4>
      <div className="mus-knobs">
        <Knob label="Bässe" min={-12} max={12} value={fx.eqLow} onChange={(v) => onChange({ eqLow: v })} format={(v) => `${v.toFixed(1)} dB`} defaultValue={0} />
        <Knob label="Höhen" min={-12} max={12} value={fx.eqHigh} onChange={(v) => onChange({ eqHigh: v })} format={(v) => `${v.toFixed(1)} dB`} defaultValue={0} />
        <Knob label="Verzerrung" value={fx.drive} onChange={(v) => onChange({ drive: v })} format={pct} defaultValue={0} />
        <Knob label="Chorus" value={fx.chorus} onChange={(v) => onChange({ chorus: v })} format={pct} defaultValue={0} />
        <Knob label="Echo" max={0.8} value={fx.delayMix} onChange={(v) => onChange({ delayMix: v })} format={pct} defaultValue={0} />
        <Knob label="Echo-Zeit" min={0.04} max={1.2} value={fx.delayTime} onChange={(v) => onChange({ delayTime: v })} format={sec} />
        <Knob label="Rückkopplung" max={0.85} value={fx.delayFeedback} onChange={(v) => onChange({ delayFeedback: v })} format={pct} />
        <Knob label="Hall" value={fx.reverbMix} onChange={(v) => onChange({ reverbMix: v })} format={pct} defaultValue={0.12} />
        <Knob label="Raumgröße" min={0.4} max={6} value={fx.reverbSize} onChange={(v) => onChange({ reverbSize: v })} format={sec} />
      </div>
    </section>
  );
}

/** Oscilloscope of a track's output. */
export function Scope({ trackId, paused, color }: { trackId: string; paused: boolean; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const buf = new Float32Array(512);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = ref.current;
      const an = getEngine()?.channel(trackId)?.analyser;
      if (!c || !an) return;
      const g = c.getContext('2d')!;
      const w = (c.width = c.clientWidth * 2);
      const h = (c.height = c.clientHeight * 2);
      an.getFloatTimeDomainData(buf);
      // trigger on a rising zero crossing for a steady picture
      let start = 0;
      for (let i = 1; i < 256; i++) if (buf[i - 1] < 0 && buf[i] >= 0) {
        start = i;
        break;
      }
      g.clearRect(0, 0, w, h);
      g.strokeStyle = color;
      g.lineWidth = 3;
      g.shadowColor = color;
      g.shadowBlur = 12;
      g.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const y = h / 2 - buf[start + i] * h * 0.9;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [trackId, paused, color]);
  return <canvas ref={ref} className="mus-scope" aria-label="Oszilloskop" />;
}
