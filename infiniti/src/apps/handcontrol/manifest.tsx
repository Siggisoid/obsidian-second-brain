// Handsteuerung: live view, calibration wizard and gesture test.
import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'handcontrol',
  name: 'Handsteuerung',
  description: 'Kamera starten, Handsteuerung kalibrieren und Gesten testen.',
  category: 'system',
  icon: {
    from: '#06b6d4',
    to: '#4f8cff',
    glyph: (
      <>
        <path d="M18 11V6a2 2 0 0 0-4 0v5" />
        <path d="M14 10V4a2 2 0 0 0-4 0v6" />
        <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
        <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 980, h: 660 },
  minSize: { w: 520, h: 460 },
  singleInstance: true,
  dock: false,
  order: 8,
  keywords: ['hand', 'kamera', 'gesten', 'kalibrierung', 'tracking', 'mediapipe'],
};

export default manifest;
