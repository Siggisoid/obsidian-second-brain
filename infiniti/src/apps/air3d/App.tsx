// AIR 3D: place, grab, move, twist and scale 3D objects with the hands.
// Mouse and touch: drag moves, Shift+drag rotates, wheel over the selected
// object changes its depth, drag on empty space orbits the view.
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { choiceDialog, confirmDialog } from '../../core/dialogs';
import { perfTier, QUALITY } from '../../core/hardware';
import { notify } from '../../core/notifications';
import { saveFile } from '../../core/platform';
import { useSettings } from '../../core/settings';
import { basename, joinPath, vfs } from '../../core/storage/vfs';
import { baseName, uid } from '../../core/util';
import { setCloseGuard, setWindowTitle, useIsFocused, openApp } from '../../shell/wm';
import { getApp } from '../registry';
import { Button, IconButton, Slider, Swatches, Toggle, openContextMenu } from '../../ui';
import type { AppProps } from '../types';
import { askFileName, HandBar, openFileMenu, PinchEdges, stampName, toLocal, useAutosave, useHands, useMinimized, useStageCursor } from '../airdraw/airkit';
import { History } from '../airdraw/strokes';
import {
  ANGLE_STEP,
  clampScale,
  depthFromHand,
  GRID_STEP,
  newAir3DDoc,
  parseAir3D,
  presetMaterial,
  PRESETS,
  serializeAir3D,
  SHAPES,
  snapValue,
  type Air3DDoc,
  type MaterialData,
  type ObjData,
  type Shape,
} from './model';
import './air3d.css';

export const AIR3D_DIR = '/Projekte/AIR 3D';
const COLORS = ['#4f8cff', '#9b6bff', '#e86bff', '#ff5c7a', '#ff9f43', '#fbbf24', '#34d399', '#22d3ee', '#ffffff', '#1f2433'];

interface Grab {
  id: string;
  mode: 'move' | 'rotate';
  plane: THREE.Plane;
  offset: THREE.Vector3;
  d0: number;
  size0: number;
  angle0: number;
  q0: THREE.Quaternion;
  sx: number;
  sy: number;
  moved: boolean;
  before: ObjData[];
  byHand: boolean;
}

interface TwoHand {
  id: string;
  dist0: number;
  ang0: number;
  scale0: number;
  q0: THREE.Quaternion;
  before: ObjData[];
}

function makeGeometry(shape: Shape): THREE.BufferGeometry {
  switch (shape) {
    case 'cube':
      return new RoundedBoxGeometry(1, 1, 1, 4, 0.08);
    case 'sphere':
      return new THREE.SphereGeometry(0.6, 48, 32);
    case 'cone':
      return new THREE.ConeGeometry(0.55, 1.1, 48);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 48);
    case 'torus':
      return new THREE.TorusGeometry(0.45, 0.18, 32, 96);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.35, 0.6, 12, 24);
    case 'crystal':
      return new THREE.IcosahedronGeometry(0.62, 0);
  }
}

function applyMaterial(mat: THREE.MeshPhysicalMaterial, m: MaterialData) {
  mat.color.set(m.color);
  mat.metalness = m.metalness;
  mat.roughness = m.roughness;
  mat.emissive.set(m.emissive > 0 ? m.color : '#000000');
  mat.emissiveIntensity = m.emissive;
  mat.transmission = m.transmission;
  mat.thickness = m.transmission > 0 ? 0.6 : 0;
  mat.ior = 1.45;
  mat.clearcoat = m.preset === 'glanz' ? 1 : 0;
  mat.clearcoatRoughness = 0.1;
  mat.opacity = m.opacity;
  mat.transparent = m.opacity < 1;
  mat.depthWrite = m.opacity >= 1;
  mat.needsUpdate = true;
}

