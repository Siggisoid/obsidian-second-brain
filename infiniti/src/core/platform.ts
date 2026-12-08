// Platform adapter. INFINITI runs in two kinds of hosts:
//  - standalone: any browser tab, installed PWA, or a local server. Full
//    access to camera, microphone, network and downloads (with consent).
//  - artifact: inside the Claude viewer (sandboxed frame). Camera, microphone,
//    network and service workers are blocked there; Claude capabilities
//    (sample, downloads, dictation, tts, desktop) replace them where possible.
import { logAction } from './actionlog';
import { notify } from './notifications';
import { createZip } from './storage/zip';
import { createStore } from './store';
import { extOf } from './util';

/* eslint-disable @typescript-eslint/no-explicit-any */
type ClaudeHost = { use: (name: string) => Promise<any> };

function claudeHost(): ClaudeHost | null {
  const c = (globalThis as any).claude;
  return c && typeof c.use === 'function' ? (c as ClaudeHost) : null;
}

export const isArtifact = (): boolean => claudeHost() !== null;

const capCache = new Map<string, Promise<any>>();
const capResolved = new Map<string, any>();

/** Resolve a Claude capability namespace, or null where unavailable. */
export function claudeCap<T = any>(name: string): Promise<T | null> {
  const host = claudeHost();
  if (!host) return Promise.resolve(null);
  let p = capCache.get(name);
  if (!p) {
    p = host
      .use(name)
      .then((ns) => {
        capResolved.set(name, ns ?? null);
        platformStore.set((s) => ({ caps: { ...s.caps, [name]: !!ns } }));
        return ns ?? null;
      })
      .catch(() => {
        capResolved.set(name, null);
        return null;
      });
    capCache.set(name, p);
  }
  return p as Promise<T | null>;
}

/** Synchronous peek: the namespace if already resolved, otherwise undefined. */
export function claudeCapNow<T = any>(name: string): T | null | undefined {
  return capResolved.get(name) as T | null | undefined;
}

export type OS = 'windows' | 'macos' | 'linux' | 'android' | 'ipados' | 'ios' | 'chromeos' | 'unknown';

function detectOS(): OS {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent;
  const plat = (navigator as any).userAgentData?.platform ?? navigator.platform ?? '';
  if (/android/i.test(ua)) return 'android';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipados';
  if (/iPhone|iPod/.test(ua)) return 'ios';
  if (/CrOS/.test(ua)) return 'chromeos';
  if (/Win/i.test(plat) || /Windows/.test(ua)) return 'windows';
  if (/Mac/i.test(plat)) return 'macos';
  if (/Linux/i.test(plat)) return 'linux';
  return 'unknown';
}

export const OS_LABEL: Record<OS, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  android: 'Android',
  ipados: 'iPadOS',
  ios: 'iOS',
  chromeos: 'ChromeOS',
  unknown: 'Unbekannt',
};

export interface PlatformState {
  host: 'artifact' | 'standalone';
  os: OS;
  touch: boolean;
  /** Narrow screens use the single-window mobile layout. */
  compact: boolean;
  online: boolean;
  pwa: boolean;
  caps: Record<string, boolean>;
}

const compactQuery = typeof matchMedia === 'function' ? matchMedia('(max-width: 760px)') : null;

export const platformStore = createStore<PlatformState>({
  host: isArtifact() ? 'artifact' : 'standalone',
  os: detectOS(),
  touch: typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0,
  compact: !!compactQuery?.matches,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  pwa: typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches,
  caps: {},
});

compactQuery?.addEventListener?.('change', (e) => platformStore.set({ compact: e.matches }));
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => platformStore.set({ online: true }));
  window.addEventListener('offline', () => platformStore.set({ online: false }));
}

/** Can this host use the camera / microphone at all? */
export function canUseMediaDevices(): boolean {
  return !isArtifact() && !!navigator.mediaDevices?.getUserMedia;
}

/** Can the page itself reach other hosts (research, custom AI endpoints)? */
export function canUseNetwork(): boolean {
  return !isArtifact();
}

// ---------------------------------------------------------------- downloads

const ARTIFACT_DOWNLOAD_EXT = new Set(
  'gif png jpg jpeg webp mp4 webm txt json md csv html svg pdf zip mp3 m4a ttf otf woff2'.split(' ').map((e) => '.' + e),
);

/**
 * Save a file to the user's device. In the artifact host, formats outside the
 * platform allowlist are wrapped in a ZIP automatically.
 */
export async function saveFile(data: Blob | string, filename: string): Promise<boolean> {
  const blob = typeof data === 'string' ? new Blob([data], { type: 'text/plain' }) : data;
  if (isArtifact()) {
    const dl = await claudeCap<any>('downloads');
    if (!dl) {
      notify({ title: 'Export nicht verfuegbar', body: 'Diese Umgebung erlaubt keine Downloads.', tone: 'warn' });
      return false;
    }
    let name = filename;
    let payload: Blob = blob;
    if (!ARTIFACT_DOWNLOAD_EXT.has(extOf(filename))) {
      payload = createZip([{ name: filename, data: new Uint8Array(await blob.arrayBuffer()) }]);
      name = filename + '.zip';
      notify({ title: 'Als ZIP verpackt', body: `${filename} ist hier nur als ZIP speicherbar.`, tone: 'info' });
    }
    try {
      await dl.save({ filename: name, data: payload });
      logAction('export', `Datei exportiert: ${name}`);
      return true;
    } catch (e: any) {
      if (e?.code !== 'declined') notify({ title: 'Export fehlgeschlagen', body: e?.message ?? String(e), tone: 'error' });
      return false;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  logAction('export', `Datei exportiert: ${filename}`);
  return true;
}

// ---------------------------------------------------------------- speech out

let speakingStop: (() => void) | null = null;

/** Speak text aloud: Claude voice in the artifact host, system voice otherwise. */
export async function speak(text: string, lang = 'de-DE'): Promise<void> {
  const clean = text.replace(/[#*_`>]/g, '').slice(0, 1900);
  if (!clean.trim()) return;
  stopSpeaking();
  if (isArtifact()) {
    const tts = await claudeCap<any>('tts');
    if (tts) {
      speakingStop = () => tts.stop?.();
      try {
        await tts.speak(clean, { language: lang.slice(0, 2) });
      } catch {
        /* viewer stopped or unavailable */
      }
      return;
    }
  }
  if (typeof speechSynthesis === 'undefined') return;
  await new Promise<void>((resolve) => {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = lang;
    const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
    if (voice) u.voice = voice;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speakingStop = () => speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  speakingStop?.();
  speakingStop = null;
}
