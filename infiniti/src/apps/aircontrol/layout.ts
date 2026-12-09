// AIR Control layout model and the .icontrol format (pure, testable).
// A layout holds floating panels; each panel holds widgets bound to actions
// from the central action registry.

export type WidgetKind = 'button' | 'toggle' | 'slider' | 'xy';
export type Params = Record<string, string | number | boolean>;

export interface Widget {
  id: string;
  kind: WidgetKind;
  label: string;
  color: string;
  /** Position and size in px inside the panel body. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Action id from the registry, or '' when unassigned. */
  action: string;
  /** Fixed parameters (button, slider, xy) or the "off" parameters (toggle). */
  params: Params;
  /** Toggle: parameters sent when switched on. */
  onParams?: Params;
  /** Slider / XY: numeric parameter(s) that receive the value. */
  param?: string;
  min?: number;
  max?: number;
  step?: number;
  paramY?: string;
  minY?: number;
  maxY?: number;
  vertical?: boolean;
  /** Current state: toggle on/off, slider 0..1, xy 0..1 pairs. */
  on?: boolean;
  value?: number;
  valueY?: number;
}

export interface Panel {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  widgets: Widget[];
}

export interface ControlLayout {
  format: 'infiniti-aircontrol';
  version: 1;
  name: string;
  panels: Panel[];
}

export const PANEL_HEADER = 30;
export const GRID = 8;

export const WIDGET_DEFAULTS: Record<WidgetKind, { w: number; h: number; label: string }> = {
  button: { w: 132, h: 56, label: 'Knopf' },
  toggle: { w: 148, h: 56, label: 'Schalter' },
  slider: { w: 236, h: 64, label: 'Regler' },
  xy: { w: 184, h: 184, label: 'XY-Feld' },
};

export const KIND_LABEL: Record<WidgetKind, string> = {
  button: 'Knopf',
  toggle: 'Schalter',
  slider: 'Regler',
  xy: 'XY-Feld',
};

export function snap(v: number, grid = GRID): number {
  return Math.round(v / grid) * grid;
}

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Map a 0..1 control value onto a parameter range, honouring the step. */
export function mapValue(t: number, min = 0, max = 100, step = 1): number {
  const raw = min + clamp01(t) * (max - min);
  if (!step || step <= 0) return raw;
  const stepped = Math.round((raw - min) / step) * step + min;
  // Avoid float noise like 0.30000000000000004.
  const decimals = Math.min(6, (String(step).split('.')[1] ?? '').length);
  return Number(Math.min(Math.max(stepped, Math.min(min, max)), Math.max(min, max)).toFixed(decimals));
}

/** Inverse of mapValue (for showing parameter values as positions). */
export function unmapValue(v: number, min = 0, max = 100): number {
  if (max === min) return 0;
  return clamp01((v - min) / (max - min));
}

/** Parameters a widget sends for its current state. */
export function paramsFor(w: Widget): Params {
  switch (w.kind) {
    case 'button':
      return { ...w.params };
    case 'toggle':
      return { ...(w.on ? (w.onParams ?? {}) : w.params) };
    case 'slider': {
      const p: Params = { ...w.params };
      if (w.param) p[w.param] = mapValue(w.value ?? 0, w.min, w.max, w.step);
      return p;
    }
    case 'xy': {
      const p: Params = { ...w.params };
      if (w.param) p[w.param] = mapValue(w.value ?? 0.5, w.min, w.max, w.step);
      if (w.paramY) p[w.paramY] = mapValue(w.valueY ?? 0.5, w.minY ?? w.min, w.maxY ?? w.max, w.step);
      return p;
    }
  }
}

/** Value (0..1) of a slider from a pointer position inside its track. */
export function sliderValueAt(w: Pick<Widget, 'vertical'>, localX: number, localY: number, width: number, height: number, pad = 14): number {
  if (w.vertical) return clamp01(1 - (localY - pad) / Math.max(1, height - pad * 2));
  return clamp01((localX - pad) / Math.max(1, width - pad * 2));
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const KINDS = new Set<WidgetKind>(['button', 'toggle', 'slider', 'xy']);

function num(v: unknown, d: number, lo = -1e6, hi = 1e6): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}

