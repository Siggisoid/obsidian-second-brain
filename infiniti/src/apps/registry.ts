// App registry: every folder in src/apps with a manifest.tsx is discovered at
// build time. Apps never need to edit a shared file to be added.
import { registerAction } from '../core/actions';
import { extOf, parseJSON, safeStorage } from '../core/util';
import type { AppManifest } from './types';

type ManifestModule = { default?: AppManifest; manifests?: AppManifest[] };

const modules = import.meta.glob<ManifestModule>('./*/manifest.tsx', { eager: true });

const apps: AppManifest[] = [];
for (const mod of Object.values(modules)) {
  if (mod.default) apps.push(mod.default);
  if (mod.manifests) apps.push(...mod.manifests);
}
apps.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name, 'de'));

const byId = new Map(apps.map((a) => [a.id, a]));

export function allApps(): AppManifest[] {
  return apps;
}

export function getApp(id: string): AppManifest | undefined {
  return byId.get(id);
}

/** App that opens a given file name, by extension. */
export function appForFile(name: string): AppManifest | undefined {
  const ext = extOf(name);
  return apps.find((a) => a.fileTypes?.includes(ext));
}

export function appsForFile(name: string): AppManifest[] {
  const ext = extOf(name);
  return apps.filter((a) => a.fileTypes?.includes(ext));
}

let actionsRegistered = false;
/** Register every app's global actions once at boot. */
export function registerAppActions() {
  if (actionsRegistered) return;
  actionsRegistered = true;
  for (const a of apps) for (const def of a.actions ?? []) registerAction({ category: a.id, ...def });
}

const FIRST_RUN_KEY = 'infiniti.firstrun.v1';
/** Run onFirstRun hooks for apps that have not been initialised yet. */
export async function runFirstRunHooks() {
  const done = new Set(parseJSON<string[]>(safeStorage.get(FIRST_RUN_KEY), []));
  for (const a of apps) {
    if (!a.onFirstRun || done.has(a.id)) continue;
    try {
      await a.onFirstRun();
      done.add(a.id);
    } catch (err) {
      console.warn(`[apps] Erststart von ${a.id} fehlgeschlagen`, err);
    }
  }
  safeStorage.set(FIRST_RUN_KEY, JSON.stringify([...done]));
}
