import type { AppManifest } from '../types';
import { isStudioMounted, sendMusicCommand, type InstrumentTab } from './commands';

const INSTRUMENT_KINDS = ['piano', 'guitar', 'synth'] as const;

async function toStudio(cmd: Parameters<typeof sendMusicCommand>[0]) {
  if (!isStudioMounted()) {
    // dynamic import: the window manager imports the app registry, which imports this manifest
    const { openApp } = await import('../../shell/wm');
    openApp('airmusic', undefined, 'system');
  }
  sendMusicCommand(cmd);
}

const manifest: AppManifest = {
  id: 'airmusic',
  name: 'AIR Music Studio',
  description: 'Klavier, Gitarre, Schlagzeug und Synthesizer per Hand, Maus, Tastatur oder MIDI spielen, aufnehmen und als WAV oder MIDI exportieren.',
  category: 'musik',
  order: 60,
  dock: true,
  singleInstance: true,
  handMode: 'pointer',
  defaultSize: { w: 1280, h: 800 },
  minSize: { w: 760, h: 520 },
  fileTypes: ['.imusic', '.mid', '.midi', '.iinst', '.ipreset'],
  keywords: ['musik', 'klavier', 'piano', 'gitarre', 'schlagzeug', 'drums', 'synthesizer', 'synth', 'aufnahme', 'midi', 'daw', 'instrument'],
  icon: {
    from: '#ec4899',
    to: '#8b5cf6',
    glyph: (
      <>
        <path d="M9 18V5l11-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="17" cy="16" r="3" />
      </>
    ),
  },
  load: () => import('./App'),
  actions: [
    {
      id: 'music.playNote',
      title: 'Note spielen',
      description: 'Spielt eine einzelne Note, z. B. C4, Fis3 oder Bb2.',
      params: [
        { name: 'note', type: 'string', description: 'Note mit Oktave, z. B. C4', required: true },
        { name: 'instrument', type: 'string', description: 'piano, guitar oder synth', enum: [...INSTRUMENT_KINDS] },
        { name: 'seconds', type: 'number', description: 'Dauer in Sekunden (Standard 1.2)' },
      ],
      run: async (p) => {
        const { quickNote } = await import('../../audio/quick');
        return quickNote(String(p.note), (p.instrument as (typeof INSTRUMENT_KINDS)[number]) ?? 'piano', p.seconds === undefined ? 1.2 : Number(p.seconds));
      },
    },
    {
      id: 'music.playChord',
      title: 'Akkord spielen',
      description: 'Spielt einen Akkord, z. B. C, Am, G7, Cmaj7, C-Dur oder a-Moll.',
      params: [
        { name: 'chord', type: 'string', description: 'Akkordsymbol', required: true },
        { name: 'instrument', type: 'string', description: 'piano, guitar oder synth', enum: [...INSTRUMENT_KINDS] },
      ],
      run: async (p) => {
        const { quickChord } = await import('../../audio/quick');
        return quickChord(String(p.chord), (p.instrument as (typeof INSTRUMENT_KINDS)[number]) ?? 'piano');
      },
    },
    {
      id: 'music.setTempo',
      title: 'Tempo setzen',
      description: 'Setzt das Tempo im AIR Music Studio (30 bis 300 BPM).',
      params: [{ name: 'bpm', type: 'number', description: 'Schläge pro Minute', required: true }],
      run: async (p) => {
        const bpm = Math.round(Number(p.bpm));
        if (!(bpm >= 30 && bpm <= 300)) return { ok: false, message: 'Tempo muss zwischen 30 und 300 BPM liegen' };
        await toStudio({ type: 'tempo', bpm });
        return { ok: true, message: `Tempo ${bpm} BPM` };
      },
    },
    {
      id: 'music.openInstrument',
      title: 'Instrument öffnen',
      description: 'Öffnet das AIR Music Studio mit Klavier, Gitarre, Schlagzeug, Synthesizer oder dem Instrument-Editor.',
      params: [{ name: 'instrument', type: 'string', description: 'piano, guitar, drums, synth oder editor', enum: ['piano', 'guitar', 'drums', 'synth', 'editor'], required: true }],
      run: async (p) => {
        await toStudio({ type: 'instrument', instrument: p.instrument as InstrumentTab });
        return { ok: true };
      },
    },
    {
      id: 'music.transport',
      title: 'Wiedergabe steuern',
      description: 'Startet oder stoppt die Wiedergabe im AIR Music Studio oder springt zum Anfang.',
      params: [{ name: 'command', type: 'string', description: 'play, stop oder rewind', enum: ['play', 'stop', 'rewind'], required: true }],
      run: async (p) => {
        await toStudio({ type: 'transport', command: p.command as 'play' | 'stop' | 'rewind' });
        return { ok: true };
      },
    },
    {
      id: 'music.metronome',
      title: 'Metronom ein/aus',
      description: 'Schaltet das Metronom im AIR Music Studio ein oder aus.',
      params: [{ name: 'on', type: 'boolean', description: 'true zum Einschalten', required: true }],
      run: async (p) => {
        await toStudio({ type: 'metronome', on: !!p.on });
        return { ok: true };
      },
    },
    {
      id: 'music.startRecording',
      title: 'Aufnahme starten',
      description: 'Startet die Aufnahme auf der gewählten Spur (mit einem Takt Vorzähler).',
      run: async () => {
        await toStudio({ type: 'record', on: true });
        return { ok: true };
      },
    },
    {
      id: 'music.stopRecording',
      title: 'Aufnahme stoppen',
      description: 'Beendet die laufende Aufnahme im AIR Music Studio.',
      run: () => {
        if (!isStudioMounted()) return { ok: false, message: 'Das AIR Music Studio ist nicht geöffnet' };
        sendMusicCommand({ type: 'record', on: false });
        return { ok: true };
      },
    },
  ],
};

export default manifest;
