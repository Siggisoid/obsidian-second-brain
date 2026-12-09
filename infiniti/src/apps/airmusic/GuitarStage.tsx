// AIR Guitar: chord palette, fretboard diagram, strummable strings with
// visible vibration. Swipe across the strings (mouse, touch or hand), click a
// single string, or use the keyboard.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tuningNotes } from '../../audio/instruments';
import type { Track } from '../../audio/project';
import { guitarVoicing, midiToName, parseChord, TUNINGS, voicingNotes, type Chord } from '../../audio/theory';
import { GUITAR_TYPES, type GuitarInstrument, type GuitarType } from '../../audio/voices/guitar';
import { Button, Select, Slider } from '../../ui';
import { crossedStrings, speedToVelocity } from './air';
import { CHORD_KEYS, STRING_KEYS, useComputerKeys, useKeyLabels } from './keys';
import { getEngine, updateTrack } from './state';
import { resumeAudio } from '../../core/activation';

export const GUITAR_CHORDS = ['C', 'G', 'Am', 'F', 'D', 'Em', 'E', 'A', 'Dm'];

export interface GuitarApi {
  strum(dir: 'down' | 'up', velocity: number): void;
  pluck(index: number, velocity: number): void;
  stringYs(): number[];
  canvas(): HTMLCanvasElement | null;
}

export function useGuitar(track: Track) {
  const patch = track.patch.engine === 'guitar' ? track.patch : { engine: 'guitar' as const, type: 'acoustic' as GuitarType, tuning: 'standard', capo: 0 };
  const tuning = tuningNotes(patch);
  const [chordName, setChordName] = useState('C');
  const chord: Chord | null = parseChord(chordName);
  const frets = useMemo(() => (chord ? guitarVoicing(chord, tuning, patch.capo) : tuning.map(() => 0)), [chord?.name, tuning.join(','), patch.capo]); // eslint-disable-line react-hooks/exhaustive-deps
  return { patch, tuning, chordName, setChordName, chord, frets };
}

