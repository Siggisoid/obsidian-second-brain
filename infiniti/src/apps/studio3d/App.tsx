// INFINITI 3D Studio: inspired by professional 3D programs, deliberately
// simpler. Layout: top bar (file, workspaces, mode, shading), tool bar,
// viewport, outliner and properties on the right, a workspace-dependent
// bottom panel (timeline, node editor, compositing) and a status bar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { choiceDialog } from '../../core/dialogs';
import { importFiles } from '../../core/files';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { joinPath, vfs } from '../../core/storage/vfs';
import { setCloseGuard, setWindowTitle, useIsFocused, useWindow, openFile } from '../../shell/wm';
import { Icon, openContextMenu, type MenuItem } from '../../ui';
import type { AppProps } from '../types';
import { attachStudioCommands } from './commands';
import { confirmDiscard, exportCmd, listModels, listScenes, newSceneCmd, openFromDevice, openPath, PROJECT_DIR, saveScene, writeScene } from './fileops';
import { GEO_NODES } from './geoNodes';
import { EditInteraction, PoseInteraction, SculptInteraction } from './interactions';
import { serializeScene, meshStats } from './io';
import type { PolyMesh, PrimitiveKind } from './mesh';
import { deleteFaces, deleteVerts, extrude, flipSelected, insetFaces, makeFace, mergeAtCenter, selectLinked, subdivideFaces, allVerts, type EditResult } from './meshEdit';
import { LIGHT_LABEL, PRIMITIVE_LABEL, type LightKind } from './model';
import { subdivideSurface } from './modifiers';
import { NodeEditor } from './NodeEditor';
import { addArmature, addByKind, addCamera, addCurve, addEmpty, addLight, addParticles, addPrimitive, addText, groupSelected, joinSelected, parentTo, PRIMITIVES, toggleVisibility, unhideAll } from './ops';
import { Outliner } from './Outliner';
import { insertKeys, keyBone, viewRef } from './panelOps';
import { EffectStack, Properties, type PropTab } from './Properties';
import { renderAnimation, renderPreview, renderStill, webmSupported, type AnimFormat } from './render';
import { SHADER_NODES } from './shaderNodes';
import {
  activeObject,
  deleteSelected,
  duplicateSelected,
  redo,
  resetStudio,
  select,
  selectAll,
  setActiveMesh,
  studio,
  undo,
  updateMaterial,
  updateObject,
  useStudio,
  type Mode,
  type SculptBrush,
  type Shading,
  type Tool,
  type Workspace,
} from './store';
import { Timeline } from './Timeline';
import { finalMesh, SceneView, type ViewPreset } from './view';
import './studio3d.css';

// ---------------------------------------------------------------- workspaces

interface WsDef {
  id: Workspace;
  label: string;
  bottom: 'timeline' | 'shader' | 'geo' | 'compositing' | 'strip';
  shading?: Shading;
  tab?: PropTab;
}

const WORKSPACES: WsDef[] = [
  { id: 'modeling', label: 'Modellieren', bottom: 'strip', tab: 'object' },
  { id: 'sculpting', label: 'Sculpten', bottom: 'strip' },
  { id: 'animation', label: 'Animation', bottom: 'timeline', shading: 'material', tab: 'object' },
  { id: 'materials', label: 'Materialien', bottom: 'shader', shading: 'material', tab: 'material' },
  { id: 'geonodes', label: 'Geometrie-Nodes', bottom: 'geo', tab: 'modifiers' },
  { id: 'lighting', label: 'Beleuchtung', bottom: 'strip', shading: 'rendered', tab: 'world' },
  { id: 'rendering', label: 'Rendern', bottom: 'strip', shading: 'rendered', tab: 'render' },
  { id: 'compositing', label: 'Compositing', bottom: 'compositing', tab: 'render' },
];

const MODE_LABEL: Record<Mode, string> = { object: 'Objektmodus', edit: 'Bearbeiten', sculpt: 'Sculpten', pose: 'Pose' };
const SHADING: { id: Shading; label: string; title: string }[] = [
  { id: 'wire', label: 'Draht', title: 'Drahtgitter' },
  { id: 'solid', label: 'Solide', title: 'Solide Schattierung (schnell)' },
  { id: 'material', label: 'Material', title: 'Materialvorschau mit Studiolicht' },
  { id: 'rendered', label: 'Gerendert', title: 'Szenenlichter, Schatten und Welt' },
];

const BRUSHES: { id: SculptBrush; label: string; title: string }[] = [
  { id: 'draw', label: 'Zeichnen', title: 'Oberfläche anheben' },
  { id: 'smooth', label: 'Glätten', title: 'Unebenheiten ausgleichen' },
  { id: 'inflate', label: 'Aufblasen', title: 'Entlang der Normalen aufblähen' },
  { id: 'grab', label: 'Greifen', title: 'Bereich ziehen' },
  { id: 'flatten', label: 'Abflachen', title: 'Auf eine Ebene drücken' },
  { id: 'pinch', label: 'Kneifen', title: 'Zur Pinselmitte ziehen' },
];

const HINTS: Record<Mode, string> = {
  object: 'Klick: auswählen  |  G/R/S: verschieben, drehen, skalieren  |  Umschalt+A: hinzufügen  |  Tab: bearbeiten  |  Ziehen: drehen, rechte Taste: schieben, Rad: zoomen',
  edit: '1/2/3: Punkt, Kante, Fläche  |  E: extrudieren  |  I: einfügen  |  X: löschen  |  M: zusammenführen  |  F: Fläche  |  A: alles  |  Tab: zurück',
  sculpt: 'Ziehen auf dem Mesh: sculpten  |  [ und ]: Radius  |  Umschalt+[ und ]: Stärke  |  Ziehen daneben: Ansicht drehen',
  pose: 'Knochen anklicken  |  Drehung im Eigenschaften-Panel (Daten)  |  I: Schlüsselbild',
};

