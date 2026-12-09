// Global hand cursor. Draws a cursor per hand and translates hand gestures
// into pointer, mouse and keyboard-free input, so every app can be used by
// hand alone without special code:
//   pinch (thumb + index)   click, hold to drag; two quick pinches double-click
//   thumb + middle finger   right click (context menu)
//   fist + move             scroll
//   held victory / thumbs up  shortcuts (search, on-screen keyboard)
// Sliders, select lists, colour and date fields get hand-friendly handling
// because browsers ignore synthetic events for their native popups. Inside
// windows of apps with handMode "raw", no events are synthesised (those apps
// read hand frames themselves).
import { useEffect, useRef } from 'react';
import { getSettings, useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { assistTarget, controlOf, pickerKind, rangeValueAt } from './assist';
import { LM } from './gestures';
import { GestureHolds, type HoldProgress } from './holds';
import { isEditable, markHandAction, setNativeValue } from './keyboard';
import { openPickerFor } from './picker';
import { getHandVideo, handStatus, subscribeHands } from './service';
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

interface FireExtra {
  button?: number;
  detail?: number;
  relatedTarget?: Element | null;
}

function fire(el: Element, type: string, x: number, y: number, buttons: number, extra: FireExtra = {}) {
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
    button: extra.button ?? (/move|over|out/.test(type) ? -1 : 0),
    buttons,
    pressure: buttons ? 0.6 : 0,
    detail: extra.detail ?? (type === 'click' ? 1 : 0),
    relatedTarget: extra.relatedTarget ?? null,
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
  /** Offset from the raw hand point to the (snapped) press point, kept while dragging. */
  dx: number;
  dy: number;
  /** Native slider under the pinch: driven directly. */
  range: HTMLInputElement | null;
}

function setRange(el: HTMLInputElement, clientX: number) {
  const v = rangeValueAt(el, el.getBoundingClientRect(), clientX);
  if (v === el.value) return;
  setNativeValue(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Focus what a pinch lands on, like a real click would (the on-screen keyboard keeps focus in its field). */
function focusLikeClick(target: Element, x: number, y: number) {
  if (target.closest('[data-keep-focus]')) return;
  const editor = target.closest('[contenteditable="true"]');
  if (editor instanceof HTMLElement) {
    editor.focus({ preventScroll: true });
    const r = document.caretRangeFromPoint?.(x, y);
    const sel = window.getSelection();
    if (r && sel && editor.contains(r.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return;
  }
  if (!(target instanceof HTMLElement)) return;
  if (isEditable(target)) {
    const was = document.activeElement === target;
    target.focus({ preventScroll: true });
    // A hand cannot aim at a character: put the caret at the end of the text.
    if (!was && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      try {
        target.setSelectionRange(target.value.length, target.value.length);
      } catch {
        /* no selection API (number input) */
      }
    }
    return;
  }
  if (target.tabIndex >= 0) target.focus({ preventScroll: true });
}

const HIGHLIGHT_MAX_AREA = 0.2;

export function HandCursor({ onHold }: { onHold?: (action: string) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const showCursor = useSettings((s) => s.hand.cursor);
  const showPreview = useSettings((s) => s.hand.showPreview);
  const status = useStore(handStatus, (s) => ({ state: s.state, paused: s.controlPaused, hidden: s.cursorHidden }));

  const onHoldRef = useRef(onHold);
  onHoldRef.current = onHold;

  useEffect(() => {
    if (status.state !== 'running') return;
    const press = new Map<string, PressState>();
    const lastHover = new Map<string, number>();
    const scroll = new Map<string, { y: number; target: Element }>();
    const lastClick = new Map<string, { t: number; x: number; y: number; target: Element }>();
    const over = new Map<string, Element>();
    const highlight = new Map<string, Element>();
    const pinch2 = new Map<string, boolean>();
    const holdState = new Map<string, HoldProgress | null>();
    const holds = new GestureHolds();
    let previewTick = 0;

    const setHighlight = (id: string, el: Element | null) => {
      const prev = highlight.get(id);
      if (prev === el) return;
      if (prev && ![...highlight.entries()].some(([k, v]) => k !== id && v === prev)) prev.classList.remove('hand-hover');
      if (el) {
        highlight.set(id, el);
        el.classList.add('hand-hover');
      } else highlight.delete(id);
    };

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
        const hold = holdState.get(h.id);
        c.style.setProperty('--hold', String(hold?.progress ?? 0));
        c.dataset.hold = hold && hold.progress > 0.15 ? hold.label : '';
      });
      if (!st.controlPaused) for (const h of f.hands.slice(0, 2)) emulate(h);
      // Release presses and highlights of hands that disappeared.
      for (const [id, p] of press) {
        if (!f.hands.some((h) => h.id === id)) {
          release(p);
          press.delete(id);
        }
      }
      for (const id of [...highlight.keys()]) if (st.controlPaused || !f.hands.some((h) => h.id === id)) setHighlight(id, null);
      for (const id of [...holdState.keys()]) {
        if (!f.hands.some((h) => h.id === id)) {
          holdState.delete(id);
          holds.reset(id);
        }
      }
      if (showPreview) drawPreview(f);
    };

    const release = (p: PressState) => {
      fire(p.target, 'pointerup', p.x0, p.y0, 0);
      fire(p.target, 'mouseup', p.x0, p.y0, 0);
      if (p.range) p.range.dispatchEvent(new Event('change', { bubbles: true }));
    };

    /** Where a hand points, with target assist when enabled. */
    const resolve = (x: number, y: number) => {
      if (getSettings().hand.assist) return assistTarget(x, y, targetAt);
      const el = targetAt(x, y);
      return el ? { el, control: controlOf(el), x, y, snapped: false } : null;
    };

    const runHolds = (h: HandState, now: number) => {
      const s = getSettings().hand;
      const under = targetAt(h.screen.x, h.screen.y);
      if (!s.shortcuts || h.pinch.active || press.has(h.id) || isRawZone(under) || under?.closest('[data-hand-holds="off"]')) {
        holds.reset(h.id);
        holdState.set(h.id, null);
        return;
      }
      const r = holds.update(h.id, h.gesture, now);
      holdState.set(h.id, r.progress);
      if (r.fire) {
        markHandAction();
        onHoldRef.current?.(r.fire);
      }
    };

    const emulate = (h: HandState) => {
      const { x, y } = h.screen;
      const now = performance.now();
      const p = press.get(h.id);
      runHolds(h, now);

      // Thumb on the middle finger: right click, once per touch.
      const was2 = pinch2.get(h.id) ?? false;
      pinch2.set(h.id, h.pinch2);
      if (h.pinch2 && !was2 && !p && !h.pinch.active) {
        const hit = resolve(x, y);
        if (hit && !isRawZone(hit.el)) {
          markHandAction();
          fire(hit.el, 'pointerdown', hit.x, hit.y, 2, { button: 2 });
          fire(hit.el, 'mousedown', hit.x, hit.y, 2, { button: 2 });
          fire(hit.el, 'pointerup', hit.x, hit.y, 0, { button: 2 });
          fire(hit.el, 'mouseup', hit.x, hit.y, 0, { button: 2 });
          fire(hit.el, 'contextmenu', hit.x, hit.y, 0, { button: 2 });
        }
        return;
      }

      if (h.pinch.active && !p) {
        const hit = resolve(x, y);
        if (!hit || isRawZone(hit.el)) return;
        const target = hit.el;
        markHandAction();
        setHighlight(h.id, null);
        const range = target instanceof HTMLInputElement && target.type === 'range' && !target.disabled ? target : null;
        press.set(h.id, { target, x0: hit.x, y0: hit.y, t0: now, moved: false, dx: hit.x - x, dy: hit.y - y, range });
        fire(target, 'pointerdown', hit.x, hit.y, 1);
        fire(target, 'mousedown', hit.x, hit.y, 1);
        focusLikeClick(target, hit.x, hit.y);
        if (range) setRange(range, hit.x);
        return;
      }
      if (h.pinch.active && p) {
        const px = x + p.dx;
        const py = y + p.dy;
        if (Math.hypot(px - p.x0, py - p.y0) > 8) p.moved = true;
        fire(p.target, 'pointermove', px, py, 1);
        fire(p.target, 'mousemove', px, py, 1);
        if (p.range) setRange(p.range, px);
        return;
      }
      if (!h.pinch.active && p) {
        press.delete(h.id);
        const px = x + p.dx;
        const py = y + p.dy;
        fire(p.target, 'pointerup', px, py, 0);
        fire(p.target, 'mouseup', px, py, 0);
        if (p.range) {
          p.range.dispatchEvent(new Event('change', { bubbles: true }));
          return;
        }
        const overEl = targetAt(px, py);
        if (!p.moved || (overEl && p.target.contains(overEl))) {
          if (!p.moved || now - p.t0 < 350) {
            const prev = lastClick.get(h.id);
            const dbl = !!prev && prev.target === p.target && now - prev.t < 500 && Math.hypot(prev.x - p.x0, prev.y - p.y0) < 30;
            fire(p.target, 'click', p.x0, p.y0, 0, { detail: dbl ? 2 : 1 });
            if (dbl) {
              fire(p.target, 'dblclick', p.x0, p.y0, 0, { detail: 2 });
              lastClick.delete(h.id);
            } else lastClick.set(h.id, { t: now, x: p.x0, y: p.y0, target: p.target });
            // Native select lists, colour and date fields: open the hand picker.
            const ctl = p.target.closest('select, input');
            if (ctl && pickerKind(ctl)) openPickerFor(ctl);
          }
        }
        return;
      }
      // Fist + vertical movement scrolls the element under the cursor.
      if (h.gesture === 'fist') {
        setHighlight(h.id, null);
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
      // Hover: a throttled pointermove so hover-driven UI (dock) reacts, plus
      // over/out events when the element under the hand changes (menus,
      // tooltips) and the highlight of what a pinch would click.
      if (now - (lastHover.get(h.id) ?? 0) > 50) {
        lastHover.set(h.id, now);
        const target = targetAt(x, y);
        if (!target || isRawZone(target)) {
          setHighlight(h.id, null);
          return;
        }
        fire(target, 'pointermove', x, y, 0);
        const prev = over.get(h.id);
        if (prev !== target) {
          if (prev?.isConnected) {
            fire(prev, 'pointerout', x, y, 0, { relatedTarget: target });
            fire(prev, 'mouseout', x, y, 0, { relatedTarget: target });
          }
          fire(target, 'pointerover', x, y, 0, { relatedTarget: prev ?? null });
          fire(target, 'mouseover', x, y, 0, { relatedTarget: prev ?? null });
          over.set(h.id, target);
        }
        if (getSettings().hand.assist) {
          const hit = assistTarget(x, y, targetAt);
          const c = hit?.control;
          const r = c?.getBoundingClientRect();
          const small = !!r && r.width * r.height < window.innerWidth * window.innerHeight * HIGHLIGHT_MAX_AREA;
          setHighlight(h.id, c && small && !c.closest('[data-hand-surface]') ? c : null);
        } else setHighlight(h.id, null);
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
      for (const [, p] of press) release(p);
      for (const id of [...highlight.keys()]) setHighlight(id, null);
    };
  }, [status.state, showCursor, showPreview]);

  if (status.state !== 'running') return null;
  return (
    <>
      <div ref={layer} className="hand-layer" aria-hidden>
        <div className="hand-cur">
          <span className="hold" />
          <span className="ring" />
          <span className="dot" />
        </div>
        <div className="hand-cur">
          <span className="hold" />
          <span className="ring" />
          <span className="dot" />
        </div>
      </div>
      {showPreview && (
        <div className="hand-preview">
          <canvas ref={preview} width={192} height={144} />
          <span>{status.paused ? 'Pausiert: 2 offene Hände halten' : 'Pinch: Klick. Daumen an Mittelfinger: Rechtsklick. Faust: Scrollen. Victory halten: Suche. Daumen hoch halten: Tastatur.'}</span>
        </div>
      )}
    </>
  );
}
