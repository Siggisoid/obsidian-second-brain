// Voice control: single commands, the wake word "INFINITI" and double-clap
// detection. Speech recognition uses the browser's Web Speech API (in Chrome
// this sends audio to the browser vendor's online service) or, inside the
// Claude viewer, the platform's dictation capability. The microphone is only
// opened after consent and is always shown in the menu bar.
import { logAction } from '../../core/actionlog';
import { registerStopper } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { requestPermission, setSensorActive } from '../../core/permissions';
import { claudeCap, claudeCapNow, isArtifact } from '../../core/platform';
import { getSettings } from '../../core/settings';
import { voiceStore } from './state';
import { detectClap, type ClapState } from './clap';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

const WAKE_RE = /\b(infiniti|infinity|infinitie|infinite|infinitti|unendlich)\b[,.!?\s]*/i;

let rec: Rec | null = null;
let dictation: any = null;
let dictationOff: (() => void)[] = [];
let wantWake = false;
let awaitingCommand = false;
let commandTimer: ReturnType<typeof setTimeout> | undefined;
let handler: (text: string) => void = () => undefined;

/** The assistant registers how recognised commands are handled. */
export function setVoiceHandler(fn: (text: string) => void) {
  handler = fn;
}

export function speechRecognitionSupported(): boolean {
  if (isArtifact()) return claudeCapNow('dictation') !== null;
  return !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

function createRec(): Rec | null {
  const C = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!C) return null;
  const r: Rec = new C();
  r.lang = getSettings().voice.language;
  r.maxAlternatives = 1;
  return r;
}

function beep(freq = 880) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.2);
    setTimeout(() => void ctx.close(), 400);
  } catch {
    /* audio blocked */
  }
}

function deliver(text: string) {
  const clean = text.trim();
  if (!clean) return;
  voiceStore.set({ lastHeard: clean, interim: '' });
  logAction('sprache', `Sprachbefehl: "${clean.slice(0, 120)}"`, { source: 'voice' });
  handler(clean);
}

/** Handle a final transcript in wake mode: look for the wake word. */
function onWakeTranscript(text: string) {
  if (awaitingCommand) {
    awaitingCommand = false;
    if (commandTimer) clearTimeout(commandTimer);
    deliver(text);
    return;
  }
  const m = WAKE_RE.exec(text);
  if (!m) return;
  const rest = text.slice(m.index + m[0].length).trim();
  if (rest.length > 1) deliver(rest);
  else armCommand();
}

function armCommand() {
  awaitingCommand = true;
  beep(990);
  voiceStore.set({ mode: 'command' });
  handler('__wake__');
  if (commandTimer) clearTimeout(commandTimer);
  commandTimer = setTimeout(() => {
    awaitingCommand = false;
    if (wantWake) voiceStore.set({ mode: 'wake' });
  }, 7000);
}

// ---------------------------------------------------------------- artifact

function startDictation(mode: 'command' | 'wake'): boolean {
  const d = claudeCapNow<any>('dictation');
  if (!d) return false;
  dictation = d;
  dictationOff.forEach((f) => f?.());
  dictationOff = [
    d.onPartial?.(({ text }: { text: string }) => voiceStore.set({ interim: text })),
    d.onFinal?.(({ text }: { text: string }) => {
      if (mode === 'wake') onWakeTranscript(text);
      else {
        deliver(text);
        void d.stop();
      }
    }),
    d.onState?.(({ state }: { state: string }) => {
      const on = state === 'listening';
      voiceStore.set({ micOpen: on, mode: on ? (wantWake ? 'wake' : 'command') : 'off', engine: 'claude' });
      setSensorActive('microphone', on);
    }),
  ].filter(Boolean);
  // Must be called directly from the user's click: nothing awaited before it.
  d.start().catch((e: any) => {
    voiceStore.set({ mode: 'off', error: e?.code === 'not_granted' ? 'Spracheingabe wurde nicht erlaubt.' : 'Spracheingabe nicht verfuegbar.' });
  });
  return true;
}

// ---------------------------------------------------------------- browser

async function ensureMic(): Promise<boolean> {
  return requestPermission('microphone', 'INFINITI moechte das Mikrofon fuer Sprachbefehle nutzen.');
}

