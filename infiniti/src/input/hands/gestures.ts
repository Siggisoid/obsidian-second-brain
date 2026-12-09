// Pure gesture math on MediaPipe landmarks. Kept free of DOM access so it can
// be unit tested.
import type { FingerState, GestureName, Landmark } from './types';

export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_TIP: 20,
} as const;

/** Distance in image space, correcting x by the camera aspect ratio. */
export function dist(a: Landmark, b: Landmark, aspect = 4 / 3): number {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function handSize(lm: Landmark[], aspect?: number): number {
  return dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP], aspect);
}

export function fingerStates(lm: Landmark[], aspect?: number): FingerState {
  const w = lm[LM.WRIST];
  const ext = (tip: number, pip: number) => dist(lm[tip], w, aspect) > dist(lm[pip], w, aspect) * 1.12;
  const palmRef = lm[LM.PINKY_MCP];
  const thumb =
    dist(lm[LM.THUMB_TIP], palmRef, aspect) > dist(lm[LM.THUMB_IP], palmRef, aspect) * 1.08 &&
    dist(lm[LM.THUMB_TIP], lm[LM.INDEX_MCP], aspect) > handSize(lm, aspect) * 0.45;
  return {
    thumb,
    index: ext(LM.INDEX_TIP, LM.INDEX_PIP),
    middle: ext(LM.MIDDLE_TIP, LM.MIDDLE_PIP),
    ring: ext(LM.RING_TIP, LM.RING_PIP),
    pinky: ext(LM.PINKY_TIP, LM.PINKY_PIP),
  };
}

/** Thumb-index distance relative to hand size (about 0.1 pinched, 0.8+ open). */
export function pinchRatio(lm: Landmark[], aspect?: number): number {
  const s = handSize(lm, aspect);
  return s > 0 ? dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP], aspect) / s : 1;
}

export function classify(f: FingerState, pinching: boolean, lm: Landmark[]): GestureName {
  if (pinching) return 'pinch';
  const n = +f.index + +f.middle + +f.ring + +f.pinky;
  if (n === 0 && !f.thumb) return 'fist';
  if (n === 0 && f.thumb) {
    // Thumb clearly above the wrist (image y grows downward).
    return lm[LM.THUMB_TIP].y < lm[LM.WRIST].y - 0.08 ? 'thumbsUp' : 'fist';
  }
  if (n === 4) return 'open';
  if (f.index && !f.middle && !f.ring && !f.pinky) return 'point';
  if (f.index && f.middle && !f.ring && !f.pinky) return 'victory';
  return 'none';
}

/** Thumb-middle distance relative to hand size, for the secondary (right) click. */
export function middlePinchRatio(lm: Landmark[], aspect?: number): number {
  const s = handSize(lm, aspect);
  return s > 0 ? dist(lm[LM.THUMB_TIP], lm[LM.MIDDLE_TIP], aspect) / s : 1;
}

/** Hysteresis for pinch: engage below threshold, release above threshold * 1.35. */
export function nextPinch(wasActive: boolean, ratio: number, threshold: number): boolean {
  return wasActive ? ratio < threshold * 1.35 : ratio < threshold;
}

/** Strength 0..1 for visuals: 1 at full pinch, 0 when the fingers are far apart. */
export function pinchStrength(ratio: number, threshold: number): number {
  const open = threshold * 2.6;
  return Math.max(0, Math.min(1, (open - ratio) / (open - threshold * 0.6)));
}

/** Map a normalized point inside the calibrated region to 0..1 screen space. */
export function calibrate(x: number, y: number, c: { x0: number; y0: number; x1: number; y1: number }) {
  const nx = (x - c.x0) / Math.max(0.05, c.x1 - c.x0);
  const ny = (y - c.y0) / Math.max(0.05, c.y1 - c.y0);
  return { x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) };
}
