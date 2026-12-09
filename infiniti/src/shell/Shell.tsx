import { useEffect, useState } from 'react';
import { registerAppActions, runFirstRunHooks } from '../apps/registry';
import { bus, EV } from '../core/bus';
import { analyzeHardware } from '../core/hardware';
import { installKillSwitchHotkey } from '../core/killswitch';
import { notify } from '../core/notifications';
import { claudeCap, isArtifact, platformStore } from '../core/platform';
import { getSettings, updateSettings, useSettings } from '../core/settings';
import { safeStorage } from '../core/util';
import { runAutoBackup } from '../core/storage/backup';
import { vfs, vfsVersion } from '../core/storage/vfs';
import { useStore } from '../core/store';
import { HandCursor } from '../input/hands/HandCursor';
import { toggleKeyboard } from '../input/hands/keyboard';
import { handStatus, startHands, stopHands } from '../input/hands/service';
import { stopVoiceNow, toggleHands, toggleVoice } from '../input/controller';
import { startClapDetection, startWakeWord } from '../input/voice/engine';
import { permStore } from '../core/permissions';
import { initAssistant } from '../assistant/engine';
import { Orb } from '../assistant/Orb';
import { Button, Segmented } from '../ui';
import { Icon } from '../ui/icons';
import { LogoMark } from './AppTile';
import { ControlCenter, NotificationCenter } from './ControlCenter';
import { Dock } from './Dock';
import { usePlatform } from './hooks';
import { Launcher } from './Launcher';
import { MenuBar } from './MenuBar';
import { ContextMenu, Dialogs, Toasts } from './Overlays';
import { closePanels, openLauncher, shellStore } from './shellState';
import { registerSystemActions } from './systemActions';
import { HandKeyboard } from './HandKeyboard';
import { HandPicker } from './HandPicker';
import { DesktopIcons, Widgets } from './Widgets';
import { Wallpaper } from './Wallpaper';
import { Window } from './Window';
import { closeWindow, cycleWindows, minimizeAll, minimizeWindow, openApp, restoreSession, tileWindows, toggleMaximize, wmStore } from './wm';

/** Held hand gestures (see src/input/hands/holds.ts). */
function runHandShortcut(action: string) {
  if (action === 'launcher') {
    if (shellStore.get().panel === 'launcher') closePanels();
    else openLauncher('');
  } else if (action === 'keyboard') toggleKeyboard();
}

const AUTO_ASKED = 'infiniti.hands.autoAsked';

/**
 * The first time hand control runs with the camera allowed permanently,
 * offer to start it with INFINITI so it can be used without mouse or keyboard
 * from then on. Asked once; the switch is in Settings > Kamera und Hände.
 */
function offerHandAutoStart() {
  return handStatus.subscribe((h) => {
    if (h.state !== 'running' || h.source !== 'camera') return;
    if (getSettings().hand.autoStart || permStore.get().remembered.camera !== 'granted' || safeStorage.get(AUTO_ASKED)) return;
    safeStorage.set(AUTO_ASKED, '1');
    notify({
      title: 'Nur mit der Hand bedienen?',
      body: 'Handsteuerung bei jedem Start automatisch einschalten. Die Kamera-Anzeige in der Menüleiste leuchtet dann.',
      tone: 'info',
      duration: 14000,
      action: { label: 'Automatisch starten', run: () => updateSettings('hand', { autoStart: true }) },
    });
  });
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const focused = wmStore.get().focused;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (shellStore.get().panel === 'launcher') closePanels();
        else openLauncher();
        return;
      }
      if (!e.altKey || mod) return;
      const k = e.key.toLowerCase();
      const map: Record<string, () => void> = {
        ' ': () => openLauncher(),
        t: tileWindows,
        d: minimizeAll,
        a: () => void openApp('assistant'),
        ',': () => void openApp('settings'),
        '`': cycleWindows,
        h: () => void toggleHands(),
        v: () => void toggleVoice(),
        w: () => focused && void closeWindow(focused),
        m: () => focused && minimizeWindow(focused),
        enter: () => focused && toggleMaximize(focused),
      };
      const fn = map[k];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function Boot({ done }: { done: boolean }) {
  return (
    <div className={`boot ${done ? 'done' : ''}`} aria-hidden={done}>
      <LogoMark size={120} className="boot-mark" />
      <div className="boot-name">INFINITI</div>
      <div className="boot-bar">
        <i />
      </div>
    </div>
  );
}

