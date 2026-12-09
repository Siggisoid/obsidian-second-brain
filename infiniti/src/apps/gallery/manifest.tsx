// Galerie manifest. three.js and the viewer load on demand with the app.
import { vfs } from '../../core/storage/vfs';
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';
import { GALLERY_FILE_TYPES, isVisiblePath, mediaKind } from './logic';

// First-run hooks may run twice in development (StrictMode): share one run.
let seeding: Promise<void> | null = null;

function canvasToBlob(c: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      c.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

async function seedSamples() {
  await vfs.ready();
  const { sampleImages, infinityTubeObj } = await import('./samples');
  for (const s of sampleImages()) {
    const path = `/Bilder/${s.name}`;
    if (vfs.exists(path)) continue;
    const blob = await canvasToBlob(s.canvas());
    if (blob) await vfs.write(path, blob, { mime: 'image/png', meta: { example: true }, tags: ['beispiel'] });
  }
  const model = '/Modelle/Unendlich.obj';
  if (!vfs.exists(model)) await vfs.write(model, infinityTubeObj(), { mime: 'model/obj', meta: { example: true }, tags: ['beispiel'] });
}

function countMedia() {
  let images = 0;
  let videos = 0;
  let models = 0;
  for (const n of vfs.walk('/', (x) => x.kind === 'file')) {
    const path = vfs.pathOf(n);
    if (!isVisiblePath(path)) continue;
    const k = mediaKind({ name: n.name, mime: n.mime, path });
    if (k === 'image') images++;
    else if (k === 'video') videos++;
    else if (k === 'model') models++;
  }
  return { images, videos, models };
}

const manifest: AppManifest = {
  id: 'gallery',
  name: 'Galerie',
  description: 'Bilder, Videos und 3D-Modelle ansehen, ordnen, bearbeiten und als Diashow zeigen.',
  category: 'kreativ',
  order: 30,
  dock: true,
  singleInstance: true,
  fileTypes: GALLERY_FILE_TYPES,
  keywords: ['fotos', 'bilder', 'galerie', 'diashow', 'videos', 'album', 'hintergrund', 'foto', '3d modelle'],
  icon: {
    from: '#ec4899',
    to: '#8b5cf6',
    glyph: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <circle cx="9" cy="10" r="2" />
        <path d="m21 16-5-5-9 9" />
      </>
    ),
  },
  defaultSize: { w: 1100, h: 700 },
  minSize: { w: 480, h: 360 },
  load: () => import('./App'),
  actions: [
    {
      id: 'gallery.open',
      title: 'Galerie öffnen',
      description: 'Öffnet die Galerie, optional gefiltert auf Bilder, Videos oder 3D-Modelle.',
      params: [{ name: 'filter', type: 'string', description: 'Welche Medien gezeigt werden', enum: ['all', 'image', 'video', 'model'] }],
      run: (p) => {
        const filter = typeof p.filter === 'string' ? p.filter : 'all';
        openApp('gallery', { filter }, 'ai');
        return { ok: true, message: 'Galerie geöffnet' };
      },
    },
    {
      id: 'gallery.slideshow',
      title: 'Diashow starten',
      description: 'Startet eine Diashow aller Bilder (optional nur aus einem Ordner, z. B. /Bilder).',
      params: [{ name: 'folder', type: 'string', description: 'Ordnerpfad, z. B. /Bilder' }],
      run: async (p) => {
        await vfs.ready();
        const folder = typeof p.folder === 'string' && p.folder.trim() ? p.folder.trim() : undefined;
        if (folder && !vfs.resolve(folder)) return { ok: false, message: `Ordner ${folder} gibt es nicht` };
        if (countMedia().images === 0) return { ok: false, message: 'Keine Bilder vorhanden' };
        openApp('gallery', { slideshow: true, folder }, 'ai');
        return { ok: true, message: 'Diashow gestartet' };
      },
    },
    {
      id: 'gallery.count',
      title: 'Medien zählen',
      description: 'Zählt die Bilder, Videos und 3D-Modelle in INFINITI.',
      readOnly: true,
      userVisible: false,
      run: async () => {
        await vfs.ready();
        const c = countMedia();
        return { ok: true, message: `${c.images} Bilder, ${c.videos} Videos, ${c.models} 3D-Modelle`, data: c };
      },
    },
  ],
  onFirstRun: () => (seeding ??= seedSamples()),
};

export default manifest;
