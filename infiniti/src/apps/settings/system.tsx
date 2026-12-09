// Settings sections: storage and backups, privacy and security, performance.
import { useEffect, useMemo, useState } from 'react';
import { actionLog, clearActionLog, type LogEntry } from '../../core/actionlog';
import { confirmDialog, choiceDialog } from '../../core/dialogs';
import { pickFiles } from '../../core/files';
import { analyzeHardware, hardwareStore, QUALITY } from '../../core/hardware';
import { triggerKillSwitch } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { PERMISSION_INFO, permStore, revokePermission, useActiveSensors, type PermKind } from '../../core/permissions';
import { saveFile } from '../../core/platform';
import { updateSettings, useSettings } from '../../core/settings';
import { createBackup, deleteLocalBackup, getLocalBackup, inspectBackup, listLocalBackups, restoreBackup, runAutoBackup } from '../../core/storage/backup';
import { useVfsVersion, vfs, vfsVersion } from '../../core/storage/vfs';
import { useStore } from '../../core/store';
import { formatBytes, formatDateTime, localDateStamp } from '../../core/util';
import { Button, Segmented, Slider, Toggle } from '../../ui';
import { Icon } from '../../ui/icons';
import { KV, Row, Section } from './parts';

// ------------------------------------------------------------------ storage