function ExitScreen() {
  const { pwa } = usePlatform();
  return (
    <div className="exit-screen">
      <LogoMark size={64} />
      <h1 style={{ fontSize: 30 }}>Du hast INFINITI verlassen</h1>
      <p>Kamera, Mikrofon und Sprachausgabe sind gestoppt. Dein Betriebssystem ist wieder vollständig nutzbar; du kannst diesen Tab oder dieses Fenster einfach schließen. Deine Dateien bleiben lokal gespeichert.</p>
      <div className="ui-row" style={{ justifyContent: 'center' }}>
        <Button variant="primary" size="lg" icon="arrowLeft" onClick={() => shellStore.set({ exited: false })}>
          Zurück zu INFINITI
        </Button>
        {pwa && (
          <Button size="lg" icon="close" onClick={() => window.close()}>
            Fenster schließen
          </Button>
        )}
      </div>
    </div>
  );
}

function Welcome({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const theme = useSettings((s) => s.theme);
  return (
    <div className="dialog-wrap" style={{ zIndex: 9700 }}>
      <div className="dialog" style={{ width: 'min(560px, 100%)' }}>
        <div className="dialog-head">
          <LogoMark size={40} />
          <h3 style={{ fontSize: 24 }}>Willkommen bei INFINITI</h3>
        </div>
        <p>Eine eigene Computer-Umgebung mit Fenstern, Apps, KI-Assistent, Hand- und Sprachsteuerung, 3D Studio und AIR Music Studio. Alles läuft lokal in diesem Browser.</p>
        <ul>
          <li>Kamera und Mikrofon starten nur, wenn du es erlaubst. Aktive Sensoren siehst du immer oben rechts.</li>
          <li>Die KI arbeitet online und erst nach deiner Zustimmung. Ohne Internet bleibt alles andere nutzbar.</li>
          <li>Not-Aus: dreimal Esc drücken oder den roten Knopf im Kontrollzentrum nutzen.</li>
          <li>Suche und Apps: Strg+K. Zurück zum Betriebssystem: INFINITI-Menü oben links.</li>
        </ul>
        <label className="ui-field">
          <span className="ui-label">Wie darf dich der Assistent nennen? (optional)</span>
          <input className="ui-input" id="welcome-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
        </label>
        <div className="ui-field">
          <span className="ui-label">Erscheinungsbild</span>
          <Segmented
            value={theme}
            onChange={(v) => updateSettings('theme', v)}
            options={[
              { value: 'dark', label: 'Dunkel', icon: 'moon' },
              { value: 'light', label: 'Hell', icon: 'sun' },
              { value: 'auto', label: 'System' },
            ]}
          />
        </div>
        <div className="dialog-btns">
          <Button
            variant="primary"
            size="lg"
            onClick={() => {
              updateSettings('user', { name: name.trim() });
              updateSettings('onboardingDone', true);
              onDone();
            }}
          >
            Los geht's
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Shell() {
  useShortcuts();
  const windows = useStore(wmStore, (s) => s.windows.map((w) => w.id));
  const { panel, exited, killFlash } = useStore(shellStore, (s) => ({ panel: s.panel, exited: s.exited, killFlash: s.killFlash }));
  const ready = useStore(vfsVersion, (s) => s.ready);
  const onboardingDone = useSettings((s) => s.onboardingDone);
  const { compact } = usePlatform();
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    const t0 = performance.now();
    registerSystemActions();
    registerAppActions();
    initAssistant();
    const offKill = installKillSwitchHotkey();
    const offKillBus = bus.on(EV.killSwitch, () => shellStore.set({ killFlash: Date.now() }));
    const offHandsOffer = offerHandAutoStart();
    (async () => {
      await vfs.ready();
      await runFirstRunHooks();
      if (!vfs.persistent) notify({ title: 'Speicher nur temporär', body: 'Diese Umgebung erlaubt keinen dauerhaften Speicher. Sichere wichtige Dateien über Einstellungen > Speicher.', tone: 'warn', duration: 9000 });
      if (getSettings().onboardingDone) restoreSession();
      const wait = Math.max(0, 900 - (performance.now() - t0));
      setTimeout(() => setBooted(true), wait);
      if (isArtifact()) for (const c of ['sample', 'downloads', 'tts', 'dictation']) void claudeCap(c);
      setTimeout(() => void analyzeHardware(), 2500);
      // Wake word and double clap resume only if the user enabled them and allowed
      // the microphone permanently; the menu bar shows the open microphone.
      // Hand control starts by itself only if the user switched that on and
      // allowed the camera permanently; the menu bar shows the active camera.
      if (!isArtifact() && getSettings().hand.autoStart && permStore.get().remembered.camera === 'granted') {
        setTimeout(() => {
          void startHands('camera').then((ok) => {
            if (ok) notify({ title: 'Handsteuerung aktiv', body: 'Die Kamera ist an. Victory-Geste halten öffnet die Suche, Daumen hoch halten die Tastatur. Ausschalten in der Menüleiste.', tone: 'info' });
          });
        }, 1200);
      }
      const v = getSettings().voice;
      if (!isArtifact() && permStore.get().remembered.microphone === 'granted' && (v.wakeWord || v.clap)) {
        setTimeout(() => {
          if (v.wakeWord) void startWakeWord();
          if (v.clap) void startClapDetection();
          notify({ title: 'Mikrofon aktiv', body: v.wakeWord ? 'INFINITI hört auf das Wake Word. Ausschalten in Einstellungen > Mikrofon.' : 'Doppelklatschen ist aktiv. Ausschalten in Einstellungen > Mikrofon.', tone: 'info' });
        }, 1500);
      }
    })();
    const backupTimer = setInterval(() => void runAutoBackup(), 15 * 60 * 1000);
    const onOnline = () => notify({ title: platformStore.get().online ? 'Wieder online' : 'Offline', body: platformStore.get().online ? 'KI und Recherche sind wieder verfügbar.' : 'KI und Recherche pausieren. Alle anderen Funktionen laufen weiter.', tone: platformStore.get().online ? 'success' : 'warn' });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOnline);
    return () => {
      offKill();
      offKillBus();
      offHandsOffer();
      clearInterval(backupTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOnline);
    };
  }, []);

  useEffect(() => {
    if (!exited) return;
    stopHands();
    void stopVoiceNow();
  }, [exited]);

  if (exited) return <ExitScreen />;

  return (
    <div className={`shell ${compact ? 'compact' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <Wallpaper />
      {ready && <DesktopIcons />}
      {ready && <Widgets />}
      <div className="win-layer">
        {windows.map((id) => (
          <Window key={id} id={id} />
        ))}
      </div>
      <MenuBar onStopHands={stopHands} onStopVoice={() => void stopVoiceNow()} onToggleHands={() => void toggleHands()} onToggleVoice={() => void toggleVoice()} />
      <Dock />
      <Orb />
      {panel === 'launcher' && <Launcher />}
      {panel === 'control' && <ControlCenter />}
      {panel === 'notifications' && <NotificationCenter />}
      {(panel === 'menu' || panel === 'appmenu') && <div className="overlay-scrim" style={{ background: 'transparent', backdropFilter: 'none', zIndex: 8999 }} onPointerDown={closePanels} />}
      <Toasts />
      <ContextMenu />
      {booted && !onboardingDone && <Welcome onDone={() => openApp('assistant')} />}
      <Dialogs />
      <HandKeyboard />
      <HandPicker />
      <HandCursor onHold={runHandShortcut} />
      {killFlash > 0 && (
        <div key={killFlash} className="kill-flash">
          <div style={{ position: 'absolute', top: 60, left: '50%', transform: 'translateX(-50%)', background: 'var(--danger)', color: '#fff', padding: '8px 16px', borderRadius: 12, fontWeight: 700, display: 'flex', gap: 8, alignItems: 'center' }}>
            <Icon name="stopCircle" size={18} /> Not-Aus: alle Sensoren, KI und Ton gestoppt
          </div>
        </div>
      )}
      <Boot done={booted} />
    </div>
  );
}
