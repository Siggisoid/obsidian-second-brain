// Backups: the whole file system plus settings in one ZIP file. Automatic
// local backups are kept in IndexedDB; manual backups are exported as files.
import { logAction } from '../actionlog';
import { getSettings, settingsStore, type Settings } from '../settings';
import { parseJSON } from '../util';
import { openDB, reqToPromise, txDone } from './idb';
import { vfs, type VNode } from './vfs';
import { createZip, readZip, type ZipEntry } from './zip';

export const BACKUP_FORMAT = 'infiniti-backup';
export const BACKUP_VERSION = 1;

interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  created: number;
  app: string;
  files: number;
  bytes: number;
}

export async function createBackup(): Promise<Blob> {
  await vfs.ready();
  const nodes = vfs.allNodes();
  const entries: ZipEntry[] = [];
  let bytes = 0;
  for (const n of nodes) {
    if (n.kind !== 'file') continue;
    const b = await vfs.blobData(n.id);
    if (!b) continue;
    bytes += b.data.byteLength;
    entries.push({ name: `blobs/${n.id}`, data: new Uint8Array(b.data) });
  }
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    created: Date.now(),
    app: `INFINITI ${__INFINITI_VERSION__}`,
    files: nodes.filter((n) => n.kind === 'file').length,
    bytes,
  };
  entries.unshift(
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    { name: 'settings.json', data: JSON.stringify(getSettings(), null, 2) },
    { name: 'nodes.json', data: JSON.stringify(nodes) },
  );
  return createZip(entries);
}

export async function inspectBackup(file: Blob): Promise<BackupManifest> {
  const files = await readZip(file);
  const m = files.get('manifest.json');
  if (!m) throw new Error('Keine INFINITI-Sicherung (manifest.json fehlt)');
  const manifest = parseJSON<BackupManifest | null>(new TextDecoder().decode(m), null);
  if (!manifest || manifest.format !== BACKUP_FORMAT) throw new Error('Unbekanntes Sicherungsformat');
  if (manifest.version > BACKUP_VERSION) throw new Error('Sicherung stammt aus einer neueren INFINITI-Version');
  return manifest;
}

/** Replace all local data with the backup. Callers must confirm first. */
export async function restoreBackup(file: Blob, opts: { settings?: boolean } = {}): Promise<BackupManifest> {
  const manifest = await inspectBackup(file);
  const files = await readZip(file);
  const dec = new TextDecoder();
  const nodes = parseJSON<VNode[]>(dec.decode(files.get('nodes.json') ?? new Uint8Array()), []);
  if (!Array.isArray(nodes) || !nodes.length) throw new Error('Sicherung enthält keine Dateiliste');
  const blobs = new Map<string, { type: string; data: ArrayBuffer }>();
  for (const n of nodes) {
    if (n.kind !== 'file') continue;
    const data = files.get(`blobs/${n.id}`);
    if (data) blobs.set(n.id, { type: n.mime, data: data.slice().buffer as ArrayBuffer });
  }
  await vfs.replaceAll(nodes, blobs);
  if (opts.settings !== false) {
    const s = parseJSON<Settings | null>(dec.decode(files.get('settings.json') ?? new Uint8Array()), null);
    if (s && s.version === 1) settingsStore.replace({ ...getSettings(), ...s });
  }
  logAction('backup', `Sicherung vom ${new Date(manifest.created).toLocaleString('de-DE')} wiederhergestellt`, { level: 'critical' });
  return manifest;
}

// ---- automatic local backups ------------------------------------------------

interface LocalBackup {
  id: number;
  created: number;
  size: number;
  blob: ArrayBuffer;
}

let dbP: Promise<IDBDatabase> | null = null;
function backupDB() {
  if (!dbP)
    dbP = openDB('infiniti-backups', 1, (db) => {
      if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups', { keyPath: 'id' });
    });
  return dbP;
}

const AUTO_LIMIT_BYTES = 80 * 1024 * 1024;

export async function listLocalBackups(): Promise<Omit<LocalBackup, 'blob'>[]> {
  try {
    const db = await backupDB();
    const all = (await reqToPromise(db.transaction('backups').objectStore('backups').getAll())) as LocalBackup[];
    return all.map(({ id, created, size }) => ({ id, created, size })).sort((a, b) => b.created - a.created);
  } catch {
    return [];
  }
}

export async function getLocalBackup(id: number): Promise<Blob | null> {
  const db = await backupDB();
  const b = (await reqToPromise(db.transaction('backups').objectStore('backups').get(id))) as LocalBackup | undefined;
  return b ? new Blob([b.blob], { type: 'application/zip' }) : null;
}

export async function deleteLocalBackup(id: number): Promise<void> {
  const db = await backupDB();
  const tx = db.transaction('backups', 'readwrite');
  tx.objectStore('backups').delete(id);
  await txDone(tx);
}

/** Store a local snapshot and keep only the newest N. Skips very large file systems. */
export async function runAutoBackup(force = false): Promise<boolean> {
  const s = getSettings();
  if (!s.storage.autoBackup && !force) return false;
  if (vfs.usage().bytes > AUTO_LIMIT_BYTES) return false;
  try {
    const blob = await createBackup();
    const db = await backupDB();
    const tx = db.transaction('backups', 'readwrite');
    tx.objectStore('backups').put({ id: Date.now(), created: Date.now(), size: blob.size, blob: await blob.arrayBuffer() });
    await txDone(tx);
    const list = await listLocalBackups();
    for (const old of list.slice(Math.max(1, s.storage.keepBackups))) await deleteLocalBackup(old.id);
    return true;
  } catch (err) {
    console.warn('[backup] automatische Sicherung fehlgeschlagen', err);
    return false;
  }
}
