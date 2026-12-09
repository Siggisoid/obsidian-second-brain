// Instrument-Editor: build custom instruments from pads, keys or strings.
// Every element plays a synth sound, a drum voice or a sample from the file
// system. Played with mouse, touch, computer keys or hands; the instrument is
// the patch of a track, so recording, WAV and MIDI export work as usual.
import { useEffect, useMemo, useRef, useState } from 'react';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { TRASH_PATH, useVfsVersion, vfs } from '../../core/storage/vfs';
import { extOf, formatDateTime } from '../../core/util';
import { MAX_ELEMENTS, newElement, synthSound, templateInstrument, type CustomInstrumentDef, type CustomLayout, type ElementSound, type InstElement } from '../../audio/custom';
import { AUDIO_EXT } from '../../audio/presets';
import type { Track } from '../../audio/project';
import { midiToName } from '../../audio/theory';
import { DRUM_PIECES, type DrumPiece } from '../../audio/voices/drums';
import { normalizeSynth, synthPreset, SYNTH_PRESETS, type Wave } from '../../audio/voices/synth';
import { Button, capturePointer, Empty, Icon, IconButton, Knob, openContextMenu, Segmented, Select, Slider, Swatches, Toggle } from '../../ui';
import { crossedStrings, speedToVelocity } from './air';
import { PadHands, StringHands, useStageHands } from './hands';
import { addCustomTrack, downloadInstrument, importInstrumentFromDevice, listInstrumentFiles, openInstrumentFile, saveInstrument } from './instrumentIo';
import { useComputerKeys, useKeyLabels } from './keys';
import { getEngine, selectTrack, updateTrack, useActiveNotes, useStudio } from './state';

const noop = () => undefined;
const pct = (v: number) => `${Math.round(v * 100)} %`;
const sec = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);

const LAYOUTS: { value: CustomLayout; label: string; icon: string }[] = [
  { value: 'pads', label: 'Pads', icon: 'grid' },
  { value: 'keys', label: 'Tasten', icon: 'piano' },
  { value: 'strings', label: 'Saiten', icon: 'guitar' },
];

const WAVES: { value: Wave; label: string }[] = [
  { value: 'sine', label: 'Sinus' },
  { value: 'triangle', label: 'Dreieck' },
  { value: 'sawtooth', label: 'Sägezahn' },
  { value: 'square', label: 'Rechteck' },
];

export function EditorStage({ track, focused, minimized }: { track: Track; focused: boolean; minimized: boolean }) {
  if (track.patch.engine !== 'custom') return <EditorStart />;
  return <Editor key={track.id} track={track} def={track.patch.def} path={track.patch.path} focused={focused} minimized={minimized} />;
}

// ------------------------------------------------------------------ start

