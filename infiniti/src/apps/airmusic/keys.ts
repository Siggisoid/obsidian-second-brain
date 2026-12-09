// Computer keyboard as an instrument. Uses physical key codes, so the layout
// works on QWERTZ, QWERTY and AZERTY; labels follow the real layout where the
// browser reports it (Keyboard Map API), otherwise German QWERTZ.
import { useEffect, useRef, useState } from 'react';

/** Two rows of piano keys, offsets in semitones from the lowest C. */
export const PIANO_KEYS: { code: string; offset: number }[] = [
  ['KeyZ', 0], ['KeyS', 1], ['KeyX', 2], ['KeyD', 3], ['KeyC', 4], ['KeyV', 5], ['KeyG', 6], ['KeyB', 7], ['KeyH', 8], ['KeyN', 9], ['KeyJ', 10], ['KeyM', 11],
  ['Comma', 12], ['KeyL', 13], ['Period', 14], ['Semicolon', 15], ['Slash', 16],
  ['KeyQ', 12], ['Digit2', 13], ['KeyW', 14], ['Digit3', 15], ['KeyE', 16], ['KeyR', 17], ['Digit5', 18], ['KeyT', 19], ['Digit6', 20], ['KeyY', 21], ['Digit7', 22], ['KeyU', 23],
  ['KeyI', 24], ['Digit9', 25], ['KeyO', 26], ['Digit0', 27], ['KeyP', 28],
].map(([code, offset]) => ({ code: code as string, offset: offset as number }));

export const DRUM_KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'];
export const STRING_KEYS = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY'];
export const CHORD_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];

const QWERTZ: Record<string, string> = {
  KeyZ: 'Y',
  KeyY: 'Z',
  Semicolon: 'Ö',
  Slash: '-',
  Comma: ',',
  Period: '.',
  Quote: 'Ä',
  BracketLeft: 'Ü',
};

let layout: Map<string, string> | null = null;
let layoutP: Promise<void> | null = null;

function loadLayout(): Promise<void> {
  if (!layoutP) {
    const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
    layoutP = kb?.getLayoutMap
      ? kb
          .getLayoutMap()
          .then((m) => {
            layout = m;
          })
          .catch(() => undefined)
      : Promise.resolve();
  }
  return layoutP;
}

export function keyLabel(code: string): string {
  const l = layout?.get(code);
  if (l) return l.toUpperCase();
  if (QWERTZ[code]) return QWERTZ[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

/** Re-render once the real keyboard layout is known. */
export function useKeyLabels(): (code: string) => string {
  const [, set] = useState(0);
  useEffect(() => {
    let alive = true;
    void loadLayout().then(() => alive && set(1));
    return () => {
      alive = false;
    };
  }, []);
  return keyLabel;
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

/**
 * Key down/up for instrument playing while `active` (the window is focused).
 * Repeats are ignored; all keys are released when focus is lost.
 */
export function useComputerKeys(active: boolean, onDown: (code: string, e: KeyboardEvent) => boolean | void, onUp: (code: string) => void) {
  const down = useRef(new Set<string>());
  const cb = useRef({ onDown, onUp });
  cb.current = { onDown, onUp };
  useEffect(() => {
    if (!active) return;
    const releaseAll = () => {
      for (const c of down.current) cb.current.onUp(c);
      down.current.clear();
    };
    const kd = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.repeat) {
        if (down.current.has(e.code)) e.preventDefault();
        return;
      }
      const handled = cb.current.onDown(e.code, e);
      if (handled) {
        e.preventDefault();
        down.current.add(e.code);
      }
    };
    const ku = (e: KeyboardEvent) => {
      if (!down.current.has(e.code)) return;
      down.current.delete(e.code);
      cb.current.onUp(e.code);
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  }, [active]);
}
