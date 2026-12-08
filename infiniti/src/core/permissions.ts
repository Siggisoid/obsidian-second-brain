// Consent layer. Nothing that touches the camera, microphone, AI services,
// the network or cloud sync runs before the user agreed here. Active sensors
// are tracked so the menu bar can always show them.
import { logAction, type LogSource } from './actionlog';
import { openDialog } from './dialogs';
import { createStore, useStore } from './store';
import { parseJSON, safeStorage } from './util';

export type PermKind = 'camera' | 'microphone' | 'ai' | 'network' | 'cloud';
export type Grant = 'granted' | 'denied' | 'prompt';

export const PERMISSION_INFO: Record<PermKind, { label: string; text: string }> = {
  camera: {
    label: 'Kamera',
    text: 'Fuer Handtracking. Die Bilder werden nur lokal auf diesem Geraet ausgewertet und nie hochgeladen.',
  },
  microphone: {
    label: 'Mikrofon',
    text: 'Fuer Sprachbefehle, Wake Word und Doppelklatschen. Solange es aktiv ist, leuchtet die Anzeige in der Menueleiste.',
  },
  ai: {
    label: 'KI-Dienst',
    text: 'Deine Frage und die noetigen Daten werden an den gewaehlten KI-Anbieter gesendet. Ohne Zustimmung bleibt die KI aus.',
  },
  network: {
    label: 'Internet-Recherche',
    text: 'Suchanfragen werden an Wikipedia gesendet. Es werden keine privaten Dateien uebertragen.',
  },
  cloud: {
    label: 'Cloud-Synchronisierung',
    text: 'Einstellungen und ausgewaehlte Daten werden in deinem Claude-Konto gespeichert, um sie auf anderen Geraeten zu nutzen.',
  },
};

const KEY = 'infiniti.permissions.v1';
const remembered = parseJSON<Partial<Record<PermKind, Grant>>>(safeStorage.get(KEY), {});

export const permStore = createStore<{
  grants: Record<PermKind, Grant>;
  remembered: Partial<Record<PermKind, Grant>>;
  active: Record<'camera' | 'microphone' | 'ai' | 'network', boolean>;
}>({
  grants: {
    camera: remembered.camera ?? 'prompt',
    microphone: remembered.microphone ?? 'prompt',
    ai: remembered.ai ?? 'prompt',
    network: remembered.network ?? 'prompt',
    cloud: remembered.cloud ?? 'prompt',
  },
  remembered,
  active: { camera: false, microphone: false, ai: false, network: false },
});

function persist() {
  safeStorage.set(KEY, JSON.stringify(permStore.get().remembered));
}

export function permissionStatus(kind: PermKind): Grant {
  return permStore.get().grants[kind];
}

/**
 * Ask for consent. Resolves true if the user allows. Remembered grants are
 * reused; a remembered denial is not, so the user can change their mind on
 * an explicit click.
 */
export async function requestPermission(kind: PermKind, reason: string, source: LogSource = 'user'): Promise<boolean> {
  const s = permStore.get();
  if (s.grants[kind] === 'granted') return true;
  const info = PERMISSION_INFO[kind];
  const r = await openDialog({
    title: `${info.label} erlauben?`,
    message: reason,
    tone: 'permission',
    details: [info.text, 'Du kannst die Erlaubnis jederzeit in Einstellungen > Datenschutz widerrufen.'],
    buttons: [
      { label: 'Ablehnen', value: 'deny', variant: 'ghost' },
      { label: 'Nur jetzt', value: 'session', variant: 'ghost' },
      { label: 'Immer erlauben', value: 'always', variant: 'primary' },
    ],
  });
  const granted = r.value === 'session' || r.value === 'always';
  permStore.set((st) => ({
    grants: { ...st.grants, [kind]: granted ? 'granted' : 'denied' },
    remembered: r.value === 'always' ? { ...st.remembered, [kind]: 'granted' } : st.remembered,
  }));
  persist();
  logAction('berechtigung', `${info.label}: ${granted ? (r.value === 'always' ? 'immer erlaubt' : 'fuer diese Sitzung erlaubt') : 'abgelehnt'}`, {
    level: 'warn',
    source,
  });
  return granted;
}

export function revokePermission(kind: PermKind) {
  permStore.set((st) => {
    const rem = { ...st.remembered };
    delete rem[kind];
    return { grants: { ...st.grants, [kind]: 'prompt' }, remembered: rem };
  });
  persist();
  logAction('berechtigung', `${PERMISSION_INFO[kind].label}: Erlaubnis widerrufen`, { level: 'warn' });
}

export function setSensorActive(kind: 'camera' | 'microphone' | 'ai' | 'network', on: boolean) {
  const cur = permStore.get().active;
  if (cur[kind] === on) return;
  permStore.set({ active: { ...cur, [kind]: on } });
}

export function useActiveSensors() {
  return useStore(permStore, (s) => s.active);
}
