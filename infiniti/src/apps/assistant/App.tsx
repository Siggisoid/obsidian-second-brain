// Assistant window: chat with the orb, research sources, executed actions,
// running timers and voice input.
import { useEffect, useRef, useState } from 'react';
import { OrbCanvas } from '../../assistant/OrbCanvas';
import { RichText } from '../../assistant/RichText';
import { cancelAssistant, cancelTimer, clearChat, ask, formatDuration, timerStore } from '../../assistant/engine';
import { keyStore, resolveProvider, resolvedInfo } from '../../assistant/providers';
import { assistantStore, ORB_LABEL, type ChatMessage } from '../../assistant/state';
import { getAction } from '../../core/actions';
import { confirmDialog } from '../../core/dialogs';
import { useSettings } from '../../core/settings';
import { basename } from '../../core/storage/vfs';
import { useStore } from '../../core/store';
import { listenOnce, stopVoice } from '../../input/voice/engine';
import { voiceStore } from '../../input/voice/state';
import { openApp, openFile } from '../../shell/wm';
import { Button, IconButton } from '../../ui';
import { Icon } from '../../ui/icons';
import type { AppProps } from '../types';
import './assistant.css';

const SUGGESTIONS = [
  { icon: 'help', text: 'Was kannst du?' },
  { icon: 'note', text: 'Notiz: Ideen für das Wochenende' },
  { icon: 'clock', text: 'Timer 10 Minuten für Pause' },
  { icon: 'globe', text: 'Recherchiere Polarlichter' },
  { icon: 'tile', text: 'Ordne die Fenster an' },
  { icon: 'piano', text: 'Öffne das Klavier' },
  { icon: 'cube', text: 'Öffne das 3D Studio' },
  { icon: 'moon', text: 'Dunkles Design' },
];

function useProviderLabel(): string {
  const ai = useSettings((s) => s.ai);
  const hasKey = useStore(keyStore, (k) => k.hasKey);
  const [label, setLabel] = useState('...');
  useEffect(() => {
    let alive = true;
    void resolveProvider().then(async (r) => {
      const l = r.id ? (await resolvedInfo(r.id)).label : 'Nur Offline-Befehle';
      if (alive) setLabel(l);
    });
    return () => {
      alive = false;
    };
  }, [ai.provider, ai.endpoint, ai.model, hasKey]);
  return label;
}

function Timers() {
  const timers = useStore(timerStore, (s) => s.timers);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timers.length) return;
    const h = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(h);
  }, [timers.length]);
  if (!timers.length) return null;
  return (
    <div className="as-timers">
      {timers.map((t) => {
        const left = Math.max(0, Math.round((t.ends - Date.now()) / 1000));
        const pct = 100 - (left / t.seconds) * 100;
        return (
          <div className="as-timer" key={t.id} style={{ '--pct': `${pct}%` } as React.CSSProperties}>
            <Icon name="clock" size={15} />
            <span className="as-timer-label">{t.label}</span>
            <b>{left >= 3600 ? formatDuration(left) : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</b>
            <IconButton icon="close" label={`Timer ${t.label} abbrechen`} onClick={() => cancelTimer(t.id)} />
          </div>
        );
      })}
    </div>
  );
}

function Message({ m }: { m: ChatMessage }) {
  return (
    <div className={`as-msg ${m.role} ${m.error ? 'error' : ''}`}>
      <div className="as-bubble">
        {m.pending && !m.text ? (
          <span className="as-typing" aria-label="Assistent denkt nach">
            <i />
            <i />
            <i />
          </span>
        ) : m.role === 'user' ? (
          <p>{m.text}</p>
        ) : (
          <RichText text={m.text} />
        )}
        {m.files && m.files.length > 0 && (
          <div className="as-files">
            {m.files.map((p) => (
              <button key={p} className="as-chip" onClick={() => openFile(p)} title={p}>
                <Icon name="file" size={13} />
                {basename(p)}
                <span className="as-chip-path">{p.slice(0, p.length - basename(p).length - 1) || '/'}</span>
              </button>
            ))}
          </div>
        )}
        {m.actions && m.actions.length > 0 && (
          <div className="as-actions">
            {m.actions.map((a, i) => (
              <span key={i} className={`ui-badge ${a.ok ? 'ok' : 'warn'}`} title={a.message}>
                <Icon name={a.ok ? 'check' : 'alert'} size={11} />
                {getAction(a.id)?.title ?? a.id}
              </span>
            ))}
          </div>
        )}
        {m.sources && m.sources.length > 0 && (
          <div className="as-sources">
            <span>Quellen:</span>
            {m.sources.map((s) =>
              s.url.startsWith('https://') ? (
                <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
              ) : null,
            )}
          </div>
        )}
        {m.cta && (
          <Button size="sm" variant="primary" icon="settings" onClick={() => openApp(m.cta!.app, m.cta!.args)}>
            {m.cta.label}
          </Button>
        )}
      </div>
      {m.role === 'assistant' && !m.pending && m.provider && <div className="as-meta">{m.provider}</div>}
    </div>
  );
}