function cleanParams(v: unknown): Params {
  const out: Params = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 20)) {
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
    if (typeof val === 'string') out[k] = val.slice(0, 500);
    else if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    else if (typeof val === 'boolean') out[k] = val;
  }
  return out;
}

function cleanText(v: unknown, d: string, max = 60): string {
  return typeof v === 'string' && v.trim() ? v.slice(0, max) : d;
}

/** Validate a parsed .icontrol document. Throws on wrong format. */
export function parseLayout(value: unknown): ControlLayout {
  const v = value as Partial<ControlLayout> | null;
  if (!v || typeof v !== 'object' || v.format !== 'infiniti-aircontrol') throw new Error('Keine AIR-Control-Datei');
  if (typeof v.version !== 'number' || v.version > 1) throw new Error('Diese AIR-Control-Version wird nicht unterstützt');
  const panels: Panel[] = [];
  for (const p of Array.isArray(v.panels) ? v.panels.slice(0, 40) : []) {
    if (!p || typeof p !== 'object') continue;
    const widgets: Widget[] = [];
    for (const w of Array.isArray(p.widgets) ? p.widgets.slice(0, 80) : []) {
      if (!w || typeof w !== 'object' || !KINDS.has(w.kind)) continue;
      const d = WIDGET_DEFAULTS[w.kind as WidgetKind];
      widgets.push({
        id: cleanText(w.id, `w${widgets.length}`, 40),
        kind: w.kind,
        label: cleanText(w.label, d.label),
        color: typeof w.color === 'string' && HEX.test(w.color) ? w.color : '#4f8cff',
        x: num(w.x, 8, 0, 4000),
        y: num(w.y, 8, 0, 4000),
        w: num(w.w, d.w, 40, 2000),
        h: num(w.h, d.h, 32, 2000),
        action: typeof w.action === 'string' ? w.action.slice(0, 80) : '',
        params: cleanParams(w.params),
        onParams: w.kind === 'toggle' ? cleanParams(w.onParams) : undefined,
        param: typeof w.param === 'string' ? w.param.slice(0, 40) : undefined,
        min: w.min === undefined ? undefined : num(w.min, 0),
        max: w.max === undefined ? undefined : num(w.max, 100),
        step: w.step === undefined ? undefined : num(w.step, 1, 0, 1e6),
        paramY: typeof w.paramY === 'string' ? w.paramY.slice(0, 40) : undefined,
        minY: w.minY === undefined ? undefined : num(w.minY, 0),
        maxY: w.maxY === undefined ? undefined : num(w.maxY, 100),
        vertical: !!w.vertical,
        on: !!w.on,
        value: w.value === undefined ? undefined : clamp01(num(w.value, 0)),
        valueY: w.valueY === undefined ? undefined : clamp01(num(w.valueY, 0.5)),
      });
    }
    panels.push({
      id: cleanText(p.id, `p${panels.length}`, 40),
      name: cleanText(p.name, 'Panel'),
      color: typeof p.color === 'string' && HEX.test(p.color) ? p.color : '#8b5cf6',
      x: num(p.x, 20, 0, 6000),
      y: num(p.y, 20, 0, 6000),
      w: num(p.w, 320, 120, 4000),
      h: num(p.h, 240, 80, 4000),
      widgets,
    });
  }
  return { format: 'infiniti-aircontrol', version: 1, name: cleanText(v.name, 'Layout', 80), panels };
}

export function serializeLayout(l: ControlLayout): string {
  return JSON.stringify(l, null, 2);
}

/** Smallest panel size that still contains all its widgets. */
export function fitPanel(p: Panel): { w: number; h: number } {
  let w = 160;
  let h = 100;
  for (const x of p.widgets) {
    w = Math.max(w, x.x + x.w + GRID * 2);
    h = Math.max(h, PANEL_HEADER + x.y + x.h + GRID * 2);
  }
  return { w, h };
}

let counter = 0;
export function makeId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

