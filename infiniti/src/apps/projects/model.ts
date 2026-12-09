// Pure data model of the Projekte app: projects with Kanban tasks, checklists,
// linked files and an activity log. No DOM or VFS access, fully unit-testable.

export type ProjectStatus = 'geplant' | 'in-arbeit' | 'fertig' | 'getestet' | 'pausiert';
export type TaskStatus = 'geplant' | 'in-arbeit' | 'fertig' | 'getestet';
export type Priority = 'niedrig' | 'mittel' | 'hoch';

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: Priority;
  /** ISO date YYYY-MM-DD or null. */
  due: string | null;
  checklist: ChecklistItem[];
  created: number;
  updated: number;
  doneAt: number | null;
}

export interface LinkRef {
  id: string;
  path: string;
  kind: 'file' | 'note';
  added: number;
}

export interface Activity {
  t: number;
  text: string;
}

export interface Project {
  format: 'infiniti-project';
  version: 1;
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  color: string;
  due: string | null;
  created: number;
  updated: number;
  tasks: Task[];
  links: LinkRef[];
  activity: Activity[];
}

export const PROJECT_STATUS: { value: ProjectStatus; label: string; tone: string }[] = [
  { value: 'geplant', label: 'Geplant', tone: '' },
  { value: 'in-arbeit', label: 'In Arbeit', tone: 'accent' },
  { value: 'fertig', label: 'Fertig', tone: 'ok' },
  { value: 'getestet', label: 'Getestet', tone: 'ok' },
  { value: 'pausiert', label: 'Pausiert', tone: 'warn' },
];

export const TASK_COLUMNS: { value: TaskStatus; label: string; color: string }[] = [
  { value: 'geplant', label: 'Geplant', color: '#94a3b8' },
  { value: 'in-arbeit', label: 'In Arbeit', color: '#4f8cff' },
  { value: 'fertig', label: 'Fertig', color: '#34d399' },
  { value: 'getestet', label: 'Getestet', color: '#a78bfa' },
];

export const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: 'hoch', label: 'Hoch', color: '#ff5c7a' },
  { value: 'mittel', label: 'Mittel', color: '#fbbf24' },
  { value: 'niedrig', label: 'Niedrig', color: '#34d399' },
];

export const MAX_ACTIVITY = 200;

export const projectStatusLabel = (s: ProjectStatus) => PROJECT_STATUS.find((x) => x.value === s)?.label ?? s;
export const taskStatusLabel = (s: TaskStatus) => TASK_COLUMNS.find((x) => x.value === s)?.label ?? s;
export const priorityLabel = (p: Priority) => PRIORITIES.find((x) => x.value === p)?.label ?? p;

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const isTaskStatus = (v: unknown): v is TaskStatus => TASK_COLUMNS.some((c) => c.value === v);
const isProjectStatus = (v: unknown): v is ProjectStatus => PROJECT_STATUS.some((c) => c.value === v);
const isPriority = (v: unknown): v is Priority => PRIORITIES.some((c) => c.value === v);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const isoDate = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const COLOR_RE = /^#[0-9a-f]{6}$/i;

export function createProject(name: string, opts: Partial<Pick<Project, 'description' | 'color' | 'due' | 'status'>> = {}, now = Date.now()): Project {
  return {
    format: 'infiniti-project',
    version: 1,
    id: newId('p'),
    name: name.trim() || 'Neues Projekt',
    description: opts.description ?? '',
    status: opts.status ?? 'geplant',
    color: opts.color && COLOR_RE.test(opts.color) ? opts.color : '#4f8cff',
    due: opts.due ?? null,
    created: now,
    updated: now,
    tasks: [],
    links: [],
    activity: [{ t: now, text: 'Projekt angelegt' }],
  };
}

export function createTask(title: string, opts: Partial<Pick<Task, 'status' | 'priority' | 'due' | 'notes'>> = {}, now = Date.now()): Task {
  const status = opts.status ?? 'geplant';
  return {
    id: newId('t'),
    title: title.trim() || 'Neue Aufgabe',
    notes: opts.notes ?? '',
    status,
    priority: opts.priority ?? 'mittel',
    due: opts.due ?? null,
    checklist: [],
    created: now,
    updated: now,
    doneAt: status === 'fertig' || status === 'getestet' ? now : null,
  };
}

