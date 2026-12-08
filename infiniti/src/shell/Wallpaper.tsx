// Animated wallpapers drawn on a 2D canvas. Quality follows the performance
// tier; animation pauses while hidden or covered by a maximised window.
import { useEffect, useRef, useState } from 'react';
import { QUALITY, usePerfTier } from '../core/hardware';
import { motionEnabled, resolvedTheme, useSettings } from '../core/settings';
import { vfs } from '../core/storage/vfs';
import { useStore } from '../core/store';
import { subscribeHands } from '../input/hands/service';
import { wmStore } from './wm';

export const WALLPAPERS = [
  { id: 'nebula', name: 'Nebel' },
  { id: 'aurora', name: 'Polarlicht' },
  { id: 'horizon', name: 'Horizont' },
  { id: 'grid', name: 'Raster' },
  { id: 'minimal', name: 'Schlicht' },
];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
  hue: number;
}

function rand(seed: { s: number }) {
  seed.s = (seed.s * 16807) % 2147483647;
  return (seed.s - 1) / 2147483646;
}

export function Wallpaper() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wallpaper = useSettings((s) => s.wallpaper);
  const particlesOn = useSettings((s) => s.particles);
  const theme = useSettings((s) => resolvedTheme(s));
  const motion = useSettings((s) => motionEnabled(s));
  const accent = useSettings((s) => s.accent);
  const accent2 = useSettings((s) => s.accent2);
  const tier = usePerfTier();
  const covered = useStore(wmStore, (s) => s.windows.some((w) => !w.minimized && (w.maximized || w.fullscreen)));
  const [img, setImg] = useState<string | null>(null);

  useEffect(() => {
    if (!wallpaper.startsWith('vfs:')) {
      setImg(null);
      return;
    }
    let url: string | null = null;
    vfs
      .readBlob(wallpaper.slice(4))
      .then((b) => {
        url = URL.createObjectURL(b);
        setImg(url);
      })
      .catch(() => setImg(null));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [wallpaper]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || img) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const q = QUALITY[tier];
    const dpr = Math.min(window.devicePixelRatio || 1, tier === 'high' ? 1.5 : 1);
    let W = 0;
    let H = 0;
    const light = theme === 'light';
    const seed = { s: 12345 };
    const stars: { x: number; y: number; r: number; tw: number }[] = [];
    const particles: Particle[] = [];
    const pointer = { x: -9999, y: -9999, t: 0 };

    const resize = () => {
      W = window.innerWidth;
      H = window.innerHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars.length = 0;
      seed.s = 12345;
      const n = Math.round((W * H) / 9000);
      for (let i = 0; i < n; i++) stars.push({ x: rand(seed) * W, y: rand(seed) * H, r: rand(seed) * 1.2 + 0.2, tw: rand(seed) * 6.28 });
      particles.length = 0;
      const pc = particlesOn && wallpaper !== 'minimal' ? q.particles : 0;
      for (let i = 0; i < pc; i++)
        particles.push({
          x: rand(seed) * W,
          y: rand(seed) * H,
          vx: (rand(seed) - 0.5) * 0.25,
          vy: (rand(seed) - 0.5) * 0.25 - 0.05,
          r: rand(seed) * 1.8 + 0.6,
          a: rand(seed) * 0.6 + 0.25,
          hue: rand(seed),
        });
    };
    resize();
    window.addEventListener('resize', resize);
    const onPtr = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.t = performance.now();
    };
    window.addEventListener('pointermove', onPtr, { passive: true });
    const offHands = subscribeHands((f) => {
      const h = f.hands[0];
      if (h) {
        pointer.x = h.screen.x;
        pointer.y = h.screen.y;
        pointer.t = performance.now();
      }
    });

    const bg = () => {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      if (light) {
        g.addColorStop(0, '#eef1fd');
        g.addColorStop(1, '#d8def7');
      } else {
        g.addColorStop(0, '#04050f');
        g.addColorStop(1, '#070a1c');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    };

    const blob = (x: number, y: number, r: number, color: string, alpha: number) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color + Math.round(alpha * 255).toString(16).padStart(2, '0'));
      g.addColorStop(1, color + '00');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    };

    const draw = (t: number) => {
      const time = t / 1000;
      bg();
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
      if (wallpaper === 'nebula' || wallpaper === 'minimal') {
        const a = light ? 0.28 : wallpaper === 'minimal' ? 0.22 : 0.42;
        blob(W * (0.28 + Math.sin(time * 0.05) * 0.04), H * 0.35, Math.max(W, H) * 0.55, accent, a);
        blob(W * (0.75 + Math.cos(time * 0.04) * 0.05), H * 0.62, Math.max(W, H) * 0.5, accent2, a * 0.9);
        if (wallpaper === 'nebula') {
          blob(W * 0.55, H * (0.2 + Math.sin(time * 0.07) * 0.05), Math.max(W, H) * 0.3, '#22d3ee', a * 0.35);
          blob(W * 0.15, H * 0.85, Math.max(W, H) * 0.35, '#e86bff', a * 0.3);
        }
      } else if (wallpaper === 'aurora') {
        for (let b = 0; b < 4; b++) {
          ctx.beginPath();
          const base = H * (0.25 + b * 0.12);
          ctx.moveTo(0, H);
          for (let x = 0; x <= W; x += 24) {
            const y = base + Math.sin(x * 0.004 + time * (0.25 + b * 0.07) + b) * 60 + Math.sin(x * 0.011 + time * 0.4) * 18;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(W, H);
          ctx.closePath();
          const g = ctx.createLinearGradient(0, base - 80, 0, base + 260);
          const col = [accent, '#22d3ee', accent2, '#34d399'][b];
          g.addColorStop(0, col + (light ? '30' : '55'));
          g.addColorStop(1, col + '00');
          ctx.fillStyle = g;
          ctx.fill();
        }
      } else if (wallpaper === 'horizon') {
        const cx = W * 0.5;
        const cy = H * 1.35;
        const R = Math.max(W, H) * 0.95;
        blob(cx, cy - R * 0.98, R * 0.7, accent2, light ? 0.25 : 0.4);
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        const g = ctx.createLinearGradient(0, cy - R, 0, H);
        g.addColorStop(0, light ? '#b9c6ff' : '#1a2350');
        g.addColorStop(1, light ? '#e6eaff' : '#05060f');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = accent + 'cc';
        ctx.shadowColor = accent;
        ctx.shadowBlur = 24;
        ctx.beginPath();
        ctx.arc(cx, cy, R, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else if (wallpaper === 'grid') {
        blob(W * 0.5, H * 0.45, Math.max(W, H) * 0.55, accent, light ? 0.18 : 0.3);
        ctx.strokeStyle = (light ? '#3b4bb0' : accent) + '30';
        ctx.lineWidth = 1;
        const horizon = H * 0.55;
        const off = (time * 30) % 40;
        for (let i = 0; i < 24; i++) {
          const y = horizon + Math.pow((i * 40 + off) / 960, 2) * (H - horizon) * 2.4;
          if (y > H) break;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
        for (let i = -20; i <= 20; i++) {
          ctx.beginPath();
          ctx.moveTo(W / 2 + i * 30, horizon);
          ctx.lineTo(W / 2 + i * 260, H);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      if (!light && wallpaper !== 'minimal') {
        for (const s of stars) {
          const tw = 0.55 + Math.sin(time * 1.3 + s.tw) * 0.45;
          ctx.fillStyle = `rgba(220,230,255,${0.5 * tw})`;
          ctx.fillRect(s.x, s.y, s.r, s.r);
        }
      }
      const active = t - pointer.t < 4000;
      for (const p of particles) {
        if (motion) {
          if (active) {
            const dx = pointer.x - p.x;
            const dy = pointer.y - p.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < 220 * 220 && d2 > 1) {
              const f = 0.012 / Math.sqrt(d2);
              p.vx += dx * f;
              p.vy += dy * f;
            }
          }
          p.vx *= 0.985;
          p.vy *= 0.985;
          p.vx += (Math.random() - 0.5) * 0.01;
          p.vy += (Math.random() - 0.5) * 0.01 - 0.0008;
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < -10) p.x = W + 10;
          if (p.x > W + 10) p.x = -10;
          if (p.y < -10) p.y = H + 10;
          if (p.y > H + 10) p.y = -10;
        }
        const col = p.hue < 0.5 ? accent : accent2;
        ctx.globalAlpha = p.a * (light ? 0.6 : 1);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        if (!light && tier !== 'low') {
          ctx.globalAlpha = p.a * 0.15;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    let raf = 0;
    let last = 0;
    const frameGap = tier === 'low' ? 1000 / 20 : 1000 / 30;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || covered) return;
      if (t - last < frameGap) return;
      last = t;
      draw(t);
    };
    if (motion && wallpaper !== 'minimal') raf = requestAnimationFrame(loop);
    else draw(performance.now());
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPtr);
      offHands();
    };
  }, [wallpaper, particlesOn, theme, motion, accent, accent2, tier, covered, img]);

  return (
    <div className="wallpaper" aria-hidden>
      {img ? <img src={img} alt="" /> : <canvas ref={canvas} />}
      <div className="wallpaper-vignette" />
    </div>
  );
}
