// Notifications: shown as toasts and kept in the notification center.
import { createStore } from './store';
import { uid } from './util';

export type NotifyTone = 'info' | 'success' | 'warn' | 'error';

export interface Notification {
  id: string;
  t: number;
  title: string;
  body?: string;
  tone: NotifyTone;
  appId?: string;
  read: boolean;
  action?: { label: string; run: () => void };
}

export const notifyStore = createStore<{ items: Notification[]; toasts: string[]; dnd: boolean }>({
  items: [],
  toasts: [],
  dnd: false,
});

export function notify(n: {
  title: string;
  body?: string;
  tone?: NotifyTone;
  appId?: string;
  action?: Notification['action'];
  /** Toast duration in ms (0 keeps it in the center only). */
  duration?: number;
}): string {
  const item: Notification = {
    id: uid('n'),
    t: Date.now(),
    title: n.title,
    body: n.body,
    tone: n.tone ?? 'info',
    appId: n.appId,
    read: false,
    action: n.action,
  };
  const s = notifyStore.get();
  const showToast = n.duration !== 0 && (!s.dnd || item.tone === 'error');
  notifyStore.set({
    items: [item, ...s.items].slice(0, 100),
    toasts: showToast ? [...s.toasts, item.id] : s.toasts,
  });
  if (showToast) setTimeout(() => dismissToast(item.id), n.duration ?? (item.tone === 'error' ? 7000 : 4200));
  return item.id;
}

export function dismissToast(id: string) {
  notifyStore.set((s) => ({ toasts: s.toasts.filter((t) => t !== id) }));
}

export function markAllRead() {
  notifyStore.set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) }));
}

export function clearNotifications() {
  notifyStore.set({ items: [], toasts: [] });
}
