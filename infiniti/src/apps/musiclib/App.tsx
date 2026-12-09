// Musikbibliothek: sounds and recordings, custom instruments and presets.
// Search, tags, favourites, waveform preview, rename, delete, import, export
// and open in the AIR Music Studio.
import { useEffect, useMemo, useRef, useState } from 'react';
import { getAudioContext, getMasterInput, resumeAudio } from '../../core/audio';
import { confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { registerStopper } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { basename, dirname, joinPath, TRASH_PATH, useVfsVersion, vfs, type VNode } from '../../core/storage/vfs';
import { extOf, formatBytes, formatDateTime } from '../../core/util';
import { AUDIO_EXT, INSTRUMENT_DIR, PRESET_DIR } from '../../audio/presets';
import { openApp, openFile, setWindowTitle, useWindow } from '../../shell/wm';
import { Button, Empty, Icon, IconButton, Segmented, Select } from '../../ui';
import type { AppProps } from '../types';
import './styles.css';

type Section = 'sounds' | 'instruments' | 'presets';
type Sort = 'date' | 'name' | 'size';

const FAV = 'favorit';

function isAudio(n: VNode) {
  return n.kind === 'file' && AUDIO_EXT.includes(extOf(n.name));
}

function sectionOf(n: VNode): Section | null {
  if (isAudio(n)) return 'sounds';
  if (n.kind === 'file' && extOf(n.name) === '.iinst') return 'instruments';
  if (n.kind === 'file' && extOf(n.name) === '.ipreset') return 'presets';
  return null;
}

// ---------------------------------------------------------------- waveform

const peakCache = new Map<string, { peaks: Float32Array; duration: number; buffer: AudioBuffer }>();

async function decode(path: string, n: VNode) {
  const key = `${n.id}|${n.modified}`;
  const hit = peakCache.get(key);
  if (hit) return hit;
  if (n.size > 80 * 1024 * 1024) throw new Error('Datei zu groß für die Vorschau (max. 80 MB)');
  const buf = await getAudioContext().decodeAudioData((await vfs.readBuffer(path)).slice(0));
  const W = 900;
  const peaks = new Float32Array(W);
  const per = Math.max(1, Math.floor(buf.length / W));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < W; i++) {
      let m = 0;
      const s = i * per;
      for (let j = 0; j < per && s + j < d.length; j += 4) m = Math.max(m, Math.abs(d[s + j]));
      peaks[i] = Math.max(peaks[i], m);
    }
  }
  const v = { peaks, duration: buf.duration, buffer: buf };
  peakCache.set(key, v);
  if (peakCache.size > 24) peakCache.delete(peakCache.keys().next().value as string);
  return v;
}

let current: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
function stopPreview() {
  if (!current) return;
  try {
    current.src.stop();
  } catch {
    /* stopped */
  }
  current.gain.disconnect();
  current = null;
}
registerStopper('musikbibliothek', stopPreview);

