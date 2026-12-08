import { useEffect, useState } from 'react';
import { getApp } from '../apps/registry';
import { triggerKillSwitch } from '../core/killswitch';
import { notifyStore } from '../core/notifications';
import { permStore } from '../core/permissions';
import { useSettings } from '../core/settings';
import { useStore } from '../core/store';
import { assistantStore, ORB_LABEL } from '../assistant/state';
import { handStatus } from '../input/hands/service';
import { voiceStore } from '../input/voice/state';
import { Icon } from '../ui/icons';
import { LogoMark } from './AppTile';
import { usePlatform } from './hooks';
import { closePanels, openLauncher, shellStore, togglePanel } from './shellState';
import { closeWindow, minimizeAll, minimizeWindow, openApp, setFullscreen, tileWindows, toggleMaximize, wmStore } from './wm';

function useClock(seconds: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), seconds ? 1000 : 10_000);
    return () => clearInterval(id);
  }, [seconds]);
  return now;
}

export function exitInfiniti() {
  closePanels();
  if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  shellStore.set({ exited: true });
}

function MenuEntry({ icon, label, sc, onClick, danger }: { icon: string; label: string; sc?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      className={`menu-item ${danger ? 'danger' : ''}`}
      role="menuitem"
      onClick={() => {
        closePanels();
        onClick();
      }}
    >
      <Icon name={icon} size={15} />
      {label}
      {sc && <span className="sc">{sc}</span>}
    </button>
  );
}