export function GuitarStage({ track, focused, onApi }: { track: Track; focused: boolean; onApi?: (api: GuitarApi | null) => void }) {
  const { patch, tuning, chordName, setChordName, chord, frets } = useGuitar(track);
  const [spread, setSpread] = useState(14);
  const [custom, setCustom] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const amps = useRef<number[]>([]);
  const captures = useRef<(() => void)[]>([]);
  const label = useKeyLabels();
  const n = tuning.length;

  const inst = () => getEngine()?.instrument(track.id) as GuitarInstrument | null;

  const excite = (i: number, v: number) => {
    amps.current[i] = Math.min(1, (amps.current[i] ?? 0) * 0.3 + v);
    kick();
  };

  const capture = (i: number, midi: number, v: number) => {
    captures.current[i]?.();
    captures.current[i] = getEngine()?.capture(track.id, midi, v) ?? (() => undefined);
  };

  const pluck = useCallback(
    (i: number, v: number) => {
      const g = inst();
      if (!g || i < 0 || i >= n) return;
      const f = frets[i] ?? 0;
      const midi = g.pluckString(i, f, v);
      if (midi !== null) capture(i, midi, v);
      excite(i, v);
    },
    [frets, n], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const strum = useCallback(
    (dir: 'down' | 'up', v: number) => {
      const g = inst();
      if (!g) return;
      const ctx = getEngine()?.ctx;
      if (ctx) void resumeAudio(ctx);
      const order = frets.map((_, i) => i);
      if (dir === 'up') order.reverse();
      g.strum(frets, dir, v, spread / 1000);
      const notes = voicingNotes(frets, tuning, patch.capo);
      order.forEach((i, k) => {
        const m = notes[i];
        if (m === null) return;
        setTimeout(() => excite(i, v * 0.9), k * spread);
        capture(i, m, v);
      });
    },
    [frets, spread, tuning.join(','), patch.capo], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const stringYs = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return [];
    const r = c.getBoundingClientRect();
    return Array.from({ length: n }, (_, i) => r.top + r.height * ((i + 1) / (n + 1)));
  }, [n]);

  useEffect(() => {
    onApi?.({ strum, pluck, stringYs, canvas: () => canvasRef.current });
    return () => onApi?.(null);
  }, [strum, pluck, stringYs, onApi]);

  // end recorded notes when the track changes or the stage closes
  useEffect(() => () => captures.current.forEach((c) => c?.()), [track.id]);

  // ---- drawing (only while strings vibrate)
  const raf = useRef(0);
  const draw = useCallback(() => {
    raf.current = 0;
    const c = canvasRef.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const t = performance.now() / 1000;
    let moving = false;
    const styles = getComputedStyle(c);
    const accent = styles.getPropertyValue('--accent').trim() || '#4f8cff';
    for (let i = 0; i < n; i++) {
      const y = h * ((i + 1) / (n + 1));
      const a = amps.current[i] ?? 0;
      const thick = 1 + ((n - 1 - i) / Math.max(1, n - 1)) * 3.2;
      g.lineWidth = thick;
      g.strokeStyle = a > 0.02 ? accent : 'rgba(200,210,240,.55)';
      g.shadowColor = accent;
      g.shadowBlur = a * 18;
      g.beginPath();
      const freq = 3 + i * 0.7;
      for (let x = 0; x <= w; x += 6) {
        const env = Math.sin((Math.PI * x) / w);
        const dy = a * 10 * env * Math.sin(t * 60 * (1 + i * 0.12) + x * 0.002) * Math.sin(t * freq);
        if (x === 0) g.moveTo(x, y + dy);
        else g.lineTo(x, y + dy);
      }
      g.stroke();
      g.shadowBlur = 0;
      if (a > 0.004) {
        amps.current[i] = a * 0.94;
        moving = true;
      } else amps.current[i] = 0;
      g.fillStyle = 'rgba(200,210,240,.7)';
      g.font = '12px var(--font-mono, monospace)';
      const note = voicingNotes(frets, tuning, patch.capo)[i];
      g.fillText(note === null ? 'x' : midiToName(note), 8, y - 6);
    }
    if (moving) raf.current = requestAnimationFrame(draw);
  }, [n, frets, tuning, patch.capo]);
  const kick = () => {
    if (!raf.current) raf.current = requestAnimationFrame(draw);
  };
  useEffect(() => {
    kick();
    const ro = new ResizeObserver(() => kick());
    if (canvasRef.current) ro.observe(canvasRef.current);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [draw]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- pointer strumming
  const last = useRef(new Map<number, { y: number; t: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button > 0) return;
    e.preventDefault();
    last.current.set(e.pointerId, { y: e.clientY, t: performance.now() });
    // a tap directly on a string plucks it
    const ys = stringYs();
    const near = ys.findIndex((y) => Math.abs(y - e.clientY) < 9);
    if (near >= 0) pluck(near, 0.7);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = last.current.get(e.pointerId);
    if (!prev) return;
    const now = performance.now();
    const hits = crossedStrings(prev.y, e.clientY, stringYs());
    const speed = ((e.clientY - prev.y) / Math.max(1, now - prev.t)) * 1000;
    for (const h of hits) pluck(h.index, speedToVelocity(speed));
    last.current.set(e.pointerId, { y: e.clientY, t: now });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    last.current.delete(e.pointerId);
  };

  useComputerKeys(
    focused,
    (code) => {
      const ci = CHORD_KEYS.indexOf(code);
      if (ci >= 0 && ci < GUITAR_CHORDS.length) {
        setChordName(GUITAR_CHORDS[ci]);
        return true;
      }
      const si = STRING_KEYS.indexOf(code);
      if (si >= 0 && si < n) {
        pluck(si, 0.75);
        return true;
      }
      if (code === 'ArrowDown') {
        strum('down', 0.8);
        return true;
      }
      if (code === 'ArrowUp') {
        strum('up', 0.7);
        return true;
      }
      return false;
    },
    () => undefined,
  );

  const setPatch = (p: Partial<{ type: GuitarType; tuning: string; capo: number }>) => {
    const next = { ...patch, ...p };
    if (p.type) {
      next.tuning = p.type === 'bass' ? 'bass' : next.tuning.startsWith('bass') ? 'standard' : next.tuning;
    }
    updateTrack(track.id, { patch: next, name: p.type ? (GUITAR_TYPES.find((g) => g.id === p.type)?.label ?? track.name) : track.name });
  };

  const tuningOptions = Object.entries(TUNINGS)
    .filter(([k]) => (patch.type === 'bass') === k.startsWith('bass'))
    .map(([k, v]) => ({ value: k, label: v.label }));

  return (
    <div className="mus-stage-inner">
      <div className="mus-controls">
        <Select<GuitarType> label="Gitarre" value={patch.type} onChange={(v) => setPatch({ type: v })} options={GUITAR_TYPES.map((g) => ({ value: g.id, label: g.label }))} />
        <Select<string> label="Stimmung" value={patch.tuning} onChange={(v) => setPatch({ tuning: v })} options={tuningOptions} />
        <Select<string> label="Kapodaster" value={String(patch.capo)} onChange={(v) => setPatch({ capo: Number(v) })} options={Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: i ? `Bund ${i}` : 'ohne' }))} />
        <div className="mus-ctl mus-ctl-wide">
          <Slider label="Anschlag-Tempo" min={2} max={45} step={1} value={spread} onChange={setSpread} format={(v) => `${v} ms pro Saite`} />
        </div>
      </div>
      <div className="mus-guitar-top">
        <div className="mus-chords" aria-label="Akkorde">
          {GUITAR_CHORDS.map((c, i) => (
            <button key={c} type="button" className={`mus-chord ${chordName === c ? 'on' : ''}`} onClick={() => setChordName(c)}>
              {c}
              <small>{label(CHORD_KEYS[i])}</small>
            </button>
          ))}
          <input
            className="ui-input mus-chord-input"
            placeholder="Eigener Akkord"
            value={custom}
            aria-invalid={custom.trim() !== '' && !parseChord(custom)}
            onChange={(e) => {
              setCustom(e.target.value);
              if (parseChord(e.target.value)) setChordName(e.target.value);
            }}
          />
        </div>
        <FretDiagram frets={frets} tuning={tuning} name={chord?.name ?? chordName} />
      </div>
      <div className="mus-strings" data-hand-mode="raw">
        <canvas ref={canvasRef} className="mus-strings-canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} aria-label="Saiten: darüber wischen zum Anschlagen" />
        <div className="mus-strum-btns">
          <Button icon="chevronDown" onClick={() => strum('down', 0.85)} title="Abschlag (Pfeil runter)">
            Abschlag
          </Button>
          <Button icon="chevronUp" onClick={() => strum('up', 0.7)} title="Aufschlag (Pfeil hoch)">
            Aufschlag
          </Button>
        </div>
      </div>
      <p className="mus-hint">
        Über die Saiten wischen schlägt an (nach unten: Abschlag). Tasten 1 bis 9 wählen Akkorde, Pfeil runter/hoch schlägt an, {STRING_KEYS.slice(0, n).map(label).join(' ')} zupfen einzelne Saiten.
      </p>
    </div>
  );
}

