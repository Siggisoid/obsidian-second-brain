// AIR Music Studio: instruments, transport, tracks, editor and files.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { registerStopper } from '../../core/killswitch';
import { useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { useVfsVersion, vfs } from '../../core/storage/vfs';
import { formatDateTime } from '../../core/util';
import { projectLength, type Track } from '../../audio/project';
import { midiToName } from '../../audio/theory';
import { StudioEngine } from '../../audio/studio';
import { setCloseGuard, setWindowTitle, useIsFocused, useWindow } from '../../shell/wm';
import { Button, Icon, IconButton, openContextMenu, Segmented, Select } from '../../ui';
import type { AppProps } from '../types';
import { setMusicCommandHandler, type InstrumentTab } from './commands';
import { DrumStage, type DrumApi } from './DrumStage';
import { EditorStage } from './EditorStage';
import { GuitarStage, type GuitarApi } from './GuitarStage';
import { PadHands, StringHands, useStageHands } from './hands';
import { Keyboard } from './Keyboard';
import { isMicSupported, micStore, startMicRecording, stopMicRecording } from './micrec';
import { addsToSong, confirmDiscard, downloadProject, exportMidi, exportWav, importFromDevice, MUSIC_DIR, newSong, openPath, renameSong, saveProject } from './io';
import { PianoStage } from './PianoStage';
import { Arrangement, setStudioPanel, useStudioPanel } from './Arrangement';
import { addRecordedNote, commit, getEngine, redo, resetStudio, selectTab, setEngine, studio, undo, useActiveNotes, useEngine, useStudio } from './state';
import { SynthStage } from './SynthStage';
import { TrackPanel } from './TrackPanel';
import './styles.css';

const TABS: { id: InstrumentTab; label: string; icon: string }[] = [
  { id: 'piano', label: 'Klavier', icon: 'piano' },
  { id: 'guitar', label: 'Gitarre', icon: 'guitar' },
  { id: 'drums', label: 'Schlagzeug', icon: 'drum' },
  { id: 'synth', label: 'Synthesizer', icon: 'wave' },
  { id: 'editor', label: 'Instrument-Editor', icon: 'magic' },
];

export default function App({ winId, args, argsRev }: AppProps) {
  const win = useWindow(winId);
  const focused = useIsFocused(winId);
  const minimized = !!win?.minimized;
  const project = useStudio((s) => s.project);
  const trackId = useStudio((s) => s.trackId);
  const tab = useStudio((s) => s.tab);
  const dirty = useStudio((s) => s.dirty);
  const path = useStudio((s) => s.path);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const countIn = useStudio((s) => s.countIn);
  const autosaveSec = useSettings((s) => s.storage.autosaveSec);
  const engine = useEngine();
  const track = project.tracks.find((t) => t.id === trackId) ?? project.tracks[0];
  const [openList, setOpenList] = useState(false);
  const panel = useStudioPanel();
  const mic = useStore(micStore, (m) => m.state);

  // hand playing for the drum pads and guitar strings (raw hand zones)
  const drumApi = useRef<DrumApi | null>(null);
  const guitarApi = useRef<GuitarApi | null>(null);
  const onDrumApi = useCallback((a: DrumApi | null) => void (drumApi.current = a), []);
  const onGuitarApi = useCallback((a: GuitarApi | null) => void (guitarApi.current = a), []);
  const drumHands = useMemo(
    () =>
      new PadHands<string>(
        (x, y) => drumApi.current?.padAt(x, y) ?? null,
        (piece, v) => {
          drumApi.current?.hit(piece as Parameters<DrumApi['hit']>[0], v);
          return () => undefined;
        },
      ),
    [],
  );
  const stringHands = useMemo(
    () =>
      new StringHands(
        () => guitarApi.current?.canvas()?.getBoundingClientRect() ?? null,
        () => guitarApi.current?.stringYs() ?? [],
        (i, v) => guitarApi.current?.pluck(i, v),
      ),
    [],
  );
  useStageHands(focused && !minimized && (tab === 'drums' || tab === 'guitar'), (f, now) => (tab === 'drums' ? drumHands.update(f, now) : stringHands.update(f)));
  useEffect(() => {
    drumHands.reset();
    stringHands.reset();
  }, [tab, drumHands, stringHands]);

  // engine lifecycle
  useEffect(() => {
    if (!args?.path) resetStudio();
    const e = new StudioEngine(studio.get().project);
    setEngine(e);
    let last = studio.get().project;
    const offStore = studio.subscribe((s) => {
      if (s.project !== last) {
        last = s.project;
        e.sync(s.project);
      }
      if (e.state.recordTrack !== s.trackId && !e.state.recording) e.setRecordTrack(s.trackId);
    });
    e.setRecordTrack(studio.get().trackId);
    const offRec = e.onRecordedNote(addRecordedNote);
    const offKill = registerStopper('musikstudio', () => e.panic());
    return () => {
      offStore();
      offRec();
      offKill();
      void stopMicRecording();
      e.dispose();
      setEngine(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // files passed by the shell (open with, double click in Dateien)
  useEffect(() => {
    const p = args?.path;
    if (!p) return;
    void (async () => {
      if (!addsToSong(p) && studio.get().dirty && !(await confirmDiscard())) return;
      await openPath(p);
    })();
  }, [argsRev]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setWindowTitle(winId, `${project.name}${dirty ? ' *' : ''} - AIR Music Studio`);
  }, [winId, project.name, dirty]);

  useEffect(() => {
    setCloseGuard(winId, () => confirmDiscard());
    return () => setCloseGuard(winId, null);
  }, [winId]);

  // autosave into /Projekte/Musik once the song has content
  useEffect(() => {
    if (!autosaveSec) return;
    const id = setInterval(() => {
      const s = studio.get();
      if (!s.dirty || getRecording() || micStore.get().state !== 'idle') return;
      if (!s.path && projectLength(s.project) <= 0) return;
      void saveProject({ silent: true });
    }, autosaveSec * 1000);
    return () => clearInterval(id);
  }, [autosaveSec]);

  // commands from the assistant, voice and AIR Control
  useEffect(
    () =>
      setMusicCommandHandler((c) => {
        const e = getEngine();
        switch (c.type) {
          case 'tempo':
            setTempo(c.bpm);
            break;
          case 'instrument':
            selectTab(c.instrument);
            break;
          case 'metronome':
            e?.setMetronome(c.on);
            break;
          case 'record':
            if (c.on) void e?.start({ record: true, trackId: studio.get().trackId, countIn: studio.get().countIn });
            else e?.stop();
            break;
          case 'transport':
            if (c.command === 'play') void e?.start();
            else if (c.command === 'stop') e?.stop();
            else e?.rewind();
            break;
        }
      }),
    [],
  );

  // shortcuts while focused
  useEffect(() => {
    if (!focused) return;
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveProject({ as: e.shiftKey });
      } else if (mod && !typing && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && !typing && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.code === 'Space' && !typing && !mod && t?.tagName !== 'BUTTON') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [focused]);

  const playing = !!engine?.state.playing;
  const recording = !!engine?.state.recording;
  const counting = !!engine?.state.countIn;

  return (
    <div className="app-root mus">
      <div className="ui-toolbar mus-bar">
        <button type="button" className="mus-title" onClick={() => void renameSong()} title="Song umbenennen">
          {project.name}
          {dirty && <span className="mus-dot" aria-label="ungespeichert" />}
        </button>
        <IconButton icon="plus" label="Neuer Song" onClick={() => void newSong()} />
        <IconButton icon="folderOpen" label="Öffnen" active={openList} onClick={() => setOpenList((v) => !v)} />
        <IconButton icon="save" label="Speichern (Strg+S)" onClick={() => void saveProject()} />
        <IconButton
          icon="download"
          label="Exportieren"
          onClick={(e) =>
            openContextMenu(e, [
              { label: 'Als WAV exportieren', icon: 'wave', onSelect: () => void exportWav(studio.get().project) },
              { label: 'Als MIDI exportieren', icon: 'music', onSelect: () => void exportMidi(studio.get().project) },
              { label: 'Projektdatei (.imusic) herunterladen', icon: 'file', onSelect: () => void downloadProject(studio.get().project) },
              { separator: true, label: '' },
              { label: 'Speichern unter ...', icon: 'save', onSelect: () => void saveProject({ as: true }) },
            ])
          }
        />
        <IconButton icon="upload" label="MIDI oder Projekt importieren" onClick={() => void importFromDevice()} />
        <span className="ui-sep" />
        <IconButton icon="undo" label="Rückgängig (Strg+Z)" disabled={!canUndo} onClick={undo} />
        <IconButton icon="redo" label="Wiederholen (Strg+Y)" disabled={!canRedo} onClick={redo} />
        <span className="ui-sep" />
        <div className="mus-transport" role="group" aria-label="Transport">
          <IconButton icon="skipBack" label="Zum Anfang" onClick={() => engine?.rewind()} />
          <IconButton icon={playing ? 'stop' : 'play'} label={playing ? 'Stopp (Leertaste)' : 'Wiedergabe (Leertaste)'} active={playing && !recording} onClick={togglePlay} />
          <IconButton
            icon="record"
            label={recording ? 'Aufnahme beenden' : `Aufnahme auf "${track.name}"`}
            className={`mus-rec ${recording ? 'live' : ''}`}
            active={recording}
            onClick={() => (recording ? engine?.stop() : void engine?.start({ record: true, trackId: track.id, countIn }))}
          />
          <IconButton
            icon="mic"
            label={mic === 'recording' ? 'Audioaufnahme beenden und speichern' : isMicSupported() ? 'Audio vom Mikrofon aufnehmen (neue Sample-Spur)' : 'Audioaufnahme wird von diesem Browser nicht unterstützt'}
            className={`mus-rec ${mic === 'recording' ? 'live' : ''}`}
            active={mic === 'recording'}
            disabled={mic === 'starting' || mic === 'saving' || recording || !isMicSupported()}
            onClick={() => (mic === 'recording' ? void stopMicRecording() : void startMicRecording())}
          />
          <Position engine={engine} bpb={project.beatsPerBar} counting={counting} />
        </div>
        <Button size="sm" variant="ghost" active={countIn} onClick={() => studio.set({ countIn: !countIn })} title="Ein Takt Vorzähler vor der Aufnahme">
          Vorzähler
        </Button>
        <IconButton icon="metronome" label="Metronom" active={!!engine?.state.metronome} onClick={() => engine?.setMetronome(!engine.state.metronome)} />
        <IconButton icon="loop" label={`Schleife Takt ${project.loop.start / project.beatsPerBar + 1} bis ${project.loop.end / project.beatsPerBar}`} active={project.loop.on} onClick={() => commit((p) => ({ ...p, loop: { ...p.loop, on: !p.loop.on } }))} />
        <Tempo bpm={project.bpm} />
        <Select<string>
          value={String(project.beatsPerBar)}
          onChange={(v) => commit((p) => ({ ...p, beatsPerBar: Number(v), loop: { ...p.loop, end: Math.max(p.loop.start + Number(v), Math.round(p.loop.end / p.beatsPerBar) * Number(v)) } }))}
          options={[2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: `${n}/4` }))}
        />
      </div>
      {mic !== 'idle' && <MicBanner />}
      {openList && <OpenList onClose={() => setOpenList(false)} current={path} />}
      <div className="mus-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => selectTab(t.id)}>
            <Icon name={t.icon} size={16} />
            {t.label}
          </button>
        ))}
        <span className="ui-spacer" />
        <span className="mus-track-badge" style={{ '--trk': track.color } as React.CSSProperties}>
          Spur: <b>{track.name}</b>
        </span>
      </div>
      <div className="mus-stage">
        {tab === 'piano' && track.patch.engine === 'keys' && <PianoStage track={track} focused={focused} />}
        {tab === 'guitar' && track.patch.engine === 'guitar' && <GuitarStage track={track} focused={focused} onApi={onGuitarApi} />}
        {tab === 'drums' && track.patch.engine === 'drums' && <DrumStage track={track} focused={focused} onApi={onDrumApi} />}
        {tab === 'synth' && track.patch.engine === 'synth' && <SynthStage track={track} focused={focused} minimized={minimized} />}
        {tab === 'editor' && <EditorStage track={track} focused={focused} minimized={minimized} />}
        {track.patch.engine === 'sample' && tab !== 'editor' && <SampleStage track={track} />}
      </div>
      <div className={`mus-bottom ${panel === 'roll' ? 'roll' : ''}`}>
        <div className="mus-bottom-head">
          <Segmented<'tracks' | 'roll'>
            value={panel}
            onChange={setStudioPanel}
            label="Unterer Bereich"
            options={[
              { value: 'tracks', label: 'Spuren und Mixer', icon: 'sliders' },
              { value: 'roll', label: 'Arrangement', icon: 'layers' },
            ]}
          />
          <span className="mus-hint">{project.tracks.length} Spuren, {project.tracks.reduce((a, t) => a + t.notes.length, 0)} Noten</span>
        </div>
        {panel === 'roll' ? <Arrangement paused={minimized} /> : <TrackPanel paused={minimized} />}
      </div>
    </div>
  );
}

