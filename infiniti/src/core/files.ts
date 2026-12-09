// Importing files from the host OS safely. INFINITI never executes imported
// files; it stores them as inert data. Executables and scripts are refused,
// declared types are checked against the file's magic bytes, and size is capped.
import { logAction } from './actionlog';
import { notify } from './notifications';
import { joinPath, vfs, type VNode } from './storage/vfs';
import { extOf } from './util';
import { filePickerRefused, realInputNow } from './activation';

export const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

const BLOCKED_EXT = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.pif', '.ps1', '.psm1', '.vbs', '.vbe', '.jse', '.wsf', '.wsh',
  '.hta', '.cpl', '.msc', '.jar', '.app', '.dmg', '.pkg', '.sh', '.command', '.apk', '.ipa', '.deb', '.rpm', '.lnk',
  '.reg', '.dll', '.sys', '.so', '.dylib',
]);

const MAGIC: Record<string, number[][]> = {
  '.png': [[0x89, 0x50, 0x4e, 0x47]],
  '.jpg': [[0xff, 0xd8, 0xff]],
  '.jpeg': [[0xff, 0xd8, 0xff]],
  '.gif': [[0x47, 0x49, 0x46, 0x38]],
  '.webp': [[0x52, 0x49, 0x46, 0x46]],
  '.wav': [[0x52, 0x49, 0x46, 0x46]],
  '.glb': [[0x67, 0x6c, 0x54, 0x46]],
  '.zip': [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]],
  '.mid': [[0x4d, 0x54, 0x68, 0x64]],
  '.midi': [[0x4d, 0x54, 0x68, 0x64]],
  '.pdf': [[0x25, 0x50, 0x44, 0x46]],
};

export interface SafetyVerdict {
  ok: boolean;
  reason?: string;
  warning?: string;
}

export async function checkFileSafety(file: File): Promise<SafetyVerdict> {
  const ext = extOf(file.name);
  if (BLOCKED_EXT.has(ext)) return { ok: false, reason: `${ext}-Dateien (ausführbar) werden aus Sicherheitsgründen nicht importiert.` };
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, reason: 'Datei ist größer als 512 MB.' };
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  // Windows PE and ELF executables disguised with another extension.
  if ((head[0] === 0x4d && head[1] === 0x5a) || (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46)) {
    return { ok: false, reason: 'Die Datei ist ein Programm mit falscher Endung und wurde blockiert.' };
  }
  const sigs = MAGIC[ext];
  if (sigs && file.size > 0 && !sigs.some((sig) => sig.every((b, i) => head[i] === b))) {
    return { ok: false, reason: `Inhalt passt nicht zur Endung ${ext}. Die Datei ist möglicherweise beschädigt oder getarnt.` };
  }
  if (ext === '.svg' || ext === '.html' || ext === '.htm') {
    return { ok: true, warning: 'Wird nur als Bild bzw. Text angezeigt; eingebettete Skripte werden nie ausgeführt.' };
  }
  return { ok: true };
}

/** Open the system file picker. */
export function pickFiles(opts: { accept?: string; multiple?: boolean } = {}): Promise<File[]> {
  // The browser opens the dialog only right after a real input; a hand pinch
  // is synthetic, and the dialog would silently never appear.
  if (!realInputNow()) {
    filePickerRefused();
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (opts.accept) input.accept = opts.accept;
    input.multiple = !!opts.multiple;
    input.style.display = 'none';
    let settled = false;
    const done = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => done([...(input.files ?? [])]));
    input.addEventListener('cancel', () => done([]));
    document.body.appendChild(input);
    input.click();
  });
}

/** Import host files into a VFS folder after safety checks. */
export async function importFiles(files: File[], destDir: string): Promise<VNode[]> {
  const out: VNode[] = [];
  for (const f of files) {
    const verdict = await checkFileSafety(f);
    if (!verdict.ok) {
      notify({ title: `Import blockiert: ${f.name}`, body: verdict.reason, tone: 'warn' });
      logAction('sicherheit', `Import blockiert: ${f.name} (${verdict.reason})`, { level: 'warn' });
      continue;
    }
    if (verdict.warning) notify({ title: f.name, body: verdict.warning, tone: 'info' });
    const name = vfs.uniqueName(destDir, f.name);
    out.push(await vfs.write(joinPath(destDir, name), f, { mime: f.type || undefined }));
  }
  if (out.length) logAction('dateien', `${out.length} Datei(en) nach ${destDir} importiert`);
  return out;
}
