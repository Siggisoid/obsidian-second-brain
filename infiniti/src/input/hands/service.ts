// Hand tracking service. Runs MediaPipe HandLandmarker locally (WASM + GPU) on
// the camera stream or a video file and publishes HandFrames to subscribers.
// No image ever leaves the device.
import { useEffect, useRef, useState } from 'react';
import type { HandLandmarker as HL } from '@mediapipe/tasks-vision';
import { logAction } from '../../core/actionlog';
import { perfTier, QUALITY } from '../../core/hardware';
import { registerStopper } from '../../core/killswitch';
import { notify } from '../../core/notifications';
import { requestPermission, setSensorActive } from '../../core/permissions';
import { canUseMediaDevices, isArtifact } from '../../core/platform';
import { getSettings, settingsStore } from '../../core/settings';
import { createStore, useStore } from '../../core/store';
import { OneEuro2D } from './filters';
import { calibrate, classify, fingerStates, handSize, LM, middlePinchRatio, nextPinch, pinchRatio, pinchStrength } from './gestures';
import type { GestureName, HandFrame, HandState, HandStatus, Landmark } from './types';

export const handStatus = createStore<HandStatus>({
  state: 'off',
  fps: 0,
  source: null,
  handsVisible: 0,
  controlPaused: false,
  cursorHidden: false,
});

type Sub = (f: HandFrame) => void;
const subs = new Set<Sub>();
let lastFrame: HandFrame = { t: 0, hands: [], two: null };

let landmarker: HL | null = null;
let landmarkerP: Promise<HL> | null = null;
let video: HTMLVideoElement | null = null;
let stream: MediaStream | null = null;
let loopHandle = 0;
let running = false;

interface Track {
  filter: OneEuro2D;
  pinch: boolean;
  pinch2: boolean;
  pinchStart: number;
  gesture: GestureName;
  pending: GestureName;
  pendingCount: number;
  lastPos: { x: number; y: number; t: number } | null;
  vel: { x: number; y: number };
}
const tracks = new Map<'L' | 'R', Track>();

function track(id: 'L' | 'R'): Track {
  let t = tracks.get(id);
  if (!t) {
    t = {
      filter: new OneEuro2D(),
      pinch: false,
      pinch2: false,
      pinchStart: 0,
      gesture: 'none',
      pending: 'none',
      pendingCount: 0,
      lastPos: null,
      vel: { x: 0, y: 0 },
    };
    tracks.set(id, t);
  }
  return t;
}

/**
 * Test hook (development builds only, see main.tsx): publish a synthetic frame
 * as if it came from the camera, so browser tests can drive hand control.
 */
export function injectHandFrame(frame: HandFrame) {
  if (!import.meta.env.DEV) return;
  if (handStatus.get().state !== 'running') handStatus.set({ state: 'running', source: 'video', error: undefined });
  lastFrame = frame;
  for (const fn of subs) fn(frame);
}

/** Subscribe to every processed frame (about 15 to 30 per second). */
export function subscribeHands(fn: Sub): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function getLastHandFrame(): HandFrame {
  return lastFrame;
}

export function getHandVideo(): HTMLVideoElement | null {
  return video;
}

