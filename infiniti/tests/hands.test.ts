// Hands-only control: held gestures, on-screen keyboard logic, target assist
// and the helpers that let a hand operate native controls.
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistTarget, controlOf, pickerKind, rangeValueAt } from '../src/input/hands/assist';
import { GestureHolds } from '../src/input/hands/holds';
import { deleteBackward, insertText, isEditable, keyOutput, moveCaret, nextShift, pressEnter, pressEscape, shiftAfterChar, LAYOUTS } from '../src/input/hands/keyboard';
import { commitValue, monthGrid } from '../src/input/hands/picker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('held gestures', () => {
  it('fires once after the hold time and not again while held', () => {
    const h = new GestureHolds([{ gesture: 'victory', ms: 800, action: 'launcher', label: 'Suche' }], 900, 150);
    expect(h.update('R', 'victory', 0).fire).toBeNull();
    const mid = h.update('R', 'victory', 400);
    expect(mid.fire).toBeNull();
    expect(mid.progress?.progress).toBeCloseTo(0.5);
    expect(h.update('R', 'victory', 800).fire).toBe('launcher');
    expect(h.update('R', 'victory', 1600).fire).toBeNull();
    expect(h.update('R', 'victory', 3000).fire).toBeNull();
  });

  it('tolerates short tracking dropouts but restarts after a real break', () => {
    const h = new GestureHolds([{ gesture: 'thumbsUp', ms: 800, action: 'keyboard', label: 'Tastatur' }], 0, 150);
    h.update('R', 'thumbsUp', 0);
    h.update('R', 'none', 300); // 100 ms flicker
    h.update('R', 'thumbsUp', 400);
    expect(h.update('R', 'thumbsUp', 800).fire).toBe('keyboard');
    // Leave the gesture for long enough, then hold again: fires again.
    h.update('R', 'open', 900);
    h.update('R', 'open', 1200);
    h.update('R', 'thumbsUp', 1300);
    expect(h.update('R', 'thumbsUp', 1900).fire).toBeNull();
    expect(h.update('R', 'thumbsUp', 2100).fire).toBe('keyboard');
  });

  it('applies a cooldown across hands and forgets a reset hand', () => {
    const h = new GestureHolds([{ gesture: 'victory', ms: 500, action: 'launcher', label: 'Suche' }], 1000, 100);
    h.update('L', 'victory', 0);
    h.update('R', 'victory', 0);
    expect(h.update('L', 'victory', 500).fire).toBe('launcher');
    expect(h.update('R', 'victory', 600).fire).toBeNull(); // cooldown until 1500
    expect(h.update('R', 'victory', 1500).fire).toBe('launcher');
    h.update('L', 'open', 2000);
    h.update('L', 'victory', 2200);
    h.reset('L');
    expect(h.update('L', 'victory', 2600).fire).toBeNull(); // restarted at 2600
    expect(h.update('L', 'victory', 3100).fire).toBe('launcher');
  });

  it('ignores gestures without a rule', () => {
    const h = new GestureHolds();
    expect(h.update('R', 'fist', 0)).toEqual({ fire: null, progress: null });
    expect(h.update('R', 'fist', 5000)).toEqual({ fire: null, progress: null });
  });
});

