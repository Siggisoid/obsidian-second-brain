// Properties panel: object, modifiers, material, object data, physics,
// world and render settings of the active object and scene.
import { useState } from 'react';
import { notify } from '../../core/notifications';
import { vfs } from '../../core/storage/vfs';
import { extOf } from '../../core/util';
import { Icon } from '../../ui';
import { clearAnimation, setInterpolation } from './animation';
import { defaultGeoGraph, scatterExampleGraph } from './geoNodes';
import { meshStats } from './io';
import {
  defaultLight,
  defaultPhysics,
  LIGHT_LABEL,
  MODIFIER_LABEL,
  type Interp,
  type LightKind,
  type MaterialDef,
  type ModifierType,
  type PhysicsDef,
  type PostEffectType,
  type SObject,
  type Vec3,
} from './model';
import { applyAllModifiers, applyTransform, assignMaterial, convertToMesh, joinSelected, newMaterialFor, originToGeometry, parentTo, setActiveCamera } from './ops';
import { TYPE_LABEL } from './Outliner';
import {
  addBone,
  addEffect,
  addModifier,
  bindToArmature,
  bonePose,
  deleteBone,
  EFFECT_LABEL,
  insertKeys,
  keyBone,
  moveEffect,
  moveModifier,
  removeEffect,
  removeModifier,
  resetPose,
  setBonePose,
  setTransform,
  shownTransform,
  unbind,
  updateBone,
  updateEffect,
  updateModifier,
  viewRef,
} from './panelOps';
import { bakeSimulation, clearSimulation, clothMeshAt } from './physics';
import { graphFromMaterial } from './shaderNodes';
import { commit, getDoc, setActiveMesh, studio, updateMaterial, updateObject, useStudio } from './store';
import { finalMesh } from './view';
import { ColorField, NumField, RangeRow, Section, TextField, Vec3Field } from './widgets';

export type PropTab = 'object' | 'modifiers' | 'material' | 'data' | 'physics' | 'world' | 'render';

const DEG = 180 / Math.PI;
const toDeg = (v: Vec3): Vec3 => [v[0] * DEG, v[1] * DEG, v[2] * DEG];
const toRad = (v: Vec3): Vec3 => [v[0] / DEG, v[1] / DEG, v[2] / DEG];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="s3d-prow">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="s3d-check">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Sel<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="ui-select s3d-sel" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------- object

