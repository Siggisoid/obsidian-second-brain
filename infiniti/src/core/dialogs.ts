// In-page dialogs. The browser's alert/confirm/prompt are not used: they are
// blocked in sandboxed frames and cannot be styled.
import { createStore } from './store';
import { uid } from './util';

export type DialogTone = 'info' | 'warn' | 'danger' | 'permission';

export interface DialogButton {
  label: string;
  value: string;
  variant?: 'primary' | 'danger' | 'ghost';
}

export interface DialogRequest {
  id: string;
  title: string;
  message: string;
  tone: DialogTone;
  details?: string[];
  buttons: DialogButton[];
  input?: { value: string; placeholder?: string; label?: string; multiline?: boolean };
  resolve: (r: { value: string | null; input?: string }) => void;
}

export const dialogStore = createStore<{ queue: DialogRequest[] }>({ queue: [] });

export function openDialog(d: Omit<DialogRequest, 'id' | 'resolve'>): Promise<{ value: string | null; input?: string }> {
  return new Promise((resolve) => {
    const req: DialogRequest = {
      ...d,
      id: uid('dlg'),
      resolve: (r) => {
        dialogStore.set((s) => ({ queue: s.queue.filter((q) => q.id !== req.id) }));
        resolve(r);
      },
    };
    dialogStore.set((s) => ({ queue: [...s.queue, req] }));
  });
}

export async function confirmDialog(opts: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  details?: string[];
}): Promise<boolean> {
  const r = await openDialog({
    title: opts.title,
    message: opts.message,
    tone: opts.danger ? 'danger' : 'warn',
    details: opts.details,
    buttons: [
      { label: opts.cancelLabel ?? 'Abbrechen', value: 'cancel', variant: 'ghost' },
      { label: opts.confirmLabel ?? 'Bestaetigen', value: 'ok', variant: opts.danger ? 'danger' : 'primary' },
    ],
  });
  return r.value === 'ok';
}

export async function promptDialog(opts: {
  title: string;
  message?: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
  multiline?: boolean;
}): Promise<string | null> {
  const r = await openDialog({
    title: opts.title,
    message: opts.message ?? '',
    tone: 'info',
    input: { value: opts.value ?? '', placeholder: opts.placeholder, multiline: opts.multiline },
    buttons: [
      { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
      { label: opts.confirmLabel ?? 'OK', value: 'ok', variant: 'primary' },
    ],
  });
  return r.value === 'ok' ? (r.input ?? '') : null;
}

export async function choiceDialog(opts: {
  title: string;
  message: string;
  buttons: DialogButton[];
  tone?: DialogTone;
  details?: string[];
}): Promise<string | null> {
  const r = await openDialog({ tone: 'info', ...opts });
  return r.value;
}
