// On-screen keyboard logic for hands-only use: German QWERTZ layouts, the
// shift state machine and text insertion into the focused field. The view is
// src/shell/HandKeyboard.tsx; everything here is plain DOM so it can be tested.
import { createStore } from '../../core/store';

export type KeyKind = 'char' | 'shift' | 'back' | 'enter' | 'space' | 'left' | 'right' | 'layer' | 'esc' | 'close';

export interface KeySpec {
  kind: KeyKind;
  /** Character for 'char' keys (lower case / unshifted). */
  value?: string;
  /** Relative width, 1 = one letter key. */
  w?: number;
}

export type KeyLayer = 'letters' | 'symbols';

const c = (value: string): KeySpec => ({ kind: 'char', value });
const chars = (s: string) => [...s].map(c);

export const LAYOUTS: Record<KeyLayer, KeySpec[][]> = {
  letters: [
    chars('1234567890ß'),
    chars('qwertzuiopü'),
    chars('asdfghjklöä'),
    [{ kind: 'shift', w: 1.5 }, ...chars('yxcvbnm,.-'), { kind: 'back', w: 1.5 }],
    [{ kind: 'layer', w: 1.5 }, { kind: 'esc' }, { kind: 'left' }, { kind: 'space', w: 4.5 }, { kind: 'right' }, { kind: 'enter', w: 2 }, { kind: 'close' }],
  ],
  symbols: [
    chars('1234567890'),
    chars('!"§$%&/()='),
    chars("?@#+*'€:;_"),
    [...chars('<>[]{}\\|~^'), { kind: 'back', w: 1.5 }],
    [{ kind: 'layer', w: 1.5 }, { kind: 'esc' }, { kind: 'left' }, { kind: 'space', w: 4.5 }, { kind: 'right' }, { kind: 'enter', w: 2 }, { kind: 'close' }],
  ],
};

/** What Shift produces on a German keyboard for the non-letter keys of the letters layer. */
const SHIFTED: Record<string, string> = {
  '1': '!',
  '2': '"',
  '3': '§',
  '4': '$',
  '5': '%',
  '6': '&',
  '7': '/',
  '8': '(',
  '9': ')',
  '0': '=',
  'ß': '?',
  ',': ';',
  '.': ':',
  '-': '_',
};

export type ShiftState = 'off' | 'once' | 'lock';

/** The character a key types under the given shift state. */
export function keyOutput(value: string, shift: ShiftState, layer: KeyLayer): string {
  if (layer !== 'letters' || shift === 'off') return value;
  if (value in SHIFTED) return SHIFTED[value];
  return value.toLocaleUpperCase('de-DE');
}

/** Shift cycles off, once (next character), lock (caps), off. */
export function nextShift(s: ShiftState): ShiftState {
  return s === 'off' ? 'once' : s === 'once' ? 'lock' : 'off';
}

/** After a character, a one-shot shift falls back to off. */
export function shiftAfterChar(s: ShiftState): ShiftState {
  return s === 'once' ? 'off' : s;
}

export const keyboardStore = createStore<{
  open: boolean;
  /** Opened by focus on a field (closes with it) or by hand/button (stays). */
  reason: 'auto' | 'manual';
  layer: KeyLayer;
  shift: ShiftState;
}>({ open: false, reason: 'manual', layer: 'letters', shift: 'off' });

export function openKeyboard(reason: 'auto' | 'manual' = 'manual') {
  keyboardStore.set({ open: true, reason });
}

export function closeKeyboard() {
  keyboardStore.set({ open: false, shift: 'off', layer: 'letters' });
}

export function toggleKeyboard() {
  if (keyboardStore.get().open) closeKeyboard();
  else openKeyboard('manual');
}

// ------------------------------------------------------------ editable fields

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', '']);

export type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

/** True for elements that accept typed text (not checkboxes, sliders, buttons). */
export function isEditable(el: Element | null | undefined): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.type) && !el.disabled && !el.readOnly;
  // jsdom has no isContentEditable; browsers always do.
  return el.isContentEditable ?? el.closest('[contenteditable="true"]') !== null;
}

let lastEditable: Editable | null = null;
let lastHandAction = 0;

/** HandCursor calls this on every pinch and held gesture. */
export function markHandAction() {
  lastHandAction = performance.now();
}

/** Was the last hand action recent enough to count as the cause of a focus change? */
export function handActedRecently(ms = 1200) {
  return performance.now() - lastHandAction < ms;
}

/** The field the keyboard types into: the focused one, else the last focused one still on screen. */
export function keyboardTarget(): Editable | null {
  const a = document.activeElement;
  if (isEditable(a)) return a as Editable;
  if (lastEditable && lastEditable.isConnected && isEditable(lastEditable)) return lastEditable;
  return null;
}

/**
 * Track focused fields. onFocusField runs when a field gains focus, so the
 * keyboard can open itself. Returns an uninstall function.
 */
