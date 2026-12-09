// Detail drawer of a task: title, status, priority, due date, notes and checklist.
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../core/util';
import { Button, Icon, IconButton, Select } from '../../ui';
import { newId, PRIORITIES, TASK_COLUMNS, type Priority, type Task, type TaskStatus } from './model';

export function TaskPanel({
  task,
  onChange,
  onStatus,
  onDelete,
  onClose,
}: {
  task: Task;
  /** Plain edits (no activity entry). */
  onChange: (patch: Partial<Task>) => void;
  onStatus: (s: TaskStatus) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [item, setItem] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  const done = task.checklist.filter((c) => c.done).length;

  useEffect(() => {
    if (task.title === 'Neue Aufgabe') titleRef.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  const addItem = () => {
    const text = item.trim();
    if (!text) return;
    onChange({ checklist: [...task.checklist, { id: newId('c'), text, done: false }] });
    setItem('');
  };

  return (
    <aside
      className="pj-panel"
      aria-label="Aufgabe bearbeiten"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="pj-panel-head">
        <b>Aufgabe</b>
        <IconButton icon="close" label="Schließen (Esc)" onClick={onClose} />
      </div>
      <div className="pj-panel-body">
        <input
          ref={titleRef}
          className="ui-input pj-panel-title"
          value={task.title}
          aria-label="Titel"
          maxLength={300}
          onChange={(e) => onChange({ title: e.target.value })}
          onBlur={(e) => !e.target.value.trim() && onChange({ title: 'Aufgabe' })}
        />
        <div className="pj-panel-grid">
          <Select label="Status" value={task.status} onChange={onStatus} options={TASK_COLUMNS.map((c) => ({ value: c.value, label: c.label }))} />
          <Select<Priority> label="Priorität" value={task.priority} onChange={(p) => onChange({ priority: p })} options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))} />
          <div className="ui-field">
            <label htmlFor={`due-${task.id}`}>Fällig am</label>
            <div className="pj-date">
              <input id={`due-${task.id}`} className="ui-input" type="date" value={task.due ?? ''} onChange={(e) => onChange({ due: e.target.value || null })} />
              {task.due && <IconButton icon="close" label="Datum entfernen" onClick={() => onChange({ due: null })} />}
            </div>
          </div>
        </div>

        <div className="ui-field">
          <label htmlFor={`notes-${task.id}`}>Notizen</label>
          <textarea
            id={`notes-${task.id}`}
            className="ui-textarea"
            rows={4}
            placeholder="Details, Links, Gedanken"
            value={task.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        </div>

        <div className="pj-check-head">
          <b>Checkliste</b>
          {task.checklist.length > 0 && (
            <span>
              {done} von {task.checklist.length}
            </span>
          )}
        </div>
        {task.checklist.length > 0 && (
          <div className="pj-check-bar">
            <span style={{ width: `${(done / task.checklist.length) * 100}%` }} />
          </div>
        )}
        <ul className="pj-check">
          {task.checklist.map((c) => (
            <li key={c.id} className={c.done ? 'done' : ''}>
              <label>
                <input
                  type="checkbox"
                  checked={c.done}
                  onChange={() => onChange({ checklist: task.checklist.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)) })}
                />
                <span>{c.text}</span>
              </label>
              <IconButton icon="close" label={`"${c.text}" entfernen`} onClick={() => onChange({ checklist: task.checklist.filter((x) => x.id !== c.id) })} />
            </li>
          ))}
        </ul>
        <div className="pj-check-add">
          <input
            className="ui-input"
            placeholder="Neuer Punkt"
            aria-label="Neuer Checklistenpunkt"
            value={item}
            onChange={(e) => setItem(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addItem()}
          />
          <IconButton icon="plus" label="Punkt hinzufügen" onClick={addItem} disabled={!item.trim()} />
        </div>

        <div className="pj-panel-foot">
          <span>
            <Icon name="clock" size={12} /> Erstellt {formatDateTime(task.created)}
            {task.doneAt ? ` · erledigt ${formatDateTime(task.doneAt)}` : ''}
          </span>
          <Button size="sm" variant="danger" icon="trash" onClick={onDelete}>
            Aufgabe löschen
          </Button>
        </div>
      </div>
    </aside>
  );
}