describe('on-screen keyboard', () => {
  it('has German QWERTZ rows with umlauts and sharp s', () => {
    const chars = LAYOUTS.letters.flat().map((k) => k.value ?? '').join('');
    for (const c of 'qwertzuiopüasdfghjklöäyxcvbnmß') expect(chars).toContain(c);
    expect(LAYOUTS.letters[1][5].value).toBe('z');
    for (const layer of Object.values(LAYOUTS)) {
      const kinds = layer.flat().map((k) => k.kind);
      for (const k of ['back', 'enter', 'space', 'left', 'right', 'layer', 'esc', 'close']) expect(kinds).toContain(k);
    }
  });

  it('maps shift like a German keyboard', () => {
    expect(keyOutput('a', 'off', 'letters')).toBe('a');
    expect(keyOutput('a', 'once', 'letters')).toBe('A');
    expect(keyOutput('ü', 'lock', 'letters')).toBe('Ü');
    expect(keyOutput('ß', 'once', 'letters')).toBe('?');
    expect(keyOutput('7', 'once', 'letters')).toBe('/');
    expect(keyOutput('-', 'once', 'letters')).toBe('_');
    expect(keyOutput('@', 'once', 'symbols')).toBe('@');
    expect(nextShift('off')).toBe('once');
    expect(nextShift('once')).toBe('lock');
    expect(nextShift('lock')).toBe('off');
    expect(shiftAfterChar('once')).toBe('off');
    expect(shiftAfterChar('lock')).toBe('lock');
  });

  it('knows which elements take text', () => {
    document.body.innerHTML = `<input id="t"><input id="c" type="checkbox"><input id="r" type="range"><input id="ro" readonly><textarea id="a"></textarea><div id="e" contenteditable="true"></div><button id="b">x</button>`;
    const $ = (id: string) => document.getElementById(id);
    expect(isEditable($('t'))).toBe(true);
    expect(isEditable($('a'))).toBe(true);
    expect(isEditable($('c'))).toBe(false);
    expect(isEditable($('r'))).toBe(false);
    expect(isEditable($('ro'))).toBe(false);
    expect(isEditable($('b'))).toBe(false);
    expect(isEditable(null)).toBe(false);
  });

  it('types at the caret, deletes whole characters and moves the caret', () => {
    document.body.innerHTML = '<input id="t" value="ab">';
    const el = document.getElementById('t') as HTMLInputElement;
    const inputs: string[] = [];
    el.addEventListener('input', (e) => inputs.push((e as InputEvent).inputType));
    el.setSelectionRange(1, 1);
    insertText(el, 'X');
    expect(el.value).toBe('aXb');
    expect(el.selectionStart).toBe(2);
    expect(document.activeElement).toBe(el);
    moveCaret(el, 1);
    expect(el.selectionStart).toBe(3);
    insertText(el, '😀');
    expect(el.value).toBe('aXb😀');
    deleteBackward(el);
    expect(el.value).toBe('aXb');
    el.setSelectionRange(0, 2);
    deleteBackward(el);
    expect(el.value).toBe('b');
    expect(inputs).toEqual(['insertText', 'insertText', 'deleteContentBackward', 'deleteContentBackward']);
  });

  it('respects maxlength', () => {
    document.body.innerHTML = '<input id="t" maxlength="3" value="ab">';
    const el = document.getElementById('t') as HTMLInputElement;
    el.setSelectionRange(2, 2);
    insertText(el, 'cde');
    expect(el.value).toBe('abc');
  });

  it('updates React controlled inputs through onChange', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const seen: string[] = [];
    function Field() {
      const [v, setV] = useState('');
      return createElement('input', {
        id: 'f',
        value: v,
        onChange: (e: { target: HTMLInputElement }) => {
          seen.push(e.target.value);
          setV(e.target.value);
        },
      });
    }
    const root = createRoot(host);
    act(() => root.render(createElement(Field)));
    const el = document.getElementById('f') as HTMLInputElement;
    act(() => insertText(el, 'Hal'));
    act(() => insertText(el, 'lo'));
    expect(el.value).toBe('Hallo');
    expect(seen).toEqual(['Hal', 'Hallo']);
    act(() => root.unmount());
  });

  it('Enter: apps handle it first, else newline in text areas and submit in forms', () => {
    document.body.innerHTML = '<form id="f"><input id="i"></form><textarea id="a"></textarea><input id="chat">';
    const form = document.getElementById('f') as HTMLFormElement;
    const submit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener('submit', submit);
    pressEnter(document.getElementById('i') as HTMLInputElement);
    expect(submit).toHaveBeenCalledTimes(1);

    const ta = document.getElementById('a') as HTMLTextAreaElement;
    ta.value = 'x';
    ta.setSelectionRange(1, 1);
    pressEnter(ta);
    expect(ta.value).toBe('x\n');

    const chat = document.getElementById('chat') as HTMLInputElement;
    const sent = vi.fn();
    chat.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sent();
      }
    });
    pressEnter(chat);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(chat.value).toBe('');
  });

  it('Escape reaches key handlers', () => {
    document.body.innerHTML = '<input id="i">';
    const keys: string[] = [];
    window.addEventListener('keydown', (e) => keys.push(e.key), { once: true });
    pressEscape(document.getElementById('i'));
    expect(keys).toEqual(['Escape']);
  });
});

