// Held gestures as shortcuts: holding a gesture for a moment fires an action
// once. Pure logic (time is passed in) so it can be unit tested.
import type { GestureName } from './types';

export interface HoldRule {
  gesture: GestureName;
  /** Hold time in ms before the action fires. */
  ms: number;
  action: string;
  /** Short label shown at the cursor while charging. */
  label: string;
}

export interface HoldProgress {
  action: string;
  label: string;
  /** 0..1 while charging. */
  progress: number;
}

export const DEFAULT_HOLDS: HoldRule[] = [
  { gesture: 'victory', ms: 800, action: 'launcher', label: 'Suche' },
  { gesture: 'thumbsUp', ms: 800, action: 'keyboard', label: 'Tastatur' },
];

interface Track {
  gesture: GestureName;
  since: number;
  fired: boolean;
  /** Last time this hand was seen with a different gesture (for flicker tolerance). */
  lostAt: number;
}

/**
 * Tracks each hand's gesture over time. update() returns the action to run
 * (at most once per hold) and the charging progress for the cursor. After an
 * action fires, the same hand must leave the gesture before it can fire again,
 * and all hands wait `cooldownMs`.
 */
export class GestureHolds {
  private tracks = new Map<string, Track>();
  private cooldownUntil = 0;

  constructor(
    private rules: HoldRule[] = DEFAULT_HOLDS,
    private cooldownMs = 900,
    /** Short gesture dropouts (tracking noise) shorter than this do not reset a hold. */
    private graceMs = 150,
  ) {}

  update(handId: string, gesture: GestureName, now: number): { fire: string | null; progress: HoldProgress | null } {
    const rule = this.rules.find((r) => r.gesture === gesture);
    let t = this.tracks.get(handId);
    if (!rule) {
      if (t && t.lostAt === 0) t.lostAt = now;
      if (t && now - t.lostAt > this.graceMs) this.tracks.delete(handId);
      return { fire: null, progress: null };
    }
    if (!t || t.gesture !== gesture || (t.lostAt && now - t.lostAt > this.graceMs)) {
      t = { gesture, since: now, fired: false, lostAt: 0 };
      this.tracks.set(handId, t);
    }
    t.lostAt = 0;
    if (t.fired) return { fire: null, progress: null };
    const progress = Math.min(1, (now - t.since) / rule.ms);
    if (progress >= 1 && now >= this.cooldownUntil) {
      t.fired = true;
      this.cooldownUntil = now + this.cooldownMs;
      return { fire: rule.action, progress: null };
    }
    return { fire: null, progress: { action: rule.action, label: rule.label, progress } };
  }

  /** The hand disappeared or started pinching: forget its hold. */
  reset(handId: string) {
    this.tracks.delete(handId);
  }
}
