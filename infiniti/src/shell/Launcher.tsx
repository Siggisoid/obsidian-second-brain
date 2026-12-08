import { useEffect, useMemo, useRef, useState } from 'react';
import { allApps } from '../apps/registry';
import type { AppCategory } from '../apps/types';
import { listActions, runAction } from '../core/actions';
import { vfs, type VNode } from '../core/storage/vfs';
import { useStore } from '../core/store';
import { formatDate } from '../core/util';
import { Icon } from '../ui/icons';
import { AppTile } from './AppTile';
import { closePanels, shellStore } from './shellState';
import { openApp, openFile } from './wm';

const CATS: { id: AppCategory; label: string }[] = [
  { id: 'air', label: 'AIR Mode' },
  { id: 'kreativ', label: 'Kreativ' },
  { id: '3d', label: '3D' },
  { id: 'musik', label: 'Musik' },
  { id: 'produktiv', label: 'Produktiv' },
  { id: 'system', label: 'System' },
];

type Result =
  | { kind: 'app'; id: string; label: string; sub: string }
  | { kind: 'action'; id: string; label: string; sub: string }
  | { kind: 'file'; node: VNode; path: string; label: string; sub: string }
  | { kind: 'ask'; label: string; sub: string };

function score(text: string, q: string): number {
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 3;
  if (t.split(/\s+/).some((w) => w.startsWith(q))) return 2;
  return t.includes(q) ? 1 : 0;
}

export function Launcher() {
  const initial = useStore(shellStore, (s) => s.launcherQuery);
  const [q, setQ] = useState(initial);
  const [files, setFiles] = useState<VNode[]>([]);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const apps = allApps().filter((a) => !a.hidden);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    let alive = true;
    const query = q.trim();
    if (query.length < 2) {
      setFiles([]);
      return;
    }
    const t = setTimeout(() => {
      vfs.search(query, { content: true, limit: 8 }).then((r) => alive && setFiles(r));
    }, 140);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const results = useMemo<Result[]>(() => {
    const query = q.trim().toLowerCase();
    if (!query) return [];
    const out: (Result & { s: number })[] = [];
    for (const a of apps) {
      const s = Math.max(score(a.name, query) * 2, ...(a.keywords ?? []).map((k) => score(k, query)), score(a.description, query) > 0 ? 1 : 0);
      if (s) out.push({ kind: 'app', id: a.id, label: a.name, sub: a.description, s: s + 2 });
    }
    for (const act of listActions()) {
      if (act.userVisible === false || act.critical) continue;
      const s = Math.max(score(act.title, query), score(act.description, query) > 0 ? 0.5 : 0);
      if (s) out.push({ kind: 'action', id: act.id, label: act.title, sub: act.description, s });
    }
    out.sort((a, b) => b.s - a.s);
    const list: Result[] = out.slice(0, 12);
    for (const f of files) {
      const path = vfs.pathOf(f);
      list.push({ kind: 'file', node: f, path, label: f.name, sub: `${path} - ${formatDate(f.modified)}` });
    }
    list.push({ kind: 'ask', label: `Assistent fragen: "${q.trim()}"`, sub: 'Antwort, Recherche oder Aktion durch den KI-Assistenten' });
    return list;
  }, [q, files, apps]);

  useEffect(() => setSel(0), [q]);

  const run = (r: Result) => {
    closePanels();
    if (r.kind === 'app') openApp(r.id);
    else if (r.kind === 'action') void runAction(r.id, {}, 'user');
    else if (r.kind === 'file') {
      if (r.node.kind === 'dir') openApp('files', { path: r.path });
      else openFile(r.path);
    } else openApp('assistant', { prompt: q.trim() });
  };

  return (
    <>
      <div className="overlay-scrim" onPointerDown={closePanels} />
      <div className="launcher" role="dialog" aria-label="Apps und Suche">
        <div className="launcher-search">
          <Icon name="search" size={22} />
          <input
            ref={input}
            value={q}
            placeholder="Apps, Aktionen und Dateien suchen oder den Assistenten fragen"
            aria-label="Suche"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closePanels();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(results.length - 1, s + 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              }
              if (e.key === 'Enter' && results[sel]) run(results[sel]);
            }}
          />
          <span className="ui-kbd">Esc</span>
        </div>
        <div className="launcher-body">
          {!q.trim() &&
            CATS.map((c) => {
              const list = apps.filter((a) => a.category === c.id);
              if (!list.length) return null;
              return (
                <section key={c.id}>
                  <div className="launcher-section">{c.label}</div>
                  <div className="launcher-grid">
                    {list.map((a) => (
                      <button key={a.id} className="launcher-app" onClick={() => run({ kind: 'app', id: a.id, label: a.name, sub: '' })} title={a.description}>
                        <AppTile app={a} size={52} />
                        {a.name}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          {q.trim() &&
            results.map((r, i) => (
              <button key={i} className={`launcher-result ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(r)}>
                {r.kind === 'app' ? (
                  <AppTile app={apps.find((a) => a.id === r.id)!} size={34} />
                ) : (
                  <span className="ui-icon-btn" style={{ background: 'var(--surface-3)' }}>
                    <Icon name={r.kind === 'action' ? 'bolt' : r.kind === 'file' ? (r.node.kind === 'dir' ? 'folder' : 'file') : 'sparkle'} />
                  </span>
                )}
                <span style={{ minWidth: 0 }}>
                  {r.label}
                  <small style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.sub}</small>
                </span>
              </button>
            ))}
        </div>
      </div>
    </>
  );
}
