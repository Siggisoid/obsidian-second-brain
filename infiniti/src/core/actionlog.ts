// Action log: every critical or permission-relevant action is recorded locally
// so the user can audit what INFINITI (and the assistant) did.
import { getSettings } from './settings';
import { createStore } from './store';
import { parseJSON, safeStorage, uid } from './util';

export type LogLevel = 'info' | 'warn' | 'critical' | 'error';
export type LogSource = 'user' | 'voice' | 'ai' | 'gesture' | 'aircontrol' | 'system';

export interface LogEntry {
  id: string;
  t: number;
  level: LogLevel;
  source: LogSource;
  category: string;
  message: string;
}

const KEY = 'infiniti.actionlog.v1';
const MAX = 500;

export const actionLog = createStore<{ entries: LogEntry[]; enabled: boolean }>({
  entries: parseJSON<LogEntry[]>(safeStorage.get(KEY), []),
  enabled: true,
});

let t: ReturnType<typeof setTimeout> | undefined;
actionLog.subscribe((s) => {
  if (t) clearTimeout(t);
  t = setTimeout(() => safeStorage.set(KEY, JSON.stringify(s.entries.slice(-MAX))), 300);
});

export function logAction(
  category: string,
  message: string,
  opts: { level?: LogLevel; source?: LogSource } = {},
): void {
  const s = actionLog.get();
  const level = opts.level ?? 'info';
  // Critical entries and errors are always kept, even if logging is turned off.
  if ((!s.enabled || !getSettings().privacy.actionLog) && level === 'info') return;
  const e: LogEntry = { id: uid(), t: Date.now(), level, source: opts.source ?? 'user', category, message };
  actionLog.set({ entries: [...s.entries.slice(-(MAX - 1)), e] });
}

export function clearActionLog() {
  actionLog.set({ entries: [] });
}
