// WAV (RIFF PCM) encoder, 16 or 24 bit, with triangular dither for 16 bit.

export function encodeWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24 = 16): ArrayBuffer {
  const nch = Math.max(1, channels.length);
  const len = channels[0]?.length ?? 0;
  const bytes = bits / 8;
  const blockAlign = nch * bytes;
  const dataSize = len * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bits, true);
  str(36, 'data');
  v.setUint32(40, dataSize, true);
  let o = 44;
  let seed = 22695477;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const max = bits === 16 ? 32767 : 8388607;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nch; c++) {
      let s = channels[c]?.[i] ?? 0;
      if (bits === 16) s += (rnd() - rnd()) / 32768;
      s = Math.max(-1, Math.min(1, s));
      const q = Math.round(s * max);
      if (bits === 16) v.setInt16(o, q, true);
      else {
        v.setUint8(o, q & 0xff);
        v.setUint8(o + 1, (q >> 8) & 0xff);
        v.setUint8(o + 2, (q >> 16) & 0xff);
      }
      o += bytes;
    }
  }
  return buf;
}

export function audioBufferToWav(b: AudioBuffer, bits: 16 | 24 = 16): Blob {
  const chans: Float32Array[] = [];
  for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c));
  return new Blob([encodeWav(chans, b.sampleRate, bits)], { type: 'audio/wav' });
}

/** Read back a PCM WAV (used by tests and sample import checks). */
export function decodeWavInfo(buf: ArrayBuffer): { channels: number; sampleRate: number; bits: number; frames: number } {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Keine WAV-Datei');
  let o = 12;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  while (o + 8 <= buf.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      channels = v.getUint16(o + 10, true);
      sampleRate = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
    } else if (id === 'data') {
      return { channels, sampleRate, bits, frames: size / (channels * (bits / 8)) };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('WAV ohne Daten');
}
