// Settings sections: design, desktop and dock, audio, updates, about.
import { useEffect, useState } from 'react';
import { allApps } from '../../apps/registry';
import { audioLatencyMs, getAudioContext, getMasterInput, resumeAudio } from '../../core/audio';
import { importFiles, pickFiles } from '../../core/files';
import { OS_LABEL, platformStore } from '../../core/platform';
import { updateSettings, useSettings, type Settings } from '../../core/settings';
import { useVfsVersion, vfs } from '../../core/storage/vfs';
import { useStore } from '../../core/store';
import { applyUpdate, checkForUpdate, swStore } from '../../core/sw';
import { notify } from '../../core/notifications';
import { LogoMark } from '../../shell/AppTile';
import { dockStore, togglePin } from '../../shell/Dock';
import { WALLPAPERS } from '../../shell/Wallpaper';
import { Button, Field, Segmented, Slider, Swatches, Toggle } from '../../ui';
import { Icon } from '../../ui/icons';
import { KV, Row, Section } from './parts';

const WALLPAPER_PREVIEW: Record<string, string> = {
  nebula: 'radial-gradient(circle at 30% 30%, #4f46e5, transparent 55%), radial-gradient(circle at 75% 70%, #9333ea, transparent 50%), #050616',
  aurora: 'linear-gradient(160deg, #052e2b, #0b1f3a 45%, #1e1b4b), radial-gradient(ellipse at 50% 20%, #10b98166, transparent 60%)',
  horizon: 'linear-gradient(180deg, #0b1026 0%, #312e81 55%, #f472b6 100%)',
  grid: 'linear-gradient(#4f8cff22 1px, transparent 1px) 0 0/14px 14px, linear-gradient(90deg, #4f8cff22 1px, transparent 1px) 0 0/14px 14px, #060818',
  minimal: 'linear-gradient(135deg, #0f172a, #1e293b)',
};

function useImageUrls(paths: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = paths.join('|');
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void (async () => {
      const out: Record<string, string> = {};
      for (const p of paths) {
        try {
          const u = URL.createObjectURL(await vfs.readBlob(p));
          made.push(u);
          out[p] = u;
        } catch {
          /* unreadable file */
        }
      }
      if (alive) setUrls(out);
    })();
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return urls;
}

