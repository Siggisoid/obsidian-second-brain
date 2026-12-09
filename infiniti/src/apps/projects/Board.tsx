// Kanban board: four columns, cards can be dragged with mouse, pen, hand
// cursor or touch (hold briefly), or moved with Alt + arrow keys.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, openContextMenu, type MenuItem } from '../../ui';
import {
  adjacentStatus,
  formatDue,
  isOverdue,
  matchesTask,
  PRIORITIES,
  TASK_COLUMNS,
  tasksIn,
  type Priority,
  type Project,
  type Task,
  type TaskStatus,
} from './model';

interface DragState {
  id: string;
  /** Pointer position relative to the board wrapper. */
  x: number;
  y: number;
  offX: number;
  offY: number;
  w: number;
  over: { status: TaskStatus; beforeId: string | null } | null;
}

export interface BoardProps {
  project: Project;
  query: string;
  prio: Priority | 'alle';
  onOpen: (id: string) => void;
  onMove: (id: string, status: TaskStatus, beforeId: string | null) => void;
  onReorder: (id: string, dir: -1 | 1) => void;
  onAdd: (status: TaskStatus, title: string) => void;
  onPriority: (id: string, p: Priority) => void;
  onDelete: (id: string) => void;
}

const prioColor = (p: Priority) => PRIORITIES.find((x) => x.value === p)?.color ?? '#94a3b8';

function Card({
  task,
  dragging,
  onPointerDown,
  onClick,
  onKeyDown,
  onContextMenu,
}: {
  task: Task;
  dragging: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>, t: Task) => void;
  onClick: (t: Task) => void;
  onKeyDown: (e: React.KeyboardEvent, t: Task) => void;
  onContextMenu: (e: React.MouseEvent, t: Task) => void;
}) {
  const done = task.checklist.filter((c) => c.done).length;
  const overdue = isOverdue(task.due, task.status);
  return (
    <button
      type="button"
      className={`pj-card ${dragging ? 'dragging' : ''}`}
      data-task={task.id}
      style={{ '--prio': prioColor(task.priority) } as React.CSSProperties}
      onPointerDown={(e) => onPointerDown(e, task)}
      onClick={() => onClick(task)}
      onKeyDown={(e) => onKeyDown(e, task)}
      onContextMenu={(e) => onContextMenu(e, task)}
      aria-label={`${task.title}, Priorität ${task.priority}${task.due ? `, fällig ${formatDue(task.due)}` : ''}. Alt und Pfeiltasten verschieben.`}
    >
      <span className="pj-card-title">{task.title}</span>
      <span className="pj-card-meta">
        {task.due && (
          <span className={`pj-chip ${overdue ? 'danger' : ''}`}>
            <Icon name="calendar" size={11} /> {formatDue(task.due)}
          </span>
        )}
        {task.checklist.length > 0 && (
          <span className={`pj-chip ${done === task.checklist.length ? 'ok' : ''}`}>
            <Icon name="check" size={11} /> {done}/{task.checklist.length}
          </span>
        )}
        {task.notes.trim() && (
          <span className="pj-chip" title="Hat Notizen">
            <Icon name="note" size={11} />
          </span>
        )}
      </span>
    </button>
  );
}

