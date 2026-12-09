import { useEffect, useState } from 'react';
import { getApp } from '../apps/registry';
import { hardwareStore, usePerfTier } from '../core/hardware';
import { permStore } from '../core/permissions';
import { useSettings } from '../core/settings';
import { vfs, useVfsVersion } from '../core/storage/vfs';
import { useStore } from '../core/store';
import { formatBytes } from '../core/util';
import { handStatus } from '../input/hands/service';
import { AppTile } from './AppTile';
import { usePlatform } from './hooks';
import { openApp } from './wm';

function ClockWidget() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="widget">
      <div className="w-clock-time">{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div>
      <div className="w-clock-date">{now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </div>
  );
}

function Meter({ label, value, pct }: { label: string; value: string; pct: number }) {
  return (
    <div className="w-meter">
      <div className="ui-row between">
        <span className="ui-muted">{label}</span>
        <span>{value}</span>
      </div>
      <div className="w-meter-bar">
        <i style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

function SystemWidget() {
  useVfsVersion();
  const usage = vfs.usage();
  const report = useStore(hardwareStore, (s) => s.report);
  const tier = usePerfTier();
  const hands = useStore(handStatus, (s) => ({ state: s.state, fps: s.fps }));
  const active = useStore(permStore, (s) => s.active);
  const { online, host } = usePlatform();
  const quota = report?.storage.quota ?? null;
  const tierLabel = { low: 'Sparsam', medium: 'Ausgewogen', high: 'Hoch' }[tier];
  return (
    <div className="widget">
      <h4>System</h4>
      <Meter label="Lokale Dateien" value={`${formatBytes(usage.bytes)} in ${usage.files} Dateien`} pct={quota ? (usage.bytes / quota) * 100 : Math.min(100, usage.bytes / 5e6)} />
      <div className="ui-row wrap" style={{ gap: 6, marginTop: 8 }}>
        <span className="ui-badge accent">Leistung: {tierLabel}</span>
        <span className={`ui-badge ${online ? 'ok' : 'warn'}`}>{online ? 'Online' : 'Offline'}</span>
        <span className={`ui-badge ${hands.state === 'running' ? 'ok' : ''}`}>{hands.state === 'running' ? `Hände ${hands.fps} fps` : 'Hände aus'}</span>
        {active.microphone && <span className="ui-badge warn">Mikrofon an</span>}
        <span className="ui-badge">{host === 'artifact' ? 'Claude-Ansicht' : 'Browser'}</span>
      </div>
    </div>
  );
}

function QuickNoteWidget() {
  const path = '/Notizen/Schnellnotiz.md';
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    vfs
      .ready()
      .then(() => (vfs.exists(path) ? vfs.readText(path) : ''))
      .then((t) => {
        setText(t);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => void vfs.write(path, text, { mime: 'text/markdown' }), 600);
    return () => clearTimeout(t);
  }, [text, loaded]);
  return (
    <div className="widget">
      <h4>Schnellnotiz</h4>
      <textarea
        className="ui-textarea"
        style={{ minHeight: 84, background: 'transparent', border: '1px dashed var(--line-strong)' }}
        placeholder="Gedanken festhalten. Wird automatisch unter Notizen gespeichert."
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Schnellnotiz"
      />
    </div>
  );
}

function QuickLaunchWidget() {
  const ids = ['airdraw', 'airmusic', 'studio3d', 'airdj', 'air3d', 'aircontrol', 'assistant', 'handcontrol'].filter((id) => getApp(id)).slice(0, 8);
  if (!ids.length) return null;
  return (
    <div className="widget">
      <h4>AIR Mode</h4>
      <div className="w-quick">
        {ids.map((id) => {
          const a = getApp(id)!;
          return (
            <button key={id} onClick={() => openApp(id)} title={a.description}>
              <AppTile app={a} size={46} />
              {a.name.replace('AIR ', '')}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Widgets() {
  const widgets = useSettings((s) => s.widgets);
  if (!widgets.length) return null;
  return (
    <aside className="widgets" aria-label="Widgets">
      {widgets.includes('clock') && <ClockWidget />}
      {widgets.includes('quick') && <QuickLaunchWidget />}
      {widgets.includes('system') && <SystemWidget />}
      {widgets.includes('notes') && <QuickNoteWidget />}
    </aside>
  );
}

export function DesktopIcons() {
  const icons = [
    { id: 'files', label: 'Dateien', args: undefined },
    { id: 'projects', label: 'Projekte', args: undefined },
    { id: 'files', label: 'Papierkorb', args: { path: '/Papierkorb' } },
  ].filter((i) => getApp(i.id));
  return (
    <div className="desktop-icons">
      {icons.map((i) => (
        <button key={i.label} className="desk-icon" onDoubleClick={() => openApp(i.id, i.args)} onClick={(e) => (e.detail === 0 ? openApp(i.id, i.args) : undefined)} title={`${i.label} (Doppelklick)`}>
          <AppTile app={getApp(i.id)!} size={50} />
          {i.label}
        </button>
      ))}
    </div>
  );
}
