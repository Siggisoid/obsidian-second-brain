// 3D Studio manifest. Kept tiny: three.js and the studio load on demand.
import type { AppManifest } from '../types';
import { openApp } from '../../shell/wm';
import { sendStudioCommand } from './commands';

const OBJECT_KINDS = ['cube', 'sphere', 'icosphere', 'cylinder', 'cone', 'torus', 'plane', 'grid', 'text', 'curve', 'light', 'camera'];

const manifest: AppManifest = {
  id: 'studio3d',
  name: '3D Studio',
  description: 'Modellieren, Sculpten, Materialien, Licht, Animation, Physik und Rendern in 3D.',
  category: '3d',
  order: 50,
  dock: true,
  singleInstance: true,
  icon: {
    from: '#3b82f6',
    to: '#06b6d4',
    glyph: (
      <>
        <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
        <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
      </>
    ),
  },
  load: () => import('./App'),
  defaultSize: { w: 1280, h: 800 },
  minSize: { w: 720, h: 480 },
  fileTypes: ['.i3d', '.obj', '.stl', '.ply', '.gltf', '.glb', '.fbx'],
  keywords: ['3d', 'modellieren', 'blender', 'rendern', 'sculpt', 'animation', 'mesh', 'würfel', 'kugel'],
  actions: [
    {
      id: 'studio3d.addObject',
      title: '3D-Objekt hinzufügen',
      description: 'Öffnet das 3D Studio und fügt ein Objekt in die Szene ein.',
      params: [{ name: 'type', type: 'string', description: 'Art des Objekts', required: true, enum: OBJECT_KINDS }],
      run: (p) => {
        openApp('studio3d', undefined, 'ai');
        sendStudioCommand({ type: 'addObject', kind: String(p.type) });
        return { ok: true, message: `${String(p.type)} hinzugefügt` };
      },
    },
    {
      id: 'studio3d.newScene',
      title: 'Neue 3D-Szene',
      description: 'Öffnet das 3D Studio mit einer neuen Szene (nicht gespeicherte Änderungen werden vorher abgefragt).',
      run: () => {
        openApp('studio3d', undefined, 'ai');
        sendStudioCommand({ type: 'newScene' });
        return { ok: true };
      },
    },
    {
      id: 'studio3d.render',
      title: '3D-Szene rendern',
      description: 'Rendert die aktuelle Szene aus der aktiven Kamera als Bild nach /Bilder.',
      run: () => {
        openApp('studio3d', undefined, 'ai');
        sendStudioCommand({ type: 'render' });
        return { ok: true, message: 'Rendern gestartet' };
      },
    },
  ],
};

export default manifest;