function Preview({ node, path }: { node: VNode; path: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<{ loading: boolean; error: string | null; duration: number }>({ loading: true, error: null, duration: 0 });
  const [playing, setPlaying] = useState(false);
  const startRef = useRef<{ ctxTime: number; offset: number } | null>(null);
  const data = useRef<Awaited<ReturnType<typeof decode>> | null>(null);

  useEffect(() => {
    let alive = true;
    data.current = null;
    setState({ loading: true, error: null, duration: 0 });
    decode(path, node)
      .then((d) => {
        if (!alive) return;
        data.current = d;
        setState({ loading: false, error: null, duration: d.duration });
      })
      .catch((e: Error) => alive && setState({ loading: false, error: e.message, duration: 0 }));
    return () => {
      alive = false;
      stopPreview();
      setPlaying(false);
    };
  }, [path, node.modified]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const c = canvas.current;
      const d = data.current;
      if (c && d) {
        const dpr = Math.min(2, devicePixelRatio || 1);
        const w = c.clientWidth;
        const h = c.clientHeight;
        c.width = w * dpr;
        c.height = h * dpr;
        const g = c.getContext('2d')!;
        g.scale(dpr, dpr);
        const cs = getComputedStyle(c);
        const accent = cs.getPropertyValue('--accent').trim() || '#4f8cff';
        const dim = cs.getPropertyValue('--text-3').trim() || '#707aa8';
        let pos = 0;
        if (startRef.current && playing) {
          const ctx = getAudioContext();
          pos = Math.min(1, (startRef.current.offset + ctx.currentTime - startRef.current.ctxTime) / d.duration);
        }
        for (let x = 0; x < w; x++) {
          const p = d.peaks[Math.floor((x / w) * d.peaks.length)] ?? 0;
          const bh = Math.max(1, p * (h - 6));
          g.fillStyle = x / w <= pos ? accent : dim;
          g.fillRect(x, (h - bh) / 2, 1, bh);
        }
        if (playing) {
          g.fillStyle = '#fff';
          g.fillRect(pos * w, 0, 1.5, h);
        }
      }
      if (playing) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing, state.duration]);

  const play = async (offset = 0) => {
    const d = data.current;
    if (!d) return;
    const ctx = await resumeAudio();
    stopPreview();
    const src = ctx.createBufferSource();
    src.buffer = d.buffer;
    const gain = ctx.createGain();
    src.connect(gain).connect(getMasterInput());
    src.start(0, offset);
    current = { src, gain };
    startRef.current = { ctxTime: ctx.currentTime, offset };
    setPlaying(true);
    src.onended = () => {
      if (current?.src === src) {
        current = null;
        setPlaying(false);
      }
    };
  };

  return (
    <div className="lib-preview">
      <canvas
        ref={canvas}
        className="lib-wave"
        aria-label="Wellenform: klicken zum Abspielen ab dieser Stelle"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (state.duration) void play(((e.clientX - r.left) / r.width) * state.duration);
        }}
      />
      <div className="ui-row">
        <Button
          variant="primary"
          icon={playing ? 'stop' : 'play'}
          disabled={state.loading || !!state.error}
          onClick={() => {
            if (playing) {
              stopPreview();
              setPlaying(false);
            } else void play(0);
          }}
        >
          {playing ? 'Stopp' : 'Anhören'}
        </Button>
        <span className="ui-muted">{state.loading ? 'Wird geladen ...' : state.error ? state.error : `${state.duration.toFixed(1)} s`}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- app