// ---------------------------------------------------------------- actions

function setMode(mode: Mode) {
  const s = studio.get();
  if (s.mode === mode) return;
  const o = activeObject();
  if ((mode === 'edit' || mode === 'sculpt') && (!o || o.type !== 'mesh' || !o.mesh)) {
    notify({ title: mode === 'edit' ? 'Bearbeiten nicht möglich' : 'Sculpten nicht möglich', body: o && (o.type === 'text' || o.type === 'curve') ? 'Wandle Text oder Kurve zuerst in ein Mesh um.' : 'Wähle zuerst ein Mesh-Objekt aus.', tone: 'info', duration: 2600 });
    return;
  }
  if (mode === 'pose' && (!o || o.type !== 'armature')) {
    notify({ title: 'Pose nicht möglich', body: 'Wähle zuerst ein Skelett aus.', tone: 'info', duration: 2600 });
    return;
  }
  const tool: Tool = mode === 'edit' ? (s.tool === 'knife' ? 'knife' : 'select') : s.tool === 'knife' || s.tool === 'select' ? 'move' : s.tool;
  studio.set({ mode, editVerts: [], selected: o ? [o.id] : [], tool: mode === 'object' ? (s.tool === 'knife' ? 'move' : s.tool) : tool, activeBone: mode === 'pose' ? s.activeBone : s.activeBone });
}

function editOp(fn: (m: PolyMesh, sel: number[]) => EditResult | null, label: string, hint: string): boolean {
  const o = activeObject();
  const s = studio.get();
  if (!o?.mesh || s.mode !== 'edit') return false;
  const r = fn(o.mesh, s.editVerts);
  if (!r) {
    notify({ title: `${label} nicht möglich`, body: hint, tone: 'info', duration: 2600 });
    return false;
  }
  setActiveMesh(r.mesh, label, r.sel);
  return true;
}

const ops = {
  extrude: () => editOp(extrude, 'Extrudieren', 'Wähle Flächen oder offene Randkanten aus.'),
  inset: (amount = 0.2) => editOp((m, s) => insetFaces(m, s, amount), 'Einfügen', 'Wähle mindestens eine Fläche aus.'),
  deleteVerts: () => editOp(deleteVerts, 'Punkte löschen', 'Wähle Punkte aus.'),
  deleteFaces: () => editOp(deleteFaces, 'Flächen löschen', 'Wähle Flächen aus.'),
  merge: () => editOp(mergeAtCenter, 'Zusammenführen', 'Wähle mindestens zwei Punkte aus.'),
  subdivide: () => editOp(subdivideFaces, 'Unterteilen', 'Wähle Flächen aus.'),
  flip: () => editOp(flipSelected, 'Normalen umdrehen', 'Wähle Flächen aus.'),
  face: () => editOp(makeFace, 'Fläche erzeugen', 'Wähle mindestens drei Punkte, die noch keine Fläche bilden.'),
};

function addMenuItems(): MenuItem[] {
  const prim = PRIMITIVES.map((k) => ({ label: `Mesh: ${PRIMITIVE_LABEL[k as PrimitiveKind]}`, icon: 'cube', onSelect: () => addPrimitive(k as PrimitiveKind) }));
  const lights = (Object.keys(LIGHT_LABEL) as LightKind[]).map((k) => ({ label: `Licht: ${LIGHT_LABEL[k]}`, icon: 'sun', onSelect: () => addLight(k) }));
  return [
    ...prim,
    { label: '', separator: true },
    { label: 'Text', icon: 'edit', onSelect: () => addText() },
    { label: 'Kurve', icon: 'pen', onSelect: () => addCurve() },
    { label: 'Leeres Objekt', icon: 'target', onSelect: () => addEmpty() },
    { label: '', separator: true },
    ...lights,
    { label: 'Kamera', icon: 'camera', onSelect: () => addCamera() },
    { label: '', separator: true },
    { label: 'Skelett', icon: 'user', onSelect: () => addArmature() },
    { label: 'Partikelsystem', icon: 'sparkle', onSelect: () => addParticles() },
  ];
}

function openMenuItems(): MenuItem[] {
  const scenes = listScenes().slice(0, 8);
  const models = listModels().slice(0, 6);
  return [
    ...(scenes.length ? scenes.map((p) => ({ label: `Szene: ${p.slice(PROJECT_DIR.length + 1)}`, icon: 'cube', onSelect: () => void openPath(p) })) : [{ label: 'Noch keine gespeicherten Szenen', disabled: true }]),
    { label: '', separator: true },
    ...models.map((p) => ({ label: `Importieren: ${p}`, icon: 'download', onSelect: () => void openPath(p) })),
    { label: 'Vom Gerät öffnen oder importieren...', icon: 'upload', onSelect: () => void openFromDevice() },
  ];
}

// ---------------------------------------------------------------- render overlay state

type RenderState =
  | { phase: 'idle' }
  | { phase: 'still' }
  | { phase: 'anim'; done: number; total: number; ctrl: AbortController }
  | { phase: 'result'; url: string; path: string; blob: Blob; w: number; h: number; ms: number };

// ---------------------------------------------------------------- viewport

