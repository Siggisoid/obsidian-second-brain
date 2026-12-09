import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'files',
  name: 'Dateien',
  description: 'Dateien und Ordner durchsuchen, ordnen, importieren und exportieren.',
  category: 'produktiv',
  order: 10,
  dock: true,
  singleInstance: false,
  keywords: ['explorer', 'finder', 'ordner', 'dateimanager', 'papierkorb', 'dokumente'],
  icon: {
    from: '#3b82f6',
    to: '#2563eb',
    glyph: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M3 10h18" />
      </>
    ),
  },
  defaultSize: { w: 1020, h: 640 },
  minSize: { w: 520, h: 360 },
  load: () => import('./App'),
};

export default manifest;
