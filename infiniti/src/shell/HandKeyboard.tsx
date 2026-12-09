// On-screen keyboard so text can be typed by hand (pinch on a key). Opens by
// itself when a hand pinch focuses a text field (setting "keyboard: auto"),
// with a held thumbs up, or from the control centre. It never takes focus
// away from the field it types into.
import { useEffect, useRef, useState } from 'react';
import { getSettings } from '../core/settings';
import { useStore } from '../core/store';
import {
  closeKeyboard,
  deleteBackward,
  handActedRecently,
  type Editable,
  type KeySpec,
  keyboardStore,
  keyboardTarget,
  keyOutput,
  LAYOUTS,
  moveCaret,
  nextShift,
  openKeyboard,
  pressEnter,
  pressEscape,
  shiftAfterChar,
  trackEditables,
  insertText,
} from '../input/hands/keyboard';
import { handStatus } from '../input/hands/service';
import { Icon, type IconName } from '../ui/icons';

const KEY_ICON: Partial<Record<KeySpec['kind'], IconName>> = {
  back: 'backspace',
  enter: 'enter',
  shift: 'shift',
  left: 'arrowLeft',
  right: 'arrowRight',
  close: 'close',
};

const KEY_LABEL: Record<KeySpec['kind'], string> = {
  char: '',
  shift: 'Umschalt',
  back: 'Löschen',
  enter: 'Eingabe',
  space: 'Leerzeichen',
  left: 'Cursor links',
  right: 'Cursor rechts',
  layer: 'Zeichen umschalten',
  esc: 'Escape',
  close: 'Tastatur schließen',
};

/** Human name of the field the keyboard types into. */
function fieldName(el: Editable | null): string {
  if (!el) return '';
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  if (el.id) {
    const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l?.textContent) return l.textContent.trim();
  }
  const ph = el.getAttribute('placeholder');
  if (ph) return ph;
  return el instanceof HTMLTextAreaElement || el.isContentEditable ? 'Textbereich' : 'Textfeld';
}

const KB_HEIGHT = 330;

