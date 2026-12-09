import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'musiclib',
  name: 'Musikbibliothek',
  description: 'Sounds, Aufnahmen, eigene Instrumente und Effekt-Presets durchsuchen, anhören und verwalten.',
  category: 'musik',
  order: 65,
  dock: false,
  defaultSize: { w: 1040, h: 680 },
  minSize: { w: 620, h: 420 },
  fileTypes: ['.wav', '.mp3', '.ogg', '.webm', '.m4a', '.flac'],
  keywords: ['musik', 'sounds', 'samples', 'bibliothek', 'audio', 'wav', 'mp3', 'presets', 'instrumente'],
  icon: {
    from: '#f59e0b',
    to: '#ef4444',
    glyph: (
      <>
        <rect x="4" y="4" width="3.5" height="16" rx="1" />
        <rect x="10" y="4" width="3.5" height="16" rx="1" />
        <path d="m16.5 5.2 3.4-.9 3.1 15.4-3.4.9z" transform="translate(-2 0)" />
      </>
    ),
  },
  load: () => import('./App'),
};

export default manifest;
