// VFS layer of the Projekte app. Every project lives in its own folder
// /Projekte/<Name>/ with the data file projekt.iproj; other files in that
// folder belong to the project. Folders without that file (for example
// "/Projekte/AIR Control" or "/Projekte/3D", used by other apps) are ignored.
import { basename, dirname, joinPath, vfs, type VNode } from '../../core/storage/vfs';
import { createProject, createTask, folderName, parseProject, serializeProject, withActivity, type Priority, type Project, type TaskStatus } from './model';

export const PROJECTS_DIR = '/Projekte';
export const PROJECT_FILE = 'projekt.iproj';
export const PROJECT_EXT = '.iproj';

export interface ProjectEntry {
  /** Path of projekt.iproj. */
  path: string;
  /** Project folder. */
  dir: string;
  modified: number;
  project: Project;
}

const cache = new Map<string, { modified: number; project: Project }>();

export function projectFiles(): VNode[] {
  return vfs.list(PROJECTS_DIR).flatMap((d) => {
    if (d.kind !== 'dir' || d.name.startsWith('.')) return [];
    const f = vfs.resolve(joinPath(joinPath(PROJECTS_DIR, d.name), PROJECT_FILE));
    return f && f.kind === 'file' ? [f] : [];
  });
}

export async function loadProject(path: string): Promise<Project | null> {
  const n = vfs.resolve(path);
  if (!n || n.kind !== 'file') return null;
  const hit = cache.get(path);
  if (hit && hit.modified === n.modified) return hit.project;
  try {
    const p = parseProject(JSON.parse(await vfs.readText(path)), basename(dirname(path)));
    if (p) cache.set(path, { modified: n.modified, project: p });
    return p;
  } catch {
    return null;
  }
}

/** All projects, sorted by last update (newest first). Broken files are skipped. */
export async function listProjects(): Promise<ProjectEntry[]> {
  await vfs.ready();
  const out: ProjectEntry[] = [];
  for (const f of projectFiles()) {
    const path = vfs.pathOf(f);
    const project = await loadProject(path);
    if (project) out.push({ path, dir: dirname(path), modified: f.modified, project });
  }
  return out.sort((a, b) => b.project.updated - a.project.updated);
}

export async function saveProject(path: string, p: Project): Promise<number> {
  const n = await vfs.write(path, serializeProject(p), { mime: 'application/json', meta: { app: 'projects' } });
  cache.set(path, { modified: n.modified, project: p });
  return n.modified;
}

/** Create a project folder with its data file. Returns the data file path. */
export async function createProjectOnDisk(name: string, init?: (p: Project) => Project): Promise<string> {
  await vfs.ready();
  await vfs.mkdir(PROJECTS_DIR, true);
  const folder = vfs.uniqueName(PROJECTS_DIR, folderName(name));
  const dir = joinPath(PROJECTS_DIR, folder);
  await vfs.mkdir(dir);
  let p = createProject(name.trim() || folder);
  if (init) p = init(p);
  const path = joinPath(dir, PROJECT_FILE);
  await saveProject(path, p);
  return path;
}

/**
 * Rename a project: data and folder. Links that point into the old folder are
 * moved along. Returns the new data file path.
 */
export async function renameProject(path: string, p: Project, name: string): Promise<{ path: string; project: Project }> {
  const clean = name.trim();
  if (!clean || clean === p.name) return { path, project: p };
  const dir = dirname(path);
  let next: Project = withActivity({ ...p, name: clean }, `Umbenannt in "${clean}"`);
  let newPath = path;
  const wanted = folderName(clean);
  if (wanted !== basename(dir)) {
    const folder = vfs.uniqueName(PROJECTS_DIR, wanted);
    await vfs.rename(dir, folder);
    const newDir = joinPath(PROJECTS_DIR, folder);
    newPath = joinPath(newDir, PROJECT_FILE);
    next = { ...next, links: next.links.map((l) => (l.path.startsWith(dir + '/') ? { ...l, path: newDir + l.path.slice(dir.length) } : l)) };
    cache.delete(path);
  }
  await saveProject(newPath, next);
  return { path: newPath, project: next };
}

/** Find a project by name (case-insensitive; exact match first, then partial). */
export async function findProject(name: string): Promise<ProjectEntry | null> {
  const q = name.trim().toLowerCase();
  if (!q) return null;
  const all = await listProjects();
  return all.find((e) => e.project.name.toLowerCase() === q) ?? all.find((e) => e.project.name.toLowerCase().includes(q)) ?? null;
}

export async function addTaskOnDisk(entry: ProjectEntry, title: string, opts: { priority?: Priority; status?: TaskStatus; due?: string | null } = {}) {
  const task = createTask(title, opts);
  const next = withActivity({ ...entry.project, tasks: [...entry.project.tasks, task] }, `Aufgabe "${task.title}" hinzugefügt`);
  await saveProject(entry.path, next);
  return task;
}

/** Example project for the first start. */
export async function seedExampleProject(): Promise<void> {
  await vfs.ready();
  if (projectFiles().length) return;
  const due = new Date(Date.now() + 14 * 864e5);
  const dueISO = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
  await createProjectOnDisk('INFINITI kennenlernen', (p) => {
    const t1 = createTask('Willkommensnotiz lesen', { status: 'fertig', priority: 'mittel' });
    const t2 = { ...createTask('Handsteuerung kalibrieren', { status: 'in-arbeit', priority: 'hoch' }), notes: 'Einstellungen > Kamera und Hände oder die App Handsteuerung öffnen.' };
    t2.checklist = [
      { id: 'c1', text: 'Kamera erlauben', done: true },
      { id: 'c2', text: 'Kalibrierung durchlaufen', done: false },
      { id: 'c3', text: 'Gesten üben', done: false },
    ];
    const t3 = createTask('Erstes Bild mit AIR Draw malen', { priority: 'mittel' });
    const t4 = createTask('Eine Melodie im AIR Music Studio aufnehmen', { priority: 'niedrig' });
    const t5 = { ...createTask('3D-Objekt im 3D Studio bauen', { priority: 'mittel', due: dueISO }) };
    const t6 = createTask('Backup in den Einstellungen herunterladen', { status: 'getestet', priority: 'hoch' });
    return {
      ...p,
      description: 'Beispielprojekt: Aufgaben per Ziehen zwischen den Spalten verschieben, Details per Klick öffnen. Du kannst es jederzeit löschen.',
      status: 'in-arbeit',
      color: '#9b6bff',
      due: dueISO,
      tasks: [t1, t2, t3, t4, t5, t6],
      links: vfs.exists('/Notizen/Willkommen.md') ? [{ id: 'l1', path: '/Notizen/Willkommen.md', kind: 'note', added: Date.now() }] : [],
    };
  });
}