function EditorStart() {
  useVfsVersion();
  const tracks = useStudio((s) => s.project.tracks.filter((t) => t.patch.engine === 'custom'));
  const files = listInstrumentFiles().slice(0, 12);
  const templates: { kind: Parameters<typeof templateInstrument>[0]; title: string; text: string; icon: string }[] = [
    { kind: 'drumPads', title: 'Drum-Pads', text: '8 Pads mit Kick, Snare, Hi-Hats, Toms und Crash', icon: 'drum' },
    { kind: 'synthKeys', title: 'Synth-Tasten', text: '13 Tasten mit Glasglocken-Klang, eine Oktave', icon: 'piano' },
    { kind: 'pluckStrings', title: 'Saiten', text: '8 gezupfte Saiten zum Streichen mit Maus oder Hand', icon: 'guitar' },
    { kind: 'empty', title: 'Leer', text: 'Mit einem leeren Pad-Raster beginnen', icon: 'plus' },
  ];
  return (
    <div className="mus-stage-inner mus-ed-start">
      <div>
        <h3 className="mus-ed-h">Eigenes Instrument bauen</h3>
        <p className="mus-hint">
          Ein Instrument besteht aus Pads, Tasten oder Saiten. Jedes Element spielt einen Synthesizer-Klang, einen Schlagzeug-Sound oder ein Sample aus deinen Dateien. Es wird als eigene Spur angelegt und kann aufgenommen, als WAV und als MIDI exportiert werden.
        </p>
      </div>
      <div className="mus-ed-templates">
        {templates.map((t) => (
          <button
            key={t.kind}
            type="button"
            className="mus-ed-template"
            onClick={() => {
              const def = templateInstrument(t.kind);
              if (t.kind === 'empty') def.elements.push(newElement(def, { type: 'drum', piece: 'kick' }));
              addCustomTrack(def);
            }}
          >
            <Icon name={t.icon} size={22} />
            <b>{t.title}</b>
            <small>{t.text}</small>
          </button>
        ))}
      </div>
      {tracks.length > 0 && (
        <section className="mus-ed-section">
          <h4>Instrumente in diesem Song</h4>
          <div className="ui-row wrap">
            {tracks.map((t) => (
              <Button key={t.id} icon="magic" onClick={() => selectTrack(t.id)}>
                {t.name}
              </Button>
            ))}
          </div>
        </section>
      )}
      <section className="mus-ed-section">
        <div className="ui-row between">
          <h4>Gespeicherte Instrumente</h4>
          <Button size="sm" icon="upload" variant="ghost" onClick={() => void importInstrumentFromDevice()}>
            Vom Gerät importieren
          </Button>
        </div>
        {files.length === 0 ? (
          <p className="mus-hint">Noch keine gespeicherten Instrumente. Gespeicherte Instrumente liegen als .iinst-Dateien in /Projekte/Musik/Instrumente.</p>
        ) : (
          <div className="mus-ed-files">
            {files.map((f) => (
              <button key={f.path} type="button" className="ui-list-item" onClick={() => void openInstrumentFile(f.path).catch((e: Error) => notify({ title: 'Instrument konnte nicht geladen werden', body: e.message, tone: 'error' }))}>
                <Icon name="magic" size={16} />
                <span className="mus-open-name">{f.name}</span>
                <small className="ui-muted">{formatDateTime(f.modified)}</small>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ editor

function Editor({ track, def, path, focused, minimized }: { track: Track; def: CustomInstrumentDef; path: string | null; focused: boolean; minimized: boolean }) {
  const [selId, setSelId] = useState<string | null>(def.elements[0]?.id ?? null);
  const [capture, setCapture] = useState(false);
  const [flash, setFlash] = useState<Record<string, number>>({});
  const active = useActiveNotes(track.id);
  const label = useKeyLabels();
  const surface = useRef<HTMLDivElement>(null);
  const defRef = useRef(def);
  defRef.current = def;
  const sel = def.elements.find((e) => e.id === selId) ?? def.elements[0] ?? null;

  const setDef = (fn: (d: CustomInstrumentDef) => CustomInstrumentDef, undoable = false) => {
    const next = { ...fn(defRef.current), modified: Date.now() };
    defRef.current = next;
    updateTrack(track.id, { patch: { engine: 'custom', def: next, path }, name: next.name }, undoable);
  };
  const setEl = (id: string, patch: Partial<InstElement>, undoable = false) => setDef((d) => ({ ...d, elements: d.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), undoable);

  const playEl = (el: InstElement, v: number): (() => void) => {
    const e = getEngine();
    if (!e) return noop;
    setFlash((f) => ({ ...f, [el.id]: performance.now() }));
    return e.play(track.id, el.note, Math.max(0.05, Math.min(1, v)));
  };
  const pluck = (el: InstElement, v: number) => {
    const rel = playEl(el, v);
    setTimeout(rel, 1400);
  };

  // computer keys
  const held = useRef(new Map<string, () => void>());
  useComputerKeys(
    focused && !capture,
    (code, e) => {
      const el = defRef.current.elements.find((x) => x.key === code);
      if (!el) return false;
      held.current.get(code)?.();
      if (defRef.current.layout === 'strings') {
        pluck(el, e.shiftKey ? 1 : 0.75);
        held.current.set(code, noop);
      } else held.current.set(code, playEl(el, e.shiftKey ? 1 : 0.78));
      return true;
    },
    (code) => {
      held.current.get(code)?.();
      held.current.delete(code);
    },
  );

  // assign a computer key to the selected element
  useEffect(() => {
    if (!capture || !sel) return;
    const kd = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') return setCapture(false);
      const code = e.code === 'Backspace' || e.code === 'Delete' ? '' : e.code;
      if (code && !/^[A-Za-z0-9]{1,20}$/.test(code)) return;
      setDef((d) => ({ ...d, elements: d.elements.map((x) => (x.id === sel.id ? { ...x, key: code } : x.key === code ? { ...x, key: '' } : x)) }), true);
      setCapture(false);
    };
    window.addEventListener('keydown', kd, true);
    return () => window.removeEventListener('keydown', kd, true);
  }, [capture, sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // hands
  const elementAt = (x: number, y: number): InstElement | null => {
    const hit = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-el]');
    if (!hit || !surface.current?.contains(hit)) return null;
    return defRef.current.elements.find((e) => e.id === hit.dataset.el) ?? null;
  };
  const stringYs = () => {
    const root = surface.current;
    if (!root) return [];
    return [...root.querySelectorAll<HTMLElement>('[data-el]')].map((n) => {
      const r = n.getBoundingClientRect();
      return r.top + r.height / 2;
    });
  };
  const padHands = useMemo(() => new PadHands<InstElement>(elementAt, (el, v) => playEl(el, v)), []); // eslint-disable-line react-hooks/exhaustive-deps
  const stringHands = useMemo(
    () =>
      new StringHands(
        () => surface.current?.getBoundingClientRect() ?? null,
        stringYs,
        (i, v) => {
          const el = defRef.current.elements[i];
          if (el) pluck(el, v);
        },
      ),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(
    () => () => {
      padHands.reset();
      stringHands.reset();
    },
    [padHands, stringHands],
  );
  useStageHands(focused && !minimized, (f, now) => (defRef.current.layout === 'strings' ? stringHands.update(f) : padHands.update(f, now)));

  // element operations
  const addElement = () => {
    if (def.elements.length >= MAX_ELEMENTS) return;
    const el = newElement(def);
    setDef((d) => ({ ...d, elements: [...d.elements, el] }), true);
    setSelId(el.id);
  };
  const duplicate = (el: InstElement) => {
    if (def.elements.length >= MAX_ELEMENTS) return;
    const copy = { ...newElement(def, structuredClone(el.sound)), label: `${el.label} 2`.slice(0, 24), color: el.color, pitch: el.pitch, volume: el.volume };
    setDef((d) => {
      const i = d.elements.findIndex((x) => x.id === el.id);
      const list = [...d.elements];
      list.splice(i + 1, 0, copy);
      return { ...d, elements: list };
    }, true);
    setSelId(copy.id);
  };
  const remove = (el: InstElement) => {
    const i = def.elements.findIndex((x) => x.id === el.id);
    setDef((d) => ({ ...d, elements: d.elements.filter((x) => x.id !== el.id) }), true);
    setSelId(def.elements[i + 1]?.id ?? def.elements[i - 1]?.id ?? null);
  };
  const move = (el: InstElement, dir: -1 | 1) =>
    setDef((d) => {
      const i = d.elements.findIndex((x) => x.id === el.id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.elements.length) return d;
      const list = [...d.elements];
      [list[i], list[j]] = [list[j], list[i]];
      return { ...d, elements: list };
    }, true);

  const fileMenu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: 'Speichern unter ...', icon: 'save', onSelect: () => void saveInstrument(track.id, { as: true }) },
      { label: 'Als Datei herunterladen', icon: 'download', onSelect: () => void downloadInstrument(defRef.current) },
      { separator: true, label: '' },
      { label: 'Neue Spur: Drum-Pads', icon: 'drum', onSelect: () => addCustomTrack(templateInstrument('drumPads')) },
      { label: 'Neue Spur: Synth-Tasten', icon: 'piano', onSelect: () => addCustomTrack(templateInstrument('synthKeys')) },
      { label: 'Neue Spur: Saiten', icon: 'guitar', onSelect: () => addCustomTrack(templateInstrument('pluckStrings')) },
      { separator: true, label: '' },
      ...listInstrumentFiles()
        .slice(0, 8)
        .map((f) => ({ label: `Öffnen: ${f.name}`, icon: 'magic', onSelect: () => void openInstrumentFile(f.path).catch((err: Error) => notify({ title: 'Instrument konnte nicht geladen werden', body: err.message, tone: 'error' })) })),
      { label: 'Vom Gerät importieren ...', icon: 'upload', onSelect: () => void importInstrumentFromDevice() },
    ]);

  return (
    <div className="mus-stage-inner mus-ed">
      <div className="mus-controls">
        <div className="ui-field mus-ed-name">
          <label htmlFor={`ed-name-${track.id}`}>Name</label>
          <input id={`ed-name-${track.id}`} className="ui-input" value={def.name} maxLength={80} onChange={(e) => setDef((d) => ({ ...d, name: e.target.value }))} onBlur={(e) => !e.target.value.trim() && setDef((d) => ({ ...d, name: 'Instrument' }))} />
        </div>
        <div className="mus-ctl">
          <span className="ui-label">Anordnung</span>
          <Segmented<CustomLayout> value={def.layout} onChange={(v) => setDef((d) => ({ ...d, layout: v }), true)} options={LAYOUTS} label="Anordnung" />
        </div>
        {def.layout === 'pads' && (
          <div className="mus-ctl">
            <span className="ui-label">Spalten</span>
            <div className="ui-row">
              <IconButton icon="minus" label="Weniger Spalten" disabled={def.cols <= 1} onClick={() => setDef((d) => ({ ...d, cols: Math.max(1, d.cols - 1) }), true)} />
              <b className="mus-num">{def.cols}</b>
              <IconButton icon="plus" label="Mehr Spalten" disabled={def.cols >= 8} onClick={() => setDef((d) => ({ ...d, cols: Math.min(8, d.cols + 1) }), true)} />
            </div>
          </div>
        )}
        <span className="ui-spacer" />
        <Button icon="plus" onClick={addElement} disabled={def.elements.length >= MAX_ELEMENTS} title={`Höchstens ${MAX_ELEMENTS} Elemente`}>
          Element
        </Button>
        <Button variant="primary" icon="save" onClick={() => void saveInstrument(track.id)}>
          Speichern
        </Button>
        <IconButton icon="chevronDown" label="Weitere Datei-Aktionen" onClick={fileMenu} />
      </div>
      <p className="mus-hint mus-ed-path">{path ? `Datei: ${path}` : 'Noch nicht als Datei gespeichert. Im Song ist das Instrument trotzdem enthalten.'}</p>

      <div className="mus-ed-body">
        <div className={`mus-ed-surface ${def.layout}`} ref={surface} data-hand-mode="raw">
          {def.elements.length === 0 ? (
            <Empty icon="magic" title="Noch keine Elemente">
              <Button icon="plus" onClick={addElement}>
                Erstes Element hinzufügen
              </Button>
            </Empty>
          ) : def.layout === 'strings' ? (
            <Strings def={def} active={active} selId={sel?.id ?? null} flash={flash} label={label} onSelect={setSelId} onPluck={pluck} ys={stringYs} />
          ) : (
            <Pads def={def} active={active} selId={sel?.id ?? null} flash={flash} label={label} onSelect={setSelId} onPlay={playEl} />
          )}
        </div>
        {sel && (
          <Inspector
            el={sel}
            def={def}
            capture={capture}
            keyName={sel.key ? label(sel.key) : 'keine'}
            onCapture={() => setCapture((c) => !c)}
            onChange={(p, undo) => setEl(sel.id, p, undo)}
            onPreview={() => (def.layout === 'strings' ? pluck(sel, 0.8) : setTimeout(playEl(sel, 0.8), 450))}
            onDuplicate={() => duplicate(sel)}
            onRemove={() => remove(sel)}
            onMove={(dir) => move(sel, dir)}
          />
        )}
      </div>
      <p className="mus-hint">
        Klicken oder tippen spielt ein Element und wählt es zum Bearbeiten aus. Mit der Hand: Pads und Tasten mit einer schnellen Abwärtsbewegung oder einem Pinch anschlagen, Saiten mit dem Zeigefinger überstreichen. Aufnahmen landen auf dieser Spur.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ surfaces

interface SurfaceProps {
  def: CustomInstrumentDef;
  active: Set<number>;
  selId: string | null;
  flash: Record<string, number>;
  label: (code: string) => string;
  onSelect: (id: string) => void;
}

function Pads({ def, active, selId, flash, label, onSelect, onPlay }: SurfaceProps & { onPlay: (el: InstElement, v: number) => () => void }) {
  const held = useRef(new Map<number, () => void>());
  useEffect(() => {
    const h = held.current;
    return () => {
      for (const r of h.values()) r();
      h.clear();
    };
  }, []);
  const end = (id: number) => {
    held.current.get(id)?.();
    held.current.delete(id);
  };
  const keys = def.layout === 'keys';
  return (
    <div className={keys ? 'mus-ed-keys' : 'mus-ed-pads'} style={keys ? undefined : { gridTemplateColumns: `repeat(${def.cols}, minmax(0, 1fr))` }}>
      {def.elements.map((el) => (
        <button
          key={el.id}
          type="button"
          data-el={el.id}
          className={`mus-ed-el ${active.has(el.note) ? 'on' : ''} ${selId === el.id ? 'sel' : ''}`}
          style={{ '--pad': el.color } as React.CSSProperties}
          onPointerDown={(e) => {
            if (e.button > 0) return;
            e.preventDefault();
            capturePointer(e.currentTarget, e);
            const r = e.currentTarget.getBoundingClientRect();
            let v: number;
            if (keys) v = 0.35 + 0.65 * Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
            else {
              const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
              const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
              v = Math.max(0.35, 1 - Math.hypot(dx, dy) * 0.45);
            }
            onSelect(el.id);
            end(e.pointerId);
            held.current.set(e.pointerId, onPlay(el, v));
          }}
          onPointerUp={(e) => end(e.pointerId)}
          onPointerCancel={(e) => end(e.pointerId)}
          onLostPointerCapture={(e) => end(e.pointerId)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
              e.preventDefault();
              onSelect(el.id);
              const rel = onPlay(el, 0.8);
              setTimeout(rel, 300);
            }
          }}
          aria-label={`${el.label}, ${midiToName(el.note)}`}
        >
          {flash[el.id] !== undefined && <span key={flash[el.id]} className="mus-pad-flash" aria-hidden />}
          <span className="mus-pad-name">{el.label}</span>
          <small>{el.key ? label(el.key) : ' '}</small>
        </button>
      ))}
    </div>
  );
}

function Strings({ def, active, selId, flash, label, onSelect, onPluck, ys }: SurfaceProps & { onPluck: (el: InstElement, v: number) => void; ys: () => number[] }) {
  const drag = useRef<{ y: number; t: number } | null>(null);
  return (
    <div
      className="mus-ed-strings"
      onPointerDown={(e) => {
        if (e.button > 0) return;
        e.preventDefault();
        capturePointer(e.currentTarget, e);
        drag.current = { y: e.clientY, t: performance.now() };
        const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-el]');
        const el = hit ? def.elements.find((x) => x.id === hit.dataset.el) : null;
        if (el) {
          onSelect(el.id);
          onPluck(el, 0.75);
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const now = performance.now();
        const v = speedToVelocity(((e.clientY - d.y) / Math.max(1, now - d.t)) * 1000, 1600);
        for (const c of crossedStrings(d.y, e.clientY, ys())) {
          const el = def.elements[c.index];
          if (el) onPluck(el, v);
        }
        drag.current = { y: e.clientY, t: now };
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {def.elements.map((el) => (
        <div key={el.id} data-el={el.id} className={`mus-ed-string ${active.has(el.note) ? 'on' : ''} ${selId === el.id ? 'sel' : ''}`} style={{ '--pad': el.color } as React.CSSProperties}>
          <span className="mus-ed-string-label">
            {el.label}
            {el.key && <small>{label(el.key)}</small>}
          </span>
          <span key={flash[el.id] ?? 0} className={`mus-ed-string-line ${flash[el.id] !== undefined ? 'twang' : ''}`} />
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ inspector

function audioFiles(): { value: string; label: string }[] {
  return vfs
    .walk('/', (n) => n.kind === 'file' && AUDIO_EXT.includes(extOf(n.name)))
    .map((n) => vfs.pathOf(n))
    .filter((p) => !p.startsWith(TRASH_PATH))
    .sort((a, b) => a.localeCompare(b, 'de'))
    .slice(0, 300)
    .map((p) => ({ value: p, label: p.replace(/^\//, '') }));
}

function NoteStepper({ label, value, onChange, used }: { label: string; value: number; onChange: (v: number) => void; used?: Set<number> }) {
  const step = (dir: 1 | -1, big = false) => {
    let n = value;
    for (let i = 0; i < 128; i++) {
      n += dir * (big ? 12 : 1);
      if (n < 0 || n > 127) return;
      if (!used?.has(n)) return onChange(n);
      if (big) return;
    }
  };
  return (
    <div className="mus-ctl">
      <span className="ui-label">{label}</span>
      <div className="ui-row">
        <IconButton icon="chevronLeft" label={`${label}: Oktave tiefer`} onClick={() => step(-1, true)} />
        <IconButton icon="minus" label={`${label}: tiefer`} onClick={() => step(-1)} />
        <b className="mus-num mus-ed-note">{midiToName(value)}</b>
        <IconButton icon="plus" label={`${label}: höher`} onClick={() => step(1)} />
        <IconButton icon="chevronRight" label={`${label}: Oktave höher`} onClick={() => step(1, true)} />
      </div>
    </div>
  );
}

function Inspector({
  el,
  def,
  capture,
  keyName,
  onCapture,
  onChange,
  onPreview,
  onDuplicate,
  onRemove,
  onMove,
}: {
  el: InstElement;
  def: CustomInstrumentDef;
  capture: boolean;
  keyName: string;
  onCapture: () => void;
  onChange: (p: Partial<InstElement>, undo?: boolean) => void;
  onPreview: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  useVfsVersion();
  const index = def.elements.findIndex((x) => x.id === el.id);
  const usedNotes = useMemo(() => new Set(def.elements.filter((x) => x.id !== el.id).map((x) => x.note)), [def.elements, el.id]);
  const s = el.sound;
  const setSound = (next: ElementSound, undo = false) => onChange({ sound: next }, undo);
  const files = s.type === 'sample' ? audioFiles() : [];
  if (s.type === 'sample' && !files.some((f) => f.value === s.path)) files.unshift({ value: s.path, label: `${s.name} (fehlt)` });

  const switchType = (type: ElementSound['type']) => {
    if (type === s.type) return;
    if (type === 'synth') setSound(synthSound(def.layout === 'strings' ? 'pluck' : 'glass'), true);
    else if (type === 'drum') setSound({ type: 'drum', piece: 'kick' }, true);
    else {
      const first = audioFiles()[0];
      if (!first) {
        void importSample();
        return;
      }
      setSound({ type: 'sample', path: first.value, name: first.value.split('/').pop() ?? 'Sample', root: 60, oneShot: true, attack: 0.003, release: 0.15 }, true);
    }
  };

  const importSample = async () => {
    const [file] = await pickFiles({ accept: 'audio/*,' + AUDIO_EXT.join(',') });
    if (!file) return;
    if (!AUDIO_EXT.includes(extOf(file.name)) && !file.type.startsWith('audio/')) {
      notify({ title: 'Keine Audiodatei', body: file.name, tone: 'warn' });
      return;
    }
    if (file.size > 40 * 1024 * 1024) {
      notify({ title: 'Datei zu groß', body: 'Samples bis 40 MB werden unterstützt.', tone: 'warn' });
      return;
    }
    const [node] = await importFiles([file], '/Musik/Samples');
    if (!node) return;
    const p = vfs.pathOf(node);
    setSound({ type: 'sample', path: p, name: node.name, root: 60, oneShot: true, attack: 0.003, release: 0.15, ...(s.type === 'sample' ? { root: s.root, oneShot: s.oneShot, attack: s.attack, release: s.release } : {}) }, true);
  };

  return (
    <aside className="mus-ed-insp" aria-label="Element bearbeiten">
      <div className="ui-row between">
        <b className="mus-ed-insp-title">
          <span className="mus-ed-dot" style={{ background: el.color }} />
          {el.label}
        </b>
        <div className="ui-row">
          <IconButton icon="play" label="Anhören" onClick={onPreview} />
          <IconButton icon="arrowLeft" label="Nach vorne" disabled={index <= 0} onClick={() => onMove(-1)} />
          <IconButton icon="arrowRight" label="Nach hinten" disabled={index >= def.elements.length - 1} onClick={() => onMove(1)} />
          <IconButton icon="copy" label="Duplizieren" disabled={def.elements.length >= MAX_ELEMENTS} onClick={onDuplicate} />
          <IconButton icon="trash" label="Element löschen" onClick={onRemove} />
        </div>
      </div>
      <div className="ui-field">
        <label htmlFor={`el-name-${el.id}`}>Beschriftung</label>
        <input id={`el-name-${el.id}`} className="ui-input" value={el.label} maxLength={24} onChange={(e) => onChange({ label: e.target.value })} />
      </div>
      <div className="ui-field">
        <label>Farbe</label>
        <Swatches value={el.color} onChange={(c) => onChange({ color: c })} />
      </div>
      <div className="ui-row wrap mus-ed-row">
        <div className="mus-ctl">
          <span className="ui-label">Computertaste</span>
          <Button active={capture} onClick={onCapture} title="Danach eine Taste drücken. Esc bricht ab, Entf entfernt die Taste.">
            {capture ? 'Taste drücken ...' : keyName}
          </Button>
        </div>
        <NoteStepper label="Auslöse-Note" value={el.note} used={usedNotes} onChange={(n) => onChange({ note: n }, true)} />
      </div>
      <Slider label="Lautstärke" min={0} max={1.5} value={el.volume} format={pct} onChange={(v) => onChange({ volume: v })} />
      <div className="mus-ctl">
        <span className="ui-label">Klangquelle</span>
        <Segmented<ElementSound['type']>
          value={s.type}
          onChange={switchType}
          label="Klangquelle"
          options={[
            { value: 'synth', label: 'Synthesizer', icon: 'wave' },
            { value: 'drum', label: 'Schlagzeug', icon: 'drum' },
            { value: 'sample', label: 'Sample', icon: 'music' },
          ]}
        />
      </div>
      {s.type === 'synth' && (
        <>
          <div className="ui-row wrap mus-ed-row">
            <Select<string>
              label="Klang"
              value={SYNTH_PRESETS.some((p) => p.id === s.preset) ? s.preset : SYNTH_PRESETS[0].id}
              onChange={(id) => setSound({ type: 'synth', preset: id, params: synthPreset(id).params }, true)}
              options={SYNTH_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
            />
            <Select<Wave>
              label="Wellenform"
              value={s.params.osc1.wave}
              onChange={(w) => setSound({ ...s, params: normalizeSynth({ ...s.params, osc1: { ...s.params.osc1, wave: w } }) })}
              options={WAVES}
            />
          </div>
          <NoteStepper label="Tonhöhe" value={el.pitch} onChange={(n) => onChange({ pitch: n }, true)} />
          <div className="mus-knobs">
            <Knob label="Attack" min={0.001} max={3} value={s.params.amp.a} format={sec} onChange={(v) => setSound({ ...s, params: { ...s.params, amp: { ...s.params.amp, a: v } } })} />
            <Knob label="Decay" min={0.01} max={4} value={s.params.amp.d} format={sec} onChange={(v) => setSound({ ...s, params: { ...s.params, amp: { ...s.params.amp, d: v } } })} />
            <Knob label="Sustain" value={s.params.amp.s} format={pct} onChange={(v) => setSound({ ...s, params: { ...s.params, amp: { ...s.params.amp, s: v } } })} />
            <Knob label="Release" min={0.01} max={5} value={s.params.amp.r} format={sec} onChange={(v) => setSound({ ...s, params: { ...s.params, amp: { ...s.params.amp, r: v } } })} />
            <Knob label="Filter" min={80} max={12000} value={s.params.filter.cutoff} format={hz} onChange={(v) => setSound({ ...s, params: { ...s.params, filter: { ...s.params.filter, cutoff: v } } })} />
          </div>
        </>
      )}
      {s.type === 'drum' && (
        <Select<DrumPiece>
          label="Schlagzeug-Sound"
          value={s.piece}
          onChange={(piece) => {
            const relabel = DRUM_PIECES.some((d) => d.label === el.label) || /^Pad \d+$/.test(el.label);
            onChange({ sound: { type: 'drum', piece }, ...(relabel ? { label: DRUM_PIECES.find((d) => d.id === piece)!.label } : {}) }, true);
          }}
          options={DRUM_PIECES.map((d) => ({ value: d.id, label: d.label }))}
        />
      )}
      {s.type === 'sample' && (
        <>
          <div className="ui-field">
            <label>Sample-Datei</label>
            <div className="ui-row">
              <Select<string> value={s.path} onChange={(p) => setSound({ ...s, path: p, name: p.split('/').pop() ?? 'Sample' }, true)} options={files} />
              <IconButton icon="upload" label="Sample importieren" onClick={() => void importSample()} />
            </div>
          </div>
          <div className="ui-row wrap mus-ed-row">
            <NoteStepper label="Grundton des Samples" value={s.root} onChange={(n) => setSound({ ...s, root: n }, true)} />
            <NoteStepper label="Tonhöhe" value={el.pitch} onChange={(n) => onChange({ pitch: n }, true)} />
          </div>
          <Toggle checked={s.oneShot} onChange={(v) => setSound({ ...s, oneShot: v }, true)} label="Immer ganz abspielen (One-Shot)" />
          <div className="mus-knobs">
            <Knob label="Attack" min={0.001} max={2} value={s.attack} format={sec} onChange={(v) => setSound({ ...s, attack: v })} />
            <Knob label="Release" min={0.01} max={4} value={s.release} format={sec} onChange={(v) => setSound({ ...s, release: v })} />
          </div>
          <p className="mus-hint">Tonhöhe gleich Grundton spielt das Sample unverändert. Höhere Töne spielen es schneller ab.</p>
        </>
      )}
    </aside>
  );
}
