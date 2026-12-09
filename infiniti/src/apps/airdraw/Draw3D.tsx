// AIR Draw 3D: glowing tube strokes drawn into space with the hands or the mouse.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { confirmDialog } from '../../core/dialogs';
import { perfTier, QUALITY } from '../../core/hardware';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { useSettings } from '../../core/settings';
import { basename, joinPath, vfs } from '../../core/storage/vfs';
import { baseName, uid } from '../../core/util';
import { Button, IconButton, Segmented, Slider, Swatches, Toggle, capturePointer, openContextMenu } from '../../ui';
import { askFileName, openFileMenu, PinchEdges, stampName, toLocal, useAutosave, useHands, useStageCursor } from './airkit';
import type { DocApi, DocState } from './Draw2D';
import { DRAW_DIR } from './Draw2D';
import { History } from './strokes';
import { addPoint3D, newDoc3D, parseDoc3D, serializeDoc3D, type Brush3D, type Draw3DDoc, type Stroke3D } from './stroke3d';

type Tool = 'draw' | 'orbit' | 'erase';
const COLORS = ['#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee', '#ffffff'];

interface Live {
  stroke: Stroke3D;
  size0: number;
}

function buildGeometry(s: Stroke3D): THREE.BufferGeometry {
  const n = s.points.length / 3;
  if (n < 2) return new THREE.SphereGeometry(s.size, 12, 8).translate(s.points[0], s.points[1], s.points[2]);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) pts.push(new THREE.Vector3(s.points[i * 3], s.points[i * 3 + 1], s.points[i * 3 + 2]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const segs = Math.min(900, Math.max(4, Math.round(n * 2.5)));
  return new THREE.TubeGeometry(curve, segs, s.size, s.brush === 'neon' ? 10 : 8, false);
}

function buildMaterial(s: Stroke3D): THREE.Material {
  const c = new THREE.Color(s.color);
  if (s.brush === 'neon') {
    // Values above 1 survive into the HDR buffer and trigger the bloom pass,
    // whose threshold is on luminance. Dark hues (blue, violet, pink, red)
    // need a larger boost than cyan or white to reach it, or they would not glow.
    const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    const boost = Math.min(8, Math.max(2.4, 1.6 / Math.max(lum, 0.01)));
    return new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(boost) });
  }
  return new THREE.MeshStandardMaterial({ color: c, roughness: 0.38, metalness: 0.15, emissive: c, emissiveIntensity: 0.18 });
}