export default function App({ winId }: AppProps) {
  const v = useVfsVersion();
  const win = useWindow(winId);
  const [section, setSection] = useState<Section>('sounds');
  const [query, setQuery] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [sort, setSort] = useState<Sort>('date');
  const [sel, setSel] = useState<string | null>(null);

  useEffect(() => setWindowTitle(winId, 'Musikbibliothek'), [winId]);
  useEffect(() => () => stopPreview(), []);
  useEffect(() => {
    if (win?.minimized) stopPreview();
  }, [win?.minimized]);

  const all = useMemo(() => {
    void v;
    return vfs.walk('/', (n) => n.kind === 'file' && sectionOf(n) !== null).filter((n) => !vfs.pathOf(n).startsWith(TRASH_PATH));
  }, [v]);

  const counts = useMemo(() => {
    const c: Record<Section, number> = { sounds: 0, instruments: 0, presets: 0 };
    for (const n of all) c[sectionOf(n)!]++;
    return c;
  }, [all]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = all.filter((n) => sectionOf(n) === section && (!favOnly || n.tags.includes(FAV)) && (!q || n.name.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)) || vfs.pathOf(n).toLowerCase().includes(q)));
    list.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'de') : sort === 'size' ? b.size - a.size : b.modified - a.modified));
    return list;
  }, [all, section, query, favOnly, sort]);

  const selected = items.find((n) => n.id === sel) ?? null;
  const selPath = selected ? vfs.pathOf(selected) : null;

  const toggleFav = async (n: VNode) => {
    const tags = n.tags.includes(FAV) ? n.tags.filter((t) => t !== FAV) : [...n.tags, FAV];
    await vfs.setMeta(vfs.pathOf(n), {}, tags);
  };

  const editTags = async (n: VNode) => {
    const r = await promptDialog({ title: 'Tags bearbeiten', message: 'Mehrere Tags mit Komma trennen.', value: n.tags.filter((t) => t !== FAV).join(', '), confirmLabel: 'Speichern' });
    if (r === null) return;
    const tags = r
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t, i, a) => t && t.length <= 32 && a.indexOf(t) === i)
      .slice(0, 12);
    await vfs.setMeta(vfs.pathOf(n), {}, n.tags.includes(FAV) ? [...tags, FAV] : tags);
  };

  const rename = async (n: VNode) => {
    const ext = extOf(n.name);
    const r = await promptDialog({ title: 'Umbenennen', value: n.name.slice(0, n.name.length - ext.length), confirmLabel: 'Umbenennen' });
    if (!r || !r.trim()) return;
    try {
      await vfs.rename(vfs.pathOf(n), vfs.uniqueName(dirname(vfs.pathOf(n)), r.trim() + ext));
    } catch (e) {
      notify({ title: 'Umbenennen fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };

  const remove = async (n: VNode) => {
    const ok = await confirmDialog({ title: 'In den Papierkorb?', message: `"${n.name}" wird in den Papierkorb verschoben.`, confirmLabel: 'Verschieben', danger: true });
    if (!ok) return;
    stopPreview();
    await vfs.trash(vfs.pathOf(n));
    setSel(null);
  };

  const exportFile = async (n: VNode) => {
    await saveFile(await vfs.readBlob(vfs.pathOf(n)), n.name);
  };

  const importNow = async () => {
    const dest = section === 'sounds' ? '/Musik' : section === 'instruments' ? INSTRUMENT_DIR : PRESET_DIR;
    const accept = section === 'sounds' ? 'audio/*,' + AUDIO_EXT.join(',') : section === 'instruments' ? '.iinst,application/json' : '.ipreset,application/json';
    const files = await pickFiles({ accept, multiple: true });
    if (!files.length) return;
    const valid = files.filter((f) => (section === 'sounds' ? AUDIO_EXT.includes(extOf(f.name)) || f.type.startsWith('audio/') : extOf(f.name) === (section === 'instruments' ? '.iinst' : '.ipreset')));
    if (valid.length < files.length) notify({ title: 'Einige Dateien übersprungen', body: 'Sie passen nicht in diesen Bereich der Bibliothek.', tone: 'info' });
    await vfs.mkdir(dest, true);
    const added = await importFiles(valid, dest);
    if (added[0]) setSel(added[0].id);
  };

  const openInStudio = (n: VNode) => openApp('airmusic', { path: vfs.pathOf(n) });

  return (
    <div className="app-root lib">
      <aside className="lib-side">
        {(
          [
            ['sounds', 'Sounds und Aufnahmen', 'wave'],
            ['instruments', 'Eigene Instrumente', 'piano'],
            ['presets', 'Presets', 'sliders'],
          ] as [Section, string, string][]
        ).map(([id, label, icon]) => (
          <button key={id} type="button" className={`lib-nav ${section === id ? 'on' : ''}`} onClick={() => (setSection(id), setSel(null))}>
            <Icon name={icon} size={17} />
            <span>{label}</span>
            <small>{counts[id]}</small>
          </button>
        ))}
        <div className="lib-side-foot">
          <Button icon="upload" onClick={() => void importNow()}>
            Importieren
          </Button>
          <Button icon="music" variant="ghost" onClick={() => openApp('airmusic')}>
            Music Studio öffnen
          </Button>
        </div>
      </aside>
      <main className="lib-main">
        <div className="ui-toolbar lib-bar">
          <div className="lib-search">
            <Icon name="search" size={15} />
            <input className="ui-input" placeholder="Suchen nach Name, Tag oder Ordner" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Suchen" />
          </div>
          <Button size="sm" variant="ghost" icon="star" active={favOnly} onClick={() => setFavOnly((f) => !f)}>
            Favoriten
          </Button>
          <Select<Sort>
            value={sort}
            onChange={setSort}
            options={[
              { value: 'date', label: 'Neueste zuerst' },
              { value: 'name', label: 'Name' },
              { value: 'size', label: 'Größe' },
            ]}
          />
        </div>
        <div className="lib-body">
          <div className="lib-list" role="listbox" aria-label="Einträge">
            {items.length === 0 && (
              <Empty icon={section === 'sounds' ? 'wave' : section === 'instruments' ? 'piano' : 'sliders'} title={query || favOnly ? 'Keine Treffer' : 'Noch leer'}>
                {section === 'sounds' && 'WAV-Exporte aus dem Music Studio, AIR DJ-Mitschnitte und importierte Sounds erscheinen hier.'}
                {section === 'instruments' && 'Im Instrument-Editor des Music Studios gespeicherte Instrumente erscheinen hier.'}
                {section === 'presets' && 'Im Synthesizer gespeicherte Klänge und Effekte erscheinen hier.'}
              </Empty>
            )}
            {items.map((n) => (
              <div
                key={n.id}
                role="option"
                aria-selected={n.id === sel}
                tabIndex={0}
                className={`lib-item ${n.id === sel ? 'on' : ''}`}
                onClick={() => setSel(n.id)}
                onDoubleClick={() => (section === 'sounds' ? setSel(n.id) : openInStudio(n))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openInStudio(n);
                  if (e.key === 'Delete') void remove(n);
                }}
              >
                <button
                  type="button"
                  className={`lib-star ${n.tags.includes(FAV) ? 'on' : ''}`}
                  aria-label={n.tags.includes(FAV) ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleFav(n);
                  }}
                >
                  <Icon name="star" size={15} />
                </button>
                <div className="lib-item-main">
                  <b>{n.name}</b>
                  <small>
                    {dirname(vfs.pathOf(n))} · {formatBytes(n.size)} · {formatDateTime(n.modified)}
                  </small>
                </div>
                <div className="lib-tags">
                  {n.tags
                    .filter((t) => t !== FAV)
                    .slice(0, 3)
                    .map((t) => (
                      <span key={t} className="ui-badge">
                        {t}
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
          <div className="lib-detail">
            {!selected || !selPath ? (
              <Empty icon="info" title="Nichts ausgewählt">
                Wähle links einen Eintrag aus.
              </Empty>
            ) : (
              <>
                <h3 className="lib-title">{selected.name}</h3>
                <p className="ui-muted lib-path">{selPath}</p>
                {section === 'sounds' && <Preview node={selected} path={selPath} />}
                {section !== 'sounds' && <JsonSummary node={selected} path={selPath} />}
                <div className="lib-tags">
                  {selected.tags.map((t) => (
                    <span key={t} className="ui-badge accent">
                      {t}
                    </span>
                  ))}
                </div>
                <div className="lib-actions">
                  {section === 'sounds' ? (
                    <Button icon="piano" onClick={() => openInStudio(selected)} title="Als Sample-Spur im Music Studio spielen">
                      Als Instrument spielen
                    </Button>
                  ) : (
                    <Button variant="primary" icon="music" onClick={() => openInStudio(selected)}>
                      Im Music Studio öffnen
                    </Button>
                  )}
                  <Button icon="star" active={selected.tags.includes(FAV)} onClick={() => void toggleFav(selected)}>
                    Favorit
                  </Button>
                  <Button icon="tag" onClick={() => void editTags(selected)}>
                    Tags
                  </Button>
                  <Button icon="edit" onClick={() => void rename(selected)}>
                    Umbenennen
                  </Button>
                  <Button icon="download" onClick={() => void exportFile(selected)}>
                    Exportieren
                  </Button>
                  <Button icon="folder" variant="ghost" onClick={() => openApp('files', { path: dirname(selPath) })}>
                    Im Ordner zeigen
                  </Button>
                  <IconButton icon="trash" label="In den Papierkorb" onClick={() => void remove(selected)} />
                </div>
                {section !== 'sounds' && (
                  <p className="ui-muted lib-note">
                    {section === 'presets' ? 'Öffnen legt den Klang auf eine Synthesizer-Spur im Music Studio.' : 'Öffnen lädt das Instrument in den Instrument-Editor des Music Studios.'}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function JsonSummary({ node, path }: { node: VNode; path: string }) {
  const [info, setInfo] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    vfs
      .readJSON<Record<string, unknown>>(path)
      .then((o) => {
        if (!alive) return;
        const lines: string[] = [];
        if (typeof o.name === 'string') lines.push(`Name: ${o.name}`);
        if (Array.isArray(o.elements)) lines.push(`${o.elements.length} Elemente (Tasten, Saiten, Pads)`);
        if (o.kind === 'synth') lines.push('Synthesizer-Klang mit Effekten');
        if (o.kind === 'fx') lines.push('Effektkette');
        if (typeof o.created === 'number') lines.push(`Erstellt: ${formatDateTime(o.created)}`);
        setInfo(lines.length ? lines : ['Gültige JSON-Datei']);
      })
      .catch(() => alive && setInfo(['Datei ist beschädigt oder kein gültiges JSON.']));
    return () => {
      alive = false;
    };
  }, [path, node.modified]);
  return (
    <ul className="lib-info">
      {info.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

export { basename, joinPath, openFile };