export function StorageSection() {
  const st = useSettings((s) => s.storage);
  useVfsVersion();
  const persistent = useStore(vfsVersion, (v) => v.persistent);
  const usage = vfs.usage();
  const trashCount = vfs.list('/Papierkorb').length;
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [backups, setBackups] = useState<{ id: number; created: number; size: number }[]>([]);
  const [busy, setBusy] = useState('');

  const reload = () => {
    void listLocalBackups().then(setBackups);
    void navigator.storage?.estimate?.().then(setEstimate).catch(() => undefined);
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => undefined);
  };
  useEffect(reload, []);

  const download = async () => {
    setBusy('Sicherung wird erstellt ...');
    try {
      const blob = await createBackup();
      await saveFile(blob, `INFINITI-Backup-${localDateStamp()}.zip`);
    } finally {
      setBusy('');
    }
  };

  const restoreFrom = async (blob: Blob, label: string) => {
    let manifest;
    try {
      manifest = await inspectBackup(blob);
    } catch (e) {
      notify({ title: 'Keine gültige Sicherung', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      return;
    }
    const choice = await choiceDialog({
      title: 'Sicherung wiederherstellen?',
      message: `${label}: ${manifest.files} Dateien, ${formatBytes(manifest.bytes)}, erstellt ${formatDateTime(manifest.created)}. Alle aktuellen Dateien werden ersetzt.`,
      tone: 'danger',
      details: ['Tipp: Lade vorher eine Sicherung des aktuellen Stands herunter.'],
      buttons: [
        { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
        { label: 'Nur Dateien', value: 'files', variant: 'ghost' },
        { label: 'Dateien und Einstellungen', value: 'all', variant: 'danger' },
      ],
    });
    if (choice !== 'files' && choice !== 'all') return;
    setBusy('Wird wiederhergestellt ...');
    try {
      await restoreBackup(blob, { settings: choice === 'all' });
      notify({ title: 'Wiederhergestellt', body: 'INFINITI wird neu geladen.', tone: 'success' });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      notify({ title: 'Wiederherstellung fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <Section title="Speicher" desc="INFINITI speichert alles lokal in diesem Browser. Beim Löschen der Browserdaten geht der Inhalt verloren, deshalb gibt es Sicherungen.">
        <KV
          items={[
            ['INFINITI-Dateien', `${usage.files} Dateien, ${usage.dirs} Ordner, ${formatBytes(usage.bytes)}`],
            ['Browser-Speicher', estimate?.quota ? `${formatBytes(estimate.usage ?? 0)} von ${formatBytes(estimate.quota)} belegt` : 'unbekannt'],
            ['Speichermodus', persistent ? (persisted ? 'Dauerhaft (vom Browser geschützt)' : 'Lokal (kann bei Speichermangel geräumt werden)') : 'Nur Arbeitsspeicher (IndexedDB nicht verfügbar)'],
            ['Papierkorb', `${trashCount} Einträge`],
          ]}
        />
        {persisted === false && navigator.storage?.persist && (
          <Row label="Dauerhaften Speicher anfordern" hint="Bittet den Browser, die Daten nicht automatisch zu räumen.">
            <Button
              onClick={async () => {
                const ok = await navigator.storage.persist();
                setPersisted(ok);
                notify({ title: 'Speicher', body: ok ? 'Dauerhafter Speicher ist aktiv.' : 'Der Browser hat abgelehnt. Installiere INFINITI als App, das hilft meistens.', tone: ok ? 'success' : 'info' });
              }}
            >
              Anfordern
            </Button>
          </Row>
        )}
        {trashCount > 0 && (
          <Row label="Papierkorb leeren" hint="Löscht alle Einträge im Papierkorb endgültig.">
            <Button
              variant="danger"
              icon="trash"
              onClick={async () => {
                if (await confirmDialog({ title: 'Papierkorb leeren?', message: `${trashCount} Einträge werden endgültig gelöscht.`, confirmLabel: 'Endgültig löschen', danger: true })) {
                  const n = await vfs.emptyTrash();
                  notify({ title: 'Papierkorb geleert', body: `${n} Einträge gelöscht.`, tone: 'success' });
                }
              }}
            >
              Leeren
            </Button>
          </Row>
        )}
      </Section>
      <Section title="Automatisch speichern">
        <Row label="Intervall für automatisches Speichern" hint="Apps speichern offene Arbeit in diesem Abstand.">
          <Slider value={st.autosaveSec} onChange={(v) => updateSettings('storage', { autosaveSec: Math.round(v) })} min={5} max={120} step={5} format={(v) => `${Math.round(v)} s`} />
        </Row>
        <Row label="Automatische lokale Sicherungen" hint="Alle 15 Minuten eine Sicherung im Browser (bis 80 MB Dateigröße).">
          <Toggle checked={st.autoBackup} onChange={(v) => updateSettings('storage', { autoBackup: v })} />
        </Row>
        <Row label="Aufbewahrte Sicherungen">
          <Slider value={st.keepBackups} onChange={(v) => updateSettings('storage', { keepBackups: Math.round(v) })} min={1} max={10} step={1} format={(v) => String(Math.round(v))} />
        </Row>
      </Section>
      <Section title="Sicherungen" desc={busy || 'Eine Sicherung enthält alle Dateien und Einstellungen als ZIP-Datei.'}>
        <div className="st-inline wrap">
          <Button variant="primary" icon="download" disabled={!!busy} onClick={() => void download()}>
            Sicherung herunterladen
          </Button>
          <Button
            icon="upload"
            disabled={!!busy}
            onClick={async () => {
              const [f] = await pickFiles({ accept: '.zip,application/zip' });
              if (f) await restoreFrom(f, f.name);
            }}
          >
            Aus Datei wiederherstellen
          </Button>
          <Button
            icon="archive"
            disabled={!!busy}
            onClick={async () => {
              setBusy('Lokale Sicherung läuft ...');
              const ok = await runAutoBackup(true);
              setBusy('');
              notify({ title: 'Lokale Sicherung', body: ok ? 'Gespeichert.' : 'Nicht möglich (zu groß oder Speicher voll).', tone: ok ? 'success' : 'warn' });
              reload();
            }}
          >
            Jetzt lokal sichern
          </Button>
        </div>
        {backups.length > 0 && (
          <div className="st-table">
            {backups.map((b) => (
              <div className="st-tr" key={b.id}>
                <Icon name="archive" size={15} />
                <span className="grow">{formatDateTime(b.created)}</span>
                <span className="muted">{formatBytes(b.size)}</span>
                <Button
                  size="sm"
                  onClick={async () => {
                    const blob = await getLocalBackup(b.id);
                    if (blob) await restoreFrom(blob, `Lokale Sicherung ${formatDateTime(b.created)}`);
                  }}
                >
                  Wiederherstellen
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    const blob = await getLocalBackup(b.id);
                    if (blob) await saveFile(blob, `INFINITI-Backup-${localDateStamp(new Date(b.created))}.zip`);
                  }}
                >
                  Herunterladen
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  onClick={async () => {
                    if (await confirmDialog({ title: 'Sicherung löschen?', message: `Lokale Sicherung vom ${formatDateTime(b.created)} wird gelöscht.`, confirmLabel: 'Löschen', danger: true })) {
                      await deleteLocalBackup(b.id);
                      reload();
                    }
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ privacy

const SOURCE_LABEL: Record<string, string> = { user: 'Du', voice: 'Sprache', ai: 'KI', gesture: 'Geste', aircontrol: 'AIR Control', system: 'System' };
const LEVEL_LABEL: Record<string, string> = { info: 'Info', warn: 'Hinweis', critical: 'Kritisch', error: 'Fehler' };

async function wipeAllData() {
  const ok = await confirmDialog({
    title: 'Alle INFINITI-Daten löschen?',
    message: 'Alle Dateien, Sicherungen im Browser, Einstellungen, Berechtigungen und der Chatverlauf werden unwiderruflich gelöscht.',
    details: ['Lade vorher eine Sicherung herunter, wenn du etwas behalten möchtest.'],
    confirmLabel: 'Alles löschen',
    danger: true,
  });
  if (!ok) return;
  triggerKillSwitch('Daten löschen');
  const names = new Set(['infiniti-vfs', 'infiniti-backups']);
  try {
    for (const d of (await indexedDB.databases?.()) ?? []) if (d.name?.startsWith('infiniti')) names.add(d.name);
  } catch {
    /* databases() not supported */
  }
  for (const name of names) {
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  }
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('infiniti.')) localStorage.removeItem(k);
  } catch {
    /* storage blocked */
  }
  location.reload();
}

function exportLog(entries: LogEntry[], format: 'json' | 'csv') {
  if (format === 'json') {
    void saveFile(new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' }), `INFINITI-Aktionsprotokoll-${localDateStamp()}.json`);
    return;
  }
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = ['Zeit;Stufe;Quelle;Bereich;Meldung', ...entries.map((e) => [new Date(e.t).toISOString(), e.level, e.source, e.category, e.message].map((x) => esc(String(x))).join(';'))];
  void saveFile(new Blob([rows.join('\n')], { type: 'text/csv' }), `INFINITI-Aktionsprotokoll-${localDateStamp()}.csv`);
}

export function PrivacySection() {
  const privacy = useSettings((s) => s.privacy);
  const perms = useStore(permStore);
  const active = useActiveSensors();
  const entries = useStore(actionLog, (l) => l.entries);
  const [filter, setFilter] = useState<'all' | 'important' | 'ai'>('all');
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return entries
      .filter((e) => (filter === 'important' ? e.level !== 'info' : filter === 'ai' ? e.source === 'ai' || e.category === 'ki' : true))
      .filter((e) => !ql || e.message.toLowerCase().includes(ql) || e.category.toLowerCase().includes(ql))
      .slice(-300)
      .reverse();
  }, [entries, filter, q]);

  const kinds: PermKind[] = ['camera', 'microphone', 'ai', 'network'];
  const activeList = (Object.entries(active) as [string, boolean][]).filter(([, on]) => on).map(([k]) => PERMISSION_INFO[k as PermKind].label);

  return (
    <>
      <Section title="Jetzt aktiv" desc="Aktive Sensoren und Verbindungen werden zusätzlich immer in der Menüleiste angezeigt.">
        <Row label={activeList.length ? activeList.join(', ') : 'Nichts aktiv'} hint="Not-Aus stoppt sofort Kamera, Mikrofon, KI-Anfragen, Sprachausgabe und Ton. Tastenkürzel: dreimal Esc.">
          <Button variant="danger" icon="power" onClick={() => triggerKillSwitch('Einstellungen')}>
            Not-Aus
          </Button>
        </Row>
      </Section>
      <Section title="Berechtigungen" desc="INFINITI fragt vor jeder ersten Nutzung. Widerrufen bedeutet: beim nächsten Mal wird wieder gefragt.">
        {kinds.map((k) => {
          const g = perms.grants[k];
          const remembered = perms.remembered[k] === 'granted';
          return (
            <Row key={k} label={PERMISSION_INFO[k].label} hint={PERMISSION_INFO[k].text}>
              <span className={`ui-badge ${g === 'granted' ? 'ok' : g === 'denied' ? 'danger' : ''}`}>
                {g === 'granted' ? (remembered ? 'Immer erlaubt' : 'Diese Sitzung') : g === 'denied' ? 'Abgelehnt' : 'Fragen'}
              </span>
              {g !== 'prompt' && (
                <Button size="sm" onClick={() => revokePermission(k)}>
                  Zurücksetzen
                </Button>
              )}
            </Row>
          );
        })}
        <Row label="Browser-Berechtigungen" hint="Kamera und Mikrofon fragt zusätzlich der Browser. Diese Freigaben verwaltest du in den Website-Einstellungen deines Browsers (Schloss-Symbol in der Adressleiste)." />
      </Section>
      <Section title="Aktionsprotokoll" desc="Lokales Protokoll aller wichtigen Aktionen: Berechtigungen, KI-Aktionen, Sprachbefehle, Exporte, Not-Aus. Es verlässt dieses Gerät nie von selbst.">
        <Row label="Alle Aktionen protokollieren" hint="Ausgeschaltet werden nur noch Hinweise, kritische Aktionen und Fehler protokolliert.">
          <Toggle checked={privacy.actionLog} onChange={(v) => updateSettings('privacy', { actionLog: v })} />
        </Row>
        <div className="st-inline wrap">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Alle' },
              { value: 'important', label: 'Wichtig' },
              { value: 'ai', label: 'KI' },
            ]}
          />
          <input className="ui-input st-search" placeholder="Protokoll durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Protokoll durchsuchen" />
          <Button size="sm" icon="download" disabled={!entries.length} onClick={() => exportLog(entries, 'json')}>
            JSON
          </Button>
          <Button size="sm" icon="download" disabled={!entries.length} onClick={() => exportLog(entries, 'csv')}>
            CSV
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            disabled={!entries.length}
            onClick={async () => {
              if (await confirmDialog({ title: 'Protokoll leeren?', message: `${entries.length} Einträge werden gelöscht.`, confirmLabel: 'Leeren', danger: true })) clearActionLog();
            }}
          >
            Leeren
          </Button>
        </div>
        <div className="st-log" role="log">
          {shown.length === 0 && <div className="st-desc">Keine Einträge.</div>}
          {shown.map((e) => (
            <div key={e.id} className={`st-log-row l-${e.level}`}>
              <span className="st-log-time">{formatDateTime(e.t)}</span>
              <span className={`ui-badge ${e.level === 'critical' || e.level === 'error' ? 'danger' : e.level === 'warn' ? 'warn' : ''}`}>{LEVEL_LABEL[e.level]}</span>
              <span className="st-log-src">{SOURCE_LABEL[e.source] ?? e.source}</span>
              <span className="st-log-msg">{e.message}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Cloud-Synchronisierung" desc="INFINITI synchronisiert nichts in eine Cloud. Um Daten auf ein anderes Gerät zu bringen, lade eine Sicherung herunter und stelle sie dort wieder her (Einstellungen > Speicher)." >
        <Row label="Status" hint="Es werden keine Daten an Server von INFINITI übertragen.">
          <span className="ui-badge ok">Aus</span>
        </Row>
      </Section>
      <Section title="Daten löschen">
        <Row label="Alle INFINITI-Daten löschen" hint="Setzt INFINITI vollständig zurück. Kann nicht rückgängig gemacht werden.">
          <Button variant="danger" icon="trash" onClick={() => void wipeAllData()}>
            Alles löschen
          </Button>
        </Row>
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ performance

const TIER_LABEL = { low: 'Sparsam', medium: 'Ausgewogen', high: 'Hoch' } as const;

export function PerformanceSection() {
  const tier = useSettings((s) => s.performance.tier);
  const hw = useStore(hardwareStore);
  const r = hw.report;
  const eff = tier === 'auto' ? hw.autoTier : tier;
  const q = QUALITY[eff];
  return (
    <>
      <Section title="Leistungsstufe" desc="INFINITI passt Grafik, Partikel, Schatten und Handtracking-Rate an die Hardware an.">
        <Row label="Stufe" hint={`Aktiv: ${TIER_LABEL[eff]}${tier === 'auto' ? ' (automatisch erkannt)' : ''}. Auflösung bis ${q.pixelRatio}x, ${q.particles} Partikel, Schatten ${q.shadows ? 'an' : 'aus'}, Handtracking ${q.handFps} Bilder/s.`}>
          <Segmented
            value={tier}
            onChange={(v) => updateSettings('performance', { tier: v })}
            options={[
              { value: 'auto', label: 'Automatisch' },
              { value: 'low', label: 'Sparsam' },
              { value: 'medium', label: 'Ausgewogen' },
              { value: 'high', label: 'Hoch' },
            ]}
          />
        </Row>
      </Section>
      <Section title="Hardware-Analyse" desc="Werte, die der Browser verbirgt, werden als unbekannt angezeigt. Die Analyse läuft lokal.">
        <Row label={r ? `Zuletzt analysiert, Bewertung: ${TIER_LABEL[r.tier]}` : 'Noch nicht analysiert'}>
          <Button icon="cpu" disabled={hw.running} onClick={() => void analyzeHardware()}>
            {hw.running ? 'Analysiere ...' : 'Analysieren'}
          </Button>
        </Row>
        {r && (
          <KV
            items={[
              ['CPU-Kerne', r.cpuCores ?? 'unbekannt'],
              ['Arbeitsspeicher', r.memoryGB ? `mind. ${r.memoryGB} GB` : 'unbekannt'],
              ['Rechentest', r.benchmarkMs !== null ? `${r.benchmarkMs.toFixed(1)} ms` : 'unbekannt'],
              ['Grafik', `${r.gpu.renderer} (${r.gpu.vendor})`],
              ['WebGL 2 / WebGPU', `${r.gpu.webgl2 ? 'ja' : 'nein'} / ${r.gpu.webgpu ? 'ja' : 'nein'}`],
              ['Max. Texturgröße', r.gpu.maxTexture ?? 'unbekannt'],
              ['Bildschirm', `${r.screen.width} x ${r.screen.height}, Faktor ${r.screen.dpr}${r.screen.refreshHz ? `, ca. ${r.screen.refreshHz} Hz` : ''}`],
              ['Kameras / Mikrofone / Ausgänge', `${r.cameras ?? '?'} / ${r.microphones ?? '?'} / ${r.audioOutputs ?? '?'}`],
              ['Audio', r.audio.sampleRate ? `${r.audio.sampleRate} Hz` : 'unbekannt'],
              ['Speicher', r.storage.quota ? `${formatBytes(r.storage.usage ?? 0)} von ${formatBytes(r.storage.quota)}` : 'unbekannt'],
              ['Akku', r.battery ? `${Math.round(r.battery.level * 100)} %${r.battery.charging ? ', lädt' : ''}` : 'unbekannt'],
              ['Netzwerk', `${r.network.online ? 'online' : 'offline'}${r.network.type ? `, ${r.network.type}` : ''}${r.network.downlinkMbps ? `, ca. ${r.network.downlinkMbps} Mbit/s` : ''}`],
            ]}
          />
        )}
      </Section>
    </>
  );
}
