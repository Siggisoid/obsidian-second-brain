// Global hand cursor. Draws a cursor per hand and translates pinch gestures
// into pointer and mouse events, so every app can be used by hand without
// special code. Inside windows of apps with handMode "raw", no events are
// synthesised (those apps read hand frames themselves).
import { useEffect, useRef } from 'react';
import { useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { getHandVideo, handStatus, subscribeHands } from './service';
import { LM } from './gestures';
import type { HandFrame, HandState } from './types';

const POINTER_ID = 9001;
const CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function targetAt(x: number, y: number): Element | null {
  return document.elementFromPoint(x, y);
}

function isRawZone(el: Element | null): boolean {
  return !!el?.closest('[data-hand-mode="raw"]');
}

function fire(el: Element, type: string, x: number, y: number, buttons: number) {
  const init: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    screenX: x,
    screenY: y,
    pointerId: POINTER_ID,
    pointerType: 'touch',
    isPrimary: true,
    button: type.endsWith('move') ? -1 : 0,
    buttons,
    pressure: buttons ? 0.6 : 0,
    view: window,
  };
  if (type.startsWith('pointer')) el.dispatchEvent(new PointerEvent(type, init));
  else el.dispatchEvent(new MouseEvent(type, init));
}

interface PressState {
  target: Element;
  x0: number;
  y0: number;
  t0: number;
  moved: boolean;
}

export function HandCursor() {
  const layer = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const showCursor = useSettings((s) => s.hand.cursor);
  const showPreview = useSettings((s) => s.hand.showPreview);
  const status = useStore(handStatus, (s) => ({ state: s.state, paused: s.controlPaused, hidden: s.cursorHidden }));

  useEffect(() => {
    if (status.state !== 'running') return;
    const press = new Map<string, PressState>();
    const lastHover = new Map<string, number>();
    const scroll = new Map<string, { y: number; target: Element }>();
    let previewTick = 0;

    const handle = (f: HandFrame) => {
      const el = layer.current;
      if (!el) return;
      const st = handStatus.get();
      const cursors = el.querySelectorAll<HTMLDivElement>('.hand-cur');
      cursors.forEach((c, i) => {
        const h = f.hands[i];
        if (!h || st.cursorHidden || !showCursor) {
          c.style.opacity = '0';
          return;
        }
        c.style.opacity = st.controlPaused ? '0.35' : '1';
        c.style.transform = `translate(${h.screen.x}px, ${h.screen.y}px)`;
        c.dataset.gesture = h.gesture;
        c.dataset.hand = h.id;
        c.style.setProperty('--p', String(h.pinch.strength));
      });
      if (!st.controlPaused) for (const h of f.hands.slice(0, 2)) emulate(h);
      // Release presses of hands that disappeared.
      for (const [id, p] of press) {
        if (!f.hands.some((h) => h.id === id)) {
          fire(p.target, 'pointerup', p.x0, p.y0, 0);
          fire(p.target, 'mouseup', p.x0, p.y0, 0);
          press.delete(id);
        }
      }
      if (showPreview) drawPreview(f);
    };

    const emulate = (h: HandState) => {
      const { x, y } = h.screen;
      const p = press.get(h.id);
      if (h.pinch.active && !p) {
        const target = targetAt(x, y);
        if (!target || isRawZone(target)) return;
        press.set(h.id, { target, x0: x, y0: y, t0: performance.now(), moved: false });
        fire(target, 'pointerdown', x, y, 1);
        fire(target, 'mousedown', x, y, 1);
        if (target instanceof HTMLElement && (target.matches('input, textarea, [contenteditable="true"]') || target.tabIndex >= 0)) target.focus();
        return;
      }
      if (h.pinch.active && p) {
        if (Math.hypot(x - p.x0, y - p.y0) > 8) p.moved = true;
        fire(p.target, 'pointermove', x, y, 1);
        fire(p.target, 'mousemove', x, y, 1);
        return;
      }
      if (!h.pinch.active && p) {
        press.delete(h.id);
        fire(p.target, 'pointerup', x, y, 0);
        fire(p.target, 'mouseup', x, y, 0);
        const over = targetAt(x, y);
        if (!p.moved || (over && p.target.contains(over))) {
          if (!p.moved || performance.now() - p.t0 < 350) {
            fire(p.target, 'click', p.x0, p.y0, 0);
          }
        }
        return;
      }
      // Fist + vertical movement scrolls the element under the cursor.
      if (h.gesture === 'fist') {
        const s = scroll.get(h.id);
        const target = s?.target ?? targetAt(x, y);
        if (target && !isRawZone(target)) {
          if (s) {
            const dy = y - s.y;
            if (Math.abs(dy) > 2) target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: -dy * 2.2 }));
            let sc: Element | null = target;
            while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
            if (sc) sc.scrollTop -= dy * 2.2;
          }
          scroll.set(h.id, { y, target });
        }
        return;
      }
      scroll.delete(h.id);
      // Hover: a throttled pointermove so hover-driven UI (dock) reacts.
      const now = performance.now();
      if (now - (lastHover.get(h.id) ?? 0) > 50) {
        lastHover.set(h.id, now);
        const target = targetAt(x, y);
        if (target && !isRawZone(target)) fire(target, 'pointermove', x, y, 0);
      }
    };

    const drawPreview = (f: HandFrame) => {
      const cv = preview.current;
      const v = getHandVideo();
      if (!cv || !v || v.readyState < 2) return;
      if (++previewTick % 2) return;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const W = cv.width;
      const H = cv.height;
      ctx.save();
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
      ctx.globalAlpha = 0.85;
      ctx.drawImage(v, 0, 0, W, H);
      ctx.restore();
      for (const h of f.hands) {
        ctx.strokeStyle = h.id === 'R' ? '#6fa6ff' : '#c08bff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [a, b] of CONNECTIONS) {
          ctx.moveTo(h.landmarks[a].x * W, h.landmarks[a].y * H);
          ctx.lineTo(h.landmarks[b].x * W, h.landmarks[b].y * H);
        }
        ctx.stroke();
        ctx.fillStyle = h.pinch.active ? '#34d399' : '#fff';
        for (const k of [LM.THUMB_TIP, LM.INDEX_TIP]) {
          ctx.beginPath();
          ctx.arc(h.landmarks[k].x * W, h.landmarks[k].y * H, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const off = subscribeHands(handle);
    return () => {
      off();
      for (const [, p] of press) {
        fire(p.target, 'pointerup', p.x0, p.y0, 0);
        fire(p.target, 'mouseup', p.x0, p.y0, 0);
      }
    };
  }, [status.state, showCursor, showPreview]);

  if (status.state !== 'running') return null;
  return (
    <>
      <div ref={layer} className="hand-layer" aria-hidden>
        <div className="hand-cur">
          <span className="ring" />
          <span className="dot" />
        </div>
        <div className="hand-cur">
          <span className="ring" />
          <span className="dot" />
        </div>
      </div>
      {showPreview && (
        <div className="hand-preview">
          <canvas ref={preview} width={192} height={144} />
          <span>{status.paused ? 'Pausiert: 2 offene Haende halten' : 'Pinch = Klick, Faust = Scrollen'}</span>
        </div>
      )}
    </>
  );
}