/**
 * Parse and validate a stored project. Unknown or broken fields are replaced
 * with safe defaults so a damaged file never crashes the app. Returns null if
 * the data is not a project at all.
 */
export function parseProject(raw: unknown, fallbackName = 'Projekt'): Project | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.format !== 'infiniti-project') return null;
  const now = Date.now();
  const tasks: Task[] = Array.isArray(o.tasks)
    ? o.tasks
        .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
        .map((t) => ({
          id: str(t.id) || newId('t'),
          title: str(t.title, 'Aufgabe').slice(0, 300),
          notes: str(t.notes).slice(0, 20000),
          status: isTaskStatus(t.status) ? t.status : 'geplant',
          priority: isPriority(t.priority) ? t.priority : 'mittel',
          due: isoDate(t.due),
          checklist: Array.isArray(t.checklist)
            ? t.checklist
                .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
                .map((c) => ({ id: str(c.id) || newId('c'), text: str(c.text).slice(0, 300), done: c.done === true }))
            : [],
          created: num(t.created, now),
          updated: num(t.updated, now),
          doneAt: typeof t.doneAt === 'number' ? t.doneAt : null,
        }))
    : [];
  const links: LinkRef[] = Array.isArray(o.links)
    ? o.links
        .filter((l): l is Record<string, unknown> => !!l && typeof l === 'object' && typeof l.path === 'string' && l.path.startsWith('/'))
        .map((l) => ({ id: str(l.id) || newId('l'), path: l.path as string, kind: l.kind === 'note' ? 'note' : 'file', added: num(l.added, now) }))
    : [];
  const activity: Activity[] = Array.isArray(o.activity)
    ? o.activity
        .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object' && typeof a.text === 'string')
        .map((a) => ({ t: num(a.t, now), text: (a.text as string).slice(0, 300) }))
        .slice(0, MAX_ACTIVITY)
    : [];
  return {
    format: 'infiniti-project',
    version: 1,
    id: str(o.id) || newId('p'),
    name: str(o.name, fallbackName).trim() || fallbackName,
    description: str(o.description).slice(0, 20000),
    status: isProjectStatus(o.status) ? o.status : 'geplant',
    color: typeof o.color === 'string' && COLOR_RE.test(o.color) ? o.color : '#4f8cff',
    due: isoDate(o.due),
    created: num(o.created, now),
    updated: num(o.updated, now),
    tasks,
    links,
    activity,
  };
}

export function serializeProject(p: Project): string {
  return JSON.stringify(p, null, 2);
}

/** Add an activity entry (newest first) and bump the update time. */
export function withActivity(p: Project, text: string, now = Date.now()): Project {
  return { ...p, updated: now, activity: [{ t: now, text }, ...p.activity].slice(0, MAX_ACTIVITY) };
}

export function isDone(s: TaskStatus): boolean {
  return s === 'fertig' || s === 'getestet';
}

/** Share of finished tasks (fertig or getestet), 0..1. Without tasks it follows the project status. */
export function progress(p: Pick<Project, 'tasks' | 'status'>): number {
  if (!p.tasks.length) return p.status === 'fertig' || p.status === 'getestet' ? 1 : 0;
  return p.tasks.filter((t) => isDone(t.status)).length / p.tasks.length;
}

export function tasksIn(p: Pick<Project, 'tasks'>, status: TaskStatus): Task[] {
  return p.tasks.filter((t) => t.status === status);
}

export function updateTask(p: Project, id: string, patch: Partial<Omit<Task, 'id' | 'created'>>, now = Date.now()): Project {
  return {
    ...p,
    updated: now,
    tasks: p.tasks.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t, ...patch, updated: now };
      if (patch.status && patch.status !== t.status) next.doneAt = isDone(patch.status) ? (t.doneAt ?? now) : null;
      return next;
    }),
  };
}

/**
 * Move a task to a column, placed before `beforeId` (a task of that column) or
 * at the end of the column when beforeId is null or not found.
 */
