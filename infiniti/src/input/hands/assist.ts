// Target assist for the hand pointer: a hand is less precise than a mouse, so
// a pinch that lands just beside a button snaps to it, and the control that
// would be clicked is highlighted. Also small helpers that let a hand operate
// native controls (sliders) that ignore synthetic pointer events.

export const INTERACTIVE =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/** Surfaces that handle the pointer themselves (canvases, editors): never snap away from them. */
const SURFACE = 'canvas, svg, video, [data-hand-surface], [data-hand-mode="raw"]';

export type HitFn = (x: number, y: number) => Element | null;

export interface AssistHit {
  el: Element;
  /** The interactive element the hit belongs to (for highlight), or null. */
  control: Element | null;
  x: number;
  y: number;
  snapped: boolean;
}

/** The interactive ancestor of an element (itself included), if any. */
export function controlOf(el: Element | null): Element | null {
  const c = el?.closest(INTERACTIVE) ?? null;
  if (!c) return null;
  if (c instanceof HTMLElement && (c.hidden || (c as HTMLButtonElement).disabled)) return null;
  return c;
}

/** Empty background that would swallow a click: no control, no drawing surface. */
function isDead(el: Element, cursorOf: (el: Element) => string): boolean {
  if (el.closest(SURFACE)) return false;
  const cur = cursorOf(el);
  return cur === 'auto' || cur === 'default' || cur === '';
}

const RINGS = [10, 18, 26];
const ANGLES = 8;

/**
 * Resolve what a hand pointer at (x, y) points at. If it hits a control or a
 * drawing surface, that wins. If it hits dead background, the nearest control
 * within ~26 px is used and the point is moved inside it.
 */
export function assistTarget(
  x: number,
  y: number,
  hit: HitFn,
  cursorOf: (el: Element) => string = (el) => getComputedStyle(el).cursor,
): AssistHit | null {
  const el = hit(x, y);
  if (!el) return null;
  const control = controlOf(el);
  if (control || !isDead(el, cursorOf)) return { el, control, x, y, snapped: false };
  for (const r of RINGS) {
    let best: { el: Element; control: Element; d: number; x: number; y: number } | null = null;
    for (let i = 0; i < ANGLES; i++) {
      const a = (i / ANGLES) * Math.PI * 2;
      const sx = x + Math.cos(a) * r;
      const sy = y + Math.sin(a) * r;
      const e = hit(sx, sy);
      const c = controlOf(e);
      if (e && c && !e.closest('[data-hand-mode="raw"]')) {
        const d = Math.hypot(sx - x, sy - y);
        if (!best || d < best.d) best = { el: e, control: c, d, x: sx, y: sy };
      }
    }
    if (best) {
      const p = clampInto(best.control, x, y, best.x, best.y);
      return { el: best.el, control: best.control, x: p.x, y: p.y, snapped: true };
    }
  }
  return { el, control: null, x, y, snapped: false };
}

/** Move a point a few px inside an element's box (falls back to the sample point). */
function clampInto(el: Element, x: number, y: number, fx: number, fy: number) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return { x: fx, y: fy };
  const m = Math.min(4, r.width / 2, r.height / 2);
  return { x: Math.min(r.right - m, Math.max(r.left + m, x)), y: Math.min(r.bottom - m, Math.max(r.top + m, y)) };
}

/** Value of a range input for a pointer at clientX (respects min, max and step). */
export function rangeValueAt(input: { min: string; max: string; step: string }, rect: { left: number; width: number }, clientX: number): string {
  const min = input.min === '' ? 0 : Number(input.min);
  const max = input.max === '' ? 100 : Number(input.max);
  const t = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  let v = min + t * (max - min);
  if (input.step !== 'any') {
    const step = Number(input.step) || 1;
    v = min + Math.round((v - min) / step) * step;
    v = Math.min(max, Math.max(min, v));
    const decimals = (String(step).split('.')[1] ?? '').length;
    return v.toFixed(decimals);
  }
  return String(v);
}

/** Native controls whose popups cannot be opened by synthetic events. */
export function pickerKind(el: Element): 'select' | 'color' | 'date' | null {
  if (el instanceof HTMLSelectElement) return el.disabled || el.multiple ? null : 'select';
  if (el instanceof HTMLInputElement && !el.disabled && !el.readOnly) {
    if (el.type === 'color') return 'color';
    if (el.type === 'date') return 'date';
  }
  return null;
}
