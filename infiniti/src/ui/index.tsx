// INFINITI UI kit. Shared, accessible controls used by the shell and all apps.
import { useCallback, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { createStore } from '../core/store';
import { Icon } from './icons';

export { Icon } from './icons';

type BtnVariant = 'default' | 'primary' | 'ghost' | 'danger';

export function Button({
  children,
  onClick,
  variant = 'default',
  size,
  icon,
  disabled,
  active,
  title,
  type = 'button',
  className = '',
  style,
}: {
  children?: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: BtnVariant;
  size?: 'sm' | 'lg';
  icon?: string;
  disabled?: boolean;
  active?: boolean;
  title?: string;
  type?: 'button' | 'submit';
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <button
      type={type}
      className={`ui-btn ${variant !== 'default' ? variant : ''} ${size ?? ''} ${active ? 'active' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={style}
    >
      {icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  size,
  className = '',
  style,
  iconSize,
}: {
  icon: string;
  label: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  size?: 'lg';
  className?: string;
  style?: CSSProperties;
  iconSize?: number;
}) {
  return (
    <button
      type="button"
      className={`ui-icon-btn ${active ? 'active' : ''} ${size ?? ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      style={style}
    >
      <Icon name={icon} size={iconSize ?? (size === 'lg' ? 20 : 17)} />
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  id?: string;
}) {
  const auto = useId();
  return (
    <label className="ui-toggle" htmlFor={id ?? auto} style={disabled ? { opacity: 0.5 } : undefined}>
      <input id={id ?? auto} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="ui-toggle-track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  label,
  format,
  id,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  format?: (v: number) => string;
  id?: string;
  disabled?: boolean;
}) {
  const auto = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="ui-slider">
      {label && (
        <div className="ui-slider-head">
          <label htmlFor={id ?? auto}>{label}</label>
          <b>{format ? format(value) : value}</b>
        </div>
      )}
      <input
        id={id ?? auto}
        className="ui-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ '--pct': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  id,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  id?: string;
  label?: string;
}) {
  const auto = useId();
  const sel = (
    <select id={id ?? auto} className="ui-select" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (!label) return sel;
  return (
    <div className="ui-field">
      <label htmlFor={id ?? auto}>{label}</label>
      {sel}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  /** `title` names icon-only options (empty `label`) for tooltips and screen readers. */
  options: { value: T; label: string; icon?: string; title?: string }[];
  label?: string;
}) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.label ? undefined : o.title}
          title={o.title}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string }[] }) {
  return (
    <div className="ui-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} className={value === t.value ? 'on' : ''} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="ui-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <div className="ui-hint">{hint}</div>}
    </div>
  );
}

export function Empty({ icon = 'info', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="ui-empty">
      <Icon name={icon} size={34} stroke={1.3} />
      <h4>{title}</h4>
      {children && <div>{children}</div>}
    </div>
  );
}

/** setPointerCapture throws for synthetic (hand-tracking) pointers; this never does. */
export function capturePointer(el: Element, e: { pointerId: number }) {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* synthetic pointer from hand control */
  }
}

/** Vertical drag helper for knobs and faders. Returns pointer handlers. */
function useDragValue(value: number, onChange: (v: number) => void, min: number, max: number, pxRange: number) {
  const start = useRef<{ y: number; v: number } | null>(null);
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      capturePointer(e.currentTarget, e);
      start.current = { y: e.clientY, v: value };
    },
    [value],
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!start.current) return;
      const dv = ((start.current.y - e.clientY) / pxRange) * (max - min);
      onChange(Math.min(max, Math.max(min, start.current.v + dv)));
    },
    [onChange, min, max, pxRange],
  );
  const onPointerUp = useCallback(() => {
    start.current = null;
  }, []);
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}

