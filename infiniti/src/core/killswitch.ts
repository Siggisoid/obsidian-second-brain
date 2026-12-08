// Emergency stop ("Not-Aus"). Stops camera, microphone, speech, AI requests and
// audio output at once. Services register a stop function here.
import { logAction } from './actionlog';
import { bus, EV } from './bus';
import { createStore } from './store';

const stoppers = new Map<string, () => void>();

export const killState = createStore({ engagedAt: 0 });

export function registerStopper(name: string, stop: () => void): () => void {
  stoppers.set(name, stop);
  return () => stoppers.delete(name);
}

export function triggerKillSwitch(reason = 'Benutzer'): string[] {
  const stopped: string[] = [];
  for (const [name, stop] of stoppers) {
    try {
      stop();
      stopped.push(name);
    } catch (err) {
      console.error('[killswitch]', name, err);
    }
  }
  killState.set({ engagedAt: Date.now() });
  bus.emit(EV.killSwitch, { reason, stopped });
  logAction('sicherheit', `Not-Aus ausgeloest (${reason}). Gestoppt: ${stopped.join(', ') || 'nichts aktiv'}`, {
    level: 'critical',
    source: 'system',
  });
  return stopped;
}

/** Triple-Escape within 900 ms engages the emergency stop. */
export function installKillSwitchHotkey(): () => void {
  let presses: number[] = [];
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    const now = performance.now();
    presses = [...presses.filter((p) => now - p < 900), now];
    if (presses.length >= 3) {
      presses = [];
      triggerKillSwitch('Tastenkuerzel 3x Esc');
    }
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
