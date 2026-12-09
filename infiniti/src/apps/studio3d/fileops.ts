// File operations of the 3D Studio: save/open `.i3d`, import models, export.
import { choiceDialog, confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { basename, joinPath, validateName, vfs } from '../../core/storage/vfs';
import { downloadName, extOf } from '../../core/util';
import { deserializeScene, EXPORT_FORMATS, exportScene, IMPORT_EXT, importModel, serializeScene, type ExportFormat } from './io';
import { newScene } from './model';
import { addObjects, resetStudio, studio } from './store';

export const PROJECT_DIR = '/Projekte/3D';

export async function writeScene(path: string): Promise<void> {
  const s = studio.get();
  await vfs.write(path, serializeScene(s.doc), { mime: 'application/json', meta: { app: 'studio3d', objects: s.doc.objects.length } });
  studio.set({ path, dirty: false });
}

/** Save; asks for a name when the scene has no file yet (or `as` is set). */
export async function saveScene(as = false): Promise<boolean> {
  const s = studio.get();
  let path = s.path;
  if (!path || as) {
    const name = await promptDialog({ title: 'Szene speichern', message: `Speichert nach ${PROJECT_DIR}.`, value: s.doc.name || 'Unbenannt', confirmLabel: 'Speichern' });
    if (name === null) return false;
    const clean = name.trim().replace(/\.i3d$/i, '') || 'Unbenannt';
    const err = validateName(clean + '.i3d');
    if (err) {
      notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
      return false;
    }
    path = joinPath(PROJECT_DIR, clean + '.i3d');
    if (vfs.exists(path) && path !== s.path) {
      const ok = await confirmDialog({ title: 'Datei ersetzen?', message: `"${clean}.i3d" existiert bereits.`, confirmLabel: 'Ersetzen', danger: true });
      if (!ok) return false;
    }
    studio.set({ doc: { ...s.doc, name: clean } });
  }
  try {
    await writeScene(path);
    notify({ title: 'Gespeichert', body: path, tone: 'success', appId: 'studio3d', duration: 2500 });
    return true;
  } catch (e) {
    notify({ title: 'Speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    return false;
  }
}

/** Ask what to do with unsaved changes. Returns false when cancelled. */
export async function confirmDiscard(): Promise<boolean> {
  if (!studio.get().dirty) return true;
  const r = await choiceDialog({
    title: 'Ungespeicherte Änderungen',
    message: 'Die Szene hat ungespeicherte Änderungen.',
    tone: 'warn',
    buttons: [
      { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
      { label: 'Verwerfen', value: 'discard', variant: 'danger' },
      { label: 'Speichern', value: 'save', variant: 'primary' },
    ],
  });
  if (r === 'save') return saveScene();
  return r === 'discard';
}

export async function newSceneCmd() {
  if (!(await confirmDiscard())) return;
  resetStudio(newScene());
}

export async function openScenePath(path: string): Promise<boolean> {
  try {
    const doc = deserializeScene(await vfs.readText(path));
    resetStudio(doc, path);
    return true;
  } catch (e) {
    notify({ title: 'Öffnen fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    return false;
  }
}

export async function importModelPath(path: string): Promise<boolean> {
  try {
    const res = await importModel(basename(path), await vfs.readBuffer(path));
    addObjects(res.objects, `Importieren: ${basename(path)}`, res.materials);
    notify({ title: 'Importiert', body: `${basename(path)}: ${res.objects.filter((o) => o.type === 'mesh').length} Mesh(es), ${res.triangles.toLocaleString('de-DE')} Dreiecke`, tone: 'success', duration: 3000 });
    return true;
  } catch (e) {
    notify({ title: 'Import fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    return false;
  }
}

/** Open a VFS path: scenes replace the document, models are imported. */
export async function openPath(path: string) {
  if (extOf(path) === '.i3d') {
    if (!(await confirmDiscard())) return;
    await openScenePath(path);
  } else if (IMPORT_EXT.includes(extOf(path))) await importModelPath(path);
}

/** Pick files from the device: scenes go to /Projekte/3D, models to /Modelle. */
export async function openFromDevice() {
  const files = await pickFiles({ accept: ['.i3d', ...IMPORT_EXT].join(','), multiple: true });
  if (!files.length) return;
  for (const f of files) {
    const isScene = extOf(f.name) === '.i3d';
    const nodes = await importFiles([f], isScene ? PROJECT_DIR : '/Modelle');
    for (const n of nodes) await openPath(vfs.pathOf(n));
  }
}

export async function exportCmd() {
  const s = studio.get();
  const format = (await choiceDialog({
    title: 'Exportieren',
    message: 'Format wählen. Modifikatoren werden angewendet. Die Datei wird in /Modelle gespeichert und heruntergeladen.',
    buttons: [{ label: 'Abbrechen', value: '', variant: 'ghost' }, ...EXPORT_FORMATS.map((f) => ({ label: f.label, value: f.value }))],
  })) as ExportFormat | '' | null;
  if (!format) return;
  let only: Set<string> | undefined;
  if (s.selected.length) {
    const scope = await choiceDialog({
      title: 'Was exportieren?',
      message: `${s.selected.length} Objekt(e) ausgewählt.`,
      buttons: [
        { label: 'Ganze Szene', value: 'all', variant: 'ghost' },
        { label: 'Nur Auswahl', value: 'sel', variant: 'primary' },
      ],
    });
    if (!scope) return;
    if (scope === 'sel') only = new Set(s.selected);
  }
  try {
    const { blob, ext, meshes } = await exportScene(s.doc, format, only);
    if (!meshes) {
      notify({ title: 'Nichts zu exportieren', body: 'Keine sichtbaren Meshes.', tone: 'warn' });
      return;
    }
    const name = downloadName(s.doc.name || 'Szene', ext.slice(1));
    const path = joinPath('/Modelle', vfs.uniqueName('/Modelle', name));
    await vfs.write(path, blob);
    await saveFile(blob, name);
    notify({ title: 'Exportiert', body: `${path} (${meshes} Mesh${meshes === 1 ? '' : 'es'})`, tone: 'success', duration: 3500 });
  } catch (e) {
    notify({ title: 'Export fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
  }
}

/** List saved scenes for the open dialog. */
export function listScenes(): string[] {
  if (!vfs.exists(PROJECT_DIR)) return [];
  return vfs
    .walk(PROJECT_DIR, (n) => n.kind === 'file' && extOf(n.name) === '.i3d')
    .sort((a, b) => b.modified - a.modified)
    .map((n) => vfs.pathOf(n));
}

export function listModels(): string[] {
  return vfs
    .walk('/', (n) => n.kind === 'file' && IMPORT_EXT.includes(extOf(n.name)) && !vfs.pathOf(n).startsWith('/Papierkorb'))
    .sort((a, b) => b.modified - a.modified)
    .map((n) => vfs.pathOf(n));
}
