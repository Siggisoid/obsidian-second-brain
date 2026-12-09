// Custom instrument (.iinst) and preset (.ipreset) files: open, save, import,
// export. Opening adds a track; the current song is never replaced.
import { logAction } from '../../core/actionlog';
import { promptDialog } from '../../core/dialogs';
import { pickFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { basename, joinPath, TRASH_PATH, validateName, vfs } from '../../core/storage/vfs';
import { normalizeInstrument, samplePaths, type CustomInstrumentDef } from '../../audio/custom';
import { normalizeFx, type FxParams } from '../../audio/fx';
import { INSTRUMENT_DIR, makePreset, normalizePreset, PRESET_DIR } from '../../audio/presets';
import { newTrack } from '../../audio/project';
import type { SynthParams } from '../../audio/voices/synth';
import { commit, selectTrack, studio } from './state';

function fileName(name: string, fallback: string): string {
  const n = name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || fallback;
  return validateName(n) ? fallback : n;
}

/** Add a track that plays the given instrument and show it in the editor. */
export function addCustomTrack(def: CustomInstrumentDef, path: string | null = null): string {
  const p = studio.get().project;
  const t = newTrack('custom', p.tracks.length, { engine: 'custom', def, path });
  t.name = def.name;
  commit((pr) => ({ ...pr, tracks: [...pr.tracks, t] }));
  selectTrack(t.id);
  studio.set({ tab: 'editor' });
  return t.id;
}

function warnMissingSamples(def: CustomInstrumentDef) {
  const missing = samplePaths(def).filter((p) => !vfs.exists(p));
  if (missing.length)
    notify({
      title: 'Samples fehlen',
      body: `${missing.length} Sample-Datei(en) wurden nicht gefunden, z. B. ${missing[0]}. Diese Elemente bleiben stumm, bis du im Editor ein anderes Sample wählst.`,
      tone: 'warn',
      appId: 'airmusic',
    });
}

export async function openInstrumentFile(path: string): Promise<boolean> {
  const def = normalizeInstrument(await vfs.readJSON(path));
  addCustomTrack(def, path);
  warnMissingSamples(def);
  notify({ title: 'Instrument geladen', body: `${def.name}: ${def.elements.length} Elemente auf einer neuen Spur`, tone: 'success', appId: 'airmusic', duration: 3000 });
  return true;
}

/** Synth presets go onto a synth track (the selected one or a new one); effect presets onto the selected track. */
export async function openPresetFile(path: string): Promise<boolean> {
  const pr = normalizePreset(await vfs.readJSON(path));
  const s = studio.get();
  const cur = s.project.tracks.find((t) => t.id === s.trackId);
  if (pr.kind === 'fx') {
    if (!cur) return false;
    commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === cur.id ? { ...t, fx: pr.fx } : t)) }));
    notify({ title: 'Effekt-Preset angewendet', body: `${pr.name} auf "${cur.name}"`, tone: 'success', appId: 'airmusic', duration: 2500 });
    return true;
  }
  const params = pr.params!;
  const target = cur?.patch.engine === 'synth' ? cur : null;
  if (target) {
    commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === target.id ? { ...t, name: pr.name, patch: { engine: 'synth', preset: 'datei', params }, fx: pr.fx } : t)) }));
    selectTrack(target.id);
  } else {
    const t = newTrack('synth', s.project.tracks.length, { engine: 'synth', preset: 'datei', params });
    t.name = pr.name;
    t.fx = pr.fx;
    commit((p) => ({ ...p, tracks: [...p.tracks, t] }));
    selectTrack(t.id);
  }
  notify({ title: 'Preset geladen', body: pr.name, tone: 'success', appId: 'airmusic', duration: 2500 });
  return true;
}

