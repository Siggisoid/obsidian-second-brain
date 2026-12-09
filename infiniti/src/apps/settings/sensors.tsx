// Settings sections: camera and hands, microphone and voice.
import { useEffect, useState } from 'react';
import { platformStore, speak } from '../../core/platform';
import { DEFAULT_SETTINGS, getSettings, updateSettings, useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { ARTIFACT_HANDS_NOTE, listCameras, startHands, stopHands, useHandStatus } from '../../input/hands/service';
import { speechRecognitionSupported, startClapDetection, startWakeWord, stopClapDetection, stopVoice } from '../../input/voice/engine';
import { voiceStore } from '../../input/voice/state';
import { openApp } from '../../shell/wm';
import { Button, Segmented, Select, Slider, Toggle } from '../../ui';
import { Row, Section } from './parts';

const HAND_STATE: Record<string, string> = {
  off: 'Aus',
  loading: 'Startet ...',
  running: 'Läuft',
  error: 'Fehler',
  unavailable: 'Nicht verfügbar',
};

export function HandsSection() {
  const hand = useSettings((s) => s.hand);
  const st = useHandStatus();
  const host = useStore(platformStore, (p) => p.host);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    void listCameras().then(setCams);
  }, [st.state]);
  const running = st.state === 'running' || st.state === 'loading';
  return (
    <>
      <Section
        title="Handsteuerung"
        desc="Die Kamera wird nur nach deiner Zustimmung eingeschaltet. Die Handerkennung (MediaPipe) läuft vollständig auf diesem Gerät, es werden keine Bilder übertragen."
      >
        <Row
          label={`Status: ${HAND_STATE[st.state]}`}
          hint={st.error ?? (st.state === 'running' ? `${st.fps} Bilder/s, ${st.handsVisible} Hand/Hände erkannt${st.controlPaused ? ', Steuerung pausiert' : ''}` : host === 'artifact' ? ARTIFACT_HANDS_NOTE : 'Starte die Kamera, um INFINITI mit den Händen zu steuern.')}
        >
          {running ? (
            <Button icon="cameraOff" onClick={() => stopHands()}>
              Stoppen
            </Button>
          ) : (
            host !== 'artifact' && (
              <Button variant="primary" icon="hand" onClick={() => void startHands('camera')}>
                Starten
              </Button>
            )
          )}
        </Row>
        <Row label="Kalibrierung und Gestentest" hint="Bereich festlegen, Pinch-Empfindlichkeit messen und Gesten ausprobieren.">
          <Button icon="target" onClick={() => openApp('handcontrol')}>
            Öffnen
          </Button>
        </Row>
        {cams.length > 1 && (
          <Row label="Kamera">
            <Select
              value={hand.cameraId}
              onChange={(v) => updateSettings('hand', { cameraId: v })}
              options={[{ value: '', label: 'Standard' }, ...cams.map((c, i) => ({ value: c.deviceId, label: c.label || `Kamera ${i + 1}` }))]}
            />
          </Row>
        )}
        <Row label="Bild spiegeln" hint="Wie ein Spiegel: rechte Hand bewegt den Zeiger nach rechts.">
          <Toggle checked={hand.mirror} onChange={(v) => updateSettings('hand', { mirror: v })} />
        </Row>
        <Row label="Glättung" hint="Mehr Glättung beruhigt den Zeiger, reagiert aber etwas später.">
          <Slider value={hand.smoothing} onChange={(v) => updateSettings('hand', { smoothing: v })} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)} %`} />
        </Row>
        <Row label="Pinch-Empfindlichkeit" hint="Abstand Daumen zu Zeigefinger, ab dem ein Klick erkannt wird.">
          <Slider
            value={hand.calibration.pinch}
            onChange={(v) => updateSettings('hand', { calibration: { ...getSettings().hand.calibration, pinch: v } })}
            min={0.15}
            max={0.6}
            step={0.01}
            format={(v) => v.toFixed(2)}
          />
        </Row>
        <Row label="Anzahl Hände">
          <Segmented
            value={String(hand.maxHands) as '1' | '2'}
            onChange={(v) => updateSettings('hand', { maxHands: Number(v) as 1 | 2 })}
            options={[
              { value: '1', label: 'Eine' },
              { value: '2', label: 'Zwei' },
            ]}
          />
        </Row>
        <Row label="Hand-Zeiger anzeigen">
          <Toggle checked={hand.cursor} onChange={(v) => updateSettings('hand', { cursor: v })} />
        </Row>
        <Row label="Kamera-Vorschau anzeigen" hint="Kleines Vorschaubild mit erkannten Punkten unten rechts.">
          <Toggle checked={hand.showPreview} onChange={(v) => updateSettings('hand', { showPreview: v })} />
        </Row>
        <Row
          label="Beim Start automatisch einschalten"
          hint={
            host === 'artifact'
              ? ARTIFACT_HANDS_NOTE
              : 'Für die Bedienung nur mit der Hand. Wirkt nur, wenn du die Kamera mit "Immer erlauben" freigegeben hast; die Kamera-Anzeige in der Menüleiste leuchtet dann.'
          }
        >
          <Toggle checked={hand.autoStart} disabled={host === 'artifact'} onChange={(v) => updateSettings('hand', { autoStart: v })} />
        </Row>
        <Row label="Bildschirmtastatur automatisch" hint="Öffnet sich, sobald du mit der Hand ein Textfeld antippst.">
          <Toggle checked={hand.keyboard === 'auto'} onChange={(v) => updateSettings('hand', { keyboard: v ? 'auto' : 'off' })} />
        </Row>
        <Row label="Zielhilfe" hint="Ein Pinch knapp neben einem Knopf trifft den Knopf; was ein Pinch auslösen würde, wird hervorgehoben.">
          <Toggle checked={hand.assist} onChange={(v) => updateSettings('hand', { assist: v })} />
        </Row>
        <Row label="Gesten-Kurzbefehle" hint="Victory-Zeichen halten öffnet die Suche, Daumen hoch halten die Bildschirmtastatur.">
          <Toggle checked={hand.shortcuts} onChange={(v) => updateSettings('hand', { shortcuts: v })} />
        </Row>
        <Row label="Kalibrierung zurücksetzen">
          <Button onClick={() => updateSettings('hand', { calibration: { ...DEFAULT_SETTINGS.hand.calibration } })}>Zurücksetzen</Button>
        </Row>
      </Section>
      <Section title="Gesten">
        <ul className="st-list">
          <li>
            <b>Zeigefinger bewegen:</b> Zeiger steuern
          </li>
          <li>
            <b>Daumen und Zeigefinger zusammen (Pinch):</b> Klicken, gehalten ziehen
          </li>
          <li>
            <b>Zweimal schnell pinchen:</b> Doppelklick
          </li>
          <li>
            <b>Daumen an den Mittelfinger:</b> Rechtsklick (Kontextmenü)
          </li>
          <li>
            <b>Faust und bewegen:</b> Scrollen
          </li>
          <li>
            <b>Victory-Zeichen kurz halten:</b> Suche öffnen oder schließen
          </li>
          <li>
            <b>Daumen hoch kurz halten:</b> Bildschirmtastatur ein- oder ausblenden
          </li>
          <li>
            <b>Auswahllisten, Farb- und Datumsfelder:</b> öffnen per Pinch eine große Auswahl
          </li>
          <li>
            <b>Beide Hände offen, 2 Sekunden:</b> Steuerung pausieren oder fortsetzen
          </li>
          <li>
            <b>In AIR-Apps:</b> eigene Gesten zum Zeichnen, Greifen, Spielen und Mischen
          </li>
        </ul>
      </Section>
    </>
  );
}

const LANGS = [
  { value: 'de-DE', label: 'Deutsch (Deutschland)' },
  { value: 'de-AT', label: 'Deutsch (Österreich)' },
  { value: 'de-CH', label: 'Deutsch (Schweiz)' },
  { value: 'en-US', label: 'Englisch (USA)' },
  { value: 'en-GB', label: 'Englisch (UK)' },
  { value: 'fr-FR', label: 'Französisch' },
  { value: 'es-ES', label: 'Spanisch' },
  { value: 'it-IT', label: 'Italienisch' },
];

export function VoiceSection() {
  const voice = useSettings((s) => s.voice);
  const v = useStore(voiceStore);
  const host = useStore(platformStore, (p) => p.host);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => setMics(d.filter((x) => x.kind === 'audioinput')))
      .catch(() => undefined);
  }, [v.micOpen]);
  const supported = speechRecognitionSupported();

  return (
    <>
      <Section
        title="Sprachsteuerung"
        desc={
          host === 'artifact'
            ? 'In der Claude-App nutzt INFINITI die Diktierfunktion von Claude. Dauerhaftes Zuhören und Doppelklatschen sind hier nicht möglich.'
            : 'Spracherkennung nutzt die Funktion deines Browsers. In Chrome und Edge wird die Sprache dafür an den Spracherkennungsdienst des Browserherstellers gesendet. Das Mikrofon ist nur offen, solange die Anzeige in der Menüleiste leuchtet.'
        }
      >
        <Row label="Status" hint={v.error ?? (supported ? 'Spracherkennung verfügbar.' : 'Dieser Browser unterstützt keine Spracherkennung (z. B. Chrome, Edge oder Safari nutzen).')}>
          <span className={`ui-badge ${v.micOpen ? 'warn' : ''}`}>{v.micOpen ? 'Mikrofon offen' : 'Mikrofon aus'}</span>
        </Row>
        <Row label="Sprache">
          <Select value={voice.language} onChange={(l) => updateSettings('voice', { language: l })} options={LANGS} />
        </Row>
        <Row label='Wake Word "INFINITI"' hint="Hört dauerhaft auf das Wort INFINITI und nimmt danach einen Befehl entgegen. Startet nach einem Neustart automatisch, wenn du das Mikrofon dauerhaft erlaubt hast.">
          <Toggle
            checked={voice.wakeWord}
            disabled={!supported || host === 'artifact'}
            onChange={(on) => {
              updateSettings('voice', { wakeWord: on });
              if (on) void startWakeWord();
              else stopVoice();
            }}
          />
        </Row>
        <Row label="Doppelklatschen" hint="Zweimal klatschen startet das Zuhören. Die Erkennung läuft lokal auf dem Audiosignal.">
          <Toggle
            checked={voice.clap}
            disabled={host === 'artifact'}
            onChange={async (on) => {
              updateSettings('voice', { clap: on });
              if (on) {
                const ok = await startClapDetection();
                if (!ok) updateSettings('voice', { clap: false });
              } else stopClapDetection();
            }}
          />
        </Row>
        {voice.clap && (
          <Row label="Klatsch-Empfindlichkeit" wide>
            <div className="st-meter-row">
              <Slider value={voice.clapSensitivity} onChange={(x) => updateSettings('voice', { clapSensitivity: x })} min={0.1} max={1} step={0.05} format={(x) => `${Math.round(x * 100)} %`} />
              <div className="st-meter" aria-label="Mikrofonpegel">
                <span style={{ width: `${Math.min(100, Math.round(v.level * 100))}%` }} />
              </div>
            </div>
          </Row>
        )}
        {mics.length > 1 && (
          <Row label="Mikrofon" hint="Gilt für das Doppelklatschen. Die Spracherkennung nutzt das Standardmikrofon des Browsers.">
            <Select
              value={voice.micId}
              onChange={(id) => updateSettings('voice', { micId: id })}
              options={[{ value: '', label: 'Standard' }, ...mics.map((m, i) => ({ value: m.deviceId, label: m.label || `Mikrofon ${i + 1}` }))]}
            />
          </Row>
        )}
      </Section>
      <Section title="Sprachausgabe">
        <Row label="Antworten vorlesen" hint="Antworten auf Sprachbefehle werden vorgelesen.">
          <Toggle checked={voice.speak} onChange={(on) => updateSettings('voice', { speak: on })} />
        </Row>
        <Row label="Stimme testen">
          <Button icon="volume" onClick={() => void speak('Hallo, ich bin INFINITI. Wie kann ich helfen?', voice.language)}>
            Vorlesen
          </Button>
        </Row>
      </Section>
    </>
  );
}
