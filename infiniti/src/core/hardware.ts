// Hardware analysis and automatic performance tiering. Everything here uses
// standard browser APIs; values the browser hides are reported as unknown.
import { getSettings, useSettings, type PerfTier } from './settings';
import { createStore, useStore } from './store';

export interface HardwareReport {
  cpuCores: number | null;
  memoryGB: number | null;
  gpu: { vendor: string; renderer: string; webgl2: boolean; webgpu: boolean; maxTexture: number | null };
  storage: { usage: number | null; quota: number | null; persisted: boolean | null };
  cameras: number | null;
  microphones: number | null;
  audioOutputs: number | null;
  audio: { sampleRate: number | null };
  screen: { width: number; height: number; dpr: number; refreshHz: number | null };
  battery: { level: number; charging: boolean } | null;
  network: { online: boolean; type: string | null; downlinkMbps: number | null };
  benchmarkMs: number | null;
  tier: PerfTier;
}

export const hardwareStore = createStore<{ report: HardwareReport | null; running: boolean; autoTier: PerfTier }>({
  report: null,
  running: false,
  autoTier: guessTier(),
});

function guessTier(): PerfTier {
  if (typeof navigator === 'undefined') return 'medium';
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (cores >= 8 && mem >= 8) return 'high';
  if (cores <= 2 || mem <= 2) return 'low';
  return 'medium';
}

function gpuInfo(): HardwareReport['gpu'] {
  const out = { vendor: 'unbekannt', renderer: 'unbekannt', webgl2: false, webgpu: 'gpu' in navigator, maxTexture: null as number | null };
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') as WebGL2RenderingContext | null) ?? (c.getContext('webgl') as WebGLRenderingContext | null);
    if (gl) {
      out.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      out.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        out.vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL));
        out.renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
      } else {
        out.vendor = String(gl.getParameter(gl.VENDOR));
        out.renderer = String(gl.getParameter(gl.RENDERER));
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* no WebGL */
  }
  return out;
}

function measureRefresh(): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'undefined') return resolve(null);
    const times: number[] = [];
    const step = (t: number) => {
      times.push(t);
      if (times.length < 20) requestAnimationFrame(step);
      else {
        const d = (times[times.length - 1] - times[0]) / (times.length - 1);
        resolve(d > 0 ? Math.round(1000 / d) : null);
      }
    };
    requestAnimationFrame(step);
    setTimeout(() => resolve(null), 1500);
  });
}

/** Short CPU benchmark: fixed amount of float math, lower is faster. */
function cpuBenchmark(): number {
  const t0 = performance.now();
  let acc = 0;
  for (let i = 0; i < 3_000_000; i++) acc += Math.sin(i * 0.001) * Math.sqrt(i);
  if (acc === 42) console.log(acc);
  return performance.now() - t0;
}

export async function analyzeHardware(): Promise<HardwareReport> {
  hardwareStore.set({ running: true });
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number };
    getBattery?: () => Promise<{ level: number; charging: boolean }>;
  };
  let cameras: number | null = null;
  let mics: number | null = null;
  let outs: number | null = null;
  try {
    const devs = await navigator.mediaDevices?.enumerateDevices();
    if (devs) {
      cameras = devs.filter((d) => d.kind === 'videoinput').length;
      mics = devs.filter((d) => d.kind === 'audioinput').length;
      outs = devs.filter((d) => d.kind === 'audiooutput').length;
    }
  } catch {
    /* blocked */
  }
  let storage: HardwareReport['storage'] = { usage: null, quota: null, persisted: null };
  try {
    const est = await navigator.storage?.estimate();
    storage = { usage: est?.usage ?? null, quota: est?.quota ?? null, persisted: (await navigator.storage?.persisted?.()) ?? null };
  } catch {
    /* blocked */
  }
  let battery: HardwareReport['battery'] = null;
  try {
    const b = await nav.getBattery?.();
    if (b) battery = { level: b.level, charging: b.charging };
  } catch {
    /* unsupported */
  }
  let sampleRate: number | null = null;
  try {
    const OAC = window.OfflineAudioContext;
    sampleRate = OAC ? new OAC(1, 1, 48000).sampleRate : null;
    const ac = new AudioContext();
    sampleRate = ac.sampleRate;
    void ac.close();
  } catch {
    /* unsupported */
  }
  const bench = cpuBenchmark();
  const gpu = gpuInfo();
  const refreshHz = await measureRefresh();
  const cores = nav.hardwareConcurrency ?? null;
  const mem = nav.deviceMemory ?? null;
  let score = 0;
  score += bench < 40 ? 2 : bench < 90 ? 1 : 0;
  score += (cores ?? 4) >= 8 ? 2 : (cores ?? 4) >= 4 ? 1 : 0;
  score += (mem ?? 4) >= 8 ? 1 : 0;
  score += gpu.webgl2 ? 1 : 0;
  score += /swiftshader|llvmpipe|software/i.test(gpu.renderer) ? -3 : 0;
  const tier: PerfTier = score >= 5 ? 'high' : score >= 3 ? 'medium' : 'low';
  const report: HardwareReport = {
    cpuCores: cores,
    memoryGB: mem,
    gpu,
    storage,
    cameras,
    microphones: mics,
    audioOutputs: outs,
    audio: { sampleRate },
    screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio, refreshHz },
    battery,
    network: { online: navigator.onLine, type: nav.connection?.effectiveType ?? null, downlinkMbps: nav.connection?.downlink ?? null },
    benchmarkMs: Math.round(bench),
    tier,
  };
  hardwareStore.set({ report, running: false, autoTier: tier });
  return report;
}

/** The tier apps should use: the user's choice, or the measured one. */
export function perfTier(): PerfTier {
  const t = getSettings().performance.tier;
  return t === 'auto' ? hardwareStore.get().autoTier : t;
}

export function usePerfTier(): PerfTier {
  const auto = useStore(hardwareStore, (s) => s.autoTier);
  const t = useSettings((s) => s.performance.tier);
  return t === 'auto' ? auto : t;
}

/** Quality presets per tier, used by renderers and trackers. */
export const QUALITY: Record<PerfTier, { pixelRatio: number; particles: number; shadows: boolean; handFps: number; antialias: boolean }> = {
  low: { pixelRatio: 1, particles: 60, shadows: false, handFps: 15, antialias: false },
  medium: { pixelRatio: 1.5, particles: 140, shadows: true, handFps: 24, antialias: true },
  high: { pixelRatio: 2, particles: 260, shadows: true, handFps: 30, antialias: true },
};