/** React hook: latest frame, re-rendering at most every `throttleMs`. */
export function useHandFrame(throttleMs = 50): HandFrame {
  const [frame, setFrame] = useState<HandFrame>(lastFrame);
  const last = useRef(0);
  useEffect(
    () =>
      subscribeHands((f) => {
        const now = performance.now();
        if (now - last.current >= throttleMs || f.hands.length !== frame.hands.length) {
          last.current = now;
          setFrame(f);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [throttleMs],
  );
  return frame;
}

export function useHandStatus(): HandStatus {
  return useStore(handStatus);
}

/** Apps that draw their own hand visuals can hide the global cursor. */
export function setHandCursorHidden(hidden: boolean) {
  handStatus.set({ cursorHidden: hidden });
}

export function setHandControlPaused(paused: boolean) {
  handStatus.set({ controlPaused: paused });
}

async function loadLandmarker(): Promise<HL> {
  if (landmarker) return landmarker;
  if (!landmarkerP) {
    landmarkerP = (async () => {
      const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
      const base = new URL('./mediapipe', document.baseURI).href;
      const fileset = await FilesetResolver.forVisionTasks(base);
      const opts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: new URL('./models/hand_landmarker.task', document.baseURI).href, delegate },
        runningMode: 'VIDEO' as const,
        numHands: getSettings().hand.maxHands,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
      try {
        landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch (err) {
        console.warn('[hands] GPU-Delegate nicht verfügbar, nutze CPU', err);
        landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
      }
      return landmarker;
    })();
    landmarkerP.catch(() => (landmarkerP = null));
  }
  return landmarkerP;
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

/**
 * Start tracking from the camera (asks for consent) or from a video file
 * (useful for testing without a camera).
 */
export const ARTIFACT_HANDS_NOTE =
  'In der Claude-Ansicht gibt es keine Handsteuerung: Die Kamera ist dort gesperrt und das Handmodell ist nicht enthalten. Starte INFINITI selbst gehostet oder als installierte Web-App.';

export async function startHands(source: 'camera' | File = 'camera'): Promise<boolean> {
  if (running) stopHands();
  // The artifact build ships without the MediaPipe runtime and hand model
  // (binary files, about 22 MB), so neither the camera nor a video can be used.
  if (isArtifact()) {
    handStatus.set({ state: 'unavailable', error: ARTIFACT_HANDS_NOTE });
    return false;
  }
  if (source === 'camera') {
    if (!canUseMediaDevices()) {
      handStatus.set({ state: 'unavailable', error: 'Dieser Browser bietet keinen Kamerazugriff.' });
      return false;
    }
    const ok = await requestPermission('camera', 'INFINITI möchte die Kamera für die Handsteuerung nutzen.');
    if (!ok) return false;
  }
  handStatus.set({ state: 'loading', error: undefined, source: source === 'camera' ? 'camera' : 'video' });
  try {
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    if (source === 'camera') {
      const s = getSettings().hand;
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: s.cameraId ? { exact: s.cameraId } : undefined,
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
          facingMode: s.cameraId ? undefined : 'user',
        },
        audio: false,
      });
      video.srcObject = stream;
      setSensorActive('camera', true);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopHands());
    } else {
      video.src = URL.createObjectURL(source);
      video.loop = true;
    }
    await video.play();
    await loadLandmarker();
    running = true;
    handStatus.set({ state: 'running' });
    logAction('handtracking', source === 'camera' ? 'Kamera-Handtracking gestartet' : `Handtracking mit Video "${source.name}" gestartet`, {
      level: 'warn',
    });
    loop();
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    stopHands();
    handStatus.set({
      state: 'error',
      error: /Permission|NotAllowed/i.test(msg) ? 'Kamerazugriff wurde im Browser verweigert.' : `Handtracking konnte nicht starten: ${msg}`,
    });
    notify({ title: 'Handtracking', body: handStatus.get().error, tone: 'error' });
    return false;
  }
}

export function stopHands() {
  running = false;
  cancelAnimationFrame(loopHandle);
  if (video && 'cancelVideoFrameCallback' in video) {
    try {
      (video as HTMLVideoElement & { cancelVideoFrameCallback(h: number): void }).cancelVideoFrameCallback(loopHandle);
    } catch {
      /* ignore */
    }
  }
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (video) {
    if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src);
    video.srcObject = null;
    video.removeAttribute('src');
    video = null;
  }
  tracks.clear();
  const wasCamera = handStatus.get().source === 'camera';
  setSensorActive('camera', false);
  handStatus.set({ state: 'off', fps: 0, handsVisible: 0, source: null });
  lastFrame = { t: performance.now(), hands: [], two: null };
  for (const fn of subs) fn(lastFrame);
  if (wasCamera) logAction('handtracking', 'Kamera gestoppt');
}