export function Knob({
  value,
  onChange,
  min = 0,
  max = 1,
  label,
  size = 46,
  format,
  color,
  defaultValue,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label?: string;
  size?: number;
  format?: (v: number) => string;
  color?: string;
  defaultValue?: number;
}) {
  const handlers = useDragValue(value, onChange, min, max, 160);
  const t = (value - min) / (max - min);
  const a0 = -135;
  const ang = a0 + t * 270;
  const r = size / 2 + 2;
  const c = size / 2 + 6;
  const arc = (from: number, to: number) => {
    const p = (deg: number) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return `${c + r * Math.cos(rad)} ${c + r * Math.sin(rad)}`;
    };
    const large = to - from > 180 ? 1 : 0;
    return `M ${p(from)} A ${r} ${r} 0 ${large} 1 ${p(to)}`;
  };
  return (
    <div className="ui-knob">
      <div
        className="ui-knob-dial"
        style={{ width: size, height: size }}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
        onKeyDown={(e) => {
          const step = (max - min) / 50;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(Math.min(max, value + step));
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(Math.max(min, value - step));
        }}
        onWheel={(e) => onChange(Math.min(max, Math.max(min, value - Math.sign(e.deltaY) * (max - min) * 0.03)))}
        {...handlers}
      >
        <svg width={size + 12} height={size + 12}>
          <path d={arc(a0, 135)} stroke="rgba(150,170,255,.18)" strokeWidth="3" fill="none" strokeLinecap="round" />
          {t > 0.001 && <path d={arc(a0, ang)} stroke={color ?? 'var(--accent)'} strokeWidth="3" fill="none" strokeLinecap="round" />}
          <line
            x1={c}
            y1={c}
            x2={c + (size / 2 - 7) * Math.cos(((ang - 90) * Math.PI) / 180)}
            y2={c + (size / 2 - 7) * Math.sin(((ang - 90) * Math.PI) / 180)}
            stroke="#fff"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
      {format && <div className="ui-knob-value">{format(value)}</div>}
      {label && <div className="ui-knob-label">{label}</div>}
    </div>
  );
}

export function Fader({
  value,
  onChange,
  min = 0,
  max = 1,
  height = 140,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  height?: number;
  label?: string;
}) {
  const handlers = useDragValue(value, onChange, min, max, height - 16);
  const t = (value - min) / (max - min);
  return (
    <div className="ui-knob">
      <div
        className="ui-fader"
        style={{ height }}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onKeyDown={(e) => {
          const step = (max - min) / 40;
          if (e.key === 'ArrowUp') onChange(Math.min(max, value + step));
          if (e.key === 'ArrowDown') onChange(Math.max(min, value - step));
        }}
        {...handlers}
      >
        <div className="ui-fader-fill" style={{ height: `calc(${t * 100}% - ${t * 12}px)` }} />
        <div className="ui-fader-cap" style={{ bottom: `calc(${t * 100}% - ${t * 16}px + 8px)` }} />
      </div>
      {label && <div className="ui-knob-label">{label}</div>}
    </div>
  );
}

export const PALETTE = ['#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee', '#ffffff', '#0b0e1c'];

export function Swatches({ value, onChange, colors = PALETTE }: { value: string; onChange: (c: string) => void; colors?: string[] }) {
  return (
    <div className="ui-row wrap" role="radiogroup" aria-label="Farbe">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value.toLowerCase() === c.toLowerCase()}
          aria-label={c}
          className={`ui-swatch ${value.toLowerCase() === c.toLowerCase() ? 'on' : ''}`}
          style={{ background: c }}
          onClick={() => onChange(c)}
        />
      ))}
      <input type="color" className="ui-swatch-input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Eigene Farbe" title="Eigene Farbe" />
    </div>
  );
}

// ---- context menu ---------------------------------------------------------

export interface MenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  separator?: boolean;
}

export const contextMenuStore = createStore<{ open: boolean; x: number; y: number; items: MenuItem[] }>({
  open: false,
  x: 0,
  y: 0,
  items: [],
});

export function openContextMenu(e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuItem[]) {
  e.preventDefault?.();
  contextMenuStore.set({ open: true, x: e.clientX, y: e.clientY, items });
}

export function closeContextMenu() {
  contextMenuStore.set({ open: false });
}
