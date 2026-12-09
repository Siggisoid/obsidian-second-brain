import { describe, expect, it } from 'vitest';
import { calibrationFromSamples, pinchThreshold } from '../src/apps/handcontrol/calib';
import { calibrate, nextPinch, pinchStrength } from '../src/input/hands/gestures';
import { createClapCore } from '../src/input/voice/clap';

describe('hand calibration', () => {
  it('builds a reach area with margin from two corners in any order', () => {
    expect(calibrationFromSamples({ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.7 })).toEqual({ x0: 0.17, y0: 0.17, x1: 0.83, y1: 0.73 });
    expect(calibrationFromSamples({ x: 0.8, y: 0.7 }, { x: 0.2, y: 0.2 })).toEqual({ x0: 0.17, y0: 0.17, x1: 0.83, y1: 0.73 });
  });
  it('rejects tiny areas', () => {
    expect(calibrationFromSamples({ x: 0.5, y: 0.5 }, { x: 0.55, y: 0.52 })).toBeNull();
  });
  it('places the pinch threshold between pinched and open', () => {
    const t = pinchThreshold(0.9, 0.1)!;
    expect(t).toBeGreaterThan(0.1);
    expect(t).toBeLessThan(0.9);
    expect(pinchThreshold(0.3, 0.25)).toBeNull();
  });
  it('maps calibrated coordinates and clamps', () => {
    const c = { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 };
    const m = calibrate(0.5, 0.5, c);
    expect(m.x).toBeCloseTo(0.5);
    expect(m.y).toBeCloseTo(0.5);
    expect(calibrate(0, 1, c)).toEqual({ x: 0, y: 1 });
  });
  it('uses hysteresis for pinch', () => {
    expect(nextPinch(false, 0.3, 0.32)).toBe(true);
    expect(nextPinch(true, 0.4, 0.32)).toBe(true);
    expect(nextPinch(true, 0.5, 0.32)).toBe(false);
    expect(pinchStrength(0.05, 0.32)).toBe(1);
    expect(pinchStrength(2, 0.32)).toBe(0);
  });
});

describe('double clap detector', () => {
  it('fires on two sharp peaks in the right interval only', () => {
    const core = createClapCore(() => 0.6);
    let fired = 0;
    let t = 0;
    const feed = (peak: number, ms: number) => {
      for (let i = 0; i < ms / 12; i++) {
        if (core.push(i === 0 ? peak : 0.01, t)) fired++;
        t += 12;
      }
    };
    feed(0.01, 1200); // quiet, sets the noise floor
    feed(0.9, 300); // clap 1
    feed(0.9, 600); // clap 2 after 300 ms
    expect(fired).toBe(1);
    feed(0.01, 2000);
    feed(0.9, 2000); // single clap
    feed(0.01, 1000);
    expect(fired).toBe(1);
  });
});
