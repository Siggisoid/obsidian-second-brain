import { vfs } from '../../core/storage/vfs';
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';
import { createNote, findNoteByTitle, searchNotes } from './notesFs';

// Boot may run first-run hooks twice (React StrictMode in development): share one run.
let seeding: Promise<void> | null = null;
async function seedWelcome() {
  await vfs.ready();
  if (vfs.resolve('/Notizen/Willkommen.md')) return;
  const [{ allApps }, { welcomeNote }] = await Promise.all([import('../registry'), import('./welcome')]);
  await vfs.write('/Notizen/Willkommen.md', welcomeNote(allApps()), { mime: 'text/markdown', meta: { pinned: true } });
}

const manifest: AppManifest = {
  id: 'notes',
  name: 'Notizen',
  description: 'Markdown-Notizen mit Live-Vorschau, Aufgaben, Ordnern, Tags und Skizzen.',
  category: 'produktiv',
  order: 20,
  dock: true,
  singleInstance: true,
  fileTypes: ['.md', '.txt', '.isketch'],
  keywords: ['notiz', 'notizbuch', 'markdown', 'text', 'skizze', 'aufgaben', 'todo'],
  icon: {
    from: '#fbbf24',
    to: '#f97316',
    glyph: (
      <>
        <path d="M5 4h14v12l-4 4H5z" />
        <path d="M15 20v-4h4M8 9h8M8 13h5" />
      </>
    ),
  },
  defaultSize: { w: 1080, h: 680 },
  minSize: { w: 560, h: 380 },
  load: () => import('./App'),
  actions: [
    {
      id: 'notes.create',
      title: 'Notiz erstellen',
      description: 'Erstellt eine Markdown-Notiz unter /Notizen und öffnet sie.',
      params: [
        { name: 'title', type: 'string', description: 'Titel der Notiz', required: true },
        { name: 'text', type: 'string', description: 'Inhalt (Markdown)' },
      ],
      run: async (p) => {
        const title = String(p.title ?? '').trim() || 'Neue Notiz';
        const text = typeof p.text === 'string' ? p.text : '';
        const path = await createNote(title, text ? text : `# ${title}\n\n`);
        openApp('notes', { path }, 'ai');
        return { ok: true, message: `Notiz "${title}" erstellt`, data: { path } };
      },
    },
    {
      id: 'notes.search',
      title: 'Notizen durchsuchen',
      description: 'Sucht Notizen nach Titel, Tags und Inhalt. Liefert Titel, Pfad und Textausschnitt.',
      userVisible: false,
      params: [{ name: 'query', type: 'string', description: 'Suchbegriff', required: true }],
      run: async (p) => {
        const hits = await searchNotes(String(p.query), 20);
        return { ok: true, message: `${hits.length} Treffer`, data: hits };
      },
    },
    {
      id: 'notes.append',
      title: 'An Notiz anhängen',
      description: 'Hängt Text an eine bestehende Notiz (Suche nach Titel) an.',
      params: [
        { name: 'title', type: 'string', description: 'Titel der Notiz', required: true },
        { name: 'text', type: 'string', description: 'Anzuhängender Text', required: true },
      ],
      run: async (p) => {
        const node = findNoteByTitle(String(p.title));
        if (!node) return { ok: false, message: `Keine Notiz mit dem Titel "${p.title}" gefunden. Nutze "Notiz erstellen".` };
        const path = vfs.pathOf(node);
        const cur = await vfs.readText(path);
        const add = String(p.text ?? '').trim();
        if (!add) return { ok: false, message: 'Kein Text angegeben' };
        await vfs.write(path, cur.replace(/\s*$/, '') + '\n\n' + add + '\n', { mime: node.mime });
        return { ok: true, message: `An "${node.name}" angehängt`, data: { path } };
      },
    },
  ],
  onFirstRun: () => (seeding ??= seedWelcome()),
};

export default manifest;
