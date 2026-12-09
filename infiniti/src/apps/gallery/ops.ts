// File operations of the Galerie: rename, trash, export, wallpaper, import and
// saving an edited copy. All of them go through the VFS and core helpers.
import { logAction } from '../../core/actionlog';
import { confirmDialog, promptDialog } from '../../core/dialogs';
import { importFiles, pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { updateSettings } from '../../core/settings';
import { createZip } from '../../core/storage/zip';
import { basename, dirname, joinPath, validateName, vfs, type VNode } from '../../core/storage/vfs';
import { openApp } from '../../shell/wm';
import { getApp } from '../registry';
import { applyAdjustPixels, editedFormat, editedName, isIdentity, mediaKind, outputSize, renameWithExt, type Adjust, type MediaKind } from './logic';

export type MediaItem = VNode & { path: string; media: MediaKind };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const IMPORT_ACCEPT = 'image/*,video/mp4,video/webm,video/quicktime,.glb,.gltf,.obj,.stl,.ply';

/** Import host files: images and videos to /Bilder, 3D models to /Modelle. */
export async function importMedia(files: File[]): Promise<number> {
  const images: File[] = [];
  const models: File[] = [];
  let skipped = 0;
  for (const f of files) {
    const k = mediaKind({ name: f.name, mime: f.type, path: '/Bilder/' + f.name });
    if (k === 'model') models.push(f);
    else if (k) images.push(f);
    else skipped++;
  }
  if (skipped) notify({ title: 'Nicht importiert', body: `${skipped} Datei(en) sind keine Bilder, Videos oder 3D-Modelle.`, tone: 'warn' });
  const done = [...(images.length ? await importFiles(images, '/Bilder') : []), ...(models.length ? await importFiles(models, '/Modelle') : [])];
  if (done.length) notify({ title: 'Importiert', body: `${done.length} Datei(en) in die Galerie übernommen.`, tone: 'success' });
  return done.length;
}

export async function pickAndImport(): Promise<number> {
  const files = await pickFiles({ accept: IMPORT_ACCEPT, multiple: true });
  return files.length ? importMedia(files) : 0;
}

export function setAsWallpaper(it: MediaItem) {
  updateSettings('wallpaper', 'vfs:' + it.path);
  logAction('galerie', `Hintergrundbild gesetzt: ${it.name}`);
  notify({ title: 'Hintergrund geändert', body: it.name, tone: 'success' });
}

/** Rename via prompt. Returns the new path or null. */
export async function renameItem(it: MediaItem): Promise<string | null> {
  const input = await promptDialog({ title: 'Umbenennen', message: 'Neuer Dateiname:', value: it.name, confirmLabel: 'Umbenennen' });
  if (input === null) return null;
  const name = renameWithExt(it.name, input);
  if (name === it.name) return null;
  const err = validateName(name);
  if (err) {
    notify({ title: 'Ungültiger Name', body: err, tone: 'warn' });
    return null;
  }
  if (vfs.exists(joinPath(dirname(it.path), name))) {
    notify({ title: 'Name schon vergeben', body: `In ${dirname(it.path)} gibt es bereits ${name}.`, tone: 'warn' });
    return null;
  }
  try {
    const n = await vfs.rename(it.path, name);
    return vfs.pathOf(n);
  } catch (e) {
    notify({ title: 'Umbenennen fehlgeschlagen', body: errMsg(e), tone: 'error' });
    return null;
  }
}

/** Move items to the trash after confirmation. Returns true when done. */
export async function trashItems(items: MediaItem[]): Promise<boolean> {
  if (!items.length) return false;
  const ok = await confirmDialog({
    title: items.length === 1 ? 'In den Papierkorb legen?' : `${items.length} Dateien in den Papierkorb legen?`,
    message: 'Du kannst sie im Papierkorb der Dateien-App wiederherstellen.',
    confirmLabel: 'In Papierkorb',
    danger: true,
    details: items.slice(0, 6).map((i) => i.path).concat(items.length > 6 ? [`und ${items.length - 6} weitere`] : []),
  });
  if (!ok) return false;
  let failed = 0;
  for (const it of items) {
    try {
      await vfs.trash(it.path);
    } catch {
      failed++;
    }
  }
  if (failed) notify({ title: 'Nicht alles verschoben', body: `${failed} Datei(en) konnten nicht verschoben werden.`, tone: 'warn' });
  logAction('galerie', `${items.length - failed} Datei(en) in den Papierkorb gelegt`);
  return failed < items.length;
}

export async function exportItems(items: MediaItem[]) {
  if (!items.length) return;
  try {
    if (items.length === 1) {
      await saveFile(await vfs.readBlob(items[0].path), items[0].name);
      return;
    }
    const total = items.reduce((s, i) => s + i.size, 0);
    if (total > 400 * 1024 * 1024) {
      notify({ title: 'Auswahl zu groß', body: 'Bitte höchstens 400 MB auf einmal exportieren.', tone: 'warn' });
      return;
    }
    const used = new Set<string>();
    const entries = [];
    for (const it of items) {
      let name = it.name;
      for (let i = 2; used.has(name); i++) name = it.name.replace(/(\.[^.]+)?$/, ` (${i})$1`);
      used.add(name);
      entries.push({ name, data: new Uint8Array(await vfs.readBuffer(it.path)), date: new Date(it.modified) });
    }
    await saveFile(createZip(entries), 'Galerie-Auswahl.zip');
  } catch (e) {
    notify({ title: 'Export fehlgeschlagen', body: errMsg(e), tone: 'error' });
  }
}

export function revealInFiles(it: MediaItem) {
  openApp('files', { path: it.path });
}

export function canOpenInStudio(it: MediaItem): boolean {
  return it.media === 'model' && !!getApp('studio3d');
}

export function openInStudio(it: MediaItem) {
  openApp('studio3d', { path: it.path });
}

// ---- edited copies ----------------------------------------------------------------

const MAX_EDGE = 8192;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Bild konnte nicht dekodiert werden'));
    img.src = url;
  });
}

