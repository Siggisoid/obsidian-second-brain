// Browser rule: some actions need a real user input (mouse, touch or key) on
// the page first: sound start, fullscreen, the system file dialog. Hand
// gestures are synthetic events and do not count. Instead of failing
// silently, INFINITI explains it once per session and names the way out.
import { notify } from './notifications';

type UA = { isActive: boolean; hasBeenActive: boolean };
const ua = (): UA | undefined => (navigator as Navigator & { userActivation?: UA }).userActivation;

/** True while a real input just happened (needed for dialogs and fullscreen). */
export function realInputNow(): boolean {
  return ua()?.isActive ?? true;
}

/** True once the page has seen any real input (needed for sound). */
export function realInputEver(): boolean {
  return ua()?.hasBeenActive ?? true;
}

const shown = new Set<string>();
function once(key: string, title: string, body: string) {
  if (shown.has(key)) return;
  shown.add(key);
  notify({ title, body, tone: 'warn', duration: 9000 });
}

export function fullscreenRefused() {
  once('fullscreen', 'Vollbild nicht möglich', 'Der Browser erlaubt Vollbild nur direkt nach einem echten Klick oder Tastendruck, nicht nach einer Handgeste. Alternativ F11 drücken oder INFINITI als App installieren.');
}

export function filePickerRefused() {
  once('files', 'Dateiauswahl braucht Maus oder Tastatur', 'Das Dateifenster des Systems öffnet der Browser nur nach einem echten Klick. Mit der Hand: Dateien in der Dateien-App verwenden, die bereits in INFINITI liegen.');
}

/**
 * Start a suspended AudioContext. Without any real input on the page the
 * browser keeps it silent (installed apps are exempt), so instead of waiting
 * forever this returns false and explains why.
 */
export async function resumeAudio(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'running') return true;
  if (!realInputEver()) {
    void ctx.resume().catch(() => undefined); // starts by itself after the first real input
    once('audio', 'Ton noch gesperrt', 'Der Browser startet Ton erst nach dem ersten echten Klick oder Tastendruck auf der Seite. Als installierte App entfällt diese Sperre.');
    return false;
  }
  try {
    await ctx.resume();
  } catch {
    return false;
  }
  return (ctx.state as AudioContextState) === 'running';
}
