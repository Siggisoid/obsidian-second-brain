// Keyframe animation: evaluation and editing of tracks (pure functions).
import type { Interp, Keyframe, SceneDoc, Track, TrackProp } from './model';

export function evalKeys(keys: Keyframe[], frame: number): number[] | null {
  if (!keys.length) return null;
  if (frame <= keys[0].f) return keys[0].v;
  const last = keys[keys.length - 1];
  if (frame >= last.f) return last.v;
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].f <= frame) i++;
  const a = keys[i];
  const b = keys[i + 1];
  if (a.interp === 'constant') return a.v;
  let t = (frame - a.f) / (b.f - a.f);
  if (a.interp === 'bezier') t = t * t * (3 - 2 * t);
  return a.v.map((x, k) => x + ((b.v[k] ?? x) - x) * t);
}

export function findTrack(doc: SceneDoc, obj: string, prop: TrackProp): Track | undefined {
  return doc.animation.tracks.find((t) => t.obj === obj && t.prop === prop);
}

export function evalProp(doc: SceneDoc, obj: string, prop: TrackProp, frame: number): number[] | null {
  const t = findTrack(doc, obj, prop);
  return t ? evalKeys(t.keys, frame) : null;
}

export function setKey(doc: SceneDoc, obj: string, prop: TrackProp, frame: number, v: number[], interp: Interp = 'bezier'): SceneDoc {
  const f = Math.round(frame);
  const tracks = doc.animation.tracks.slice();
  let idx = tracks.findIndex((t) => t.obj === obj && t.prop === prop);
  if (idx < 0) {
    tracks.push({ obj, prop, keys: [] });
    idx = tracks.length - 1;
  }
  const keys = tracks[idx].keys.filter((k) => k.f !== f);
  keys.push({ f, v: v.slice(), interp });
  keys.sort((a, b) => a.f - b.f);
  tracks[idx] = { ...tracks[idx], keys };
  return { ...doc, animation: { ...doc.animation, tracks } };
}

export function deleteKeysAt(doc: SceneDoc, obj: string, frame: number): SceneDoc {
  const f = Math.round(frame);
  const tracks = doc.animation.tracks
    .map((t) => (t.obj === obj ? { ...t, keys: t.keys.filter((k) => k.f !== f) } : t))
    .filter((t) => t.keys.length > 0);
  return { ...doc, animation: { ...doc.animation, tracks } };
}

export function clearAnimation(doc: SceneDoc, obj: string): SceneDoc {
  return { ...doc, animation: { ...doc.animation, tracks: doc.animation.tracks.filter((t) => t.obj !== obj) } };
}

export function setInterpolation(doc: SceneDoc, obj: string, interp: Interp): SceneDoc {
  return {
    ...doc,
    animation: { ...doc.animation, tracks: doc.animation.tracks.map((t) => (t.obj === obj ? { ...t, keys: t.keys.map((k) => ({ ...k, interp })) } : t)) },
  };
}

/** Frames that hold a key for the object (any property). */
export function keyedFrames(doc: SceneDoc, obj: string): number[] {
  const s = new Set<number>();
  for (const t of doc.animation.tracks) if (t.obj === obj) for (const k of t.keys) s.add(k.f);
  return [...s].sort((a, b) => a - b);
}

/** Move all keys of an object at `from` to `to`. */
export function moveKeys(doc: SceneDoc, obj: string, from: number, to: number): SceneDoc {
  if (from === to) return doc;
  const tracks = doc.animation.tracks.map((t) => {
    if (t.obj !== obj || !t.keys.some((k) => k.f === from)) return t;
    const keys = t.keys.filter((k) => k.f !== to).map((k) => (k.f === from ? { ...k, f: to } : k));
    keys.sort((a, b) => a.f - b.f);
    return { ...t, keys };
  });
  return { ...doc, animation: { ...doc.animation, tracks } };
}