/**
 * Render the image with rotation, mirroring and colour adjustments into a new
 * file next to the original. The original is never changed.
 */
export async function saveEditedCopy(it: MediaItem, adj: Adjust): Promise<string | null> {
  if (isIdentity(adj)) {
    notify({ title: 'Keine Änderungen', body: 'Drehe, spiegle oder passe das Bild zuerst an.', tone: 'info' });
    return null;
  }
  const blob = await vfs.readBlob(it.path);
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    let w = img.naturalWidth || 1024;
    let h = img.naturalHeight || 1024;
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    const out = outputSize(w, h, adj.rotate);
    const canvas = document.createElement('canvas');
    canvas.width = out.w;
    canvas.height = out.h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas ist nicht verfügbar');
    ctx.translate(out.w / 2, out.h / 2);
    ctx.rotate((adj.rotate * Math.PI) / 2);
    ctx.scale(adj.flipH ? -1 : 1, adj.flipV ? -1 : 1);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (Math.abs(adj.brightness - 1) > 1e-3 || Math.abs(adj.contrast - 1) > 1e-3 || Math.abs(adj.saturation - 1) > 1e-3) {
      const data = ctx.getImageData(0, 0, out.w, out.h);
      applyAdjustPixels(data.data, adj);
      ctx.putImageData(data, 0, 0);
    }
    const fmt = editedFormat(it.name);
    const result = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, fmt.mime, fmt.quality));
    if (!result) throw new Error('Bild konnte nicht kodiert werden');
    const dir = dirname(it.path);
    const name = vfs.uniqueName(dir, editedName(it.name, fmt.ext));
    const path = joinPath(dir, name);
    await vfs.write(path, result, { mime: fmt.mime, tags: it.tags, meta: { editedFrom: it.path } });
    logAction('galerie', `Bearbeitete Kopie gespeichert: ${basename(path)}`);
    notify({ title: 'Kopie gespeichert', body: `${name}${scale < 1 ? ' (auf 8192 px verkleinert)' : ''}`, tone: 'success' });
    return path;
  } catch (e) {
    notify({ title: 'Speichern fehlgeschlagen', body: errMsg(e), tone: 'error' });
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