function Viewport({ winId, onDropFiles, lastPointer }: { winId: string; onDropFiles: (f: File[]) => void; lastPointer: React.MutableRefObject<{ x: number; y: number } | null> }) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [drop, setDrop] = useState(false);
  const mode = useStudio((s) => s.mode);
  const minimized = useWindow(winId)?.minimized ?? false;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let v: SceneView;
    try {
      v = new SceneView(el);
    } catch (e) {
      setStatus(`3D-Ansicht nicht verfügbar: ${e instanceof Error ? e.message : String(e)}. WebGL ist eventuell deaktiviert.`);
      return;
    }
    viewRef.current = v;
    v.onStatus = setStatus;
    v.onPick = (id, additive) => {
      if (studio.get().mode === 'pose') return;
      if (!id && additive) return;
      select(id ? [id] : [], additive);
    };
    const onVis = () => v.setPaused(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (viewRef.current === v) viewRef.current = null;
      v.dispose();
    };
  }, []);

  useEffect(() => {
    viewRef.current?.setPaused(minimized || document.hidden);
  }, [minimized]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.interaction?.dispose?.();
    v.interaction = mode === 'edit' ? new EditInteraction(v) : mode === 'sculpt' ? new SculptInteraction(v) : mode === 'pose' ? new PoseInteraction(v) : null;
    v.requestRender();
    return () => {
      if (v.interaction) {
        v.interaction.dispose?.();
        v.interaction = null;
      }
    };
  }, [mode]);

  return (
    <div
      className={`s3d-viewport ${drop ? 'drop' : ''}`}
      ref={host}
      onPointerMove={(e) => (lastPointer.current = { x: e.clientX, y: e.clientY })}
      onPointerLeave={() => (lastPointer.current = null)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDrop(true);
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        setDrop(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        onDropFiles([...e.dataTransfer.files]);
      }}
    >
      {status && <div className="s3d-vp-status">{status}</div>}
      {drop && <div className="s3d-vp-drop">Datei loslassen zum Importieren (.i3d, .glb, .gltf, .obj, .stl, .ply, .fbx)</div>}
    </div>
  );
}

function ViewButtons() {
  const [ortho, setOrtho] = useState(false);
  const v = () => viewRef.current;
  const preset = (p: ViewPreset) => v()?.setView(p);
  return (
    <div className="s3d-viewbtns" role="toolbar" aria-label="Ansicht">
      <button type="button" onClick={() => preset('front')} title="Vorne (Numpad 1)">
        Vorne
      </button>
      <button type="button" onClick={() => preset('right')} title="Rechts (Numpad 3)">
        Rechts
      </button>
      <button type="button" onClick={() => preset('top')} title="Oben (Numpad 7)">
        Oben
      </button>
      <button
        type="button"
        className={ortho ? 'on' : ''}
        onClick={() => {
          const next = !(v()?.isOrtho ?? false);
          v()?.setOrtho(next);
          setOrtho(next);
        }}
        title="Orthografisch / perspektivisch (Numpad 5)"
      >
        Ortho
      </button>
      <button
        type="button"
        onClick={() => {
          if (!v()?.cameraView()) notify({ title: 'Keine aktive Kamera', body: 'Füge eine Kamera hinzu und setze sie als aktiv.', tone: 'info', duration: 2500 });
          setOrtho(false);
        }}
        title="Durch die aktive Kamera sehen (Numpad 0)"
      >
        <Icon name="camera" size={13} />
      </button>
      <button type="button" onClick={() => v()?.frameSelected()} title="Auswahl einpassen (F)">
        <Icon name="target" size={13} />
      </button>
    </div>
  );
}

function EditBar() {
  const selectMode = useStudio((s) => s.selectMode);
  const tool = useStudio((s) => s.tool);
  const count = useStudio((s) => s.editVerts.length);
  const [inset, setInset] = useState(0.2);
  const ex = () => {
    if (ops.extrude()) viewRef.current?.startModal('grab', centerOf());
  };
  return (
    <div className="s3d-floatbar">
      <div className="ui-seg sm" role="radiogroup" aria-label="Auswahlmodus">
        {(
          [
            ['vert', 'Punkte', '1'],
            ['edge', 'Kanten', '2'],
            ['face', 'Flächen', '3'],
          ] as const
        ).map(([id, label, key]) => (
          <button key={id} type="button" role="radio" aria-checked={selectMode === id} className={selectMode === id ? 'on' : ''} onClick={() => studio.set({ selectMode: id })} title={`${label} (${key})`}>
            {label}
          </button>
        ))}
      </div>
      <span className="s3d-sep" />
      <button type="button" className="ui-btn sm" onClick={ex} title="E">
        Extrudieren
      </button>
      <button type="button" className="ui-btn sm" onClick={() => ops.inset(inset)} title="I">
        Einfügen
      </button>
      <label className="s3d-inline-num" title="Einfüge-Abstand">
        <input type="range" min={0.05} max={0.8} step={0.01} value={inset} onChange={(e) => setInset(Number(e.target.value))} className="ui-range" style={{ ['--pct' as string]: `${((inset - 0.05) / 0.75) * 100}%` }} />
      </label>
      <button type="button" className="ui-btn sm" onClick={ops.subdivide}>
        Unterteilen
      </button>
      <button type="button" className="ui-btn sm" onClick={ops.merge} title="M">
        Zusammenführen
      </button>
      <button type="button" className="ui-btn sm" onClick={ops.face} title="F">
        Fläche
      </button>
      <button type="button" className="ui-btn sm" onClick={ops.flip}>
        Umdrehen
      </button>
      <button type="button" className={`ui-btn sm ${tool === 'knife' ? 'active' : ''}`} onClick={() => studio.set({ tool: tool === 'knife' ? 'select' : 'knife' })} title="Messer: zwei Kanten einer Fläche anklicken (K)">
        Messer
      </button>
      <button
        type="button"
        className="ui-btn sm danger"
        onClick={(e) =>
          openContextMenu(e, [
            { label: 'Punkte löschen', onSelect: ops.deleteVerts },
            { label: 'Nur Flächen löschen', onSelect: ops.deleteFaces },
          ])
        }
        title="X"
      >
        Löschen
      </button>
      <span className="s3d-count">{count} ausgewählt</span>
    </div>
  );
}