function getRecording() {
  return !!getEngine()?.state.recording;
}

function togglePlay() {
  const e = getEngine();
  if (!e) return;
  if (e.state.playing) e.stop();
  else void e.start();
}

function setTempo(bpm: number) {
  const b = Math.max(30, Math.min(300, Math.round(bpm)));
  commit((p) => ({ ...p, bpm: b }), false);
  getEngine()?.retime();
}

function Tempo({ bpm }: { bpm: number }) {
  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now();
    taps.current = [...taps.current.filter((t) => now - t < 2500), now].slice(-5);
    if (taps.current.length >= 3) {
      const iv = taps.current.slice(1).map((t, i) => t - taps.current[i]);
      setTempo(60000 / (iv.reduce((a, b) => a + b, 0) / iv.length));
    }
  };
  return (
    <div className="mus-tempo" role="group" aria-label="Tempo">
      <IconButton icon="minus" label="Langsamer" onClick={() => setTempo(bpm - 1)} />
      <input
        className="ui-input mus-bpm"
        type="number"
        min={30}
        max={300}
        value={bpm}
        aria-label="Tempo in BPM"
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v >= 30 && v <= 300) setTempo(v);
        }}
      />
      <span className="mus-unit">BPM</span>
      <IconButton icon="plus" label="Schneller" onClick={() => setTempo(bpm + 1)} />
      <Button size="sm" variant="ghost" onClick={tap} title="Im Takt klicken, um das Tempo zu bestimmen">
        Tap
      </Button>
    </div>
  );
}