registerStopper('handtracking', stopHands);

let lastTs = -1;
let fpsCount = 0;
let fpsT0 = 0;
let lastProcess = 0;
let pauseHoldStart = 0;

function loop() {
  if (!running || !video) return;
  const v = video;
  const schedule = () => {
    if (!running) return;
    if ('requestVideoFrameCallback' in v) {
      loopHandle = (v as HTMLVideoElement & { requestVideoFrameCallback(cb: () => void): number }).requestVideoFrameCallback(tick);
    } else loopHandle = requestAnimationFrame(tick);
  };
  const tick = () => {
    if (!running || !landmarker || !video) return;
    const now = performance.now();
    const minGap = 1000 / QUALITY[perfTier()].handFps;
    if (now - lastProcess >= minGap - 2 && video.readyState >= 2) {
      lastProcess = now;
      const ts = Math.max(now, lastTs + 1);
      lastTs = ts;
      try {
        const res = landmarker.detectForVideo(video, ts);
        processResult(res.landmarks as Landmark[][], res.handedness, now, video.videoWidth / Math.max(1, video.videoHeight));
      } catch (err) {
        console.warn('[hands] detect failed', err);
      }
      fpsCount++;
      if (now - fpsT0 > 1000) {
        handStatus.set({ fps: Math.round((fpsCount * 1000) / (now - fpsT0)) });
        fpsCount = 0;
        fpsT0 = now;
      }
    }
    schedule();
  };
  schedule();
}

