// Pure interaction maths shared by pointer and hand input: string crossings,
// key presses by downward fingertip motion and drum hits. Unit tested.

export interface Crossing {
  index: number;
  dir: 'down' | 'up';
}

/**
 * Strings (by y position) crossed by a movement from y0 to y1, in the order
 * they were crossed. A string exactly at y1 counts; one exactly at y0 does not
 * (it was counted by the previous movement).
 */
export function crossedStrings(y0: number, y1: number, ys: number[]): Crossing[] {
  if (y0 === y1) return [];
  const dir: Crossing['dir'] = y1 > y0 ? 'down' : 'up';
  const lo = Math.min(y0, y1);
  const hi = Math.max(y0, y1);
  const hits: Crossing[] = [];
  ys.forEach((y, index) => {
    if (dir === 'down' ? y > lo && y <= hi : y >= lo && y < hi) hits.push({ index, dir });
  });
  hits.sort((a, b) => (dir === 'down' ? ys[a.index] - ys[b.index] : ys[b.index] - ys[a.index]));
  return hits;
}

/** Velocity 0.25..1 from a movement speed in px per second. */
export function speedToVelocity(pxPerSec: number, full = 1400): number {
  return Math.max(0.25, Math.min(1, 0.25 + (Math.abs(pxPerSec) / full) * 0.75));
}

/**
 * Air key press detector for one fingertip. A press fires when the tip moves
 * down across `line` fast enough; it is released when the tip rises back above
 * `line - hysteresis`.
 */
export class PressDetector {
  private prevY: number | null = null;
  pressed = false;
  constructor(
    public line: number,
    public hysteresis = 14,
    public minSpeed = 90,
  ) {}

  /** Returns 'press' with a velocity, 'release', or null. */
  update(y: number, vy: number): { type: 'press'; velocity: number } | { type: 'release' } | null {
    const prev = this.prevY;
    this.prevY = y;
    if (prev === null) return null;
    if (!this.pressed && prev < this.line && y >= this.line && vy > this.minSpeed) {
      this.pressed = true;
      return { type: 'press', velocity: speedToVelocity(vy, 1600) };
    }
    if (this.pressed && y < this.line - this.hysteresis) {
      this.pressed = false;
      return { type: 'release' };
    }
    return null;
  }

  reset() {
    this.prevY = null;
    this.pressed = false;
  }
}

/**
 * Drum hit detector: a fast downward movement that stops (velocity turns
 * around) triggers one hit; a cooldown prevents double triggers.
 */
export class HitDetector {
  private armed = false;
  private peak = 0;
  private last = 0;
  constructor(
    public threshold = 650,
    public cooldownMs = 140,
  ) {}

  update(vy: number, now: number): number | null {
    if (vy > this.threshold) {
      this.armed = true;
      this.peak = Math.max(this.peak, vy);
      return null;
    }
    if (this.armed && vy < this.threshold * 0.35) {
      this.armed = false;
      const peak = this.peak;
      this.peak = 0;
      if (now - this.last < this.cooldownMs) return null;
      this.last = now;
      return speedToVelocity(peak, 2600);
    }
    return null;
  }
}