function Position({ engine, bpb, counting }: { engine: StudioEngine | null; bpb: number; counting: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const el = ref.current;
      if (!el || !engine) return;
      const b = engine.position();
      const neg = b < 0;
      const ab = Math.abs(b);
      const bar = Math.floor(ab / bpb) + 1;
      const beat = Math.floor(ab % bpb) + 1;
      const txt = neg ? `-${bpb - Math.floor(ab % bpb)}` : `${bar}.${beat}`;
      if (el.textContent !== txt) el.textContent = txt;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [engine, bpb]);
  return (
    <span className={`mus-pos ${counting ? 'count' : ''}`} title="Takt.Schlag">
      <span ref={ref}>1.1</span>
    </span>
  );
}

function SampleStage({ track }: { track: Track }) {
  const active = useActiveNotes(track.id);
  const patch = track.patch.engine === 'sample' ? track.patch : null;
  if (!patch) return null;
  const missing = !vfs.exists(patch.path);
  const play = (m: number, v: number) => getEngine()?.play(track.id, m, v) ?? (() => undefined);
  return (
    <div className="mus-stage-inner">
      <div>
        <h3 className="mus-ed-h">Sample-Spur</h3>
        <p className="mus-hint">
          {patch.path}
          {missing ? ' (Datei fehlt)' : ''}. Die Spur spielt die Datei an ihren Noten im Arrangement. Auf der Klaviatur klingt sie bei {midiToName(patch.root)} unverändert, höhere Töne spielen sie schneller ab.
        </p>
      </div>
      <div className="ui-row wrap">
        <Button icon="layers" onClick={() => setStudioPanel('roll')}>
          Im Arrangement zeigen
        </Button>
        <Button icon="magic" variant="ghost" onClick={() => selectTab('editor')} title="Eigene Instrumente können Samples als Elemente verwenden">
          Instrument-Editor
        </Button>
      </div>
      <div className="mus-kb-wrap">
        <Keyboard low={48} octaves={2} active={active} onNote={play} color={track.color} />
      </div>
    </div>
  );
}

