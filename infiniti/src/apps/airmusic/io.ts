// Project files: save/open .imusic, import MIDI, export WAV and MIDI.
import { logAction } from '../../core/actionlog';
import { choiceDialog, confirmDialog, promptDialog } from '../../core/dialogs';
import { pickFiles } from '../../core/files';
import { dismissToast, notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { basename, joinPath, validateName, vfs } from '../../core/storage/vfs';
import { extOf } from '../../core/util';
import { midiToProject, readMidi, writeMidi } from '../../audio/midi';
import { AUDIO_EXT } from '../../audio/presets';
import { newTrack, normalizeProject, projectLength, type MusicProject } from '../../audio/project';
import { normalizeBuffer, renderProject } from '../../audio/render';
import { audioBufferToWav } from '../../audio/wav';
import { openInstrumentFile, openPresetFile } from './instrumentIo';
import { commit, resetStudio, selectTrack, studio } from './state';

export const MUSIC_DIR = '/Projekte/Musik';

function safeName(name: string): string {
  const n = name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Song';
  return validateName(n) ? 'Song' : n;
}

export async function saveProject(opts: { as?: boolean; silent?: boolean } = {}): Promise<boolean> {
  const s = studio.get();
  let path = s.path;
  let project = s.project;
  if (!path || opts.as) {
    const name = opts.silent ? project.name : await promptDialog({ title: 'Song speichern', message: `Wird in ${MUSIC_DIR} gespeichert.`, value: project.name, confirmLabel: 'Speichern' });
    if (name === null) return false;
    const clean = safeName(name);
    await vfs.mkdir(MUSIC_DIR, true);
    const file = vfs.uniqueName(MUSIC_DIR, `${clean}.imusic`);
    path = joinPath(MUSIC_DIR, file);
    project = { ...project, name: clean };
  }
  const data = { ...project, modified: Date.now() };
  await vfs.writeJSON(path, data, { app: 'airmusic', bpm: data.bpm, tracks: data.tracks.length });
  // only clear dirty if nothing changed while writing
  const cur = studio.get();
  studio.set({ path, dirty: cur.project === s.project ? false : cur.dirty, project: cur.project === s.project ? data : { ...cur.project, name: project.name } });
  if (!opts.silent) notify({ title: 'Gespeichert', body: path, tone: 'success', appId: 'airmusic', duration: 2500 });
  logAction('musik', `Song gespeichert: ${path}`);
  return true;
}

/** Ask before discarding unsaved changes. Returns false to cancel. */
export async function confirmDiscard(): Promise<boolean> {
  if (!studio.get().dirty) return true;
  const r = await choiceDialog({
    title: 'Ungespeicherte Änderungen',
    message: `"${studio.get().project.name}" wurde geändert. Vorher speichern?`,
    buttons: [
      { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
      { label: 'Verwerfen', value: 'discard', variant: 'danger' },
      { label: 'Speichern', value: 'save', variant: 'primary' },
    ],
  });
  if (r === 'save') return saveProject();
  return r === 'discard';
}

/** Instruments and presets are added to the open song; they never replace it. */
export function addsToSong(path: string): boolean {
  const ext = extOf(path);
  return ext === '.iinst' || ext === '.ipreset' || AUDIO_EXT.includes(ext);
}

/** An audio file becomes a playable sample track (no notes yet). */
function addSampleTrack(path: string) {
  const p = studio.get().project;
  const name = basename(path);
  const t = newTrack('piano', p.tracks.length, { engine: 'sample', path, root: 60, name });
  t.name = name.replace(/\.[^.]+$/, '').slice(0, 60);
  commit((pr) => ({ ...pr, tracks: [...pr.tracks, t] }));
  selectTrack(t.id);
  notify({ title: 'Sample-Spur angelegt', body: `${name}: auf der Klaviatur spielen oder im Arrangement Noten setzen`, tone: 'success', appId: 'airmusic', duration: 3500 });
}

export async function openPath(path: string): Promise<boolean> {
  const ext = extOf(path);
  try {
    if (ext === '.imusic') {
      const p = normalizeProject(await vfs.readJSON(path));
      resetStudio(p, path);
      return true;
    }
    if (AUDIO_EXT.includes(ext)) {
      if (!vfs.exists(path)) throw new Error(`Datei nicht gefunden: ${path}`);
      addSampleTrack(path);
      return true;
    }
    if (ext === '.iinst') return await openInstrumentFile(path);
    if (ext === '.ipreset') return await openPresetFile(path);
    if (ext === '.mid' || ext === '.midi') {
      const data = readMidi(new Uint8Array(await vfs.readBuffer(path)));
      const p = midiToProject(data, basename(path).replace(/\.midi?$/i, ''));
      resetStudio(p, null);
      studio.set({ dirty: true });
      notify({ title: 'MIDI importiert', body: `${p.tracks.length} Spuren, ${p.bpm} BPM`, tone: 'success', appId: 'airmusic' });
      return true;
    }
  } catch (e) {
    notify({ title: 'Datei konnte nicht geöffnet werden', body: e instanceof Error ? e.message : String(e), tone: 'error', appId: 'airmusic' });
  }
  return false;
}

/** Import a .imusic or MIDI file from the device. */
export async function importFromDevice(): Promise<void> {
  const [file] = await pickFiles({ accept: '.imusic,.mid,.midi,audio/midi' });
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) {
    notify({ title: 'Datei zu groß', body: 'Musikprojekte und MIDI-Dateien bis 20 MB werden unterstützt.', tone: 'warn' });
    return;
  }
  if (!(await confirmDiscard())) return;
  const ext = extOf(file.name);
  try {
    if (ext === '.mid' || ext === '.midi') {
      const data = readMidi(new Uint8Array(await file.arrayBuffer()));
      resetStudio(midiToProject(data, file.name.replace(/\.midi?$/i, '')), null);
      studio.set({ dirty: true });
    } else {
      resetStudio(normalizeProject(JSON.parse(await file.text())), null);
      studio.set({ dirty: true });
    }
    notify({ title: 'Importiert', body: file.name, tone: 'success', appId: 'airmusic' });
  } catch (e) {
    notify({ title: 'Import fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
  }
}

export async function exportWav(p: MusicProject): Promise<void> {
  if (projectLength(p) <= 0) {
    notify({ title: 'Nichts zu exportieren', body: 'Nimm zuerst etwas auf oder setze Noten im Editor.', tone: 'info' });
    return;
  }
  const toast = notify({ title: 'WAV wird berechnet', body: p.name, tone: 'info', appId: 'airmusic', duration: 60000 });
  try {
    const buf = normalizeBuffer(await renderProject(p, { sampleRate: 44100 }));
    const blob = audioBufferToWav(buf, 16);
    const name = `${safeName(p.name)}.wav`;
    const dest = joinPath('/Musik', vfs.uniqueName('/Musik', name));
    await vfs.write(dest, blob, { mime: 'audio/wav', meta: { source: 'airmusic', seconds: Math.round(buf.duration) } });
    await saveFile(blob, name);
    notify({ title: 'WAV exportiert', body: `${dest} (${Math.round(buf.duration)} s)`, tone: 'success', appId: 'airmusic' });
    logAction('musik', `WAV exportiert: ${dest}`);
  } catch (e) {
    notify({ title: 'WAV-Export fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
  } finally {
    dismissToast(toast);
  }
}

export async function exportMidi(p: MusicProject): Promise<void> {
  if (projectLength(p) <= 0) {
    notify({ title: 'Nichts zu exportieren', body: 'Das Projekt enthält noch keine Noten.', tone: 'info' });
    return;
  }
  const bytes = writeMidi(p);
  const name = `${safeName(p.name)}.mid`;
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'audio/midi' });
  await vfs.write(joinPath(MUSIC_DIR, vfs.uniqueName(MUSIC_DIR, name)), blob, { mime: 'audio/midi' });
  await saveFile(blob, name);
  notify({ title: 'MIDI exportiert', body: name, tone: 'success', appId: 'airmusic' });
}

export async function downloadProject(p: MusicProject): Promise<void> {
  await saveFile(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${safeName(p.name)}.imusic`);
}

export async function newSong(): Promise<void> {
  if (!(await confirmDiscard())) return;
  resetStudio();
}

export async function renameSong(): Promise<void> {
  const s = studio.get();
  const name = await promptDialog({ title: 'Song umbenennen', value: s.project.name, confirmLabel: 'Umbenennen' });
  if (!name) return;
  const clean = safeName(name);
  studio.set({ project: { ...s.project, name: clean }, dirty: true });
  if (s.path) {
    const target = `${clean}.imusic`;
    if (basename(s.path) !== target && !vfs.exists(joinPath(MUSIC_DIR, target))) {
      try {
        await vfs.rename(s.path, target);
        studio.set({ path: joinPath(s.path.slice(0, s.path.lastIndexOf('/')) || '/', target) });
      } catch {
        /* keep the old file name */
      }
    }
  }
}

export async function deleteNotesConfirm(count: number): Promise<boolean> {
  return confirmDialog({ title: 'Noten löschen?', message: `${count} Noten werden gelöscht. Rückgängig mit Strg+Z.`, confirmLabel: 'Löschen', danger: true });
}