export async function savePresetFile(params: SynthParams, fx: FxParams, suggested: string): Promise<boolean> {
  const name = await promptDialog({ title: 'Klang als Preset speichern', message: `Wird in ${PRESET_DIR} gespeichert und erscheint in der Musikbibliothek.`, value: suggested, confirmLabel: 'Speichern' });
  if (!name || !name.trim()) return false;
  const clean = fileName(name, 'Preset');
  const path = joinPath(PRESET_DIR, vfs.uniqueName(PRESET_DIR, `${clean}.ipreset`));
  await vfs.writeJSON(path, makePreset(clean, 'synth', normalizeFx(fx), params), { app: 'airmusic', kind: 'synth' });
  notify({ title: 'Preset gespeichert', body: path, tone: 'success', appId: 'airmusic', duration: 2500 });
  logAction('musik', `Preset gespeichert: ${path}`);
  return true;
}

/** Save the instrument of a custom track. Returns the path or null when cancelled. */
export async function saveInstrument(trackId: string, opts: { as?: boolean } = {}): Promise<string | null> {
  const t = studio.get().project.tracks.find((x) => x.id === trackId);
  if (!t || t.patch.engine !== 'custom') return null;
  let def = t.patch.def;
  let path = t.patch.path;
  if (!path || opts.as || !vfs.exists(path)) {
    const name = await promptDialog({ title: 'Instrument speichern', message: `Wird in ${INSTRUMENT_DIR} gespeichert und erscheint in der Musikbibliothek.`, value: def.name, confirmLabel: 'Speichern' });
    if (name === null || !name.trim()) return null;
    const clean = fileName(name, 'Instrument');
    await vfs.mkdir(INSTRUMENT_DIR, true);
    path = joinPath(INSTRUMENT_DIR, vfs.uniqueName(INSTRUMENT_DIR, `${clean}.iinst`));
    def = { ...def, name: clean };
  }
  def = { ...def, modified: Date.now() };
  await vfs.writeJSON(path, def, { app: 'airmusic', elements: def.elements.length, layout: def.layout });
  const savedPath = path;
  const savedDef = def;
  commit((p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === trackId ? { ...x, name: savedDef.name, patch: { engine: 'custom', def: savedDef, path: savedPath } } : x)) }), false);
  notify({ title: 'Instrument gespeichert', body: savedPath, tone: 'success', appId: 'airmusic', duration: 2500 });
  logAction('musik', `Instrument gespeichert: ${savedPath}`);
  return savedPath;
}

export async function downloadInstrument(def: CustomInstrumentDef): Promise<void> {
  await saveFile(new Blob([JSON.stringify(def, null, 2)], { type: 'application/json' }), `${fileName(def.name, 'Instrument')}.iinst`);
}

export async function importInstrumentFromDevice(): Promise<void> {
  const [file] = await pickFiles({ accept: '.iinst,application/json' });
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Instrumentdateien bis 2 MB werden unterstützt.');
    const def = normalizeInstrument(JSON.parse(await file.text()));
    await vfs.mkdir(INSTRUMENT_DIR, true);
    const path = joinPath(INSTRUMENT_DIR, vfs.uniqueName(INSTRUMENT_DIR, `${fileName(def.name, 'Instrument')}.iinst`));
    await vfs.writeJSON(path, def, { app: 'airmusic', imported: true });
    addCustomTrack(def, path);
    warnMissingSamples(def);
    notify({ title: 'Instrument importiert', body: path, tone: 'success', appId: 'airmusic' });
  } catch (e) {
    notify({ title: 'Import fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
  }
}

/** Instrument files anywhere in the file system (newest first). */
export function listInstrumentFiles(): { path: string; name: string; modified: number }[] {
  return vfs
    .walk('/', (n) => n.kind === 'file' && /\.iinst$/i.test(n.name))
    .map((n) => ({ path: vfs.pathOf(n), name: basename(vfs.pathOf(n)).replace(/\.iinst$/i, ''), modified: n.modified }))
    .filter((f) => !f.path.startsWith(TRASH_PATH))
    .sort((a, b) => b.modified - a.modified);
}
