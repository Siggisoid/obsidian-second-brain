import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';

const manifest: AppManifest = {
  id: 'airdraw',
  name: 'AIR Draw',
  description: 'In die Luft zeichnen: 2D-Leinwand und 3D-Raum, gesteuert mit Händen, Maus, Stift oder Touch.',
  category: 'air',
  icon: {
    from: '#22d3ee',
    to: '#6366f1',
    glyph: (
      <>
        <path d="M14.5 4.5 20 10l-7.5 7.5-5.5-5.5zM7 12l-2.5 2.5A3 3 0 0 0 4 18c0 1.4-.6 2-1.5 2.5C6 21 9 20 9.5 17.5" />
        <path d="M19 15.5v3M17.5 17h3" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 1180, h: 760 },
  minSize: { w: 640, h: 460 },
  singleInstance: true,
  fileTypes: ['.idraw', '.idraw3d'],
  keywords: ['zeichnen', 'malen', 'skizze', 'luft', 'draw', 'paint', '3d zeichnen', 'neon'],
  dock: true,
  order: 70,
  actions: [
    {
      id: 'airdraw.start',
      title: 'AIR Draw starten',
      description: 'Öffnet AIR Draw im 2D- oder 3D-Modus.',
      params: [{ name: 'mode', type: 'string', description: '2d oder 3d', enum: ['2d', '3d'] }],
      run: (p) => {
        openApp('airdraw', { mode: p.mode === '3d' ? '3d' : '2d' }, 'ai');
        return { ok: true, message: `AIR Draw ${p.mode === '3d' ? '3D' : '2D'} geöffnet` };
      },
    },
  ],
};

export default manifest;
