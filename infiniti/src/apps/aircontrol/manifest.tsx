import { joinPath, vfs } from '../../core/storage/vfs';
import { openApp } from '../../shell/wm';
import type { AppManifest } from '../types';

const DIR = '/Projekte/AIR Control';
let seeding: Promise<void> | null = null;

async function seedExamples() {
  const { exampleLayouts, serializeLayout } = await import('./layout');
  await vfs.ready();
  for (const l of exampleLayouts()) {
    const path = joinPath(DIR, `${l.name}.icontrol`);
    if (!vfs.exists(path)) await vfs.write(path, serializeLayout(l), { mime: 'application/json', meta: { app: 'aircontrol', example: true } });
  }
}

const manifest: AppManifest = {
  id: 'aircontrol',
  name: 'AIR Control',
  description: 'Eigene schwebende Bedienfelder bauen: Knöpfe, Schalter, Regler und XY-Felder lösen INFINITI-Aktionen aus, per Hand, Maus oder Touch.',
  category: 'air',
  icon: {
    from: '#8b5cf6',
    to: '#ec4899',
    glyph: <path d="M5 4v6M5 14v6M12 4v3M12 11v9M19 4v9M19 17v3M3 12h4M10 9h4M17 15h4" />,
  },
  load: () => import('./App'),
  defaultSize: { w: 1120, h: 720 },
  minSize: { w: 620, h: 420 },
  singleInstance: true,
  fileTypes: ['.icontrol'],
  keywords: ['steuerung', 'panel', 'bedienfeld', 'knöpfe', 'regler', 'fernbedienung', 'makro', 'control'],
  dock: false,
  order: 95,
  actions: [
    {
      id: 'aircontrol.openLayout',
      title: 'AIR-Control-Layout öffnen',
      description: 'Öffnet ein gespeichertes AIR-Control-Layout nach Namen (ohne Endung).',
      params: [{ name: 'name', type: 'string', description: 'Name des Layouts, z. B. Systemsteuerung', required: true }],
      run: async (p) => {
        await vfs.ready();
        const q = String(p.name).trim().toLowerCase();
        const hit = vfs
          .list(DIR)
          .filter((n) => n.kind === 'file' && n.name.endsWith('.icontrol'))
          .find((n) => n.name.toLowerCase() === `${q}.icontrol` || n.name.toLowerCase().startsWith(q));
        if (!hit) return { ok: false, message: `Kein Layout "${p.name}" in ${DIR}` };
        openApp('aircontrol', { path: joinPath(DIR, hit.name) }, 'ai');
        return { ok: true, message: `${hit.name} geöffnet` };
      },
    },
  ],
  // Guarded: the shell may run first-start hooks twice in parallel (dev StrictMode).
  onFirstRun: () => (seeding ??= seedExamples()),
};

export default manifest;
