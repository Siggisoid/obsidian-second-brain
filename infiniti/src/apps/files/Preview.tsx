// Preview and properties pane of the Files app.
import { useEffect, useMemo, useState } from 'react';
import { appForFile, appsForFile } from '../registry';
import { notify } from '../../core/notifications';
import { useVfsVersion, vfs, type VNode } from '../../core/storage/vfs';
import { formatBytes, formatDateTime } from '../../core/util';
import { openApp } from '../../shell/wm';
import { Button, Icon } from '../../ui';
import { useBlobUrl } from './hooks';
import { iconFor, KIND_COLOR, kindOf, parseTags, typeLabel } from './logic';

export type Entry = VNode & { path: string };

const TEXT_PREVIEW_BYTES = 64 * 1024;
const MEDIA_PREVIEW_MAX = 200 * 1024 * 1024;

function TextPreview({ entry }: { entry: Entry }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setText(null);
    vfs
      .readBuffer(entry.path)
      .then((buf) => {
        if (!alive) return;
        const slice = buf.byteLength > TEXT_PREVIEW_BYTES ? buf.slice(0, TEXT_PREVIEW_BYTES) : buf;
        const t = new TextDecoder().decode(slice);
        setText(buf.byteLength > TEXT_PREVIEW_BYTES ? t + '\n\n[... Vorschau gekürzt]' : t);
      })
      .catch(() => alive && setText('(Datei konnte nicht gelesen werden)'));
    return () => {
      alive = false;
    };
  }, [entry.path, entry.modified]);
  if (text === null) return <div className="fm-pv-loading">Lade Vorschau...</div>;
  return <pre className="fm-pv-text">{text || '(leer)'}</pre>;
}

function MediaPreview({ entry }: { entry: Entry }) {
  const kind = kindOf(entry);
  const tooBig = entry.size > MEDIA_PREVIEW_MAX;
  const url = useBlobUrl(entry.path, entry, !tooBig && (kind === 'image' || kind === 'audio' || kind === 'video'));
  if (tooBig) return <div className="fm-pv-icon"><Icon name={iconFor(entry)} size={64} stroke={1.2} style={{ color: KIND_COLOR[kind] }} /></div>;
  if (!url) return <div className="fm-pv-loading">Lade Vorschau...</div>;
  if (kind === 'image') return <img className="fm-pv-img" src={url} alt={entry.name} draggable={false} />;
  if (kind === 'audio' && !/\.midi?$/i.test(entry.name)) return <audio className="fm-pv-audio" src={url} controls preload="metadata" />;
  if (kind === 'video') return <video className="fm-pv-video" src={url} controls preload="metadata" />;
  return <div className="fm-pv-icon"><Icon name={iconFor(entry)} size={64} stroke={1.2} style={{ color: KIND_COLOR[kind] }} /></div>;
}

