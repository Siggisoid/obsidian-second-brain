// Track list and mixer: select, rename, mute, solo, volume, pan, effects,
// level meters, add and delete tracks.
import { useEffect, useRef, useState } from 'react';
import { choiceDialog, confirmDialog, promptDialog } from '../../core/dialogs';
import { normalizeFx } from '../../audio/fx';
import { patchLabel, type InstrumentKind } from '../../audio/instruments';
import { newTrack, TRACK_COLORS, type Track } from '../../audio/project';
import { Icon, IconButton, Knob } from '../../ui';
import { FxSection } from './SynthStage';
import { commit, getEngine, selectTrack, studio, updateTrack, useStudio } from './state';

const KIND_LABEL: Record<InstrumentKind, string> = { piano: 'Klavier', guitar: 'Gitarre', drums: 'Schlagzeug', synth: 'Synthesizer', custom: 'Eigenes Instrument' };

export async function addTrackDialog() {
  const r = await choiceDialog({
    title: 'Neue Spur',
    message: 'Welches Instrument soll die Spur haben?',
    buttons: [
      { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
      ...(Object.keys(KIND_LABEL) as InstrumentKind[]).map((k) => ({ label: KIND_LABEL[k], value: k })),
    ],
  });
  if (!r || r === 'cancel') return;
  const t = newTrack(r as InstrumentKind, studio.get().project.tracks.length);
  commit((p) => ({ ...p, tracks: [...p.tracks, t] }));
  selectTrack(t.id);
}

export function TrackPanel({ paused }: { paused: boolean }) {
  const tracks = useStudio((s) => s.project.tracks);
  const sel = useStudio((s) => s.trackId);
  const [fxFor, setFxFor] = useState<string | null>(null);
  const meters = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const buf = new Float32Array(512);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const e = getEngine();
      if (!e) return;
      for (const [id, el] of meters.current) {
        const lv = e.channel(id)?.level(buf) ?? 0;
        el.style.transform = `scaleX(${Math.min(1, lv * 1.25)})`;
        el.classList.toggle('hot', lv > 0.92);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paused]);

  const remove = async (t: Track) => {
    if (tracks.length <= 1) return;
    const ok = t.notes.length === 0 || (await confirmDialog({ title: 'Spur löschen?', message: `"${t.name}" mit ${t.notes.length} Noten wird entfernt. Rückgängig mit Strg+Z.`, confirmLabel: 'Löschen', danger: true }));
    if (!ok) return;
    commit((p) => ({ ...p, tracks: p.tracks.filter((x) => x.id !== t.id) }));
    if (sel === t.id) selectTrack(studio.get().project.tracks[0].id);
  };

  const rename = async (t: Track) => {
    const name = await promptDialog({ title: 'Spur umbenennen', value: t.name, confirmLabel: 'Umbenennen' });
    if (name && name.trim()) updateTrack(t.id, { name: name.trim().slice(0, 60) });
  };

  const fxTrack = tracks.find((t) => t.id === fxFor);

  return (
    <div className="mus-tracks">
      {tracks.map((t) => (
        <div key={t.id} className={`mus-track ${t.id === sel ? 'on' : ''}`} onClick={() => selectTrack(t.id)} style={{ '--trk': t.color } as React.CSSProperties}>
          <button
            type="button"
            className="mus-track-color"
            aria-label="Farbe wechseln"
            onClick={(e) => {
              e.stopPropagation();
              updateTrack(t.id, { color: TRACK_COLORS[(TRACK_COLORS.indexOf(t.color) + 1) % TRACK_COLORS.length] });
            }}
          />
          <div className="mus-track-name" onDoubleClick={() => void rename(t)} title="Doppelklick zum Umbenennen">
            <b>{t.name}</b>
            <small>
              {patchLabel(t.patch)} · {t.notes.length} Noten
            </small>
          </div>
          {t.id === sel ? (
            <span className="mus-arm" title="Aufnahmeziel">
              <Icon name="record" size={12} />
            </span>
          ) : (
            <span aria-hidden="true" />
          )}
          <button type="button" className={`mus-ms ${t.mute ? 'on mute' : ''}`} aria-pressed={t.mute} title="Stumm" onClick={(e) => (e.stopPropagation(), updateTrack(t.id, { mute: !t.mute }))}>
            M
          </button>
          <button type="button" className={`mus-ms ${t.solo ? 'on solo' : ''}`} aria-pressed={t.solo} title="Solo" onClick={(e) => (e.stopPropagation(), updateTrack(t.id, { solo: !t.solo }))}>
            S
          </button>
          <div className="mus-track-vol" onClick={(e) => e.stopPropagation()}>
            <input type="range" className="ui-range" min={0} max={1.2} step={0.01} value={t.volume} aria-label={`Lautstärke ${t.name}`} style={{ '--pct': `${(t.volume / 1.2) * 100}%` } as React.CSSProperties} onChange={(e) => updateTrack(t.id, { volume: Number(e.target.value) }, false)} />
            <div className="mus-meter">
              <div
                ref={(el) => {
                  if (el) meters.current.set(t.id, el);
                  else meters.current.delete(t.id);
                }}
              />
            </div>
          </div>
          <div onClick={(e) => e.stopPropagation()}>
            <Knob size={26} label="Pan" min={-1} max={1} value={t.pan} defaultValue={0} onChange={(v) => updateTrack(t.id, { pan: Math.abs(v) < 0.04 ? 0 : v }, false)} />
          </div>
          <IconButton icon="sliders" label="Effekte" active={fxFor === t.id} onClick={(e) => (e.stopPropagation(), setFxFor(fxFor === t.id ? null : t.id))} />
          <IconButton icon="trash" label="Spur löschen" disabled={tracks.length <= 1} onClick={(e) => (e.stopPropagation(), void remove(t))} />
        </div>
      ))}
      <button type="button" className="mus-add-track" onClick={() => void addTrackDialog()}>
        <Icon name="plus" size={15} /> Spur hinzufügen
      </button>
      {fxTrack && (
        <div className="mus-fx-pop" role="dialog" aria-label={`Effekte ${fxTrack.name}`}>
          <div className="ui-row between">
            <b>Effekte: {fxTrack.name}</b>
            <IconButton icon="close" label="Schließen" onClick={() => setFxFor(null)} />
          </div>
          <FxSection fx={normalizeFx(fxTrack.fx)} onChange={(p) => updateTrack(fxTrack.id, { fx: { ...normalizeFx(fxTrack.fx), ...p } }, false)} />
        </div>
      )}
    </div>
  );
}
