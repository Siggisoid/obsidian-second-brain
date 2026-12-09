// Hand control center: live camera view with landmarks, calibration wizard
// (comfortable reach area and pinch threshold) and a gesture test.
import { useEffect, useRef, useState } from 'react';
import { pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { isArtifact, platformStore } from '../../core/platform';
import { getSettings, updateSettings, useSettings, type Calibration } from '../../core/settings';
import { useStore } from '../../core/store';
import { pinchRatio } from '../../input/hands/gestures';
import { ARTIFACT_HANDS_NOTE, getHandVideo, getLastHandFrame, rawIndexTip, startHands, stopHands, subscribeHands, useHandFrame, useHandStatus } from '../../input/hands/service';
import type { GestureName, HandState } from '../../input/hands/types';
import { Button, Tabs } from '../../ui';
import { Icon } from '../../ui/icons';
import type { AppProps } from '../types';
import { useWindow } from '../../shell/wm';
import { calibrationFromSamples, pinchThreshold } from './calib';
import './handcontrol.css';

const CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const GESTURES: { id: GestureName; label: string; use: string }[] = [
  { id: 'point', label: 'Zeigen', use: 'Zeiger bewegen' },
  { id: 'pinch', label: 'Pinch', use: 'Klicken und Ziehen' },
  { id: 'fist', label: 'Faust', use: 'Scrollen' },
  { id: 'open', label: 'Offene Hand', use: 'Schweben, mit beiden Händen 2 s: Pause' },
  { id: 'victory', label: 'Victory', use: 'Kurz halten: Suche öffnen' },
  { id: 'thumbsUp', label: 'Daumen hoch', use: 'Kurz halten: Bildschirmtastatur' },
];

const STATE_TEXT: Record<string, string> = { off: 'Aus', loading: 'Startet ...', running: 'Läuft', error: 'Fehler', unavailable: 'Nicht verfügbar' };

/** Live preview: video frame plus landmarks and the calibrated area. */
function Preview({ highlight, paused }: { highlight?: { x: number; y: number } | null; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mirror = useSettings((s) => s.hand.mirror);
  const cal = useSettings((s) => s.hand.calibration);
  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const W = c.width;
      const H = c.height;
      ctx.clearRect(0, 0, W, H);
      const v = getHandVideo();
      if (v && v.readyState >= 2) {
        ctx.save();
        if (mirror) {
          ctx.translate(W, 0);
          ctx.scale(-1, 1);
        }
        ctx.globalAlpha = 0.85;
        ctx.drawImage(v, 0, 0, W, H);
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(10,14,32,0.9)';
        ctx.fillRect(0, 0, W, H);
      }
      // calibrated area
      ctx.strokeStyle = 'rgba(79,140,255,0.9)';
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.strokeRect(cal.x0 * W, cal.y0 * H, (cal.x1 - cal.x0) * W, (cal.y1 - cal.y0) * H);
      ctx.setLineDash([]);
      if (highlight) {
        ctx.fillStyle = 'rgba(251,191,36,0.95)';
        ctx.beginPath();
        ctx.arc(highlight.x * W, highlight.y * H, 10, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const h of getLastHandFrame().hands) {
        const col = h.id === 'L' ? '#22d3ee' : '#c084fc';
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        for (const [a, b] of CONNECTIONS) {
          const p = h.landmarks[a];
          const q = h.landmarks[b];
          ctx.beginPath();
          ctx.moveTo(p.x * W, p.y * H);
          ctx.lineTo(q.x * W, q.y * H);
          ctx.stroke();
        }
        for (let i = 0; i < h.landmarks.length; i++) {
          const p = h.landmarks[i];
          ctx.fillStyle = i === 4 || i === 8 ? (h.pinch.active ? '#fbbf24' : '#ffffff') : col;
          ctx.beginPath();
          ctx.arc(p.x * W, p.y * H, i === 4 || i === 8 ? 6 : 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [mirror, cal, highlight, paused]);
  return <canvas ref={ref} className="hc-canvas" width={640} height={480} aria-label="Kamerabild mit erkannten Handpunkten" />;
}

function HandReadout({ h }: { h: HandState }) {
  return (
    <div className="hc-hand">
      <div className="hc-hand-head">
        <Icon name="hand" size={16} />
        <b>{h.handedness === 'Left' ? 'Linke Hand' : 'Rechte Hand'}</b>
        <span className="ui-badge accent">{GESTURES.find((g) => g.id === h.gesture)?.label ?? 'Keine Geste'}</span>
        {h.pinch2 && <span className="ui-badge warn">Rechtsklick</span>}
      </div>
      <div className="hc-bar">
        <span>Pinch</span>
        <div>
          <i style={{ width: `${Math.round(h.pinch.strength * 100)}%`, background: h.pinch.active ? 'var(--warn)' : 'var(--accent)' }} />
        </div>
      </div>
      <div className="hc-fingers">
        {(['thumb', 'index', 'middle', 'ring', 'pinky'] as const).map((f, i) => (
          <span key={f} className={h.fingers[f] ? 'on' : ''}>
            {['Daumen', 'Zeige', 'Mittel', 'Ring', 'Klein'][i]}
          </span>
        ))}
      </div>
      <div className="hc-small">
        Position {Math.round(h.screen.x)}, {Math.round(h.screen.y)} px · Größe {(h.size * 100).toFixed(0)} · Tempo {Math.round(Math.hypot(h.velocity.x, h.velocity.y))} px/s
      </div>
    </div>
  );
}

function Controls() {
  const st = useHandStatus();
  const host = useStore(platformStore, (p) => p.host);
  const running = st.state === 'running' || st.state === 'loading';
  return (
    <div className="hc-controls">
      <span className={`ui-badge ${st.state === 'running' ? 'ok' : st.state === 'error' || st.state === 'unavailable' ? 'danger' : ''}`}>
        {STATE_TEXT[st.state]}
        {st.state === 'running' && ` · ${st.fps} fps · ${st.source === 'video' ? 'Video' : 'Kamera'}`}
      </span>
      {st.controlPaused && <span className="ui-badge warn">Steuerung pausiert</span>}
      <span className="hc-grow" />
      {running ? (
        <Button icon="cameraOff" onClick={() => stopHands()}>
          Stoppen
        </Button>
      ) : (
        host !== 'artifact' && (
          <>
            <Button variant="primary" icon="camera" onClick={() => void startHands('camera')}>
              Kamera starten
            </Button>
            <Button
              icon="video"
              onClick={async () => {
                const [f] = await pickFiles({ accept: 'video/*' });
                if (f) void startHands(f);
              }}
            >
              Videodatei nutzen
            </Button>
          </>
        )
      )}
    </div>
  );
}

function LiveTab({ paused }: { paused: boolean }) {
  const frame = useHandFrame(80);
  const st = useHandStatus();
  return (
    <div className="hc-live">
      <div className="hc-stage">
        <Preview paused={paused} />
        {st.state !== 'running' && (
          <div className="hc-overlay">
            <Icon name="hand" size={40} stroke={1.3} />
            <p>{st.error ?? (isArtifact() ? ARTIFACT_HANDS_NOTE : 'Starte die Kamera oder wähle eine Videodatei mit Händen darin. Die Erkennung läuft lokal auf diesem Gerät.')}</p>
          </div>
        )}
      </div>
      <div className="hc-side">
        {frame.hands.length === 0 ? (
          <>
            <div className="hc-hint">{st.state === 'running' ? 'Halte eine Hand mit der Handfläche zur Kamera.' : 'Noch keine Hände erkannt.'}</div>
            <div className="hc-hand hc-howto">
              <div className="hc-hand-head">
                <Icon name="info" size={16} />
                <b>So steuerst du INFINITI</b>
              </div>
              <ul>
                <li>
                  <b>Zeigefinger</b> bewegt den Zeiger.
                </li>
                <li>
                  <b>Daumen an Zeigefinger</b> (Pinch) klickt, gehalten zieht er Fenster und Regler. Zweimal schnell: Doppelklick.
                </li>
                <li>
                  <b>Daumen an Mittelfinger</b> öffnet das Kontextmenü (Rechtsklick).
                </li>
                <li>
                  <b>Faust</b> und auf oder ab bewegen scrollt.
                </li>
                <li>
                  <b>Victory halten</b> öffnet die Suche, <b>Daumen hoch halten</b> die Bildschirmtastatur. Ein Textfeld antippen öffnet sie ebenfalls.
                </li>
                <li>
                  <b>Kalibrierung</b> passt Arbeitsbereich und Pinch an deine Hand an.
                </li>
              </ul>
            </div>
          </>
        ) : (
          frame.hands.map((h) => <HandReadout key={h.id} h={h} />)
        )}
        {frame.two && (
          <div className="hc-hand">
            <div className="hc-hand-head">
              <Icon name="sparkle" size={16} />
              <b>Beide Hände</b>
              {frame.two.bothPinch && <span className="ui-badge warn">Doppel-Pinch</span>}
            </div>
            <div className="hc-small">
              Abstand {Math.round(frame.two.distance)} px · Winkel {Math.round((frame.two.angle * 180) / Math.PI)}°
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

type Step = 'start' | 'tl' | 'br' | 'open' | 'pinch' | 'done';

const STEP_TEXT: Record<Exclude<Step, 'done' | 'start'>, string> = {
  tl: 'Strecke den Zeigefinger bequem nach oben links, so weit du den Zeiger später bewegen möchtest.',
  br: 'Jetzt bequem nach unten rechts.',
  open: 'Halte die Hand offen, Daumen und Zeigefinger deutlich auseinander.',
  pinch: 'Führe Daumen und Zeigefinger zusammen (Pinch) und halte.',
};

function CalibrationTab({ paused }: { paused: boolean }) {
  const st = useHandStatus();
  const [step, setStep] = useState<Step>('start');
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const samples = useRef<{ tl?: { x: number; y: number }; br?: { x: number; y: number }; open?: number; pinch?: number }>({});
  const [result, setResult] = useState<Calibration | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => subscribeHands((f) => setTip(rawIndexTip(f))), []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const capture = () => {
    if (step === 'start' || step === 'done') return;
    setError('');
    setCount(3);
    const at = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
    at(1000, () => setCount(2));
    at(2000, () => setCount(1));
    at(3000, () => {
      setCount(0);
      const pts: { x: number; y: number }[] = [];
      const ratios: number[] = [];
      const off = subscribeHands((f) => {
        const h = f.hands[0];
        if (!h) return;
        const p = rawIndexTip(f);
        if (p) pts.push(p);
        const v = getHandVideo();
        ratios.push(pinchRatio(h.landmarks, v && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3));
      });
      at(700, () => {
        off();
        if (pts.length < 3) {
          setError('Keine Hand erkannt. Halte die Hand gut sichtbar vor die Kamera und versuche es erneut.');
          return;
        }
        const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
        const p = { x: avg(pts.map((q) => q.x)), y: avg(pts.map((q) => q.y)) };
        if (step === 'tl') {
          samples.current.tl = p;
          setStep('br');
        } else if (step === 'br') {
          samples.current.br = p;
          setStep('open');
        } else if (step === 'open') {
          samples.current.open = avg(ratios);
          setStep('pinch');
        } else if (step === 'pinch') {
          samples.current.pinch = avg(ratios);
          const s = samples.current;
          const area = calibrationFromSamples(s.tl!, s.br!);
          if (!area) {
            setError('Der Bereich ist zu klein. Bewege die Hand bei den ersten beiden Schritten weiter auseinander.');
            setStep('tl');
            return;
          }
          const pinch = pinchThreshold(s.open!, s.pinch!);
          if (pinch === null) {
            setError('Offene Hand und Pinch waren kaum unterscheidbar. Bitte die letzten Schritte wiederholen.');
            setStep('open');
            return;
          }
          setResult({ ...area, pinch });
          setStep('done');
        }
      });
    });
  };

  const running = st.state === 'running';
  return (
    <div className="hc-live">
      <div className="hc-stage">
        <Preview paused={paused} highlight={step === 'tl' || step === 'br' ? tip : null} />
        {count > 0 && <div className="hc-count">{count}</div>}
      </div>
      <div className="hc-side">
        <ol className="hc-steps">
          {(['tl', 'br', 'open', 'pinch'] as const).map((s, i) => (
            <li key={s} className={step === s ? 'on' : (['tl', 'br', 'open', 'pinch'] as Step[]).indexOf(step) > i || step === 'done' ? 'done' : ''}>
              {['Oben links', 'Unten rechts', 'Offene Hand', 'Pinch'][i]}
            </li>
          ))}
        </ol>
        {!running && <div className="hc-hint">Starte zuerst die Kamera (oben rechts).</div>}
        {step === 'start' && (
          <>
            <p className="hc-text">Die Kalibrierung legt fest, welcher Bereich vor der Kamera dem ganzen Bildschirm entspricht, und misst deinen Pinch. Jeder Schritt startet einen 3-Sekunden-Countdown, damit du die Hand in Ruhe positionieren kannst.</p>
            <Button variant="primary" icon="target" disabled={!running} onClick={() => setStep('tl')}>
              Kalibrierung starten
            </Button>
          </>
        )}
        {step !== 'start' && step !== 'done' && (
          <>
            <p className="hc-text">{STEP_TEXT[step]}</p>
            <Button variant="primary" icon="target" disabled={!running || count > 0} onClick={capture}>
              {count > 0 ? `Erfasse in ${count} ...` : 'Erfassen (3 s)'}
            </Button>
          </>
        )}
        {error && <div className="hc-error">{error}</div>}
        {step === 'done' && result && (
          <>
            <p className="hc-text">
              Fertig. Bereich {Math.round((result.x1 - result.x0) * 100)} x {Math.round((result.y1 - result.y0) * 100)} % des Kamerabilds, Pinch-Schwelle {result.pinch.toFixed(2)}.
            </p>
            <div className="hc-row">
              <Button
                variant="primary"
                icon="check"
                onClick={() => {
                  updateSettings('hand', { calibration: result });
                  notify({ title: 'Kalibrierung gespeichert', body: 'Die Handsteuerung nutzt ab sofort deine Werte.', tone: 'success' });
                  setStep('start');
                }}
              >
                Speichern
              </Button>
              <Button onClick={() => setStep('start')}>Verwerfen</Button>
            </div>
          </>
        )}
        <div className="hc-small">
          Aktuell: Bereich {Math.round(getSettings().hand.calibration.x0 * 100)}-{Math.round(getSettings().hand.calibration.x1 * 100)} % / {Math.round(getSettings().hand.calibration.y0 * 100)}-{Math.round(getSettings().hand.calibration.y1 * 100)} %, Pinch {getSettings().hand.calibration.pinch.toFixed(2)}
        </div>
      </div>
    </div>
  );
}

function GestureTab() {
  const frame = useHandFrame(80);
  const [targets, setTargets] = useState<{ x: number; y: number } | null>(null);
  const [hits, setHits] = useState<number[]>([]);
  const started = useRef(0);
  const active = new Set(frame.hands.map((h) => h.gesture));
  const next = () => setTargets({ x: 8 + Math.random() * 78, y: 10 + Math.random() * 70 });
  return (
    <div className="hc-gestures">
      <div className="hc-glist">
        {GESTURES.map((g) => (
          <div key={g.id} className={`hc-g ${active.has(g.id) ? 'on' : ''}`}>
            <b>{g.label}</b>
            <span>{g.use}</span>
          </div>
        ))}
      </div>
      <div className="hc-target-area">
        {targets ? (
          <button
            className="hc-target"
            style={{ left: `${targets.x}%`, top: `${targets.y}%` }}
            onClick={() => {
              const t = performance.now();
              setHits((h) => [...h, t - started.current].slice(-10));
              started.current = t;
              next();
            }}
            aria-label="Ziel"
          >
            <Icon name="target" size={26} />
          </button>
        ) : (
          <div className="hc-target-start">
            <p>Zielübung: Triff die Ziele mit dem Hand-Zeiger (Pinch zum Klicken). Maus und Touch funktionieren auch.</p>
            <Button
              variant="primary"
              onClick={() => {
                setHits([]);
                started.current = performance.now();
                next();
              }}
            >
              Übung starten
            </Button>
          </div>
        )}
        {hits.length > 0 && (
          <div className="hc-score">
            {hits.length} Treffer · Schnitt {(hits.reduce((a, b) => a + b, 0) / hits.length / 1000).toFixed(2)} s
            <Button size="sm" onClick={() => setTargets(null)}>
              Beenden
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function HandControlApp({ winId }: AppProps) {
  const [tab, setTab] = useState<'live' | 'calib' | 'test'>('live');
  const minimized = !!useWindow(winId)?.minimized;
  return (
    // Trying out gestures must not fire the held-gesture shortcuts.
    <div className="app-root hc-root" data-hand-holds={tab === 'live' ? undefined : 'off'}>
      <div className="hc-top">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'live', label: 'Live' },
            { value: 'calib', label: 'Kalibrierung' },
            { value: 'test', label: 'Gestentest' },
          ]}
        />
        <Controls />
      </div>
      {tab === 'live' && <LiveTab paused={minimized} />}
      {tab === 'calib' && <CalibrationTab paused={minimized} />}
      {tab === 'test' && <GestureTab />}
    </div>
  );
}