function btn(label: string, color: string, x: number, y: number, action: string, params: Params = {}, w = 132): Widget {
  return { id: makeId('w'), kind: 'button', label, color, x, y, w, h: 56, action, params };
}

/** Example layouts written on first start. They use real system actions only. */
export function exampleLayouts(): ControlLayout[] {
  const system: ControlLayout = {
    format: 'infiniti-aircontrol',
    version: 1,
    name: 'Systemsteuerung',
    panels: [
      {
        id: makeId('p'),
        name: 'System',
        color: '#8b5cf6',
        x: 24,
        y: 24,
        w: 312,
        h: 340,
        widgets: [
          btn('Fenster anordnen', '#4f8cff', 8, 8, 'system.tile'),
          btn('Schreibtisch', '#22d3ee', 152, 8, 'system.minimizeAll'),
          { id: makeId('w'), kind: 'toggle', label: 'Helles Design', color: '#fbbf24', x: 8, y: 80, w: 280, h: 56, action: 'system.theme', params: { mode: 'dark' }, onParams: { mode: 'light' }, on: false },
          { id: makeId('w'), kind: 'slider', label: 'Lautstärke', color: '#34d399', x: 8, y: 152, w: 280, h: 64, action: 'system.volume', params: {}, param: 'percent', min: 0, max: 100, step: 1, value: 0.85 },
          btn('Suche', '#9b6bff', 8, 232, 'system.search', { query: '' }),
          btn('Not-Aus', '#ff5c7a', 152, 232, 'system.killSwitch'),
        ],
      },
      {
        id: makeId('p'),
        name: 'Apps',
        color: '#4f8cff',
        x: 360,
        y: 24,
        w: 312,
        h: 268,
        widgets: [
          btn('AIR Draw', '#22d3ee', 8, 8, 'system.openApp', { app: 'airdraw' }),
          btn('Musik', '#ec4899', 152, 8, 'system.openApp', { app: 'airmusic' }),
          btn('3D Studio', '#3b82f6', 8, 80, 'system.openApp', { app: 'studio3d' }),
          btn('Dateien', '#2563eb', 152, 80, 'system.openApp', { app: 'files' }),
          btn('Notizen', '#f97316', 8, 152, 'system.openApp', { app: 'notes' }),
          btn('Assistent', '#9b6bff', 152, 152, 'system.openApp', { app: 'assistant' }),
        ],
      },
    ],
  };
  const creative: ControlLayout = {
    format: 'infiniti-aircontrol',
    version: 1,
    name: 'Kreativ-Deck',
    panels: [
      {
        id: makeId('p'),
        name: 'Starten',
        color: '#ec4899',
        x: 24,
        y: 24,
        w: 312,
        h: 196,
        widgets: [
          btn('Zeichnen 2D', '#22d3ee', 8, 8, 'airdraw.start', { mode: '2d' }),
          btn('Zeichnen 3D', '#6366f1', 152, 8, 'airdraw.start', { mode: '3d' }),
          btn('AIR 3D', '#10b981', 8, 80, 'system.openApp', { app: 'air3d' }),
          btn('AIR DJ', '#f43f5e', 152, 80, 'system.openApp', { app: 'airdj' }),
        ],
      },
      {
        id: makeId('p'),
        name: 'Akzentfarbe',
        color: '#22d3ee',
        x: 360,
        y: 24,
        w: 312,
        h: 196,
        widgets: [
          btn('Blau', '#4f8cff', 8, 8, 'system.accent', { color: '#4f8cff' }),
          btn('Violett', '#9b6bff', 152, 8, 'system.accent', { color: '#9b6bff' }),
          btn('Mint', '#34d399', 8, 80, 'system.accent', { color: '#34d399' }),
          btn('Koralle', '#ff5c7a', 152, 80, 'system.accent', { color: '#ff5c7a' }),
        ],
      },
      {
        id: makeId('p'),
        name: 'Steuerung',
        color: '#f59e0b',
        x: 24,
        y: 244,
        w: 312,
        h: 124,
        widgets: [btn('Hände an/aus', '#f59e0b', 8, 8, 'system.hands', {}, 280)],
      },
    ],
  };
  return [system, creative];
}
