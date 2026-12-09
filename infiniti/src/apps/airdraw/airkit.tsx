// Shared helpers for the AIR apps (AIR Draw, AIR DJ, AIR 3D, AIR Control).
// The windows of these apps keep the global hand cursor for toolbars and the
// title bar; only their stages carry data-hand-mode="raw" and read hand
// frames directly.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { isArtifact } from '../../core/platform';
import { joinPath, validateName, vfs } from '../../core/storage/vfs';
import { extOf, formatDateTime } from '../../core/util';
import { ARTIFACT_HANDS_NOTE, handStatus, startHands, stopHands, subscribeHands, useHandStatus } from '../../input/hands/service';
import type { HandFrame, HandState } from '../../input/hands/types';
import { useWindow } from '../../shell/wm';
import { Icon, openContextMenu, type MenuItem } from '../../ui';
import './airkit.css';

/** Convert viewport px to element-local px. */
export function toLocal(el: Element, x: number, y: number): { x: number; y: number; inside: boolean; w: number; h: number } {
  const r = el.getBoundingClientRect();
  const lx = x - r.left;
  const ly = y - r.top;
  return { x: lx, y: ly, inside: lx >= 0 && ly >= 0 && lx <= r.width && ly <= r.height, w: r.width, h: r.height };
}

/** True while the window is minimized (pause rendering then). */
export function useMinimized(winId: string): boolean {
  return useWindow(winId)?.minimized ?? false;
}

/**
 * Subscribe to hand frames while `enabled`. Frames are ignored while pointer
 * control is paused by the two-open-palms gesture.
 */
export function useHands(fn: (f: HandFrame) => void, enabled = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const off = subscribeHands((f) => {
      if (handStatus.get().controlPaused) {
        ref.current({ t: f.t, hands: [], two: null });
        return;
      }
      ref.current(f);
    });
    return () => {
      off();
    };
  }, [enabled]);
}

/**
 * Hide the global hand cursor while a hand hovers over the given stage, so
 * the app can draw its own markers there. Restores the cursor on unmount.
 */
export function useStageCursor(stage: React.RefObject<Element | null>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    let hidden = false;
    const set = (v: boolean) => {
      if (v === hidden) return;
      hidden = v;
      handStatus.set({ cursorHidden: v });
    };
    const off = subscribeHands((f) => {
      const el = stage.current;
      if (!el) return set(false);
      set(f.hands.some((h) => toLocal(el, h.screen.x, h.screen.y).inside));
    });
    return () => {
      off();
      if (hidden) handStatus.set({ cursorHidden: false });
    };
  }, [stage, enabled]);
}

/** Pinch edge detection per hand id. */
export class PinchEdges {
  private prev = new Map<string, boolean>();
  /** Returns 'down', 'up', 'hold' or null for this hand in this frame. */
  step(h: HandState): 'down' | 'up' | 'hold' | null {
    const was = this.prev.get(h.id) ?? false;
    const now = h.pinch.active;
    this.prev.set(h.id, now);
    if (now && !was) return 'down';
    if (!now && was) return 'up';
    return now ? 'hold' : null;
  }
  /** Hands that disappeared while pinching count as released. */
  lost(f: HandFrame): string[] {
    const out: string[] = [];
    for (const [id, was] of this.prev) {
      if (!f.hands.some((h) => h.id === id)) {
        if (was) out.push(id);
        this.prev.delete(id);
      }
    }
    return out;
  }
  reset() {
    this.prev.clear();
  }
}