function runRec(mode: 'command' | 'wake') {
  rec?.abort();
  const r = createRec();
  if (!r) {
    voiceStore.set({ error: 'Dieser Browser unterstuetzt keine Spracherkennung (z. B. Chrome, Edge oder Safari verwenden).' });
    notify({ title: 'Sprachsteuerung', body: voiceStore.get().error ?? undefined, tone: 'warn' });
    return;
  }
  rec = r;
  r.continuous = mode === 'wake';
  r.interimResults = true;
  r.onstart = () => {
    voiceStore.set({ micOpen: true, mode, error: null, engine: 'browser' });
    setSensorActive('microphone', true);
  };
  r.onresult = (e: any) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const text = res[0].transcript as string;
      if (res.isFinal) {
        if (mode === 'wake') onWakeTranscript(text);
        else deliver(text);
      } else interim += text;
    }
    voiceStore.set({ interim });
  };
  r.onerror = (e: any) => {
    const code = e?.error as string;
    if (code === 'no-speech' || code === 'aborted') return;
    const msg =
      code === 'not-allowed' || code === 'service-not-allowed'
        ? 'Mikrofonzugriff wurde verweigert.'
        : code === 'network'
          ? 'Spracherkennung braucht eine Internetverbindung (Dienst des Browsers).'
          : `Spracherkennung: ${code}`;
    voiceStore.set({ error: msg });
    notify({ title: 'Sprachsteuerung', body: msg, tone: 'warn' });
    if (code === 'not-allowed' || code === 'service-not-allowed') wantWake = false;
  };
  r.onend = () => {
    if (rec !== r) return;
    if (wantWake && mode === 'wake') {
      // Chrome ends continuous recognition after silence; restart quietly.
      setTimeout(() => wantWake && rec === r && runRec('wake'), 250);
      return;
    }
    rec = null;
    voiceStore.set({ micOpen: !!clapState, mode: wantWake ? 'wake' : 'off', interim: '' });
    setSensorActive('microphone', !!clapState);
  };
  try {
    r.start();
  } catch (err) {
    console.warn('[voice] start failed', err);
  }
}

// ---------------------------------------------------------------- public

/** Listen for one command. Call from a click handler. */
export async function listenOnce(): Promise<void> {
  if (isArtifact()) {
    wantWake = false;
    if (!startDictation('command')) {
      void claudeCap('dictation');
      notify({ title: 'Sprachsteuerung', body: 'Spracheingabe ist in dieser Ansicht nicht verfuegbar. Tippe deine Frage in den Assistenten.', tone: 'info' });
    }
    return;
  }
  if (!(await ensureMic())) return;
  runRec('command');
}

/** Continuous listening for the wake word "INFINITI". */
export async function startWakeWord(): Promise<void> {
  wantWake = true;
  if (isArtifact()) {
    if (!startDictation('wake')) {
      wantWake = false;
      notify({ title: 'Wake Word', body: 'In dieser Ansicht ist dauerhaftes Zuhoeren nicht moeglich.', tone: 'info' });
    }
    return;
  }
  if (!(await ensureMic())) {
    wantWake = false;
    return;
  }
  voiceStore.set({ mode: 'wake' });
  runRec('wake');
  logAction('sprache', 'Wake Word aktiviert (Mikrofon offen)', { level: 'warn' });
}

let clapState: ClapState | null = null;

/** Double clap detection on the local microphone signal (no speech service). */
export async function startClapDetection(): Promise<boolean> {
  if (isArtifact()) {
    notify({ title: 'Doppelklatschen', body: 'In der eingebetteten Ansicht ist das Mikrofon gesperrt. Nutze die Browser- oder App-Version.', tone: 'info' });
    return false;
  }
  if (clapState) return true;
  if (!(await ensureMic())) return false;
  try {
    clapState = await detectClap(getSettings().voice.micId, () => getSettings().voice.clapSensitivity, (level) => voiceStore.set({ level }), () => {
      logAction('sprache', 'Doppelklatschen erkannt', { source: 'voice' });
      beep(740);
      handler('__clap__');
    });
    voiceStore.set({ clap: true, micOpen: true });
    setSensorActive('microphone', true);
    return true;
  } catch (err) {
    notify({ title: 'Doppelklatschen', body: `Mikrofon nicht verfuegbar: ${err instanceof Error ? err.message : err}`, tone: 'error' });
    return false;
  }
}

export function stopClapDetection() {
  clapState?.stop();
  clapState = null;
  voiceStore.set({ clap: false, level: 0, micOpen: !!rec || !!dictation });
  if (!rec && !dictation) setSensorActive('microphone', false);
}

export function stopVoice() {
  wantWake = false;
  awaitingCommand = false;
  if (commandTimer) clearTimeout(commandTimer);
  rec?.abort();
  rec = null;
  if (dictation) {
    void dictation.stop?.().catch?.(() => undefined);
    dictation = null;
  }
  stopClapDetection();
  voiceStore.set({ mode: 'off', micOpen: false, interim: '' });
  setSensorActive('microphone', false);
}

registerStopper('mikrofon', stopVoice);
