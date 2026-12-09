// Pure calibration math (unit-tested).

/**
 * Reach area from the two captured corners (raw, mirrored, normalized). Adds a
 * small margin so the screen edges are reachable without straining. Returns
 * null when the area is too small to be usable.
 */
export function calibrationFromSamples(tl: { x: number; y: number }, br: { x: number; y: number }, margin = 0.03) {
  const x0 = Math.max(0, Math.min(tl.x, br.x) - margin);
  const x1 = Math.min(1, Math.max(tl.x, br.x) + margin);
  const y0 = Math.max(0, Math.min(tl.y, br.y) - margin);
  const y1 = Math.min(1, Math.max(tl.y, br.y) + margin);
  if (x1 - x0 < 0.18 || y1 - y0 < 0.14) return null;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { x0: r(x0), y0: r(y0), x1: r(x1), y1: r(y1) };
}

/**
 * Pinch threshold between the measured open-hand ratio and the pinched ratio:
 * a third of the way from pinched to open, clamped to a sane range. Null when
 * both measurements are too close to tell apart.
 */
export function pinchThreshold(open: number, pinched: number): number | null {
  if (!(open > 0) || !(pinched >= 0)) return null;
  if (open - pinched < 0.12) return null;
  const t = pinched + (open - pinched) * 0.33;
  return Math.round(Math.max(0.15, Math.min(0.6, t)) * 100) / 100;
}
