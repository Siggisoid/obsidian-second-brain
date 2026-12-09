// AIR 3D manifest. three.js and the scene load only when the window opens.
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';
import { SHAPES } from './model';

const manifest: AppManifest = {
  id: 'air3d',
  name: 'AIR 3D',
  description: '3D-Objekte mit den Händen greifen, verschieben, drehen und skalieren. Auch mit Maus und Touch.',
  category: 'air',
  icon: {
    from: '#06b6d4',
    to: '#8b5cf6',
    glyph: (
      <>
        <path d="m12 3 7 4v8l-7 4-7-4V7z" />
        <path d="m5 7 7 4 7-4M12 11v8" />
        <path d="M20.5 3.5c.6.9.6 2.1 0 3M3.5 3.5c-.6.9-.6 2.1 0 3" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 1180, h: 760 },
  minSize: { w: 640, h: 460 },
  singleInstance: true,
  fileTypes: ['.iair3d'],
  keywords: ['3d', 'objekte', 'greifen', 'hände', 'würfel', 'kugel', 'luft', 'hologramm', 'air'],
  dock: false,
  order: 75,
  actions: [
    {
      id: 'air3d.addShape',
      title: 'Form in AIR 3D einfügen',
      description: 'Öffnet AIR 3D und fügt eine Grundform in die Szene ein.',
      params: [{ name: 'shape', type: 'string', description: 'Art der Form', required: true, enum: SHAPES.map((s) => s.id) }],
      run: (p) => {
        const shape = SHAPES.find((s) => s.id === p.shape);
        if (!shape) return { ok: false, message: `Unbekannte Form: ${String(p.shape)}` };
        openApp('air3d', { add: shape.id }, 'ai');
        return { ok: true, message: `${shape.label} in AIR 3D eingefügt` };
      },
    },
  ],
};

export default manifest;
