// Projekte manifest: project management with Kanban tasks. The global actions
// let the assistant, voice commands and AIR Control panels work with projects.
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';
import { isDone, progress, projectStatusLabel, PROJECT_STATUS, withActivity, type Priority, type ProjectStatus } from './model';
import { addTaskOnDisk, createProjectOnDisk, findProject, listProjects, PROJECT_EXT, saveProject, seedExampleProject } from './store';

let seeding: Promise<void> | null = null;

const manifest: AppManifest = {
  id: 'projects',
  name: 'Projekte',
  description: 'Projekte planen: Aufgaben im Kanban-Board, Checklisten, Fristen, verknüpfte Dateien und Notizen.',
  category: 'produktiv',
  order: 25,
  dock: false,
  singleInstance: true,
  fileTypes: [PROJECT_EXT],
  keywords: ['projekt', 'aufgaben', 'kanban', 'todo', 'planung', 'board', 'tasks', 'fortschritt'],
  icon: {
    from: '#14b8a6',
    to: '#3b82f6',
    glyph: (
      <>
        <rect x="3" y="4" width="5" height="16" rx="1.5" />
        <rect x="10" y="4" width="5" height="11" rx="1.5" />
        <rect x="17" y="4" width="4" height="7" rx="1.5" />
      </>
    ),
  },
  defaultSize: { w: 1180, h: 720 },
  minSize: { w: 520, h: 400 },
  load: () => import('./App'),
  actions: [
    {
      id: 'projects.create',
      title: 'Projekt anlegen',
      description: 'Legt ein neues Projekt unter /Projekte an und öffnet es.',
      params: [
        { name: 'name', type: 'string', description: 'Name des Projekts', required: true },
        { name: 'description', type: 'string', description: 'Kurze Beschreibung' },
      ],
      run: async (p) => {
        const name = String(p.name ?? '').trim();
        if (!name) return { ok: false, message: 'Kein Projektname angegeben' };
        const description = typeof p.description === 'string' ? p.description.trim() : '';
        const path = await createProjectOnDisk(name, (x) => ({ ...x, description }));
        openApp('projects', { path }, 'ai');
        return { ok: true, message: `Projekt "${name}" angelegt`, data: { path } };
      },
    },
    {
      id: 'projects.addTask',
      title: 'Aufgabe zu Projekt hinzufügen',
      description: 'Fügt einem bestehenden Projekt (Suche nach Name) eine Aufgabe in der Spalte Geplant hinzu.',
      params: [
        { name: 'project', type: 'string', description: 'Name des Projekts', required: true },
        { name: 'title', type: 'string', description: 'Titel der Aufgabe', required: true },
        { name: 'priority', type: 'string', description: 'Priorität', enum: ['niedrig', 'mittel', 'hoch'] },
      ],
      run: async (p) => {
        const entry = await findProject(String(p.project ?? ''));
        if (!entry) return { ok: false, message: `Kein Projekt "${p.project}" gefunden. Lege es zuerst an.` };
        const title = String(p.title ?? '').trim();
        if (!title) return { ok: false, message: 'Kein Aufgabentitel angegeben' };
        const task = await addTaskOnDisk(entry, title, { priority: (p.priority as Priority) || 'mittel' });
        return { ok: true, message: `Aufgabe "${task.title}" zu "${entry.project.name}" hinzugefügt`, data: { project: entry.project.name, task: task.title } };
      },
    },
    {
      id: 'projects.setStatus',
      title: 'Projektstatus setzen',
      description: 'Setzt den Status eines Projekts (geplant, in-arbeit, fertig, getestet, pausiert).',
      params: [
        { name: 'project', type: 'string', description: 'Name des Projekts', required: true },
        { name: 'status', type: 'string', description: 'Neuer Status', required: true, enum: PROJECT_STATUS.map((s) => s.value) },
      ],
      run: async (p) => {
        const entry = await findProject(String(p.project ?? ''));
        if (!entry) return { ok: false, message: `Kein Projekt "${p.project}" gefunden` };
        const status = p.status as ProjectStatus;
        await saveProject(entry.path, withActivity({ ...entry.project, status }, `Status: ${projectStatusLabel(status)}`));
        return { ok: true, message: `"${entry.project.name}" ist jetzt ${projectStatusLabel(status)}` };
      },
    },
    {
      id: 'projects.list',
      title: 'Projekte auflisten',
      description: 'Listet alle Projekte mit Status, Fortschritt und offenen Aufgaben.',
      readOnly: true,
      userVisible: false,
      run: async () => {
        const all = await listProjects();
        const data = all.map((e) => ({
          name: e.project.name,
          status: projectStatusLabel(e.project.status),
          fortschritt: `${Math.round(progress(e.project) * 100)} %`,
          offen: e.project.tasks.filter((t) => !isDone(t.status)).map((t) => t.title).slice(0, 20),
          faellig: e.project.due,
        }));
        return { ok: true, message: all.length ? `${all.length} Projekt(e)` : 'Noch keine Projekte', data };
      },
    },
    {
      id: 'projects.open',
      title: 'Projekt öffnen',
      description: 'Öffnet die Projekte-App, optional direkt mit einem Projekt (Suche nach Name).',
      params: [{ name: 'project', type: 'string', description: 'Name des Projekts' }],
      run: async (p) => {
        const name = typeof p.project === 'string' ? p.project.trim() : '';
        if (!name) {
          openApp('projects', undefined, 'ai');
          return { ok: true, message: 'Projekte geöffnet' };
        }
        const entry = await findProject(name);
        if (!entry) {
          openApp('projects', undefined, 'ai');
          return { ok: false, message: `Kein Projekt "${name}" gefunden` };
        }
        openApp('projects', { path: entry.path }, 'ai');
        return { ok: true, message: `Projekt "${entry.project.name}" geöffnet` };
      },
    },
  ],
  onFirstRun: () => (seeding ??= seedExampleProject()),
};

export default manifest;
