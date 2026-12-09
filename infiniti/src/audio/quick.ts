// Play notes and chords without opening the studio (assistant, voice, AIR
// Control). Shares the global audio context and master bus.
import { getAudioContext, getMasterInput, resumeAudio } from '../core/audio';
import { registerStopper } from '../core/killswitch';
import { Channel } from './fx';
import { createInstrument, defaultPatch, type InstrumentKind } from './instruments';
import { chordNotes, guitarVoicing, parseChord, parseNote, TUNINGS } from './theory';
import type { GuitarInstrument } from './voices/guitar';
import type { Instrument } from './voices/types';

const insts = new Map<InstrumentKind, Instrument>();
let channel: Channel | null = null;

function inst(kind: InstrumentKind): Instrument {
  const ctx = getAudioContext();
  if (!channel) channel = new Channel(ctx, getMasterInput(), { reverbMix: 0.18 });
  let i = insts.get(kind);
  if (!i) {
    i = createInstrument(ctx, channel.input, defaultPatch(kind));
    insts.set(kind, i);
  }
  return i;
}

async function ready(): Promise<boolean> {
  const ctx = await resumeAudio();
  return ctx.state === 'running';
}

export async function quickNote(note: string, kind: InstrumentKind = 'piano', seconds = 1.2): Promise<{ ok: boolean; message: string }> {
  const m = parseNote(note);
  if (m === null) return { ok: false, message: `Unbekannte Note "${note}" (Beispiele: C4, Fis3, Bb2)` };
  if (!(await ready())) return { ok: false, message: 'Audio ist noch gesperrt: einmal in INFINITI klicken, dann erneut versuchen.' };
  const i = inst(kind);
  const ctx = getAudioContext();
  const h = i.noteOn(m, 0.8);
  h.release(ctx.currentTime + Math.max(0.1, Math.min(8, seconds)));
  return { ok: true, message: `Note ${note} gespielt` };
}

export async function quickChord(symbol: string, kind: InstrumentKind = 'piano', seconds = 1.8): Promise<{ ok: boolean; message: string }> {
  const c = parseChord(symbol);
  if (!c) return { ok: false, message: `Unbekannter Akkord "${symbol}" (Beispiele: C, Am, G7, C-Dur, a-Moll)` };
  if (!(await ready())) return { ok: false, message: 'Audio ist noch gesperrt: einmal in INFINITI klicken, dann erneut versuchen.' };
  const ctx = getAudioContext();
  if (kind === 'guitar') {
    const g = inst('guitar') as GuitarInstrument;
    const tuning = TUNINGS.standard.notes;
    g.strum(guitarVoicing(c, tuning), 'down', 0.8, 0.018);
    return { ok: true, message: `Akkord ${c.name} gespielt` };
  }
  const i = inst(kind === 'drums' ? 'piano' : kind);
  const end = ctx.currentTime + Math.max(0.2, Math.min(8, seconds));
  for (const m of chordNotes(c, 4)) i.noteOn(m, 0.72).release(end);
  return { ok: true, message: `Akkord ${c.name} gespielt` };
}

registerStopper('musik-schnellwiedergabe', () => {
  for (const i of insts.values()) i.allOff();
});
