import { useEffect, useRef, useState } from 'react';
import { dialogStore, type DialogRequest } from '../core/dialogs';
import { dismissToast, notifyStore } from '../core/notifications';
import { useStore } from '../core/store';
import { Icon } from '../ui/icons';
import { closeContextMenu, contextMenuStore } from '../ui';

const TONE_ICON = { info: 'info', success: 'check', warn: 'alert', error: 'xCircle' } as const;

export function Toasts() {
  const { items, toasts } = useStore(notifyStore, (s) => ({ items: s.items, toasts: s.toasts }));
  const shown = toasts.map((id) => items.find((i) => i.id === id)).filter(Boolean);
  return (
    <div className="toasts" aria-live="polite">
      {shown.map((n) => (
        <div key={n!.id} className="toast" role="status" onClick={() => dismissToast(n!.id)}>
          <Icon name={TONE_ICON[n!.tone]} className={`tone tone-${n!.tone}`} size={18} />
          <div style={{ flex: 1 }}>
            <b>{n!.title}</b>
            {n!.body && <p>{n!.body}</p>}
            {n!.action && (
              <button
                className="ui-btn sm"
                style={{ marginTop: 8 }}
                onClick={(e) => {
                  e.stopPropagation();
                  n!.action!.run();
                  dismissToast(n!.id);
                }}
              >
                {n!.action.label}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function DialogView({ d }: { d: DialogRequest }) {
  const [input, setInput] = useState(d.input?.value ?? '');
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const primary = [...d.buttons].reverse().find((b) => b.variant === 'primary' || b.variant === 'danger') ?? d.buttons[d.buttons.length - 1];
  useEffect(() => {
    if (d.input) ref.current?.focus();
    else (document.querySelector('.dialog .ui-btn.primary, .dialog .ui-btn.danger') as HTMLButtonElement | null)?.focus();
  }, [d]);
  const icon = d.tone === 'danger' ? 'alert' : d.tone === 'warn' ? 'alert' : d.tone === 'permission' ? 'shield' : 'info';
  return (
    <div
      className="dialog-wrap"
      onKeyDown={(e) => {
        if (e.key === 'Escape') d.resolve({ value: null });
        if (e.key === 'Enter' && !d.input?.multiline && primary) d.resolve({ value: primary.value, input });
      }}
    >
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${d.id}-t`}>
        <div className="dialog-head">
          <div className={`dialog-icon ${d.tone}`}>
            <Icon name={icon} size={20} />
          </div>
          <h3 id={`${d.id}-t`}>{d.title}</h3>
        </div>
        {d.message && <p className="selectable">{d.message}</p>}
        {d.details && d.details.length > 0 && (
          <ul className="selectable">
            {d.details.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        )}
        {d.input &&
          (d.input.multiline ? (
            <textarea ref={ref} className="ui-textarea" value={input} placeholder={d.input.placeholder} onChange={(e) => setInput(e.target.value)} />
          ) : (
            <input ref={ref} className="ui-input" value={input} placeholder={d.input.placeholder} onChange={(e) => setInput(e.target.value)} />
          ))}
        <div className="dialog-btns">
          {d.buttons.map((b) => (
            <button key={b.value} className={`ui-btn ${b.variant ?? ''}`} onClick={() => d.resolve({ value: b.value, input })}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Dialogs() {
  const queue = useStore(dialogStore, (s) => s.queue);
  if (!queue.length) return null;
  return <DialogView key={queue[0].id} d={queue[0]} />;
}

export function ContextMenu() {
  const m = useStore(contextMenuStore);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!m.open) return;
    const el = ref.current;
    const w = el?.offsetWidth ?? 220;
    const h = el?.offsetHeight ?? 200;
    setPos({ x: Math.min(m.x, window.innerWidth - w - 6), y: Math.min(m.y, window.innerHeight - h - 6) });
    const close = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      closeContextMenu();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeContextMenu();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc);
    window.addEventListener('blur', closeContextMenu);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('blur', closeContextMenu);
    };
  }, [m.open, m.x, m.y]);
  if (!m.open) return null;
  return (
    <div ref={ref} className="ctx-menu" style={{ left: pos.x, top: pos.y }} role="menu">
      {m.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              closeContextMenu();
              it.onSelect?.();
            }}
          >
            {it.icon ? <Icon name={it.icon} size={15} /> : <span style={{ width: 15 }} />}
            {it.label}
            {it.shortcut && <span className="sc">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}
