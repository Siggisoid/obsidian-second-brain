// AIR DJ manifest. The audio engine and UI load only when the window opens.
import { vfs } from '../../core/storage/vfs';
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';

const AUDIO = /\.(wav|mp3|ogg|oga|m4a|aac|flac|webm|opus)$/i;

const manifest: AppManifest = {
  id: 'airdj',
  name: 'AIR DJ',
  description: 'Zwei Decks mit Wellenform, Sync, Loops, Hotcues, EQ, Effekten und Crossfader. Mit Händen, Maus, Tastatur oder Touch mixen und den Mix als WAV aufnehmen.',
  category: 'air',
  icon: {
    from: '#e86bff',
    to: '#22d3ee',
    glyph: (
      <>
        <circle cx="7.5" cy="12" r="4.5" />
        <circle cx="7.5" cy="12" r="1" />
        <circle cx="16.5" cy="12" r="4.5" />
        <circle cx="16.5" cy="12" r="1" />
        <path d="M10 20h4M12 17.5V20" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 1320, h: 820 },
  minSize: { w: 1000, h: 600 },
  singleInstance: true,
  keywords: ['dj', 'mixen', 'mix', 'decks', 'crossfader', 'plattenspieler', 'party', 'bpm', 'musik', 'air'],
  dock: false,
  order: 80,
  actions: [
    {
      id: 'airdj.loadTrack',
      title: 'Track in AIR DJ laden',
      description: 'Sucht eine Audiodatei nach Namen im Speicher und lädt sie in Deck A oder B von AIR DJ.',
      params: [
        { name: 'name', type: 'string', description: 'Name oder Teil des Dateinamens', required: true },
        { name: 'deck', type: 'string', description: 'Deck A oder B', enum: ['A', 'B'] },
      ],
      run: async (p) => {
        await vfs.ready();
        const q = String(p.name).trim().toLowerCase();
        if (!q) return { ok: false, message: 'Kein Name angegeben' };
        const hit = vfs
          .walk('/', (n) => n.kind === 'file' && AUDIO.test(n.name) && n.name.toLowerCase().includes(q))
          .map((n) => vfs.pathOf(n))
          .find((path) => !path.startsWith('/Papierkorb/'));
        if (!hit) return { ok: false, message: `Keine Audiodatei mit "${String(p.name)}" gefunden` };
        const deck = p.deck === 'B' ? 'B' : p.deck === 'A' ? 'A' : undefined;
        openApp('airdj', { path: hit, deck }, 'ai');
        return { ok: true, message: `${hit} wird in AIR DJ${deck ? ` (Deck ${deck})` : ''} geladen` };
      },
    },
  ],
};

export default manifest;