export function Board({ project, query, prio, onOpen, onMove, onReorder, onAdd, onPriority, onDelete }: BoardProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const setDrag = (d: DragState | null) => {
    dragRef.current = d;
    setDragState(d);
  };
  const [adding, setAdding] = useState<TaskStatus | null>(null);
  const [draft, setDraft] = useState('');
  const suppressClick = useRef(false);
  const pending = useRef<{ id: string; sx: number; sy: number; pointerId: number; touch: boolean; armed: boolean; timer?: ReturnType<typeof setTimeout>; rect: DOMRect } | null>(null);
  const focusAfter = useRef<string | null>(null);
  const filtered = query.trim() !== '' || prio !== 'alle';

  // Restore keyboard focus to a card after it moved.
  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    wrapRef.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`)?.focus();
  });

  const dropTarget = (clientX: number, clientY: number, dragId: string): DragState['over'] => {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-col]');
    if (!el || !wrapRef.current?.contains(el)) return null;
    const status = el.dataset.col as TaskStatus;
    const cards = [...el.querySelectorAll<HTMLElement>('[data-task]')].filter((c) => c.dataset.task !== dragId);
    const before = cards.find((c) => {
      const r = c.getBoundingClientRect();
      return clientY < r.top + r.height / 2;
    });
    // Auto-scroll the column list near its edges.
    const list = el.querySelector<HTMLElement>('.pj-col-list');
    if (list) {
      const r = list.getBoundingClientRect();
      if (clientY < r.top + 36) list.scrollTop -= 14;
      else if (clientY > r.bottom - 36) list.scrollTop += 14;
    }
    return { status, beforeId: before?.dataset.task ?? null };
  };

  useEffect(() => {
    const toLocal = (e: PointerEvent) => {
      const r = wrapRef.current!.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMovePtr = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;
      const dist = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
      if (!p.armed) {
        // Touch: moving before the hold timer fires means scrolling, not dragging.
        if (p.touch && dist > 8) {
          clearTimeout(p.timer);
          pending.current = null;
        }
        return;
      }
      const d = dragRef.current;
      if (!d && dist < 5 && !p.touch) return;
      e.preventDefault();
      const l = toLocal(e);
      const wr = wrapRef.current!.getBoundingClientRect();
      setDrag({
        id: p.id,
        x: l.x,
        y: l.y,
        offX: d?.offX ?? p.sx - p.rect.left,
        offY: d?.offY ?? p.sy - p.rect.top,
        w: d?.w ?? Math.min(p.rect.width, wr.width - 16),
        over: dropTarget(e.clientX, e.clientY, p.id),
      });
    };
    const finish = (e: PointerEvent, cancel: boolean) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;
      clearTimeout(p.timer);
      pending.current = null;
      const d = dragRef.current;
      setDrag(null);
      if (d) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
        if (!cancel && d.over) {
          focusAfter.current = d.id;
          onMove(d.id, d.over.status, d.over.beforeId);
        }
      }
    };
    const up = (e: PointerEvent) => finish(e, false);
    const cancel = (e: PointerEvent) => finish(e, true);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pending.current) {
        clearTimeout(pending.current.timer);
        pending.current = null;
        setDrag(null);
      }
    };
    // While a touch drag is active, stop the browser from scrolling instead.
    const touchMove = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault();
    };
    const wrap = wrapRef.current;
    wrap?.addEventListener('touchmove', touchMove, { passive: false });
    window.addEventListener('pointermove', onMovePtr, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => {
      wrap?.removeEventListener('touchmove', touchMove);
      window.removeEventListener('pointermove', onMovePtr);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onMove]);

  const onCardPointerDown = (e: React.PointerEvent<HTMLButtonElement>, t: Task) => {
    if (e.button !== 0 || filtered) return;
    const touch = e.pointerType === 'touch';
    const rect = e.currentTarget.getBoundingClientRect();
    const p = { id: t.id, sx: e.clientX, sy: e.clientY, pointerId: e.pointerId, touch, armed: !touch, rect } as NonNullable<typeof pending.current>;
    if (touch) {
      p.timer = setTimeout(() => {
        if (pending.current !== p) return;
        p.armed = true;
        navigator.vibrate?.(15);
        const wr = wrapRef.current!.getBoundingClientRect();
        setDrag({ id: t.id, x: p.sx - wr.left, y: p.sy - wr.top, offX: p.sx - rect.left, offY: p.sy - rect.top, w: rect.width, over: { status: t.status, beforeId: null } });
      }, 280);
    }
    pending.current = p;
  };

  const onCardClick = (t: Task) => {
    if (suppressClick.current) return;
    onOpen(t.id);
  };

  const onCardKey = (e: React.KeyboardEvent, t: Task) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const to = adjacentStatus(t.status, e.key === 'ArrowLeft' ? -1 : 1);
      if (to) {
        focusAfter.current = t.id;
        onMove(t.id, to, null);
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      focusAfter.current = t.id;
      onReorder(t.id, e.key === 'ArrowUp' ? -1 : 1);
    } else return;
    e.preventDefault();
  };

  const onCardMenu = (e: React.MouseEvent, t: Task) => {
    const items: MenuItem[] = [{ label: 'Öffnen', icon: 'eye', onSelect: () => onOpen(t.id) }, { separator: true, label: '' }];
    for (const c of TASK_COLUMNS) if (c.value !== t.status) items.push({ label: `Nach "${c.label}"`, icon: 'arrowRight', onSelect: () => onMove(t.id, c.value, null) });
    items.push({ separator: true, label: '' });
    for (const p of PRIORITIES) if (p.value !== t.priority) items.push({ label: `Priorität ${p.label}`, icon: 'tag', onSelect: () => onPriority(t.id, p.value) });
    items.push({ separator: true, label: '' }, { label: 'Löschen', icon: 'trash', danger: true, onSelect: () => onDelete(t.id) });
    openContextMenu(e, items);
  };

  const submitDraft = (status: TaskStatus) => {
    const t = draft.trim();
    if (t) onAdd(status, t);
    setDraft('');
  };

  const dragged = drag ? project.tasks.find((t) => t.id === drag.id) : null;

  return (
    <div className={`pj-board-wrap ${drag ? 'is-dragging' : ''}`} ref={wrapRef}>
      <div className="pj-board">
        {TASK_COLUMNS.map((col) => {
          const all = tasksIn(project, col.value);
          const tasks = all.filter((t) => matchesTask(t, query, prio));
          const over = drag?.over?.status === col.value ? drag.over : null;
          const marker = <div className="pj-drop-marker" key="__marker" />;
          return (
            <section key={col.value} className={`pj-col ${over ? 'over' : ''}`} data-col={col.value} aria-label={`${col.label}, ${all.length} Aufgaben`}>
              <header className="pj-col-head" style={{ '--col': col.color } as React.CSSProperties}>
                <span className="pj-col-dot" />
                <b>{col.label}</b>
                <span className="pj-col-count">{filtered ? `${tasks.length}/${all.length}` : all.length}</span>
                <button
                  type="button"
                  className="pj-col-add"
                  aria-label={`Aufgabe zu ${col.label} hinzufügen`}
                  title="Aufgabe hinzufügen"
                  onClick={() => {
                    setAdding(col.value);
                    setDraft('');
                  }}
                >
                  <Icon name="plus" size={15} />
                </button>
              </header>
              <div className="pj-col-list">
                {tasks.flatMap((t) => {
                  const card = (
                    <Card
                      key={t.id}
                      task={t}
                      dragging={drag?.id === t.id}
                      onPointerDown={onCardPointerDown}
                      onClick={onCardClick}
                      onKeyDown={onCardKey}
                      onContextMenu={onCardMenu}
                    />
                  );
                  return over && over.beforeId === t.id ? [marker, card] : [card];
                })}
                {over && over.beforeId === null && marker}
                {tasks.length === 0 && !adding && !over && <div className="pj-col-empty">{filtered && all.length ? 'Keine Treffer' : 'Keine Aufgaben'}</div>}
                {adding === col.value && (
                  <div className="pj-add">
                    <input
                      className="ui-input"
                      autoFocus
                      placeholder="Titel, dann Enter"
                      aria-label={`Neue Aufgabe in ${col.label}`}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') submitDraft(col.value);
                        else if (e.key === 'Escape') setAdding(null);
                      }}
                      onBlur={() => {
                        if (draft.trim()) submitDraft(col.value);
                        setAdding(null);
                      }}
                    />
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {drag && dragged && (
        <div className="pj-ghost" style={{ left: drag.x - drag.offX, top: drag.y - drag.offY, width: drag.w, '--prio': prioColor(dragged.priority) } as React.CSSProperties}>
          <span className="pj-card-title">{dragged.title}</span>
        </div>
      )}
      {filtered && <div className="pj-filter-note">Filter aktiv: Ziehen ist ausgeschaltet. Verschieben per Kontextmenü oder Alt + Pfeiltasten.</div>}
    </div>
  );
}
