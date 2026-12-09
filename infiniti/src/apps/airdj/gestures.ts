// Hand gestures of AIR DJ (pure logic, unit-tested). The stage is split in
// half: the left half drives deck A, the right half deck B.
//   tap-pinch (short, no movement)   -> play / pause that deck
//   pinch + move up / down           -> channel volume (relative)
//   pinch + move left / right        -> filter (relative, low-pass .. high-pass)
//   both hands pinching + sideways   -> crossfader (relative)
import type { HandFrame } from '../../input/hands/types';
import type { DeckId } from './engine';

export interface DjControls {
  deck(id: DeckId): { volume: number; filter: number; playing: boolean; loaded: boolean };
  mix(id: DeckId, p: { volume?: number; filter?: number }): void;
  xfade(): number;
  setXfade(x: number): void;
  togglePlay(id: DeckId): void;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GestureOutput {
  /** HUD text, or null to let the previous text expire. */
  text: string | null;
  /** Keep the text visible at least this many ms. */
  hold: number;
  /** One marker per visible hand in stage-local px. */
  markers: { x: number; y: number; deck: DeckId; down: boolean; inside: boolean }[];
}

/** Pixels of movement before a pinch counts as a drag instead of a tap. */
export const DRAG_START = 22;
export const TAP_MS = 450;
export const VOLUME_PX = 220;
export const FILTER_PX = 260;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export const filterText = (v: number) => (Math.abs(v) < 0.04 ? 'aus' : v < 0 ? `Tiefpass ${Math.round(-v * 100)} %` : `Hochpass ${Math.round(v * 100)} %`);

interface Grab {
  deck: DeckId;
  x0: number;
  y0: number;
  t0: number;
  vol0: number;
  filt0: number;
  axis: 'x' | 'y' | null;
  consumed: boolean;
}

export class DjGestures {
  private pinched = new Map<string, boolean>();
  private grabs = new Map<string, Grab>();
  private both: { cx0: number; xf0: number } | null = null;

  reset() {
    this.pinched.clear();
    this.grabs.clear();
    this.both = null;
  }

  step(f: HandFrame, r: Rect, now: number, c: DjControls): GestureOutput {
    const local = (x: number, y: number) => ({ x: x - r.left, y: y - r.top, inside: x >= r.left && y >= r.top && x <= r.left + r.width && y <= r.top + r.height });
    const deckAt = (x: number): DeckId => (x - r.left < r.width / 2 ? 'A' : 'B');
    const markers = f.hands.slice(0, 2).map((h) => {
      const l = local(h.screen.x, h.screen.y);
      return { x: l.x, y: l.y, deck: deckAt(h.screen.x), down: h.pinch.active, inside: l.inside };
    });
    // edges per hand; hands that vanished are released without action
    const edges = new Map<string, 'down' | 'up' | 'hold' | null>();
    for (const h of f.hands) {
      const was = this.pinched.get(h.id) ?? false;
      const now_ = h.pinch.active;
      this.pinched.set(h.id, now_);
      edges.set(h.id, now_ && !was ? 'down' : !now_ && was ? 'up' : now_ ? 'hold' : null);
    }
    for (const id of [...this.pinched.keys()]) {
      if (!f.hands.some((h) => h.id === id)) {
        this.pinched.delete(id);
        this.grabs.delete(id);
      }
    }

    const pinching = f.hands.filter((h) => h.pinch.active && local(h.screen.x, h.screen.y).inside);
    if (pinching.length >= 2) {
      for (const g of this.grabs.values()) g.consumed = true;
      const cx = (pinching[0].screen.x + pinching[1].screen.x) / 2;
      if (!this.both) this.both = { cx0: cx, xf0: c.xfade() };
      c.setXfade(clamp(this.both.xf0 + (cx - this.both.cx0) / (r.width * 0.5), 0, 1));
      const x = c.xfade();
      return { text: `Crossfader: ${x < 0.48 ? 'A' : x > 0.52 ? 'B' : 'Mitte'} (${Math.round(x * 100)} %)`, hold: 0, markers };
    }
    this.both = null;

    let text: string | null = null;
    let hold = 0;
    for (const h of f.hands) {
      const e = edges.get(h.id);
      if (e === 'down') {
        const l = local(h.screen.x, h.screen.y);
        if (!l.inside) continue;
        const deck = deckAt(h.screen.x);
        const st = c.deck(deck);
        this.grabs.set(h.id, { deck, x0: h.screen.x, y0: h.screen.y, t0: now, vol0: st.volume, filt0: st.filter, axis: null, consumed: false });
      } else if (e === 'hold') {
        const g = this.grabs.get(h.id);
        if (!g || g.consumed) continue;
        const dx = h.screen.x - g.x0;
        const dy = h.screen.y - g.y0;
        if (!g.axis && Math.hypot(dx, dy) > DRAG_START) g.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
        if (g.axis === 'y') {
          const v = clamp(g.vol0 - dy / VOLUME_PX, 0, 1);
          c.mix(g.deck, { volume: v });
          text = `Deck ${g.deck}: Lautstärke ${Math.round(v * 100)} %`;
        } else if (g.axis === 'x') {
          let v = clamp(g.filt0 + dx / FILTER_PX, -1, 1);
          if (Math.abs(v) < 0.04) v = 0;
          c.mix(g.deck, { filter: v });
          text = `Deck ${g.deck}: Filter ${filterText(v)}`;
        }
      } else if (e === 'up') {
        const g = this.grabs.get(h.id);
        this.grabs.delete(h.id);
        if (g && !g.consumed && !g.axis && now - g.t0 < TAP_MS) {
          const st = c.deck(g.deck);
          if (!st.loaded) {
            text = `Deck ${g.deck}: kein Track geladen`;
            hold = 1200;
            continue;
          }
          c.togglePlay(g.deck);
          text = `Deck ${g.deck}: ${st.playing ? 'Pause' : 'Play'}`;
          hold = 900;
        }
      }
    }
    return { text, hold, markers };
  }
}
