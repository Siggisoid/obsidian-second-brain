// Settings section: AI providers, endpoint, limits and research.
import { useEffect, useState } from 'react';
import {
  AIError,
  builtinAvailability,
  chat,
  downloadBuiltin,
  isLoopbackUrl,
  keyStore,
  providerStatuses,
  resolveProvider,
  setSessionKey,
  usageStore,
  usageToday,
  type ProviderStatus,
} from '../../assistant/providers';
import { platformStore } from '../../core/platform';
import { permStore } from '../../core/permissions';
import { updateSettings, useSettings, type Settings } from '../../core/settings';
import { useStore } from '../../core/store';
import { Button, Field, Select, Slider, Toggle } from '../../ui';
import { Icon } from '../../ui/icons';
import { Row, Section } from './parts';

const PRESETS = [
  { label: 'Ollama (lokal)', endpoint: 'http://localhost:11434/v1', model: 'llama3.2' },
  { label: 'LM Studio (lokal)', endpoint: 'http://localhost:1234/v1', model: '' },
  { label: 'INFINITI-Proxy', endpoint: 'http://localhost:8787/v1', model: '' },
];

export function AISection() {
  const ai = useSettings((s) => s.ai);
  const host = useStore(platformStore, (p) => p.host);
  const hasKey = useStore(keyStore, (k) => k.hasKey);
  useStore(usageStore);
  const aiGrant = useStore(permStore, (p) => p.grants.ai);
  const [statuses, setStatuses] = useState<ProviderStatus[]>([]);
  const [keyInput, setKeyInput] = useState('');
  const [test, setTest] = useState<{ state: 'idle' | 'running' | 'ok' | 'fail'; text: string }>({ state: 'idle', text: '' });
  const [download, setDownload] = useState<number | null>(null);

  const refresh = () => void providerStatuses().then(setStatuses);
  useEffect(refresh, [ai.provider, ai.endpoint, hasKey]);

  const runTest = async () => {
    setTest({ state: 'running', text: 'Sende Testanfrage ...' });
    const r = await resolveProvider();
    if (!r.id) {
      setTest({ state: 'fail', text: r.reason });
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      const text = await chat(r.id, {
        system: 'Du bist ein Verbindungstest. Antworte nur mit einem kurzen deutschen Satz.',
        messages: [{ role: 'user', content: 'Bitte bestätige kurz, dass du erreichbar bist.' }],
        tools: [],
        signal: ctrl.signal,
      });
      setTest({ state: 'ok', text: `Antwort: ${text.trim().slice(0, 200) || '(leer)'}` });
    } catch (e) {
      setTest({ state: 'fail', text: e instanceof AIError || e instanceof Error ? e.message : String(e) });
    } finally {
      clearTimeout(timer);
    }
  };

  const builtin = statuses.find((s) => s.info.id === 'builtin');
  const endpointWarn = ai.endpoint && !isLoopbackUrl(ai.endpoint) && !ai.endpoint.startsWith('https://') ? 'Unverschlüsselte Verbindung: Für entfernte Endpunkte bitte https verwenden.' : '';

  return (
    <>
      <Section
        title="KI-Dienst"
        desc="Die KI ist optional und nur online bzw. mit einem lokalen Modell verfügbar. Ohne KI funktionieren alle Apps und viele Sprachbefehle trotzdem. Es werden keine kostenpflichtigen Anfragen ohne deine Zustimmung gestellt."
      >
        <Row label="Anbieter" hint="Automatisch wählt Claude in der Claude-App, sonst die Browser-KI auf dem Gerät, sonst deinen Endpunkt.">
          <Select
            value={ai.provider}
            onChange={(v) => updateSettings('ai', { provider: v as Settings['ai']['provider'] })}
            options={[
              { value: 'auto', label: 'Automatisch' },
              { value: 'claude', label: 'Claude (Claude-App)' },
              { value: 'builtin', label: 'Browser-KI auf dem Gerät' },
              { value: 'openai', label: 'Eigener Endpunkt' },
              { value: 'off', label: 'Aus' },
            ]}
          />
        </Row>
        <div className="st-providers">
          {statuses.map((s) => (
            <div key={s.info.id} className={`st-provider ${s.ready ? 'ready' : ''}`}>
              <Icon name={s.ready ? 'check' : 'info'} size={16} />
              <div>
                <b>{s.info.label}</b>
                <span>{s.reason}</span>
                <span className="st-tags">
                  {s.info.local ? 'Daten bleiben auf dem Gerät' : 'Online'} · {s.info.tools ? 'kann Apps steuern' : 'nur Antworten'}
                </span>
              </div>
            </div>
          ))}
        </div>
        {builtin && !builtin.ready && builtin.reason.startsWith('Verfügbar') && (
          <Row label="Browser-KI herunterladen" hint={download !== null ? `Download: ${Math.round(download * 100)} %` : 'Einmaliger Download des Modells durch den Browser (mehrere GB). Danach offline und kostenlos.'}>
            <Button
              icon="download"
              onClick={async () => {
                setDownload(0);
                const ok = await downloadBuiltin((p) => setDownload(p));
                setDownload(null);
                if (ok) await builtinAvailability();
                refresh();
              }}
            >
              Herunterladen
            </Button>
          </Row>
        )}
        <Row label="Verbindung testen" hint={test.text || 'Schickt eine kurze Testfrage an den aktiven Anbieter (zählt als eine Anfrage).'}>
          <Button icon="bolt" disabled={test.state === 'running'} onClick={() => void runTest()}>
            Testen
          </Button>
        </Row>
      </Section>

      {host !== 'artifact' && (
        <Section
          title="Eigener Endpunkt"
          desc="Jeder OpenAI-kompatible Dienst: lokal (Ollama, LM Studio) oder über den mitgelieferten INFINITI-Proxy, der deinen Anbieter-Schlüssel auf dem Server hält."
        >
          <div className="st-presets">
            {PRESETS.map((p) => (
              <Button key={p.label} size="sm" onClick={() => updateSettings('ai', { endpoint: p.endpoint, model: p.model || ai.model })}>
                {p.label}
              </Button>
            ))}
          </div>
          <Field label="Basis-URL" hint={endpointWarn || 'Zum Beispiel http://localhost:11434/v1'}>
            <input className="ui-input" value={ai.endpoint} spellCheck={false} placeholder="https://..." onChange={(e) => updateSettings('ai', { endpoint: e.target.value.trim() })} />
          </Field>
          <Field label="Modell" hint="Name des Modells beim Anbieter, z. B. llama3.2 oder gemini-2.5-flash. Beim Proxy leer lassen, um dessen Standard zu nutzen.">
            <input className="ui-input" value={ai.model} spellCheck={false} onChange={(e) => updateSettings('ai', { model: e.target.value.trim() })} />
          </Field>
          <Field
            label="Persönlicher Schlüssel (optional, nur diese Sitzung)"
            hint="Wird nur im Arbeitsspeicher gehalten und nie gespeichert. Sicherer ist der INFINITI-Proxy, dann bleibt der Schlüssel auf deinem Server."
          >
            <div className="st-inline">
              <input
                className="ui-input"
                type="password"
                autoComplete="off"
                value={keyInput}
                placeholder={hasKey ? 'Schlüssel ist für diese Sitzung gesetzt' : 'sk-...'}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <Button
                disabled={!keyInput.trim()}
                onClick={() => {
                  setSessionKey(keyInput);
                  setKeyInput('');
                }}
              >
                Setzen
              </Button>
              {hasKey && <Button onClick={() => setSessionKey('')}>Entfernen</Button>}
            </div>
          </Field>
        </Section>
      )}

      <Section title="Grenzen und Zustimmung">
        <Row label="Tageslimit für Online-Anfragen" hint={`Heute genutzt: ${usageToday()} von ${ai.dailyLimit}. Schützt vor unbeabsichtigtem Verbrauch von Kontingenten.`}>
          <Slider value={ai.dailyLimit} onChange={(v) => updateSettings('ai', { dailyLimit: Math.round(v) })} min={5} max={500} step={5} format={(v) => String(Math.round(v))} />
        </Row>
        <Row
          label="Kostenhinweis für eigene Endpunkte"
          hint={ai.costConsent ? 'Bestätigt. Du kannst den Hinweis erneut anzeigen lassen.' : 'Wird vor der ersten Anfrage an einen entfernten Endpunkt angezeigt.'}
        >
          {ai.costConsent && <Button onClick={() => updateSettings('ai', { costConsent: false })}>Erneut fragen</Button>}
        </Row>
        <Row label="Zustimmung zur KI-Nutzung" hint={aiGrant === 'granted' ? 'Erteilt. Widerrufen unter Datenschutz.' : aiGrant === 'denied' ? 'Abgelehnt. Beim nächsten Versuch wird erneut gefragt.' : 'Wird bei der ersten Anfrage abgefragt.'} />
        <Row label="Internet-Recherche (Wikipedia)" hint="Der Assistent darf Begriffe bei Wikipedia nachschlagen. Gesendet wird nur der Suchbegriff.">
          <Toggle checked={ai.research} onChange={(v) => updateSettings('ai', { research: v })} />
        </Row>
      </Section>
    </>
  );
}