export function trackEditables(onFocusField: (el: Editable) => void): () => void {
  const onIn = (e: FocusEvent) => {
    const t = e.target as Element | null;
    if (isEditable(t)) {
      lastEditable = t as Editable;
      onFocusField(t as Editable);
    }
  };
  document.addEventListener('focusin', onIn, true);
  return () => document.removeEventListener('focusin', onIn, true);
}

function ensureFocus(el: Editable) {
  if (document.activeElement !== el) el.focus({ preventScroll: true });
}

/** Set a value so React and other frameworks notice it (bypasses React's value tracker). */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function selection(el: HTMLInputElement | HTMLTextAreaElement): [number, number] | null {
  try {
    const s = el.selectionStart;
    const e = el.selectionEnd;
    return s == null || e == null ? null : [s, e];
  } catch {
    return null; // number inputs have no selection API
  }
}

function setCaret(el: HTMLInputElement | HTMLTextAreaElement, pos: number) {
  try {
    el.setSelectionRange(pos, pos);
  } catch {
    /* no selection API */
  }
}

function fireInput(el: Element, inputType: string, data: string | null) {
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data }));
}

function execCommand(cmd: string, value?: string): boolean {
  try {
    return typeof document.execCommand === 'function' && document.execCommand(cmd, false, value);
  } catch {
    return false;
  }
}

/** Type text at the caret, replacing the selection. Uses the browser's editing command when available (undo works). */
export function insertText(el: Editable, text: string) {
  ensureFocus(el);
  if (execCommand('insertText', text)) return;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const v = el.value;
    const sel = selection(el) ?? [v.length, v.length];
    let next = v.slice(0, sel[0]) + text + v.slice(sel[1]);
    if (el.maxLength > 0 && next.length > el.maxLength) next = next.slice(0, el.maxLength);
    setNativeValue(el, next);
    setCaret(el, Math.min(sel[0] + text.length, next.length));
    fireInput(el, 'insertText', text);
    return;
  }
  const s = window.getSelection();
  if (!s || !s.rangeCount) return;
  const r = s.getRangeAt(0);
  r.deleteContents();
  const node = document.createTextNode(text);
  r.insertNode(node);
  r.setStartAfter(node);
  r.collapse(true);
  s.removeAllRanges();
  s.addRange(r);
  fireInput(el, 'insertText', text);
}

/** Delete the selection or the character before the caret. */
export function deleteBackward(el: Editable) {
  ensureFocus(el);
  if (execCommand('delete')) return;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const v = el.value;
    const sel = selection(el) ?? [v.length, v.length];
    if (sel[0] === sel[1] && sel[0] === 0) return;
    // Remove a whole surrogate pair (emoji) instead of half of it.
    const from = sel[0] !== sel[1] ? sel[0] : sel[0] - ([...v.slice(0, sel[0])].pop()?.length ?? 1);
    const next = v.slice(0, from) + v.slice(sel[1]);
    setNativeValue(el, next);
    setCaret(el, from);
    fireInput(el, 'deleteContentBackward', null);
    return;
  }
  const s = window.getSelection();
  if (s && 'modify' in s) {
    if (s.isCollapsed) (s as Selection & { modify: (a: string, d: string, g: string) => void }).modify('extend', 'backward', 'character');
    s.getRangeAt(0).deleteContents();
    fireInput(el, 'deleteContentBackward', null);
  }
}

/** Move the caret one character left or right. */
export function moveCaret(el: Editable, dir: -1 | 1) {
  ensureFocus(el);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const sel = selection(el);
    if (!sel) return;
    const pos = sel[0] !== sel[1] ? (dir < 0 ? sel[0] : sel[1]) : Math.max(0, Math.min(el.value.length, sel[0] + dir));
    setCaret(el, pos);
    return;
  }
  const s = window.getSelection();
  if (s && 'modify' in s) (s as Selection & { modify: (a: string, d: string, g: string) => void }).modify('move', dir < 0 ? 'backward' : 'forward', 'character');
}

function keyEvent(el: Element, key: string, code: string): boolean {
  const init: KeyboardEventInit = { key, code, bubbles: true, cancelable: true, composed: true };
  const ok = el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return ok;
}

/**
 * Enter: apps see a real keydown first (chat inputs send, the launcher runs
 * the selection). If nobody handled it, a textarea or editor gets a line break
 * and a form field submits its form.
 */
export function pressEnter(el: Editable) {
  ensureFocus(el);
  if (!keyEvent(el, 'Enter', 'Enter')) return;
  if (el instanceof HTMLTextAreaElement) {
    insertText(el, '\n');
    return;
  }
  if (el instanceof HTMLInputElement) {
    el.form?.requestSubmit();
    return;
  }
  if (!execCommand('insertLineBreak')) insertText(el, '\n');
}

/** Escape as a key press on the field (closes the launcher, dialogs and menus). */
export function pressEscape(el: Element | null) {
  keyEvent(el ?? document.body, 'Escape', 'Escape');
}
