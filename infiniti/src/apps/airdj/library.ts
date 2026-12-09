// AIR DJ library: audio files from the virtual file system, decoding with
// beat analysis (cached in the file's metadata) and the generated demo loops.
import { getAudioContext } from '../../core/audio';
import { basename, dirname, joinPath, TRASH_PATH, vfs, type VNode } from '../../core/storage/vfs';
import { baseName, extOf, safeStorage } from '../../core/util';
import { computePeaks, detectBeat, mixToMono } from './analysis';
import type { LoadedTrack } from './engine';

export const AUDIO_EXTS = ['.wav', '.mp3', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.webm', '.opus'];
export const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.m4a,.aac,.flac,.opus';
export const MUSIC_DIR = '/Musik';
export const DEMO_DIR = '/Musik/AIR DJ Demos';
const DEMO_FLAG = 'infiniti.airdj.demos.v1';

/** Analysis cached on the file node (meta.dj). */
export interface DjMeta {
  bpm: number;
  firstBeat: number;
  cues?: (number | null)[];
  v: 1;
}

export interface LibEntry {
  path: string;
  name: string;
  folder: string;
  size: number;
  modified: number;
  bpm: number | null;
  demo: boolean;
}

export function isAudioName(name: string): boolean {
  return AUDIO_EXTS.includes(extOf(name));
}

function djMeta(n: VNode | null): DjMeta | null {
  const m = n?.meta?.dj as Partial<DjMeta> | undefined;
  if (!m || m.v !== 1 || typeof m.bpm !== 'number' || typeof m.firstBeat !== 'number') return null;
  return { bpm: m.bpm, firstBeat: m.firstBeat, cues: Array.isArray(m.cues) ? m.cues.map((c) => (typeof c === 'number' && c >= 0 ? c : null)) : undefined, v: 1 };
}

/** All audio files outside the trash, newest first. */
export function listLibrary(): LibEntry[] {
  return vfs
    .walk('/', (n) => n.kind === 'file' && isAudioName(n.name))
    .map((n) => ({ n, path: vfs.pathOf(n) }))
    .filter(({ path }) => !path.startsWith(`${TRASH_PATH}/`))
    .map(({ n, path }) => ({
      path,
      name: baseName(n.name),
      folder: dirname(path),
      size: n.size,
      modified: n.modified,
      bpm: djMeta(n)?.bpm ?? null,
      demo: n.meta?.demo === true,
    }))
    .sort((a, b) => Number(b.demo) - Number(a.demo) || b.modified - a.modified);
}

/** Decode a file and analyse its tempo (cached in metadata after the first time). */
export async function loadTrack(path: string): Promise<{ track: LoadedTrack; cues: (number | null)[] }> {
  const node = vfs.stat(path);
  if (!node || node.kind !== 'file') throw new Error('Datei nicht gefunden');
  const data = await vfs.readBuffer(path);
  let buffer: AudioBuffer;
  try {
    buffer = await getAudioContext().decodeAudioData(data.slice(0));
  } catch {
    throw new Error('Das Audioformat kann dieser Browser nicht dekodieren.');
  }
  // let the UI paint the loading state before the heavy analysis
  await new Promise((r) => setTimeout(r, 0));
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const peaks = computePeaks(channels, buffer.sampleRate);
  let meta = djMeta(node);
  if (!meta) {
    const beat = detectBeat(mixToMono(channels), buffer.sampleRate, { maxSeconds: 75, startSec: buffer.duration > 120 ? 20 : 0 });
    meta = { bpm: beat.bpm, firstBeat: beat.firstBeat, v: 1 };
    if (beat.bpm > 0 && buffer.duration > 120) {
      // the grid was measured from 20 s on; extend it back to the start
      const p = 60 / beat.bpm;
      meta.firstBeat = beat.firstBeat - Math.floor(beat.firstBeat / p) * p;
    }
    void saveMeta(path, { bpm: meta.bpm, firstBeat: meta.firstBeat });
  }
  return {
    track: { path, name: baseName(basename(path)), buffer, peaks, bpm: meta.bpm, firstBeat: meta.firstBeat },
    cues: meta.cues ?? [],
  };
}

/** Merge new values into the file's AIR DJ metadata. */
export async function saveMeta(path: string, patch: Partial<Omit<DjMeta, 'v'>>): Promise<void> {
  const node = vfs.stat(path);
  if (!node) return;
  const prev = djMeta(node) ?? { bpm: 0, firstBeat: 0, v: 1 as const };
  try {
    await vfs.setMeta(path, { dj: { ...prev, ...patch, v: 1 } });
  } catch {
    /* read-only or deleted meanwhile: the analysis is simply redone next time */
  }
}

// ---- generated demo loops ------------------------------------------------

export function demosWanted(): boolean {
  return safeStorage.get(DEMO_FLAG) !== 'done';
}

/**
 * Render the two demo loops into /Musik/AIR DJ Demos (once). They are made
 * with INFINITI's own synth and drum engine, so they need no download.
 */
let demoJob: Promise<string[]> | null = null;
const demoListeners = new Set<(done: number, total: number) => void>();

/**
 * Render missing demo loops (in parallel; offline rendering does not block
 * the UI). `onProgress` receives finished and total loop counts.
 */
export function ensureDemoLoops(force = false, onProgress?: (done: number, total: number) => void): Promise<string[]> {
  if (onProgress) demoListeners.add(onProgress);
  // shared promise: React StrictMode and quick double clicks must not render twice
  demoJob ??= makeDemoLoops(force).finally(() => {
    demoJob = null;
    demoListeners.clear();
  });
  return demoJob;
}

/** True when no demo loop file is present (for the "create demo loops" button). */
export function demosMissing(): boolean {
  return !vfs.walk(DEMO_DIR, (n) => n.kind === 'file' && n.meta?.demo === true).length;
}

async function makeDemoLoops(force: boolean): Promise<string[]> {
  await vfs.ready();
  if (!force && !demosWanted()) return [];
  const { DEMO_LOOPS, renderDemo } = await import('./demos');
  const todo = DEMO_LOOPS.filter((d) => !vfs.exists(joinPath(DEMO_DIR, `${d.name}.wav`)));
  let done = 0;
  const tell = () => demoListeners.forEach((fn) => fn(done, todo.length));
  tell();
  const out = await Promise.all(
    todo.map(async (d) => {
      const path = joinPath(DEMO_DIR, `${d.name}.wav`);
      const blob = await renderDemo(d);
      await vfs.write(path, blob, { mime: 'audio/wav', meta: { demo: true, app: 'airdj', dj: { bpm: d.bpm, firstBeat: 0, cues: d.cues, v: 1 } } });
      done++;
      tell();
      return path;
    }),
  );
  safeStorage.set(DEMO_FLAG, 'done');
  return out;
}