function ObjectTab({ o }: { o: SObject }) {
  useStudio((s) => s.frame);
  const objects = useStudio((s) => s.doc.objects);
  const selected = useStudio((s) => s.selected);
  const pos = shownTransform(o.id, 'position');
  const rot = shownTransform(o.id, 'rotation');
  const scl = shownTransform(o.id, 'scale');
  const geomTypes = o.type === 'mesh' || o.type === 'text' || o.type === 'curve';
  return (
    <>
      <Section title="Objekt">
        <TextField label="Name" value={o.name} onCommit={(v) => v.trim() && updateObject(o.id, { name: v.trim() }, 'Umbenennen')} />
        <Row label="Typ">{TYPE_LABEL[o.type]}</Row>
        <Row label="Elternobjekt">
          <Sel
            value={o.parent ?? ''}
            options={[{ value: '', label: 'Keines' }, ...objects.filter((x) => x.id !== o.id).map((x) => ({ value: x.id, label: x.name }))]}
            onChange={(v) => parentTo([o.id], v || null)}
          />
        </Row>
        <Check label="Sichtbar" value={o.visible} onChange={(v) => updateObject(o.id, { visible: v }, v ? 'Einblenden' : 'Ausblenden')} />
      </Section>
      <Section title="Transformation">
        <Vec3Field label="Position" value={pos} onChange={(v, f) => setTransform(o.id, 'position', v, f)} step={0.05} />
        <Vec3Field label="Drehung" value={toDeg(rot)} suffix="°" step={1} digits={1} onChange={(v, f) => setTransform(o.id, 'rotation', toRad(v), f)} />
        <Vec3Field label="Skalierung" value={scl} onChange={(v, f) => setTransform(o.id, 'scale', v, f)} step={0.05} />
        <div className="s3d-btnrow">
          <button type="button" className="ui-btn sm" onClick={() => insertKeys(selected.length ? selected : [o.id])} title="I">
            <Icon name="record" size={13} /> Schlüsselbild
          </button>
          {o.type === 'mesh' && (
            <>
              <button type="button" className="ui-btn sm ghost" onClick={() => applyTransform(o.id, { rotation: true, scale: true })} title="Drehung und Skalierung in das Mesh übernehmen">
                Anwenden
              </button>
              <button type="button" className="ui-btn sm ghost" onClick={() => originToGeometry(o.id)}>
                Ursprung zentrieren
              </button>
            </>
          )}
        </div>
      </Section>
      {geomTypes && (
        <Section title="Darstellung">
          <Check label="Glatt schattieren" value={!!o.smooth} onChange={(v) => updateObject(o.id, { smooth: v }, v ? 'Glatt schattieren' : 'Flach schattieren')} />
          <Check label="Wirft Schatten" value={o.castShadow !== false} onChange={(v) => updateObject(o.id, { castShadow: v }, 'Schatten')} />
          <Check label="Empfängt Schatten" value={o.receiveShadow !== false} onChange={(v) => updateObject(o.id, { receiveShadow: v }, 'Schatten')} />
          <div className="s3d-btnrow">
            {o.type !== 'mesh' && (
              <button type="button" className="ui-btn sm ghost" onClick={() => convertToMesh(o.id)}>
                In Mesh umwandeln
              </button>
            )}
            {o.type === 'mesh' && selected.length > 1 && (
              <button type="button" className="ui-btn sm ghost" onClick={() => !joinSelected() && notify({ title: 'Vereinigen nicht möglich', body: 'Wähle mehrere Meshes, das aktive zuletzt.', tone: 'info' })}>
                Auswahl vereinigen
              </button>
            )}
          </div>
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- modifiers

function ModifiersTab({ o }: { o: SObject }) {
  const supports = o.type === 'mesh' || o.type === 'text' || o.type === 'curve';
  if (!supports) return <p className="s3d-muted">Modifikatoren gibt es für Meshes, Texte und Kurven.</p>;
  const mods = o.modifiers ?? [];
  return (
    <>
      <Section title="Modifikatoren" right={<small className="s3d-muted">{mods.length}</small>}>
        <div className="s3d-btnrow">
          <Sel<'' | ModifierType>
            value=""
            options={[{ value: '', label: 'Modifikator hinzufügen...' }, ...(Object.keys(MODIFIER_LABEL) as ModifierType[]).map((t) => ({ value: t, label: MODIFIER_LABEL[t] }))]}
            onChange={(t) => t && addModifier(o.id, t)}
          />
          {mods.length > 0 && o.type === 'mesh' && (
            <button type="button" className="ui-btn sm ghost" onClick={() => applyAllModifiers(o.id)} title="Alle Modifikatoren fest in das Mesh übernehmen">
              Alle anwenden
            </button>
          )}
        </div>
        {mods.map((m, i) => (
          <div key={m.id} className={`s3d-card ${m.enabled ? '' : 'off'}`}>
            <header>
              <input type="checkbox" checked={m.enabled} onChange={(e) => updateModifier(o.id, m.id, { enabled: e.target.checked })} aria-label="Aktiv" />
              <b>{MODIFIER_LABEL[m.type]}</b>
              <span className="s3d-grow" />
              <button type="button" className="s3d-mini" disabled={i === 0} onClick={() => moveModifier(o.id, m.id, -1)} aria-label="Nach oben">
                <Icon name="chevronUp" size={13} />
              </button>
              <button type="button" className="s3d-mini" disabled={i === mods.length - 1} onClick={() => moveModifier(o.id, m.id, 1)} aria-label="Nach unten">
                <Icon name="chevronDown" size={13} />
              </button>
              <button type="button" className="s3d-mini danger" onClick={() => removeModifier(o.id, m.id)} aria-label="Entfernen">
                <Icon name="close" size={13} />
              </button>
            </header>
            {m.type === 'mirror' && (
              <>
                <Row label="Achse">
                  <Sel value={String(m.axis ?? 0)} options={[{ value: '0', label: 'X' }, { value: '1', label: 'Y' }, { value: '2', label: 'Z' }]} onChange={(v) => updateModifier(o.id, m.id, { axis: Number(v) as 0 | 1 | 2 })} />
                </Row>
                <Check label="Naht verschmelzen" value={m.merge !== false} onChange={(v) => updateModifier(o.id, m.id, { merge: v })} />
              </>
            )}
            {m.type === 'array' && (
              <>
                <NumField label="Anzahl" value={m.count ?? 3} step={1} min={1} max={200} digits={0} onChange={(v, f) => updateModifier(o.id, m.id, { count: Math.round(v) }, f ? undefined : `mod:${m.id}`)} />
                <Vec3Field label="Versatz" value={m.offset ?? [2.2, 0, 0]} step={0.05} onChange={(v, f) => updateModifier(o.id, m.id, { offset: v }, f ? undefined : `mod:${m.id}`)} />
              </>
            )}
            {m.type === 'solidify' && <NumField label="Dicke" value={m.thickness ?? 0.1} step={0.01} min={-2} max={2} onChange={(v, f) => updateModifier(o.id, m.id, { thickness: v }, f ? undefined : `mod:${m.id}`)} />}
            {m.type === 'subsurf' && <NumField label="Stufen" value={m.levels ?? 1} step={1} min={0} max={4} digits={0} onChange={(v, f) => updateModifier(o.id, m.id, { levels: Math.round(v) }, f ? undefined : `mod:${m.id}`)} />}
          </div>
        ))}
      </Section>
      {o.type === 'mesh' && (
        <Section title="Geometrie-Nodes">
          {o.geoNodes ? (
            <>
              <p className="s3d-muted">{o.geoNodes.nodes.length} Nodes. Bearbeiten im Arbeitsbereich Geometrie-Nodes.</p>
              <div className="s3d-btnrow">
                <button type="button" className="ui-btn sm" onClick={() => studio.set({ workspace: 'geonodes' })}>
                  Node-Editor öffnen
                </button>
                <button type="button" className="ui-btn sm ghost" onClick={() => convertToMesh(o.id)} title="Ergebnis als normales Mesh übernehmen">
                  Anwenden
                </button>
                <button type="button" className="ui-btn sm ghost" onClick={() => updateObject(o.id, { geoNodes: null }, 'Geometrie-Nodes entfernen')}>
                  Entfernen
                </button>
              </div>
            </>
          ) : (
            <div className="s3d-btnrow">
              <button type="button" className="ui-btn sm" onClick={() => updateObject(o.id, { geoNodes: defaultGeoGraph() }, 'Geometrie-Nodes hinzufügen', undefined)}>
                Hinzufügen
              </button>
              <button type="button" className="ui-btn sm ghost" onClick={() => updateObject(o.id, { geoNodes: scatterExampleGraph() }, 'Beispiel: Streuen')}>
                Beispiel: Streuen
              </button>
            </div>
          )}
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- material

function imagePaths(): string[] {
  return vfs
    .walk('/', (n) => n.kind === 'file' && ['.png', '.jpg', '.jpeg', '.webp'].includes(extOf(n.name)) && !vfs.pathOf(n).startsWith('/Papierkorb'))
    .slice(0, 200)
    .map((n) => vfs.pathOf(n));
}

function MaterialTab({ o }: { o: SObject }) {
  const materials = useStudio((s) => s.doc.materials);
  const selected = useStudio((s) => s.selected);
  if (!(o.type === 'mesh' || o.type === 'text' || o.type === 'curve')) return <p className="s3d-muted">Dieses Objekt hat kein Material.</p>;
  const m = o.material ? materials.find((x) => x.id === o.material) : undefined;
  const set = (patch: Partial<MaterialDef>, merge?: string) => m && updateMaterial(m.id, patch, 'Material ändern', merge);
  const users = m ? getDoc().objects.filter((x) => x.material === m.id).length : 0;
  return (
    <>
      <Section title="Materialslot">
        <div className="s3d-btnrow">
          <Sel value={m?.id ?? ''} options={[{ value: '', label: 'Kein Material' }, ...materials.map((x) => ({ value: x.id, label: x.name }))]} onChange={(v) => assignMaterial(selected.length ? selected : [o.id], v || null)} />
          <button type="button" className="ui-btn sm" onClick={() => newMaterialFor(o.id)} title="Neues Material für dieses Objekt">
            <Icon name="plus" size={13} /> Neu
          </button>
        </div>
        {m && users > 1 && <p className="s3d-muted">Wird von {users} Objekten genutzt. Änderungen wirken auf alle.</p>}
      </Section>
      {m && (
        <>
          <Section title="Oberfläche">
            <TextField label="Name" value={m.name} onCommit={(v) => v.trim() && set({ name: v.trim() })} />
            {m.nodes ? (
              <p className="s3d-hint">Dieses Material wird von Shader-Nodes gesteuert. Bearbeite es im Arbeitsbereich Materialien.</p>
            ) : (
              <>
                <ColorField label="Basisfarbe" value={m.color} onChange={(c) => set({ color: c }, `mat:${m.id}:color`)} />
                <RangeRow label="Metallisch" value={m.metalness} min={0} max={1} onChange={(v) => set({ metalness: v }, `mat:${m.id}:metal`)} />
                <RangeRow label="Rauheit" value={m.roughness} min={0} max={1} onChange={(v) => set({ roughness: v }, `mat:${m.id}:rough`)} />
                <ColorField label="Emission" value={m.emissive} onChange={(c) => set({ emissive: c }, `mat:${m.id}:em`)} />
                <RangeRow label="Emissionsstärke" value={m.emissiveIntensity} min={0} max={20} step={0.1} onChange={(v) => set({ emissiveIntensity: v }, `mat:${m.id}:emi`)} />
              </>
            )}
            <RangeRow label="Deckkraft" value={m.opacity} min={0} max={1} onChange={(v) => set({ opacity: v }, `mat:${m.id}:op`)} />
            <RangeRow label="Transmission (Glas)" value={m.transmission} min={0} max={1} onChange={(v) => set({ transmission: v }, `mat:${m.id}:tr`)} />
            <RangeRow label="Brechungsindex" value={m.ior} min={1} max={2.5} onChange={(v) => set({ ior: v }, `mat:${m.id}:ior`)} />
            <Check label="Beidseitig" value={m.doubleSided} onChange={(v) => set({ doubleSided: v })} />
          </Section>
          {!m.nodes && (
            <Section title="Textur">
              <Row label="Art">
                <Sel
                  value={m.texture?.kind ?? ''}
                  options={[
                    { value: '', label: 'Keine' },
                    { value: 'checker', label: 'Schachbrett' },
                    { value: 'noise', label: 'Rauschen' },
                    { value: 'gradient', label: 'Verlauf' },
                    { value: 'bricks', label: 'Ziegel' },
                    { value: 'image', label: 'Bild' },
                  ]}
                  onChange={(k) => set({ texture: k ? { kind: k as NonNullable<MaterialDef['texture']>['kind'], scale: m.texture?.scale ?? 4, color2: m.texture?.color2 ?? '#1b1f33', path: m.texture?.path } : null })}
                />
              </Row>
              {m.texture && m.texture.kind !== 'image' && (
                <>
                  <NumField label="Maßstab" value={m.texture.scale} step={0.5} min={0.1} max={100} onChange={(v, f) => set({ texture: { ...m.texture!, scale: v } }, f ? undefined : `mat:${m.id}:ts`)} />
                  <ColorField label="Zweite Farbe" value={m.texture.color2} onChange={(c) => set({ texture: { ...m.texture!, color2: c } }, `mat:${m.id}:c2`)} />
                </>
              )}
              {m.texture?.kind === 'image' && (
                <Row label="Bild">
                  <Sel value={m.texture.path ?? ''} options={[{ value: '', label: 'Bild wählen...' }, ...imagePaths().map((p) => ({ value: p, label: p }))]} onChange={(p) => set({ texture: { ...m.texture!, path: p || undefined } })} />
                </Row>
              )}
            </Section>
          )}
          <Section title="Shader-Nodes" defaultOpen={!!m.nodes}>
            {m.nodes ? (
              <div className="s3d-btnrow">
                <button type="button" className="ui-btn sm" onClick={() => studio.set({ workspace: 'materials' })}>
                  Node-Editor öffnen
                </button>
                <button type="button" className="ui-btn sm ghost" onClick={() => set({ nodes: null })}>
                  Nodes entfernen
                </button>
              </div>
            ) : (
              <button type="button" className="ui-btn sm" onClick={() => set({ nodes: graphFromMaterial(m) })}>
                Nodes verwenden
              </button>
            )}
          </Section>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- data

function DataTab({ o }: { o: SObject }) {
  const mode = useStudio((s) => s.mode);
  const activeBone = useStudio((s) => s.activeBone);
  const objects = useStudio((s) => s.doc.objects);
  const activeCamera = useStudio((s) => s.doc.activeCamera);
  useStudio((s) => s.frame);
  const merge = (k: string, f: boolean) => (f ? undefined : `data:${o.id}:${k}`);
  if (o.type === 'light' && o.light) {
    const L = o.light;
    const setL = (p: Partial<typeof L>, m?: string) => updateObject(o.id, { light: { ...L, ...p } }, 'Licht ändern', m);
    return (
      <Section title="Licht">
        <Row label="Art">
          <Sel value={L.kind} options={(Object.keys(LIGHT_LABEL) as LightKind[]).map((k) => ({ value: k, label: LIGHT_LABEL[k] }))} onChange={(k) => setL({ ...defaultLight(k), color: L.color })} />
        </Row>
        <ColorField label="Farbe" value={L.color} onChange={(c) => setL({ color: c }, 'lc')} />
        <NumField label="Stärke" value={L.intensity} step={0.5} min={0} max={1000} onChange={(v, f) => setL({ intensity: v }, merge('li', f))} />
        {(L.kind === 'point' || L.kind === 'spot') && <NumField label="Reichweite" value={L.distance} step={0.5} min={0} max={500} title="0 = unbegrenzt" onChange={(v, f) => setL({ distance: v }, merge('ld', f))} />}
        {L.kind === 'spot' && (
          <>
            <NumField label="Kegelwinkel" value={L.angle * DEG} step={1} min={1} max={89} digits={1} suffix="°" onChange={(v, f) => setL({ angle: v / DEG }, merge('la', f))} />
            <RangeRow label="Weichheit" value={L.penumbra} min={0} max={1} onChange={(v) => setL({ penumbra: v }, 'lp')} />
          </>
        )}
        {L.kind === 'hemisphere' && <ColorField label="Bodenfarbe" value={L.groundColor} onChange={(c) => setL({ groundColor: c }, 'lg')} />}
        {L.kind === 'area' && (
          <>
            <NumField label="Breite" value={L.width} step={0.1} min={0.05} max={50} onChange={(v, f) => setL({ width: v }, merge('lw', f))} />
            <NumField label="Höhe" value={L.height} step={0.1} min={0.05} max={50} onChange={(v, f) => setL({ height: v }, merge('lh', f))} />
          </>
        )}
        {L.kind !== 'hemisphere' && L.kind !== 'area' && <Check label="Wirft Schatten" value={L.castShadow} onChange={(v) => setL({ castShadow: v })} />}
        <p className="s3d-hint">Lichter wirken in der Schattierung Gerendert und beim Rendern.</p>
      </Section>
    );
  }
  if (o.type === 'camera' && o.camera) {
    const C = o.camera;
    const setC = (p: Partial<typeof C>, m?: string) => updateObject(o.id, { camera: { ...C, ...p } }, 'Kamera ändern', m);
    return (
      <Section title="Kamera">
        <NumField label="Sichtfeld" value={C.fov} step={1} min={5} max={140} digits={1} suffix="°" onChange={(v, f) => setC({ fov: v }, merge('cf', f))} />
        <NumField label="Nah" value={C.near} step={0.01} min={0.001} max={10} onChange={(v, f) => setC({ near: v }, merge('cn', f))} />
        <NumField label="Fern" value={C.far} step={10} min={1} max={10000} onChange={(v, f) => setC({ far: v }, merge('cr', f))} />
        <div className="s3d-btnrow">
          <button type="button" className="ui-btn sm" disabled={activeCamera === o.id} onClick={() => setActiveCamera(o.id)}>
            {activeCamera === o.id ? 'Aktive Kamera' : 'Als aktive Kamera'}
          </button>
          <button type="button" className="ui-btn sm ghost" disabled={activeCamera !== o.id} onClick={() => viewRef.current?.cameraView()}>
            Durch Kamera sehen
          </button>
          <button type="button" className="ui-btn sm ghost" disabled={activeCamera !== o.id} onClick={() => viewRef.current?.viewToCamera()}>
            Kamera an Ansicht
          </button>
        </div>
      </Section>
    );
  }
  if (o.type === 'text' && o.text) {
    const T = o.text;
    const setT = (p: Partial<typeof T>, m?: string) => updateObject(o.id, { text: { ...T, ...p } }, 'Text ändern', m);
    return (
      <Section title="Text">
        <TextField label="Inhalt" value={T.text} multiline onCommit={(v) => setT({ text: v.slice(0, 200) || ' ' })} />
        <NumField label="Größe" value={T.size} step={0.05} min={0.05} max={20} onChange={(v, f) => setT({ size: v }, merge('ts', f))} />
        <NumField label="Tiefe" value={T.depth} step={0.02} min={0} max={5} onChange={(v, f) => setT({ depth: v }, merge('td', f))} />
        <Check label="Fett" value={T.bold} onChange={(v) => setT({ bold: v })} />
      </Section>
    );
  }
  if (o.type === 'curve' && o.curve) {
    const Cu = o.curve;
    const setCu = (p: Partial<typeof Cu>, m?: string) => updateObject(o.id, { curve: { ...Cu, ...p } }, 'Kurve ändern', m);
    return (
      <Section title="Kurve">
        <NumField label="Radius" value={Cu.radius} step={0.01} min={0.001} max={5} onChange={(v, f) => setCu({ radius: v }, merge('cr', f))} />
        <NumField label="Segmente" value={Cu.tubularSegments} step={4} min={8} max={512} digits={0} onChange={(v, f) => setCu({ tubularSegments: Math.round(v) }, merge('cs', f))} />
        <NumField label="Rundung" value={Cu.radialSegments} step={1} min={3} max={64} digits={0} onChange={(v, f) => setCu({ radialSegments: Math.round(v) }, merge('cq', f))} />
        <Check label="Geschlossen" value={Cu.closed} onChange={(v) => setCu({ closed: v })} />
        <div className="s3d-sub">Kontrollpunkte</div>
        {Cu.points.map((p, i) => (
          <div key={i} className="s3d-pointrow">
            <Vec3Field label={`Punkt ${i + 1}`} value={p} step={0.05} onChange={(v, f) => setCu({ points: Cu.points.map((x, k) => (k === i ? v : x)) }, merge(`cp${i}`, f))} />
            <button type="button" className="s3d-mini danger" disabled={Cu.points.length <= 2} onClick={() => setCu({ points: Cu.points.filter((_, k) => k !== i) })} aria-label="Punkt entfernen">
              <Icon name="close" size={13} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="ui-btn sm"
          onClick={() => {
            const a = Cu.points[Cu.points.length - 1];
            const b = Cu.points[Cu.points.length - 2] ?? [a[0] - 1, a[1], a[2]];
            setCu({ points: [...Cu.points, [a[0] + (a[0] - b[0]), a[1] + (a[1] - b[1]), a[2] + (a[2] - b[2])]] });
          }}
        >
          <Icon name="plus" size={13} /> Punkt anhängen
        </button>
      </Section>
    );
  }
  if (o.type === 'particles' && o.particles) {
    const P = o.particles;
    const setP = (p: Partial<typeof P>, m?: string) => updateObject(o.id, { particles: { ...P, ...p } }, 'Partikel ändern', m);
    return (
      <Section title="Partikelsystem">
        <NumField label="Anzahl" value={P.count} step={10} min={1} max={20000} digits={0} onChange={(v, f) => setP({ count: Math.round(v) }, merge('pc', f))} />
        <NumField label="Rate / s" value={P.rate} step={5} min={1} max={5000} digits={0} onChange={(v, f) => setP({ rate: Math.round(v) }, merge('pr', f))} />
        <NumField label="Tempo" value={P.speed} step={0.1} min={0} max={50} onChange={(v, f) => setP({ speed: v }, merge('ps', f))} />
        <NumField label="Streuung" value={P.spread} step={0.05} min={0} max={3.14} onChange={(v, f) => setP({ spread: v }, merge('pd', f))} />
        <NumField label="Schwerkraft" value={P.gravity} step={0.1} min={-30} max={30} onChange={(v, f) => setP({ gravity: v }, merge('pg', f))} />
        <NumField label="Lebensdauer" value={P.lifetime} step={0.1} min={0.1} max={30} suffix="s" onChange={(v, f) => setP({ lifetime: v }, merge('pl', f))} />
        <NumField label="Größe" value={P.size} step={0.01} min={0.005} max={2} onChange={(v, f) => setP({ size: v }, merge('pz', f))} />
        <NumField label="Zufallswert" value={P.seed} step={1} min={0} max={9999} digits={0} onChange={(v, f) => setP({ seed: Math.round(v) }, merge('pe', f))} />
        <ColorField label="Farbe" value={P.color} onChange={(c) => setP({ color: c }, 'pk')} />
        <p className="s3d-hint">Die Partikel bewegen sich beim Abspielen der Zeitleiste.</p>
      </Section>
    );
  }
  if (o.type === 'armature' && o.armature) {
    const A = o.armature;
    const bone = A.bones.find((b) => b.id === activeBone) ?? null;
    const meshes = objects.filter((x) => x.type === 'mesh' && x.mesh);
    return (
      <>
        <Section title="Knochen" right={<small className="s3d-muted">{A.bones.length}</small>}>
          <ul className="s3d-bones">
            {A.bones.map((b) => (
              <li key={b.id}>
                <button type="button" className={b.id === activeBone ? 'on' : ''} onClick={() => studio.set({ activeBone: b.id })}>
                  {b.name}
                  {b.parent && <small> ({A.bones.find((x) => x.id === b.parent)?.name})</small>}
                </button>
              </li>
            ))}
          </ul>
          <div className="s3d-btnrow">
            <button type="button" className="ui-btn sm" onClick={() => addBone(o.id, activeBone)} title="Neuer Knochen am Ende des aktiven Knochens">
              <Icon name="plus" size={13} /> Knochen
            </button>
            <button type="button" className="ui-btn sm ghost" disabled={!bone || A.bones.length <= 1} onClick={() => bone && deleteBone(o.id, bone.id)}>
              Löschen
            </button>
          </div>
          {bone && mode !== 'pose' && (
            <div className="s3d-card">
              <TextField label="Name" value={bone.name} onCommit={(v) => v.trim() && updateBone(o.id, bone.id, { name: v.trim() }, 'Knochen umbenennen')} />
              <Vec3Field label="Kopf" value={bone.head} step={0.05} onChange={(v, f) => updateBone(o.id, bone.id, { head: v }, 'Knochen ändern', f ? undefined : `bh:${bone.id}`)} />
              <Vec3Field label="Spitze" value={bone.tail} step={0.05} onChange={(v, f) => updateBone(o.id, bone.id, { tail: v }, 'Knochen ändern', f ? undefined : `bt:${bone.id}`)} />
            </div>
          )}
        </Section>
        <Section title="Pose">
          {mode !== 'pose' && <p className="s3d-hint">Wechsle in den Pose-Modus, um Knochen zu drehen und zu animieren. Knochen lassen sich im Viewport anklicken.</p>}
          {mode === 'pose' && bone && (
            <>
              <Vec3Field label={`Drehung ${bone.name}`} value={toDeg(bonePose(o.id, bone.id))} suffix="°" step={1} digits={1} onChange={(v, f) => setBonePose(o.id, bone.id, toRad(v), f)} />
              <div className="s3d-btnrow">
                <button type="button" className="ui-btn sm" onClick={() => keyBone(o.id, bone.id)}>
                  <Icon name="record" size={13} /> Schlüsselbild
                </button>
              </div>
            </>
          )}
          {mode === 'pose' && !bone && <p className="s3d-hint">Klicke einen Knochen an oder wähle ihn in der Liste.</p>}
          <button type="button" className="ui-btn sm ghost" onClick={() => resetPose(o.id)}>
            Pose zurücksetzen
          </button>
        </Section>
        <Section title="Mesh binden">
          <p className="s3d-hint">Bindet ein Mesh mit automatischen Gewichten an dieses Skelett. Spätere Änderungen an der Mesh-Topologie lösen die Bindung.</p>
          <Sel
            value=""
            options={[{ value: '', label: meshes.length ? 'Mesh wählen...' : 'Keine Meshes in der Szene' }, ...meshes.map((x) => ({ value: x.id, label: `${x.name}${x.skin?.armature === o.id ? ' (gebunden)' : ''}` }))]}
            onChange={(id) => {
              if (!id) return;
              if (bindToArmature(id, o.id)) notify({ title: 'Gebunden', body: 'Das Mesh folgt jetzt der Pose.', tone: 'success', duration: 2500 });
            }}
          />
        </Section>
      </>
    );
  }
  if (o.type === 'mesh') {
    const st = meshStats(o.mesh);
    const fin = finalMesh(o);
    const fst = meshStats(fin);
    return (
      <>
        <Section title="Mesh">
          <Row label="Eckpunkte">{st.verts.toLocaleString('de-DE')}</Row>
          <Row label="Flächen">{st.faces.toLocaleString('de-DE')}</Row>
          <Row label="Dreiecke">{st.tris.toLocaleString('de-DE')}</Row>
          {(o.modifiers?.length || o.geoNodes) && <Row label="Nach Modifikatoren">{`${fst.verts.toLocaleString('de-DE')} Punkte, ${fst.tris.toLocaleString('de-DE')} Dreiecke`}</Row>}
        </Section>
        {o.skin && (
          <Section title="Skelett-Bindung">
            <Row label="Skelett">{objects.find((x) => x.id === o.skin!.armature)?.name ?? 'fehlt'}</Row>
            <button type="button" className="ui-btn sm ghost" onClick={() => unbind(o.id)}>
              Bindung lösen
            </button>
          </Section>
        )}
      </>
    );
  }
  return <p className="s3d-muted">Keine weiteren Daten für {TYPE_LABEL[o.type]}.</p>;
}

// ---------------------------------------------------------------- physics

function PhysicsTab({ o }: { o: SObject | null }) {
  const simBaked = useStudio((s) => s.simBaked);
  const frame = useStudio((s) => s.frame);
  const [ground, setGround] = useState(true);
  const [busy, setBusy] = useState(false);
  const P = o?.physics;
  const setP = (p: Partial<PhysicsDef>, m?: string) => o && P && updateObject(o.id, { physics: { ...P, ...p } }, 'Physik ändern', m);
  const canPhys = o && (o.type === 'mesh' || o.type === 'text' || o.type === 'curve');
  return (
    <>
      {o && canPhys && (
        <Section title={`Physik: ${o.name}`}>
          <Row label="Art">
            <Sel<'' | PhysicsDef['kind']>
              value={P?.kind ?? ''}
              options={[
                { value: '', label: 'Keine' },
                { value: 'rigid', label: 'Starrkörper' },
                { value: 'collider', label: 'Kollision (fest)' },
                ...(o.type === 'mesh' ? [{ value: 'cloth' as const, label: 'Stoff' }] : []),
              ]}
              onChange={(k) => updateObject(o.id, { physics: k ? defaultPhysics(k) : undefined }, k ? 'Physik hinzufügen' : 'Physik entfernen')}
            />
          </Row>
          {P && P.kind === 'rigid' && (
            <>
              <NumField label="Masse" value={P.mass} step={0.1} min={0.01} max={1000} suffix="kg" onChange={(v, f) => setP({ mass: v }, f ? undefined : 'pm')} />
              <Check label="Dynamisch" value={P.dynamic} onChange={(v) => setP({ dynamic: v })} />
            </>
          )}
          {P && P.kind !== 'cloth' && (
            <>
              <RangeRow label="Reibung" value={P.friction} min={0} max={1} onChange={(v) => setP({ friction: v }, 'pf')} />
              <RangeRow label="Sprungkraft" value={P.restitution} min={0} max={1} onChange={(v) => setP({ restitution: v }, 'pr')} />
            </>
          )}
          {P && P.kind === 'cloth' && (
            <>
              <RangeRow label="Steifigkeit" value={P.stiffness} min={0.1} max={1} onChange={(v) => setP({ stiffness: v }, 'ps')} />
              <Check label="Obere Kante festhalten" value={P.pinTop} onChange={(v) => setP({ pinTop: v })} />
              <p className="s3d-hint">Stoff braucht eine unterteilte Fläche (z. B. Raster).</p>
              {simBaked && (
                <button
                  type="button"
                  className="ui-btn sm ghost"
                  onClick={() => {
                    const m = clothMeshAt(o.id, frame);
                    if (!m) return;
                    studio.set({ selected: [o.id] });
                    setActiveMesh(m, 'Stoffzustand übernehmen');
                    clearSimulation(viewRef.current);
                  }}
                >
                  Zustand bei Bild {frame} übernehmen
                </button>
              )}
            </>
          )}
        </Section>
      )}
      {!canPhys && <p className="s3d-muted">{o ? 'Physik gibt es für Meshes, Texte und Kurven.' : 'Kein Objekt ausgewählt.'}</p>}
      <Section title="Simulation">
        <Check label="Boden als Kollision" value={ground} onChange={setGround} />
        <div className="s3d-btnrow">
          <button
            type="button"
            className="ui-btn sm primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setTimeout(() => {
                try {
                  const r = bakeSimulation(getDoc(), { ground });
                  if (!r.bodies && !r.cloths) notify({ title: 'Nichts zu simulieren', body: 'Gib Objekten zuerst Physik (Starrkörper oder Stoff).', tone: 'info' });
                  else {
                    notify({ title: 'Simulation berechnet', body: `${r.frames} Bilder, ${r.bodies} Starrkörper, ${r.cloths} Stoff`, tone: 'success', duration: 3000 });
                    studio.set({ frame: getDoc().animation.start, playing: true });
                  }
                } catch (e) {
                  notify({ title: 'Simulation fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
                } finally {
                  setBusy(false);
                }
              }, 30);
            }}
          >
            {busy ? 'Berechne...' : 'Simulation berechnen'}
          </button>
          <button type="button" className="ui-btn sm ghost" disabled={!simBaked} onClick={() => clearSimulation(viewRef.current)}>
            Cache löschen
          </button>
        </div>
        <p className="s3d-hint">Berechnet den Bildbereich der Zeitleiste. Danach spielt die Zeitleiste das Ergebnis ab.</p>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- world / render

function WorldTab() {
  const w = useStudio((s) => s.doc.world);
  const setW = (p: Partial<typeof w>, m?: string) => commit((d) => ({ ...d, world: { ...d.world, ...p } }), 'Welt ändern', {}, m);
  return (
    <Section title="Welt">
      <ColorField label="Hintergrund" value={w.background} onChange={(c) => setW({ background: c }, 'wb')} />
      <RangeRow label="Umgebungslicht" value={w.ambient} min={0} max={2} onChange={(v) => setW({ ambient: v }, 'wa')} />
      <Check label="Umgebungsbeleuchtung (Studio-Reflexionen)" value={w.environment} onChange={(v) => setW({ environment: v })} />
      <Check label="Bodenraster anzeigen" value={w.grid} onChange={(v) => setW({ grid: v })} />
    </Section>
  );
}

export function EffectStack() {
  const fx = useStudio((s) => s.doc.compositing);
  return (
    <div className="s3d-fx">
      <Sel<'' | PostEffectType>
        value=""
        options={[{ value: '', label: 'Effekt hinzufügen...' }, ...(Object.keys(EFFECT_LABEL) as PostEffectType[]).map((t) => ({ value: t, label: EFFECT_LABEL[t] }))]}
        onChange={(t) => t && addEffect(t)}
      />
      {!fx.length && <p className="s3d-muted">Keine Effekte. Sie werden beim Rendern auf das Bild angewendet.</p>}
      {fx.map((e, i) => (
        <div key={e.id} className={`s3d-card ${e.enabled ? '' : 'off'}`}>
          <header>
            <input type="checkbox" checked={e.enabled} onChange={(ev) => updateEffect(e.id, { enabled: ev.target.checked })} aria-label="Aktiv" />
            <b>{EFFECT_LABEL[e.type]}</b>
            <span className="s3d-grow" />
            <button type="button" className="s3d-mini" disabled={i === 0} onClick={() => moveEffect(e.id, -1)} aria-label="Nach oben">
              <Icon name="chevronUp" size={13} />
            </button>
            <button type="button" className="s3d-mini" disabled={i === fx.length - 1} onClick={() => moveEffect(e.id, 1)} aria-label="Nach unten">
              <Icon name="chevronDown" size={13} />
            </button>
            <button type="button" className="s3d-mini danger" onClick={() => removeEffect(e.id)} aria-label="Entfernen">
              <Icon name="close" size={13} />
            </button>
          </header>
          {e.type !== 'grade' && <RangeRow label="Stärke" value={e.amount} min={0} max={e.type === 'bloom' ? 2 : 1} onChange={(v) => updateEffect(e.id, { amount: v }, `fx:${e.id}:a`)} />}
          {e.type === 'bloom' && (
            <>
              <RangeRow label="Schwelle" value={e.p1} min={0} max={1} onChange={(v) => updateEffect(e.id, { p1: v }, `fx:${e.id}:1`)} />
              <RangeRow label="Radius" value={e.p2} min={1} max={60} step={1} format={(v) => `${v.toFixed(0)} px`} onChange={(v) => updateEffect(e.id, { p2: v }, `fx:${e.id}:2`)} />
            </>
          )}
          {e.type === 'grade' && (
            <>
              <RangeRow label="Kontrast" value={e.p1} min={0.5} max={2} onChange={(v) => updateEffect(e.id, { p1: v }, `fx:${e.id}:1`)} />
              <RangeRow label="Sättigung" value={e.p2} min={0} max={2} onChange={(v) => updateEffect(e.id, { p2: v }, `fx:${e.id}:2`)} />
              <RangeRow label="Temperatur" value={e.p3} min={-1} max={1} onChange={(v) => updateEffect(e.id, { p3: v }, `fx:${e.id}:3`)} />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function RenderTab({ onRender, onRenderAnim }: { onRender: () => void; onRenderAnim: () => void }) {
  const r = useStudio((s) => s.doc.render);
  const anim = useStudio((s) => s.doc.animation);
  const cams = useStudio((s) => s.doc.objects.filter((o) => o.type === 'camera'));
  const activeCamera = useStudio((s) => s.doc.activeCamera);
  const setR = (p: Partial<typeof r>, m?: string) => commit((d) => ({ ...d, render: { ...d.render, ...p } }), 'Render-Einstellungen', {}, m);
  const presets: [string, number, number][] = [
    ['HD 1280 x 720', 1280, 720],
    ['Full HD 1920 x 1080', 1920, 1080],
    ['Quadrat 1080', 1080, 1080],
    ['Hochformat 1080 x 1920', 1080, 1920],
    ['4K 3840 x 2160', 3840, 2160],
  ];
  return (
    <>
      <Section title="Ausgabe">
        <Row label="Kamera">
          <Sel value={activeCamera ?? ''} options={[{ value: '', label: 'Aktuelle Ansicht' }, ...cams.map((c) => ({ value: c.id, label: c.name }))]} onChange={(id) => commit((d) => ({ ...d, activeCamera: id || null }), 'Aktive Kamera')} />
        </Row>
        <Row label="Format">
          <Sel
            value={presets.find((p) => p[1] === r.width && p[2] === r.height)?.[0] ?? ''}
            options={[{ value: '', label: 'Eigenes Format' }, ...presets.map((p) => ({ value: p[0], label: p[0] }))]}
            onChange={(v) => {
              const p = presets.find((x) => x[0] === v);
              if (p) setR({ width: p[1], height: p[2] });
            }}
          />
        </Row>
        <NumField label="Breite" value={r.width} step={10} min={16} max={4096} digits={0} suffix="px" onChange={(v, f) => setR({ width: Math.round(v) }, f ? undefined : 'rw')} />
        <NumField label="Höhe" value={r.height} step={10} min={16} max={4096} digits={0} suffix="px" onChange={(v, f) => setR({ height: Math.round(v) }, f ? undefined : 'rh')} />
        <Row label="Qualität">
          <Sel value={r.samples >= 4 ? 'high' : 'fast'} options={[{ value: 'fast', label: 'Schnell' }, { value: 'high', label: 'Hoch (Supersampling)' }]} onChange={(v) => setR({ samples: v === 'high' ? 8 : 1 })} />
        </Row>
        <Check label="Transparenter Hintergrund" value={r.transparent} onChange={(v) => setR({ transparent: v })} />
        <div className="s3d-btnrow">
          <button type="button" className="ui-btn sm primary" onClick={onRender} title="F12">
            <Icon name="camera" size={13} /> Bild rendern
          </button>
          <button type="button" className="ui-btn sm" onClick={onRenderAnim}>
            <Icon name="play" size={13} /> Animation rendern
          </button>
        </div>
        <p className="s3d-hint">Bilder landen in /Bilder, Animationen in /Projekte/3D/Renders. Echtzeit-Rendering mit three.js (Rasterisierung, kein Pathtracing).</p>
      </Section>
      <Section title="Bildbereich">
        <NumField label="Bilder pro Sekunde" value={anim.fps} step={1} min={1} max={120} digits={0} onChange={(v, f) => commit((d) => ({ ...d, animation: { ...d.animation, fps: Math.round(v) } }), 'Bildrate', {}, f ? undefined : 'afps')} />
        <p className="s3d-muted">
          Bild {anim.start} bis {anim.end} ({((anim.end - anim.start + 1) / anim.fps).toFixed(1)} s)
        </p>
      </Section>
      <Section title="Compositing (Nachbearbeitung)">
        <EffectStack />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- panel

const TABS: { id: PropTab; icon: string; label: string }[] = [
  { id: 'object', icon: 'sliders', label: 'Objekt' },
  { id: 'modifiers', icon: 'magic', label: 'Modifikatoren' },
  { id: 'material', icon: 'palette', label: 'Material' },
  { id: 'data', icon: 'info', label: 'Daten' },
  { id: 'physics', icon: 'bolt', label: 'Physik' },
  { id: 'world', icon: 'globe', label: 'Welt' },
  { id: 'render', icon: 'camera', label: 'Rendern' },
];

export function Properties({ tab, onTab, onRender, onRenderAnim }: { tab: PropTab; onTab: (t: PropTab) => void; onRender: () => void; onRenderAnim: () => void }) {
  const o = useStudio((s) => {
    const id = s.selected[s.selected.length - 1];
    return id ? (s.doc.objects.find((x) => x.id === id) ?? null) : null;
  });
  const objTabs: PropTab[] = ['object', 'modifiers', 'material', 'data'];
  const needsObj = objTabs.includes(tab);
  return (
    <div className="s3d-props">
      <nav className="s3d-ptabs" aria-label="Eigenschaften">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} onClick={() => onTab(t.id)} title={t.label} aria-label={t.label} aria-pressed={tab === t.id}>
            <Icon name={t.icon} size={15} />
          </button>
        ))}
      </nav>
      <div className="s3d-pbody">
        <div className="s3d-panel-title">
          <span>{TABS.find((t) => t.id === tab)?.label}</span>
          {o && needsObj && <small>{o.name}</small>}
        </div>
        {needsObj && !o && <p className="s3d-muted">Wähle ein Objekt im Viewport oder in der Szenenliste.</p>}
        {o && tab === 'object' && <ObjectTab o={o} />}
        {o && tab === 'modifiers' && <ModifiersTab o={o} />}
        {o && tab === 'material' && <MaterialTab o={o} />}
        {o && tab === 'data' && <DataTab o={o} />}
        {tab === 'physics' && <PhysicsTab o={o} />}
        {tab === 'world' && <WorldTab />}
        {tab === 'render' && <RenderTab onRender={onRender} onRenderAnim={onRenderAnim} />}
        {o && needsObj && tab === 'object' && <AnimationSection o={o} />}
      </div>
    </div>
  );
}

function AnimationSection({ o }: { o: SObject }) {
  const tracks = useStudio((s) => s.doc.animation.tracks.filter((t) => t.obj === o.id));
  if (!tracks.length) return null;
  const interp = tracks[0].keys[0]?.interp ?? 'bezier';
  return (
    <Section title="Animation" defaultOpen={false}>
      <Row label="Übergang">
        <Sel<Interp>
          value={interp}
          options={[
            { value: 'bezier', label: 'Weich' },
            { value: 'linear', label: 'Linear' },
            { value: 'constant', label: 'Konstant' },
          ]}
          onChange={(v) => commit((d) => setInterpolation(d, o.id, v), 'Übergang ändern')}
        />
      </Row>
      <p className="s3d-muted">{tracks.reduce((n, t) => n + t.keys.length, 0)} Schlüsselbilder in {tracks.length} Spuren</p>
      <button type="button" className="ui-btn sm ghost" onClick={() => commit((d) => clearAnimation(d, o.id), 'Animation löschen')}>
        Animation löschen
      </button>
    </Section>
  );
}
