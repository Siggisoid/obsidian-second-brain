// Double-clap detector. Analyses the microphone signal locally: a clap is a
// short, sharp peak far above the running noise floor that decays quickly.
// Two claps 150 to 700 ms apart trigger the callback.

export interface ClapState {
  stop(): void;
}

export interface ClapDetectorCore {
  push(peak: number, t: number): boolean;
}

/** Pure detection logic, testable without audio hardware. */
export function createClapCore(getSensitivity: () => number): ClapDetectorCore {
  let floor = 0.01;
  let lastClap = -1e9;
  let inPeak = false;
  let peakStart = 0;
  let firstClapAt = -1e9;
  return {
    push(peak: number, t: number): boolean {
      const sens = Math.min(1, Math.max(0, getSensitivity()));
      const ratio = 9 - sens * 5; // 4..9 times above the noise floor
      const minAbs = 0.32 - sens * 0.2; // 0.12..0.32 absolute peak
      const isPeak = peak > floor * ratio && peak > minAbs;
      if (!inPeak) floor = floor * 0.97 + peak * 0.03;
      let fired = false;
      if (isPeak && !inPeak) {
        inPeak = true;
        peakStart = t;
      } else if (!isPeak && inPeak) {
        inPeak = false;
        const dur = t - peakStart;
        // Claps are short; speech and music sustain.
        if (dur < 120 && t - lastClap > 120) {
          if (t - firstClapAt > 150 && t - firstClapAt < 700) {
            fired = true;
            firstClapAt = -1e9;
          } else firstClapAt = t;
          lastClap = t;
        }
      }
      if (inPeak && t - peakStart > 300) inPeak = false;
      return fired;
    },
  };
}

export async function detectClap(
  micId: string,
  getSensitivity: () => number,
  onLevel: (level: number) => void,
  onDoubleClap: () => void,
): Promise<ClapState> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: micId ? { exact: micId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const core = createClapCore(getSensitivity);
  let levelTick = 0;
  const timer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > peak) peak = v;
    }
    if (++levelTick % 4 === 0) onLevel(peak);
    if (core.push(peak, performance.now())) onDoubleClap();
  }, 12);
  return {
    stop() {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
