import { describe, expect, it, vi } from 'vitest';
import { getAction, registerAction, runAction } from '../src/core/actions';
import { dialogStore } from '../src/core/dialogs';
import { checkFileSafety } from '../src/core/files';
import { createBackup, inspectBackup } from '../src/core/storage/backup';
import { basename, dirname, joinPath, splitPath, validateName, vfs } from '../src/core/storage/vfs';
import { crc32, createZip, readZip } from '../src/core/storage/zip';

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789')) >>> 0).toBe(0xcbf43926);
  });
  it('round-trips files including UTF-8 names', async () => {
    const blob = createZip([
      { name: 'a.txt', data: new TextEncoder().encode('Hallo Welt') },
      { name: 'Ordner/Übung.md', data: new TextEncoder().encode('# Größe') },
    ]);
    const files = await readZip(blob);
    expect(new TextDecoder().decode(files.get('a.txt'))).toBe('Hallo Welt');
    expect(new TextDecoder().decode(files.get('Ordner/Übung.md'))).toBe('# Größe');
  });
  it('rejects an entry whose checksum does not match', async () => {
    const blob = createZip([{ name: 'a.txt', data: new TextEncoder().encode('Hallo Welt') }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // Stored entry: data starts after the 30-byte local header and the name.
    bytes[30 + 'a.txt'.length] ^= 0xff;
    await expect(readZip(new Blob([bytes]))).rejects.toThrow('Prüfsumme');
  });
});

describe('vfs paths', () => {
  it('splits and joins paths', () => {
    expect(splitPath('/a/b/c.txt')).toEqual(['a', 'b', 'c.txt']);
    expect(joinPath('/a', 'b.txt')).toBe('/a/b.txt');
    expect(joinPath('/', 'b.txt')).toBe('/b.txt');
    expect(dirname('/a/b/c.txt')).toBe('/a/b');
    expect(basename('/a/b/c.txt')).toBe('c.txt');
  });
  it('rejects invalid names', () => {
    expect(validateName('')).not.toBeNull();
    expect(validateName('a/b')).not.toBeNull();
    expect(validateName('..')).not.toBeNull();
    expect(validateName('Notiz 1.md')).toBeNull();
  });
});

describe('virtual file system', () => {
  it('creates default folders and reads/writes files', async () => {
    await vfs.ready();
    expect(vfs.exists('/Dokumente')).toBe(true);
    expect(vfs.exists('/Papierkorb')).toBe(true);
    await vfs.write('/Dokumente/test.txt', 'Inhalt äöü');
    expect(await vfs.readText('/Dokumente/test.txt')).toBe('Inhalt äöü');
    expect(vfs.stat('/Dokumente/test.txt')?.mime).toMatch(/text/);
  });
  it('renames, copies, moves and finds files', async () => {
    await vfs.write('/Dokumente/eins.md', '# Eins\nApfelkuchen');
    await vfs.rename('/Dokumente/eins.md', 'zwei.md');
    expect(vfs.exists('/Dokumente/zwei.md')).toBe(true);
    await vfs.copy('/Dokumente/zwei.md', '/Notizen');
    await vfs.move('/Dokumente/zwei.md', '/Projekte');
    expect(vfs.exists('/Projekte/zwei.md')).toBe(true);
    expect(vfs.exists('/Notizen/zwei.md')).toBe(true);
    const hits = await vfs.search('apfelkuchen', { content: true });
    expect(hits.map((h) => vfs.pathOf(h)).sort()).toEqual(['/Notizen/zwei.md', '/Projekte/zwei.md']);
    expect(vfs.uniqueName('/Notizen', 'zwei.md')).not.toBe('zwei.md');
  });
  it('trashes and restores, then deletes permanently', async () => {
    await vfs.write('/Downloads/weg.txt', 'x');
    await vfs.trash('/Downloads/weg.txt');
    expect(vfs.exists('/Downloads/weg.txt')).toBe(false);
    const inTrash = vfs.list('/Papierkorb').find((n) => n.name.startsWith('weg'));
    expect(inTrash).toBeTruthy();
    await vfs.restore(vfs.pathOf(inTrash!));
    expect(vfs.exists('/Downloads/weg.txt')).toBe(true);
    await vfs.deletePermanent('/Downloads/weg.txt');
    expect(vfs.exists('/Downloads/weg.txt')).toBe(false);
  });
  it('creates a backup that can be inspected', async () => {
    const blob = await createBackup();
    const m = await inspectBackup(blob);
    expect(m.format).toBe('infiniti-backup');
    expect(m.files).toBeGreaterThan(0);
  });
});

describe('actions', () => {
  it('validates and coerces parameters', async () => {
    const run = vi.fn((p: Record<string, unknown>) => ({ ok: true, data: p }));
    registerAction({
      id: 'test.sum',
      title: 'Summe',
      description: 'Test',
      params: [
        { name: 'a', type: 'number', description: 'a', required: true },
        { name: 'mode', type: 'string', description: 'm', enum: ['x', 'y'] },
      ],
      run,
    });
    expect(getAction('test.sum')).toBeTruthy();
    expect((await runAction('test.sum', {})).ok).toBe(false);
    expect((await runAction('test.sum', { a: 'abc' })).ok).toBe(false);
    expect((await runAction('test.sum', { a: 1, mode: 'z' })).ok).toBe(false);
    const r = await runAction('test.sum', { a: '5', mode: 'x' });
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({ a: 5, mode: 'x' });
    expect((await runAction('missing.action')).ok).toBe(false);
  });
  it('asks before a critical action from the AI and respects a denial', async () => {
    const run = vi.fn(() => ({ ok: true }));
    registerAction({ id: 'test.danger', title: 'Gefahr', description: 'löscht', critical: true, run });
    const p = runAction('test.danger', {}, 'ai');
    await Promise.resolve();
    const d = dialogStore.get().queue[0];
    expect(d?.title).toMatch(/best/i);
    d.resolve({ value: 'cancel' });
    expect((await p).ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
    // A direct user click needs no extra dialog.
    expect((await runAction('test.danger', {}, 'user')).ok).toBe(true);
  });
});

describe('file safety', () => {
  const file = (name: string, bytes: number[]) => new File([new Uint8Array(bytes)], name);
  it('blocks executables, also disguised ones', async () => {
    expect((await checkFileSafety(file('setup.exe', [1, 2]))).ok).toBe(false);
    expect((await checkFileSafety(file('bild.png', [0x4d, 0x5a, 0, 0]))).ok).toBe(false);
    expect((await checkFileSafety(file('prog.txt', [0x7f, 0x45, 0x4c, 0x46]))).ok).toBe(false);
  });
  it('checks magic bytes against the extension', async () => {
    expect((await checkFileSafety(file('a.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).ok).toBe(true);
    expect((await checkFileSafety(file('a.png', [0x25, 0x50, 0x44, 0x46]))).ok).toBe(false);
    expect((await checkFileSafety(file('notiz.md', [0x23, 0x20]))).ok).toBe(true);
  });
});
