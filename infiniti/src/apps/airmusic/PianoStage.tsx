// Klavier: presets, octave, sustain, chord pads and the keyboard.
import { useEffect, useMemo, useRef, useState } from 'react';
import { KEYS_PRESETS, type KeysPreset } from '../../audio/voices/piano';
import { chordNotes, midiToName, parseChord } from '../../audio/theory';
import type { Track } from '../../audio/project';
import { Button, IconButton, Select } from '../../ui';
import { Keyboard } from './Keyboard';
import { PIANO_KEYS, useComputerKeys, useKeyLabels } from './keys';
import { getEngine, updateTrack, useActiveNotes } from './state';

export const QUICK_CHORDS = ['C', 'G', 'Am', 'F', 'Dm', 'Em', 'E7', 'D', 'A7', 'Cmaj7'];

export function useOctaveCount(ref: React.RefObject<HTMLElement | null>, min = 1, max = 4, perOctave = 290) {
  const [n, setN] = useState(2);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setN(Math.max(min, Math.min(max, Math.floor(el.clientWidth / perOctave)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, min, max, perOctave]);
  return n;
}

/** Chord pad: sounds while pressed. */
export function ChordPad({ label, onPress, hint }: { label: string; onPress: () => () => void; hint?: string }) {
  const rel = useRef<(() => void) | null>(null);
  const end = () => {
    rel.current?.();
    rel.current = null;
  };
  return (
    <button
      type="button"
      className="mus-chord"
      onPointerDown={(e) => {
        if (e.button > 0) return;
        end();
        rel.current = onPress();
      }}
      onPointerUp={end}
      onPointerLeave={end}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          rel.current = onPress();
        }
      }}
      onKeyUp={end}
    >
      {label}
      {hint && <small>{hint}</small>}
    </button>
  );
}

export function PianoStage({ track, focused }: { track: Track; focused: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const octaves = useOctaveCount(wrap, 1, 4);
  const [base, setBase] = useState(48);
  const [sustain, setSustain] = useState(false);
  const [chordText, setChordText] = useState('');
  const active = useActiveNotes(track.id);
  const label = useKeyLabels();
  const held = useRef(new Map<string, () => void>());
  const preset = track.patch.engine === 'keys' ? track.patch.preset : 'grand';

  const play = (m: number, v: number) => getEngine()?.play(track.id, m, v) ?? (() => undefined);

  useEffect(() => {
    getEngine()?.setSustain(track.id, sustain);
  }, [sustain, track.id]);
  useEffect(() => () => getEngine()?.setSustain(track.id, false), [track.id]);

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
        held.current.set(code, play(base + k.offset, 0.78));
        return true;
      }
      if (code === 'Minus' || code === 'NumpadSubtract') {
        setBase((b) => Math.max(12, b - 12));
        return true;
      }
      if (code === 'Equal' || code === 'BracketRight' || code === 'NumpadAdd') {
        setBase((b) => Math.min(96, b + 12));
        return true;
      }
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        setSustain(true);
        return true;
      }
      return false;
    },
    (code) => {
      if (code === 'ShiftLeft' || code === 'ShiftRight') setSustain(false);
      held.current.get(code)?.();
      held.current.delete(code);
    },
  );

  const playChord = (sym: string) => {
    const c = parseChord(sym);
    if (!c) return () => undefined;
    const rels = chordNotes(c, Math.floor(base / 12)).map((m) => play(m, 0.7));
    return () => rels.forEach((r) => r());
  };

  const chordValid = chordText.trim() === '' || !!parseChord(chordText);
  const low = Math.max(0, Math.min(127 - octaves * 12, base - (octaves > 2 ? 12 : 0)));

  return (
    <div className="mus-stage-inner">
      <div className="mus-controls">
        <Select<KeysPreset> label="Klang" value={preset} onChange={(v) => updateTrack(track.id, { patch: { engine: 'keys', preset: v }, name: KEYS_PRESETS.find((k) => k.id === v)?.label ?? track.name })} options={KEYS_PRESETS.map((k) => ({ value: k.id, label: k.label }))} />
        <div className="mus-ctl">
          <span className="ui-label">Oktave</span>
          <div className="ui-row">
            <IconButton icon="minus" label="Oktave tiefer (Taste -)" onClick={() => setBase((b) => Math.max(12, b - 12))} />
            <b className="mus-num">{midiToName(base)}</b>
            <IconButton icon="plus" label="Oktave höher (Taste +)" onClick={() => setBase((b) => Math.min(96, b + 12))} />
          </div>
        </div>
        <div className="mus-ctl">
          <span className="ui-label">Pedal</span>
          <Button active={sustain} onClick={() => setSustain((s) => !s)} title="Haltepedal (oder Umschalttaste halten)">
            Sustain {sustain ? 'an' : 'aus'}
          </Button>
        </div>
        <div className="mus-ctl">
          <span className="ui-label">Akkord eingeben</span>
          <div className="ui-row">
            <input className="ui-input mus-chord-input" value={chordText} placeholder="z. B. Cmaj7, a-Moll" onChange={(e) => setChordText(e.target.value)} aria-invalid={!chordValid} />
            <ChordPad label="Spielen" onPress={() => playChord(chordText)} />
          </div>
        </div>
      </div>
      <div className="mus-chords" aria-label="Akkorde">
        {QUICK_CHORDS.map((c) => (
          <ChordPad key={c} label={c} onPress={() => playChord(c)} />
        ))}
      </div>
      <div className="mus-kb-wrap" ref={wrap}>
        <Keyboard low={low} octaves={octaves} active={active} onNote={play} labels={labels} color={track.color} />
      </div>
      <p className="mus-hint">
        Tastatur: untere Reihe ab {midiToName(base)}, obere Reihe eine Oktave höher. Minus und Plus wechseln die Oktave, die gehaltene Umschalttaste ist das Pedal. Tiefer auf die Taste tippen spielt lauter.
      </p>
    </div>
  );
}
