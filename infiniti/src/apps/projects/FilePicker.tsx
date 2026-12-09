// Small in-app picker for linking INFINITI files or notes to a project.
import { useEffect, useMemo, useRef, useState } from 'react';
import { TRASH_PATH, useVfsVersion, vfs } from '../../core/storage/vfs';
import { extOf, formatDateTime } from '../../core/util';
import { Icon, IconButton } from '../../ui';
import { iconFor } from '../files/logic';
import { PROJECT_FILE } from './store';

const NOTE_EXTS = ['.md', '.txt', '.isketch'];
const LIMIT = 200;

export function FilePicker({
  title,
  notesOnly,
  exclude,
  onPick,
  onClose,
}: {
  title: string;
  notesOnly?: boolean;
  exclude: Set<string>;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const v = useVfsVersion();
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const files = useMemo(() => {
    const out: { path: string; name: string; modified: number; mime: string }[] = [];
    for (const n of vfs.walk('/', (x) => x.kind === 'file')) {
      const path = vfs.pathOf(n);
      if (path.startsWith(TRASH_PATH + '/') || path.split('/').some((p) => p.startsWith('.'))) continue;
      if (n.name === PROJECT_FILE || exclude.has(path)) continue;
      if (notesOnly && !NOTE_EXTS.includes(extOf(n.name))) continue;
      out.push({ path, name: n.name, modified: n.modified, mime: n.mime });
    }
    return out.sort((a, b) => b.modified - a.modified);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, notesOnly, exclude]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = files.filter((f) => words.every((w) => f.path.toLowerCase().includes(w)));

  return (
    <div className="pj-modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="pj-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="pj-modal-head">
          <b>{title}</b>
          <IconButton icon="close" label="Schließen" onClick={onClose} />
        </div>
        <div className="pj-search">
          <Icon name="search" size={15} />
          <input ref={inputRef} className="ui-input" type="search" placeholder="Name oder Ordner suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Dateien suchen" />
        </div>
        <div className="pj-pick-list">
          {hits.slice(0, LIMIT).map((f) => (
            <button key={f.path} type="button" className="pj-pick" onClick={() => onPick(f.path)}>
              <Icon name={iconFor({ kind: 'file', name: f.name, mime: f.mime })} size={16} />
              <span className="pj-pick-name">
                <b>{f.name}</b>
                <small>{f.path.slice(0, f.path.length - f.name.length - 1) || '/'}</small>
              </span>
              <small className="pj-pick-date">{formatDateTime(f.modified)}</small>
            </button>
          ))}
          {hits.length === 0 && <div className="pj-empty-line">{files.length ? 'Keine Treffer' : notesOnly ? 'Noch keine Notizen vorhanden' : 'Noch keine Dateien vorhanden'}</div>}
          {hits.length > LIMIT && <div className="pj-empty-line">{hits.length - LIMIT} weitere: Suche verfeinern</div>}
        </div>
      </div>
    </div>
  );
}
