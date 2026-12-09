// User settings with defaults, persisted locally and applied to the document.
import { bus, EV } from './bus';
import { createStore, useStore } from './store';
import { parseJSON, safeStorage } from './util';

export type ThemeMode = 'dark' | 'light' | 'auto';
export type MotionMode = 'full' | 'reduced' | 'off';
export type PerfTier = 'low' | 'medium' | 'high';

export interface Calibration {
  /** Active camera region (normalized, mirrored) mapped to the full screen. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Pinch threshold relative to hand size (thumb tip to index tip / palm width). */
  pinch: number;
}

export interface Settings {
  version: 1;
  user: { name: string };
  theme: ThemeMode;
  accent: string;
  accent2: string;
  wallpaper: string;
  particles: boolean;
  motion: MotionMode;
  glass: number;
  uiScale: number;
  dockMagnify: boolean;
  clockSeconds: boolean;
  widgets: string[];
  hand: {
    cameraId: string;
    mirror: boolean;
    smoothing: number;
    cursor: boolean;
    showPreview: boolean;
    calibration: Calibration;
    maxHands: 1 | 2;
    /** Start hand control on load when the camera is allowed permanently. */
    autoStart: boolean;
    /** On-screen keyboard: opens by itself on text fields while hands are active. */
    keyboard: 'auto' | 'off';
    /** Snap a pinch to the nearest control and highlight what would be clicked. */
    assist: boolean;
    /** Held gestures: victory opens search, thumbs up toggles the keyboard. */
    shortcuts: boolean;
  };
  voice: {
    wakeWord: boolean;
    clap: boolean;
    clapSensitivity: number;
    micId: string;
    language: string;
    speak: boolean;
  };
  audio: { master: number; latency: 'interactive' | 'balanced' | 'playback' };
  ai: {
    /** auto picks the best available: Claude in the Claude app, else the browser's on-device model, else a configured endpoint. */
    provider: 'auto' | 'claude' | 'builtin' | 'openai' | 'off';
    /** OpenAI-compatible base URL, e.g. http://localhost:11434/v1 (Ollama) or the INFINITI proxy. */
    endpoint: string;
    model: string;
    dailyLimit: number;
    costConsent: boolean;
    research: boolean;
  };
  storage: { autosaveSec: number; autoBackup: boolean; keepBackups: number };
  privacy: { actionLog: boolean; cloudSync: boolean };
  performance: { tier: 'auto' | PerfTier };
  onboardingDone: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  user: { name: '' },
  theme: 'dark',
  accent: '#4f8cff',
  accent2: '#9b6bff',
  wallpaper: 'nebula',
  particles: true,
  motion: 'full',
  glass: 0.7,
  uiScale: 1,
  dockMagnify: true,
  clockSeconds: false,
  widgets: ['clock', 'system', 'notes', 'quick'],
  hand: {
    cameraId: '',
    mirror: true,
    smoothing: 0.6,
    cursor: true,
    showPreview: true,
    calibration: { x0: 0.12, y0: 0.12, x1: 0.88, y1: 0.82, pinch: 0.32 },
    maxHands: 2,
    autoStart: false,
    keyboard: 'auto',
    assist: true,
    shortcuts: true,
  },
  voice: { wakeWord: false, clap: false, clapSensitivity: 0.6, micId: '', language: 'de-DE', speak: true },
  audio: { master: 0.85, latency: 'interactive' },
  ai: {
    provider: 'auto',
    endpoint: '',
    model: '',
    dailyLimit: 50,
    costConsent: false,
    research: true,
  },
  storage: { autosaveSec: 20, autoBackup: true, keepBackups: 3 },
  privacy: { actionLog: true, cloudSync: false },
  performance: { tier: 'auto' },
  onboardingDone: false,
};

const KEY = 'infiniti.settings.v1';

function deepMerge<T>(base: T, over: unknown): T {
  if (typeof base !== 'object' || base === null || Array.isArray(base)) {
    return (over === undefined ? base : (over as T)) ?? base;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  if (over && typeof over === 'object' && !Array.isArray(over)) {
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
      if (k in out) out[k] = deepMerge(out[k], v);
    }
  }
  return out as T;
}

const loaded = deepMerge(DEFAULT_SETTINGS, parseJSON(safeStorage.get(KEY), {}));
export const settingsStore = createStore<Settings>(loaded);

let saveTimer: ReturnType<typeof setTimeout> | undefined;
settingsStore.subscribe((s) => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => safeStorage.set(KEY, JSON.stringify(s)), 150);
  applyToDocument(s);
  bus.emit(EV.settingsChange, s);
});

export const getSettings = () => settingsStore.get();

/** Update a top-level key or a nested group: updateSettings('hand', { mirror: false }). */
export function updateSettings<K extends keyof Settings>(key: K, value: Partial<Settings[K]> | Settings[K]) {
  const cur = settingsStore.get()[key];
  const next =
    typeof cur === 'object' && cur !== null && !Array.isArray(cur) && typeof value === 'object' && !Array.isArray(value)
      ? { ...cur, ...(value as object) }
      : value;
  settingsStore.set({ [key]: next } as Partial<Settings>);
}

export function resetSettings() {
  settingsStore.replace({ ...DEFAULT_SETTINGS, onboardingDone: true });
}

export function useSettings<S>(sel: (s: Settings) => S): S {
  return useStore(settingsStore, sel);
}

const mql = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const reducedMql = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

export function resolvedTheme(s = settingsStore.get()): 'dark' | 'light' {
  if (s.theme === 'auto') return mql?.matches ? 'light' : 'dark';
  return s.theme;
}

export function motionEnabled(s = settingsStore.get()): boolean {
  if (s.motion === 'off') return false;
  if (s.motion === 'reduced') return false;
  return !reducedMql?.matches;
}

export function applyToDocument(s = settingsStore.get()) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme(s);
  root.dataset.motion = motionEnabled(s) ? 'full' : 'reduced';
  root.style.setProperty('--accent', s.accent);
  root.style.setProperty('--accent-2', s.accent2);
  root.style.setProperty('--glass-alpha', String(0.35 + s.glass * 0.5));
  root.style.setProperty('--blur', `${Math.round(8 + s.glass * 22)}px`);
  root.style.setProperty('--ui-scale', String(s.uiScale));
  root.style.fontSize = `${Math.round(14 * s.uiScale)}px`;
}

mql?.addEventListener?.('change', () => applyToDocument());
