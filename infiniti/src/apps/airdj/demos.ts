// Two generated demo loops for AIR DJ, rendered offline with INFINITI's own
// drum and synth engine (no samples, no download). Each loop is 16 bars with
// a drums-only intro and outro, so they are easy to mix into each other.
import { renderProject } from '../../audio/render';
import { newProject, newTrack, nid, type MusicProject, type NoteEv, type Track } from '../../audio/project';
import { synthPreset } from '../../audio/voices/synth';
import { audioBufferToWav } from '../../audio/wav';

export interface DemoLoop {
  name: string;
  bpm: number;
  /** Hot cues in seconds (intro, drop, break, outro). */
  cues: number[];
  build: () => MusicProject;
}

const KICK = 36;
const CLAP = 39;
const HH = 42;
const OH = 46;
const BARS = 16;

const n = (t: number, d: number, m: number, v: number): NoteEv => ({ id: nid('n'), t, d, m, v });

function synthTrack(preset: string, index: number, volume: number): Track {
  const t = newTrack('synth', index, { engine: 'synth', preset, params: synthPreset(preset).params });
  t.volume = volume;
  return t;
}

function drums(index: number, opts: { clapFrom: number; openHats: boolean; ghost: boolean }): Track {
  const t = newTrack('drums', index);
  t.volume = 0.85;
  for (let bar = 0; bar < BARS; bar++) {
    const b = bar * 4;
    for (let q = 0; q < 4; q++) t.notes.push(n(b + q, 0.25, KICK, q === 0 ? 1 : 0.92));
    if (bar >= opts.clapFrom && bar < BARS - 2) {
      t.notes.push(n(b + 1, 0.25, CLAP, 0.8), n(b + 3, 0.25, CLAP, 0.85));
    }
    for (let e = 0; e < 8; e++) {
      const off = e % 2 === 1;
      if (opts.openHats && off) t.notes.push(n(b + e / 2, 0.25, OH, 0.45));
      else t.notes.push(n(b + e / 2, 0.125, HH, off ? 0.5 : 0.3));
    }
    if (opts.ghost && bar % 4 === 3) t.notes.push(n(b + 3.75, 0.125, KICK, 0.55));
  }
  return t;
}

function setup(name: string, bpm: number): MusicProject {
  const p = newProject(name);
  p.bpm = bpm;
  p.tracks = [];
  p.loop = { on: false, start: 0, end: BARS * 4 };
  return p;
}

/** Bars 4..11 carry the music; 0..3 and 12..15 are drums (and bass) only. */
const inMusic = (bar: number) => bar >= 4 && bar < 12;

function neonDrive(): MusicProject {
  const p = setup('Neon Drive', 124);
  p.tracks.push(drums(0, { clapFrom: 4, openHats: true, ghost: true }));
  // A minor: Am F C G, one chord per bar
  const roots = [45, 41, 48, 43];
  const chords = [
    [57, 60, 64],
    [53, 57, 60],
    [55, 60, 64],
    [55, 59, 62],
  ];
  const bass = synthTrack('deepBass', 1, 0.8);
  const pluck = synthTrack('pluck', 2, 0.55);
  for (let bar = 0; bar < BARS; bar++) {
    const b = bar * 4;
    const r = roots[bar % 4];
    if (bar >= 2) for (let e = 0; e < 4; e++) bass.notes.push(n(b + e + 0.5, 0.42, r, e === 0 ? 0.95 : 0.8));
    if (inMusic(bar)) {
      const c = chords[bar % 4];
      const arp = [c[0], c[1], c[2], c[1] + 12, c[2], c[1], c[0] + 12, c[2]];
      for (let s = 0; s < 16; s++) pluck.notes.push(n(b + s / 4, 0.22, arp[s % arp.length], s % 4 === 0 ? 0.8 : 0.6));
    }
  }
  p.tracks.push(bass, pluck);
  return p;
}

function midnightPulse(): MusicProject {
  const p = setup('Midnight Pulse', 128);
  p.tracks.push(drums(0, { clapFrom: 2, openHats: false, ghost: false }));
  // D minor: Dm Bb F C, two bars per chord in the pad
  const roots = [38, 46, 41, 36];
  const pads = [
    [62, 65, 69],
    [58, 62, 65],
    [60, 65, 69],
    [60, 64, 67],
  ];
  const bass = synthTrack('deepBass', 1, 0.78);
  const pad = synthTrack('warmPad', 2, 0.42);
  const lead = synthTrack('neonLead', 3, 0.4);
  const melody = [74, 72, 69, 72, 74, 77, 76, 72];
  for (let bar = 0; bar < BARS; bar++) {
    const b = bar * 4;
    const idx = Math.floor(bar / 2) % 4;
    const r = roots[idx];
    if (bar >= 4) for (let s = 0; s < 16; s++) if (s % 4 !== 0) bass.notes.push(n(b + s / 4, 0.2, s % 4 === 2 ? r + 12 : r, s % 4 === 2 ? 0.85 : 0.65));
    if (inMusic(bar) && bar % 2 === 0) for (const m of pads[idx]) pad.notes.push(n(b, 7.6, m, 0.6));
    if (bar >= 8 && bar < 12) for (let q = 0; q < 8; q++) lead.notes.push(n(b + q / 2, 0.42, melody[(bar * 8 + q) % melody.length], 0.7));
  }
  p.tracks.push(bass, pad, lead);
  return p;
}

const cuesFor = (bpm: number) => [0, 4, 8, 12].map((bar) => Math.round(((bar * 4 * 60) / bpm) * 1000) / 1000);

export const DEMO_LOOPS: DemoLoop[] = [
  { name: 'Neon Drive (Demo-Loop, 124 BPM)', bpm: 124, cues: cuesFor(124), build: neonDrive },
  { name: 'Midnight Pulse (Demo-Loop, 128 BPM)', bpm: 128, cues: cuesFor(128), build: midnightPulse },
];

export async function renderDemo(d: DemoLoop): Promise<Blob> {
  const project = d.build();
  const buf = await renderProject(project, { fromBeat: 0, toBeat: BARS * 4, tail: 0, master: 0.85 });
  return audioBufferToWav(buf);
}