export const Draw3D = forwardRef<DocApi, { active: boolean; paused: boolean; focused: boolean; openPath: { path: string; rev: number } | null; onState: (s: DocState) => void }>(
  function Draw3D({ active, paused, focused, openPath, onState }, ref) {
    const stageRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const markers = useRef<(HTMLDivElement | null)[]>([]);
    const docRef = useRef<Draw3DDoc>(newDoc3D());
    const hist = useRef(new History<Stroke3D[]>());
    const meshes = useRef(new Map<Stroke3D, THREE.Mesh>());
    const liveRef = useRef(new Map<string, Live>());
    const edges = useRef(new PinchEdges());
    const pathRef = useRef<string | null>(null);
    const dirtyRef = useRef(false);
    const autosaveSec = useSettings((s) => s.storage.autosaveSec);
    const [, setVer] = useState(0);
    const bump = () => setVer((v) => v + 1);

    const [tool, setTool] = useState<Tool>('draw');
    const [brush, setBrush] = useState<Brush3D>('neon');
    const [color, setColor] = useState('#22d3ee');
    const [size, setSize] = useState(0.04);
    const [depth, setDepth] = useState(0);
    const [handDepth, setHandDepth] = useState(true);
    const [showPlane, setShowPlane] = useState(true);
    const opts = useRef({ tool, brush, color, size, depth, handDepth, showPlane });
    opts.current = { tool, brush, color, size, depth, handDepth, showPlane };

    const three = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      group: THREE.Group;
      plane: THREE.Mesh;
      composer: EffectComposer | null;
      bloom: UnrealBloomPass | null;
    } | null>(null);
    const runRef = useRef({ active, paused });
    runRef.current = { active, paused };

    const report = useCallback(() => {
      const p = pathRef.current;
      onState({ dirty: dirtyRef.current, name: p ? baseName(basename(p)) : 'Neue 3D-Zeichnung' });
    }, [onState]);
    const setDirty = (d: boolean) => {
      if (dirtyRef.current === d) return;
      dirtyRef.current = d;
      report();
    };

    // ---- scene setup --------------------------------------------------------

    useEffect(() => {
      const canvas = canvasRef.current!;
      const stage = stageRef.current!;
      const q = QUALITY[perfTier()];
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, alpha: false, preserveDrawingBuffer: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(docRef.current.background);
      scene.fog = new THREE.Fog(docRef.current.background, 12, 30);
      const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 200);
      camera.position.set(0, 1.4, 6);
      const controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true;
      controls.target.set(0, 0.6, 0);
      controls.update();
      scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1030, 1.1));
      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.position.set(3, 6, 4);
      scene.add(sun);
      const grid = new THREE.GridHelper(24, 48, 0x3a4a8a, 0x1c2346);
      grid.position.y = -1.2;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.55;
      scene.add(grid);
      const group = new THREE.Group();
      group.name = 'AIR Draw 3D';
      scene.add(group);
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(5, 5, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0x6f8cff, wireframe: true, transparent: true, opacity: 0.06, depthWrite: false }),
      );
      scene.add(plane);
      let composer: EffectComposer | null = null;
      let bloom: UnrealBloomPass | null = null;
      if (perfTier() !== 'low') {
        composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
        composer.addPass(new RenderPass(scene, camera));
        bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.65, 0.35, 1.0);
        composer.addPass(bloom);
        composer.addPass(new OutputPass());
      }
      three.current = { renderer, scene, camera, controls, group, plane, composer, bloom };

      const resize = () => {
        const r = stage.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        renderer.setSize(r.width, r.height, false);
        composer?.setSize(r.width, r.height);
        bloom?.resolution.set(r.width, r.height);
        camera.aspect = r.width / r.height;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(stage);
      resize();

      let raf = 0;
      const tick = () => {
        raf = requestAnimationFrame(tick);
        const run = runRef.current;
        if (!run.active || run.paused) return;
        controls.update();
        // Drawing plane faces the camera through the orbit target (+ depth).
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        plane.position.copy(controls.target).addScaledVector(dir, opts.current.depth);
        plane.quaternion.copy(camera.quaternion);
        plane.visible = opts.current.showPlane && opts.current.tool === 'draw';
        if (composer) composer.render();
        else renderer.render(scene, camera);
      };
      raf = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        for (const m of meshes.current.values()) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
        meshes.current.clear();
        plane.geometry.dispose();
        (plane.material as THREE.Material).dispose();
        grid.geometry.dispose();
        (grid.material as THREE.Material).dispose();
        composer?.dispose();
        bloom?.dispose();
        renderer.dispose();
        three.current = null;
      };
    }, []);

    // Orbit controls only use the left button in orbit mode.
    useEffect(() => {
      const t = three.current;
      if (!t) return;
      t.controls.mouseButtons = {
        LEFT: tool === 'orbit' ? THREE.MOUSE.ROTATE : null,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      t.controls.touches = { ONE: tool === 'orbit' ? THREE.TOUCH.ROTATE : null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    }, [tool]);

    // ---- scene sync ---------------------------------------------------------

    const meshFor = (s: Stroke3D) => {
      let m = meshes.current.get(s);
      if (!m) {
        m = new THREE.Mesh(buildGeometry(s), buildMaterial(s));
        m.userData.strokeId = s.id;
        meshes.current.set(s, m);
      }
      return m;
    };
    const rebuild = (s: Stroke3D) => {
      const m = meshes.current.get(s);
      if (!m) return;
      m.geometry.dispose();
      m.geometry = buildGeometry(s);
    };
    const sync = useCallback(() => {
      const t = three.current;
      if (!t) return;
      const want = new Set<Stroke3D>(docRef.current.strokes);
      for (const l of liveRef.current.values()) want.add(l.stroke);
      for (const [s, m] of meshes.current) {
        if (!want.has(s)) {
          t.group.remove(m);
          // Keep meshes of strokes that are still reachable through undo/redo.
          const inHist = hist.current.past.some((a) => a.includes(s)) || hist.current.future.some((a) => a.includes(s));
          if (!inHist) {
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            meshes.current.delete(s);
          }
        }
      }
      for (const s of want) {
        const m = meshFor(s);
        if (m.parent !== t.group) t.group.add(m);
      }
      const bg = new THREE.Color(docRef.current.background);
      t.scene.background = bg;
      (t.scene.fog as THREE.Fog).color = bg;
    }, []);

    // ---- geometry helpers -----------------------------------------------------

    const raycaster = useRef(new THREE.Raycaster());
    const worldPoint = (clientX: number, clientY: number, extra = 0): THREE.Vector3 | null => {
      const t = three.current;
      const canvas = canvasRef.current;
      if (!t || !canvas) return null;
      const l = toLocal(canvas, clientX, clientY);
      const ndc = new THREE.Vector2((l.x / l.w) * 2 - 1, -(l.y / l.h) * 2 + 1);
      raycaster.current.setFromCamera(ndc, t.camera);
      const dir = new THREE.Vector3();
      t.camera.getWorldDirection(dir);
      const center = t.controls.target.clone().addScaledVector(dir, opts.current.depth + extra);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(dir.clone().negate(), center);
      const hit = new THREE.Vector3();
      return raycaster.current.ray.intersectPlane(plane, hit) ? hit : null;
    };

    const begin = (key: string, p: THREE.Vector3, size0 = 0) => {
      const o = opts.current;
      const stroke: Stroke3D = { id: uid('t'), brush: o.brush, color: o.color, size: o.size, points: [p.x, p.y, p.z] };
      liveRef.current.set(key, { stroke, size0 });
      sync();
    };
    const extend = (key: string, p: THREE.Vector3) => {
      const l = liveRef.current.get(key);
      if (!l) return;
      if (addPoint3D(l.stroke.points, p.x, p.y, p.z, Math.max(0.01, l.stroke.size * 0.6))) rebuild(l.stroke);
    };
    const end = (key: string) => {
      const l = liveRef.current.get(key);
      if (!l) return;
      liveRef.current.delete(key);
      const doc = docRef.current;
      hist.current.push(doc.strokes);
      doc.strokes = [...doc.strokes, l.stroke];
      sync();
      setDirty(true);
      bump();
    };
    const cancelLive = () => {
      if (!liveRef.current.size) return;
      liveRef.current.clear();
      sync();
    };

    const eraseAt = (clientX: number, clientY: number) => {
      const t = three.current;
      const canvas = canvasRef.current;
      if (!t || !canvas) return;
      const l = toLocal(canvas, clientX, clientY);
      raycaster.current.setFromCamera(new THREE.Vector2((l.x / l.w) * 2 - 1, -(l.y / l.h) * 2 + 1), t.camera);
      const hit = raycaster.current.intersectObjects(t.group.children, false)[0];
      if (!hit) return;
      const id = hit.object.userData.strokeId;
      const doc = docRef.current;
      const s = doc.strokes.find((x) => x.id === id);
      if (!s) return;
      hist.current.push(doc.strokes);
      doc.strokes = doc.strokes.filter((x) => x !== s);
      sync();
      setDirty(true);
      bump();
    };

    // ---- commands -----------------------------------------------------------

    const undo = () => {
      const prev = hist.current.undo(docRef.current.strokes);
      if (!prev) return;
      docRef.current.strokes = prev;
      sync();
      setDirty(true);
      bump();
    };
    const redo = () => {
      const next = hist.current.redo(docRef.current.strokes);
      if (!next) return;
      docRef.current.strokes = next;
      sync();
      setDirty(true);
      bump();
    };
    const clear = async () => {
      if (!docRef.current.strokes.length) return;
      const ok = await confirmDialog({ title: '3D-Zeichnung leeren?', message: 'Alle Striche werden entfernt. Mit "Rückgängig" holst du sie zurück.', confirmLabel: 'Leeren', danger: true });
      if (!ok) return;
      hist.current.push(docRef.current.strokes);
      docRef.current.strokes = [];
      sync();
      setDirty(true);
      bump();
    };
    const resetView = () => {
      const t = three.current;
      if (!t) return;
      t.camera.position.set(0, 1.4, 6);
      t.controls.target.set(0, 0.6, 0);
      t.controls.update();
    };

    const snapshotCamera = () => {
      const t = three.current;
      if (!t) return;
      docRef.current.camera = { position: t.camera.position.toArray() as [number, number, number], target: t.controls.target.toArray() as [number, number, number] };
    };
    const writeTo = async (path: string) => {
      snapshotCamera();
      await vfs.write(path, serializeDoc3D(docRef.current), { mime: 'application/json', meta: { app: 'airdraw', mode: '3d', strokes: docRef.current.strokes.length } });
      pathRef.current = path;
      dirtyRef.current = false;
      report();
    };
    const save = async (asNew = false): Promise<boolean> => {
      let path = pathRef.current;
      if (!path || asNew) {
        const name = await askFileName(asNew ? 'Speichern unter' : '3D-Zeichnung speichern', path ? baseName(basename(path)) : stampName('3D-Zeichnung'));
        if (!name) return false;
        path = joinPath(DRAW_DIR, vfs.uniqueName(DRAW_DIR, `${name}.idraw3d`));
      }
      try {
        await writeTo(path);
        notify({ title: 'Gespeichert', body: path, tone: 'success', duration: 2200 });
        return true;
      } catch (e) {
        notify({ title: 'Speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
        return false;
      }
    };
    useAutosave(autosaveSec, true, async () => {
      if (!dirtyRef.current || liveRef.current.size) return;
      const path = pathRef.current ?? joinPath(DRAW_DIR, vfs.uniqueName(DRAW_DIR, `${stampName('3D-Zeichnung')}.idraw3d`));
      try {
        await writeTo(path);
      } catch {
        /* retried next interval */
      }
    });
    useImperativeHandle(ref, () => ({ save: () => save(false), isDirty: () => dirtyRef.current }));

    const load = useCallback(
      async (path: string) => {
        try {
          const doc = parseDoc3D(await vfs.readJSON(path));
          liveRef.current.clear();
          hist.current.clear();
          docRef.current = doc;
          pathRef.current = path;
          dirtyRef.current = false;
          sync();
          const t = three.current;
          if (t && doc.camera) {
            t.camera.position.fromArray(doc.camera.position);
            t.controls.target.fromArray(doc.camera.target);
            t.controls.update();
          }
          report();
          bump();
        } catch (e) {
          notify({ title: 'Öffnen fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
        }
      },
      [report, sync],
    );
    const openKey = openPath ? `${openPath.path}#${openPath.rev}` : '';
    useEffect(() => {
      if (!openPath) return;
      void (async () => {
        if (dirtyRef.current && pathRef.current !== openPath.path) {
          const ok = await confirmDialog({ title: 'Ungespeicherte Änderungen', message: 'Die aktuelle 3D-Zeichnung hat ungespeicherte Änderungen. Trotzdem öffnen?', confirmLabel: 'Verwerfen und öffnen', danger: true });
          if (!ok) return;
        }
        await load(openPath.path);
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openKey]);

    const newDrawing = async () => {
      if (dirtyRef.current) {
        const ok = await confirmDialog({ title: 'Neue 3D-Zeichnung', message: 'Ungespeicherte Änderungen gehen verloren.', confirmLabel: 'Verwerfen', danger: true });
        if (!ok) return;
      }
      docRef.current = newDoc3D();
      hist.current.clear();
      liveRef.current.clear();
      pathRef.current = null;
      dirtyRef.current = false;
      sync();
      resetView();
      report();
      bump();
    };

    /** Export group as GLB with plain (non-HDR) colours. */
    const exportGLB = async (): Promise<Blob> => {
      const g = new THREE.Group();
      const temp: THREE.Material[] = [];
      for (const s of docRef.current.strokes) {
        const m = meshFor(s);
        const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(s.color), roughness: 0.4, metalness: 0.1, emissive: s.brush === 'neon' ? new THREE.Color(s.color) : new THREE.Color(0), emissiveIntensity: s.brush === 'neon' ? 1 : 0 });
        temp.push(mat);
        const copy = new THREE.Mesh(m.geometry, mat);
        copy.name = `Strich ${s.id}`;
        g.add(copy);
      }
      try {
        const out = await new GLTFExporter().parseAsync(g, { binary: true });
        return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
      } finally {
        temp.forEach((m) => m.dispose());
      }
    };
    const exportOBJ = (): Blob => {
      const g = new THREE.Group();
      for (const s of docRef.current.strokes) {
        const copy = new THREE.Mesh(meshFor(s).geometry);
        copy.name = `Strich_${s.id}`;
        g.add(copy);
      }
      return new Blob([new OBJExporter().parse(g)], { type: 'text/plain' });
    };
    const currentName = () => (pathRef.current ? baseName(basename(pathRef.current)) : '3D-Zeichnung');
    const exportMenu = (e: React.MouseEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      const empty = !docRef.current.strokes.length;
      openContextMenu({ clientX: r.left, clientY: r.bottom + 4 }, [
        {
          label: 'In /Modelle speichern (GLB)',
          icon: 'cube',
          disabled: empty,
          onSelect: async () => {
            try {
              const path = joinPath('/Modelle', vfs.uniqueName('/Modelle', `${currentName()}.glb`));
              await vfs.write(path, await exportGLB(), { mime: 'model/gltf-binary' });
              notify({ title: 'Modell gespeichert', body: path, tone: 'success' });
            } catch (err) {
              notify({ title: 'Export fehlgeschlagen', body: err instanceof Error ? err.message : String(err), tone: 'error' });
            }
          },
        },
        { label: 'GLB exportieren', icon: 'download', disabled: empty, onSelect: async () => void saveFile(await exportGLB(), `${currentName()}.glb`) },
        { label: 'OBJ exportieren', icon: 'download', disabled: empty, onSelect: () => void saveFile(exportOBJ(), `${currentName()}.obj`) },
        { label: 'PNG-Bild exportieren', icon: 'image', onSelect: () => void snapshotPng() },
        { label: '.idraw3d exportieren', icon: 'download', onSelect: () => { snapshotCamera(); void saveFile(new Blob([serializeDoc3D(docRef.current)], { type: 'application/json' }), `${currentName()}.idraw3d`); } },
      ]);
    };
    const snapshotPng = async () => {
      const t = three.current;
      if (!t) return;
      if (t.composer) t.composer.render();
      else t.renderer.render(t.scene, t.camera);
      const blob = await new Promise<Blob | null>((res) => t.renderer.domElement.toBlob(res, 'image/png'));
      if (blob) await saveFile(blob, `${currentName()}.png`);
    };

    // ---- pointer --------------------------------------------------------------

    const onPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
      const o = opts.current;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (o.tool === 'draw') {
        e.stopPropagation();
        e.preventDefault();
        capturePointer(e.currentTarget, e);
        const p = worldPoint(e.clientX, e.clientY);
        if (p) begin(`p${e.pointerId}`, p);
      } else if (o.tool === 'erase') {
        e.stopPropagation();
        eraseAt(e.clientX, e.clientY);
      }
    };
    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const key = `p${e.pointerId}`;
      if (!liveRef.current.has(key)) return;
      const p = worldPoint(e.clientX, e.clientY);
      if (p) extend(key, p);
    };
    const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => end(`p${e.pointerId}`);

    // ---- hands ------------------------------------------------------------------

    const orbitRef = useRef<{ x: number; y: number; dist: number } | null>(null);
    useStageCursor(stageRef, active && !paused);
    useHands(
      (f) => {
        const stage = stageRef.current;
        const t = three.current;
        if (!stage || !t) return;
        // Two hands pinching: orbit and zoom the view instead of drawing.
        if (f.two?.bothPinch) {
          cancelLive();
          const o = orbitRef.current;
          if (o) {
            const sph = new THREE.Spherical().setFromVector3(t.camera.position.clone().sub(t.controls.target));
            sph.theta -= ((f.two.center.x - o.x) / stage.clientWidth) * Math.PI * 1.6;
            sph.phi = Math.min(Math.PI - 0.1, Math.max(0.1, sph.phi - ((f.two.center.y - o.y) / stage.clientHeight) * Math.PI));
            if (o.dist > 0) sph.radius = Math.min(40, Math.max(1.2, sph.radius * (o.dist / Math.max(20, f.two.distance))));
            t.camera.position.copy(t.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
            t.camera.lookAt(t.controls.target);
          }
          orbitRef.current = { x: f.two.center.x, y: f.two.center.y, dist: f.two.distance };
          for (const h of f.hands) edges.current.step(h);
        } else {
          orbitRef.current = null;
          for (const h of f.hands.slice(0, 2)) {
            const key = `h${h.id}`;
            const edge = edges.current.step(h);
            const inside = toLocal(stage, h.screen.x, h.screen.y).inside;
            const o = opts.current;
            if (edge === 'down' && inside) {
              if (o.tool === 'erase') eraseAt(h.screen.x, h.screen.y);
              else {
                const p = worldPoint(h.screen.x, h.screen.y);
                if (p) begin(key, p, h.size);
              }
            } else if (edge === 'hold') {
              const l = liveRef.current.get(key);
              if (l) {
                // Bigger hand = closer to the camera = stroke comes towards the viewer.
                const extra = o.handDepth ? -(h.size - l.size0) * 28 : 0;
                const p = worldPoint(h.screen.x, h.screen.y, extra);
                if (p) extend(key, p);
              }
            } else if (edge === 'up') end(key);
          }
        }
        for (const id of edges.current.lost(f)) end(`h${id}`);
        f.hands.slice(0, 2).forEach((h, i) => {
          const m = markers.current[i];
          if (!m) return;
          const sl = toLocal(stage, h.screen.x, h.screen.y);
          m.hidden = !sl.inside;
          m.style.transform = `translate(${sl.x}px, ${sl.y}px)`;
          m.style.setProperty('--marker', opts.current.tool === 'erase' ? '#ff5c7a' : opts.current.color);
          m.classList.toggle('down', h.pinch.active);
        });
        for (let i = f.hands.length; i < 2; i++) if (markers.current[i]) markers.current[i]!.hidden = true;
      },
      active && !paused,
    );

    // ---- keyboard ---------------------------------------------------------------

    useEffect(() => {
      if (!active || !focused) return;
      const onKey = (e: KeyboardEvent) => {
        const tg = e.target as HTMLElement | null;
        if (tg && tg.closest('input, textarea, select, [contenteditable="true"]')) return;
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        if (mod && k === 'z') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (mod && k === 'y') {
          e.preventDefault();
          redo();
        } else if (mod && k === 's') {
          e.preventDefault();
          void save(e.shiftKey);
        } else if (!mod && !e.altKey) {
          if (k === 'b') setTool('draw');
          else if (k === 'o') setTool('orbit');
          else if (k === 'e') setTool('erase');
          else if (k === 'w') setDepth((d) => Math.max(-4, d - 0.25));
          else if (k === 's') setDepth((d) => Math.min(4, d + 0.25));
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    });

    const h = hist.current;
    const doc = docRef.current;
    return (
      <div className="adr-mode" hidden={!active}>
        <div className="adr-filebar">
          <Button size="sm" icon="plus" onClick={newDrawing}>
            Neu
          </Button>
          <Button size="sm" icon="folderOpen" onClick={(e) => openFileMenu(e, DRAW_DIR, ['.idraw3d'], (p) => void load(p), '.idraw3d,application/json')}>
            Öffnen
          </Button>
          <Button size="sm" icon="save" onClick={() => void save(false)} title="Speichern (Strg+S)">
            Speichern
          </Button>
          <Button size="sm" icon="download" onClick={exportMenu}>
            Export
          </Button>
          <span className="ui-spacer" />
          <Segmented
            value={tool}
            onChange={setTool}
            label="Werkzeug"
            options={[
              { value: 'draw', label: 'Zeichnen', icon: 'pen' },
              { value: 'orbit', label: 'Drehen', icon: 'refresh' },
              { value: 'erase', label: 'Löschen', icon: 'eraser' },
            ]}
          />
        </div>
        <div className="adr-work">
          <div className="adr-rail" role="toolbar" aria-label="Pinsel">
            <IconButton icon="sparkle" label="Neon (leuchtend)" active={brush === 'neon'} onClick={() => setBrush('neon')} />
            <IconButton icon="pen" label="Röhre (matt)" active={brush === 'tube'} onClick={() => setBrush('tube')} />
            <div className="adr-rail-sep" />
            <IconButton icon="undo" label="Rückgängig (Strg+Z)" onClick={undo} disabled={!h.past.length} />
            <IconButton icon="redo" label="Wiederholen" onClick={redo} disabled={!h.future.length} />
            <IconButton icon="trash" label="Leeren" onClick={clear} disabled={!doc.strokes.length} />
            <IconButton icon="target" label="Ansicht zurücksetzen" onClick={resetView} />
          </div>
          <div
            ref={stageRef}
            className={`adr-stage adr-stage3d tool-${tool}`}
            data-hand-mode="raw"
            onPointerDownCapture={onPointerDownCapture}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={(e) => e.preventDefault()}
          >
            <canvas ref={canvasRef} className="adr-gl" aria-label="3D-Zeichenraum" />
            <div ref={(el) => void (markers.current[0] = el)} className="airk-marker" hidden />
            <div ref={(el) => void (markers.current[1] = el)} className="airk-marker" hidden />
            {!doc.strokes.length && (
              <div className="adr-empty">
                <b>Zeichne in den Raum.</b>
                <span>Maus: links zeichnen, rechts drehen, Rad zoomen. Hände: Pinch zeichnet, Hand näher zur Kamera zieht den Strich nach vorn, beide Hände pinchen dreht die Ansicht.</span>
              </div>
            )}
          </div>
        </div>
        <div className="adr-palette glass">
          <Swatches value={color} onChange={setColor} colors={COLORS} />
          <div className="adr-pal-slider">
            <Slider label="Dicke" value={size} min={0.01} max={0.25} step={0.005} onChange={setSize} format={(v) => v.toFixed(3)} />
          </div>
          <div className="adr-pal-slider">
            <Slider label="Zeichenebene (W/S)" value={depth} min={-4} max={4} step={0.05} onChange={setDepth} format={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))} />
          </div>
          <Toggle checked={handDepth} onChange={setHandDepth} label="Tiefe per Hand" />
          <Toggle checked={showPlane} onChange={setShowPlane} label="Ebene zeigen" />
        </div>
      </div>
    );
  },
);