export function HandKeyboard() {
  const kb = useStore(keyboardStore);
  const [target, setTarget] = useState<Editable | null>(null);
  const [place, setPlace] = useState<'bottom' | 'top'>('bottom');
  const [flash, setFlash] = useState<string | null>(null);
  const repeat = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const downAt = useRef(new Map<string, number>());

  // Open by itself when a hand pinch (or a hand-opened panel) focuses a field.
  useEffect(
    () =>
      trackEditables((el) => {
        setTarget(el);
        if (el.closest('[data-hand-mode="raw"]')) return;
        if (handStatus.get().state === 'running' && getSettings().hand.keyboard === 'auto' && handActedRecently() && !keyboardStore.get().open) {
          openKeyboard('auto');
        }
      }),
    [],
  );

  // An automatically opened keyboard closes with its field and with hand control.
  useEffect(() => {
    if (!kb.open) return;
    const check = () => {
      const t = keyboardTarget();
      setTarget(t);
      const st = keyboardStore.get();
      if (st.reason === 'auto' && (!t || handStatus.get().state !== 'running')) closeKeyboard();
    };
    check();
    const iv = setInterval(check, 400);
    return () => clearInterval(iv);
  }, [kb.open]);

  // Sit at the bottom unless that would cover the field.
  useEffect(() => {
    if (!kb.open || !target) return;
    const place = () => {
      const r = target.getBoundingClientRect();
      setPlace(r.bottom > window.innerHeight - KB_HEIGHT - 16 && r.top > KB_HEIGHT + 24 ? 'top' : 'bottom');
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [kb.open, target]);

  useEffect(() => () => stopRepeat(), []);

  if (!kb.open) return null;

  function stopRepeat() {
    clearTimeout(repeat.current.t);
    clearInterval(repeat.current.i);
    repeat.current = {};
  }

  const act = (k: KeySpec) => {
    const st = keyboardStore.get();
    const el = keyboardTarget();
    switch (k.kind) {
      case 'shift':
        keyboardStore.set({ shift: nextShift(st.shift) });
        return;
      case 'layer':
        keyboardStore.set({ layer: st.layer === 'letters' ? 'symbols' : 'letters', shift: 'off' });
        return;
      case 'close':
        closeKeyboard();
        return;
      case 'esc':
        pressEscape(el ?? document.activeElement);
        return;
    }
    if (!el) {
      setFlash('Kein Textfeld ausgewählt: tippe zuerst mit Pinch ein Eingabefeld an.');
      return;
    }
    setFlash(null);
    switch (k.kind) {
      case 'char':
        insertText(el, keyOutput(k.value ?? '', st.shift, st.layer));
        if (st.shift === 'once') keyboardStore.set({ shift: shiftAfterChar(st.shift) });
        return;
      case 'space':
        insertText(el, ' ');
        return;
      case 'back':
        deleteBackward(el);
        return;
      case 'enter':
        pressEnter(el);
        return;
      case 'left':
        moveCaret(el, -1);
        return;
      case 'right':
        moveCaret(el, 1);
        return;
    }
  };

  const id = (k: KeySpec, i: number) => `${k.kind}:${k.value ?? i}`;

  const keyProps = (k: KeySpec, key: string) => ({
    // Act on press: a hand pinch fixes its target when it closes, and the
    // field keeps focus because the default mouse action is prevented.
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      downAt.current.set(key, performance.now());
      act(k);
      if (k.kind === 'back' || k.kind === 'left' || k.kind === 'right') {
        stopRepeat();
        repeat.current.t = setTimeout(() => {
          repeat.current.i = setInterval(() => act(k), 70);
        }, 450);
      }
    },
    onPointerUp: stopRepeat,
    onPointerCancel: stopRepeat,
    onPointerLeave: stopRepeat,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    // Keyboard activation (Tab + Enter) has no pointerdown before the click.
    onClick: () => {
      const t = downAt.current.get(key);
      downAt.current.delete(key);
      if (t !== undefined && performance.now() - t < 1500) return;
      act(k);
    },
  });

  return (
    <div className={`hkb ${place}`} data-keep-focus role="group" aria-label="Bildschirmtastatur" onPointerUp={stopRepeat}>
      <div className="hkb-head">
        <Icon name="keyboard" size={15} />
        <span className="hkb-target">{flash ?? (target ? `Schreibt in: ${fieldName(target)}` : 'Kein Textfeld ausgewählt')}</span>
        <button
          type="button"
          className="hkb-mini"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPlace((p) => (p === 'bottom' ? 'top' : 'bottom'))}
          aria-label={place === 'bottom' ? 'Tastatur nach oben' : 'Tastatur nach unten'}
        >
          <Icon name={place === 'bottom' ? 'chevronUp' : 'chevronDown'} size={15} />
        </button>
      </div>
      {LAYOUTS[kb.layer].map((row, r) => (
        <div className="hkb-row" key={`${kb.layer}-${r}`}>
          {row.map((k, i) => {
            const key = id(k, i);
            const icon = KEY_ICON[k.kind];
            const out = k.kind === 'char' ? keyOutput(k.value ?? '', kb.shift, kb.layer) : '';
            const label = k.kind === 'char' ? out : KEY_LABEL[k.kind];
            const text = k.kind === 'layer' ? (kb.layer === 'letters' ? '?123' : 'ABC') : k.kind === 'esc' ? 'Esc' : k.kind === 'space' ? 'Leerzeichen' : out;
            return (
              <button
                key={key}
                type="button"
                className={`hkb-key k-${k.kind} ${k.kind === 'shift' && kb.shift !== 'off' ? `on ${kb.shift}` : ''}`}
                style={{ flexGrow: k.w ?? 1 }}
                aria-label={label}
                aria-pressed={k.kind === 'shift' ? kb.shift !== 'off' : undefined}
                {...keyProps(k, key)}
              >
                {icon ? <Icon name={icon} size={18} /> : text}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
