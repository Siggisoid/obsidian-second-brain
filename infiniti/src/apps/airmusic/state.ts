// Studio UI state (single instance app): project with undo history, the
// selected track and the live engine.
import { useEffect, useState } from 'react';
import { createStore, useStore } from '../../core/store';
import type { InstrumentKind } from '../../audio/instruments';
import { newProject, newTrack, trackKind, type MusicProject, type NoteEv, type Track } from '../../audio/project';
import type { StudioEngine } from '../../audio/studio';
import type { InstrumentTab } from './commands';

export interface StudioState {
  project: MusicProject;
  trackId: string;
  tab: InstrumentTab;
  path: string | null;
  dirty: boolean;
  past: MusicProject[];
  future: MusicProject[];
  /** Lower panel. */
  panel: 'tracks' | 'roll';
  countIn: boolean;
}

function initial(p = newProject()): StudioState {
  return { project: p, trackId: p.tracks[0].id, tab: tabOf(p.tracks[0]), path: null, dirty: false, past: [], future: [], panel: 'tracks', countIn: true };
}

export const studio = createStore<StudioState>(initial());

export function resetStudio(p?: MusicProject, path: string | null = null) {
  studio.replace({ ...initial(p), path, panel: studio.get().panel });
}

export function tabOf(t: Track): InstrumentTab {
  const k = trackKind(t);
  return k === 'custom' ? 'editor' : k;
}

export const useStudio = <S,>(sel: (s: StudioState) => S) => useStore(studio, sel);

const MAX_UNDO = 80;

/** Apply an edit to the project. With undo (default) it can be reverted. */
export function commit(fn: (p: MusicProject) => MusicProject, undo = true) {
  const s = studio.get();
  const next = { ...fn(s.project), modified: Date.now() };
  studio.set({
    project: next,
    dirty: true,
    past: undo ? [...s.past.slice(-MAX_UNDO + 1), s.project] : s.past,
    future: undo ? [] : s.future,
  });
}

export function undo() {
  const s = studio.get();
  const prev = s.past[s.past.length - 1];
  if (!prev) return;
  studio.set({ project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future], dirty: true, trackId: fixTrack(prev, s.trackId) });
}

export function redo() {
  const s = studio.get();
  const next = s.future[0];
  if (!next) return;
  studio.set({ project: next, future: s.future.slice(1), past: [...s.past, s.project], dirty: true, trackId: fixTrack(next, s.trackId) });
}

function fixTrack(p: MusicProject, id: string) {
  return p.tracks.some((t) => t.id === id) ? id : p.tracks[0]?.id ?? '';
}

export function updateTrack(id: string, patch: Partial<Track>, undoable = true) {
  commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), undoable);
}

export function selectTrack(id: string) {
  const t = studio.get().project.tracks.find((x) => x.id === id);
  if (t) studio.set({ trackId: id, tab: tabOf(t) });
}

/** Switch the instrument tab: select a matching track or add one. */
export function selectTab(tab: InstrumentTab) {
  const s = studio.get();
  if (tab === 'editor') {
    const cur = s.project.tracks.find((t) => t.id === s.trackId);
    const custom = cur?.patch.engine === 'custom' ? cur : s.project.tracks.find((t) => t.patch.engine === 'custom');
    studio.set(custom ? { tab, trackId: custom.id } : { tab });
    return;
  }
  const cur = s.project.tracks.find((t) => t.id === s.trackId);
  if (cur && tabOf(cur) === tab) {
    studio.set({ tab });
    return;
  }
  const match = s.project.tracks.find((t) => tabOf(t) === tab);
  if (match) {
    studio.set({ tab, trackId: match.id });
    return;
  }
  const t = newTrack(tab as InstrumentKind, s.project.tracks.length);
  commit((p) => ({ ...p, tracks: [...p.tracks, t] }));
  studio.set({ tab, trackId: t.id });
}

export function addRecordedNote(trackId: string, n: NoteEv) {
  commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, notes: [...t.notes, n] } : t)) }), false);
}

// ------------------------------------------------------------ engine

let engine: StudioEngine | null = null;
const engineStore = createStore<{ v: number }>({ v: 0 });

export function setEngine(e: StudioEngine | null) {
  engine = e;
  engineStore.set((s) => ({ v: s.v + 1 }));
}

export function getEngine(): StudioEngine | null {
  return engine;
}

/** Re-renders when the engine is replaced or its transport state changes. */
export function useEngine(): StudioEngine | null {
  const v = useStore(engineStore, (s) => s.v);
  const [, force] = useState(0);
  useEffect(() => engine?.subscribe(() => force((x) => x + 1)), [v]);
  return engine;
}

/** Notes currently sounding on a track (live and from playback). */
export function useActiveNotes(trackId: string): Set<number> {
  const [active, setActive] = useState<Set<number>>(() => new Set());
  const v = useStore(engineStore, (s) => s.v);
  useEffect(() => {
    const counts = new Map<number, number>();
    setActive(new Set());
    const off = engine?.onPlayed((tid, m, _v, on) => {
      if (tid !== trackId) return;
      const c = (counts.get(m) ?? 0) + (on ? 1 : -1);
      if (c <= 0) counts.delete(m);
      else counts.set(m, c);
      setActive(new Set(counts.keys()));
    });
    return () => off?.();
  }, [trackId, v]);
  return active;
}
