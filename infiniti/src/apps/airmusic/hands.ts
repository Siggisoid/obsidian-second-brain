// Hand playing for the stages that read hand frames themselves (raw zones):
// drum pads and custom pads are hit by a fast downward movement or a pinch,
// strings are played by moving the fingertip across them.
import { useEffect, useRef } from 'react';
import { subscribeHands } from '../../input/hands/service';
import type { HandFrame, HandState } from '../../input/hands/types';
import { crossedStrings, HitDetector, speedToVelocity } from './air';

/** Calls `onFrame` for every hand frame while `active` (window focused and visible). */
export function useStageHands(active: boolean, onFrame: (f: HandFrame, now: number) => void) {
  const cb = useRef(onFrame);
  cb.current = onFrame;
  useEffect(() => {
    if (!active) return;
    return subscribeHands((f) => cb.current(f, performance.now()));
  }, [active]);
}

interface HandTrack {
  hit: HitDetector;
  pinch: boolean;
  release: (() => void) | null;
}

/**
 * Per-hand state for pad style surfaces. `targetAt` maps a viewport point to
 * something playable; `play` starts it and returns its release function.
 */
export class PadHands<T> {
  private hands = new Map<string, HandTrack>();
  constructor(
    private targetAt: (x: number, y: number) => T | null,
    private play: (target: T, velocity: number) => () => void,
  ) {}

  private track(h: HandState): HandTrack {
    let t = this.hands.get(h.id);
    if (!t) this.hands.set(h.id, (t = { hit: new HitDetector(), pinch: false, release: null }));
    return t;
  }

  update(f: HandFrame, now: number) {
    const seen = new Set<string>();
    for (const h of f.hands) {
      seen.add(h.id);
      const t = this.track(h);
      // strike: a fast downward movement that stops over a pad
      const v = t.hit.update(h.velocity.y, now);
      if (v !== null) {
        const target = this.targetAt(h.screen.x, h.screen.y);
        if (target) {
          const rel = this.play(target, v);
          setTimeout(rel, 160);
        }
      }
      // pinch: press while pinched, release when the fingers open
      if (h.pinch.active && !t.pinch) {
        const target = this.targetAt(h.pinch.x, h.pinch.y);
        if (target) t.release = this.play(target, 0.3 + 0.6 * h.pinch.strength);
      } else if (!h.pinch.active && t.pinch) {
        t.release?.();
        t.release = null;
      }
      t.pinch = h.pinch.active;
    }
    for (const [id, t] of this.hands) {
      if (seen.has(id)) continue;
      t.release?.();
      this.hands.delete(id);
    }
  }

  reset() {
    for (const t of this.hands.values()) t.release?.();
    this.hands.clear();
  }
}

/**
 * Strings laid out horizontally: the index fingertip plays every string it
 * crosses inside `area()`, with a velocity from the movement speed.
 */
export class StringHands {
  private lastY = new Map<string, number>();
  constructor(
    private area: () => DOMRect | null,
    private ys: () => number[],
    private pluck: (index: number, velocity: number) => void,
  ) {}

  update(f: HandFrame) {
    const r = this.area();
    const seen = new Set<string>();
    for (const h of f.hands) {
      seen.add(h.id);
      const tip = h.tips[1] ?? h.screen;
      const inside = !!r && tip.x >= r.left && tip.x <= r.right && tip.y >= r.top - 20 && tip.y <= r.bottom + 20;
      const prev = this.lastY.get(h.id);
      if (!inside) {
        this.lastY.delete(h.id);
        continue;
      }
      if (prev !== undefined) {
        const vel = speedToVelocity(h.velocity.y, 1500);
        for (const c of crossedStrings(prev, tip.y, this.ys())) this.pluck(c.index, vel);
      }
      this.lastY.set(h.id, tip.y);
    }
    for (const id of [...this.lastY.keys()]) if (!seen.has(id)) this.lastY.delete(id);
  }

  reset() {
    this.lastY.clear();
  }
}
