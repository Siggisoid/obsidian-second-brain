// Audio recording from the microphone into a sample track. Asks for consent
// first, shows the microphone as active in the menu bar while recording,
// stops with the kill switch and saves a WAV file to /Musik/Aufnahmen. The
// song plays along so the take fits; the start is shifted by the measured
// output latency (an approximation, input latency is not reported by browsers).
import { logAction } from '../../core/actionlog';
import { audioLatencyMs, getAudioContext } from '../../core/audio';
import { registerStopper } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { requestPermission, setSensorActive } from '../../core/permissions';
import { createStore } from '../../core/store';
import { joinPath, vfs } from '../../core/storage/vfs';
import { newTrack } from '../../audio/project';
import { audioBufferToWav } from '../../audio/wav';
import { commit, getEngine, selectTrack, studio } from './state';
import { resumeAudio } from '../../core/activation';

export const REC_DIR = '/Musik/Aufnahmen';
const MAX_SECONDS = 15 * 60;

export interface MicState {
  state: 'idle' | 'starting' | 'recording' | 'saving';
  startedAt: number;
  level: number;
}

export const micStore = createStore<MicState>({ state: 'idle', startedAt: 0, level: 0 });

interface Session {
  stream: MediaStream;
  rec: MediaRecorder;
  chunks: Blob[];
  src: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  meter: ReturnType<typeof setInterval>;
  startBeat: number;
  trim: number;
  offKill: () => void;
}

let session: Session | null = null;

function pickMime(): string {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* not supported */
    }
  }
  return '';
}

const two = (n: number) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
}

export function isMicSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

export async function startMicRecording(): Promise<boolean> {
  if (session || micStore.get().state !== 'idle') return false;
  if (!isMicSupported()) {
    notify({ title: 'Audioaufnahme nicht verfügbar', body: 'Dieser Browser unterstützt keine Mikrofonaufnahme (MediaRecorder).', tone: 'warn', appId: 'airmusic' });
    return false;
  }
  const ok = await requestPermission('microphone', 'Das AIR Music Studio nimmt über das Mikrofon eine Audiospur auf. Die Aufnahme bleibt lokal auf diesem Gerät (/Musik/Aufnahmen).');
  if (!ok) return false;
  micStore.set({ state: 'starting', level: 0 });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    micStore.set({ state: 'idle' });
    notify({ title: 'Mikrofon nicht verfügbar', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airmusic' });
    return false;
  }
  setSensorActive('microphone', true);
  const ctx = getAudioContext();
  if (ctx.state !== 'running') await resumeAudio(ctx);
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  src.connect(analyser);
  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (ev) => {
    if (ev.data.size) chunks.push(ev.data);
  };
  rec.start(250);
  const recStart = ctx.currentTime;

  // play the song along from the playhead
  const engine = getEngine();
  let startBeat = 0;
  let trim = 0;
  if (engine) {
    if (engine.state.playing) engine.stop();
    startBeat = Math.max(0, engine.cursor);
    const t = ctx.currentTime;
    await engine.start();
    trim = Math.max(0, t + 0.06 - recStart) + audioLatencyMs() / 1000;
  }

  const buf = new Float32Array(analyser.fftSize);
  const meter = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    micStore.set({ level: peak });
    if (Date.now() - micStore.get().startedAt > MAX_SECONDS * 1000) void stopMicRecording();
  }, 80);
  const offKill = registerStopper('musik-mikrofon', () => void stopMicRecording());
  session = { stream, rec, chunks, src, analyser, meter, startBeat, trim, offKill };
  micStore.set({ state: 'recording', startedAt: Date.now() });
  logAction('musik', 'Mikrofonaufnahme gestartet', { level: 'warn' });
  return true;
}

/** Stop recording. The microphone is released at once; the take is saved unless discarded. */
export async function stopMicRecording(opts: { discard?: boolean } = {}): Promise<void> {
  const s = session;
  if (!s) return;
  session = null;
  clearInterval(s.meter);
  s.offKill();
  const done = new Promise<void>((res) => {
    s.rec.onstop = () => res();
    setTimeout(res, 3000);
  });
  if (s.rec.state !== 'inactive') s.rec.stop();
  for (const t of s.stream.getTracks()) t.stop();
  s.src.disconnect();
  setSensorActive('microphone', false);
  getEngine()?.stop();
  logAction('musik', 'Mikrofonaufnahme beendet');
  if (opts.discard) {
    micStore.set({ state: 'idle', level: 0 });
    return;
  }
  micStore.set({ state: 'saving', level: 0 });
  try {
    await done;
    const blob = new Blob(s.chunks, { type: s.rec.mimeType || 'audio/webm' });
    if (blob.size < 800) throw new Error('Die Aufnahme ist zu kurz.');
    const ctx = getAudioContext();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const buffer = trimStart(ctx, decoded, s.trim);
    const wav = audioBufferToWav(buffer, 16);
    await vfs.mkdir(REC_DIR, true);
    const name = vfs.uniqueName(REC_DIR, `Aufnahme ${stamp()}.wav`);
    const path = joinPath(REC_DIR, name);
    await vfs.write(path, wav, { mime: 'audio/wav', meta: { source: 'airmusic', seconds: Math.round(buffer.duration * 10) / 10 } });
    const p = studio.get().project;
    const t = newTrack('piano', p.tracks.length, { engine: 'sample', path, root: 60, name });
    t.name = `Mikrofon ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    t.notes = [{ id: `mic${Date.now().toString(36)}`, t: s.startBeat, d: Math.max(0.25, Math.round(((buffer.duration * p.bpm) / 60) * 1000) / 1000), m: 60, v: 1 }];
    commit((pr) => ({ ...pr, tracks: [...pr.tracks, t] }));
    selectTrack(t.id);
    notify({ title: 'Aufnahme gespeichert', body: `${path} (${buffer.duration.toFixed(1)} s) als neue Spur`, tone: 'success', appId: 'airmusic' });
    logAction('musik', `Mikrofonaufnahme gespeichert: ${path}`);
  } catch (e) {
    notify({ title: 'Aufnahme konnte nicht gespeichert werden', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airmusic' });
  } finally {
    micStore.set({ state: 'idle', level: 0 });
  }
}

function trimStart(ctx: BaseAudioContext, b: AudioBuffer, seconds: number): AudioBuffer {
  const skip = Math.min(b.length - 1, Math.max(0, Math.round(seconds * b.sampleRate)));
  if (skip <= 0) return b;
  const out = ctx.createBuffer(b.numberOfChannels, b.length - skip, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(skip), c);
  return out;
}