function SculptBar() {
  const sc = useStudio((s) => s.sculpt);
  const o = useStudio((s) => {
    const id = s.selected[s.selected.length - 1];
    return id ? s.doc.objects.find((x) => x.id === id) : undefined;
  });
  const set = (p: Partial<typeof sc>) => studio.set({ sculpt: { ...studio.get().sculpt, ...p } });
  const verts = o?.mesh ? o.mesh.v.length / 3 : 0;
  return (
    <div className="s3d-floatbar sculpt">
      <div className="ui-seg sm" role="radiogroup" aria-label="Pinsel">
        {BRUSHES.map((b) => (
          <button key={b.id} type="button" role="radio" aria-checked={sc.brush === b.id} className={sc.brush === b.id ? 'on' : ''} onClick={() => set({ brush: b.id })} title={b.title}>
            {b.label}
          </button>
        ))}
      </div>
      <label className="s3d-slider">
        <span>Radius</span>
        <input type="range" className="ui-range" min={0.02} max={2} step={0.01} value={sc.radius} style={{ ['--pct' as string]: `${((sc.radius - 0.02) / 1.98) * 100}%` }} onChange={(e) => set({ radius: Number(e.target.value) })} />
        <b>{sc.radius.toFixed(2)}</b>
      </label>
      <label className="s3d-slider">
        <span>Stärke</span>
        <input type="range" className="ui-range" min={0.02} max={1} step={0.01} value={sc.strength} style={{ ['--pct' as string]: `${((sc.strength - 0.02) / 0.98) * 100}%` }} onChange={(e) => set({ strength: Number(e.target.value) })} />
        <b>{sc.strength.toFixed(2)}</b>
      </label>
      <select className="ui-select s3d-sel" value={sc.falloff} onChange={(e) => set({ falloff: e.target.value as typeof sc.falloff })} aria-label="Abfall">
        <option value="smooth">Weich</option>
        <option value="linear">Linear</option>
        <option value="sharp">Scharf</option>
      </select>
      <button type="button" className={`ui-btn sm ${sc.symmetry ? 'active' : ''}`} onClick={() => set({ symmetry: !sc.symmetry })} aria-pressed={sc.symmetry} title="Spiegelsymmetrie an der X-Achse">
        Symmetrie X
      </button>
      <button type="button" className={`ui-btn sm ${sc.invert ? 'active' : ''}`} onClick={() => set({ invert: !sc.invert })} aria-pressed={sc.invert} title="Pinsel umkehren (eindrücken statt anheben)">
        Umkehren
      </button>
      <span className="s3d-sep" />
      <button
        type="button"
        className="ui-btn sm"
        onClick={() => {
          if (!o?.mesh) return;
          if (o.mesh.f.length > 60000) {
            notify({ title: 'Schon sehr fein', body: 'Mehr Auflösung würde die Ansicht stark verlangsamen.', tone: 'warn' });
            return;
          }
          setActiveMesh(subdivideSurface(o.mesh, 1), 'Auflösung erhöhen');
          if (!o.smooth) updateObject(o.id, { smooth: true }, 'Glatt schattieren');
        }}
        title="Mesh einmal glatt unterteilen (mehr Details zum Sculpten)"
      >
        Auflösung erhöhen
      </button>
      <span className="s3d-count">{verts.toLocaleString('de-DE')} Punkte{verts < 400 ? ' - für Details zuerst Auflösung erhöhen' : ''}</span>
    </div>
  );
}

function centerOf(): { x: number; y: number } {
  const c = viewRef.current?.canvas.getBoundingClientRect();
  return c ? { x: c.left + c.width / 2, y: c.top + c.height / 2 } : { x: 0, y: 0 };
}

// ---------------------------------------------------------------- bottom panels

function ShaderPanel() {
  const o = useStudio((s) => {
    const id = s.selected[s.selected.length - 1];
    return id ? s.doc.objects.find((x) => x.id === id) : undefined;
  });
  const mat = useStudio((s) => (o?.material ? s.doc.materials.find((m) => m.id === o.material) : undefined));
  if (!o || !(o.type === 'mesh' || o.type === 'text' || o.type === 'curve')) return <div className="s3d-bottom-empty">Wähle ein Mesh, einen Text oder eine Kurve, um sein Material mit Nodes zu bearbeiten.</div>;
  if (!mat) return <div className="s3d-bottom-empty">Das Objekt hat noch kein Material. Lege eines im Eigenschaften-Panel unter Material an.</div>;
  if (!mat.nodes)
    return (
      <div className="s3d-bottom-empty">
        <p>Das Material "{mat.name}" nutzt noch einfache Einstellungen.</p>
        <button type="button" className="ui-btn primary" onClick={() => import('./shaderNodes').then((m) => updateMaterial(mat.id, { nodes: m.graphFromMaterial(mat) }, 'Nodes verwenden'))}>
          Shader-Nodes verwenden
        </button>
      </div>
    );
  return <NodeEditor graph={mat.nodes} defs={SHADER_NODES} onChange={(g, label, merge) => updateMaterial(mat.id, { nodes: g }, label, merge)} emptyHint={`Material: ${mat.name}`} />;
}

function GeoPanel() {
  const o = useStudio((s) => {
    const id = s.selected[s.selected.length - 1];
    return id ? s.doc.objects.find((x) => x.id === id) : undefined;
  });
  if (!o || o.type !== 'mesh') return <div className="s3d-bottom-empty">Wähle ein Mesh-Objekt, um Geometrie-Nodes zu bearbeiten.</div>;
  if (!o.geoNodes)
    return (
      <div className="s3d-bottom-empty">
        <p>{o.name} hat noch keine Geometrie-Nodes.</p>
        <div className="s3d-btnrow center">
          <button type="button" className="ui-btn primary" onClick={() => import('./geoNodes').then((m) => updateObject(o.id, { geoNodes: m.defaultGeoGraph() }, 'Geometrie-Nodes hinzufügen'))}>
            Geometrie-Nodes hinzufügen
          </button>
          <button type="button" className="ui-btn" onClick={() => import('./geoNodes').then((m) => updateObject(o.id, { geoNodes: m.scatterExampleGraph() }, 'Beispiel: Streuen'))}>
            Beispiel: Streuen
          </button>
        </div>
      </div>
    );
  return <NodeEditor graph={o.geoNodes} defs={GEO_NODES} onChange={(g, label, merge) => updateObject(o.id, { geoNodes: g }, label, merge)} emptyHint={`Objekt: ${o.name}`} />;
}