export function MenuBar({ onStopHands, onStopVoice, onToggleHands, onToggleVoice }: { onStopHands: () => void; onStopVoice: () => void; onToggleHands: () => void; onToggleVoice: () => void }) {
  const panel = useStore(shellStore, (s) => s.panel);
  const active = useStore(permStore, (s) => s.active);
  const hands = useStore(handStatus, (s) => ({ state: s.state, paused: s.controlPaused }));
  const voice = useStore(voiceStore, (s) => ({ mode: s.mode, clap: s.clap }));
  const orb = useStore(assistantStore, (s) => s.state);
  const unread = useStore(notifyStore, (s) => s.items.filter((i) => !i.read).length);
  const focusedWin = useStore(wmStore, (s) => s.windows.find((w) => w.id === s.focused));
  const seconds = useSettings((s) => s.clockSeconds);
  const { online, compact } = usePlatform();
  const now = useClock(seconds);
  const app = focusedWin ? getApp(focusedWin.appId) : undefined;

  const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined });
  const date = now.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <header className="menubar" onPointerDown={(e) => e.stopPropagation()}>
      <button className={`mb-item mb-logo ${panel === 'menu' ? 'open' : ''}`} onClick={() => togglePanel('menu')} aria-haspopup="menu" aria-expanded={panel === 'menu'}>
        <LogoMark size={18} className="mb-logo-mark" />
        <span className="mb-hide-compact">INFINITI</span>
      </button>
      {panel === 'menu' && (
        <div className="mb-menu" style={{ left: 8 }} role="menu">
          <MenuEntry icon="info" label="Ueber INFINITI" onClick={() => openApp('settings', { tab: 'about' })} />
          <MenuEntry icon="settings" label="Einstellungen" sc="Alt+," onClick={() => openApp('settings')} />
          <MenuEntry icon="cpu" label="Hardware-Analyse" onClick={() => openApp('settings', { tab: 'hardware' })} />
          <MenuEntry icon="hand" label="Handsteuerung und Kalibrierung" onClick={() => openApp('handcontrol')} />
          <div className="menu-sep" />
          <MenuEntry icon="search" label="Apps und Suche" sc="Strg+K" onClick={() => openLauncher()} />
          <MenuEntry icon="tile" label="Fenster anordnen" sc="Alt+T" onClick={tileWindows} />
          <MenuEntry icon="minus" label="Alle minimieren" sc="Alt+D" onClick={minimizeAll} />
          <div className="menu-sep" />
          <MenuEntry icon="stopCircle" label="Not-Aus (alles stoppen)" sc="3x Esc" danger onClick={() => triggerKillSwitch('Menue')} />
          <MenuEntry icon="logout" label="INFINITI verlassen" onClick={exitInfiniti} />
        </div>
      )}
      {app && (
        <>
          <button className={`mb-item mb-app ${panel === 'appmenu' ? 'open' : ''}`} onClick={() => togglePanel('appmenu')} aria-haspopup="menu">
            {app.name}
          </button>
          {panel === 'appmenu' && focusedWin && (
            <div className="mb-menu" style={{ left: 120 }} role="menu">
              {!app.singleInstance && <MenuEntry icon="plus" label="Neues Fenster" onClick={() => openApp(app.id)} />}
              <MenuEntry icon="minus" label="Minimieren" sc="Alt+M" onClick={() => minimizeWindow(focusedWin.id)} />
              {!compact && <MenuEntry icon="maximize" label={focusedWin.maximized ? 'Wiederherstellen' : 'Maximieren'} sc="Alt+Enter" onClick={() => toggleMaximize(focusedWin.id)} />}
              <MenuEntry icon="fullscreen" label="Vollbild" onClick={() => void setFullscreen(focusedWin.id, true)} />
              <div className="menu-sep" />
              <MenuEntry icon="close" label="Fenster schliessen" sc="Alt+W" onClick={() => void closeWindow(focusedWin.id)} />
            </div>
          )}
        </>
      )}
      {!compact && (
        <button className="mb-item" onClick={() => openLauncher()}>
          <Icon name="grid" size={15} />
          Apps
        </button>
      )}

      <div className="mb-right">
        {active.camera && (
          <button className="mb-sensor cam" onClick={onStopHands} title="Kamera aktiv (Handtracking). Klicken zum Stoppen.">
            <span className="dot" />
            <Icon name="camera" size={13} />
            <span className="mb-hide-compact">Kamera</span>
          </button>
        )}
        {active.microphone && (
          <button className="mb-sensor mic" onClick={onStopVoice} title="Mikrofon aktiv. Klicken zum Stoppen.">
            <span className="dot" />
            <Icon name="mic" size={13} />
            <span className="mb-hide-compact">{voice.mode === 'wake' ? 'Wake Word' : voice.clap ? 'Klatschen' : 'Mikrofon'}</span>
          </button>
        )}
        {active.ai && (
          <span className="mb-sensor ai" title="Eine Anfrage an den KI-Dienst laeuft">
            <span className="dot" />
            KI
          </span>
        )}
        {active.network && (
          <span className="mb-sensor net" title="Internet-Recherche laeuft">
            <span className="dot" />
            Web
          </span>
        )}
        <button
          className="mb-item"
          onClick={onToggleHands}
          title={hands.state === 'running' ? (hands.paused ? 'Handsteuerung pausiert' : 'Handsteuerung aktiv') : 'Handsteuerung starten'}
          aria-label="Handsteuerung"
          style={{ color: hands.state === 'running' ? (hands.paused ? 'var(--warn)' : 'var(--ok)') : undefined }}
        >
          <Icon name="hand" size={16} />
        </button>
        <button className="mb-item" onClick={onToggleVoice} title={voice.mode !== 'off' ? 'Sprachsteuerung beenden' : 'Sprachbefehl'} aria-label="Sprachsteuerung" style={{ color: voice.mode !== 'off' ? 'var(--warn)' : undefined }}>
          <Icon name={voice.mode !== 'off' ? 'mic' : 'micOff'} size={16} />
        </button>
        <button className="mb-item" onClick={() => openApp('assistant')} title={`Assistent: ${ORB_LABEL[orb]}`} aria-label="Assistent">
          <Icon name="sparkle" size={16} />
        </button>
        <span className="mb-item mb-hide-compact" title={online ? 'Online' : 'Offline: KI und Recherche pausieren, alles andere funktioniert'} style={{ cursor: 'default', color: online ? undefined : 'var(--warn)' }}>
          <Icon name={online ? 'wifi' : 'wifiOff'} size={16} />
        </span>
        <button className={`mb-item ${panel === 'control' ? 'open' : ''}`} onClick={() => togglePanel('control')} aria-label="Kontrollzentrum" title="Kontrollzentrum">
          <Icon name="sliders" size={16} />
        </button>
        <button className={`mb-item mb-clock ${panel === 'notifications' ? 'open' : ''}`} onClick={() => togglePanel('notifications')} title="Mitteilungen">
          <span className="mb-hide-compact">{date}</span>
          {time}
          {unread > 0 && <span className="ui-badge accent" style={{ height: 17, padding: '0 6px' }}>{unread}</span>}
        </button>
      </div>
    </header>
  );
}
