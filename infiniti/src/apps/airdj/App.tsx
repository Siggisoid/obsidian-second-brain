// AIR DJ: two decks with waveform, cue, sync, loops, hot cues and effects,
// a mixer with EQ, filter and crossfader, and recording of the mix to WAV.
// Hands: with "AIR-Gesten" on, the left half of the stage drives deck A and
// the right half deck B (tap-pinch = play/pause, pinch + up/down = volume,
// pinch + left/right = filter, both hands pinching + sideways = crossfader).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { confirmDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { registerStopper } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { basename, dirname, joinPath, useVfsVersion, vfs } from '../../core/storage/vfs';
import { useStore } from '../../core/store';
import { clamp } from '../../core/util';
import { setCloseGuard, setWindowTitle, useIsFocused } from '../../shell/wm';
import { Button, Fader, Icon, IconButton, Knob, Toggle } from '../../ui';
import type { AppProps } from '../types';
import { HandBar, PinchEdges, stampName, toLocal, useHands, useMinimized, useStageCursor } from '../airdraw/airkit';
import { fmtTime } from './analysis';
import { DECKS, DjEngine, HOT_CUES, MAX_REC_SECONDS, type DeckId, type DeckState, type MixState } from './engine';
import { AUDIO_ACCEPT, demosMissing, demosWanted, ensureDemoLoops, isAudioName, listLibrary, loadTrack, MUSIC_DIR, saveMeta } from './library';
import { CUE_COLORS, DECK_COLOR, drawOverview, drawZoom, fitCanvas, renderOverview } from './wave';
import './airdj.css';

type DeckRefs = {
  zoom: HTMLCanvasElement | null;
  over: HTMLCanvasElement | null;
  time: HTMLSpanElement | null;
  remain: HTMLSpanElement | null;
  meter: HTMLDivElement | null;
  overImg: { key: string; img: HTMLCanvasElement } | null;
  span: number;
};