function CompositingPanel() {
  const [img, setImg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fx = useStudio((s) => s.doc.compositing);
  const run = useCallback(async () => {
    const v = viewRef.current;
    if (!v) return;
    setBusy(true);
    try {
      setImg(await renderPreview(v, 640));
    } catch (e) {
      notify({ title: 'Vorschau fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  }, []);
  return (
    <div className="s3d-comp">
      <div className="s3d-comp-stack">
        <div className="s3d-panel-title">
          <span>Effekte</span>
          <small>{fx.filter((e) => e.enabled).length} aktiv</small>
        </div>
        <EffectStack />
      </div>
      <div className="s3d-comp-preview">
        {img ? <img src={img} alt="Compositing-Vorschau" /> : <p className="s3d-muted">Noch keine Vorschau. Die Effekte werden auf das gerenderte Bild der aktiven Kamera angewendet.</p>}
        <button type="button" className="ui-btn sm primary" onClick={run} disabled={busy}>
          <Icon name="refresh" size={13} /> {busy ? 'Rendere...' : 'Vorschau rendern'}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- app

export default function App({ winId, args, argsRev }: AppProps) {
  const root = useRef<HTMLDivElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const focused = useIsFocused(winId);
  const mode = useStudio((s) => s.mode);
  const workspace = useStudio((s) => s.workspace);
  const shading = useStudio((s) => s.shading);
  const tool = useStudio((s) => s.tool);
  const dirty = useStudio((s) => s.dirty);
  const name = useStudio((s) => s.doc.name);
  const undoCount = useStudio((s) => s.undoCount);
  const redoCount = useStudio((s) => s.redoCount);
  const objects = useStudio((s) => s.doc.objects);
  const selectedCount = useStudio((s) => s.selected.length);
  const frame = useStudio((s) => s.frame);
  const [tab, setTab] = useState<PropTab>('object');
  const [width, setWidth] = useState(1200);
  const [sideOpen, setSideOpen] = useState(true);
  const [render, setRender] = useState<RenderState>({ phase: 'idle' });
  const [saved, setSaved] = useState<string | null>(null);
  const narrow = width < 980;
  const ws = WORKSPACES.find((w) => w.id === workspace) ?? WORKSPACES[0];

  // size-dependent layout
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setSideOpen(!narrow), [narrow]);

  // title and close guard
  useEffect(() => {
    setWindowTitle(winId, `${dirty ? '• ' : ''}${name || 'Unbenannt'} - 3D Studio`);
  }, [winId, dirty, name]);
  useEffect(() => {
    setCloseGuard(winId, () => confirmDiscard());
    return () => setCloseGuard(winId, null);
  }, [winId]);

  // fresh scene after the window closes
  useEffect(() => () => resetStudio(), []);

  // open a file passed by the shell (Files app, assistant)
  useEffect(() => {
    const p = typeof args?.path === 'string' ? args.path : null;
    if (p) void openPath(p);
  }, [args, argsRev]);

  // autosave every 90 s: into the scene file, or a recovery file for unsaved scenes
  useEffect(() => {
    const t = window.setInterval(async () => {
      const s = studio.get();
      if (!s.dirty || s.playing) return;
      try {
        if (s.path) await writeScene(s.path);
        else await vfs.write(joinPath(PROJECT_DIR, 'Automatisch gesichert.i3d'), serializeScene(s.doc), { mime: 'application/json', meta: { app: 'studio3d', autosave: true } });
        setSaved(new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
      } catch {
        /* storage full or blocked: the next manual save reports it */
      }
    }, 90_000);
    return () => clearInterval(t);
  }, []);

  const doRender = useCallback(async () => {
    const v = viewRef.current;
    if (!v || render.phase === 'still' || render.phase === 'anim') return;
    setRender({ phase: 'still' });
    try {
      const r = await renderStill(v);
      setRender({ phase: 'result', url: URL.createObjectURL(r.blob), path: r.path, blob: r.blob, w: r.width, h: r.height, ms: r.ms });
    } catch (e) {
      setRender({ phase: 'idle' });
      notify({ title: 'Rendern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [render.phase]);

  const doRenderAnim = useCallback(async () => {
    const v = viewRef.current;
    if (!v || render.phase === 'still' || render.phase === 'anim') return;
    const a = studio.get().doc.animation;
    const webm = webmSupported();
    const fmt = (await choiceDialog({
      title: 'Animation rendern',
      message: `Bild ${a.start} bis ${a.end} mit ${a.fps} fps aus der aktiven Kamera.${webm ? ' WebM wird in Echtzeit aufgenommen: Die Szene muss flüssig laufen.' : ''} Die PNG-Sequenz ist bildgenau.`,
      buttons: [{ label: 'Abbrechen', value: '', variant: 'ghost' }, { label: 'PNG-Sequenz (ZIP)', value: 'png-zip' }, ...(webm ? [{ label: 'WebM-Video', value: 'webm', variant: 'primary' as const }] : [])],
    })) as AnimFormat | '' | null;
    if (!fmt) return;
    const ctrl = new AbortController();
    setRender({ phase: 'anim', done: 0, total: a.end - a.start + 1, ctrl });
    try {
      const r = await renderAnimation(v, fmt, (done, total) => setRender({ phase: 'anim', done, total, ctrl }), ctrl.signal);
      setRender({ phase: 'idle' });
      notify({
        title: 'Animation gerendert',
        body: `${r.frames} Bilder: ${r.path}`,
        tone: 'success',
        appId: 'studio3d',
        action: { label: 'Herunterladen', run: () => void saveFile(r.blob, r.path.split('/').pop() ?? 'animation') },
      });
    } catch (e) {
      setRender({ phase: 'idle' });
      if ((e as Error)?.name === 'AbortError') notify({ title: 'Rendern abgebrochen', tone: 'info', duration: 2000 });
      else notify({ title: 'Rendern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [render.phase]);

  // assistant / global actions
  const renderRef = useRef(doRender);
  renderRef.current = doRender;
  useEffect(
    () =>
      attachStudioCommands((c) => {
        if (c.type === 'addObject') {
          if (studio.get().mode !== 'object') setMode('object');
          if (!addByKind(c.kind)) notify({ title: 'Unbekannter Objekttyp', body: c.kind, tone: 'warn' });
        } else if (c.type === 'newScene') void newSceneCmd();
        else if (c.type === 'render') void renderRef.current();
        else if (c.type === 'frameAll') {
          studio.set({ selected: [] });
          viewRef.current?.frameSelected();
        }
      }),
    [],
  );

  const switchWorkspace = (id: Workspace) => {
    const def = WORKSPACES.find((w) => w.id === id)!;
    const s = studio.get();
    const patch: Partial<typeof s> = { workspace: id };
    if (def.shading) patch.shading = def.shading;
    else if (id === 'modeling' || id === 'sculpting') patch.shading = s.shading === 'rendered' ? 'solid' : s.shading;
    studio.set(patch);
    if (def.tab) setTab(def.tab);
    if (id === 'sculpting' && s.mode !== 'sculpt') {
      const o = activeObject();
      if (o?.type === 'mesh') setMode('sculpt');
    } else if (id !== 'sculpting' && s.mode === 'sculpt') setMode('object');
  };

  const onDropFiles = useCallback(async (files: File[]) => {
    for (const f of files) {
      const isScene = f.name.toLowerCase().endsWith('.i3d');
      const nodes = await importFiles([f], isScene ? PROJECT_DIR : '/Modelle');
      for (const n of nodes) await openPath(vfs.pathOf(n));
    }
  }, []);

  // keyboard shortcuts (only while this window is focused)
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('.s3d-nodes'))) return;
      if (document.querySelector('.ui-dialog-backdrop, [role="dialog"][aria-modal="true"]')) return;
      const v = viewRef.current;
      if (v?.handleKey(e)) return;
      const s = studio.get();
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const pointer = lastPointer.current ?? centerOf();
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (mod && k === 'z') {
        handled();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === 'y') return handled(), void redo();
      if (mod && k === 's') return handled(), void saveScene(e.shiftKey);
      if (mod && k === 'o') return handled(), openContextMenu({ clientX: pointer.x, clientY: pointer.y }, openMenuItems());
      if (e.key === 'F12') return handled(), void doRender();
      if (e.key === 'Tab') {
        handled();
        if (s.mode === 'object') setMode(activeObject()?.type === 'armature' ? 'pose' : 'edit');
        else setMode('object');
        return;
      }
      if (e.key === ' ' && !mod) return handled(), studio.set({ playing: !s.playing });
      if (e.shiftKey && e.key === 'ArrowLeft') return handled(), studio.set({ frame: s.doc.animation.start });
      if (e.shiftKey && e.key === 'ArrowRight') return handled(), studio.set({ frame: s.doc.animation.end });
      if (!mod && e.key === 'ArrowLeft') return handled(), studio.set({ frame: Math.max(s.doc.animation.start, s.frame - 1) });
      if (!mod && e.key === 'ArrowRight') return handled(), studio.set({ frame: Math.min(s.doc.animation.end, s.frame + 1) });
      // numpad-style views
      if (e.code === 'Numpad1') return handled(), v?.setView(mod ? 'back' : 'front');
      if (e.code === 'Numpad3') return handled(), v?.setView(mod ? 'left' : 'right');
      if (e.code === 'Numpad7') return handled(), v?.setView(mod ? 'bottom' : 'top');
      if (e.code === 'Numpad5') return handled(), v?.setOrtho(!v.isOrtho);
      if (e.code === 'Numpad0') return handled(), v?.cameraView();
      if (e.code === 'NumpadDecimal' || k === 'f' && s.mode === 'object' && !mod) return handled(), v?.frameSelected();
      if (k === 'g' || k === 'r' || k === 's') {
        if (mod || s.mode === 'sculpt' || s.mode === 'pose') return;
        handled();
        v?.startModal(k === 'g' ? 'grab' : k === 'r' ? 'rotate' : 'scale', pointer);
        return;
      }
      if (s.mode === 'object') {
        if (e.shiftKey && k === 'a') return handled(), openContextMenu({ clientX: pointer.x, clientY: pointer.y }, addMenuItems());
        if (e.shiftKey && k === 'd') {
          handled();
          if (duplicateSelected().length) v?.startModal('grab', pointer);
          return;
        }
        if (k === 'x' || e.key === 'Delete') {
          handled();
          const n = deleteSelected();
          if (n) notify({ title: `${n} Objekt${n === 1 ? '' : 'e'} gelöscht`, body: 'Strg+Z macht es rückgängig.', tone: 'info', duration: 2200 });
          return;
        }
        if (k === 'a' && !mod) return handled(), selectAll();
        if (k === 'h' && e.altKey) return handled(), unhideAll();
        if (k === 'h') return handled(), toggleVisibility(s.selected, false);
        if (mod && k === 'g') return handled(), void groupSelected();
        if (mod && k === 'j') return handled(), void joinSelected();
        if (mod && k === 'p') {
          handled();
          const active = s.selected[s.selected.length - 1];
          if (active && s.selected.length > 1) parentTo(s.selected.filter((id) => id !== active), active);
          return;
        }
        if (k === 'i') return handled(), s.selected.length && insertKeys(s.selected);
        if (k === '1' || k === '2' || k === '3' || k === '4') {
          const tools: Tool[] = ['select', 'move', 'rotate', 'scale'];
          return handled(), studio.set({ tool: tools[Number(k) - 1] });
        }
      }
      if (s.mode === 'edit') {
        if (k === '1' || k === '2' || k === '3') return handled(), studio.set({ selectMode: k === '1' ? 'vert' : k === '2' ? 'edge' : 'face' });
        if (k === 'e') {
          handled();
          if (ops.extrude()) v?.startModal('grab', pointer);
          return;
        }
        if (k === 'i') return handled(), ops.inset();
        if (k === 'm') return handled(), ops.merge();
        if (k === 'f') return handled(), ops.face();
        if (k === 'k') return handled(), studio.set({ tool: s.tool === 'knife' ? 'select' : 'knife' });
        if (k === 'l') {
          const o = activeObject();
          if (o?.mesh) return handled(), studio.set({ editVerts: selectLinked(o.mesh, s.editVerts) });
        }
        if (k === 'a') {
          handled();
          const o = activeObject();
          if (o?.mesh) studio.set({ editVerts: s.editVerts.length ? [] : allVerts(o.mesh) });
          return;
        }
        if (k === 'x' || e.key === 'Delete') {
          handled();
          openContextMenu({ clientX: pointer.x, clientY: pointer.y }, [
            { label: 'Punkte löschen', onSelect: ops.deleteVerts },
            { label: 'Nur Flächen löschen', onSelect: ops.deleteFaces },
          ]);
          return;
        }
      }
      if (s.mode === 'sculpt' && (e.key === '[' || e.key === ']')) {
        handled();
        const up = e.key === ']';
        const sc = s.sculpt;
        if (e.shiftKey) studio.set({ sculpt: { ...sc, strength: Math.min(1, Math.max(0.02, sc.strength + (up ? 0.05 : -0.05))) } });
        else studio.set({ sculpt: { ...sc, radius: Math.min(2, Math.max(0.02, sc.radius * (up ? 1.15 : 1 / 1.15))) } });
        return;
      }
      if (s.mode === 'pose' && k === 'i') {
        const arm = s.selected[s.selected.length - 1];
        if (arm && s.activeBone) return handled(), keyBone(arm, s.activeBone);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, doRender]);

  // scene statistics for the status bar
  const stats = useMemo(() => {
    let verts = 0;
    let tris = 0;
    for (const o of objects) {
      if (!o.visible || (o.type !== 'mesh' && o.type !== 'text' && o.type !== 'curve')) continue;
      const m = o.type === 'mesh' ? finalMesh(o) : null;
      const st = meshStats(m ?? (o.type === 'mesh' ? o.mesh : null));
      verts += st.verts;
      tris += st.tris;
    }
    return { verts, tris };
  }, [objects]);

  const fileMenu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: 'Neue Szene', icon: 'plus', onSelect: () => void newSceneCmd() },
      { label: 'Öffnen...', icon: 'folderOpen', shortcut: 'Strg+O', onSelect: () => setTimeout(() => openContextMenu(e, openMenuItems()), 0) },
      { label: 'Speichern', icon: 'save', shortcut: 'Strg+S', onSelect: () => void saveScene() },
      { label: 'Speichern unter...', icon: 'save', shortcut: 'Umschalt+Strg+S', onSelect: () => void saveScene(true) },
      { label: '', separator: true },
      { label: 'Importieren vom Gerät...', icon: 'upload', onSelect: () => void openFromDevice() },
      { label: 'Exportieren (OBJ, STL, PLY, glTF)...', icon: 'download', onSelect: () => void exportCmd() },
      { label: '', separator: true },
      { label: 'Bild rendern', icon: 'camera', shortcut: 'F12', onSelect: () => void doRender() },
      { label: 'Animation rendern...', icon: 'play', onSelect: () => void doRenderAnim() },
    ]);

  const toolBtn = (id: Tool, icon: string, label: string, key: string) => (
    <button key={id} type="button" className={`s3d-tool ${tool === id ? 'on' : ''}`} onClick={() => studio.set({ tool: id })} title={`${label} (${key})`} aria-label={label} aria-pressed={tool === id}>
      <Icon name={icon} size={18} />
    </button>
  );

  const bottom = ws.bottom;
  return (
    <div className={`s3d ${narrow ? 'narrow' : ''} ${sideOpen ? 'side-open' : ''}`} ref={root} data-mode={mode}>
      <header className="s3d-top">
        <button type="button" className="ui-btn sm ghost" onClick={fileMenu}>
          <Icon name="folder" size={14} /> Datei
        </button>
        <button type="button" className="s3d-icon-btn" onClick={() => undo()} disabled={!undoCount} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">
          <Icon name="undo" size={16} />
        </button>
        <button type="button" className="s3d-icon-btn" onClick={() => redo()} disabled={!redoCount} title="Wiederholen (Strg+Umschalt+Z)" aria-label="Wiederholen">
          <Icon name="redo" size={16} />
        </button>
        {width < 760 ? (
          <select className="ui-select s3d-sel" value={workspace} onChange={(e) => switchWorkspace(e.target.value as Workspace)} aria-label="Arbeitsbereich">
            {WORKSPACES.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        ) : (
          <nav className="s3d-ws" aria-label="Arbeitsbereiche">
            {WORKSPACES.map((w) => (
              <button key={w.id} type="button" className={workspace === w.id ? 'on' : ''} onClick={() => switchWorkspace(w.id)}>
                {w.label}
              </button>
            ))}
          </nav>
        )}
        <span className="s3d-grow" />
        <select className="ui-select s3d-sel" value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="Modus" title="Modus (Tab)">
          {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
        <div className="ui-seg sm s3d-shading" role="radiogroup" aria-label="Schattierung">
          {SHADING.map((sh) => (
            <button key={sh.id} type="button" role="radio" aria-checked={shading === sh.id} className={shading === sh.id ? 'on' : ''} onClick={() => studio.set({ shading: sh.id })} title={sh.title}>
              {width < 1100 ? sh.label.slice(0, 3) : sh.label}
            </button>
          ))}
        </div>
        {narrow && (
          <button type="button" className={`s3d-icon-btn ${sideOpen ? 'on' : ''}`} onClick={() => setSideOpen(!sideOpen)} title="Szene und Eigenschaften" aria-label="Seitenleiste" aria-pressed={sideOpen}>
            <Icon name="sliders" size={16} />
          </button>
        )}
      </header>
      <div className="s3d-main">
        <aside className="s3d-tools" aria-label="Werkzeuge">
          {mode === 'object' && (
            <>
              {toolBtn('select', 'pointer', 'Auswählen', '1')}
              {toolBtn('move', 'move', 'Verschieben', '2 / G')}
              {toolBtn('rotate', 'refresh', 'Drehen', '3 / R')}
              {toolBtn('scale', 'maximize', 'Skalieren', '4 / S')}
              <span className="s3d-tools-sep" />
              <button type="button" className="s3d-tool add" onClick={(e) => openContextMenu(e, addMenuItems())} title="Hinzufügen (Umschalt+A)" aria-label="Objekt hinzufügen">
                <Icon name="plus" size={18} />
              </button>
              <button type="button" className="s3d-tool" disabled={!selectedCount} onClick={() => duplicateSelected()} title="Duplizieren (Umschalt+D)" aria-label="Duplizieren">
                <Icon name="copy" size={17} />
              </button>
              <button type="button" className="s3d-tool danger" disabled={!selectedCount} onClick={() => deleteSelected()} title="Löschen (X)" aria-label="Löschen">
                <Icon name="trash" size={17} />
              </button>
            </>
          )}
          {mode === 'edit' && (
            <>
              {toolBtn('select', 'pointer', 'Auswählen und Rahmen ziehen', 'B')}
              {toolBtn('knife', 'edit', 'Messer', 'K')}
            </>
          )}
          {(mode === 'edit' || mode === 'sculpt' || mode === 'pose') && (
            <button type="button" className="s3d-tool exit" onClick={() => setMode('object')} title="Zurück zum Objektmodus (Tab)" aria-label="Objektmodus">
              <Icon name="arrowLeft" size={17} />
            </button>
          )}
        </aside>
        <div className="s3d-center">
          <div className="s3d-vpwrap">
            <Viewport winId={winId} onDropFiles={onDropFiles} lastPointer={lastPointer} />
            {mode === 'edit' && <EditBar />}
            {mode === 'sculpt' && <SculptBar />}
            <ViewButtons />
            {render.phase === 'still' && (
              <div className="s3d-render-busy">
                <span className="s3d-spinner" /> Rendere Bild...
              </div>
            )}
            {render.phase === 'anim' && (
              <div className="s3d-render-busy">
                <span className="s3d-spinner" /> Animation: Bild {render.done} von {render.total}
                <progress max={render.total} value={render.done} />
                <button type="button" className="ui-btn sm danger" onClick={() => render.ctrl.abort()}>
                  Abbrechen
                </button>
              </div>
            )}
          </div>
          {bottom === 'strip' && <Timeline compact />}
          {bottom === 'timeline' && <Timeline />}
          {bottom === 'shader' && (
            <div className="s3d-bottom">
              <ShaderPanel />
            </div>
          )}
          {bottom === 'geo' && (
            <div className="s3d-bottom">
              <GeoPanel />
            </div>
          )}
          {bottom === 'compositing' && (
            <div className="s3d-bottom">
              <CompositingPanel />
            </div>
          )}
        </div>
        {sideOpen && (
          <aside className="s3d-side" aria-label="Szene und Eigenschaften">
            <Outliner />
            <Properties tab={tab} onTab={setTab} onRender={() => void doRender()} onRenderAnim={() => void doRenderAnim()} />
          </aside>
        )}
      </div>
      <footer className="s3d-status">
        <span className="s3d-hintline">{HINTS[mode]}</span>
        <span className="s3d-grow" />
        <span>
          {objects.length} Objekte  |  {stats.verts.toLocaleString('de-DE')} Punkte  |  {stats.tris.toLocaleString('de-DE')} Dreiecke  |  Bild {frame}
        </span>
        {saved && <span className="s3d-saved">Automatisch gesichert {saved}</span>}
      </footer>
      {render.phase === 'result' && (
        <div className="s3d-result" role="dialog" aria-label="Render-Ergebnis">
          <div className="s3d-result-card">
            <header>
              <b>Render fertig</b>
              <small>
                {render.w} x {render.h} px, {(render.ms / 1000).toFixed(1)} s
              </small>
              <span className="s3d-grow" />
              <button
                type="button"
                className="s3d-icon-btn"
                aria-label="Schließen"
                onClick={() => {
                  URL.revokeObjectURL(render.url);
                  setRender({ phase: 'idle' });
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </header>
            <img src={render.url} alt="Gerendertes Bild" />
            <footer>
              <code>{render.path}</code>
              <span className="s3d-grow" />
              <button type="button" className="ui-btn sm" onClick={() => openFile(render.path)}>
                <Icon name="image" size={13} /> Öffnen
              </button>
              <button type="button" className="ui-btn sm primary" onClick={() => void saveFile(render.blob, render.path.split('/').pop() ?? 'render.png')}>
                <Icon name="download" size={13} /> Herunterladen
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
