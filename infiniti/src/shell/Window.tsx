import { Component, lazy, memo, Suspense, useCallback, useRef, useState, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from 'react';
import { getApp } from '../apps/registry';
import type { AppProps } from '../apps/types';
import { logAction } from '../core/actionlog';
import { usePlatform } from './hooks';
import { Icon } from '../ui/icons';
import { AppTile } from './AppTile';
import {
  closeWindow,
  focusWindow,
  minimizeWindow,
  setFullscreen,
  setWindowRect,
  snapWindow,
  toggleMaximize,
  useIsFocused,
  useWindow,
  MENUBAR_H,
  wmStore,
} from './wm';

const lazyCache = new Map<string, LazyExoticComponent<ComponentType<AppProps>>>();
function lazyApp(appId: string) {
  let c = lazyCache.get(appId);
  if (!c) {
    const app = getApp(appId)!;
    c = lazy(app.load);
    lazyCache.set(appId, c);
  }
  return c;
}

class AppBoundary extends Component<{ appName: string; onRestart: () => void; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[app] ${this.props.appName} abgestuerzt`, error, info.componentStack);
    logAction('system', `${this.props.appName} ist abgestuerzt: ${error.message}`, { level: 'error', source: 'system' });
  }
  render() {
    if (this.state.error) {
      return (
        <div className="win-error">
          <Icon name="alert" size={34} />
          <div>
            <b>{this.props.appName} wurde unerwartet beendet.</b>
            <p className="ui-muted selectable" style={{ maxWidth: 420 }}>
              {this.state.error.message}
            </p>
          </div>
          <button
            className="ui-btn primary"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRestart();
            }}
          >
            Neu starten
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** App content is memoised so moving or resizing the frame never re-renders it. */
const AppContent = memo(function AppContent({ appId, winId, args, rev }: { appId: string; winId: string; args: AppProps['args']; rev: number }) {
  const C = lazyApp(appId);
  const [key, setKey] = useState(0);
  const app = getApp(appId)!;
  return (
    <AppBoundary appName={app.name} onRestart={() => setKey((k) => k + 1)}>
      <Suspense
        fallback={
          <div className="win-loading">
            <div className="spinner" />
            <span>{app.name} wird geladen</span>
          </div>
        }
      >
        <C key={key} winId={winId} args={args} argsRev={rev} />
      </Suspense>
    </AppBoundary>
  );
});

type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export function Window({ id }: { id: string }) {
  const win = useWindow(id);
  const focused = useIsFocused(id);
  const ref = useRef<HTMLDivElement>(null);
  const [snap, setSnap] = useState<null | 'left' | 'right' | 'max'>(null);
  const { compact } = usePlatform();
  const drag = useRef<{ mode: 'move' | Edge; sx: number; sy: number; x: number; y: number; w: number; h: number; rect: { x: number; y: number; w: number; h: number } } | null>(null);

  const onDown = useCallback(
    (mode: 'move' | Edge) => (e: React.PointerEvent) => {
      if (!win || e.button > 0) return;
      // Maximised windows can be dragged off the top to restore them; compact
      // (phone) and fullscreen windows stay put.
      if (win.fullscreen || compact) return;
      if (mode !== 'move' && win.maximized) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
      const r = ref.current!.getBoundingClientRect();
      drag.current = { mode, sx: e.clientX, sy: e.clientY, x: r.left, y: r.top, w: r.width, h: r.height, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
      ref.current!.classList.add(mode === 'move' ? 'dragging' : 'resizing');
      focusWindow(id);
    },
    [win, id, compact],
  );

  const onMove = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      const el = ref.current;
      if (!d || !el || !win) return;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      let { x, y, w, h } = d;
      if (d.mode === 'move') {
        if (win.maximized) {
          if (Math.hypot(dx, dy) < 12) return;
          // Restore size, keep the pointer at the same relative title position.
          const rw = Math.min(win.w, window.innerWidth - 40);
          d.w = rw;
          d.h = Math.min(win.h, window.innerHeight - 120);
          d.x = e.clientX - rw / 2;
          d.y = MENUBAR_H;
          d.sx = e.clientX;
          d.sy = e.clientY;
          wmStore.set((s) => ({ windows: s.windows.map((q) => (q.id === id ? { ...q, maximized: false, x: d.x, y: d.y, w: d.w, h: d.h } : q)) }));
          return;
        }
        x += dx;
        y = Math.max(MENUBAR_H, y + dy);
        const W = window.innerWidth;
        setSnap(e.clientX <= 6 ? 'left' : e.clientX >= W - 6 ? 'right' : e.clientY <= MENUBAR_H + 2 ? 'max' : null);
      } else {
        const m = d.mode;
        if (m.includes('e')) w = d.w + dx;
        if (m.includes('s')) h = d.h + dy;
        if (m.includes('w')) {
          w = d.w - dx;
          x = d.x + dx;
        }
        if (m.includes('n')) {
          h = d.h - dy;
          y = Math.max(MENUBAR_H, d.y + dy);
        }
        const app = getApp(win.appId);
        const minW = app?.minSize?.w ?? 320;
        const minH = app?.minSize?.h ?? 220;
        if (w < minW) {
          if (m.includes('w')) x -= minW - w;
          w = minW;
        }
        if (h < minH) {
          if (m.includes('n')) y -= minH - h;
          h = minH;
        }
      }
      d.rect = { x, y, w, h };
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
    },
    [win, id],
  );

  const onUp = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    ref.current?.classList.remove('dragging', 'resizing');
    if (snap) {
      snapWindow(id, snap);
      setSnap(null);
      return;
    }
    setWindowRect(id, d.rect);
  }, [id, snap]);

  if (!win) return null;
  const app = getApp(win.appId);
  if (!app) return null;
  const isMax = win.maximized || compact;
  const style: React.CSSProperties = win.fullscreen
    ? { left: 0, top: 0, width: '100%', height: '100%', zIndex: 8500 }
    : isMax
      ? { left: 0, top: MENUBAR_H, width: '100%', height: `calc(100% - ${MENUBAR_H}px - ${compact ? 78 : 0}px)`, zIndex: win.z }
      : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z };

  return (
    <>
      {snap && (
        <div
          className="snap-preview"
          style={
            snap === 'max'
              ? { left: 6, top: MENUBAR_H + 6, right: 6, bottom: 6 }
              : { top: MENUBAR_H + 6, bottom: 6, left: snap === 'left' ? 6 : '50%', right: snap === 'right' ? 6 : '50%' }
          }
        />
      )}
      <div
        ref={ref}
        className={`win ${focused ? 'focused' : ''} ${win.minimized ? 'min' : ''} ${isMax ? 'max' : ''} ${win.fullscreen ? 'full' : ''}`}
        style={style}
        data-win={id}
        data-app={win.appId}
        data-hand-mode={app.handMode ?? 'pointer'}
        role="dialog"
        aria-label={win.title}
        onPointerDownCapture={() => {
          if (wmStore.get().focused !== id) focusWindow(id);
        }}
      >
        {!win.fullscreen && (
          <div
            className="win-title"
            onPointerDown={onDown('move')}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onDoubleClick={() => toggleMaximize(id)}
          >
            <AppTile app={app} size={22} style={{ borderRadius: 6 }} />
            <div className="win-title-text">{win.title}</div>
            <div className="win-ctrls" onPointerDown={(e) => e.stopPropagation()}>
              <button className="win-ctrl" title="Minimieren" aria-label="Minimieren" onClick={() => minimizeWindow(id)}>
                <Icon name="minus" size={16} />
              </button>
              {!compact && (
                <button className="win-ctrl" title={win.maximized ? 'Wiederherstellen' : 'Maximieren'} aria-label="Maximieren" onClick={() => toggleMaximize(id)}>
                  <Icon name={win.maximized ? 'restore' : 'maximize'} size={15} />
                </button>
              )}
              <button className="win-ctrl" title="Vollbild" aria-label="Vollbild" onClick={() => void setFullscreen(id, true)}>
                <Icon name="fullscreen" size={15} />
              </button>
              <button className="win-ctrl close" title="Schliessen" aria-label="Schliessen" onClick={() => void closeWindow(id)}>
                <Icon name="close" size={16} />
              </button>
            </div>
          </div>
        )}
        {win.fullscreen && (
          <button
            className="ui-btn sm"
            style={{ position: 'absolute', top: 10, right: 10, zIndex: 50, opacity: 0.75 }}
            onClick={() => void setFullscreen(id, false)}
            title="Vollbild beenden"
          >
            <Icon name="exitFullscreen" size={14} /> Vollbild beenden
          </button>
        )}
        <div className="win-body">
          <AppContent appId={win.appId} winId={id} args={win.args} rev={win.argsRev} />
        </div>
        {!isMax &&
          !win.fullscreen &&
          EDGES.map((edge) => (
            <div key={edge} className={`win-rz ${edge}`} onPointerDown={onDown(edge)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
          ))}
      </div>
    </>
  );
}