/** Compact hand-tracking status with start/stop and video-file source. */
export function HandBar({ hint, compact }: { hint?: ReactNode; compact?: boolean }) {
  const st = useHandStatus();
  const [busy, setBusy] = useState(false);
  const running = st.state === 'running';
  const loading = st.state === 'loading' || busy;
  const start = async () => {
    setBusy(true);
    try {
      await startHands('camera');
    } finally {
      setBusy(false);
    }
  };
  const fromVideo = async () => {
    const [file] = await pickFiles({ accept: 'video/*' });
    if (!file) return;
    setBusy(true);
    try {
      await startHands(file);
    } finally {
      setBusy(false);
    }
  };
  const label =
    st.state === 'running'
      ? `${st.source === 'video' ? 'Video' : 'Kamera'} aktiv - ${st.handsVisible} ${st.handsVisible === 1 ? 'Hand' : 'Hände'} - ${st.fps} FPS${st.controlPaused ? ' - pausiert' : ''}`
      : st.state === 'loading'
        ? 'Handtracking lädt...'
        : st.state === 'unavailable' || st.state === 'error'
          ? (st.error ?? 'Handtracking nicht verfügbar')
          : 'Handsteuerung aus';
  if (isArtifact()) {
    return (
      <div className={`airk-bar ${compact ? 'compact' : ''}`} data-state="unavailable">
        <span className="airk-dot" aria-hidden />
        <span className="airk-label" title={ARTIFACT_HANDS_NOTE}>
          Handsteuerung nur in der selbst gehosteten Version. Maus und Touch funktionieren.
        </span>
      </div>
    );
  }
  return (
    <div className={`airk-bar ${compact ? 'compact' : ''}`} data-state={st.state}>
      <span className="airk-dot" aria-hidden />
      <span className="airk-label" title={label}>
        {label}
      </span>
      {hint && running && !compact && <span className="airk-hint">{hint}</span>}
      {running ? (
        <button type="button" className="airk-btn" onClick={() => stopHands()}>
          <Icon name="cameraOff" size={14} /> Stoppen
        </button>
      ) : (
        <>
          <button type="button" className="airk-btn primary" onClick={start} disabled={loading}>
            <Icon name="hand" size={14} /> {loading ? 'Startet...' : 'Hände starten'}
          </button>
          <button type="button" className="airk-btn" onClick={fromVideo} disabled={loading} title="Ein aufgenommenes Video mit Händen als Quelle verwenden">
            <Icon name="video" size={14} /> {compact ? '' : 'Video'}
          </button>
        </>
      )}
    </div>
  );
}

/** Simple interval autosave: calls save() every `sec` seconds while dirty. */
export function useAutosave(sec: number, dirty: boolean, save: () => Promise<void> | void) {
  const ref = useRef(save);
  ref.current = save;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!sec || sec <= 0) return;
    const id = setInterval(() => {
      if (dirtyRef.current) void ref.current();
    }, sec * 1000);
    return () => clearInterval(id);
  }, [sec]);
}

/** Readable timestamp for generated file names (no characters invalid in names). */
export function stampName(prefix: string, d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
}

/** Ask for a file name; returns a sanitised name without extension, or null. */
export async function askFileName(title: string, value: string, confirmLabel = 'Speichern'): Promise<string | null> {
  const raw = await promptDialog({ title, message: 'Name', value, confirmLabel });
  if (raw === null) return null;
  const name = raw.trim().replace(/[\\/]/g, '-').slice(0, 120);
  const err = validateName(name);
  if (err) {
    notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    return null;
  }
  return name;
}

/**
 * Drop-down listing files with the given extensions in a project folder,
 * plus an import entry. Opens at the clicked element.
 */
export function openFileMenu(
  e: React.MouseEvent<HTMLElement>,
  dir: string,
  exts: string[],
  onPick: (path: string) => void,
  importAccept?: string,
) {
  const r = e.currentTarget.getBoundingClientRect();
  const files = vfs
    .list(dir)
    .filter((n) => n.kind === 'file' && exts.includes(extOf(n.name)))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, 14);
  const items: MenuItem[] = files.length
    ? files.map((n) => ({ label: `${n.name}  (${formatDateTime(n.modified)})`, icon: 'file', onSelect: () => onPick(joinPath(dir, n.name)) }))
    : [{ label: `Keine Dateien in ${dir}`, disabled: true }];
  if (importAccept) {
    items.push({ label: '', separator: true });
    items.push({
      label: 'Vom Gerät importieren...',
      icon: 'upload',
      onSelect: async () => {
        const picked = await pickFiles({ accept: importAccept });
        if (!picked.length) return;
        const nodes = await importFiles(picked, dir);
        if (nodes[0]) onPick(joinPath(dir, nodes[0].name));
      },
    });
  }
  openContextMenu({ clientX: r.left, clientY: r.bottom + 4 }, items);
}
