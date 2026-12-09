// Window manager: state and operations for all app windows.
import { getApp, appForFile } from '../apps/registry';
import type { AppLaunchArgs } from '../apps/types';
import { logAction, type LogSource } from '../core/actionlog';
import { notify } from '../core/notifications';
import { platformStore } from '../core/platform';
import { basename } from '../core/storage/vfs';
import { createStore, useStore } from '../core/store';
import { clamp, parseJSON, safeStorage, uid } from '../core/util';
import { fullscreenRefused } from '../core/activation';

export interface WinState {
  id: string;
  appId: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
  fullscreen: boolean;
  args?: AppLaunchArgs;
  /** Increments when args change (single-instance reopen). */
  argsRev: number;
  opened: number;
}

export const MENUBAR_H = 34;
export const DOCK_SPACE = 92;

export const wmStore = createStore<{ windows: WinState[]; focused: string | null; zTop: number; showDesktop: boolean }>({
  windows: [],
  focused: null,
  zTop: 10,
  showDesktop: false,
});

const closeGuards = new Map<string, () => Promise<boolean> | boolean>();

function viewport() {
  const W = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const H = typeof window === 'undefined' ? 800 : window.innerHeight;
  return { W, H, top: MENUBAR_H, bottom: H - DOCK_SPACE };
}

function cascadePos(w: number, h: number) {
  const { W, top, bottom } = viewport();
  const n = wmStore.get().windows.filter((x) => !x.minimized).length;
  const x = clamp(Math.round((W - w) / 2) + (n % 8) * 28 - 84, 8, Math.max(8, W - w - 8));
  const y = clamp(Math.round(top + (bottom - top - h) / 2) + (n % 8) * 24 - 60, top + 6, Math.max(top + 6, bottom - h));
  return { x, y };
}

export function openApp(appId: string, args?: AppLaunchArgs, source: LogSource = 'user'): string | null {
  const app = getApp(appId);
  if (!app) {
    notify({ title: 'App nicht gefunden', body: appId, tone: 'error' });
    return null;
  }
  const s = wmStore.get();
  if (app.singleInstance) {
    const existing = s.windows.find((w) => w.appId === appId);
    if (existing) {
      if (args) {
        wmStore.set({
          windows: s.windows.map((w) => (w.id === existing.id ? { ...w, args, argsRev: w.argsRev + 1 } : w)),
        });
      }
      focusWindow(existing.id);
      return existing.id;
    }
  }
  const { W, H, top, bottom } = viewport();
  const w = Math.min(app.defaultSize?.w ?? 900, W - 16);
  const h = Math.min(app.defaultSize?.h ?? 600, bottom - top - 12, H);
  const { x, y } = cascadePos(w, h);
  const z = s.zTop + 1;
  const win: WinState = {
    id: uid('w'),
    appId,
    title: args?.path ? `${basename(args.path)} - ${app.name}` : app.name,
    x,
    y,
    w,
    h,
    z,
    minimized: false,
    maximized: platformStore.get().compact,
    fullscreen: false,
    args,
    argsRev: 0,
    opened: Date.now(),
  };
  wmStore.set({ windows: [...s.windows, win], focused: win.id, zTop: z, showDesktop: false });
  if (source !== 'user') logAction('fenster', `${app.name} geöffnet`, { source });
  persistSession();
  return win.id;
}

/** Open a VFS file with the app registered for its extension. */
export function openFile(path: string, source: LogSource = 'user'): string | null {
  const app = appForFile(path);
  if (!app) {
    notify({ title: 'Keine passende App', body: `Für ${basename(path)} ist keine App registriert.`, tone: 'warn' });
    return null;
  }
  return openApp(app.id, { path }, source);
}

export function setCloseGuard(winId: string, guard: (() => Promise<boolean> | boolean) | null) {
  if (guard) closeGuards.set(winId, guard);
  else closeGuards.delete(winId);
}

export async function closeWindow(id: string, force = false): Promise<boolean> {
  const guard = closeGuards.get(id);
  if (guard && !force) {
    const ok = await guard();
    if (!ok) return false;
  }
  closeGuards.delete(id);
  const s = wmStore.get();
  const windows = s.windows.filter((w) => w.id !== id);
  const top = [...windows].filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
  wmStore.set({ windows, focused: s.focused === id ? (top?.id ?? null) : s.focused });
  persistSession();
  return true;
}

export function focusWindow(id: string) {
  const s = wmStore.get();
  const z = s.zTop + 1;
  wmStore.set({
    windows: s.windows.map((w) => (w.id === id ? { ...w, z, minimized: false } : w)),
    focused: id,
    zTop: z,
    showDesktop: false,
  });
}

function patch(id: string, p: Partial<WinState>) {
  wmStore.set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...p } : w)) }));
}

export function minimizeWindow(id: string) {
  const s = wmStore.get();
  patch(id, { minimized: true });
  if (s.focused === id) {
    const top = s.windows.filter((w) => w.id !== id && !w.minimized).sort((a, b) => b.z - a.z)[0];
    wmStore.set({ focused: top?.id ?? null });
  }
}