describe('target assist', () => {
  function scene() {
    document.body.innerHTML = '<main id="bg"><button id="btn">OK</button><canvas id="cv"></canvas><div id="raw" data-hand-mode="raw"><button id="rb">x</button></div></main>';
    const $ = (id: string) => document.getElementById(id)!;
    return $;
  }

  it('snaps a pinch on dead background to a control within reach', () => {
    const $ = scene();
    // Button occupies x >= 112 on the row y = 100; everything else is background.
    const hit = (x: number, y: number) => (x >= 112 && Math.abs(y - 100) < 10 ? $('btn') : $('bg'));
    const r = assistTarget(100, 100, hit, () => 'default');
    expect(r?.snapped).toBe(true);
    expect(r?.el).toBe($('btn'));
    expect(r?.control).toBe($('btn'));
    expect(r!.x).toBeGreaterThanOrEqual(112);
  });

  it('never snaps away from a control, a drawing surface or into a raw zone', () => {
    const $ = scene();
    expect(assistTarget(5, 5, () => $('btn'), () => 'default')).toMatchObject({ snapped: false, control: $('btn') });
    const nearCanvas = (x: number) => (x >= 112 ? $('btn') : $('cv'));
    expect(assistTarget(100, 100, nearCanvas, () => 'default')).toMatchObject({ snapped: false, el: $('cv') });
    const crosshair = assistTarget(100, 100, (x) => (x >= 112 ? $('btn') : $('bg')), () => 'crosshair');
    expect(crosshair?.snapped).toBe(false);
    const nearRaw = assistTarget(100, 100, (x) => (x >= 112 ? $('rb') : $('bg')), () => 'default');
    expect(nearRaw).toMatchObject({ snapped: false, el: $('bg'), control: null });
  });

  it('leaves the point alone when nothing is in reach', () => {
    const $ = scene();
    const r = assistTarget(100, 100, () => $('bg'), () => 'default');
    expect(r).toMatchObject({ snapped: false, x: 100, y: 100, control: null });
    expect(assistTarget(1, 1, () => null)).toBeNull();
  });

  it('treats disabled buttons as no control', () => {
    document.body.innerHTML = '<button id="d" disabled><span id="s">x</span></button>';
    expect(controlOf(document.getElementById('s'))).toBeNull();
  });
});

describe('native controls by hand', () => {
  it('maps a pointer position to a slider value with step', () => {
    const rect = { left: 100, width: 200 };
    expect(rangeValueAt({ min: '0', max: '1', step: '0.05' }, rect, 174)).toBe('0.35');
    expect(rangeValueAt({ min: '0', max: '1', step: '0.05' }, rect, 0)).toBe('0.00');
    expect(rangeValueAt({ min: '0', max: '1', step: '0.05' }, rect, 999)).toBe('1.00');
    expect(rangeValueAt({ min: '', max: '', step: '' }, rect, 200)).toBe('50');
    expect(rangeValueAt({ min: '-12', max: '12', step: '1' }, rect, 300)).toBe('12');
    expect(Number(rangeValueAt({ min: '0', max: '2', step: 'any' }, rect, 150))).toBeCloseTo(0.5);
  });

  it('opens hand pickers only for controls whose popups need a real input', () => {
    document.body.innerHTML = '<select id="s"><option>a</option></select><select id="m" multiple></select><input id="c" type="color"><input id="d" type="date"><input id="t">';
    const $ = (id: string) => document.getElementById(id)!;
    expect(pickerKind($('s'))).toBe('select');
    expect(pickerKind($('m'))).toBeNull();
    expect(pickerKind($('c'))).toBe('color');
    expect(pickerKind($('d'))).toBe('date');
    expect(pickerKind($('t'))).toBeNull();
  });

  it('writes picked values so change handlers run', () => {
    document.body.innerHTML = '<select id="s"><option value="a">A</option><option value="b">B</option></select>';
    const el = document.getElementById('s') as HTMLSelectElement;
    const changes: string[] = [];
    el.addEventListener('change', () => changes.push(el.value));
    commitValue(el, 'b');
    commitValue(el, 'b');
    expect(changes).toEqual(['b']);
  });

  it('builds Monday-first month grids', () => {
    const dec = monthGrid(2026, 11);
    expect(dec.length % 7).toBe(0);
    expect(dec.indexOf(1)).toBe(1); // 1 Dec 2026 is a Tuesday
    expect(dec.filter((d) => d !== null)).toHaveLength(31);
    const feb = monthGrid(2027, 1);
    expect(feb.indexOf(1)).toBe(0); // 1 Feb 2027 is a Monday
    expect(feb).toHaveLength(28);
  });
});