function MicBanner() {
  const m = useStore(micStore);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(id);
  }, []);
  const sec = m.state === 'recording' ? Math.floor((Date.now() - m.startedAt) / 1000) : 0;
  return (
    <div className="mus-mic" role="status">
      <span className="mus-mic-dot" aria-hidden />
      <b>{m.state === 'saving' ? 'Aufnahme wird gespeichert' : m.state === 'starting' ? 'Mikrofon wird gestartet' : 'Mikrofon nimmt auf'}</b>
      {m.state === 'recording' && (
        <>
          <span className="mus-num">
            {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
          </span>
          <span className="mus-mic-meter" aria-label="Eingangspegel">
            <span style={{ transform: `scaleX(${Math.min(1, m.level * 1.4)})` }} className={m.level > 0.95 ? 'hot' : ''} />
          </span>
          <span className="ui-spacer" />
          <Button size="sm" variant="ghost" onClick={() => void stopMicRecording({ discard: true })}>
            Verwerfen
          </Button>
          <Button size="sm" variant="primary" icon="stop" onClick={() => void stopMicRecording()}>
            Stoppen und speichern
          </Button>
        </>
      )}
    </div>
  );
}

function OpenList({ onClose, current }: { onClose: () => void; current: string | null }) {
  useVfsVersion();
  const files = vfs
    .walk(MUSIC_DIR, (n) => n.kind === 'file' && /\.(imusic|mid|midi)$/i.test(n.name))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, 40);
  return (
    <div className="mus-open" role="dialog" aria-label="Song öffnen">
      <div className="ui-row between">
        <b>Songs in {MUSIC_DIR}</b>
        <IconButton icon="close" label="Schließen" onClick={onClose} />
      </div>
      {files.length === 0 && <p className="ui-muted">Noch keine gespeicherten Songs.</p>}
      <div className="mus-open-list">
        {files.map((f) => {
          const p = vfs.pathOf(f);
          return (
            <button
              key={f.id}
              type="button"
              className={`ui-list-item ${p === current ? 'on' : ''}`}
              onClick={async () => {
                if (!(await confirmDiscard())) return;
                if (await openPath(p)) onClose();
              }}
            >
              <Icon name={/\.imusic$/i.test(f.name) ? 'music' : 'file'} size={16} />
              <span className="mus-open-name">{f.name}</span>
              <small className="ui-muted">{formatDateTime(f.modified)}</small>
            </button>
          );
        })}
      </div>
      <Button
        icon="upload"
        onClick={() => {
          onClose();
          void importFromDevice();
        }}
      >
        Vom Gerät importieren
      </Button>
    </div>
  );
}
