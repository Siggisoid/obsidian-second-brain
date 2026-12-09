import { useState } from 'react';
import { triggerKillSwitch } from '../core/killswitch';
import { clearNotifications, markAllRead, notifyStore } from '../core/notifications';
import { resolvedTheme, updateSettings, useSettings } from '../core/settings';
import { useStore } from '../core/store';
import { formatDateTime } from '../core/util';
import { handStatus } from '../input/hands/service';
import { toggleHands, toggleVoice } from '../input/controller';
import { keyboardStore, toggleKeyboard } from '../input/hands/keyboard';
import { voiceStore } from '../input/voice/state';
import { Segmented, Slider, Swatches } from '../ui';
import { Icon } from '../ui/icons';
import { closePanels } from './shellState';
import { fullscreenRefused } from '../core/activation';
import { openApp } from './wm';

function Tile({ icon, title, sub, on, onClick, wide }: { icon: string; title: string; sub: string; on?: boolean; onClick: () => void; wide?: boolean }) {
  return (
    <button className={`cc-tile ${on ? 'on' : ''} ${wide ? 'cc-wide' : ''}`} onClick={onClick} aria-pressed={on}>
      <span className="ic">
        <Icon name={icon} size={17} />
      </span>
      <span>
        <b>{title}</b>
        <small>{sub}</small>
      </span>
    </button>
  );
}

export function ControlCenter() {
  const theme = useSettings((s) => resolvedTheme(s));
  const s = useSettings((x) => ({ master: x.audio.master, glass: x.glass, accent: x.accent, particles: x.particles, tier: x.performance.tier }));
  const hands = useStore(handStatus, (h) => h.state);
  const voice = useStore(voiceStore, (v) => v.mode);
  const dnd = useStore(notifyStore, (n) => n.dnd);
  const kbOpen = useStore(keyboardStore, (k) => k.open);
  const [full, setFull] = useState(!!document.fullscreenElement);

  return (
    <>
      <div className="overlay-scrim" style={{ background: 'transparent', backdropFilter: 'none' }} onPointerDown={closePanels} />
      <div className="panel-pop" role="dialog" aria-label="Kontrollzentrum">
        <div className="cc-grid">
          <Tile icon="hand" title="Handsteuerung" sub={hands === 'running' ? 'Kamera aktiv' : hands === 'loading' ? 'Startet' : 'Aus'} on={hands === 'running'} onClick={() => void toggleHands()} />
          <Tile icon="keyboard" title="Tastatur" sub={kbOpen ? 'Eingeblendet' : 'Bildschirm'} on={kbOpen} onClick={() => toggleKeyboard()} />
          <Tile icon="mic" title="Sprache" sub={voice === 'off' ? 'Aus' : voice === 'wake' ? 'Wake Word' : 'Hört zu'} on={voice !== 'off'} onClick={() => void toggleVoice()} />
          <Tile
            icon={theme === 'dark' ? 'moon' : 'sun'}
            title={theme === 'dark' ? 'Dunkel' : 'Hell'}
            sub="Erscheinungsbild"
            on={theme === 'dark'}
            onClick={() => updateSettings('theme', theme === 'dark' ? 'light' : 'dark')}
          />
          <Tile icon="bell" title="Nicht stören" sub={dnd ? 'Ein' : 'Aus'} on={dnd} onClick={() => notifyStore.set({ dnd: !dnd })} />
          <Tile
            icon={full ? 'exitFullscreen' : 'fullscreen'}
            title="Vollbild"
            sub={full ? 'Ein' : 'Aus'}
            on={full}
            onClick={async () => {
              try {
                if (document.fullscreenElement) await document.exitFullscreen();
                else await document.documentElement.requestFullscreen();
              } catch {
                fullscreenRefused();
              }
              setFull(!!document.fullscreenElement);
            }}
          />
          <Tile icon="sparkle" title="Partikel" sub={s.particles ? 'Ein' : 'Aus'} on={s.particles} onClick={() => updateSettings('particles', !s.particles)} />
          <div className="cc-wide ui-panel" style={{ display: 'grid', gap: 12 }}>
            <Slider label="Lautstärke" value={s.master} onChange={(v) => updateSettings('audio', { master: v })} format={(v) => `${Math.round(v * 100)} %`} />
            <Slider label="Glas-Effekt" value={s.glass} onChange={(v) => updateSettings('glass', v)} format={(v) => `${Math.round(v * 100)} %`} />
            <div className="ui-field">
              <span className="ui-label">Akzentfarbe</span>
              <Swatches value={s.accent} onChange={(c) => updateSettings('accent', c)} colors={['#4f8cff', '#9b6bff', '#22d3ee', '#34d399', '#ff9f43', '#ff5c7a']} />
            </div>
            <div className="ui-field">
              <span className="ui-label">Leistung</span>
              <Segmented
                value={s.tier}
                onChange={(v) => updateSettings('performance', { tier: v })}
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: 'low', label: 'Sparsam' },
                  { value: 'medium', label: 'Mittel' },
                  { value: 'high', label: 'Hoch' },
                ]}
              />
            </div>
          </div>
          <button
            className="cc-tile cc-kill"
            onClick={() => {
              closePanels();
              triggerKillSwitch('Kontrollzentrum');
            }}
          >
            <Icon name="stopCircle" size={18} /> Not-Aus: Kamera, Mikrofon, KI und Ton sofort stoppen
          </button>
          <button
            className="cc-tile cc-wide"
            style={{ justifyContent: 'center' }}
            onClick={() => {
              closePanels();
              openApp('settings');
            }}
          >
            <Icon name="settings" size={16} /> Alle Einstellungen
          </button>
        </div>
      </div>
    </>
  );
}

export function NotificationCenter() {
  const items = useStore(notifyStore, (n) => n.items);
  const now = new Date();
  return (
    <>
      <div className="overlay-scrim" style={{ background: 'transparent', backdropFilter: 'none' }} onPointerDown={() => { markAllRead(); closePanels(); }} />
      <div className="panel-pop" role="dialog" aria-label="Mitteilungen">
        <div className="ui-row between" style={{ marginBottom: 12 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 300, lineHeight: 1 }}>
              {now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
            </div>
            <div className="ui-muted">{now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
          </div>
          {items.length > 0 && (
            <button className="ui-btn sm ghost" onClick={clearNotifications}>
              Alle löschen
            </button>
          )}
        </div>
        {items.length === 0 && <div className="ui-empty">Keine Mitteilungen</div>}
        <div style={{ display: 'grid', gap: 8 }}>
          {items.map((n) => (
            <div key={n.id} className="ui-panel" style={{ padding: '10px 12px', opacity: n.read ? 0.75 : 1 }}>
              <div className="ui-row between">
                <b style={{ fontSize: 13 }}>{n.title}</b>
                <span className="ui-muted" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                  {formatDateTime(n.t)}
                </span>
              </div>
              {n.body && <div className="ui-muted selectable" style={{ fontSize: 12.5, marginTop: 2 }}>{n.body}</div>}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
