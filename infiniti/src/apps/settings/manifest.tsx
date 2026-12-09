// Einstellungen: design, desktop, hands, voice, audio, AI, storage, privacy,
// performance, updates and about.
import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'settings',
  name: 'Einstellungen',
  description: 'Design, Kamera, Mikrofon, Handsteuerung, Audio, KI, Speicher, Datenschutz, Leistung und Updates.',
  category: 'system',
  icon: {
    from: '#64748b',
    to: '#334155',
    glyph: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 980, h: 700 },
  minSize: { w: 420, h: 420 },
  singleInstance: true,
  dock: true,
  order: 200,
  keywords: ['optionen', 'konfiguration', 'datenschutz', 'backup', 'kamera', 'mikrofon', 'design', 'ki', 'update'],
};

export default manifest;