export function DesignSection() {
  const s = useSettings((x) => x);
  useVfsVersion();
  const images = vfs
    .walk('/', (n) => n.kind === 'file' && n.mime.startsWith('image/') && !vfs.pathOf(n).startsWith('/Papierkorb'))
    .slice(0, 12)
    .map((n) => vfs.pathOf(n));
  const urls = useImageUrls(images);

  const importWallpaper = async () => {
    const files = await pickFiles({ accept: 'image/*' });
    if (!files.length) return;
    const nodes = await importFiles(files.slice(0, 1), '/Bilder');
    if (nodes[0]) updateSettings('wallpaper', 'vfs:' + vfs.pathOf(nodes[0]));
  };

  return (
    <>
      <Section title="Erscheinungsbild">
        <Row label="Modus" hint="Automatisch folgt der Einstellung deines Betriebssystems.">
          <Segmented
            value={s.theme}
            onChange={(v) => updateSettings('theme', v)}
            options={[
              { value: 'dark', label: 'Dunkel', icon: 'moon' },
              { value: 'light', label: 'Hell', icon: 'sun' },
              { value: 'auto', label: 'Automatisch' },
            ]}
          />
        </Row>
        <Row label="Akzentfarbe" wide>
          <div className="st-colors">
            <Swatches value={s.accent} onChange={(c) => updateSettings('accent', c)} />
          </div>
        </Row>
        <Row label="Zweitfarbe" hint="Für Verläufe und Leuchteffekte." wide>
          <div className="st-colors">
            <Swatches value={s.accent2} onChange={(c) => updateSettings('accent2', c)} />
          </div>
        </Row>
        <Row label="Glaseffekt" hint="Transparenz und Unschärfe von Fenstern und Leisten.">
          <Slider value={s.glass} onChange={(v) => updateSettings('glass', v)} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)} %`} />
        </Row>
        <Row label="Schriftgröße" hint="Skaliert die gesamte Oberfläche.">
          <Slider value={s.uiScale} onChange={(v) => updateSettings('uiScale', v)} min={0.85} max={1.3} step={0.05} format={(v) => `${Math.round(v * 100)} %`} />
        </Row>
        <Row label="Animationen" hint="Reduziert respektiert auch die Systemeinstellung für weniger Bewegung.">
          <Segmented
            value={s.motion}
            onChange={(v) => updateSettings('motion', v)}
            options={[
              { value: 'full', label: 'Voll' },
              { value: 'reduced', label: 'Reduziert' },
              { value: 'off', label: 'Aus' },
            ]}
          />
        </Row>
        <Row label="Partikel im Hintergrund">
          <Toggle checked={s.particles} onChange={(v) => updateSettings('particles', v)} />
        </Row>
      </Section>
      <Section title="Hintergrundbild">
        <div className="st-wall-grid">
          {WALLPAPERS.map((w) => (
            <button key={w.id} className={`st-wall ${s.wallpaper === w.id ? 'on' : ''}`} onClick={() => updateSettings('wallpaper', w.id)}>
              <span className="st-wall-img" style={{ background: WALLPAPER_PREVIEW[w.id] ?? '#111' }} />
              {w.name}
            </button>
          ))}
          {images.map((p) => (
            <button key={p} className={`st-wall ${s.wallpaper === 'vfs:' + p ? 'on' : ''}`} onClick={() => updateSettings('wallpaper', 'vfs:' + p)} title={p}>
              <span className="st-wall-img" style={urls[p] ? { backgroundImage: `url("${urls[p]}")` } : undefined} />
              {p.split('/').pop()}
            </button>
          ))}
          <button className="st-wall add" onClick={() => void importWallpaper()}>
            <span className="st-wall-img">
              <Icon name="upload" size={22} />
            </span>
            Bild importieren
          </button>
        </div>
      </Section>
    </>
  );
}

const WIDGETS: { id: string; label: string }[] = [
  { id: 'clock', label: 'Uhr und Datum' },
  { id: 'quick', label: 'Schnellstart (AIR Mode)' },
  { id: 'system', label: 'System und Speicher' },
  { id: 'notes', label: 'Schnellnotiz' },
];

export function DesktopSection() {
  const s = useSettings((x) => x);
  const pins = useStore(dockStore, (d) => d.pins);
  const toggleWidget = (id: string, on: boolean) => {
    const order = WIDGETS.map((w) => w.id);
    const next = on ? [...new Set([...s.widgets, id])] : s.widgets.filter((w) => w !== id);
    updateSettings('widgets', next.sort((a, b) => order.indexOf(a) - order.indexOf(b)) as Settings['widgets']);
  };
  return (
    <>
      <Section title="Profil">
        <Field label="Dein Name" hint="Nur lokal gespeichert. Der Assistent spricht dich damit an.">
          <input className="ui-input" value={s.user.name} maxLength={40} onChange={(e) => updateSettings('user', { name: e.target.value })} placeholder="Name" />
        </Field>
      </Section>
      <Section title="Widgets">
        {WIDGETS.map((w) => (
          <Row key={w.id} label={w.label}>
            <Toggle checked={s.widgets.includes(w.id)} onChange={(v) => toggleWidget(w.id, v)} />
          </Row>
        ))}
        <Row label="Sekunden in der Uhr">
          <Toggle checked={s.clockSeconds} onChange={(v) => updateSettings('clockSeconds', v)} />
        </Row>
      </Section>
      <Section title="Dock">
        <Row label="Vergrößerung beim Überfahren">
          <Toggle checked={s.dockMagnify} onChange={(v) => updateSettings('dockMagnify', v)} />
        </Row>
        <div className="st-pins">
          {allApps()
            .filter((a) => !a.hidden)
            .map((a) => (
              <label key={a.id} className="st-pin">
                <input type="checkbox" checked={pins.includes(a.id)} onChange={() => togglePin(a.id)} />
                <span className="st-pin-tile" style={{ background: `linear-gradient(140deg, ${a.icon.from}, ${a.icon.to})` }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    {a.icon.glyph}
                  </svg>
                </span>
                {a.name}
              </label>
            ))}
        </div>
      </Section>
    </>
  );
}

export function AudioSection() {
  const audio = useSettings((s) => s.audio);
  const [lat, setLat] = useState<number | null>(null);
  const test = async () => {
    const ctx = await resumeAudio();
    const out = getMasterInput();
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.12;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.65);
    });
    setLat(audioLatencyMs());
  };
  return (
    <Section title="Audio">
      <Row label="Gesamtlautstärke">
        <Slider value={audio.master} onChange={(v) => updateSettings('audio', { master: v })} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)} %`} />
      </Row>
      <Row label="Latenz-Modus" hint="Interaktiv ist am schnellsten (Instrumente, DJ). Wird beim nächsten Start von INFINITI übernommen.">
        <Segmented
          value={audio.latency}
          onChange={(v) => updateSettings('audio', { latency: v })}
          options={[
            { value: 'interactive', label: 'Interaktiv' },
            { value: 'balanced', label: 'Ausgewogen' },
            { value: 'playback', label: 'Wiedergabe' },
          ]}
        />
      </Row>
      <Row label="Testton" hint={lat !== null ? `Gemessene Ausgabelatenz: ${lat.toFixed(1)} ms bei ${getAudioContext().sampleRate} Hz` : 'Spielt einen kurzen Akkord und misst die Latenz.'}>
        <Button icon="play" onClick={() => void test()}>
          Abspielen
        </Button>
      </Row>
    </Section>
  );
}