export function toggleMaximize(id: string) {
  const w = wmStore.get().windows.find((x) => x.id === id);
  if (!w) return;
  if (platformStore.get().compact) return;
  patch(id, { maximized: !w.maximized });
  persistSession();
}

export async function setFullscreen(id: string, on: boolean) {
  patch(id, { fullscreen: on });
  focusWindow(id);
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen?.();
    if (!on && document.fullscreenElement) await document.exitFullscreen?.();
  } catch {
    // Refused (no real input before it): the window still fills the INFINITI desktop.
    if (on) fullscreenRefused();
  }
}

export function moveWindow(id: string, x: number, y: number) {
  const { W, H, top } = viewport();
  const w = wmStore.get().windows.find((q) => q.id === id);
  if (!w) return;
  patch(id, { x: clamp(Math.round(x), -w.w + 80, W - 80), y: clamp(Math.round(y), top, H - 40), maximized: false });
}

export function resizeWindow(id: string, w: number, h: number) {
  const win = wmStore.get().windows.find((q) => q.id === id);
  if (!win) return;
  const app = getApp(win.appId);
  const minW = app?.minSize?.w ?? 320;
  const minH = app?.minSize?.h ?? 220;
  patch(id, { w: Math.max(minW, Math.round(w)), h: Math.max(minH, Math.round(h)) });
}

export function setWindowRect(id: string, r: { x: number; y: number; w: number; h: number }) {
  patch(id, { ...r, maximized: false });
  persistSession();
}

export function setWindowTitle(id: string, title: string) {
  patch(id, { title });
}

export function minimizeAll() {
  wmStore.set((s) => ({ windows: s.windows.map((w) => ({ ...w, minimized: true })), focused: null }));
}

export function toggleShowDesktop() {
  const s = wmStore.get();
  if (s.windows.some((w) => !w.minimized)) minimizeAll();
  else s.windows.forEach((w) => patch(w.id, { minimized: false }));
}

export async function closeAll(): Promise<void> {
  for (const w of [...wmStore.get().windows]) await closeWindow(w.id);
}

/** Arrange visible windows in a grid. */
export function tileWindows() {
  const { W, top, bottom } = viewport();
  const vis = wmStore.get().windows.filter((w) => !w.minimized);
  if (!vis.length) return;
  const cols = Math.ceil(Math.sqrt(vis.length));
  const rows = Math.ceil(vis.length / cols);
  const gap = 8;
  const cw = (W - gap * (cols + 1)) / cols;
  const ch = (bottom - top - gap * (rows + 1)) / rows;
  vis.forEach((w, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    patch(w.id, { x: gap + c * (cw + gap), y: top + gap + r * (ch + gap), w: cw, h: ch, maximized: false });
  });
  persistSession();
}

/** Snap a window to the left/right half or maximise (drag to screen edge). */
export function snapWindow(id: string, side: 'left' | 'right' | 'max') {
  const { W, top, bottom } = viewport();
  if (side === 'max') {
    patch(id, { maximized: true });
    return;
  }
  patch(id, { x: side === 'left' ? 0 : W / 2, y: top, w: W / 2, h: bottom - top, maximized: false });
  persistSession();
}

export function cycleWindows() {
  const s = wmStore.get();
  const list = [...s.windows].sort((a, b) => a.opened - b.opened);
  if (!list.length) return;
  const i = list.findIndex((w) => w.id === s.focused);
  focusWindow(list[(i + 1) % list.length].id);
}

// ---- session restore ------------------------------------------------------

const SESSION_KEY = 'infiniti.session.v1';
interface SavedWin {
  appId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  maximized: boolean;
  path?: string;
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function persistSession() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const wins: SavedWin[] = wmStore.get().windows.map((w) => ({
      appId: w.appId,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      maximized: w.maximized,
      path: typeof w.args?.path === 'string' ? w.args.path : undefined,
    }));
    safeStorage.set(SESSION_KEY, JSON.stringify(wins));
  }, 400);
}

export function restoreSession(): number {
  const saved = parseJSON<SavedWin[]>(safeStorage.get(SESSION_KEY), []);
  let n = 0;
  for (const s of saved.slice(0, 8)) {
    if (!getApp(s.appId)) continue;
    const id = openApp(s.appId, s.path ? { path: s.path } : undefined);
    if (id) {
      patch(id, { x: s.x, y: s.y, w: s.w, h: s.h, maximized: s.maximized || platformStore.get().compact });
      n++;
    }
  }
  return n;
}

// ---- hooks ----------------------------------------------------------------

export function useWindow(winId: string): WinState | undefined {
  return useStore(wmStore, (s) => s.windows.find((w) => w.id === winId));
}

/** Current launch args of a window (updates when a single-instance app is reopened). */
export function useWindowArgs(winId: string): { args?: AppLaunchArgs; rev: number } {
  return useStore(wmStore, (s) => {
    const w = s.windows.find((x) => x.id === winId);
    return { args: w?.args, rev: w?.argsRev ?? 0 };
  });
}

export function useIsFocused(winId: string): boolean {
  return useStore(wmStore, (s) => s.focused === winId);
}
