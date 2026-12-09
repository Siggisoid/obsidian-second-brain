// Assistant state shared by the orb, the assistant app and the voice engine.
import { createStore } from '../core/store';

export type OrbState =
  | 'sleep'
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'working'
  | 'researching'
  | 'success'
  | 'warning'
  | 'error';

export const ORB_LABEL: Record<OrbState, string> = {
  sleep: 'Schläft',
  idle: 'Bereit',
  listening: 'Hört zu',
  thinking: 'Denkt nach',
  speaking: 'Spricht',
  working: 'Arbeitet',
  researching: 'Recherchiert',
  success: 'Erledigt',
  warning: 'Warnung',
  error: 'Fehler',
};

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  t: number;
  /** Sources used for research answers. */
  sources?: { title: string; url: string }[];
  /** Actions the assistant executed for this message. */
  actions?: { id: string; ok: boolean; message?: string }[];
  provider?: string;
  pending?: boolean;
  error?: boolean;
  /** File paths the message refers to (shown as open buttons). */
  files?: string[];
  /** Follow-up button, e.g. to open the AI settings. */
  cta?: { label: string; app: string; args?: Record<string, unknown> };
}

export const assistantStore = createStore<{
  state: OrbState;
  messages: ChatMessage[];
  busy: boolean;
  orbVisible: boolean;
}>({
  state: 'idle',
  messages: [],
  busy: false,
  orbVisible: true,
});

let transientTimer: ReturnType<typeof setTimeout> | undefined;

/** Set the orb state; success/warning/error fall back to idle after a moment. */
export function setOrbState(state: OrbState) {
  if (transientTimer) clearTimeout(transientTimer);
  assistantStore.set({ state });
  if (state === 'success' || state === 'warning' || state === 'error') {
    transientTimer = setTimeout(() => {
      if (assistantStore.get().state === state) assistantStore.set({ state: 'idle' });
    }, 2600);
  }
}