export default function AssistantApp({ args, argsRev }: AppProps) {
  const { messages, state, busy } = useStore(assistantStore, (s) => ({ messages: s.messages, state: s.state, busy: s.busy }));
  const voice = useStore(voiceStore, (v) => ({ mode: v.mode, interim: v.interim, error: v.error }));
  const name = useSettings((s) => s.user.name);
  const provider = useProviderLabel();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const handledRev = useRef(-1);

  useEffect(() => {
    const prompt = typeof args?.prompt === 'string' ? args.prompt : '';
    const rev = argsRev ?? 0;
    if (prompt && handledRev.current !== rev) {
      handledRev.current = rev;
      void ask(prompt);
    }
  }, [args, argsRev]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const send = (value = text) => {
    const v = value.trim();
    if (!v) return;
    setText('');
    void ask(v);
  };

  const listening = voice.mode === 'command' || voice.mode === 'dictation';

  return (
    <div className="app-root as-root">
      <header className="as-head">
        <div className="as-orb" data-state={state}>
          <OrbCanvas state={state} size={64} />
        </div>
        <div className="as-title">
          <h2>{name ? `Hallo ${name}` : 'INFINITI Assistent'}</h2>
          <div className="as-sub">
            <span className={`as-state s-${state}`}>{ORB_LABEL[state]}</span>
            <span className="ui-badge" title="Aktiver KI-Dienst">
              <Icon name={provider === 'Nur Offline-Befehle' ? 'wifiOff' : 'sparkle'} size={11} />
              {provider}
            </span>
          </div>
        </div>
        <div className="as-head-btns">
          <IconButton
            icon="trash"
            label="Verlauf löschen"
            disabled={!messages.length}
            onClick={async () => {
              if (await confirmDialog({ title: 'Verlauf löschen?', message: 'Alle Nachrichten in diesem Chat werden entfernt.', confirmLabel: 'Löschen', danger: true })) clearChat();
            }}
          />
          <IconButton icon="settings" label="KI-Einstellungen" onClick={() => openApp('settings', { tab: 'ai' })} />
        </div>
      </header>
      <Timers />
      <div className="as-list" ref={listRef} aria-live="polite">
        {messages.length === 0 ? (
          <div className="as-empty">
            <p>Frag mich etwas, gib mir einen Auftrag oder sprich mit mir. Viele Befehle funktionieren auch offline.</p>
            <div className="as-suggest">
              {SUGGESTIONS.map((s) => (
                <button key={s.text} onClick={() => send(s.text)}>
                  <Icon name={s.icon} size={15} />
                  {s.text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <Message key={m.id} m={m} />)
        )}
      </div>
      {(listening || voice.interim) && (
        <div className="as-listening">
          <span className="as-wave" aria-hidden>
            <i />
            <i />
            <i />
            <i />
          </span>
          {voice.interim ? `"${voice.interim}"` : 'Ich höre zu ...'}
        </div>
      )}
      <form
        className="as-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <IconButton
          icon={listening ? 'micOff' : 'mic'}
          label={listening ? 'Zuhören beenden' : 'Spracheingabe'}
          active={listening}
          onClick={() => {
            // listenOnce must start synchronously from this click (Claude viewer dictation).
            if (listening) stopVoice();
            else void listenOnce();
          }}
        />
        <textarea
          ref={inputRef}
          value={text}
          rows={1}
          placeholder="Nachricht an INFINITI ..."
          aria-label="Nachricht an den Assistenten"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {busy ? (
          <IconButton icon="stopCircle" label="Antwort stoppen" onClick={() => cancelAssistant()} />
        ) : (
          <IconButton icon="send" label="Senden" disabled={!text.trim()} onClick={() => send()} />
        )}
      </form>
    </div>
  );
}