const filterLabel = (v: number) => (Math.abs(v) < 0.04 ? 'aus' : v < 0 ? `Tiefpass ${Math.round(-v * 100)} %` : `Hochpass ${Math.round(v * 100)} %`);
const dbFmt = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(v <= -25.5 ? 0 : 1)} dB`;
const eqFmt = (v: number) => (v <= -25.5 ? 'Kill' : dbFmt(v));
const meterLevel = (peak: number) => clamp((20 * Math.log10(Math.max(1e-6, peak)) + 48) / 48, 0, 1);

async function saveRecording(blob: Blob): Promise<string | null> {
  try {
    await vfs.ready();
    const path = joinPath(MUSIC_DIR, vfs.uniqueName(MUSIC_DIR, `${stampName('AIR DJ Mix')}.wav`));
    await vfs.write(path, blob, { mime: 'audio/wav', meta: { app: 'airdj' } });
    notify({ title: 'Mix gespeichert', body: path, tone: 'success', appId: 'airdj' });
    return path;
  } catch (e) {
    notify({ title: 'Mix konnte nicht gespeichert werden', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airdj' });
    return null;
  }
}

export default function AirDjApp(props: AppProps) {
  const [eng, setEng] = useState<DjEngine | null>(null);
  useEffect(() => {
    const e = new DjEngine();
    setEng(e);
    const offStop = registerStopper('airdj', () => {
      e.stopAll();
      const blob = e.stopRecording();
      if (blob) void saveRecording(blob);
    });
    return () => {
      offStop();
      const blob = e.stopRecording();
      if (blob) void saveRecording(blob);
      e.dispose();
    };
  }, []);
  if (!eng) return <div className="app-root adj-root" />;
  return <DjUI eng={eng} {...props} />;
}

function DjUI({ eng, winId, args, argsRev }: AppProps & { eng: DjEngine }) {
  const s = useStore(eng.store);
  const minimized = useMinimized(winId);
  const focused = useIsFocused(winId);
  const [libOpen, setLibOpen] = useState(true);
  const [airOn, setAirOn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refs = useRef<Record<DeckId, DeckRefs>>({
    A: { zoom: null, over: null, time: null, remain: null, meter: null, overImg: null, span: 8 },
    B: { zoom: null, over: null, time: null, remain: null, meter: null, overImg: null, span: 8 },
  });
  const masterMeter = useRef<HTMLDivElement>(null);
  const recTime = useRef<HTMLSpanElement>(null);

  // ---- loading --------------------------------------------------------------

  const loadInto = useCallback(
    async (id: DeckId, path: string) => {
      if (eng.deck(id).playing) {
        const ok = await confirmDialog({ title: `Deck ${id} spielt gerade`, message: 'Den laufenden Track durch den neuen ersetzen?', confirmLabel: 'Ersetzen' });
        if (!ok) return;
      }
      eng.setLoading(id, basename(path));
      try {
        const { track, cues } = await loadTrack(path);
        eng.load(id, track, cues);
        if (!track.bpm) notify({ title: 'Kein Tempo erkannt', body: `${track.name}: Sync ist aus, Loops rechnen mit 120 BPM.`, tone: 'info', appId: 'airdj' });
      } catch (e) {
        eng.setLoading(id, null);
        notify({ title: 'Track konnte nicht geladen werden', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airdj' });
      }
    },
    [eng],
  );

  const freeDeck = (): DeckId => (!eng.deck('A').track ? 'A' : !eng.deck('B').track ? 'B' : eng.deck('A').playing && !eng.deck('B').playing ? 'B' : 'A');

  // launch args: { path, deck }
  useEffect(() => {
    const p = args?.path;
    if (typeof p !== 'string' || !isAudioName(p)) return;
    const d = args?.deck === 'A' || args?.deck === 'B' ? (args.deck as DeckId) : freeDeck();
    void loadInto(d, p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args?.path, argsRev]);

  const makeDemos = useCallback(
    async (force: boolean) => {
      setBusy('Demo-Loops werden erzeugt...');
      try {
        const made = await ensureDemoLoops(force, (done, total) => setBusy(`Demo-Loops werden erzeugt (${done} von ${total} fertig)...`));
        if (made.length) {
          notify({ title: 'Demo-Loops erzeugt', body: `${made.length} Loops in /Musik/AIR DJ Demos, mit INFINITIs eigenem Synthesizer gerendert.`, tone: 'success', appId: 'airdj' });
          if (!eng.deck('A').track && made[0]) await loadInto('A', made[0]);
          if (!eng.deck('B').track && made[1]) await loadInto('B', made[1]);
        }
      } catch (e) {
        notify({ title: 'Demo-Loops fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airdj' });
      } finally {
        setBusy(null);
      }
    },
    [eng, loadInto],
  );

  useEffect(() => {
    if (demosWanted()) void makeDemos(false);
  }, [makeDemos]);

  const importAudio = async (deck?: DeckId) => {
    const files = await pickFiles({ accept: AUDIO_ACCEPT, multiple: !deck });
    if (!files.length) return;
    const nodes = await importFiles(files, MUSIC_DIR);
    if (deck && nodes[0]) await loadInto(deck, joinPath(MUSIC_DIR, nodes[0].name));
  };

  const dropOnDeck = async (id: DeckId, files: FileList) => {
    const list = [...files].filter((f) => isAudioName(f.name) || f.type.startsWith('audio/'));
    if (!list.length) {
      notify({ title: 'Keine Audiodatei', body: 'Ziehe eine WAV-, MP3-, OGG-, M4A- oder FLAC-Datei auf ein Deck.', tone: 'warn', appId: 'airdj' });
      return;
    }
    const nodes = await importFiles(list.slice(0, 1), MUSIC_DIR);
    if (nodes[0]) await loadInto(id, joinPath(MUSIC_DIR, nodes[0].name));
  };

  // ---- actions --------------------------------------------------------------

  const doSync = (id: DeckId) => {
    const msg = eng.sync(id);
    if (msg) notify({ title: `Sync Deck ${id}`, body: msg, tone: 'warn', appId: 'airdj' });
  };
  const hotCue = async (id: DeckId, i: number, clear: boolean) => {
    const st = eng.deck(id);
    if (!st.track) return;
    const cues = clear ? eng.clearHotCue(id, i) : await eng.hotCue(id, i);
    if (clear || st.hotCues[i] === null) void saveMeta(st.track.path, { cues });
  };
  const toggleRec = async () => {
    if (eng.recording) {
      const blob = eng.stopRecording();
      if (blob) await saveRecording(blob);
      else notify({ title: 'Aufnahme zu kurz', body: 'Es wurde nichts gespeichert.', tone: 'info', appId: 'airdj' });
      return;
    }
    await eng.ctx.resume().catch(() => undefined);
    eng.startRecording();
    notify({ title: 'Mix-Aufnahme läuft', body: `Aufgenommen wird nur der Mix von AIR DJ (höchstens ${MAX_REC_SECONDS / 60} Minuten).`, tone: 'info', appId: 'airdj', duration: 2500 });
  };
  useEffect(() => {
    eng.onRecordLimit = () => {
      const blob = eng.stopRecording();
      notify({ title: 'Aufnahme-Limit erreicht', body: `Nach ${MAX_REC_SECONDS / 60} Minuten automatisch beendet.`, tone: 'warn', appId: 'airdj' });
      if (blob) void saveRecording(blob);
    };
    return () => {
      eng.onRecordLimit = null;
    };
  }, [eng]);

  useEffect(() => {
    setWindowTitle(winId, s.rec.on ? 'AIR DJ - Aufnahme läuft' : 'AIR DJ');
  }, [winId, s.rec.on]);

  useEffect(() => {
    setCloseGuard(winId, async () => {
      if (!eng.recording) return true;
      return confirmDialog({ title: 'Aufnahme läuft', message: 'Beim Schließen wird die Aufnahme beendet und in /Musik gespeichert.', confirmLabel: 'Beenden und speichern' });
    });
    return () => setCloseGuard(winId, null);
  }, [winId, eng]);

  // ---- keyboard ---------------------------------------------------------------

  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (tg && tg.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const k = e.key.toLowerCase();
      const run: Record<string, () => void> = {
        q: () => void eng.togglePlay('A'),
        a: () => eng.cue('A'),
        s: () => doSync('A'),
        p: () => void eng.togglePlay('B'),
        l: () => eng.cue('B'),
        k: () => doSync('B'),
        arrowleft: () => eng.setXfade(eng.store.get().xfade - 0.05),
        arrowright: () => eng.setXfade(eng.store.get().xfade + 0.05),
      };
      ['1', '2', '3', '4'].forEach((n, i) => (run[n] = () => void hotCue('A', i, e.shiftKey)));
      ['7', '8', '9', '0'].forEach((n, i) => (run[n] = () => void hotCue('B', i, e.shiftKey)));
      // digits by physical key, so Shift (delete hot cue) works on every layout
      const fn = e.code.startsWith('Digit') ? run[e.code.slice(5)] : run[k];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- drawing loop -------------------------------------------------------

  useEffect(() => {
    if (minimized) return;
    let raf = 0;
    let dirty = true;
    const lv: Record<string, number> = { A: 0, B: 0, M: 0 };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const st = eng.store.get();
      const anyPlaying = st.A.playing || st.B.playing;
      for (const id of DECKS) {
        const r = refs.current[id];
        const d = st[id];
        const t = eng.track(id);
        const pos = eng.position(id);
        if (r.time) r.time.textContent = fmtTime(pos);
        if (r.remain) r.remain.textContent = t ? fmtTime(-(t.buffer.duration - pos) / d.rate) : '-0:00';
        lv[id] = Math.max(meterLevel(eng.level(id)), lv[id] - 0.025);
        r.meter?.style.setProperty('--lvl', lv[id].toFixed(3));
        if (!dirty && !d.playing) continue;
        if (r.zoom) {
          const f = fitCanvas(r.zoom);
          if (f) {
            if (t) drawZoom(f.g, f.w, f.h, f.dpr, { peaks: t.peaks, pos, duration: t.buffer.duration, bpm: t.bpm, firstBeat: t.firstBeat, loop: d.loop, cue: d.cue, hotCues: d.hotCues, color: DECK_COLOR[id], span: r.span });
            else f.g.clearRect(0, 0, f.w, f.h);
          }
        }
        if (r.over) {
          const f = fitCanvas(r.over);
          if (f) {
            if (t) {
              const key = `${t.path}:${f.w}x${f.h}`;
              if (r.overImg?.key !== key) r.overImg = { key, img: renderOverview(t.peaks, f.w, f.h, DECK_COLOR[id]) };
              drawOverview(f.g, f.w, f.h, f.dpr, r.overImg.img, { pos, duration: t.buffer.duration, loop: d.loop, cue: d.cue, hotCues: d.hotCues, color: DECK_COLOR[id] });
            } else f.g.clearRect(0, 0, f.w, f.h);
          }
        }
      }
      dirty = false;
      lv.M = Math.max(meterLevel(eng.masterLevel()), lv.M - 0.025);
      masterMeter.current?.style.setProperty('--lvl', lv.M.toFixed(3));
      if (recTime.current) recTime.current.textContent = st.rec.on ? fmtTime(eng.recordSeconds()) : '';
      if (!anyPlaying && !st.rec.on && lv.A < 0.01 && lv.B < 0.01 && lv.M < 0.01) {
        // idle: nothing moves, so wait for the next state change
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const kick = () => {
      dirty = true;
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const offKick = eng.store.subscribe(kick);
    const ro = new ResizeObserver(kick);
    for (const id of DECKS) {
      const r = refs.current[id];
      if (r.over) ro.observe(r.over);
      if (r.zoom) ro.observe(r.zoom);
    }
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      offKick();
      ro.disconnect();
    };
  }, [eng, minimized]);

  // ---- hand gestures --------------------------------------------------------

  const stageRef = useRef<HTMLDivElement>(null);
  const markers = useRef<(HTMLDivElement | null)[]>([]);
  const hud = useRef<HTMLDivElement>(null);
  const hudUntil = useRef(0);
  const edges = useRef(new PinchEdges());
  const gest = useRef(new Map<string, { deck: DeckId; x0: number; y0: number; t0: number; vol0: number; filt0: number; axis: 'x' | 'y' | null; consumed: boolean }>());
  const both = useRef<{ cx0: number; xf0: number } | null>(null);
  useStageCursor(stageRef, airOn);
  useEffect(() => {
    if (airOn) return;
    for (const m of markers.current) if (m) m.hidden = true;
    if (hud.current) hud.current.hidden = true;
    gest.current.clear();
    edges.current.reset();
    both.current = null;
  }, [airOn]);

  useHands(
    (f) => {
      const stage = stageRef.current;
      if (!stage) return;
      const now = performance.now();
      const say = (text: string | null, hold = 0) => {
        const el = hud.current;
        if (!el) return;
        if (text) {
          el.textContent = text;
          el.hidden = false;
          if (hold) hudUntil.current = now + hold;
        } else if (now > hudUntil.current) el.hidden = true;
      };
      for (let i = 0; i < 2; i++) {
        const m = markers.current[i];
        const h = f.hands[i];
        if (!m) continue;
        if (!h) {
          m.hidden = true;
          continue;
        }
        const l = toLocal(stage, h.screen.x, h.screen.y);
        m.hidden = !l.inside;
        m.style.transform = `translate(${l.x}px, ${l.y}px)`;
        m.classList.toggle('down', h.pinch.active);
        m.dataset.deck = l.x < l.w / 2 ? 'A' : 'B';
      }
      for (const id of edges.current.lost(f)) gest.current.delete(id);
      const rect = stage.getBoundingClientRect();
      const pinching = f.hands.filter((h) => h.pinch.active && toLocal(stage, h.screen.x, h.screen.y).inside);
      if (pinching.length === 2) {
        for (const h of f.hands) edges.current.step(h);
        for (const g of gest.current.values()) g.consumed = true;
        const cx = (pinching[0].screen.x + pinching[1].screen.x) / 2;
        if (!both.current) both.current = { cx0: cx, xf0: eng.store.get().xfade };
        eng.setXfade(both.current.xf0 + (cx - both.current.cx0) / (rect.width * 0.5));
        const x = eng.store.get().xfade;
        say(`Crossfader: ${x < 0.48 ? 'A' : x > 0.52 ? 'B' : 'Mitte'} (${Math.round(x * 100)} %)`);
        return;
      }
      both.current = null;
      let text: string | null = null;
      for (const h of f.hands) {
        const e = edges.current.step(h);
        if (e === 'down') {
          const l = toLocal(stage, h.screen.x, h.screen.y);
          if (!l.inside) continue;
          const deck: DeckId = l.x < l.w / 2 ? 'A' : 'B';
          const st = eng.deck(deck);
          gest.current.set(h.id, { deck, x0: h.screen.x, y0: h.screen.y, t0: now, vol0: st.volume, filt0: st.filter, axis: null, consumed: false });
        } else if (e === 'hold') {
          const g = gest.current.get(h.id);
          if (!g || g.consumed) continue;
          const dx = h.screen.x - g.x0;
          const dy = h.screen.y - g.y0;
          if (!g.axis && Math.hypot(dx, dy) > 22) g.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
          if (g.axis === 'y') {
            const v = clamp(g.vol0 - dy / 220, 0, 1);
            eng.mix(g.deck, { volume: v });
            text = `Deck ${g.deck}: Lautstärke ${Math.round(v * 100)} %`;
          } else if (g.axis === 'x') {
            let v = clamp(g.filt0 + dx / 260, -1, 1);
            if (Math.abs(v) < 0.04) v = 0;
            eng.mix(g.deck, { filter: v });
            text = `Deck ${g.deck}: Filter ${filterLabel(v)}`;
          }
        } else if (e === 'up') {
          const g = gest.current.get(h.id);
          gest.current.delete(h.id);
          if (g && !g.consumed && !g.axis && now - g.t0 < 450) {
            const st = eng.deck(g.deck);
            if (!st.track) {
              say(`Deck ${g.deck}: kein Track geladen`, 1200);
              continue;
            }
            const willPlay = !st.playing;
            void eng.togglePlay(g.deck).then(() => {
              if (willPlay && eng.ctx.state !== 'running') say('Audio ist noch gesperrt: einmal in das Fenster klicken.', 2500);
            });
            say(`Deck ${g.deck}: ${willPlay ? 'Play' : 'Pause'}`, 900);
            return;
          }
        }
      }
      say(text);
    },
    airOn && !minimized,
  );

  // ---- render -----------------------------------------------------------

  return (
    <div className="app-root adj-root" onPointerDownCapture={() => void eng.ctx.resume().catch(() => undefined)}>
      <div className="adj-top">
        <Button size="sm" icon="list" active={libOpen} onClick={() => setLibOpen((v) => !v)}>
          Bibliothek
        </Button>
        <Button size="sm" icon="upload" onClick={() => void importAudio()}>
          Importieren
        </Button>
        <span className="adj-sep" />
        <Toggle checked={airOn} onChange={setAirOn} label="AIR-Gesten" />
        <span className="adj-sep" />
        <Button size="sm" icon={s.rec.on ? 'stop' : 'record'} variant={s.rec.on ? 'danger' : 'default'} onClick={() => void toggleRec()} title="Nimmt nur den Mix von AIR DJ als WAV nach /Musik auf">
          {s.rec.on ? 'Aufnahme beenden' : 'Mix aufnehmen'}
        </Button>
        <span className="adj-rec-time" ref={recTime} />
        <IconButton
          icon="keyboard"
          label="Tastenkürzel anzeigen"
          onClick={() =>
            notify({
              title: 'Tastenkürzel AIR DJ',
              body: 'Deck A: Q Play/Pause, A Cue, S Sync, 1-4 Hotcues. Deck B: P Play/Pause, L Cue, K Sync, 7-0 Hotcues. Umschalt + Hotcue löscht. Pfeil links/rechts: Crossfader.',
              tone: 'info',
              appId: 'airdj',
              duration: 9000,
            })
          }
        />
        <HandBar compact />
      </div>
      <div className="app-body adj-body">
        <div ref={stageRef} className={`adj-stage ${airOn ? 'air' : ''}`} data-hand-mode={airOn ? 'raw' : undefined}>
          <DeckPanel eng={eng} id="A" st={s.A} refs={refs.current.A} onSync={doSync} onHotCue={hotCue} onDrop={dropOnDeck} onImport={importAudio} />
          <Mixer eng={eng} s={s} meterRefs={refs.current} masterMeter={masterMeter} />
          <DeckPanel eng={eng} id="B" st={s.B} refs={refs.current.B} onSync={doSync} onHotCue={hotCue} onDrop={dropOnDeck} onImport={importAudio} />
          {airOn && (
            <>
              <div className="adj-split" aria-hidden />
              <div className="adj-airhint">
                Linke Hälfte = Deck A, rechte = Deck B. Kurz pinchen: Play/Pause. Pinchen und hoch/runter: Lautstärke, links/rechts: Filter. Beide Hände pinchen und seitlich ziehen:
                Crossfader.
              </div>
            </>
          )}
          <div ref={hud} className="adj-hud" hidden />
          <div ref={(el) => void (markers.current[0] = el)} className="airk-marker adj-marker" hidden />
          <div ref={(el) => void (markers.current[1] = el)} className="airk-marker adj-marker" hidden />
        </div>
        {libOpen && <Library busy={busy} onLoad={loadInto} onImport={() => void importAudio()} onDemos={() => void makeDemos(true)} />}
      </div>
    </div>
  );
}

// ---- deck -----------------------------------------------------------------

function DeckPanel({
  eng,
  id,
  st,
  refs,
  onSync,
  onHotCue,
  onDrop,
  onImport,
}: {
  eng: DjEngine;
  id: DeckId;
  st: DeckState;
  refs: DeckRefs;
  onSync: (id: DeckId) => void;
  onHotCue: (id: DeckId, i: number, clear: boolean) => void;
  onDrop: (id: DeckId, files: FileList) => void;
  onImport: (id: DeckId) => void;
}) {
  const [drag, setDrag] = useState(false);
  const scrub = useRef<{ x: number; pos: number; last: number } | null>(null);
  const t = st.track;
  const pitch = (st.rate - 1) * 100;
  const effBpm = t?.bpm ? t.bpm * st.rate : 0;
  const folder = t ? dirname(t.path) : '';
  const nudge = (dir: -1 | 0 | 1) => ({
    onPointerDown: (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      eng.nudge(id, dir);
    },
    onPointerUp: () => eng.nudge(id, 0),
    onPointerCancel: () => eng.nudge(id, 0),
  });
  const seekFromOverview = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!t) return;
    const r = e.currentTarget.getBoundingClientRect();
    eng.seek(id, clamp((e.clientX - r.left) / r.width, 0, 1) * t.duration);
  };

  return (
    <section
      className={`adj-deck ${drag ? 'drag' : ''} ${st.playing ? 'playing' : ''}`}
      data-deck={id}
      style={{ '--deck': DECK_COLOR[id] } as CSSProperties}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) onDrop(id, e.dataTransfer.files);
      }}
    >
      <header className="adj-head">
        <span className="adj-letter">{id}</span>
        <div className="adj-title">
          <b title={t?.name}>{st.loading ? `Lädt: ${st.loading}` : (t?.name ?? 'Kein Track geladen')}</b>
          <span>{t ? `${fmtTime(t.duration)} - ${folder}` : 'Aus der Bibliothek laden oder eine Audiodatei hierher ziehen'}</span>
        </div>
        <div className="adj-bpm" title={t?.bpm ? `Original ${t.bpm} BPM` : 'Tempo unbekannt'}>
          <b>{effBpm ? effBpm.toFixed(1) : '--'}</b>
          <span>BPM</span>
        </div>
        <div className="adj-times">
          <span ref={(el) => void (refs.time = el)}>0:00</span>
          <span ref={(el) => void (refs.remain = el)} className="rem">
            -0:00
          </span>
        </div>
      </header>
      <div className="adj-wave">
        <canvas
          ref={(el) => void (refs.zoom = el)}
          className="adj-zoom"
          aria-label={`Wellenform Deck ${id}, ziehen zum Spulen, Mausrad zum Zoomen`}
          onPointerDown={(e) => {
            if (!t) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub.current = { x: e.clientX, pos: eng.position(id), last: 0 };
          }}
          onPointerMove={(e) => {
            const sc = scrub.current;
            if (!sc || !t) return;
            const now = performance.now();
            if (now - sc.last < 35) return;
            sc.last = now;
            const w = e.currentTarget.getBoundingClientRect().width;
            eng.seek(id, sc.pos - ((e.clientX - sc.x) / w) * refs.span);
          }}
          onPointerUp={() => (scrub.current = null)}
          onPointerCancel={() => (scrub.current = null)}
          onWheel={(e) => {
            refs.span = clamp(refs.span * (e.deltaY > 0 ? 1.15 : 1 / 1.15), 3, 24);
            eng.store.set({});
          }}
        />
        {!t && !st.loading && (
          <button type="button" className="adj-wave-empty" onClick={() => onImport(id)}>
            <Icon name="upload" size={16} /> Audiodatei für Deck {id} importieren
          </button>
        )}
        {st.loading && <div className="adj-wave-empty">Analysiere Tempo und Wellenform...</div>}
        <canvas
          ref={(el) => void (refs.over = el)}
          className="adj-over"
          aria-label={`Übersicht Deck ${id}, klicken zum Springen`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromOverview(e);
          }}
          onPointerMove={(e) => e.buttons & 1 && seekFromOverview(e)}
        />
      </div>
      <div className="adj-transport">
        <button type="button" className="adj-cue" disabled={!t} onClick={() => eng.cue(id)} title="Cue: gestoppt setzen, laufend zurückspringen">
          CUE
        </button>
        <button type="button" className={`adj-play ${st.playing ? 'on' : ''}`} disabled={!t} onClick={() => void eng.togglePlay(id)} aria-label={st.playing ? 'Pause' : 'Abspielen'}>
          <Icon name={st.playing ? 'pause' : 'play'} size={22} />
        </button>
        <button type="button" className="adj-sync" disabled={!t} onClick={() => onSync(id)} title="Tempo (und Takt, wenn beide laufen) an das andere Deck anpassen">
          SYNC
        </button>
        <div className="adj-pitch">
          <div className="adj-pitch-head">
            <span>Tempo</span>
            <b>
              {pitch >= 0 ? '+' : ''}
              {pitch.toFixed(2)} %
            </b>
            <button type="button" className="adj-mini" onClick={() => eng.setPitchRange(id, st.pitchRange === 8 ? 16 : 8)} title="Tempo-Bereich umschalten">
              ±{st.pitchRange}
            </button>
            <button type="button" className="adj-mini" disabled={st.rate === 1} onClick={() => eng.setRate(id, 1)} title="Originaltempo">
              0
            </button>
          </div>
          <input
            type="range"
            className="ui-range adj-pitch-range"
            min={-st.pitchRange}
            max={st.pitchRange}
            step={0.02}
            value={pitch}
            disabled={!t}
            onChange={(e) => eng.setRate(id, 1 + Number(e.target.value) / 100)}
            onDoubleClick={() => eng.setRate(id, 1)}
            aria-label={`Tempo Deck ${id}`}
            style={{ '--pct': `${((pitch + st.pitchRange) / (2 * st.pitchRange)) * 100}%` } as CSSProperties}
          />
        </div>
        <div className="adj-nudge">
          <button type="button" className="adj-mini" disabled={!t} {...nudge(-1)} title="Bremsen (gedrückt halten)">
            <Icon name="chevronLeft" size={14} />
          </button>
          <button type="button" className="adj-mini" disabled={!t} {...nudge(1)} title="Schieben (gedrückt halten)">
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
      </div>
      <div className="adj-row">
        <span className="adj-lbl">Loop</span>
        {[1, 2, 4, 8].map((b) => (
          <button key={b} type="button" className={`adj-pad loop ${st.loop?.beats === b ? 'on' : ''}`} disabled={!t} onClick={() => eng.setLoop(id, b)} title={`${b} ${b === 1 ? 'Beat' : 'Beats'} loopen`}>
            {b}
          </button>
        ))}
        <button type="button" className="adj-pad" disabled={!st.loop} onClick={() => eng.exitLoop(id)} title="Loop verlassen">
          <Icon name="close" size={13} />
        </button>
        <span className="adj-gap" />
        <button type="button" className="adj-pad" disabled={!t} onClick={() => eng.beatJump(id, -4)} title="4 Beats zurück">
          <Icon name="skipBack" size={13} />
        </button>
        <button type="button" className="adj-pad" disabled={!t} onClick={() => eng.beatJump(id, 4)} title="4 Beats vor">
          <Icon name="skipFwd" size={13} />
        </button>
      </div>
      <div className="adj-row">
        <span className="adj-lbl">Hotcues</span>
        {Array.from({ length: HOT_CUES }, (_, i) => {
          const c = st.hotCues[i];
          return (
            <button
              key={i}
              type="button"
              className={`adj-pad hot ${c !== null ? 'set' : ''}`}
              style={{ '--hc': CUE_COLORS[i] } as CSSProperties}
              disabled={!t}
              onClick={(e) => onHotCue(id, i, e.shiftKey)}
              onContextMenu={(e) => {
                e.preventDefault();
                if (c !== null) onHotCue(id, i, true);
              }}
              title={c !== null ? `Hotcue ${i + 1} bei ${fmtTime(c)} (Rechtsklick oder Umschalt+Klick löscht)` : `Hotcue ${i + 1} an der aktuellen Stelle setzen`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="adj-row adj-fx">
        <span className="adj-lbl">FX</span>
        {(
          [
            ['echo', 'Echo', 'Echo im Takt (3/4 Beat)'],
            ['hall', 'Hall', 'Raumhall'],
            ['sweep', 'Sweep', 'Filter-Sweep über 4 Beats'],
          ] as const
        ).map(([k, label, tip]) => (
          <button key={k} type="button" className={`adj-pad fx ${st.fx[k] ? 'on' : ''}`} onClick={() => eng.mix(id, { fx: { ...st.fx, [k]: !st.fx[k] } })} title={tip}>
            {label}
          </button>
        ))}
        <Knob value={st.fx.amount} onChange={(v) => eng.mix(id, { fx: { ...st.fx, amount: v } })} size={30} label="Stärke" defaultValue={0.5} color={DECK_COLOR[id]} />
        <span className="adj-gap" />
        <IconButton icon="close" label={`Deck ${id} leeren`} disabled={!t || st.playing} onClick={() => eng.eject(id)} />
      </div>
    </section>
  );
}

// ---- mixer ------------------------------------------------------------------

function Mixer({ eng, s, meterRefs, masterMeter }: { eng: DjEngine; s: MixState; meterRefs: Record<DeckId, DeckRefs>; masterMeter: React.RefObject<HTMLDivElement> }) {
  const xfRef = useRef<HTMLDivElement>(null);
  const setFromPointer = (clientX: number) => {
    const el = xfRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    eng.setXfade((clientX - r.left - 14) / (r.width - 28));
  };
  return (
    <section className="adj-mixer">
      <div className="adj-strips">
        {DECKS.map((id) => {
          const st = s[id];
          return (
            <div key={id} className="adj-strip" style={{ '--deck': DECK_COLOR[id] } as CSSProperties}>
              <div className="adj-strip-head">{id}</div>
              <Knob value={st.gain} min={-12} max={12} onChange={(v) => eng.mix(id, { gain: v })} size={30} label="Gain" format={dbFmt} defaultValue={0} color={DECK_COLOR[id]} />
              <Knob value={st.eq.high} min={-26} max={6} onChange={(v) => eng.mix(id, { eq: { ...st.eq, high: v } })} size={30} label="Höhen" format={eqFmt} defaultValue={0} color={DECK_COLOR[id]} />
              <Knob value={st.eq.mid} min={-26} max={6} onChange={(v) => eng.mix(id, { eq: { ...st.eq, mid: v } })} size={30} label="Mitten" format={eqFmt} defaultValue={0} color={DECK_COLOR[id]} />
              <Knob value={st.eq.low} min={-26} max={6} onChange={(v) => eng.mix(id, { eq: { ...st.eq, low: v } })} size={30} label="Bass" format={eqFmt} defaultValue={0} color={DECK_COLOR[id]} />
              <Knob
                value={st.filter}
                min={-1}
                max={1}
                onChange={(v) => eng.mix(id, { filter: Math.abs(v) < 0.04 ? 0 : v })}
                size={30}
                label="Filter"
                format={(v) => (Math.abs(v) < 0.04 ? 'aus' : v < 0 ? `TP ${Math.round(-v * 100)}` : `HP ${Math.round(v * 100)}`)}
                defaultValue={0}
                color={DECK_COLOR[id]}
              />
              <div className="adj-fader-row">
                <Fader value={st.volume} onChange={(v) => eng.mix(id, { volume: v })} height={118} label={`${Math.round(st.volume * 100)}`} />
                <div className="adj-meter" ref={(el) => void (meterRefs[id].meter = el)} aria-hidden>
                  <i />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="adj-masterrow">
        <Knob value={s.master} onChange={(v) => eng.setMaster(v)} size={30} label="Master" format={(v) => `${Math.round(v * 100)} %`} defaultValue={0.9} />
        <div className="adj-meter wide" ref={masterMeter} aria-hidden title="Pegel des Mixes">
          <i />
        </div>
      </div>
      <div className="adj-xf">
        <span>A</span>
        <div
          ref={xfRef}
          className="adj-xf-track"
          role="slider"
          tabIndex={0}
          aria-label="Crossfader"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(s.xfade * 100)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setFromPointer(e.clientX);
          }}
          onPointerMove={(e) => e.buttons & 1 && setFromPointer(e.clientX)}
          onDoubleClick={() => eng.setXfade(0.5)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') eng.setXfade(s.xfade - 0.05);
            if (e.key === 'ArrowRight') eng.setXfade(s.xfade + 0.05);
            e.stopPropagation();
          }}
        >
          <div className="adj-xf-cap" style={{ left: `calc(${s.xfade * 100}% - ${s.xfade * 28}px)` }} />
        </div>
        <span>B</span>
      </div>
    </section>
  );
}

// ---- library ------------------------------------------------------------------

function Library({ busy, onLoad, onImport, onDemos }: { busy: string | null; onLoad: (d: DeckId, path: string) => void; onImport: () => void; onDemos: () => void }) {
  const v = useVfsVersion();
  const [q, setQ] = useState('');
  const all = useMemo(() => listLibrary(), [v]); // eslint-disable-line react-hooks/exhaustive-deps
  const missing = useMemo(() => demosMissing(), [v]); // eslint-disable-line react-hooks/exhaustive-deps
  const query = q.trim().toLowerCase();
  const rows = query ? all.filter((e) => e.name.toLowerCase().includes(query) || e.folder.toLowerCase().includes(query)) : all;
  return (
    <section className="adj-lib">
      <div className="adj-lib-head">
        <b>Bibliothek</b>
        <span className="adj-lib-count">{all.length} Audiodateien im Speicher</span>
        <input className="ui-input adj-lib-search" placeholder="Suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bibliothek durchsuchen" />
        {busy && <span className="adj-busy">{busy}</span>}
        {missing && !busy && (
          <Button size="sm" icon="magic" onClick={onDemos}>
            Demo-Loops erzeugen
          </Button>
        )}
        <Button size="sm" icon="upload" onClick={onImport}>
          Importieren
        </Button>
      </div>
      <div className="adj-lib-list">
        {rows.length === 0 ? (
          <div className="adj-lib-empty">{all.length ? 'Keine Treffer.' : 'Noch keine Audiodateien. Importiere WAV, MP3, OGG, M4A oder FLAC, oder erzeuge die Demo-Loops.'}</div>
        ) : (
          rows.slice(0, 300).map((e) => (
            <div key={e.path} className="adj-lib-row" draggable={false} onDoubleClick={() => onLoad('A', e.path)}>
              <Icon name={e.demo ? 'sparkle' : 'music'} size={15} />
              <span className="adj-lib-name" title={e.path}>
                {e.name}
              </span>
              <span className="adj-lib-folder">{e.folder}</span>
              <span className="adj-lib-bpm">{e.bpm ? `${e.bpm} BPM` : ''}</span>
              <button type="button" className="adj-load a" onClick={() => onLoad('A', e.path)} title="In Deck A laden">
                A
              </button>
              <button type="button" className="adj-load b" onClick={() => onLoad('B', e.path)} title="In Deck B laden">
                B
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
