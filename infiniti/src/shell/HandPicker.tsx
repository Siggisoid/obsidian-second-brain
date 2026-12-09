// Hand-friendly pickers for native controls whose popups browsers only open
// for a real mouse, touch or key input: select lists, colour and date fields.
// Opened by the hand cursor (src/input/hands/picker.ts); big targets, pinch to
// choose. The value is written back so the app's onChange runs as usual.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../core/store';
import { closePicker, commitValue, monthGrid, pickerStore } from '../input/hands/picker';
import { Icon } from '../ui/icons';

const COLORS = [
  '#ffffff', '#d4d4d8', '#a1a1aa', '#71717a', '#3f3f46', '#18181b', '#000000', '#7c2d12',
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#10b981', '#14b8a6',
  '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
  '#fca5a5', '#fdba74', '#fde68a', '#bef264', '#86efac', '#99f6e4', '#93c5fd', '#c4b5fd',
  '#4f8cff', '#9b6bff', '#22d3ee', '#34d399', '#ff9f43', '#ff5c7a', '#e86bff', '#6fa6ff',
];

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

function place(el: Element, w: number, h: number) {
  const r = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
  const below = r.bottom + 6;
  const top = below + h <= window.innerHeight - 8 ? below : Math.max(8, r.top - h - 6);
  return { left, top, width: w, maxHeight: Math.min(h, window.innerHeight - 16) };
}

export function HandPicker() {
  const { el, kind } = useStore(pickerStore);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!el) return;
    const onDown = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node) && e.target !== el) closePicker();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePicker();
    };
    // The control vanished (window closed): drop the picker.
    const iv = setInterval(() => {
      if (!el.isConnected) closePicker();
    }, 500);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      clearInterval(iv);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [el]);

  if (!el || !kind) return null;
  const choose = (v: string) => {
    commitValue(el, v);
    closePicker();
  };
  return (
    <div className="hpick" ref={box} role="dialog" aria-label="Auswahl" style={place(el, kind === 'select' ? Math.max(220, Math.min(360, el.getBoundingClientRect().width + 40)) : 320, kind === 'select' ? 380 : 360)}>
      {kind === 'select' && <SelectList el={el as HTMLSelectElement} onChoose={choose} />}
      {kind === 'color' && <ColorGrid value={el.value} onChoose={choose} />}
      {kind === 'date' && <DateGrid value={el.value} onChoose={choose} />}
    </div>
  );
}

function SelectList({ el, onChoose }: { el: HTMLSelectElement; onChoose: (v: string) => void }) {
  const opts = [...el.options].filter((o) => !o.hidden);
  const cur = useRef<HTMLButtonElement>(null);
  // Block body: scrollIntoView returns a promise in current Chromium, and an
  // effect must not return anything but a cleanup function.
  useEffect(() => {
    cur.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div className="hpick-list" role="listbox">
      {opts.map((o, i) => {
        const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : '';
        const prevGroup = i > 0 && opts[i - 1].parentElement instanceof HTMLOptGroupElement ? (opts[i - 1].parentElement as HTMLOptGroupElement).label : '';
        return (
          <div key={`${o.value}-${i}`}>
            {group && group !== prevGroup && <div className="hpick-group">{group}</div>}
            <button
              type="button"
              role="option"
              aria-selected={o.value === el.value}
              ref={o.value === el.value ? cur : undefined}
              className={`hpick-opt ${o.value === el.value ? 'on' : ''}`}
              disabled={o.disabled}
              onClick={() => onChoose(o.value)}
            >
              {o.value === el.value && <Icon name="check" size={15} />}
              <span>{o.label || o.text}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

function ColorGrid({ value, onChoose }: { value: string; onChoose: (v: string) => void }) {
  return (
    <div className="hpick-colors">
      {COLORS.map((c) => (
        <button key={c} type="button" className={`hpick-color ${c === value.toLowerCase() ? 'on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => onChoose(c)} />
      ))}
    </div>
  );
}

function DateGrid({ value, onChoose }: { value: string; onChoose: (v: string) => void }) {
  const today = new Date();
  const init = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : today;
  const [ym, setYm] = useState({ y: init.getFullYear(), m: init.getMonth() });
  const cells = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const step = (d: number) => setYm(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const todayIso = iso(today.getFullYear(), today.getMonth(), today.getDate());
  return (
    <div className="hpick-date">
      <div className="hpick-date-head">
        <button type="button" className="hpick-nav" aria-label="Vorheriger Monat" onClick={() => step(-1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <b>
          {MONTHS[ym.m]} {ym.y}
        </b>
        <button type="button" className="hpick-nav" aria-label="Nächster Monat" onClick={() => step(1)}>
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="hpick-days">
        {WEEKDAYS.map((w) => (
          <span key={w} className="hpick-wd">
            {w}
          </span>
        ))}
        {cells.map((d, i) =>
          d === null ? (
            <span key={`b${i}`} />
          ) : (
            <button
              key={d}
              type="button"
              className={`hpick-day ${iso(ym.y, ym.m, d) === value ? 'on' : ''} ${iso(ym.y, ym.m, d) === todayIso ? 'today' : ''}`}
              onClick={() => onChoose(iso(ym.y, ym.m, d))}
            >
              {d}
            </button>
          ),
        )}
      </div>
      <div className="hpick-date-foot">
        <button type="button" className="ui-btn" onClick={() => onChoose(todayIso)}>
          Heute
        </button>
        <button type="button" className="ui-btn" onClick={() => onChoose('')}>
          Leeren
        </button>
      </div>
    </div>
  );
}
