// KI-Assistent app manifest. The engine itself is initialised by the shell.
import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'assistant',
  name: 'Assistent',
  description: 'Dein INFINITI-Assistent: Fragen, Recherche, Texte, Notizen und Steuerung per Sprache oder Text.',
  category: 'system',
  icon: {
    from: '#4f8cff',
    to: '#9b6bff',
    glyph: (
      <>
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="9.4" cy="11" r="1.2" fill="currentColor" />
        <circle cx="14.6" cy="11" r="1.2" fill="currentColor" />
        <path d="M9.5 14.6c1.5 1.1 3.5 1.1 5 0" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 560, h: 680 },
  minSize: { w: 360, h: 420 },
  singleInstance: true,
  dock: true,
  order: 5,
  keywords: ['ki', 'ai', 'chat', 'frage', 'hilfe', 'orb', 'recherche'],
};

export default manifest;