function TagEditor({ entry }: { entry: Entry }) {
  const [value, setValue] = useState(entry.tags.join(', '));
  useEffect(() => setValue(entry.tags.join(', ')), [entry.path, entry.tags]);
  const save = async () => {
    const tags = parseTags(value);
    if (tags.join(',') === entry.tags.join(',')) return;
    try {
      await vfs.setMeta(entry.path, {}, tags);
    } catch (e) {
      notify({ title: 'Tags nicht gespeichert', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };
  return (
    <div className="fm-pv-tags">
      <label className="ui-label" htmlFor={`tags-${entry.id}`}>
        Tags
      </label>
      <input
        id={`tags-${entry.id}`}
        className="ui-input"
        value={value}
        placeholder="z. B. arbeit, idee"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          }
          e.stopPropagation();
        }}
      />
      {entry.tags.length > 0 && (
        <div className="fm-pv-taglist">
          {entry.tags.map((t) => (
            <span key={t} className="ui-badge accent">
              #{t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DirStats({ entry }: { entry: Entry }) {
  const v = useVfsVersion();
  const stats = useMemo(() => {
    const all = vfs.walk(entry.path);
    let files = 0;
    let dirs = 0;
    let bytes = 0;
    for (const n of all) {
      if (n.kind === 'file') {
        files++;
        bytes += n.size;
      } else dirs++;
    }
    return { files, dirs, bytes };
  }, [entry.path, v]);
  return (
    <>
      <dt>Inhalt</dt>
      <dd>
        {stats.files} Dateien, {stats.dirs} Ordner
      </dd>
      <dt>Gesamtgröße</dt>
      <dd>{formatBytes(stats.bytes)}</dd>
    </>
  );
}

export function Preview({
  entries,
  inTrash,
  onOpen,
  onRestore,
}: {
  entries: Entry[];
  inTrash: boolean;
  onOpen: (e: Entry) => void;
  onRestore: (paths: string[]) => void;
}) {
  if (entries.length === 0) {
    return (
      <aside className="fm-preview">
        <div className="fm-pv-empty">
          <Icon name="eye" size={30} stroke={1.3} />
          <span>Wähle eine Datei aus, um Vorschau und Eigenschaften zu sehen.</span>
        </div>
      </aside>
    );
  }
  if (entries.length > 1) {
    const bytes = entries.reduce((s, e) => s + (e.kind === 'file' ? e.size : 0), 0);
    const dirs = entries.filter((e) => e.kind === 'dir').length;
    return (
      <aside className="fm-preview">
        <div className="fm-pv-icon">
          <Icon name="layers" size={56} stroke={1.2} />
        </div>
        <h3 className="fm-pv-name">{entries.length} Elemente ausgewählt</h3>
        <dl className="fm-pv-info">
          <dt>Dateien</dt>
          <dd>{entries.length - dirs}</dd>
          <dt>Ordner</dt>
          <dd>{dirs}</dd>
          <dt>Größe</dt>
          <dd>{formatBytes(bytes)}{dirs ? ' (ohne Ordnerinhalt)' : ''}</dd>
        </dl>
        {inTrash && (
          <Button icon="undo" onClick={() => onRestore(entries.filter((e) => e.trashedFrom).map((e) => e.path))}>
            Wiederherstellen
          </Button>
        )}
      </aside>
    );
  }
  const e = entries[0];
  const kind = kindOf(e);
  const apps = e.kind === 'file' ? appsForFile(e.name) : [];
  const def = e.kind === 'file' ? appForFile(e.name) : undefined;
  return (
    <aside className="fm-preview">
      <div className="fm-pv-media">
        {e.kind === 'dir' ? (
          <div className="fm-pv-icon">
            <Icon name="folder" size={64} stroke={1.2} style={{ color: KIND_COLOR.dir }} />
          </div>
        ) : kind === 'text' ? (
          <TextPreview entry={e} />
        ) : (
          <MediaPreview entry={e} />
        )}
      </div>
      <h3 className="fm-pv-name" title={e.name}>
        {e.name}
      </h3>
      <dl className="fm-pv-info">
        <dt>Art</dt>
        <dd>{typeLabel(e)}</dd>
        {e.kind === 'file' ? (
          <>
            <dt>Größe</dt>
            <dd>{formatBytes(e.size)}</dd>
          </>
        ) : (
          <DirStats entry={e} />
        )}
        <dt>Ort</dt>
        <dd className="fm-pv-path">{e.path.slice(0, e.path.length - e.name.length - 1) || '/'}</dd>
        {e.trashedFrom && (
          <>
            <dt>Ursprung</dt>
            <dd className="fm-pv-path">{e.trashedFrom}</dd>
            <dt>Gelöscht</dt>
            <dd>{e.trashedAt ? formatDateTime(e.trashedAt) : '-'}</dd>
          </>
        )}
        <dt>Erstellt</dt>
        <dd>{formatDateTime(e.created)}</dd>
        <dt>Geändert</dt>
        <dd>{formatDateTime(e.modified)}</dd>
        {e.kind === 'file' && (
          <>
            <dt>MIME-Typ</dt>
            <dd className="ui-mono fm-pv-path">{e.mime}</dd>
          </>
        )}
      </dl>
      {!inTrash && <TagEditor entry={e} />}
      <div className="fm-pv-actions">
        {inTrash ? (
          e.trashedFrom ? (
            <Button icon="undo" variant="primary" onClick={() => onRestore([e.path])}>
              Wiederherstellen
            </Button>
          ) : null
        ) : (
          <>
            {(e.kind === 'dir' || def) && (
              <Button icon={e.kind === 'dir' ? 'folderOpen' : 'play'} variant="primary" onClick={() => onOpen(e)}>
                {e.kind === 'dir' ? 'Öffnen' : `Öffnen mit ${def!.name}`}
              </Button>
            )}
            {apps
              .filter((a) => a.id !== def?.id)
              .map((a) => (
                <Button key={a.id} onClick={() => openApp(a.id, { path: e.path })}>
                  Mit {a.name}
                </Button>
              ))}
          </>
        )}
      </div>
    </aside>
  );
}