export default function Air3DApp({ winId, args, argsRev }: AppProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markers = useRef<(HTMLDivElement | null)[]>([]);
  const docRef = useRef<Air3DDoc>(newAir3DDoc());
  const hist = useRef(new History<ObjData[]>(200));
  const pathRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const [sel, setSelState] = useState<string | null>(null);
  const selRef = useRef<string | null>(null);
  const [snapOn, setSnapOn] = useState(false);
  const snapRef = useRef(snapOn);
  snapRef.current = snapOn;
  const [, setVer] = useState(0);
  const bump = () => setVer((v) => v + 1);
  const minimized = useMinimized(winId);
  const focused = useIsFocused(winId);
  const autosaveSec = useSettings((s) => s.storage.autosaveSec);
  const grabs = useRef(new Map<string, Grab>());
  const two = useRef<TwoHand | null>(null);
  const orbit = useRef<{ x: number; y: number; dist: number } | null>(null);
  const edges = useRef(new PinchEdges());
  const hoverId = useRef<string | null>(null);
  const runRef = useRef({ minimized });
  runRef.current = { minimized };

  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    group: THREE.Group;
    meshes: Map<string, THREE.Mesh>;
    geoms: Map<Shape, THREE.BufferGeometry>;
    selBox: THREE.BoxHelper;
    hoverBox: THREE.BoxHelper;
    composer: EffectComposer | null;
  } | null>(null);

  const setSel = (id: string | null) => {
    selRef.current = id;
    setSelState(id);
  };

  const title = useCallback(() => {
    const name = pathRef.current ? baseName(basename(pathRef.current)) : 'Neue Szene';
    setWindowTitle(winId, `AIR 3D - ${name}${dirtyRef.current ? ' *' : ''}`);
  }, [winId]);
  const setDirty = (d: boolean) => {
    if (dirtyRef.current === d) return;
    dirtyRef.current = d;
    title();
  };

  // ---- scene ------------------------------------------------------------------

  const sync = useCallback(() => {
    const t = three.current;
    if (!t) return;
    const want = new Set(docRef.current.objects.map((o) => o.id));
    for (const [id, m] of t.meshes) {
      if (!want.has(id)) {
        t.group.remove(m);
        (m.material as THREE.Material).dispose();
        t.meshes.delete(id);
      }
    }
    for (const o of docRef.current.objects) {
      let m = t.meshes.get(o.id);
      if (!m) {
        let g = t.geoms.get(o.shape);
        if (!g) {
          g = makeGeometry(o.shape);
          t.geoms.set(o.shape, g);
        }
        m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial());
        m.castShadow = true;
        m.receiveShadow = true;
        m.userData.objId = o.id;
        m.name = o.name;
        t.meshes.set(o.id, m);
        t.group.add(m);
      }
      m.position.fromArray(o.position);
      m.quaternion.fromArray(o.quaternion);
      m.scale.setScalar(o.scale);
      applyMaterial(m.material as THREE.MeshPhysicalMaterial, o.material);
    }
    if (selRef.current && !want.has(selRef.current)) setSel(null);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const stage = stageRef.current!;
    const tier = perfTier();
    const q = QUALITY[tier];
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = q.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#080b18');
    scene.fog = new THREE.Fog('#080b18', 16, 40);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.75;
    const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
    camera.position.set(0, 3, 8);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.target.set(0, 0.8, 0);
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(4, 8, 5);
    sun.castShadow = q.shadows;
    sun.shadow.mapSize.set(tier === 'high' ? 2048 : 1024, tier === 'high' ? 2048 : 1024);
    sun.shadow.camera.left = -8;
    sun.shadow.camera.right = 8;
    sun.shadow.camera.top = 8;
    sun.shadow.camera.bottom = -8;
    sun.shadow.bias = -0.0005;
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(0x9fb7ff, 0x1a1030, 0.6));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: '#0d1226', roughness: 0.9, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(28, 56, 0x2f3d78, 0x182042);
    grid.position.y = 0.002;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.6;
    scene.add(grid);
    const group = new THREE.Group();
    group.name = 'AIR 3D';
    scene.add(group);
    const selBox = new THREE.BoxHelper(new THREE.Object3D(), 0x6fa6ff);
    selBox.visible = false;
    scene.add(selBox);
    const hoverBox = new THREE.BoxHelper(new THREE.Object3D(), 0xffffff);
    (hoverBox.material as THREE.LineBasicMaterial).transparent = true;
    (hoverBox.material as THREE.LineBasicMaterial).opacity = 0.45;
    hoverBox.visible = false;
    scene.add(hoverBox);
    let composer: EffectComposer | null = null;
    let bloom: UnrealBloomPass | null = null;
    if (tier !== 'low') {
      composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
      composer.addPass(new RenderPass(scene, camera));
      bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.3, 0.92);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
    }
    three.current = { renderer, scene, camera, controls, group, meshes: new Map(), geoms: new Map(), selBox, hoverBox, composer };
    sync();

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
      if (runRef.current.minimized) return;
      controls.update();
      const t = three.current;
      if (!t) return;
      const sm = selRef.current ? t.meshes.get(selRef.current) : undefined;
      t.selBox.visible = !!sm;
      if (sm) t.selBox.setFromObject(sm);
      const hm = hoverId.current && hoverId.current !== selRef.current ? t.meshes.get(hoverId.current) : undefined;
      t.hoverBox.visible = !!hm;
      if (hm) t.hoverBox.setFromObject(hm);
      if (composer) composer.render();
      else renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      const t = three.current;
      if (t) {
        for (const m of t.meshes.values()) (m.material as THREE.Material).dispose();
        for (const g of t.geoms.values()) g.dispose();
      }
      selBox.geometry.dispose();
      (selBox.material as THREE.Material).dispose();
      hoverBox.geometry.dispose();
      (hoverBox.material as THREE.Material).dispose();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      envTex.dispose();
      pmrem.dispose();
      bloom?.dispose();
      composer?.dispose();
      renderer.dispose();
      three.current = null;
    };
  }, [sync]);

  // ---- data -------------------------------------------------------------------

  const commitObjects = (next: ObjData[], before: ObjData[] | null = docRef.current.objects) => {
    if (before) hist.current.push(before);
    docRef.current = { ...docRef.current, objects: next };
    sync();
    setDirty(true);
    bump();
  };
  const patchObj = (id: string, patch: Partial<ObjData>, withHistory = true) => {
    commitObjects(
      docRef.current.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)),
      withHistory ? docRef.current.objects : null,
    );
  };
  /** Write a mesh's live transform back into the document. */
  const meshToData = (id: string, before: ObjData[]) => {
    const m = three.current?.meshes.get(id);
    if (!m) return;
    const next = docRef.current.objects.map((o) =>
      o.id === id
        ? { ...o, position: m.position.toArray() as [number, number, number], quaternion: m.quaternion.toArray() as [number, number, number, number], scale: clampScale(m.scale.x) }
        : o,
    );
    commitObjects(next, before);
  };

  const spawn = (shape: Shape, at?: THREE.Vector3): ObjData => {
    const t = three.current!;
    const pos = at ?? t.controls.target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.2, 0.2, (Math.random() - 0.5) * 1.2));
    if (snapRef.current) pos.set(snapValue(pos.x, GRID_STEP), snapValue(pos.y, GRID_STEP), snapValue(pos.z, GRID_STEP));
    const color = COLORS[docRef.current.objects.length % 8];
    const o: ObjData = {
      id: uid('o'),
      shape,
      name: SHAPES.find((s) => s.id === shape)?.label ?? 'Objekt',
      position: pos.toArray() as [number, number, number],
      quaternion: [0, 0, 0, 1],
      scale: 1,
      material: presetMaterial('glanz', color),
    };
    commitObjects([...docRef.current.objects, o]);
    setSel(o.id);
    return o;
  };

  // ---- picking ------------------------------------------------------------------

  const raycaster = useRef(new THREE.Raycaster());
  const rayAt = (clientX: number, clientY: number) => {
    const t = three.current!;
    const l = toLocal(canvasRef.current!, clientX, clientY);
    raycaster.current.setFromCamera(new THREE.Vector2((l.x / l.w) * 2 - 1, -(l.y / l.h) * 2 + 1), t.camera);
    return raycaster.current.ray;
  };
  const pick = (clientX: number, clientY: number): { id: string; point: THREE.Vector3 } | null => {
    const t = three.current;
    if (!t) return null;
    rayAt(clientX, clientY);
    const hit = raycaster.current.intersectObjects(t.group.children, false)[0];
    return hit ? { id: hit.object.userData.objId as string, point: hit.point } : null;
  };

  const beginGrab = (key: string, id: string, clientX: number, clientY: number, mode: 'move' | 'rotate', hand?: { size: number; angle: number }) => {
    const t = three.current!;
    const m = t.meshes.get(id);
    if (!m) return;
    const ray = rayAt(clientX, clientY);
    const dir = new THREE.Vector3();
    t.camera.getWorldDirection(dir);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(dir.clone().negate(), m.position);
    const hit = new THREE.Vector3();
    if (!ray.intersectPlane(plane, hit)) hit.copy(m.position);
    const d0 = ray.origin.distanceTo(hit);
    grabs.current.set(key, {
      id,
      mode,
      plane,
      offset: m.position.clone().sub(hit),
      d0,
      size0: hand?.size ?? 0,
      angle0: hand?.angle ?? 0,
      q0: m.quaternion.clone(),
      sx: clientX,
      sy: clientY,
      moved: false,
      before: docRef.current.objects,
      byHand: !!hand,
    });
    setSel(id);
  };

  const moveGrab = (key: string, clientX: number, clientY: number, hand?: { size: number; angle: number }) => {
    const g = grabs.current.get(key);
    const t = three.current;
    if (!g || !t) return;
    const m = t.meshes.get(g.id);
    if (!m) return;
    if (Math.hypot(clientX - g.sx, clientY - g.sy) > 3) g.moved = true;
    if (g.mode === 'rotate') {
      const right = new THREE.Vector3().setFromMatrixColumn(t.camera.matrixWorld, 0);
      let yaw = (clientX - g.sx) * 0.012;
      let pitch = (clientY - g.sy) * 0.012;
      if (snapRef.current) {
        yaw = snapValue(yaw, ANGLE_STEP);
        pitch = snapValue(pitch, ANGLE_STEP);
      }
      const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const qp = new THREE.Quaternion().setFromAxisAngle(right, pitch);
      m.quaternion.copy(qy.multiply(qp).multiply(g.q0));
      return;
    }
    const ray = rayAt(clientX, clientY);
    let pos: THREE.Vector3;
    if (hand && g.byHand) {
      const d = depthFromHand(g.d0, g.size0, hand.size);
      pos = ray.origin.clone().addScaledVector(ray.direction, d).add(g.offset.clone().multiplyScalar(d / g.d0));
      // Twist: hand roll rotates the object around the viewing axis.
      let delta = hand.angle - g.angle0;
      if (delta > Math.PI) delta -= Math.PI * 2;
      if (delta < -Math.PI) delta += Math.PI * 2;
      const dead = 0.14;
      const eff = Math.abs(delta) > dead ? delta - Math.sign(delta) * dead : 0;
      const dir = new THREE.Vector3();
      t.camera.getWorldDirection(dir);
      let ang = eff * 1.4;
      if (snapRef.current) ang = snapValue(ang, ANGLE_STEP);
      m.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(dir, ang).multiply(g.q0));
    } else {
      const hit = new THREE.Vector3();
      if (!ray.intersectPlane(g.plane, hit)) return;
      pos = hit.add(g.offset);
    }
    pos.y = Math.max(-0.5, pos.y);
    if (snapRef.current) pos.set(snapValue(pos.x, GRID_STEP), snapValue(pos.y, GRID_STEP), snapValue(pos.z, GRID_STEP));
    m.position.copy(pos);
  };

  const endGrab = (key: string) => {
    const g = grabs.current.get(key);
    if (!g) return;
    grabs.current.delete(key);
    if (g.moved || g.byHand) meshToData(g.id, g.before);
  };

  // ---- pointer -------------------------------------------------------------------

  const onPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (target.closest('.a3d-ui')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const hit = pick(e.clientX, e.clientY);
    if (!hit) {
      const start = { x: e.clientX, y: e.clientY };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointerup', up);
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) setSel(null);
      };
      window.addEventListener('pointerup', up);
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    beginGrab(`p${e.pointerId}`, hit.id, e.clientX, e.clientY, e.shiftKey ? 'rotate' : 'move');
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const key = `p${e.pointerId}`;
    if (grabs.current.has(key)) moveGrab(key, e.clientX, e.clientY);
    else if (e.pointerType === 'mouse') hoverId.current = pick(e.clientX, e.clientY)?.id ?? null;
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => endGrab(`p${e.pointerId}`);

  // Wheel over the selected object moves it in depth instead of zooming.
  useEffect(() => {
    const stage = stageRef.current!;
    let wheelBefore: ObjData[] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      const id = selRef.current;
      const t = three.current;
      if (!id || !t) return;
      const hit = pick(e.clientX, e.clientY);
      if (hit?.id !== id) return;
      e.preventDefault();
      e.stopPropagation();
      const m = t.meshes.get(id)!;
      const dir = m.position.clone().sub(t.camera.position).normalize();
      const dist = t.camera.position.distanceTo(m.position);
      m.position.addScaledVector(dir, -Math.sign(e.deltaY) * Math.max(0.05, dist * 0.06));
      m.position.y = Math.max(-0.5, m.position.y);
      wheelBefore ??= docRef.current.objects;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (wheelBefore) meshToData(id, wheelBefore);
        wheelBefore = null;
      }, 250);
    };
    stage.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      stage.removeEventListener('wheel', onWheel, { capture: true });
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- hands -----------------------------------------------------------------------

  useStageCursor(stageRef, !minimized);
  useHands(
    (f) => {
      const stage = stageRef.current;
      const t = three.current;
      if (!stage || !t) return;
      const hands = f.hands.slice(0, 2);
      const stepEdges = hands.map((h) => ({ h, edge: edges.current.step(h) }));
      const twoInfo = f.two;
      // Two-hand pinch: scale/rotate a grabbed object, or orbit the view.
      if (twoInfo?.bothPinch) {
        const held = [...grabs.current.entries()].find(([k]) => k.startsWith('h'));
        if (held || two.current) {
          const id = two.current?.id ?? held![1].id;
          const m = t.meshes.get(id);
          if (m) {
            if (!two.current) {
              const before = held?.[1].before ?? docRef.current.objects;
              for (const k of [...grabs.current.keys()]) if (k.startsWith('h')) grabs.current.delete(k);
              two.current = { id, dist0: Math.max(20, twoInfo.distance), ang0: twoInfo.angle, scale0: m.scale.x, q0: m.quaternion.clone(), before };
            }
            const tw = two.current;
            let s = clampScale(tw.scale0 * (twoInfo.distance / tw.dist0));
            if (snapRef.current) s = clampScale(snapValue(s, 0.1));
            m.scale.setScalar(s);
            const dir = new THREE.Vector3();
            t.camera.getWorldDirection(dir);
            let ang = twoInfo.angle - tw.ang0;
            if (snapRef.current) ang = snapValue(ang, ANGLE_STEP);
            m.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(dir, ang).multiply(tw.q0));
          }
        } else {
          const o = orbit.current;
          if (o) {
            const sph = new THREE.Spherical().setFromVector3(t.camera.position.clone().sub(t.controls.target));
            sph.theta -= ((twoInfo.center.x - o.x) / stage.clientWidth) * Math.PI * 1.6;
            sph.phi = Math.min(Math.PI * 0.49, Math.max(0.1, sph.phi - ((twoInfo.center.y - o.y) / stage.clientHeight) * Math.PI));
            sph.radius = Math.min(40, Math.max(2, sph.radius * (o.dist / Math.max(20, twoInfo.distance))));
            t.camera.position.copy(t.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
            t.camera.lookAt(t.controls.target);
          }
          orbit.current = { x: twoInfo.center.x, y: twoInfo.center.y, dist: twoInfo.distance };
        }
      } else {
        orbit.current = null;
        if (two.current) {
          const tw = two.current;
          two.current = null;
          meshToData(tw.id, tw.before);
        }
        for (const { h, edge } of stepEdges) {
          const key = `h${h.id}`;
          const { x, y } = h.screen;
          const inside = toLocal(stage, x, y).inside;
          if (edge === 'down' && inside) {
            const el = document.elementFromPoint(x, y);
            const spawnBtn = el?.closest<HTMLElement>('[data-spawn]');
            if (spawnBtn) {
              // Pinch on the palette: create the object at the hand and hold it.
              rayAt(x, y);
              const p = raycaster.current.ray.origin.clone().addScaledVector(raycaster.current.ray.direction, t.camera.position.distanceTo(t.controls.target));
              p.y = Math.max(0.6, p.y);
              const o = spawn(spawnBtn.dataset.spawn as Shape, p);
              sync();
              beginGrab(key, o.id, x, y, 'move', { size: h.size, angle: h.angle });
              continue;
            }
            const uiEl = el?.closest<HTMLElement>('.a3d-ui button');
            if (uiEl) {
              uiEl.click();
              continue;
            }
            const hit = pick(x, y);
            if (hit) beginGrab(key, hit.id, x, y, 'move', { size: h.size, angle: h.angle });
          } else if (edge === 'hold') moveGrab(key, x, y, { size: h.size, angle: h.angle });
          else if (edge === 'up') endGrab(key);
        }
      }
      for (const id of edges.current.lost(f)) endGrab(`h${id}`);
      // Hover and markers
      let hov: string | null = null;
      hands.forEach((h, i) => {
        const m = markers.current[i];
        const l = toLocal(stage, h.screen.x, h.screen.y);
        if (l.inside && !hov && !grabs.current.has(`h${h.id}`)) hov = pick(h.screen.x, h.screen.y)?.id ?? null;
        if (!m) return;
        m.hidden = !l.inside;
        m.style.transform = `translate(${l.x}px, ${l.y}px)`;
        m.classList.toggle('down', h.pinch.active);
      });
      if (hands.length) hoverId.current = hov;
      for (let i = hands.length; i < 2; i++) if (markers.current[i]) markers.current[i]!.hidden = true;
    },
    !minimized,
  );

  // ---- commands ---------------------------------------------------------------------

  const undo = () => {
    const prev = hist.current.undo(docRef.current.objects);
    if (!prev) return;
    docRef.current = { ...docRef.current, objects: prev };
    sync();
    setDirty(true);
    bump();
  };
  const redo = () => {
    const next = hist.current.redo(docRef.current.objects);
    if (!next) return;
    docRef.current = { ...docRef.current, objects: next };
    sync();
    setDirty(true);
    bump();
  };
  const duplicate = () => {
    const o = docRef.current.objects.find((x) => x.id === selRef.current);
    if (!o) return;
    const copy: ObjData = { ...o, id: uid('o'), position: [o.position[0] + 0.6, o.position[1], o.position[2] + 0.3], material: { ...o.material } };
    commitObjects([...docRef.current.objects, copy]);
    setSel(copy.id);
  };
  const remove = () => {
    const id = selRef.current;
    if (!id) return;
    commitObjects(docRef.current.objects.filter((o) => o.id !== id));
    setSel(null);
  };
  const clearAll = async () => {
    if (!docRef.current.objects.length) return;
    const ok = await confirmDialog({ title: 'Szene leeren?', message: 'Alle Objekte werden entfernt. Mit "Rückgängig" holst du sie zurück.', confirmLabel: 'Leeren', danger: true });
    if (ok) {
      commitObjects([]);
      setSel(null);
    }
  };
  const resetView = () => {
    const t = three.current;
    if (!t) return;
    t.camera.position.set(0, 3, 8);
    t.controls.target.set(0, 0.8, 0);
    t.controls.update();
  };

  // ---- files ---------------------------------------------------------------------------

  const snapshotCamera = () => {
    const t = three.current;
    if (t) docRef.current.camera = { position: t.camera.position.toArray() as [number, number, number], target: t.controls.target.toArray() as [number, number, number] };
  };
  const writeTo = async (path: string) => {
    snapshotCamera();
    await vfs.write(path, serializeAir3D(docRef.current), { mime: 'application/json', meta: { app: 'air3d', objects: docRef.current.objects.length } });
    pathRef.current = path;
    dirtyRef.current = false;
    title();
  };
  const save = async (asNew = false): Promise<boolean> => {
    let path = pathRef.current;
    if (!path || asNew) {
      const name = await askFileName(asNew ? 'Szene speichern unter' : 'Szene speichern', path ? baseName(basename(path)) : stampName('Szene'));
      if (!name) return false;
      path = joinPath(AIR3D_DIR, vfs.uniqueName(AIR3D_DIR, `${name}.iair3d`));
    }
    try {
      await writeTo(path);
      notify({ title: 'Szene gespeichert', body: path, tone: 'success', duration: 2200 });
      return true;
    } catch (e) {
      notify({ title: 'Speichern fehlgeschlagen', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  };
  useAutosave(autosaveSec, true, async () => {
    if (!dirtyRef.current || grabs.current.size || two.current) return;
    const path = pathRef.current ?? joinPath(AIR3D_DIR, vfs.uniqueName(AIR3D_DIR, `${stampName('Szene')}.iair3d`));
    try {
      await writeTo(path);
    } catch {
      /* retried */
    }
  });

  const load = useCallback(
    async (path: string) => {
      try {
        const doc = parseAir3D(await vfs.readJSON(path));
        docRef.current = doc;
        hist.current.clear();
        pathRef.current = path;
        dirtyRef.current = false;
        setSel(null);
        sync();
        const t = three.current;
        if (t && doc.camera) {
          t.camera.position.fromArray(doc.camera.position);
          t.controls.target.fromArray(doc.camera.target);
          t.controls.update();
        }
        title();
        bump();
      } catch (e) {
        notify({ title: 'Szene konnte nicht geöffnet werden', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      }
    },
    [sync, title],
  );
  useEffect(() => {
    if (!args?.path) {
      title();
      return;
    }
    const path = args.path;
    void (async () => {
      if (dirtyRef.current && pathRef.current !== path) {
        const ok = await confirmDialog({ title: 'Ungespeicherte Änderungen', message: 'Die aktuelle Szene hat ungespeicherte Änderungen. Trotzdem öffnen?', confirmLabel: 'Verwerfen und öffnen', danger: true });
        if (!ok) return;
      }
      await load(path);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args?.path, argsRev]);

  // Global action "air3d.addShape" opens the app with { add: shape }.
  useEffect(() => {
    const add = args?.add;
    if (typeof add !== 'string' || !three.current) return;
    const shape = SHAPES.find((s) => s.id === add)?.id;
    if (shape) spawn(shape);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args?.add, argsRev]);

  const newScene = async () => {
    if (dirtyRef.current) {
      const ok = await confirmDialog({ title: 'Neue Szene', message: 'Ungespeicherte Änderungen gehen verloren.', confirmLabel: 'Verwerfen', danger: true });
      if (!ok) return;
    }
    docRef.current = newAir3DDoc();
    hist.current.clear();
    pathRef.current = null;
    dirtyRef.current = false;
    setSel(null);
    sync();
    resetView();
    title();
    bump();
  };

  const exportGLB = async (): Promise<Blob> => {
    const t = three.current!;
    const out = await new GLTFExporter().parseAsync(t.group, { binary: true });
    return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
  };
  const currentName = () => (pathRef.current ? baseName(basename(pathRef.current)) : 'AIR 3D Szene');
  const exportMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const empty = !docRef.current.objects.length;
    const studio = getApp('studio3d');
    openContextMenu({ clientX: r.left, clientY: r.bottom + 4 }, [
      {
        label: 'In /Modelle speichern (GLB)',
        icon: 'cube',
        disabled: empty,
        onSelect: async () => {
          try {
            const path = joinPath('/Modelle', vfs.uniqueName('/Modelle', `${currentName()}.glb`));
            await vfs.write(path, await exportGLB(), { mime: 'model/gltf-binary' });
            notify({
              title: 'Modell gespeichert',
              body: path,
              tone: 'success',
              action: studio ? { label: 'Im 3D Studio öffnen', run: () => void openApp('studio3d', { path }) } : undefined,
            });
          } catch (err) {
            notify({ title: 'Export fehlgeschlagen', body: err instanceof Error ? err.message : String(err), tone: 'error' });
          }
        },
      },
      { label: 'GLB exportieren', icon: 'download', disabled: empty, onSelect: async () => void saveFile(await exportGLB(), `${currentName()}.glb`) },
      {
        label: 'PNG-Bild exportieren',
        icon: 'image',
        onSelect: async () => {
          const t = three.current;
          if (!t) return;
          if (t.composer) t.composer.render();
          else t.renderer.render(t.scene, t.camera);
          const blob = await new Promise<Blob | null>((res) => t.renderer.domElement.toBlob(res, 'image/png'));
          if (blob) await saveFile(blob, `${currentName()}.png`);
        },
      },
      { label: '.iair3d exportieren', icon: 'download', onSelect: () => { snapshotCamera(); void saveFile(new Blob([serializeAir3D(docRef.current)], { type: 'application/json' }), `${currentName()}.iair3d`); } },
    ]);
  };

  const guard = useCallback(async () => {
    if (!dirtyRef.current) return true;
    const r = await choiceDialog({
      title: 'Ungespeicherte Szene',
      message: 'Möchtest du die Szene speichern, bevor AIR 3D geschlossen wird?',
      tone: 'warn',
      buttons: [
        { label: 'Abbrechen', value: 'cancel', variant: 'ghost' },
        { label: 'Verwerfen', value: 'discard', variant: 'danger' },
        { label: 'Speichern', value: 'save', variant: 'primary' },
      ],
    });
    if (r === 'discard') return true;
    if (r !== 'save') return false;
    return save(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setCloseGuard(winId, guard);
    return () => setCloseGuard(winId, null);
  }, [winId, guard]);

  useEffect(() => {
    if (!focused) return;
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
      } else if (mod && k === 'd') {
        e.preventDefault();
        duplicate();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selRef.current) {
        e.preventDefault();
        remove();
      } else if (!mod && k === 'g') setSnapOn((v) => !v);
      else if (e.key === 'Escape') setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- render ---------------------------------------------------------------------------

  const selObj = sel ? docRef.current.objects.find((o) => o.id === sel) : undefined;
  const h = hist.current;
  return (
    <div className="app-root a3d-root">
      <div className="a3d-top">
        <Button size="sm" icon="plus" onClick={newScene}>
          Neu
        </Button>
        <Button size="sm" icon="folderOpen" onClick={(e) => openFileMenu(e, AIR3D_DIR, ['.iair3d'], (p) => void load(p), '.iair3d,application/json')}>
          Öffnen
        </Button>
        <Button size="sm" icon="save" onClick={() => void save(false)} title="Speichern (Strg+S)">
          Speichern
        </Button>
        <Button size="sm" icon="download" onClick={exportMenu}>
          Export
        </Button>
        <span className="a3d-sep" />
        <IconButton icon="undo" label="Rückgängig (Strg+Z)" onClick={undo} disabled={!h.past.length} />
        <IconButton icon="redo" label="Wiederholen" onClick={redo} disabled={!h.future.length} />
        <IconButton icon="target" label="Ansicht zurücksetzen" onClick={resetView} />
        <IconButton icon="trash" label="Szene leeren" onClick={clearAll} disabled={!docRef.current.objects.length} />
        <Toggle checked={snapOn} onChange={setSnapOn} label="Raster (G)" />
        <HandBar compact />
      </div>
      <div className="app-body">
        <div
          ref={stageRef}
          className="a3d-stage"
          data-hand-mode="raw"
          onPointerDownCapture={onPointerDownCapture}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <canvas ref={canvasRef} className="a3d-gl" aria-label="3D-Szene" />
          <div className="a3d-palette a3d-ui glass" role="toolbar" aria-label="Objekte hinzufügen">
            {SHAPES.map((s) => (
              <button key={s.id} type="button" className="a3d-spawn" data-spawn={s.id} onClick={() => spawn(s.id)} title={`${s.label} hinzufügen (mit der Hand: pinchen und herausziehen)`}>
                <ShapeIcon shape={s.id} />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
          <div ref={(el) => void (markers.current[0] = el)} className="airk-marker" hidden />
          <div ref={(el) => void (markers.current[1] = el)} className="airk-marker" hidden />
          {!docRef.current.objects.length && (
            <div className="a3d-empty">
              <b>Hole dir ein Objekt aus der Palette links.</b>
              <span>Hand: pinchen = greifen, Hand drehen = rotieren, Hand vor/zurück = Tiefe, beide Hände pinchen = skalieren. Maus: ziehen = bewegen, Umschalt+ziehen = drehen, Rad über dem Objekt = Tiefe.</span>
            </div>
          )}
        </div>
        <aside className="a3d-insp">
          {selObj ? (
            <div className="a3d-insp-body">
              <div className="a3d-insp-head">
                <input
                  className="ui-input"
                  value={selObj.name}
                  maxLength={60}
                  aria-label="Name"
                  onChange={(e) => patchObj(selObj.id, { name: e.target.value }, false)}
                />
              </div>
              <div className="ui-label">Material</div>
              <div className="a3d-presets">
                {PRESETS.map((p) => (
                  <button key={p.id} type="button" className={`a3d-preset ${selObj.material.preset === p.id ? 'on' : ''}`} data-p={p.id} onClick={() => patchObj(selObj.id, { material: presetMaterial(p.id, selObj.material.color) })}>
                    <span className="a3d-preset-ball" style={{ ['--c' as string]: p.id === 'gold' ? '#ffc85a' : p.id === 'chrom' ? '#dfe6ff' : selObj.material.color }} />
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="ui-field">
                <span className="ui-label">Farbe</span>
                <Swatches value={selObj.material.color} onChange={(c) => patchObj(selObj.id, { material: { ...selObj.material, color: c } })} colors={COLORS} />
              </div>
              <Slider label="Metall" value={selObj.material.metalness} onChange={(v) => patchObj(selObj.id, { material: { ...selObj.material, metalness: v } }, false)} format={(v) => `${Math.round(v * 100)} %`} />
              <Slider label="Rauheit" value={selObj.material.roughness} onChange={(v) => patchObj(selObj.id, { material: { ...selObj.material, roughness: v } }, false)} format={(v) => `${Math.round(v * 100)} %`} />
              <Slider label="Leuchten" value={selObj.material.emissive} min={0} max={3} step={0.05} onChange={(v) => patchObj(selObj.id, { material: { ...selObj.material, emissive: v } }, false)} format={(v) => v.toFixed(2)} />
              <Slider label="Deckkraft" value={selObj.material.opacity} min={0.05} max={1} step={0.01} onChange={(v) => patchObj(selObj.id, { material: { ...selObj.material, opacity: v } }, false)} format={(v) => `${Math.round(v * 100)} %`} />
              <Slider label="Glas (Transmission)" value={selObj.material.transmission} onChange={(v) => patchObj(selObj.id, { material: { ...selObj.material, transmission: v } }, false)} format={(v) => `${Math.round(v * 100)} %`} />
              <Slider label="Größe" value={selObj.scale} min={0.1} max={5} step={0.05} onChange={(v) => patchObj(selObj.id, { scale: clampScale(v) }, false)} format={(v) => `${v.toFixed(2)}x`} />
              <div className="a3d-insp-actions">
                <Button size="sm" icon="copy" onClick={duplicate} title="Duplizieren (Strg+D)">
                  Duplizieren
                </Button>
                <Button size="sm" icon="refresh" onClick={() => patchObj(selObj.id, { quaternion: [0, 0, 0, 1] })}>
                  Drehung zurücksetzen
                </Button>
                <Button size="sm" icon="trash" variant="danger" onClick={remove} title="Löschen (Entf)">
                  Löschen
                </Button>
              </div>
            </div>
          ) : (
            <div className="a3d-insp-body">
              <div className="a3d-insp-title">Szene</div>
              <div className="ui-hint">{docRef.current.objects.length} Objekte. Klicke oder greife ein Objekt, um Material, Farbe und Größe zu ändern.</div>
              <ul className="a3d-objlist">
                {docRef.current.objects.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => setSel(o.id)}>
                      <span className="a3d-dot" style={{ background: o.material.color }} />
                      {o.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function ShapeIcon({ shape }: { shape: Shape }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let d: React.ReactNode;
  switch (shape) {
    case 'cube':
      d = <path {...p} d="M12 3 20 7.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12 4 7.5M12 12v9" />;
      break;
    case 'sphere':
      d = (
        <>
          <circle {...p} cx="12" cy="12" r="8.5" />
          <ellipse {...p} cx="12" cy="12" rx="8.5" ry="3.2" />
        </>
      );
      break;
    case 'cone':
      d = <path {...p} d="M12 3 4.5 18.5a7.5 2.6 0 0 0 15 0zM4.5 18.5a7.5 2.6 0 0 1 15 0" />;
      break;
    case 'cylinder':
      d = (
        <>
          <ellipse {...p} cx="12" cy="6" rx="7" ry="2.6" />
          <path {...p} d="M5 6v12a7 2.6 0 0 0 14 0V6" />
        </>
      );
      break;
    case 'torus':
      d = (
        <>
          <ellipse {...p} cx="12" cy="12" rx="9" ry="5.5" />
          <ellipse {...p} cx="12" cy="11.5" rx="3.6" ry="1.8" />
        </>
      );
      break;
    case 'capsule':
      d = <rect {...p} x="7" y="3" width="10" height="18" rx="5" />;
      break;
    case 'crystal':
      d = <path {...p} d="M12 3 19 9l-7 12L5 9zM5 9h14M12 3 9 9l3 12 3-12z" />;
      break;
  }
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      {d}
    </svg>
  );
}
