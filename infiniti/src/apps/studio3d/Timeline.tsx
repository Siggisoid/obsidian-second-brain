// Timeline: playback, frame range, scrubbing and keyframes of the active
// object (or the active bone in pose mode). Keys can be dragged.
import { useRef, useState } from 'react';
import { capturePointer, Icon } from '../../ui';
import { deleteKeysAt, keyedFrames, moveKeys } from './animation';
import { insertKeys, keyBone } from './panelOps';
import { commit, studio, useStudio } from './store';
import { NumField } from './widgets';

export function Timeline({ compact = false }: { compact?: boolean }) {
  const anim = useStudio((s) => s.doc.animation);
  const frame = useStudio((s) => s.frame);
  const playing = useStudio((s) => s.playing);
  const autoKey = useStudio((s) => s.autoKey);
  const mode = useStudio((s) => s.mode);
  const activeBone = useStudio((s) => s.activeBone);
  const selected = useStudio((s) => s.selected);
  const doc = useStudio((s) => s.doc);
  const active = selected[selected.length - 1] ?? null;
  const ruler = useRef<HTMLDivElement>(null);
  const [dragKey, setDragKey] = useState<{ from: number; to: number } | null>(null);
  const keys = active ? keyedFrames(doc, active) : [];
  const allKeys = new Set<number>();
  for (const t of doc.animation.tracks) for (const k of t.keys) allKeys.add(k.f);
  const span = Math.max(1, anim.end - anim.start);
  const xOf = (f: number) => `${((f - anim.start) / span) * 100}%`;
  const frameAt = (clientX: number) => {
    const r = ruler.current!.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return Math.round(anim.start + t * span);
  };
  const setFrame = (f: number) => studio.set({ frame: Math.min(anim.end, Math.max(anim.start, Math.round(f))) });
  const jumpKey = (dir: -1 | 1) => {
    const list = [...(active ? keys : [...allKeys])].sort((a, b) => a - b);
    const next = dir > 0 ? list.find((k) => k > frame) : [...list].reverse().find((k) => k < frame);
    if (next !== undefined) setFrame(next);
  };
  const insert = () => {
    if (mode === 'pose' && active && activeBone) keyBone(active, activeBone);
    else if (selected.length) insertKeys(selected);
  };
  const setRange = (start: number, end: number, merge?: string) =>
    commit((d) => ({ ...d, animation: { ...d.animation, start: Math.max(0, Math.round(start)), end: Math.max(Math.round(start) + 1, Math.round(end)) } }), 'Bildbereich', {}, merge);

  const ticks: number[] = [];
  const step = span > 400 ? 50 : span > 200 ? 20 : span > 80 ? 10 : 5;
  for (let f = Math.ceil(anim.start / step) * step; f <= anim.end; f += step) ticks.push(f);

  return (
    <div className={`s3d-timeline ${compact ? 'compact' : ''}`}>
      <div className="s3d-tl-bar">
        <button type="button" className="s3d-tb" onClick={() => setFrame(anim.start)} aria-label="Zum Anfang" title="Zum Anfang (Umschalt+Links)">
          <Icon name="skipBack" size={14} />
        </button>
        <button type="button" className="s3d-tb" onClick={() => jumpKey(-1)} aria-label="Vorheriges Schlüsselbild" title="Vorheriges Schlüsselbild">
          <Icon name="chevronLeft" size={14} />
        </button>
        <button type="button" className={`s3d-tb play ${playing ? 'on' : ''}`} onClick={() => studio.set({ playing: !playing })} aria-label={playing ? 'Pause' : 'Abspielen'} title="Abspielen/Pause (Leertaste)">
          <Icon name={playing ? 'pause' : 'play'} size={15} />
        </button>
        <button type="button" className="s3d-tb" onClick={() => jumpKey(1)} aria-label="Nächstes Schlüsselbild" title="Nächstes Schlüsselbild">
          <Icon name="chevronRight" size={14} />
        </button>
        <button type="button" className="s3d-tb" onClick={() => setFrame(anim.end)} aria-label="Zum Ende" title="Zum Ende (Umschalt+Rechts)">
          <Icon name="skipFwd" size={14} />
        </button>
        <NumField label="Bild" value={frame} step={1} digits={0} min={anim.start} max={anim.end} onChange={(v) => setFrame(v)} />
        <button type="button" className={`s3d-tb rec ${autoKey ? 'on' : ''}`} onClick={() => studio.set({ autoKey: !autoKey })} aria-pressed={autoKey} title="Automatisch Schlüsselbilder setzen">
          <Icon name="record" size={14} />
        </button>
        <button type="button" className="ui-btn sm" onClick={insert} disabled={!selected.length} title="Schlüsselbild einfügen (I)">
          <Icon name="plus" size={13} /> Schlüssel
        </button>
        {active && keys.includes(frame) && (
          <button type="button" className="ui-btn sm ghost" onClick={() => commit((d) => deleteKeysAt(d, active, frame), 'Schlüsselbild löschen')}>
            <Icon name="trash" size={13} />
          </button>
        )}
        {!compact && (
          <>
            <span className="s3d-grow" />
            <NumField label="Start" value={anim.start} step={1} digits={0} min={0} max={anim.end - 1} onChange={(v, f) => setRange(v, anim.end, f ? undefined : 'tl-s')} />
            <NumField label="Ende" value={anim.end} step={1} digits={0} min={anim.start + 1} max={100000} onChange={(v, f) => setRange(anim.start, v, f ? undefined : 'tl-e')} />
            <NumField label="fps" value={anim.fps} step={1} digits={0} min={1} max={120} onChange={(v, f) => commit((d) => ({ ...d, animation: { ...d.animation, fps: Math.round(v) } }), 'Bildrate', {}, f ? undefined : 'tl-f')} />
          </>
        )}
      </div>
      <div
        className="s3d-tl-ruler"
        ref={ruler}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).dataset.key) return;
          capturePointer(e.currentTarget, e);
          setFrame(frameAt(e.clientX));
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return;
          if (dragKey) setDragKey({ ...dragKey, to: frameAt(e.clientX) });
          else if (!(e.target as HTMLElement).dataset.key) setFrame(frameAt(e.clientX));
        }}
        onPointerUp={() => {
          if (dragKey && active) {
            if (dragKey.to !== dragKey.from) commit((d) => moveKeys(d, active, dragKey.from, dragKey.to), 'Schlüsselbild verschieben');
            setFrame(dragKey.to);
          }
          setDragKey(null);
        }}
      >
        {ticks.map((f) => (
          <span key={f} className="s3d-tl-tick" style={{ left: xOf(f) }}>
            {!compact && <small>{f}</small>}
          </span>
        ))}
        {[...allKeys]
          .filter((f) => !keys.includes(f) && f >= anim.start && f <= anim.end)
          .map((f) => (
            <i key={`o${f}`} className="s3d-tl-key other" style={{ left: xOf(f) }} />
          ))}
        {keys
          .filter((f) => f >= anim.start && f <= anim.end)
          .map((f) => (
            <i
              key={f}
              data-key="1"
              className={`s3d-tl-key ${f === frame ? 'cur' : ''}`}
              style={{ left: xOf(dragKey?.from === f ? dragKey.to : f) }}
              title={`Schlüsselbild ${f} (ziehen zum Verschieben)`}
              onPointerDown={(e) => {
                e.stopPropagation();
                capturePointer(e.currentTarget.parentElement!, e);
                setDragKey({ from: f, to: f });
              }}
            />
          ))}
        <span className="s3d-tl-head" style={{ left: xOf(frame) }}>
          <b>{frame}</b>
        </span>
      </div>
    </div>
  );
}