function processResult(all: Landmark[][], handed: { categoryName: string }[][], t: number, aspect: number) {
  const s = settingsStore.get().hand;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const smooth = s.smoothing;
  const hands: HandState[] = [];
  const seen = new Set<'L' | 'R'>();
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const label = (handed[i]?.[0]?.categoryName === 'Left' ? 'Left' : 'Right') as 'Left' | 'Right';
    let id: 'L' | 'R' = label === 'Left' ? 'L' : 'R';
    if (seen.has(id)) id = id === 'L' ? 'R' : 'L';
    seen.add(id);
    const lm = raw.map((p) => ({ x: s.mirror ? 1 - p.x : p.x, y: p.y, z: p.z }));
    const tr = track(id);
    tr.filter.set(0.4 + (1 - smooth) * 2.2, 0.004 + (1 - smooth) * 0.03);
    const ratio = pinchRatio(lm, aspect);
    const wasPinch = tr.pinch;
    tr.pinch = nextPinch(tr.pinch, ratio, s.calibration.pinch);
    if (tr.pinch && !wasPinch) tr.pinchStart = t;
    // Secondary click: thumb on the middle finger while the index stays free.
    // Slightly stricter than the primary pinch so it never fires by accident.
    tr.pinch2 = !tr.pinch && nextPinch(tr.pinch2, middlePinchRatio(lm, aspect), s.calibration.pinch * 0.9);
    const strength = pinchStrength(ratio, s.calibration.pinch);
    const tip = lm[LM.INDEX_TIP];
    const th = lm[LM.THUMB_TIP];
    const mid = { x: (tip.x + th.x) / 2, y: (tip.y + th.y) / 2 };
    const blend = Math.min(1, strength * 1.2);
    const px = tip.x + (mid.x - tip.x) * blend;
    const py = tip.y + (mid.y - tip.y) * blend;
    const n = calibrate(px, py, s.calibration);
    const f = tr.filter.filter(n.x * W, n.y * H, t);
    if (tr.lastPos) {
      const dt = Math.max(0.001, (t - tr.lastPos.t) / 1000);
      tr.vel = { x: tr.vel.x * 0.5 + ((f.x - tr.lastPos.x) / dt) * 0.5, y: tr.vel.y * 0.5 + ((f.y - tr.lastPos.y) / dt) * 0.5 };
    }
    tr.lastPos = { x: f.x, y: f.y, t };
    const fingers = fingerStates(lm, aspect);
    const g = classify(fingers, tr.pinch, lm);
    if (g === tr.pending) tr.pendingCount++;
    else {
      tr.pending = g;
      tr.pendingCount = 1;
    }
    if (tr.pendingCount >= 3 || g === 'pinch' || tr.gesture === 'pinch') tr.gesture = g;
    const toPx = (p: Landmark) => {
      const c = calibrate(p.x, p.y, s.calibration);
      return { x: c.x * W, y: c.y * H };
    };
    const palmPts = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP].map((k) => lm[k]);
    const palmN = { x: palmPts.reduce((a, p) => a + p.x, 0) / 5, y: palmPts.reduce((a, p) => a + p.y, 0) / 5, z: 0 };
    const w0 = lm[LM.WRIST];
    const m9 = lm[LM.MIDDLE_MCP];
    hands.push({
      id,
      handedness: label,
      landmarks: lm,
      screen: f,
      norm: { x: f.x / W, y: f.y / H },
      pinch: { active: tr.pinch, strength, x: f.x, y: f.y, startedAt: tr.pinchStart },
      pinch2: tr.pinch2,
      gesture: tr.gesture,
      fingers,
      velocity: { ...tr.vel },
      palm: toPx(palmN),
      size: handSize(lm, aspect),
      tips: [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP].map((k) => toPx(lm[k])),
      angle: Math.atan2(m9.y - w0.y, (m9.x - w0.x) * aspect),
    });
  }
  for (const id of [...tracks.keys()]) if (!seen.has(id)) tracks.delete(id);
  hands.sort((a, b) => (a.id === 'R' ? -1 : 1) - (b.id === 'R' ? -1 : 1));
  let two: HandFrame['two'] = null;
  if (hands.length === 2) {
    const [a, b] = hands;
    two = {
      distance: Math.hypot(a.pinch.x - b.pinch.x, a.pinch.y - b.pinch.y),
      angle: Math.atan2(b.pinch.y - a.pinch.y, b.pinch.x - a.pinch.x),
      center: { x: (a.pinch.x + b.pinch.x) / 2, y: (a.pinch.y + b.pinch.y) / 2 },
      bothPinch: a.pinch.active && b.pinch.active,
    };
    // Two open palms held still for 2 s toggles pointer control (safety pause).
    const still = hands.every((h) => Math.hypot(h.velocity.x, h.velocity.y) < 120);
    if (a.gesture === 'open' && b.gesture === 'open' && still) {
      if (!pauseHoldStart) pauseHoldStart = t;
      else if (t - pauseHoldStart > 2000) {
        pauseHoldStart = Number.POSITIVE_INFINITY;
        const paused = !handStatus.get().controlPaused;
        handStatus.set({ controlPaused: paused });
        notify({
          title: paused ? 'Handsteuerung pausiert' : 'Handsteuerung aktiv',
          body: paused ? 'Zwei offene Hände erneut 2 Sekunden halten, um fortzusetzen.' : undefined,
          tone: 'info',
        });
      }
    } else pauseHoldStart = 0;
  } else pauseHoldStart = 0;
  lastFrame = { t, hands, two };
  if (handStatus.get().handsVisible !== hands.length) handStatus.set({ handsVisible: hands.length });
  for (const fn of subs) {
    try {
      fn(lastFrame);
    } catch (err) {
      console.error('[hands] subscriber failed', err);
    }
  }
}

/** Raw (uncalibrated, mirrored) index tip of the first hand, for the calibration wizard. */
export function rawIndexTip(frame: HandFrame = lastFrame): { x: number; y: number } | null {
  const h = frame.hands[0];
  if (!h) return null;
  const tip = h.landmarks[LM.INDEX_TIP];
  return { x: tip.x, y: tip.y };
}