export function UpdatesSection() {
  const sw = useStore(swStore);
  const host = useStore(platformStore, (p) => p.host);
  const [status, setStatus] = useState('');
  const check = async () => {
    setStatus('Suche nach Updates ...');
    try {
      const r = await checkForUpdate();
      setStatus(r === 'update' ? 'Eine neue Version ist bereit.' : r === 'current' ? 'INFINITI ist auf dem neuesten Stand.' : 'Updates werden hier vom Host verwaltet.');
    } catch {
      setStatus('Update-Prüfung fehlgeschlagen. Bist du online?');
    }
  };
  return (
    <Section title="Updates">
      <KV
        items={[
          ['Version', __INFINITI_VERSION__],
          ['Build', new Date(__BUILD_DATE__).toLocaleString('de-DE')],
          [
            'Offline-Modus',
            sw.state === 'active' || sw.state === 'update'
              ? 'Aktiv: INFINITI startet auch ohne Internet.'
              : host === 'artifact'
                ? 'Wird in der Claude-App vom Host bereitgestellt.'
                : import.meta.env.DEV
                  ? 'In der Entwicklungsversion deaktiviert.'
                  : 'Nicht verfügbar in diesem Browser.',
          ],
        ]}
      />
      {sw.reg && (
        <Row label="Nach Updates suchen" hint={status || 'Updates werden automatisch geladen und beim nächsten Start aktiv.'}>
          <Button icon="refresh" onClick={() => void check()}>
            Prüfen
          </Button>
        </Row>
      )}
      {sw.state === 'update' && (
        <Row label="Neue Version installieren" hint="INFINITI wird neu geladen. Offene Arbeit wird vorher automatisch gespeichert.">
          <Button
            variant="primary"
            icon="download"
            onClick={() => {
              notify({ title: 'Update', body: 'INFINITI wird aktualisiert ...', tone: 'info' });
              applyUpdate();
            }}
          >
            Jetzt aktualisieren
          </Button>
        </Row>
      )}
    </Section>
  );
}

const LICENSES: [string, string][] = [
  ['React', 'MIT'],
  ['three.js', 'MIT'],
  ['MediaPipe Tasks Vision', 'Apache-2.0'],
  ['cannon-es', 'MIT'],
  ['Inter (Schrift)', 'SIL Open Font License 1.1'],
  ['Sora (Schrift)', 'SIL Open Font License 1.1'],
  ['Vite, TypeScript (Build)', 'MIT, Apache-2.0'],
];

const SHORTCUTS: [string, string][] = [
  ['Strg/Cmd + K', 'Suche und Apps'],
  ['Alt + A', 'Assistent'],
  ['Alt + H', 'Handsteuerung an/aus'],
  ['Alt + V', 'Spracheingabe'],
  ['Alt + T', 'Fenster anordnen'],
  ['Alt + D', 'Alle Fenster minimieren'],
  ['Alt + W', 'Fenster schließen'],
  ['Alt + M', 'Fenster minimieren'],
  ['Alt + Enter', 'Fenster maximieren'],
  ['Alt + ,', 'Einstellungen'],
  ['3 x Esc', 'Not-Aus'],
];

export function AboutSection() {
  const p = useStore(platformStore);
  return (
    <>
      <div className="st-about">
        <LogoMark size={72} />
        <div>
          <h2>INFINITI</h2>
          <p>
            Version {__INFINITI_VERSION__} · {p.host === 'artifact' ? 'in der Claude-App' : p.pwa ? 'installierte Web-App' : 'im Browser'} · {OS_LABEL[p.os]}
          </p>
          <p className="st-desc">Eine eigenständige, futuristische Arbeitsumgebung im Browser. INFINITI ersetzt dein Betriebssystem nicht: Über das Logo-Menü kommst du jederzeit zurück.</p>
        </div>
      </div>
      <Section title="Datenschutz in Kürze">
        <ul className="st-list">
          <li>Alle Dateien und Einstellungen liegen lokal in diesem Browser (IndexedDB).</li>
          <li>Kamera und Mikrofon laufen nur nach deiner Zustimmung und sind in der Menüleiste immer sichtbar.</li>
          <li>Handtracking rechnet lokal, es werden keine Bilder übertragen.</li>
          <li>KI-Anfragen und Internet-Recherche gehen nur nach Zustimmung hinaus und erscheinen im Aktionsprotokoll.</li>
        </ul>
      </Section>
      <Section title="Tastenkürzel">
        <KV items={SHORTCUTS.map(([k, v]) => [k, v])} />
      </Section>
      <Section title="Open-Source-Komponenten">
        <KV items={LICENSES.map(([k, v]) => [k, v])} />
      </Section>
    </>
  );
}
