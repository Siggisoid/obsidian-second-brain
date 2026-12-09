// AIR Drums: ten synthesised pads (mouse, touch, keyboard, hands) and a
// 16-step beat grid that writes straight into the drum track.
import { useEffect, useRef, useState } from 'react';
import type { Track } from '../../audio/project';
import { nid } from '../../audio/project';
import { DRUM_PIECES, type DrumInstrument, type DrumPiece } from '../../audio/voices/drums';
import { IconButton } from '../../ui';
import { DRUM_KEYS, useComputerKeys, useKeyLabels } from './keys';
import { commit, getEngine, useActiveNotes, useStudio } from './state';
import { resumeAudio } from '../../core/activation';

export interface DrumApi {
  hit(piece: DrumPiece, velocity: number): void;
  padAt(x: number, y: number): DrumPiece | null;
}

export function useDrumHit(track: Track) {
  const [flash, setFlash] = useState<Record<string, number>>({});
  const hit = (piece: DrumPiece, velocity: number) => {
    const e = getEngine();
    const d = e?.instrument(track.id) as DrumInstrument | null;
    if (!e || !d || d.kind !== 'drums') return;
    if (e.ctx.state !== 'running') void resumeAudio(e.ctx);
    d.hit(piece, velocity);
    const midi = DRUM_PIECES.find((p) => p.id === piece)!.midi;
    const end = e.capture(track.id, midi, velocity);
    setTimeout(end, 120);
    setFlash((f) => ({ ...f, [piece]: performance.now() }));
  };
  return { hit, flash };
}

export function DrumStage({ track, focused, onApi }: { track: Track; focused: boolean; onApi?: (api: DrumApi | null) => void }) {
  const { hit, flash } = useDrumHit(track);
  const active = useActiveNotes(track.id);
  const label = useKeyLabels();
  const padsRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef(hit);
  hitRef.current = hit;

  useEffect(() => {
    onApi?.({
      hit: (p, v) => hitRef.current(p, v),
      padAt: (x, y) => {
        const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-pad]');
        return el && padsRef.current?.contains(el) ? (el.dataset.pad as DrumPiece) : null;
      },
    });
    return () => onApi?.(null);
  }, [onApi]);

  useComputerKeys(
    focused,
    (code, e) => {
      const i = DRUM_KEYS.indexOf(code);
      if (i < 0) return false;
      hit(DRUM_PIECES[i].id, e.shiftKey ? 1 : 0.78);
      return true;
    },
    () => undefined,
  );

  return (
    <div className="mus-stage-inner">
      <div className="mus-pads" ref={padsRef} data-hand-mode="raw">
        {DRUM_PIECES.map((p, i) => {
          const lit = active.has(p.midi);
          return (
            <button
              key={p.id}
              type="button"
              data-pad={p.id}
              className={`mus-pad ${lit ? 'on' : ''}`}
              style={{ '--pad': p.color } as React.CSSProperties}
              onPointerDown={(e) => {
                if (e.button > 0) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
                const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
                hit(p.id, Math.max(0.35, 1 - Math.hypot(dx, dy) * 0.45));
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
                  e.preventDefault();
                  hit(p.id, 0.8);
                }
              }}
            >
              {flash[p.id] !== undefined && <span key={flash[p.id]} className="mus-pad-flash" aria-hidden />}
              <span className="mus-pad-name">{p.label}</span>
              <small>{label(DRUM_KEYS[i])}</small>
            </button>
          );
        })}
      </div>
      <StepGrid track={track} />
      <p className="mus-hint">Tasten {DRUM_KEYS.map(label).join(' ')} spielen die Pads (mit Umschalttaste lauter). Mitte des Pads ist lauter als der Rand.</p>
    </div>
  );
}

/** 16 steps per bar, one row per drum piece. */
function StepGrid({ track }: { track: Track }) {
  const bpb = useStudio((s) => s.project.beatsPerBar);
  const [bar, setBar] = useState(0);
  const steps = bpb * 4;
  const start = bar * bpb;
  const on = (midi: number, step: number) => track.notes.find((n) => n.m === midi && Math.abs(n.t - (start + step / 4)) < 0.01);
  const toggle = (midi: number, step: number) => {
    const t = start + step / 4;
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((tr) => {
        if (tr.id !== track.id) return tr;
        const ex = tr.notes.find((n) => n.m === midi && Math.abs(n.t - t) < 0.01);
        return { ...tr, notes: ex ? tr.notes.filter((n) => n !== ex) : [...tr.notes, { id: nid(), t, d: 0.25, m: midi, v: step % 4 === 0 ? 0.9 : 0.72 }] };
      }),
    }));
  };
  return (
    <div className="mus-steps">
      <div className="mus-steps-head">
        <b>Beat-Raster</b>
        <IconButton icon="chevronLeft" label="Vorheriger Takt" onClick={() => setBar((b) => Math.max(0, b - 1))} disabled={bar === 0} />
        <span className="mus-num">Takt {bar + 1}</span>
        <IconButton icon="chevronRight" label="Nächster Takt" onClick={() => setBar((b) => Math.min(63, b + 1))} />
      </div>
      <div className="mus-steps-grid" style={{ gridTemplateColumns: `92px repeat(${steps}, 1fr)` }}>
        {DRUM_PIECES.map((p) => (
          <div key={p.id} className="mus-steps-row" style={{ display: 'contents' }}>
            <span className="mus-steps-label">{p.label}</span>
            {Array.from({ length: steps }, (_, s) => (
              <button
                key={s}
                type="button"
                className={`mus-step ${on(p.midi, s) ? 'on' : ''} ${s % 4 === 0 ? 'beat' : ''}`}
                style={{ '--pad': p.color } as React.CSSProperties}
                aria-label={`${p.label} Schritt ${s + 1}`}
                aria-pressed={!!on(p.midi, s)}
                onClick={() => toggle(p.midi, s)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
