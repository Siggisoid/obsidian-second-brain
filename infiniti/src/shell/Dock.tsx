import { useMemo, useRef, useState } from 'react';
import { allApps, getApp } from '../apps/registry';
import { useSettings } from '../core/settings';
import { createStore, useStore } from '../core/store';
import { parseJSON, safeStorage } from '../core/util';
import { openContextMenu } from '../ui';
import { AppTile } from './AppTile';
import { usePlatform } from './hooks';
import { openLauncher } from './shellState';
import { closeWindow, focusWindow, minimizeWindow, openApp, wmStore } from './wm';

const PIN_KEY = 'infiniti.dock.v1';
const defaultPins = () => allApps().filter((a) => a.dock).map((a) => a.id);
export const dockStore = createStore<{ pins: string[] }>({ pins: parseJSON<string[] | null>(safeStorage.get(PIN_KEY), null) ?? defaultPins() });
dockStore.subscribe((s) => safeStorage.set(PIN_KEY, JSON.stringify(s.pins)));

export function togglePin(appId: string) {
  dockStore.set((s) => ({ pins: s.pins.includes(appId) ? s.pins.filter((p) => p !== appId) : [...s.pins, appId] }));
}

export function activateApp(appId: string) {
  const s = wmStore.get();
  const wins = s.windows.filter((w) => w.appId === appId).sort((a, b) => b.z - a.z);
  if (!wins.length) {
    openApp(appId);
    return;
  }
  const top = wins[0];
  if (s.focused === top.id && !top.minimized) minimizeWindow(top.id);
  else focusWindow(top.id);
}

export function Dock() {
  const pins = useStore(dockStore, (s) => s.pins).filter((id) => getApp(id));
  const running = useStore(wmStore, (s) => [...new Set(s.windows.map((w) => w.appId))]);
  const coverFocused = useStore(wmStore, (s) => {
    const f = s.windows.find((w) => w.id === s.focused);
    return !!f && !f.minimized && (f.maximized || f.fullscreen);
  });
  const fullscreen = useStore(wmStore, (s) => s.windows.some((w) => w.fullscreen && !w.minimized));
  const magnify = useSettings((s) => s.dockMagnify);
  const { compact } = usePlatform();
  const [mx, setMx] = useState<number | null>(null);
  const [reveal, setReveal] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = useMemo(() => [...pins, ...running.filter((r) => !pins.includes(r))], [pins, running]);
  const base = compact ? 42 : 50;
  const hidden = fullscreen || (!compact && coverFocused && !reveal);

  const sizeFor = (el: HTMLElement | null) => {
    if (!magnify || compact || mx === null || !el) return base;
    const r = el.getBoundingClientRect();
    const d = Math.abs(mx - (r.left + r.width / 2));
    return base + Math.max(0, 1 - d / 140) * 26;
  };

  return (
    <>
      <div className="dock-hot" onPointerEnter={() => setReveal(true)} />
      <div className={`dock-wrap ${hidden ? 'hidden' : ''}`} onPointerLeave={() => setReveal(false)}>
        <nav
          ref={ref}
          className="dock"
          aria-label="Dock"
          onPointerMove={(e) => setMx(e.clientX)}
          onPointerLeave={() => setMx(null)}
          onPointerEnter={() => setReveal(true)}
        >
          <DockButton id="__launcher" label="Apps" onClick={() => openLauncher()} sizeFor={sizeFor} running={false}>
            <div className="app-tile tile" style={{ background: 'linear-gradient(140deg,#2b335f,#141936)' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
                <circle cx="7" cy="7" r="1.6" />
                <circle cx="12" cy="7" r="1.6" />
                <circle cx="17" cy="7" r="1.6" />
                <circle cx="7" cy="12" r="1.6" />
                <circle cx="12" cy="12" r="1.6" />
                <circle cx="17" cy="12" r="1.6" />
                <circle cx="7" cy="17" r="1.6" />
                <circle cx="12" cy="17" r="1.6" />
                <circle cx="17" cy="17" r="1.6" />
              </svg>
            </div>
          </DockButton>
          <div className="dock-sep" />
          {items.map((id, i) => {
            const app = getApp(id)!;
            const isRunning = running.includes(id);
            return (
              <span key={id} style={{ display: 'contents' }}>
                {i === pins.length && pins.length > 0 && <div className="dock-sep" />}
                <DockButton
                  id={id}
                  label={app.name}
                  running={isRunning}
                  sizeFor={sizeFor}
                  onClick={() => activateApp(id)}
                  onContext={(e) =>
                    openContextMenu(e, [
                      { label: 'Oeffnen', icon: 'arrowUp', onSelect: () => activateApp(id) },
                      ...(!app.singleInstance ? [{ label: 'Neues Fenster', icon: 'plus', onSelect: () => void openApp(id) }] : []),
                      { label: pins.includes(id) ? 'Aus dem Dock entfernen' : 'Im Dock behalten', icon: 'star', onSelect: () => togglePin(id) },
                      ...(isRunning
                        ? [
                            { separator: true, label: '' },
                            {
                              label: 'Alle Fenster schliessen',
                              icon: 'close',
                              danger: true,
                              onSelect: () => wmStore.get().windows.filter((w) => w.appId === id).forEach((w) => void closeWindow(w.id)),
                            },
                          ]
                        : []),
                    ])
                  }
                >
                  <AppTile app={app} size={base} />
                </DockButton>
              </span>
            );
          })}
        </nav>
      </div>
    </>
  );
}

function DockButton({
  id,
  label,
  running,
  children,
  onClick,
  onContext,
  sizeFor,
}: {
  id: string;
  label: string;
  running: boolean;
  children: React.ReactNode;
  onClick: () => void;
  onContext?: (e: React.MouseEvent) => void;
  sizeFor: (el: HTMLElement | null) => number;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const s = sizeFor(ref.current);
  return (
    <button
      ref={ref}
      className="dock-item"
      data-app={id}
      aria-label={label}
      style={{ '--s': `${s}px` } as React.CSSProperties}
      onClick={onClick}
      onContextMenu={(e) => onContext?.(e)}
    >
      <span className="tip">{label}</span>
      {children}
      {running && <span className="run-dot" />}
    </button>
  );
}
