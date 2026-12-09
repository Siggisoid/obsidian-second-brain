// On-screen piano keyboard: multi-touch, glissando by dragging, velocity from
// how far down the key is pressed (lower = louder).
import { useEffect, useMemo, useRef } from 'react';
import { isBlack, midiToName } from '../../audio/theory';

export interface KeyboardProps {
  /** Lowest note (should be a C). */
  low: number;
  octaves: number;
  active: Set<number>;
  onNote: (midi: number, velocity: number) => () => void;
  labels?: Map<number, string>;
  color?: string;
}

export function Keyboard({ low, octaves, active, onNote, labels, color }: KeyboardProps) {
  const root = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { midi: number; release: () => void }>());
  const cb = useRef(onNote);
  cb.current = onNote;

  const keys = useMemo(() => {
    const high = low + octaves * 12;
    const whites: number[] = [];
    const blacks: { midi: number; pos: number }[] = [];
    for (let m = low; m <= high; m++) {
      if (isBlack(m)) blacks.push({ midi: m, pos: whites.length });
      else whites.push(m);
    }
    return { whites, blacks };
  }, [low, octaves]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const keyAt = (x: number, y: number) => {
      const hit = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-midi]');
      if (!hit || !el.contains(hit)) return null;
      const r = hit.getBoundingClientRect();
      const t = Math.min(1, Math.max(0, (y - r.top) / r.height));
      return { midi: Number(hit.dataset.midi), vel: 0.3 + 0.7 * t };
    };
    const down = (e: PointerEvent) => {
      if (e.button > 0) return;
      const k = keyAt(e.clientX, e.clientY);
      if (!k) return;
      e.preventDefault();
      pointers.current.get(e.pointerId)?.release();
      pointers.current.set(e.pointerId, { midi: k.midi, release: cb.current(k.midi, k.vel) });
    };
    const move = (e: PointerEvent) => {
      const cur = pointers.current.get(e.pointerId);
      if (!cur) return;
      const k = keyAt(e.clientX, e.clientY);
      if (!k || k.midi === cur.midi) return;
      cur.release();
      pointers.current.set(e.pointerId, { midi: k.midi, release: cb.current(k.midi, Math.min(0.85, k.vel)) });
    };
    const up = (e: PointerEvent) => {
      const cur = pointers.current.get(e.pointerId);
      if (!cur) return;
      cur.release();
      pointers.current.delete(e.pointerId);
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    const ptrs = pointers.current;
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      for (const p of ptrs.values()) p.release();
      ptrs.clear();
    };
  }, []);

  const w = 100 / keys.whites.length;
  return (
    <div className="mus-kb" ref={root} style={{ '--mus-key': color ?? 'var(--accent)' } as React.CSSProperties} role="group" aria-label="Klaviatur">
      {keys.whites.map((m) => (
        <div key={m} data-midi={m} className={`mus-kb-white ${active.has(m) ? 'on' : ''}`} style={{ width: `${w}%` }} role="button" aria-label={midiToName(m)}>
          {labels?.get(m) && <span className="mus-kb-key">{labels.get(m)}</span>}
          {m % 12 === 0 && <span className="mus-kb-name">{midiToName(m)}</span>}
        </div>
      ))}
      {keys.blacks.map(({ midi, pos }) => (
        <div
          key={midi}
          data-midi={midi}
          className={`mus-kb-black ${active.has(midi) ? 'on' : ''}`}
          style={{ left: `${pos * w - w * 0.31}%`, width: `${w * 0.62}%` }}
          role="button"
          aria-label={midiToName(midi)}
        >
          {labels?.get(midi) && <span className="mus-kb-key">{labels.get(midi)}</span>}
        </div>
      ))}
    </div>
  );
}
