// Lightweight note helpers shared by the Notes app and its global actions.
// Only depends on the VFS so the manifest stays small.
import { basename, joinPath, vfs, type VNode } from '../../core/storage/vfs';
import { baseName, extOf } from '../../core/util';

export const NOTES_DIR = '/Notizen';
export const NOTE_EXTS = ['.md', '.txt', '.isketch'];
export const SKETCH_EXT = '.isketch';

export function isNoteName(name: string): boolean {
  return NOTE_EXTS.includes(extOf(name)) && !name.startsWith('.');
}

export function noteTitle(nameOrPath: string): string {
  return baseName(basename(nameOrPath) || nameOrPath);
}

/** Turn free text into a valid file title. */
export function safeTitle(title: string, fallback = 'Notiz'): string {
  const t = title
    .replace(/[\\/]/g, '-')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  return t || fallback;
}

/** Create a Markdown note and return its path. */
export async function createNote(title: string, text: string, dir = NOTES_DIR): Promise<string> {
  await vfs.ready();
  const t = safeTitle(title);
  const name = vfs.uniqueName(dir, `${t}.md`);
  const path = joinPath(dir, name);
  await vfs.write(path, text, { mime: 'text/markdown' });
  return path;
}

export function allNotes(under = NOTES_DIR): VNode[] {
  return vfs.walk(under, (n) => n.kind === 'file' && isNoteName(n.name)).filter((n) => !vfs.pathOf(n).split('/').some((p) => p.startsWith('.')));
}

/** Find a note by its title (case-insensitive), preferring exact matches. */
export function findNoteByTitle(title: string): VNode | null {
  const q = title.trim().toLowerCase();
  if (!q) return null;
  const notes = allNotes().filter((n) => extOf(n.name) !== SKETCH_EXT);
  return notes.find((n) => noteTitle(n.name).toLowerCase() === q) ?? notes.find((n) => noteTitle(n.name).toLowerCase().includes(q)) ?? null;
}

export async function searchNotes(query: string, limit = 20): Promise<{ title: string; path: string; snippet: string }[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: { title: string; path: string; snippet: string }[] = [];
  for (const n of allNotes()) {
    const path = vfs.pathOf(n);
    const title = noteTitle(n.name);
    let snippet = '';
    let hit = title.toLowerCase().includes(q) || n.tags.some((t) => t.includes(q));
    if (extOf(n.name) !== SKETCH_EXT && n.size < 1_000_000) {
      try {
        const text = await vfs.readText(path);
        const i = text.toLowerCase().indexOf(q);
        if (i >= 0) {
          hit = true;
          snippet = text.slice(Math.max(0, i - 40), i + 80).replace(/\s+/g, ' ').trim();
        } else if (hit) snippet = text.slice(0, 100).replace(/\s+/g, ' ').trim();
      } catch {
        /* unreadable note */
      }
    }
    if (hit) out.push({ title, path, snippet });
    if (out.length >= limit) break;
  }
  return out;
}