export function FretDiagram({ frets, tuning, name }: { frets: (number | null)[]; tuning: number[]; name: string }) {
  const n = tuning.length;
  const w = 26 + (n - 1) * 18;
  return (
    <figure className="mus-fret">
      <svg viewBox={`0 0 ${w + 14} 120`} width={w + 14} height={120} aria-label={`Griffbild ${name}`}>
        {Array.from({ length: n }, (_, i) => (
          <line key={i} x1={20 + i * 18} x2={20 + i * 18} y1={24} y2={112} stroke="currentColor" strokeOpacity={0.6} strokeWidth={1 + ((n - 1 - i) / Math.max(1, n - 1)) * 1.4} />
        ))}
        {Array.from({ length: 5 }, (_, f) => (
          <line key={f} x1={20} x2={20 + (n - 1) * 18} y1={24 + f * 22} y2={24 + f * 22} stroke="currentColor" strokeOpacity={f === 0 ? 0.9 : 0.35} strokeWidth={f === 0 ? 3 : 1} />
        ))}
        {frets.map((f, i) =>
          f === null ? (
            <text key={i} x={20 + i * 18} y={16} textAnchor="middle" fontSize="12" fill="currentColor" opacity={0.7}>
              x
            </text>
          ) : f === 0 ? (
            <circle key={i} cx={20 + i * 18} cy={12} r={4.5} fill="none" stroke="currentColor" strokeWidth={1.5} />
          ) : (
            <circle key={i} cx={20 + i * 18} cy={24 + (f - 0.5) * 22} r={7} fill="var(--accent)" />
          ),
        )}
      </svg>
      <figcaption>{name}</figcaption>
    </figure>
  );
}
