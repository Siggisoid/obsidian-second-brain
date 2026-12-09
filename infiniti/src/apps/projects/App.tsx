// Projekte: plan projects with a Kanban board, task lists, checklists, due
// dates, linked files and notes, and an activity log. Data lives in the VFS
// as /Projekte/<Name>/projekt.iproj and saves automatically.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { logAction } from '../../core/actionlog';
import { confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { useStore } from '../../core/store';
import { basename, dirname, useVfsVersion, vfs, vfsVersion } from '../../core/storage/vfs';
import { extOf, formatBytes, formatDateTime } from '../../core/util';
import { openApp, openFile, setCloseGuard, setWindowTitle, useWindowArgs } from '../../shell/wm';
import { Button, Empty, Icon, IconButton, openContextMenu, PALETTE, Select, Swatches, Tabs, type MenuItem } from '../../ui';
import { appForFile } from '../registry';
import { useElementSize } from '../files/hooks';
import { iconFor } from '../files/logic';
import { createNote } from '../notes/notesFs';
import type { AppProps } from '../types';
import { Board } from './Board';
import { FilePicker } from './FilePicker';
import {
  createTask,
  formatDue,
  isDone,
  isOverdue,
  matchesTask,
  newId,
  parseProject,
  PRIORITIES,
  progress,
  PROJECT_STATUS,
  projectStatusLabel,
  projectToMarkdown,
  reorderTask,
  moveTask,
  serializeProject,
  sortTasks,
  TASK_COLUMNS,
  taskStatusLabel,
  updateTask,
  withActivity,
  type Priority,
  type Project,
  type ProjectStatus,
  type Task,
  type TaskSort,
  type TaskStatus,
} from './model';
import { createProjectOnDisk, listProjects, PROJECT_FILE, PROJECTS_DIR, renameProject, saveProject, type ProjectEntry } from './store';
import { TaskPanel } from './TaskPanel';
import './projects.css';

type Tab = 'board' | 'list' | 'links' | 'activity';
type StatusFilter = 'alle' | 'offen' | ProjectStatus;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const statusTone = (s: ProjectStatus) => PROJECT_STATUS.find((x) => x.value === s)?.tone ?? '';

function ProgressRing({ value, size = 34 }: { value: number; size?: number }) {
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="pj-ring" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} className="pj-ring-bg" />
      <circle cx={size / 2} cy={size / 2} r={r} className="pj-ring-fg" strokeDasharray={c} strokeDashoffset={c * (1 - value)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle">
        {Math.round(value * 100)}
      </text>
    </svg>
  );
}

interface Current {
  path: string;
  project: Project;
}

