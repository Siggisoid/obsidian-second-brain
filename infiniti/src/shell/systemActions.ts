// System-level actions available to the launcher, voice, AIR Control and the
// assistant. App-specific actions live in each app's manifest.
import { allApps, getApp } from '../apps/registry';
import { registerAction } from '../core/actions';
import { triggerKillSwitch } from '../core/killswitch';
import { updateSettings } from '../core/settings';
import { isTextMime, vfs } from '../core/storage/vfs';
import { toggleHands, setWakeWord } from '../input/controller';
import { exitInfiniti } from './MenuBar';
import { openLauncher } from './shellState';
import { closeWindow, minimizeAll, openApp, openFile, tileWindows, wmStore } from './wm';

function findApp(q: string) {
  const s = q.trim().toLowerCase();
  return (
    getApp(s) ??
    allApps().find((a) => a.name.toLowerCase() === s) ??
    allApps().find((a) => a.name.toLowerCase().includes(s) || a.keywords?.some((k) => k.toLowerCase() === s))
  );
}

export function registerSystemActions() {
  const appIds = allApps().map((a) => a.id);
  registerAction({
    id: 'system.openApp',
    title: 'App öffnen',
    description: 'Öffnet eine INFINITI-App nach Name oder ID.',
    category: 'system',
    params: [{ name: 'app', type: 'string', description: `App-Name oder ID (${appIds.join(', ')})`, required: true }],
    run: (p) => {
      const app = findApp(String(p.app));
      if (!app) return { ok: false, message: `Keine App "${p.app}" gefunden` };
      openApp(app.id, undefined, 'ai');
      return { ok: true, message: `${app.name} geöffnet` };
    },
  });
  registerAction({
    id: 'system.closeApp',
    title: 'App schließen',
    description: 'Schließt alle Fenster einer App (nicht gespeicherte Änderungen werden abgefragt).',
    category: 'system',
    params: [{ name: 'app', type: 'string', description: 'App-Name oder ID', required: true }],
    run: async (p) => {
      const app = findApp(String(p.app));
      if (!app) return { ok: false, message: `Keine App "${p.app}" gefunden` };
      const wins = wmStore.get().windows.filter((w) => w.appId === app.id);
      for (const w of wins) await closeWindow(w.id);
      return { ok: true, message: `${wins.length} Fenster geschlossen` };
    },
  });
  registerAction({
    id: 'system.listWindows',
    title: 'Offene Fenster auflisten',
    description: 'Liefert die offenen Fenster (App und Titel).',
    category: 'system',
    userVisible: false,
    readOnly: true,
    run: () => ({ ok: true, data: wmStore.get().windows.map((w) => ({ app: w.appId, title: w.title, minimized: w.minimized })) }),
  });
  registerAction({
    id: 'system.listApps',
    title: 'Apps auflisten',
    description: 'Liefert alle installierten INFINITI-Apps mit Beschreibung.',
    category: 'system',
    userVisible: false,
    readOnly: true,
    run: () => ({ ok: true, data: allApps().map((a) => ({ id: a.id, name: a.name, description: a.description })) }),
  });
  registerAction({ id: 'system.tile', title: 'Fenster anordnen', description: 'Ordnet alle sichtbaren Fenster als Raster an.', category: 'system', run: () => tileWindows() });
  registerAction({ id: 'system.minimizeAll', title: 'Alle Fenster minimieren', description: 'Zeigt den Schreibtisch.', category: 'system', run: () => minimizeAll() });
  registerAction({
    id: 'system.theme',
    title: 'Design umschalten',
    description: 'Setzt das Erscheinungsbild auf dunkel, hell oder automatisch.',
    category: 'system',
    params: [{ name: 'mode', type: 'string', description: 'dark, light oder auto', enum: ['dark', 'light', 'auto'], required: true }],
    run: (p) => {
      updateSettings('theme', p.mode as 'dark' | 'light' | 'auto');
      return { ok: true, message: `Design: ${p.mode}` };
    },
  });
  registerAction({
    id: 'system.volume',
    title: 'Lautstärke setzen',
    description: 'Setzt die Gesamtlautstärke von 0 bis 100.',
    category: 'system',
    params: [{ name: 'percent', type: 'number', description: '0 bis 100', required: true }],
    run: (p) => {
      const v = Math.max(0, Math.min(100, Number(p.percent)));
      updateSettings('audio', { master: v / 100 });
      return { ok: true, message: `Lautstärke ${v} %` };
    },
  });
  registerAction({
    id: 'system.accent',
    title: 'Akzentfarbe setzen',
    description: 'Setzt die Akzentfarbe als Hex-Wert, z. B. #4f8cff.',
    category: 'system',
    params: [{ name: 'color', type: 'string', description: 'Hex-Farbe', required: true }],
    run: (p) => {
      const c = String(p.color);
      if (!/^#[0-9a-f]{6}$/i.test(c)) return { ok: false, message: 'Ungültige Farbe' };
      updateSettings('accent', c);
      return { ok: true };
    },
  });
  registerAction({ id: 'system.hands', title: 'Handsteuerung ein/aus', description: 'Startet oder stoppt die Handsteuerung per Kamera.', category: 'system', run: async () => ({ ok: true, message: (await toggleHands()) ? 'Handsteuerung an' : 'Handsteuerung aus' }) });
  registerAction({
    id: 'system.wakeWord',
    title: 'Wake Word ein/aus',
    description: 'Schaltet das Zuhören auf das Wort INFINITI ein oder aus.',
    category: 'system',
    params: [{ name: 'on', type: 'boolean', description: 'true zum Einschalten', required: true }],
    run: async (p) => {
      await setWakeWord(!!p.on);
      return { ok: true };
    },
  });
  registerAction({ id: 'system.search', title: 'Suche öffnen', description: 'Öffnet die Suche mit einem Begriff.', category: 'system', params: [{ name: 'query', type: 'string', description: 'Suchbegriff' }], run: (p) => openLauncher(String(p.query ?? '')) });
  registerAction({ id: 'system.killSwitch', title: 'Not-Aus', description: 'Stoppt sofort Kamera, Mikrofon, KI-Anfragen, Sprache und Ton.', category: 'sicherheit', run: () => ({ ok: true, message: `Gestoppt: ${triggerKillSwitch('Aktion').join(', ')}` }) });
  registerAction({ id: 'system.exit', title: 'INFINITI verlassen', description: 'Verlässt die INFINITI-Oberfläche und kehrt zum Betriebssystem zurück.', category: 'system', run: () => exitInfiniti() });
  registerAction({
    id: 'files.search',
    title: 'Dateien suchen',
    description: 'Sucht lokale INFINITI-Dateien nach Name und Textinhalt. Liefert Pfade.',
    category: 'dateien',
    readOnly: true,
    params: [{ name: 'query', type: 'string', description: 'Suchbegriff', required: true }],
    run: async (p) => {
      const hits = await vfs.search(String(p.query), { content: true, limit: 15 });
      return { ok: true, message: `${hits.length} Treffer`, data: hits.map((h) => ({ path: vfs.pathOf(h), kind: h.kind, size: h.size, modified: new Date(h.modified).toISOString() })) };
    },
  });
  registerAction({
    id: 'files.open',
    title: 'Datei öffnen',
    description: 'Öffnet eine lokale Datei oder einen Ordner mit der passenden App.',
    category: 'dateien',
    params: [{ name: 'path', type: 'string', description: 'Pfad, z. B. /Notizen/Idee.md', required: true }],
    run: (p) => {
      const path = String(p.path);
      const n = vfs.resolve(path);
      if (!n) return { ok: false, message: 'Pfad nicht gefunden' };
      if (n.kind === 'dir') openApp('files', { path }, 'ai');
      else openFile(path, 'ai');
      return { ok: true, message: `${path} geöffnet` };
    },
  });
  registerAction({
    id: 'files.read',
    title: 'Datei lesen',
    description: 'Liest den Text einer lokalen Datei (max. 20.000 Zeichen). Sendet den Inhalt an den Aufrufer (bei der KI: an den KI-Dienst).',
    category: 'dateien',
    critical: true,
    userVisible: false,
    params: [{ name: 'path', type: 'string', description: 'Pfad der Textdatei', required: true }],
    run: async (p) => {
      const path = String(p.path);
      const n = vfs.resolve(path);
      if (!n || n.kind !== 'file') return { ok: false, message: 'Datei nicht gefunden' };
      if (!isTextMime(n.mime)) return { ok: false, message: 'Keine Textdatei' };
      const text = await vfs.readText(path);
      return { ok: true, data: text.slice(0, 20000) };
    },
  });
}
