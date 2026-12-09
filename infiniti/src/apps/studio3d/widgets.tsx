// Small form widgets for the studio panels: numeric fields with drag-scrub,
// vector fields, colour fields and collapsible sections.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { capturePointer, Icon } from '../../ui';

export function NumField({
  value,
  onChange,
  step = 0.1,
  min,
  max,
  label,
  digits = 3,
  suffix,
  title,
}: {
  value: number;
  onChange: (v: number, final: boolean) => void;
  step?: number;
  min?: number;
  max?: number;
  label?: string;
  digits?: number;
  suffix?: string;
  title?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const clampV = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(digits))) : '0');
  const commitText = () => {
    if (text === null) return;
    const expr = text.replace(',', '.');
    const v = Number(expr);
    if (Number.isFinite(v)) onChange(clampV(v), true);
    setText(null);
  };
  return (
    <label className="s3d-num" title={title}>
      {label && (
        <span
          className="s3d-num-label"
          onPointerDown={(e) => {
            capturePointer(e.currentTarget, e);
            drag.current = { x: e.clientX, v: value, moved: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            if (Math.abs(dx) > 2) d.moved = true;
            if (d.moved) onChange(clampV(d.v + Math.round(dx / 2) * step), false);
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (d?.moved) onChange(clampV(d.v + Math.round((e.clientX - d.x) / 2) * step), true);
          }}
        >
          {label}
        </span>
      )}
      <input
        className="s3d-num-input"
        inputMode="decimal"
        value={text ?? fmt(value) + (suffix && text === null ? '' : '')}
        onFocus={(e) => {
          setText(fmt(value));
          requestAnimationFrame(() => e.target.select());
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(null);
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = clampV(value + (e.key === 'ArrowUp' ? step : -step));
            onChange(v, true);
            setText(fmt(v));
          }
        }}
      />
      {suffix && <span className="s3d-num-suffix">{suffix}</span>}
    </label>
  );
}

export function Vec3Field({
  label,
  value,
  onChange,
  step = 0.1,
  digits = 3,
  suffix,
}: {
  label: string;
  value: [number, number, number];
  onChange: (v: [number, number, number], final: boolean) => void;
  step?: number;
  digits?: number;
  suffix?: string;
}) {
  return (
    <div className="s3d-vec">
      <div className="s3d-vec-label">{label}</div>
      <div className="s3d-vec-fields">
        {(['X', 'Y', 'Z'] as const).map((ax, i) => (
          <NumField
            key={ax}
            label={ax}
            value={value[i]}
            step={step}
            digits={digits}
            suffix={suffix}
            onChange={(v, final) => {
              const out: [number, number, number] = [...value];
              out[i] = v;
              onChange(out, final);
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return (
    <label className="s3d-color">
      <span>{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
      <code>{value}</code>
    </label>
  );
}

export function Section({ title, children, defaultOpen = true, right }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`s3d-sec ${open ? 'open' : ''}`}>
      <header>
        <button type="button" className="s3d-sec-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
          {title}
        </button>
        {right}
      </header>
      {open && <div className="s3d-sec-body">{children}</div>}
    </section>
  );
}

export function RangeRow({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="s3d-range">
      <span>{label}</span>
      <input type="range" className="ui-range" min={min} max={max} step={step} value={value} style={{ ['--pct' as string]: `${pct}%` }} onChange={(e) => onChange(Number(e.target.value))} />
      <b>{format ? format(value) : value.toFixed(2)}</b>
    </label>
  );
}

export function TextField({ label, value, onCommit, multiline }: { label: string; value: string; onCommit: (v: string) => void; multiline?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const props = {
    className: multiline ? 'ui-textarea' : 'ui-input',
    value: text,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: () => text !== value && onCommit(text),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !multiline) (e.target as HTMLInputElement).blur();
    },
  };
  return (
    <label className="s3d-text">
      <span>{label}</span>
      {multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
    </label>
  );
}