export default function ProjectsApp({ winId }: AppProps) {
  const v = useVfsVersion();
  const ready = useStore(vfsVersion, (s) => s.ready);
  const { args, rev } = useWindowArgs(winId);
  const rootRef = useRef<HTMLDivElement>(null);
  const { w } = useElementSize(rootRef);

  const [entries, setEntries] = useState<ProjectEntry[] | null>(null);
  const [cur, setCur] = useState<Current | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>('board');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('alle');
  const [taskQuery, setTaskQuery] = useState('');
  const [prio, setPrio] = useState<Priority | 'alle'>('alle');
  const [sort, setSort] = useState<TaskSort>('manual');
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [picker, setPicker] = useState<null | 'file' | 'note'>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [showList, setShowList] = useState(true);

  const curRef = useRef<Current | null>(null);
  curRef.current = cur;
  const editRev = useRef(0);
  const savedMod = useRef(0);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  // ---- loading ----
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void listProjects().then((list) => alive && setEntries(list));
    return () => {
      alive = false;
    };
  }, [v, ready]);

  const select = useCallback(async (path: string | null) => {
    await flush();
    if (!path) {
      setCur(null);
      return;
    }
    const e = (await listProjects()).find((x) => x.path === path);
    if (!e) {
      notify({ title: 'Projekt nicht gefunden', body: path, tone: 'warn' });
      return;
    }
    savedMod.current = e.modified;
    setCur({ path: e.path, project: e.project });
    setNameDraft(e.project.name);
    setOpenTask(null);
    setShowList(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pick the most recent project on first load.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (!entries || autoPicked.current) return;
    autoPicked.current = true;
    if (!cur && entries.length && !(typeof args?.path === 'string')) void select(entries[0].path);
  }, [entries, cur, select, args]);

  // External changes to the open project (assistant actions, other windows).
  useEffect(() => {
    const c = curRef.current;
    if (!c || !entries) return;
    const n = vfs.resolve(c.path);
    if (!n) {
      // folder renamed or trashed elsewhere
      if (!dirtyRef.current) {
        const same = entries.find((e) => e.project.id === c.project.id);
        if (same) {
          savedMod.current = same.modified;
          setCur({ path: same.path, project: same.project });
        } else setCur(null);
      }
      return;
    }
    if (n.modified === savedMod.current || dirtyRef.current) return;
    const e = entries.find((x) => x.path === c.path);
    if (e && e.modified === n.modified) {
      savedMod.current = e.modified;
      setCur({ path: e.path, project: e.project });
      setNameDraft(e.project.name);
    }
  }, [entries]);

  // ---- saving ----
  const update = useCallback((fn: (p: Project) => Project, activity?: string) => {
    editRev.current++;
    setCur((c) => {
      if (!c) return c;
      const next = fn(c.project);
      if (next === c.project) return c;
      return { ...c, project: activity ? withActivity(next, activity) : { ...next, updated: Date.now() } };
    });
    setDirty(true);
  }, []);

  const saveNow = useCallback(async () => {
    const c = curRef.current;
    if (!c) return;
    const r = editRev.current;
    try {
      savedMod.current = await saveProject(c.path, c.project);
      if (editRev.current === r) setDirty(false);
    } catch (e) {
      notify({ title: 'Projekt nicht gespeichert', body: errMsg(e), tone: 'error' });
    }
  }, []);

  async function flush() {
    if (dirtyRef.current) await saveNow();
  }

  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void saveNow(), 500);
    return () => clearTimeout(t);
  }, [cur, dirty, saveNow]);

  useEffect(() => {
    setCloseGuard(winId, async () => {
      if (dirtyRef.current) await saveNow();
      return true;
    });
    return () => setCloseGuard(winId, null);
  }, [winId, saveNow]);

  useEffect(() => {
    setWindowTitle(winId, cur ? `${cur.project.name} - Projekte` : 'Projekte');
  }, [winId, cur?.project.name]);

  // ---- launch args: open or import a project file ----
  useEffect(() => {
    if (!ready || typeof args?.path !== 'string') return;
    const path = args.path;
    void (async () => {
      if (basename(path) === PROJECT_FILE && dirname(dirname(path)) === PROJECTS_DIR) {
        await select(path);
        return;
      }
      if (extOf(path) !== '.iproj' || !vfs.exists(path)) return;
      try {
        const parsed = parseProject(JSON.parse(await vfs.readText(path)), basename(path).replace(/\.iproj$/i, ''));
        if (!parsed) throw new Error('Keine gültige Projektdatei');
        const ok = await confirmDialog({ title: 'Projekt importieren?', message: `"${parsed.name}" wird als neues Projekt unter /Projekte angelegt.`, confirmLabel: 'Importieren' });
        if (!ok) return;
        const created = await createProjectOnDisk(parsed.name, (p) => withActivity({ ...parsed, id: p.id, created: p.created }, `Importiert aus ${path}`));
        await select(created);
      } catch (e) {
        notify({ title: 'Import fehlgeschlagen', body: errMsg(e), tone: 'error' });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ready]);

  // ---- project actions ----
  const newProject = async () => {
    const name = await promptDialog({ title: 'Neues Projekt', message: 'Wie soll das Projekt heißen?', placeholder: 'z. B. Album aufnehmen', confirmLabel: 'Anlegen' });
    if (!name?.trim()) return;
    try {
      const path = await createProjectOnDisk(name);
      logAction('projekte', `Projekt angelegt: ${name.trim()}`);
      await select(path);
      setTab('board');
    } catch (e) {
      notify({ title: 'Projekt nicht angelegt', body: errMsg(e), tone: 'error' });
    }
  };

  const commitName = async () => {
    const c = curRef.current;
    if (!c) return;
    const name = nameDraft.trim();
    if (!name || name === c.project.name) {
      setNameDraft(c.project.name);
      return;
    }
    try {
      await flush();
      const r = await renameProject(c.path, curRef.current!.project, name);
      savedMod.current = vfs.resolve(r.path)?.modified ?? 0;
      setCur(r);
      setDirty(false);
    } catch (e) {
      notify({ title: 'Umbenennen fehlgeschlagen', body: errMsg(e), tone: 'error' });
      setNameDraft(c.project.name);
    }
  };

  const deleteProject = async () => {
    if (!cur) return;
    const dir = dirname(cur.path);
    const ok = await confirmDialog({
      title: `"${cur.project.name}" löschen?`,
      message: 'Der Projektordner kommt mit allen Dateien in den Papierkorb und kann dort wiederhergestellt werden.',
      confirmLabel: 'In Papierkorb',
      danger: true,
      details: [dir],
    });
    if (!ok) return;
    try {
      await vfs.trash(dir);
      logAction('projekte', `Projekt gelöscht: ${cur.project.name}`);
      setDirty(false);
      setCur(null);
      setShowList(true);
    } catch (e) {
      notify({ title: 'Löschen fehlgeschlagen', body: errMsg(e), tone: 'error' });
    }
  };

  const reportAsNote = async () => {
    if (!cur) return;
    const path = await createNote(`${cur.project.name} Bericht`, projectToMarkdown(cur.project), dirname(cur.path));
    update((p) => ({ ...p, links: [...p.links, { id: newId('l'), path, kind: 'note', added: Date.now() }] }), 'Bericht als Notiz gespeichert');
    openApp('notes', { path });
  };

  const projectMenu = (e: React.MouseEvent) => {
    if (!cur) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: MenuItem[] = [
      { label: 'Bericht als Notiz speichern', icon: 'note', onSelect: () => void reportAsNote() },
      { label: 'Bericht exportieren (.md)', icon: 'download', onSelect: () => void saveFile(new Blob([projectToMarkdown(cur.project)], { type: 'text/markdown' }), `${cur.project.name}.md`) },
      { label: 'Projektdatei exportieren', icon: 'download', onSelect: () => void saveFile(new Blob([serializeProject(cur.project)], { type: 'application/json' }), `${cur.project.name}.iproj`) },
      { label: 'Ordner in Dateien öffnen', icon: 'folderOpen', onSelect: () => openApp('files', { path: dirname(cur.path) }) },
      { separator: true, label: '' },
      { label: 'Projekt löschen', icon: 'trash', danger: true, onSelect: () => void deleteProject() },
    ];
    openContextMenu({ clientX: r.right - 8, clientY: r.bottom + 4 }, items);
  };

  // ---- task actions ----
  const taskName = (id: string) => cur?.project.tasks.find((t) => t.id === id)?.title ?? 'Aufgabe';
  const addTask = (status: TaskStatus, title: string) => {
    const t = createTask(title, { status });
    update((p) => ({ ...p, tasks: [...p.tasks, t] }), `Aufgabe "${t.title}" hinzugefügt`);
    return t.id;
  };
  const onMove = useCallback(
    (id: string, status: TaskStatus, beforeId: string | null) => {
      const t = curRef.current?.project.tasks.find((x) => x.id === id);
      if (!t) return;
      update((p) => moveTask(p, id, status, beforeId), t.status !== status ? `"${t.title}" nach ${taskStatusLabel(status)} verschoben` : undefined);
    },
    [update],
  );
  const setTaskStatus = (id: string, status: TaskStatus) => {
    const t = cur?.project.tasks.find((x) => x.id === id);
    if (!t || t.status === status) return;
    update((p) => updateTask(p, id, { status }), `"${t.title}": ${taskStatusLabel(status)}`);
  };
  const deleteTask = async (id: string) => {
    const name = taskName(id);
    const ok = await confirmDialog({ title: 'Aufgabe löschen?', message: `"${name}" wird endgültig entfernt.`, confirmLabel: 'Löschen', danger: true });
    if (!ok) return;
    if (openTask === id) setOpenTask(null);
    update((p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== id) }), `Aufgabe "${name}" gelöscht`);
  };

  // ---- links ----
  const linkedPaths = useMemo(() => new Set(cur?.project.links.map((l) => l.path) ?? []), [cur?.project.links]);
  const addLink = (path: string, kind: 'file' | 'note') => {
    setPicker(null);
    if (linkedPaths.has(path)) return;
    update((p) => ({ ...p, links: [...p.links, { id: newId('l'), path, kind, added: Date.now() }] }), `${kind === 'note' ? 'Notiz' : 'Datei'} verknüpft: ${basename(path)}`);
  };
  const removeLink = (id: string) => {
    const l = cur?.project.links.find((x) => x.id === id);
    if (!l) return;
    update((p) => ({ ...p, links: p.links.filter((x) => x.id !== id) }), `Verknüpfung entfernt: ${basename(l.path)}`);
  };
  const newNote = async () => {
    if (!cur) return;
    const title = await promptDialog({ title: 'Neue Notiz im Projekt', message: 'Titel der Notiz:', value: `${cur.project.name} Notiz`, confirmLabel: 'Anlegen' });
    if (!title?.trim()) return;
    const path = await createNote(title, `# ${title.trim()}\n\nProjekt: ${cur.project.name}\n\n`, dirname(cur.path));
    update((p) => ({ ...p, links: [...p.links, { id: newId('l'), path, kind: 'note', added: Date.now() }] }), `Notiz angelegt: ${basename(path)}`);
    openApp('notes', { path });
  };
  const importIntoProject = async () => {
    if (!cur) return;
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const nodes = await importFiles(files, dirname(cur.path));
    if (nodes.length) update((p) => p, `${nodes.length} Datei(en) in den Projektordner importiert`);
  };
  const openPath = (path: string) => {
    if (!vfs.exists(path)) {
      notify({ title: 'Nicht gefunden', body: `${path} wurde verschoben oder gelöscht.`, tone: 'warn' });
      return;
    }
    if (appForFile(path)) openFile(path);
    else openApp('files', { path });
  };

  // ---- derived ----
  const shownEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (entries ?? []).map((e) => (cur && e.path === cur.path ? { ...e, project: cur.project } : e));
    return list.filter((e) => {
      if (q && !`${e.project.name} ${e.project.description}`.toLowerCase().includes(q)) return false;
      if (statusFilter === 'alle') return true;
      if (statusFilter === 'offen') return e.project.status !== 'fertig' && e.project.status !== 'getestet';
      return e.project.status === statusFilter;
    });
  }, [entries, cur, search, statusFilter]);

  const project = cur?.project ?? null;
  const task = project && openTask ? project.tasks.find((t) => t.id === openTask) ?? null : null;
  const folderFiles = useMemo(() => {
    if (!cur) return [];
    return vfs
      .walk(dirname(cur.path), (n) => n.kind === 'file' && n.name !== PROJECT_FILE)
      .map((n) => ({ node: n, path: vfs.pathOf(n) }))
      .sort((a, b) => b.node.modified - a.node.modified);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.path, v]);

  const compact = w > 0 && w < 760;
  const listVisible = !compact || showList || !cur;
  const mainVisible = !compact || (!showList && !!cur);

  // ---- render ----
  return (
    <div className="app-root pj-root" ref={rootRef}>
      <div className="app-body">
        {listVisible && (
          <nav className="pj-side" aria-label="Projekte">
            <div className="pj-side-head">
              <h3>Projekte</h3>
              <Button size="sm" variant="primary" icon="plus" onClick={() => void newProject()}>
                Neu
              </Button>
            </div>
            <div className="pj-search">
              <Icon name="search" size={15} />
              <input className="ui-input" type="search" placeholder="Projekte suchen" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Projekte suchen" />
            </div>
            <Select<StatusFilter>
              value={statusFilter}
              onChange={setStatusFilter}
              options={[{ value: 'alle', label: 'Alle Projekte' }, { value: 'offen', label: 'Nicht abgeschlossen' }, ...PROJECT_STATUS.map((s) => ({ value: s.value, label: s.label }))]}
            />
            <div className="pj-proj-list">
              {entries === null && <div className="pj-empty-line">Lade Projekte...</div>}
              {entries && shownEntries.length === 0 && <div className="pj-empty-line">{entries.length ? 'Keine Treffer' : 'Noch keine Projekte'}</div>}
              {shownEntries.map((e) => {
                const pr = progress(e.project);
                const open = e.project.tasks.filter((t) => !isDone(t.status)).length;
                const overdue = isOverdue(e.project.due, e.project.status);
                return (
                  <button
                    key={e.path}
                    type="button"
                    className={`pj-proj ${cur?.path === e.path ? 'on' : ''}`}
                    style={{ '--pc': e.project.color } as React.CSSProperties}
                    onClick={() => void select(e.path)}
                  >
                    <span className="pj-proj-top">
                      <span className="pj-dot" />
                      <b>{e.project.name}</b>
                      <span className={`ui-badge ${statusTone(e.project.status)}`}>{projectStatusLabel(e.project.status)}</span>
                    </span>
                    <span className="pj-bar">
                      <span style={{ width: `${pr * 100}%` }} />
                    </span>
                    <span className="pj-proj-meta">
                      <span>{e.project.tasks.length ? `${open} offen von ${e.project.tasks.length}` : 'Keine Aufgaben'}</span>
                      {e.project.due && <span className={overdue ? 'danger' : ''}>bis {formatDue(e.project.due)}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {mainVisible && (
          <main className="pj-main">
            {!project ? (
              <Empty icon="layers" title={entries?.length ? 'Kein Projekt ausgewählt' : 'Noch keine Projekte'}>
                <p>Projekte bündeln Aufgaben, Fristen, Dateien und Notizen an einem Ort.</p>
                <Button variant="primary" icon="plus" onClick={() => void newProject()}>
                  Projekt anlegen
                </Button>
              </Empty>
            ) : (
              <>
                <header className="pj-head" style={{ '--pc': project.color } as React.CSSProperties}>
                  {compact && <IconButton icon="arrowLeft" label="Zur Projektliste" onClick={() => setShowList(true)} />}
                  <div className="pj-color-wrap">
                    <button type="button" className="pj-color" aria-label="Farbe wählen" title="Farbe" onClick={() => setColorOpen((o) => !o)} />
                    {colorOpen && (
                      <div className="pj-pop" onMouseLeave={() => setColorOpen(false)}>
                        <Swatches
                          value={project.color}
                          colors={PALETTE.filter((c) => c !== '#0b0e1c' && c !== '#ffffff')}
                          onChange={(c) => {
                            update((p) => ({ ...p, color: c }));
                            setColorOpen(false);
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <input
                    className="pj-name"
                    value={nameDraft}
                    aria-label="Projektname"
                    maxLength={120}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={() => void commitName()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setNameDraft(project.name);
                    }}
                  />
                  <div className="pj-head-tools">
                    <Select<ProjectStatus>
                      value={project.status}
                      onChange={(s) => update((p) => ({ ...p, status: s }), `Status: ${projectStatusLabel(s)}`)}
                      options={PROJECT_STATUS.map((s) => ({ value: s.value, label: s.label }))}
                    />
                    <label className={`pj-due ${isOverdue(project.due, project.status) ? 'danger' : ''}`} title="Fälligkeitsdatum des Projekts">
                      <Icon name="calendar" size={14} />
                      <input
                        type="date"
                        value={project.due ?? ''}
                        aria-label="Projekt fällig am"
                        onChange={(e) => update((p) => ({ ...p, due: e.target.value || null }), e.target.value ? `Frist: ${formatDue(e.target.value)}` : 'Frist entfernt')}
                      />
                    </label>
                    <span className="pj-progress" title={`${project.tasks.filter((t) => isDone(t.status)).length} von ${project.tasks.length} Aufgaben erledigt`}>
                      <ProgressRing value={progress(project)} />
                    </span>
                    <span className={`pj-save ${dirty ? 'dirty' : ''}`} title={dirty ? 'Wird gespeichert' : 'Gespeichert'}>
                      <Icon name={dirty ? 'refresh' : 'check'} size={14} />
                    </span>
                    <button type="button" className="ui-icon-btn" aria-label="Weitere Aktionen" title="Weitere Aktionen" aria-haspopup="menu" onClick={projectMenu}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                        <circle cx="5" cy="12" r="1.8" />
                        <circle cx="12" cy="12" r="1.8" />
                        <circle cx="19" cy="12" r="1.8" />
                      </svg>
                    </button>
                  </div>
                </header>
                <textarea
                  className="pj-desc"
                  rows={1}
                  placeholder="Beschreibung hinzufügen"
                  aria-label="Projektbeschreibung"
                  value={project.description}
                  onChange={(e) => update((p) => ({ ...p, description: e.target.value }))}
                />

                <div className="pj-tabs">
                  <Tabs<Tab>
                    value={tab}
                    onChange={setTab}
                    tabs={[
                      { value: 'board', label: 'Board' },
                      { value: 'list', label: 'Liste' },
                      { value: 'links', label: `Dateien und Notizen (${project.links.length + folderFiles.length})` },
                      { value: 'activity', label: 'Verlauf' },
                    ]}
                  />
                  {(tab === 'board' || tab === 'list') && (
                    <div className="pj-task-filter">
                      <div className="pj-search small">
                        <Icon name="search" size={14} />
                        <input className="ui-input" type="search" placeholder="Aufgaben filtern" value={taskQuery} onChange={(e) => setTaskQuery(e.target.value)} aria-label="Aufgaben filtern" />
                      </div>
                      <Select<Priority | 'alle'>
                        value={prio}
                        onChange={setPrio}
                        options={[{ value: 'alle', label: 'Jede Priorität' }, ...PRIORITIES.map((p) => ({ value: p.value, label: p.label }))]}
                      />
                    </div>
                  )}
                </div>

                <div className="pj-content">
                  {tab === 'board' && (
                    <Board
                      project={project}
                      query={taskQuery}
                      prio={prio}
                      onOpen={setOpenTask}
                      onMove={onMove}
                      onReorder={(id, dir) => update((p) => reorderTask(p, id, dir))}
                      onAdd={(status, title) => void addTask(status, title)}
                      onPriority={(id, pr) => update((p) => updateTask(p, id, { priority: pr }))}
                      onDelete={(id) => void deleteTask(id)}
                    />
                  )}
                  {tab === 'list' && (
                    <TaskList
                      project={project}
                      query={taskQuery}
                      prio={prio}
                      sort={sort}
                      onSort={setSort}
                      onOpen={setOpenTask}
                      onStatus={setTaskStatus}
                      onAdd={(title) => setOpenTask(addTask('geplant', title))}
                    />
                  )}
                  {tab === 'links' && (
                    <div className="pj-links ui-scroll">
                      <section>
                        <div className="pj-sec-head">
                          <h4>Verknüpft</h4>
                          <Button size="sm" icon="link" onClick={() => setPicker('file')}>
                            Datei verknüpfen
                          </Button>
                          <Button size="sm" icon="note" onClick={() => setPicker('note')}>
                            Notiz verknüpfen
                          </Button>
                          <Button size="sm" variant="primary" icon="plus" onClick={() => void newNote()}>
                            Neue Notiz
                          </Button>
                        </div>
                        {project.links.length === 0 && <div className="pj-empty-line">Noch nichts verknüpft. Verknüpfte Dateien bleiben an ihrem Ort.</div>}
                        {project.links.map((l) => {
                          const n = vfs.resolve(l.path);
                          return (
                            <div key={l.id} className={`pj-file ${n ? '' : 'missing'}`}>
                              <Icon name={n ? iconFor(n) : 'alert'} size={16} />
                              <button type="button" className="pj-file-name" onClick={() => openPath(l.path)} title={l.path}>
                                <b>{basename(l.path)}</b>
                                <small>{n ? dirname(l.path) : 'Nicht gefunden (verschoben oder gelöscht)'}</small>
                              </button>
                              <span className="ui-badge">{l.kind === 'note' ? 'Notiz' : 'Datei'}</span>
                              <IconButton icon="close" label="Verknüpfung entfernen" onClick={() => removeLink(l.id)} />
                            </div>
                          );
                        })}
                      </section>
                      <section>
                        <div className="pj-sec-head">
                          <h4>Im Projektordner</h4>
                          <Button size="sm" icon="upload" onClick={() => void importIntoProject()}>
                            Vom Gerät hinzufügen
                          </Button>
                          <Button size="sm" variant="ghost" icon="folderOpen" onClick={() => openApp('files', { path: dirname(cur!.path) })}>
                            Ordner öffnen
                          </Button>
                        </div>
                        <p className="pj-hint">{dirname(cur!.path)}</p>
                        {folderFiles.length === 0 && <div className="pj-empty-line">Der Ordner enthält noch keine weiteren Dateien.</div>}
                        {folderFiles.map(({ node, path }) => (
                          <div key={node.id} className="pj-file">
                            <Icon name={iconFor(node)} size={16} />
                            <button type="button" className="pj-file-name" onClick={() => openPath(path)} title={path}>
                              <b>{node.name}</b>
                              <small>
                                {formatBytes(node.size)} · {formatDateTime(node.modified)}
                              </small>
                            </button>
                          </div>
                        ))}
                      </section>
                    </div>
                  )}
                  {tab === 'activity' && (
                    <ol className="pj-activity ui-scroll">
                      {project.activity.map((a, i) => (
                        <li key={`${a.t}-${i}`}>
                          <time>{formatDateTime(a.t)}</time>
                          <span>{a.text}</span>
                        </li>
                      ))}
                      {project.activity.length === 0 && <li className="pj-empty-line">Noch keine Einträge.</li>}
                    </ol>
                  )}
                  {task && (
                    <TaskPanel
                      key={task.id}
                      task={task}
                      onChange={(patch) => update((p) => updateTask(p, task.id, patch))}
                      onStatus={(s) => setTaskStatus(task.id, s)}
                      onDelete={() => void deleteTask(task.id)}
                      onClose={() => setOpenTask(null)}
                    />
                  )}
                </div>
              </>
            )}
          </main>
        )}
      </div>
      {picker && (
        <FilePicker
          title={picker === 'note' ? 'Notiz verknüpfen' : 'Datei verknüpfen'}
          notesOnly={picker === 'note'}
          exclude={linkedPaths}
          onPick={(p) => addLink(p, picker === 'note' || ['.md', '.txt', '.isketch'].includes(extOf(p)) ? 'note' : 'file')}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

function TaskList({
  project,
  query,
  prio,
  sort,
  onSort,
  onOpen,
  onStatus,
  onAdd,
}: {
  project: Project;
  query: string;
  prio: Priority | 'alle';
  sort: TaskSort;
  onSort: (s: TaskSort) => void;
  onOpen: (id: string) => void;
  onStatus: (id: string, s: TaskStatus) => void;
  onAdd: (title: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const tasks = sortTasks(project.tasks.filter((t) => matchesTask(t, query, prio)), sort);
  const prioOf = (p: Priority) => PRIORITIES.find((x) => x.value === p)!;
  return (
    <div className="pj-list ui-scroll">
      <div className="pj-list-tools">
        <div className="pj-add-inline">
          <input
            className="ui-input"
            placeholder="Neue Aufgabe, dann Enter"
            aria-label="Neue Aufgabe"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.trim()) {
                onAdd(draft.trim());
                setDraft('');
              }
            }}
          />
        </div>
        <Select<TaskSort>
          value={sort}
          onChange={onSort}
          options={[
            { value: 'manual', label: 'Reihenfolge wie Board' },
            { value: 'due', label: 'Nach Fälligkeit' },
            { value: 'priority', label: 'Nach Priorität' },
            { value: 'title', label: 'Nach Titel' },
          ]}
        />
      </div>
      <table className="pj-table">
        <thead>
          <tr>
            <th aria-label="Erledigt" />
            <th>Aufgabe</th>
            <th>Status</th>
            <th>Priorität</th>
            <th>Fällig</th>
            <th>Checkliste</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t: Task) => {
            const p = prioOf(t.priority);
            const done = t.checklist.filter((c) => c.done).length;
            return (
              <tr key={t.id} className={isDone(t.status) ? 'done' : ''}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${t.title} erledigt`}
                    checked={isDone(t.status)}
                    onChange={(e) => onStatus(t.id, e.target.checked ? 'fertig' : 'geplant')}
                  />
                </td>
                <td>
                  <button type="button" className="pj-link" onClick={() => onOpen(t.id)}>
                    {t.title}
                  </button>
                </td>
                <td>
                  <select className="ui-select pj-mini-select" value={t.status} aria-label="Status" onChange={(e) => onStatus(t.id, e.target.value as TaskStatus)}>
                    {TASK_COLUMNS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <span className="pj-prio" style={{ '--prio': p.color } as React.CSSProperties}>
                    {p.label}
                  </span>
                </td>
                <td className={isOverdue(t.due, t.status) ? 'danger' : ''}>{t.due ? formatDue(t.due) : ''}</td>
                <td>{t.checklist.length ? `${done}/${t.checklist.length}` : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {tasks.length === 0 && <div className="pj-empty-line">{project.tasks.length ? 'Keine Aufgabe passt zum Filter.' : 'Noch keine Aufgaben.'}</div>}
    </div>
  );
}