export function moveTask(p: Project, id: string, status: TaskStatus, beforeId: string | null, now = Date.now()): Project {
  const task = p.tasks.find((t) => t.id === id);
  if (!task || id === beforeId) return p;
  const rest = p.tasks.filter((t) => t.id !== id);
  const moved: Task = {
    ...task,
    status,
    updated: now,
    doneAt: status === task.status ? task.doneAt : isDone(status) ? (task.doneAt ?? now) : null,
  };
  let idx = beforeId ? rest.findIndex((t) => t.id === beforeId && t.status === status) : -1;
  if (idx < 0) {
    // after the last task of the target column (or at the very end)
    let last = -1;
    rest.forEach((t, i) => {
      if (t.status === status) last = i;
    });
    idx = last >= 0 ? last + 1 : rest.length;
  }
  rest.splice(idx, 0, moved);
  return { ...p, updated: now, tasks: rest };
}

/** Neighbour column of a status (for keyboard moves), or null at the edge. */
export function adjacentStatus(s: TaskStatus, dir: -1 | 1): TaskStatus | null {
  const i = TASK_COLUMNS.findIndex((c) => c.value === s);
  return TASK_COLUMNS[i + dir]?.value ?? null;
}

/** Move a task one place up or down inside its column. */
export function reorderTask(p: Project, id: string, dir: -1 | 1, now = Date.now()): Project {
  const task = p.tasks.find((t) => t.id === id);
  if (!task) return p;
  const col = tasksIn(p, task.status);
  const i = col.findIndex((t) => t.id === id);
  const j = i + dir;
  if (j < 0 || j >= col.length) return p;
  // before the next-next task when moving down, before the previous one when moving up
  const before = dir < 0 ? col[j].id : (col[j + 1]?.id ?? null);
  return moveTask(p, id, task.status, before, now);
}

export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isOverdue(due: string | null, status: TaskStatus | ProjectStatus, today = todayISO()): boolean {
  if (!due) return false;
  if (status === 'fertig' || status === 'getestet') return false;
  return due < today;
}

export function formatDue(due: string): string {
  const [y, m, d] = due.split('-');
  return `${d}.${m}.${y}`;
}

const PRIO_RANK: Record<Priority, number> = { hoch: 0, mittel: 1, niedrig: 2 };

export type TaskSort = 'manual' | 'due' | 'priority' | 'title';

export function sortTasks(tasks: Task[], by: TaskSort): Task[] {
  if (by === 'manual') return tasks;
  const out = [...tasks];
  if (by === 'due') out.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || PRIO_RANK[a.priority] - PRIO_RANK[b.priority]);
  else if (by === 'priority') out.sort((a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority] || (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  else out.sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
  return out;
}

export function matchesTask(t: Task, query: string, priority: Priority | 'alle'): boolean {
  if (priority !== 'alle' && t.priority !== priority) return false;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${t.title} ${t.notes} ${t.checklist.map((c) => c.text).join(' ')}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Folder-safe version of a project name. */
export function folderName(name: string): string {
  const t = name
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return t || 'Projekt';
}

/** Markdown report of a project (for notes or export). */
export function projectToMarkdown(p: Project, now = Date.now()): string {
  const pct = Math.round(progress(p) * 100);
  const lines: string[] = [`# ${p.name}`, ''];
  lines.push(`- Status: ${projectStatusLabel(p.status)}`);
  lines.push(`- Fortschritt: ${pct} % (${p.tasks.filter((t) => isDone(t.status)).length} von ${p.tasks.length} Aufgaben erledigt)`);
  if (p.due) lines.push(`- Fällig: ${formatDue(p.due)}`);
  lines.push(`- Stand: ${new Date(now).toLocaleString('de-DE')}`, '');
  if (p.description.trim()) lines.push(p.description.trim(), '');
  for (const col of TASK_COLUMNS) {
    const ts = tasksIn(p, col.value);
    if (!ts.length) continue;
    lines.push(`## ${col.label} (${ts.length})`, '');
    for (const t of ts) {
      const meta = [priorityLabel(t.priority), t.due ? `fällig ${formatDue(t.due)}` : ''].filter(Boolean).join(', ');
      lines.push(`- [${isDone(t.status) ? 'x' : ' '}] ${t.title} (${meta})`);
      for (const c of t.checklist) lines.push(`  - [${c.done ? 'x' : ' '}] ${c.text}`);
    }
    lines.push('');
  }
  if (p.links.length) {
    lines.push('## Verknüpfungen', '');
    for (const l of p.links) lines.push(`- ${l.kind === 'note' ? 'Notiz' : 'Datei'}: ${l.path}`);
    lines.push('');
  }
  return lines.join('\n');
}
