// Standard MIDI File (SMF) writer and reader, written from the specification.
// Writer: format 1, 480 ticks per quarter. Reader: formats 0 and 1, running
// status, meta and sysex events, note-on with velocity 0 as note-off.
import { gmProgram, patchFromGm } from './instruments';
import { newProject, newTrack, nid, TRACK_COLORS, type MusicProject, type NoteEv, type Track } from './project';

export const PPQ = 480;

class Writer {
  bytes: number[] = [];
  u8(n: number) {
    this.bytes.push(n & 0xff);
  }
  u16(n: number) {
    this.u8(n >> 8);
    this.u8(n);
  }
  u32(n: number) {
    this.u8(n >>> 24);
    this.u8(n >>> 16);
    this.u8(n >>> 8);
    this.u8(n);
  }
  vlq(n: number) {
    let v = Math.max(0, Math.round(n));
    const out = [v & 0x7f];
    v >>>= 7;
    while (v > 0) {
      out.unshift((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    for (const b of out) this.u8(b);
  }
  str(s: string) {
    for (const b of new TextEncoder().encode(s)) this.u8(b);
  }
}

interface Ev {
  tick: number;
  order: number;
  data: number[];
}

function chunk(w: Writer, id: string, body: number[]) {
  w.str(id);
  w.u32(body.length);
  for (const b of body) w.u8(b);
}

function trackBody(events: Ev[]): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const w = new Writer();
  let last = 0;
  for (const e of events) {
    w.vlq(e.tick - last);
    last = e.tick;
    for (const b of e.data) w.u8(b);
  }
  w.vlq(0);
  w.u8(0xff);
  w.u8(0x2f);
  w.u8(0);
  return w.bytes;
}

function metaText(type: number, s: string): number[] {
  const t = new Writer();
  t.str(s.slice(0, 120));
  const w = new Writer();
  w.u8(0xff);
  w.u8(type);
  w.vlq(t.bytes.length);
  return [...w.bytes, ...t.bytes];
}

/** Export a project as a Standard MIDI File (format 1). */
export function writeMidi(p: MusicProject): Uint8Array {
  const w = new Writer();
  const tracks = p.tracks.filter((t) => t.notes.length > 0 || p.tracks.length === 1);
  chunk(w, 'MThd', [0, 0, 0, 1, (tracks.length + 1) >> 8, (tracks.length + 1) & 0xff, PPQ >> 8, PPQ & 0xff]);
  const tempo = Math.round(60000000 / p.bpm);
  const den = 2; // quarter notes
  const conductor: Ev[] = [
    { tick: 0, order: 0, data: metaText(0x03, p.name) },
    { tick: 0, order: 1, data: [0xff, 0x51, 3, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff] },
    { tick: 0, order: 2, data: [0xff, 0x58, 4, p.beatsPerBar, den, 24, 8] },
  ];
  chunk(w, 'MTrk', trackBody(conductor));
  let ch = 0;
  for (const t of tracks) {
    const gm = gmProgram(t.patch);
    let channel = 9;
    if (!gm.drums) {
      channel = ch;
      ch = (ch + 1) % 16;
      if (ch === 9) ch = 10;
    }
    const evs: Ev[] = [{ tick: 0, order: 0, data: metaText(0x03, t.name) }];
    if (!gm.drums) evs.push({ tick: 0, order: 1, data: [0xc0 | channel, gm.program & 0x7f] });
    evs.push({ tick: 0, order: 2, data: [0xb0 | channel, 7, Math.round(Math.min(1, t.volume) * 127)] });
    evs.push({ tick: 0, order: 3, data: [0xb0 | channel, 10, Math.round((t.pan + 1) * 63.5)] });
    for (const n of t.notes) {
      const on = Math.round(n.t * PPQ);
      const off = Math.max(on + 1, Math.round((n.t + n.d) * PPQ));
      const vel = Math.max(1, Math.min(127, Math.round(n.v * 127)));
      // note-offs sort before note-ons on the same tick
      evs.push({ tick: on, order: 5, data: [0x90 | channel, n.m & 0x7f, vel] });
      evs.push({ tick: off, order: 4, data: [0x80 | channel, n.m & 0x7f, 64] });
    }
    chunk(w, 'MTrk', trackBody(evs));
  }
  return new Uint8Array(w.bytes);
}

export interface MidiTrackData {
  name: string;
  channel: number;
  program: number;
  notes: { t: number; d: number; m: number; v: number }[];
}

export interface MidiData {
  format: number;
  ppq: number;
  bpm: number;
  beatsPerBar: number;
  name: string;
  tracks: MidiTrackData[];
}

/** Parse a Standard MIDI File. Times are converted to beats. */
export function readMidi(bytes: Uint8Array): MidiData {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const tag = () => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 14 || tag() !== 'MThd') throw new Error('Keine MIDI-Datei');
  const hlen = v.getUint32(4);
  const format = v.getUint16(8);
  const ntrk = v.getUint16(10);
  const div = v.getUint16(12);
  if (div & 0x8000) throw new Error('SMPTE-Zeitbasis wird nicht unterstützt');
  const ppq = div || 480;
  o = 8 + hlen;
  let bpm = 120;
  let tempoSet = false;
  let beatsPerBar = 4;
  let songName = '';
  // collect notes per (track, channel)
  const groups = new Map<string, MidiTrackData>();
  for (let tr = 0; tr < ntrk && o + 8 <= bytes.length; tr++) {
    if (tag() !== 'MTrk') {
      // skip unknown chunks
      const size = v.getUint32(o + 4);
      o += 8 + size;
      tr--;
      continue;
    }
    const size = v.getUint32(o + 4);
    let p = o + 8;
    const end = Math.min(bytes.length, p + size);
    o = end;
    let tick = 0;
    let status = 0;
    let trackName = '';
    const programs = new Map<number, number>();
    const open = new Map<string, { tick: number; vel: number }[]>();
    const vlq = () => {
      let n = 0;
      for (let i = 0; i < 4 && p < end; i++) {
        const b = bytes[p++];
        n = (n << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return n;
    };
    const group = (ch: number): MidiTrackData => {
      const key = `${tr}:${ch}`;
      let g = groups.get(key);
      if (!g) {
        g = { name: trackName, channel: ch, program: programs.get(ch) ?? 0, notes: [] };
        groups.set(key, g);
      }
      return g;
    };
    const noteOff = (ch: number, m: number) => {
      const k = `${ch}:${m}`;
      const st = open.get(k);
      const s = st?.shift();
      if (!s) return;
      group(ch).notes.push({ t: s.tick / ppq, d: Math.max(1, tick - s.tick) / ppq, m, v: s.vel / 127 });
    };
    while (p < end) {
      tick += vlq();
      let b = bytes[p];
      if (b & 0x80) {
        p++;
        if (b < 0xf0) status = b;
      } else b = status;
      if (b === 0xff) {
        const type = bytes[p++];
        const len = vlq();
        const data = bytes.subarray(p, p + len);
        p += len;
        if (type === 0x51 && len === 3 && !tempoSet) {
          bpm = Math.round((60000000 / ((data[0] << 16) | (data[1] << 8) | data[2])) * 100) / 100;
          tempoSet = true;
        } else if (type === 0x58 && len >= 2) beatsPerBar = Math.max(1, Math.min(12, Math.round(data[0] * (4 / Math.pow(2, data[1])))));
        else if (type === 0x03) {
          const s = new TextDecoder().decode(data).trim();
          if (tr === 0 && !songName) songName = s;
          trackName = s;
        } else if (type === 0x2f) break;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        p += vlq();
        continue;
      }
      const kind = b & 0xf0;
      const ch = b & 0x0f;
      const d1 = bytes[p++];
      const twoBytes = kind !== 0xc0 && kind !== 0xd0;
      const d2 = twoBytes ? bytes[p++] : 0;
      if (kind === 0x90 && d2 > 0) {
        const k = `${ch}:${d1}`;
        if (!open.has(k)) open.set(k, []);
        open.get(k)!.push({ tick, vel: d2 });
        group(ch);
      } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) noteOff(ch, d1);
      else if (kind === 0xc0) {
        programs.set(ch, d1);
        const g = groups.get(`${tr}:${ch}`);
        if (g && g.notes.length === 0) g.program = d1;
      }
    }
    // close hanging notes at the track end
    for (const [k, st] of open) {
      const [ch, m] = k.split(':').map(Number);
      while (st.length) {
        const s = st.shift()!;
        group(ch).notes.push({ t: s.tick / ppq, d: Math.max(ppq / 4, tick - s.tick) / ppq, m, v: s.vel / 127 });
      }
    }
    for (const g of groups.values()) if (!g.name) g.name = trackName;
  }
  const tracks = [...groups.values()].filter((g) => g.notes.length > 0);
  for (const t of tracks) t.notes.sort((a, b) => a.t - b.t || a.m - b.m);
  return { format, ppq, bpm, beatsPerBar, name: songName, tracks };
}

/** Build a project from parsed MIDI data. */
export function midiToProject(data: MidiData, fallbackName: string): MusicProject {
  const p = newProject(data.name || fallbackName);
  const tracks: Track[] = data.tracks.slice(0, 32).map((mt, i) => {
    const patch = patchFromGm(mt.program, mt.channel === 9);
    const t = newTrack(patch.engine === 'drums' ? 'drums' : 'piano', i, patch);
    const notes: NoteEv[] = mt.notes.slice(0, 50000).map((n) => ({ id: nid(), t: Math.round(n.t * 1000) / 1000, d: Math.round(n.d * 1000) / 1000, m: n.m, v: Math.round(n.v * 100) / 100 }));
    return { ...t, name: mt.name || t.name, color: TRACK_COLORS[i % TRACK_COLORS.length], notes };
  });
  return { ...p, bpm: Math.max(30, Math.min(300, data.bpm)), beatsPerBar: data.beatsPerBar, tracks: tracks.length ? tracks : p.tracks };
}
