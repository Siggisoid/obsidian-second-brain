// Pixel-art assistant: a glowing blue orb with eyes, drawn on a 32x32 pixel
// grid and scaled up crisp. Every state has its own animation.
import { useEffect, useRef } from 'react';
import type { OrbState } from './state';

const G = 32;

const PALETTES: Record<string, { core: string; mid: string; rim: string; glow: string; eye: string }> = {
  blue: { core: '#bfe0ff', mid: '#4f9dff', rim: '#2346c8', glow: '#4f8cff', eye: '#0a1030' },
  violet: { core: '#e6d6ff', mid: '#9b6bff', rim: '#4b2aa8', glow: '#9b6bff', eye: '#140a30' },
  green: { core: '#d2ffe9', mid: '#34d399', rim: '#0f7a55', glow: '#34d399', eye: '#05301f' },
  amber: { core: '#fff1c9', mid: '#fbbf24', rim: '#a86a06', glow: '#fbbf24', eye: '#301f05' },
  red: { core: '#ffd2da', mid: '#ff5c7a', rim: '#a3203a', glow: '#ff5c7a', eye: '#300510' },
};

function paletteFor(s: OrbState) {
  if (s === 'success') return PALETTES.green;
  if (s === 'warning') return PALETTES.amber;
  if (s === 'error') return PALETTES.red;
  if (s === 'thinking' || s === 'researching') return PALETTES.violet;
  return PALETTES.blue;
}

export function drawOrb(ctx: CanvasRenderingContext2D, state: OrbState, t: number) {
  const pal = paletteFor(state);
  ctx.clearRect(0, 0, G, G);
  const px = (x: number, y: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  };
  const sleeping = state === 'sleep';
  const breathe = sleeping ? Math.sin(t * 1.2) * 0.6 : Math.sin(t * 2) * 0.35;
  const bob = state === 'idle' || sleeping ? Math.round(Math.sin(t * 1.6) * 1) : 0;
  const cx = 16;
  const cy = 15 + bob;
  const R = 9.5 + breathe * 0.5 + (state === 'listening' ? Math.sin(t * 8) * 0.5 : 0);

  // Outer rings for listening / speaking / working.
  if (state === 'listening' || state === 'speaking') {
    const k = (t * (state === 'listening' ? 1.4 : 2.2)) % 1;
    const rr = R + 2 + k * 5;
    ctx.globalAlpha = 1 - k;
    for (let a = 0; a < Math.PI * 2; a += 0.18) px(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, pal.glow);
    ctx.globalAlpha = 1;
  }
  if (state === 'working' || state === 'thinking' || state === 'researching') {
    const n = state === 'working' ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const a = t * (state === 'working' ? 3.4 : 2.2) + (i * Math.PI * 2) / n;
      const rr = R + 3.2;
      px(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, pal.core);
      px(cx + Math.cos(a - 0.15) * rr, cy + Math.sin(a - 0.15) * rr, pal.mid);
    }
  }

  // Sphere body with light from top-left.
  for (let y = -12; y <= 12; y++) {
    for (let x = -12; x <= 12; x++) {
      const d = Math.hypot(x, y);
      if (d > R) continue;
      const lx = (x + 3.5) / R;
      const ly = (y + 4) / R;
      const light = 1 - Math.hypot(lx, ly) * 0.8;
      const edge = d / R;
      let c = pal.mid;
      if (edge > 0.82) c = pal.rim;
      else if (light > 0.62) c = pal.core;
      px(cx + x, cy + y, c);
    }
  }
  // Specular highlight.
  px(cx - 5, cy - 6, '#ffffff');
  px(cx - 4, cy - 6, '#ffffff');
  px(cx - 5, cy - 5, '#ffffff');

  // Eyes.
  const blink = state === 'idle' && t % 4.2 > 4.05;
  let ex = 0;
  let ey = 0;
  if (state === 'thinking') {
    ex = Math.round(Math.sin(t * 1.3) * 1.5);
    ey = -2;
  } else if (state === 'researching') {
    ex = Math.round(Math.sin(t * 3) * 2.5);
  } else if (state === 'listening') ey = -1;
  const lx = cx - 4 + ex;
  const rx = cx + 3 + ex;
  const y0 = cy - 1 + ey;
  const eye = pal.eye;
  const happy = state === 'success';
  if (sleeping || blink) {
    for (let i = 0; i < 3; i++) {
      px(lx - 1 + i, y0 + 1, eye);
      px(rx - 1 + i, y0 + 1, eye);
    }
  } else if (happy) {
    for (const bx of [lx, rx]) {
      px(bx - 1, y0 + 1, eye);
      px(bx, y0, eye);
      px(bx + 1, y0 + 1, eye);
    }
  } else if (state === 'error') {
    for (const bx of [lx, rx]) {
      px(bx - 1, y0 - 1, eye);
      px(bx + 1, y0 - 1, eye);
      px(bx, y0, eye);
      px(bx - 1, y0 + 1, eye);
      px(bx + 1, y0 + 1, eye);
    }
  } else {
    const tall = state === 'listening' ? 4 : 3;
    for (const bx of [lx, rx]) {
      for (let dy = 0; dy < tall; dy++) {
        px(bx, y0 - 1 + dy, eye);
        px(bx + 1, y0 - 1 + dy, eye);
      }
      px(bx + 1, y0 - 1, '#ffffff');
    }
    if (state === 'warning') {
      px(lx - 1, y0 - 3, eye);
      px(lx, y0 - 2, eye);
      px(rx + 2, y0 - 3, eye);
      px(rx + 1, y0 - 2, eye);
    }
  }

  // Mouth for speaking.
  if (state === 'speaking') {
    const open = Math.abs(Math.sin(t * 11)) > 0.4;
    for (let i = -1; i <= 1; i++) px(cx + i, cy + 4, pal.eye);
    if (open) for (let i = -1; i <= 1; i++) px(cx + i, cy + 5, pal.eye);
  }
  // Sleep "z".
  if (sleeping) {
    const k = (t * 0.5) % 1;
    ctx.globalAlpha = 1 - k;
    const zx = cx + 9 + k * 3;
    const zy = cy - 9 - k * 5;
    for (let i = 0; i < 3; i++) px(zx + i, zy, '#cfe2ff');
    px(zx + 1, zy + 1, '#cfe2ff');
    for (let i = 0; i < 3; i++) px(zx + i, zy + 2, '#cfe2ff');
    ctx.globalAlpha = 1;
  }
  // Research magnifier sweep.
  if (state === 'researching') {
    const sx = cx + Math.round(Math.sin(t * 3) * 7);
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.round(Math.hypot(x, y)) === 2) px(sx + x, cy + 11 + y, '#e6d6ff');
    px(sx + 2, cy + 13, '#e6d6ff');
    px(sx + 3, cy + 14, '#e6d6ff');
  }
  // Success sparkles.
  if (state === 'success') {
    const k = (t * 1.5) % 1;
    for (const [dx, dy] of [
      [-12, -8],
      [11, -10],
      [12, 6],
    ]) {
      ctx.globalAlpha = 1 - k;
      px(cx + dx, cy + dy - k * 3, '#ffffff');
      px(cx + dx + 1, cy + dy - k * 3, pal.core);
      ctx.globalAlpha = 1;
    }
  }
}

export function OrbCanvas({ state, size = 64, animate = true }: { state: OrbState; size?: number; animate?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    let raf = 0;
    const t0 = performance.now();
    const loop = (now: number) => {
      drawOrb(ctx, stateRef.current, (now - t0) / 1000);
      if (animate) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [animate]);
  const pal = paletteFor(state);
  return (
    <canvas
      ref={ref}
      width={G}
      height={G}
      style={{
        width: size,
        height: size,
        imageRendering: 'pixelated',
        filter: `drop-shadow(0 0 ${size / 6}px ${pal.glow}) drop-shadow(0 0 ${size / 16}px ${pal.glow})`,
      }}
      aria-hidden
    />
  );
}
