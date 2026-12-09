// The 3D viewport: renders the scene document with three.js, keeps the
// three.js objects in sync with the immutable document, handles picking,
// the transform gizmo, modal G/R/S transforms, view presets and the
// navigation gizmo. Edit, sculpt and hand interaction plug in via
// ViewInteraction objects.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { perfTier, QUALITY } from '../../core/hardware';
import { evalProp, setKey } from './animation';
import { curveToPoly, polyToGeometry } from './convert';
import { evalGeoNodes } from './geoNodes';
import { MaterialCache, type ShadingMode } from './materials';
import type { PolyMesh } from './mesh';
import type { SceneDoc, SObject, Vec3 } from './model';
import { evaluateMesh } from './modifiers';
import { buildArmatureVisual, buildSkinnedMesh, type RigVisual } from './rig';
import { particlePositions, simPlaybackApply } from './physics';
import { activeId, bumpLive, commit, getDoc, mapObjects, studio, type StudioState } from './store';
import { textToPoly } from './text3d';

export interface ViewInteraction {
  onPointerDown?(e: PointerEvent): boolean;
  onPointerMove?(e: PointerEvent): boolean;
  onPointerUp?(e: PointerEvent): boolean;
  onKey?(e: KeyboardEvent): boolean;
  sync?(s: StudioState, prev: StudioState | null): void;
  dispose?(): void;
}

export interface Entry {
  id: string;
  simTouched?: boolean;
  obj: SObject;
  node: THREE.Group;
  content: THREE.Object3D | null;
  mesh: THREE.Mesh | null;
  triFace: Int32Array | null;
  geomKey: unknown[];
  matKey: unknown;
  light: THREE.Light | null;
  cam: THREE.PerspectiveCamera | null;
  rig: RigVisual | null;
  points: THREE.Points | null;
}

export type ViewPreset = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

const SEL_COLOR = new THREE.Color('#ffa94d');

/** Object mesh before modifiers (text and curves are generated). */
export function sourceMesh(o: SObject): PolyMesh | null {
  if (o.type === 'mesh') return o.geoNodes ? evalGeoNodes(o.geoNodes, o.mesh ?? null) : (o.mesh ?? null);
  if (o.type === 'text' && o.text) return textToPoly(o.text);
  if (o.type === 'curve' && o.curve) return curveToPoly(o.curve);
  return null;
}

/** Final mesh after modifiers, as rendered and exported. */
export function finalMesh(o: SObject): PolyMesh | null {
  const src = sourceMesh(o);
  return src ? evaluateMesh(o, src) : null;
}

function sameKey(a: unknown[], b: unknown[]) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  readonly overlay = new THREE.Group();
  readonly helpers = new THREE.Group();
  readonly persp: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly orbit: OrbitControls;
  readonly gizmo: TransformControls;
  readonly mats: MaterialCache;
  readonly entries = new Map<string, Entry>();
  interaction: ViewInteraction | null = null;
  readonly raycaster = new THREE.Raycaster();
  onStatus: (text: string | null) => void = () => undefined;
  onPick: (id: string | null, additive: boolean) => void = () => undefined;

  private composer: EffectComposer;
  private outline: OutlinePass;
  private grid: THREE.Group;
  private headlight = new THREE.DirectionalLight(0xffffff, 1.6);
  private solidHemi = new THREE.HemisphereLight(0xdde4ff, 0x30344a, 1.4);
  private ambient = new THREE.AmbientLight(0xffffff, 0.25);
  private envTex: THREE.Texture;
  private needsRender = true;
  private raf = 0;
  private paused = false;
  private disposed = false;
  private lastState: StudioState | null = null;
  private unsub: () => void;
  private ro: ResizeObserver;
  private down: { x: number; y: number; t: number; gizmo: boolean } | null = null;
  private gizmoStart = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>();
  private navCanvas: HTMLCanvasElement;
  private modal: ModalTransform | null = null;
  private continuous = 0;
  private playStart = 0;
  private playFrame0 = 1;

  constructor(readonly container: HTMLElement) {
    const tier = perfTier();
    const q = QUALITY[tier];
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 's3d-canvas';
    this.renderer.domElement.tabIndex = 0;
    RectAreaLightUniformsLib.init();

    this.persp = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
    // Off the axis of the default scene camera (7, 4.5, 7), so its frustum
    // does not sit between the viewer and the cube.
    this.persp.position.set(12, 7.5, 7.5);
    this.ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, -1000, 1000);
    this.camera = this.persp;
    this.scene.add(this.root, this.overlay, this.helpers, this.ambient, this.solidHemi);
    this.camera.add(this.headlight);
    this.headlight.position.set(-2, 3, 4);
    this.scene.add(this.persp);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.grid = this.makeGrid();
    this.scene.add(this.grid);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    this.orbit.target.set(0, 0.8, 0);
    this.orbit.addEventListener('change', () => {
      this.needsRender = true;
      if (this.camera === this.ortho) this.updateOrthoFrustum();
    });

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.9);
    this.scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value;
      if (e.value) this.beginGizmoDrag();
      else this.endGizmoDrag();
    });
    this.gizmo.addEventListener('objectChange', () => this.onGizmoChange());
    this.gizmo.addEventListener('change', () => (this.needsRender = true));

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.outline = new OutlinePass(new THREE.Vector2(1, 1), this.scene, this.camera);
    this.outline.visibleEdgeColor.copy(SEL_COLOR);
    this.outline.hiddenEdgeColor.set('#6b4a2a');
    this.outline.edgeStrength = 4;
    this.outline.edgeThickness = 1;
    this.outline.pulsePeriod = 0;
    this.composer.addPass(this.outline);
    this.composer.addPass(new OutputPass());

    this.mats = new MaterialCache(() => {
      this.needsRender = true;
    });

    this.navCanvas = document.createElement('canvas');
    this.navCanvas.className = 's3d-navgizmo';
    this.navCanvas.width = 220;
    this.navCanvas.height = 220;
    container.appendChild(this.navCanvas);
    this.navCanvas.addEventListener('pointerdown', this.onNavClick);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('contextmenu', this.onContext);
    el.addEventListener('dblclick', () => this.frameSelected());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    this.unsub = studio.subscribe((s) => this.sync(s));
    this.sync(studio.get());
    this.loop();
  }

  // ---------------------------------------------------------------- basics

  get canvas() {
    return this.renderer.domElement;
  }

  requestRender() {
    this.needsRender = true;
  }

  /** Keep rendering every frame while > 0 (hands, sculpt strokes). */
  holdContinuous(on: boolean) {
    this.continuous = Math.max(0, this.continuous + (on ? 1 : -1));
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (!p) this.needsRender = true;
  }

  private makeGrid(): THREE.Group {
    const g = new THREE.Group();
    const grid = new THREE.GridHelper(60, 60, 0x4a5285, 0x262c4d);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    g.add(grid);
    const axis = (from: Vec3, to: Vec3, color: number) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
      const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
      l.position.y = 0.001;
      g.add(l);
    };
    axis([-30, 0, 0], [30, 0, 0], 0xff5c7a);
    axis([0, 0, -30], [0, 0, 30], 0x4f8cff);
    g.renderOrder = -1;
    return g;
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.composer.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrthoFrustum();
    this.needsRender = true;
  }

  private updateOrthoFrustum() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const d = this.ortho.position.distanceTo(this.orbit.target) * 0.45;
    const zoom = this.ortho.zoom || 1;
    this.ortho.left = (-d * w) / h;
    this.ortho.right = (d * w) / h;
    this.ortho.top = d;
    this.ortho.bottom = -d;
    this.ortho.zoom = zoom;
    this.ortho.updateProjectionMatrix();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.paused) return;
    const s = studio.get();
    if (s.playing) this.advancePlayback(s);
    const damping = this.orbit.update();
    if (this.needsRender || damping || this.continuous > 0) {
      this.needsRender = false;
      this.render();
    }
  };

  private advancePlayback(s: StudioState) {
    const now = performance.now();
    if (!this.playStart) {
      this.playStart = now;
      this.playFrame0 = s.frame;
    }
    const a = s.doc.animation;
    const span = Math.max(1, a.end - a.start + 1);
    const elapsed = ((now - this.playStart) / 1000) * a.fps;
    let f = this.playFrame0 + Math.floor(elapsed);
    if (f > a.end) f = a.start + ((f - a.start) % span);
    if (f !== s.frame) studio.set({ frame: f });
  }

  render() {
    const s = studio.get();
    this.helpers.visible = true;
    const useOutline = this.outline.selectedObjects.length > 0;
    if (useOutline) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.drawNav();
    void s;
  }

  // ---------------------------------------------------------------- sync

  private sync(s: StudioState) {
    const prev = this.lastState;
    this.lastState = s;
    if (!prev || prev.doc !== s.doc || prev.shading !== s.shading || prev.mode !== s.mode || prev.selected !== s.selected) this.syncDoc(s, prev);
    if (!prev || prev.frame !== s.frame || prev.doc !== s.doc || prev.simBaked !== s.simBaked) this.applyFrame(s);
    if (!prev || prev.shading !== s.shading || prev.doc.world !== s.doc.world) this.applyShading(s);
    if (!prev || prev.selected !== s.selected || prev.mode !== s.mode || prev.tool !== s.tool || prev.doc !== s.doc) this.syncSelection(s);
    if (!prev || prev.playing !== s.playing) this.playStart = 0;
    this.interaction?.sync?.(s, prev);
    this.needsRender = true;
  }

  private syncDoc(s: StudioState, prev: StudioState | null) {
    const doc = s.doc;
    const seen = new Set<string>();
    const shading = s.shading as ShadingMode;
    const editing = s.mode === 'edit' || s.mode === 'sculpt' ? activeId() : null;
    for (const o of doc.objects) {
      seen.add(o.id);
      let e = this.entries.get(o.id);
      if (!e) {
        const node = new THREE.Group();
        node.userData.objId = o.id;
        e = { id: o.id, obj: o, node, content: null, mesh: null, triFace: null, geomKey: [], matKey: null, light: null, cam: null, rig: null, points: null };
        this.entries.set(o.id, e);
        this.root.add(node);
        this.buildContent(e, o, doc, editing === o.id);
      } else if (e.obj !== o || prev?.mode !== s.mode || prev?.doc.objects !== doc.objects) {
        const key = this.geomKeyOf(o, doc, editing === o.id);
        if (!sameKey(key, e.geomKey)) this.buildContent(e, o, doc, editing === o.id);
      }
      e.obj = o;
      e.node.name = o.name;
      e.node.visible = o.visible;
      e.node.position.set(...o.position);
      e.node.rotation.set(o.rotation[0], o.rotation[1], o.rotation[2], 'XYZ');
      e.node.scale.set(...o.scale);
      // material
      const matDef = o.material ? doc.materials.find((m) => m.id === o.material) : undefined;
      const matKey = `${shading}|${matDef ? doc.materials.indexOf(matDef) : -1}`;
      if (e.mesh && (e.matKey !== matKey || (matDef && (e.mesh.userData.matDef !== matDef)))) {
        e.mesh.material = this.mats.get(matDef, shading);
        e.mesh.userData.matDef = matDef;
        e.matKey = matKey;
      }
      if (e.mesh) {
        e.mesh.castShadow = o.castShadow !== false;
        e.mesh.receiveShadow = o.receiveShadow !== false;
      }
    }
    // remove deleted
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      this.disposeEntry(e);
      e.node.removeFromParent();
      this.entries.delete(id);
    }
    // parenting
    for (const e of this.entries.values()) {
      const parent = e.obj.parent ? this.entries.get(e.obj.parent) : null;
      const target = parent ? parent.node : this.root;
      if (e.node.parent !== target) target.add(e.node);
    }
    this.mats.prune(new Set(doc.materials.map((m) => m.id)));
  }

  private geomKeyOf(o: SObject, doc: SceneDoc, editing: boolean): unknown[] {
    switch (o.type) {
      case 'mesh':
        return [o.mesh, o.modifiers, o.smooth, editing, o.geoNodes, o.skin, o.skin ? doc.objects.find((x) => x.id === o.skin!.armature)?.armature : null];
      case 'text':
        return [o.text, o.modifiers, o.smooth];
      case 'curve':
        return [o.curve, o.modifiers, o.smooth];
      case 'light':
        return [o.light];
      case 'camera':
        return [o.camera, doc.activeCamera === o.id];
      case 'armature':
        return [o.armature];
      case 'particles':
        return [o.particles];
      default:
        return [o.type];
    }
  }

  private disposeEntry(e: Entry) {
    if (e.content) {
      e.content.traverse((x) => {
        const m = x as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (mat && !(Array.isArray(mat)) && m.userData.ownMaterial) mat.dispose();
      });
      e.content.removeFromParent();
    }
    if (e.light && (e.light as THREE.DirectionalLight).shadow?.map) (e.light as THREE.DirectionalLight).shadow.map?.dispose();
    e.content = null;
    e.mesh = null;
    e.light = null;
    e.cam = null;
    e.rig = null;
    e.points = null;
  }

  private buildContent(e: Entry, o: SObject, doc: SceneDoc, editing: boolean) {
    this.disposeEntry(e);
    e.geomKey = this.geomKeyOf(o, doc, editing);
    e.matKey = null;
    const group = new THREE.Group();
    group.userData.objId = o.id;
    e.content = group;
    e.node.add(group);
    const own = (m: THREE.Material) => m;
    switch (o.type) {
      case 'mesh':
      case 'text':
      case 'curve': {
        const src = editing && o.mesh ? o.mesh : sourceMesh(o);
        const mesh = src ? (editing ? src : evaluateMesh(o, src)) : null;
        if (!mesh) break;
        if (o.type === 'mesh' && o.skin && !editing) {
          const arm = doc.objects.find((x) => x.id === o.skin!.armature);
          const sk = arm?.armature ? buildSkinnedMesh(mesh, o.skin, arm.armature) : null;
          if (sk) {
            sk.userData.objId = o.id;
            group.add(sk);
            e.mesh = sk;
            e.triFace = null;
            break;
          }
        }
        const { geo, triFace } = polyToGeometry(mesh, !!o.smooth);
        const m = new THREE.Mesh(geo, this.mats.get(undefined, 'solid'));
        m.userData.objId = o.id;
        group.add(m);
        e.mesh = m;
        e.triFace = triFace;
        break;
      }
      case 'light': {
        const L = o.light!;
        let light: THREE.Light;
        const color = new THREE.Color(L.color);
        switch (L.kind) {
          case 'point': {
            const pl = new THREE.PointLight(color, L.intensity, L.distance, 2);
            pl.castShadow = L.castShadow;
            pl.shadow.mapSize.set(1024, 1024);
            pl.shadow.bias = -0.002;
            light = pl;
            break;
          }
          case 'spot': {
            const sl = new THREE.SpotLight(color, L.intensity, L.distance, L.angle, L.penumbra, 2);
            sl.castShadow = L.castShadow;
            sl.shadow.mapSize.set(1024, 1024);
            sl.shadow.bias = -0.0015;
            sl.target.position.set(0, 0, -1);
            group.add(sl.target);
            light = sl;
            break;
          }
          case 'directional': {
            const dl = new THREE.DirectionalLight(color, L.intensity);
            dl.castShadow = L.castShadow;
            dl.shadow.mapSize.set(2048, 2048);
            dl.shadow.camera.left = -12;
            dl.shadow.camera.right = 12;
            dl.shadow.camera.top = 12;
            dl.shadow.camera.bottom = -12;
            dl.shadow.camera.far = 80;
            dl.shadow.bias = -0.0008;
            dl.target.position.set(0, 0, -1);
            group.add(dl.target);
            light = dl;
            break;
          }
          case 'hemisphere':
            light = new THREE.HemisphereLight(color, new THREE.Color(L.groundColor), L.intensity);
            break;
          case 'area': {
            const al = new THREE.RectAreaLight(color, L.intensity, L.width, L.height);
            light = al;
            break;
          }
        }
        group.add(light);
        e.light = light;
        // helper visual and pick proxy
        const ico = new THREE.Mesh(new THREE.IcosahedronGeometry(0.14, 1), own(new THREE.MeshBasicMaterial({ color: L.color })));
        ico.userData.ownMaterial = true;
        ico.userData.objId = o.id;
        ico.userData.helper = true;
        group.add(ico);
        if (L.kind === 'spot' || L.kind === 'directional' || L.kind === 'area') {
          const len = L.kind === 'directional' ? 1.6 : 1;
          const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -len)]);
          const line = new THREE.Line(geo, own(new THREE.LineDashedMaterial({ color: L.color, dashSize: 0.1, gapSize: 0.06 })));
          line.computeLineDistances();
          line.userData.ownMaterial = true;
          line.userData.helper = true;
          group.add(line);
        }
        if (L.kind === 'area') {
          const plane = new THREE.Mesh(new THREE.PlaneGeometry(L.width, L.height), own(new THREE.MeshBasicMaterial({ color: L.color, side: THREE.DoubleSide, transparent: true, opacity: 0.35 })));
          plane.userData.ownMaterial = true;
          plane.userData.objId = o.id;
          plane.userData.helper = true;
          group.add(plane);
        }
        this.addPickProxy(group, o.id, 0.35);
        break;
      }
      case 'camera': {
        const C = o.camera!;
        const cam = new THREE.PerspectiveCamera(C.fov, 16 / 9, C.near, C.far);
        group.add(cam);
        e.cam = cam;
        const active = doc.activeCamera === o.id;
        const s = 0.5;
        const pts = [
          [0, 0, 0], [-s * 1.6, s * 0.9, -s * 2], [0, 0, 0], [s * 1.6, s * 0.9, -s * 2], [0, 0, 0], [s * 1.6, -s * 0.9, -s * 2], [0, 0, 0], [-s * 1.6, -s * 0.9, -s * 2],
          [-s * 1.6, s * 0.9, -s * 2], [s * 1.6, s * 0.9, -s * 2], [s * 1.6, s * 0.9, -s * 2], [s * 1.6, -s * 0.9, -s * 2], [s * 1.6, -s * 0.9, -s * 2], [-s * 1.6, -s * 0.9, -s * 2], [-s * 1.6, -s * 0.9, -s * 2], [-s * 1.6, s * 0.9, -s * 2],
          [-s * 0.5, s * 1.05, -s * 2], [0, s * 1.5, -s * 2], [0, s * 1.5, -s * 2], [s * 0.5, s * 1.05, -s * 2],
        ].map((p) => new THREE.Vector3(p[0], p[1], p[2]));
        const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), own(new THREE.LineBasicMaterial({ color: active ? 0xffd166 : 0xc8d0ff })));
        lines.userData.ownMaterial = true;
        lines.userData.helper = true;
        group.add(lines);
        const proxy = new THREE.Mesh(new THREE.BoxGeometry(s * 3.2, s * 1.8, s * 2), new THREE.MeshBasicMaterial({ visible: false }));
        proxy.position.z = -s;
        proxy.userData.objId = o.id;
        proxy.userData.ownMaterial = true;
        proxy.userData.helper = true;
        group.add(proxy);
        break;
      }
      case 'empty': {
        const ax = new THREE.AxesHelper(0.7);
        ax.userData.helper = true;
        group.add(ax);
        this.addPickProxy(group, o.id, 0.3);
        break;
      }
      case 'armature': {
        const rig = buildArmatureVisual(o.armature!, studio.get().activeBone);
        rig.root.traverse((x) => (x.userData.objId = o.id));
        group.add(rig.root);
        e.rig = rig;
        break;
      }
      case 'particles': {
        const P = o.particles!;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, P.count) * 3), 3));
        const pts = new THREE.Points(geo, own(new THREE.PointsMaterial({ color: P.color, size: P.size, sizeAttenuation: true, transparent: true, opacity: 0.95, depthWrite: false })));
        pts.userData.ownMaterial = true;
        pts.frustumCulled = false;
        group.add(pts);
        e.points = pts;
        const emitter = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.3, 24), own(new THREE.MeshBasicMaterial({ color: P.color, side: THREE.DoubleSide })));
        emitter.rotation.x = -Math.PI / 2;
        emitter.userData.ownMaterial = true;
        emitter.userData.helper = true;
        group.add(emitter);
        this.addPickProxy(group, o.id, 0.35);
        break;
      }
    }
  }

  /** Rebuild every object's three.js content (after simulations were cleared). */
  forceRebuildAll() {
    const s = studio.get();
    const editing = s.mode === 'edit' || s.mode === 'sculpt' ? activeId() : null;
    for (const e of this.entries.values()) {
      e.simTouched = false;
      this.buildContent(e, e.obj, s.doc, editing === e.id);
      this.refreshMaterial(e, s);
    }
    this.syncSelection(s);
    this.needsRender = true;
  }

  /** Rebuild one object's content (e.g. after an interaction changed it live). */
  rebuildEntry(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    const s = studio.get();
    const editing = s.mode === 'edit' || s.mode === 'sculpt' ? activeId() : null;
    this.buildContent(e, e.obj, s.doc, editing === id);
    this.refreshMaterial(e, s);
    this.syncSelection(s);
    this.needsRender = true;
  }

  refreshMaterial(e: Entry, s: StudioState) {
    if (!e.mesh) return;
    const def = e.obj.material ? s.doc.materials.find((m) => m.id === e.obj.material) : undefined;
    e.mesh.material = this.mats.get(def, s.shading);
    e.mesh.userData.matDef = def;
    e.matKey = `${s.shading}|${def ? s.doc.materials.indexOf(def) : -1}`;
    e.mesh.castShadow = e.obj.castShadow !== false;
    e.mesh.receiveShadow = e.obj.receiveShadow !== false;
  }

  private addPickProxy(group: THREE.Group, id: string, r: number) {
    const proxy = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
    proxy.userData.objId = id;
    proxy.userData.ownMaterial = true;
    proxy.userData.helper = true;
    group.add(proxy);
  }

  /** Apply animation, simulation caches and particles for the current frame. */
  private applyFrame(s: StudioState) {
    const doc = s.doc;
    const f = s.frame;
    for (const e of this.entries.values()) {
      if (this.gizmo.dragging && this.gizmoStart.has(e.id)) continue;
      const o = e.obj;
      const p = evalProp(doc, o.id, 'position', f);
      const r = evalProp(doc, o.id, 'rotation', f);
      const sc = evalProp(doc, o.id, 'scale', f);
      e.node.position.set(...((p ?? o.position) as Vec3));
      const rot = (r ?? o.rotation) as Vec3;
      e.node.rotation.set(rot[0], rot[1], rot[2], 'XYZ');
      e.node.scale.set(...((sc ?? o.scale) as Vec3));
      if (e.points && o.particles) {
        const attr = e.points.geometry.getAttribute('position') as THREE.BufferAttribute;
        const time = (f - doc.animation.start) / doc.animation.fps;
        const n = particlePositions(o.particles, time, attr.array as Float32Array);
        e.points.geometry.setDrawRange(0, n);
        attr.needsUpdate = true;
      }
      if (e.rig && o.armature) {
        const bonesAnim: Record<string, Vec3> = {};
        for (const b of o.armature.bones) {
          const v = evalProp(doc, o.id, `bone:${b.id}`, f);
          if (v) bonesAnim[b.id] = v as Vec3;
        }
        e.rig.pose({ ...o.armature.pose, ...bonesAnim });
      }
    }
    // skinned meshes follow their armature pose
    for (const e of this.entries.values()) {
      const sk = e.mesh as THREE.SkinnedMesh | null;
      if (!sk || !(sk as THREE.SkinnedMesh).isSkinnedMesh || !e.obj.skin) continue;
      const arm = this.entries.get(e.obj.skin.armature);
      if (!arm?.obj.armature) continue;
      const pose: Record<string, Vec3> = { ...arm.obj.armature.pose };
      for (const b of arm.obj.armature.bones) {
        const v = evalProp(doc, arm.obj.id, `bone:${b.id}`, f);
        if (v) pose[b.id] = v as Vec3;
      }
      applySkeletonPose(sk, e.obj.skin.boneIds, pose);
    }
    for (const e of this.entries.values()) {
      if (e.simTouched && !s.simBaked) {
        e.simTouched = false;
        this.buildContent(e, e.obj, doc, false);
        this.refreshMaterial(e, s);
      }
    }
    simPlaybackApply(this, s);
  }

  private applyShading(s: StudioState) {
    const shading = s.shading;
    const rendered = shading === 'rendered';
    const matPrev = shading === 'material';
    const solid = shading === 'solid' || shading === 'wire';
    this.headlight.visible = solid || matPrev;
    this.headlight.intensity = matPrev ? 0.6 : 1.6;
    this.solidHemi.visible = solid;
    this.ambient.visible = rendered;
    this.ambient.intensity = s.doc.world.ambient;
    this.scene.environment = matPrev || (rendered && s.doc.world.environment) ? this.envTex : null;
    this.scene.environmentIntensity = matPrev ? 1 : 0.6;
    this.scene.background = new THREE.Color(rendered || matPrev ? s.doc.world.background : '#14182d');
    for (const e of this.entries.values()) {
      if (e.light) e.light.visible = rendered;
    }
    this.renderer.shadowMap.enabled = rendered && QUALITY[perfTier()].shadows;
    this.grid.visible = s.doc.world.grid && !rendered;
    // rebuild materials for the new shading
    for (const e of this.entries.values()) {
      if (!e.mesh) continue;
      const def = e.obj.material ? s.doc.materials.find((m) => m.id === e.obj.material) : undefined;
      e.mesh.material = this.mats.get(def, shading);
      e.mesh.userData.matDef = def;
      e.matKey = `${shading}|${def ? s.doc.materials.indexOf(def) : -1}`;
    }
    this.scene.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
  }

  private syncSelection(s: StudioState) {
    const sel = new Set(s.selected);
    const objs: THREE.Object3D[] = [];
    if (s.mode === 'object' || s.mode === 'pose') {
      for (const id of sel) {
        const e = this.entries.get(id);
        if (!e?.content) continue;
        if (e.mesh) objs.push(e.mesh);
        else if (e.rig) objs.push(e.rig.root);
        else e.content.traverse((x) => x.userData.helper && (x as THREE.Mesh).isMesh && (x as THREE.Mesh).material && ((x as THREE.Mesh).material as THREE.Material).visible !== false && objs.push(x));
      }
    }
    this.outline.selectedObjects = objs;
    // gizmo
    const aid = activeId();
    const e = aid ? this.entries.get(aid) : null;
    const wantGizmo = s.mode === 'object' && e && (s.tool === 'move' || s.tool === 'rotate' || s.tool === 'scale') && !s.air;
    if (wantGizmo && e) {
      if (this.gizmo.object !== e.node) this.gizmo.attach(e.node);
      this.gizmo.setMode(s.tool === 'move' ? 'translate' : s.tool === 'rotate' ? 'rotate' : 'scale');
      this.gizmo.setSpace(s.tool === 'scale' ? 'local' : 'world');
    } else if (s.mode === 'object' || s.mode === 'sculpt') {
      if (this.gizmo.object) this.gizmo.detach();
    }
    for (const en of this.entries.values()) {
      if (en.rig) en.rig.highlight(s.selected.includes(en.id) ? s.activeBone : null);
    }
  }

  // ---------------------------------------------------------------- gizmo

  private beginGizmoDrag() {
    this.gizmoStart.clear();
    const s = studio.get();
    if (s.mode !== 'object') return;
    for (const id of s.selected) {
      const e = this.entries.get(id);
      if (!e) continue;
      this.gizmoStart.set(id, { p: e.node.position.clone(), q: e.node.quaternion.clone(), s: e.node.scale.clone() });
    }
  }

  private onGizmoChange() {
    const s = studio.get();
    if (s.mode !== 'object') return;
    const aid = activeId();
    const a = aid ? this.entries.get(aid) : null;
    const a0 = aid ? this.gizmoStart.get(aid) : null;
    if (!a || !a0) return;
    // propagate the active object's delta to the other selected objects
    const dp = a.node.position.clone().sub(a0.p);
    const dq = a.node.quaternion.clone().multiply(a0.q.clone().invert());
    const ds = new THREE.Vector3(a.node.scale.x / (a0.s.x || 1), a.node.scale.y / (a0.s.y || 1), a.node.scale.z / (a0.s.z || 1));
    for (const [id, st] of this.gizmoStart) {
      if (id === aid) continue;
      const e = this.entries.get(id);
      if (!e) continue;
      if (this.gizmo.mode === 'translate') e.node.position.copy(st.p).add(dp);
      else if (this.gizmo.mode === 'rotate') {
        const off = st.p.clone().sub(a0.p).applyQuaternion(dq);
        e.node.position.copy(a0.p).add(off);
        e.node.quaternion.copy(dq).multiply(st.q);
      } else e.node.scale.set(st.s.x * ds.x, st.s.y * ds.y, st.s.z * ds.z);
    }
    this.onStatus(this.describeNode(a.node));
    bumpLive();
  }

  private describeNode(n: THREE.Object3D) {
    const f = (x: number) => x.toFixed(2);
    if (this.gizmo.mode === 'rotate') return `Drehung ${f(THREE.MathUtils.radToDeg(n.rotation.x))}° ${f(THREE.MathUtils.radToDeg(n.rotation.y))}° ${f(THREE.MathUtils.radToDeg(n.rotation.z))}°`;
    if (this.gizmo.mode === 'scale') return `Skalierung ${f(n.scale.x)} ${f(n.scale.y)} ${f(n.scale.z)}`;
    return `Position ${f(n.position.x)} ${f(n.position.y)} ${f(n.position.z)}`;
  }

  private endGizmoDrag() {
    this.onStatus(null);
    if (!this.gizmoStart.size) return;
    this.commitNodeTransforms([...this.gizmoStart.keys()], this.gizmo.mode === 'translate' ? 'Verschieben' : this.gizmo.mode === 'rotate' ? 'Drehen' : 'Skalieren');
    this.gizmoStart.clear();
  }

  /** Write three.js node transforms back into the document (with auto-key). */
  commitNodeTransforms(ids: string[], label: string) {
    const s = studio.get();
    const vals = new Map<string, { p: Vec3; r: Vec3; s: Vec3 }>();
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e) continue;
      const n = e.node;
      vals.set(id, { p: [n.position.x, n.position.y, n.position.z], r: [n.rotation.x, n.rotation.y, n.rotation.z], s: [n.scale.x, n.scale.y, n.scale.z] });
    }
    commit((d) => {
      let doc = mapObjects(d, new Set(vals.keys()), (o) => {
        const v = vals.get(o.id)!;
        return { ...o, position: v.p, rotation: v.r, scale: v.s };
      });
      if (s.autoKey) {
        for (const [id, v] of vals) {
          doc = setKey(doc, id, 'position', s.frame, v.p);
          doc = setKey(doc, id, 'rotation', s.frame, v.r);
          doc = setKey(doc, id, 'scale', s.frame, v.s);
        }
      } else {
        // keyed properties keep their animation: update the key at this frame if one exists
        for (const [id, v] of vals) {
          for (const prop of ['position', 'rotation', 'scale'] as const) {
            const t = doc.animation.tracks.find((x) => x.obj === id && x.prop === prop);
            if (t) doc = setKey(doc, id, prop, s.frame, prop === 'position' ? v.p : prop === 'rotation' ? v.r : v.s, t.keys[0]?.interp ?? 'bezier');
          }
        }
      }
      return doc;
    }, label);
  }

  // ---------------------------------------------------------------- picking

  private ndc(e: { clientX: number; clientY: number }): THREE.Vector2 {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** Raycast pickable objects; returns the object id and hit. */
  pickObject(e: { clientX: number; clientY: number }): { id: string; hit: THREE.Intersection } | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    this.raycaster.params.Points = { threshold: 0.1 };
    const hits = this.raycaster.intersectObjects(this.root.children, true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      if (!isVisibleChain(o)) continue;
      while (o && !o.userData.objId) o = o.parent;
      if (o?.userData.objId) return { id: o.userData.objId as string, hit: h };
    }
    return null;
  }

  raycastFrom(e: { clientX: number; clientY: number }, objects: THREE.Object3D[]): THREE.Intersection | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    return this.raycaster.intersectObjects(objects, false)[0] ?? null;
  }

  entry(id: string | null): Entry | undefined {
    return id ? this.entries.get(id) : undefined;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.focus({ preventScroll: true });
    if (this.modal) {
      if (e.button === 2) this.modal.cancel();
      else this.modal.confirm();
      this.modal = null;
      e.preventDefault();
      return;
    }
    if (this.interaction?.onPointerDown?.(e)) {
      this.orbit.enabled = false;
      return;
    }
    this.down = { x: e.clientX, y: e.clientY, t: performance.now(), gizmo: this.gizmo.axis !== null };
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.modal) {
      this.modal.move(e);
      return;
    }
    this.interaction?.onPointerMove?.(e);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.interaction?.onPointerUp?.(e)) {
      this.orbit.enabled = true;
      return;
    }
    this.orbit.enabled = true;
    const d = this.down;
    this.down = null;
    if (!d || d.gizmo || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const s = studio.get();
    if (s.mode !== 'object' && s.mode !== 'pose') return;
    const hit = this.pickObject(e);
    this.onPick(hit?.id ?? null, e.shiftKey || e.ctrlKey || e.metaKey);
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
    if (this.modal) {
      this.modal.cancel();
      this.modal = null;
    }
  };

  /** Keyboard handling for modal transforms; returns true when consumed. */
  handleKey(e: KeyboardEvent): boolean {
    if (this.modal) {
      this.modal.key(e);
      if (this.modal.done) this.modal = null;
      return true;
    }
    return !!this.interaction?.onKey?.(e);
  }

  // ---------------------------------------------------------------- modal G/R/S

  startModal(kind: 'grab' | 'rotate' | 'scale', lastPointer: { x: number; y: number }) {
    const s = studio.get();
    if (this.modal) return;
    if (s.mode === 'object') {
      const ids = s.selected.filter((id) => !hasSelectedAncestor(s.doc, id, s.selected));
      if (!ids.length) return;
      this.modal = new ObjectModal(this, kind, ids, lastPointer);
      this.modal.begin();
    } else if (s.mode === 'edit' && this.interaction && 'modalTargets' in this.interaction) {
      const m = (this.interaction as unknown as { createModal: (k: typeof kind, p: { x: number; y: number }) => ModalTransform | null }).createModal(kind, lastPointer);
      if (m) {
        this.modal = m;
        m.begin();
      }
    }
  }

  endModal(m: ModalTransform) {
    if (this.modal === m) this.modal = null;
  }

  get modalActive() {
    return !!this.modal;
  }

  // ---------------------------------------------------------------- view presets

  setView(p: ViewPreset) {
    const t = this.orbit.target.clone();
    const d = Math.max(4, this.camera.position.distanceTo(t));
    const dir: Record<ViewPreset, Vec3> = { front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001] };
    const v = dir[p];
    this.camera.position.set(t.x + v[0] * d, t.y + v[1] * d, t.z + v[2] * d);
    this.camera.lookAt(t);
    this.orbit.update();
    this.needsRender = true;
  }

  get isOrtho() {
    return this.camera === this.ortho;
  }

  setOrtho(on: boolean) {
    if (on === this.isOrtho) return;
    const from = this.camera;
    const to = on ? this.ortho : this.persp;
    to.position.copy(from.position);
    to.quaternion.copy(from.quaternion);
    from.remove(this.headlight);
    to.add(this.headlight);
    if (on) {
      this.ortho.zoom = 1;
      this.scene.add(this.ortho);
    }
    this.camera = to;
    this.orbit.object = to;
    this.gizmo.camera = to;
    this.outline.renderCamera = to;
    (this.composer.passes[0] as RenderPass).camera = to;
    this.updateOrthoFrustum();
    this.orbit.update();
    this.needsRender = true;
  }

  frameSelected() {
    const s = studio.get();
    const box = new THREE.Box3();
    const ids = s.selected.length ? s.selected : [...this.entries.keys()];
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e?.content) continue;
      e.node.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(e.node, true);
      if (!b.isEmpty()) box.union(b);
    }
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.copy(c);
    this.camera.position.copy(c).add(dir.multiplyScalar(Math.max(1.5, size * 1.3)));
    this.camera.lookAt(c);
    this.orbit.update();
    if (this.isOrtho) this.updateOrthoFrustum();
    this.needsRender = true;
  }

  /** Look through the active scene camera. */
  cameraView(): boolean {
    const doc = getDoc();
    const e = doc.activeCamera ? this.entries.get(doc.activeCamera) : null;
    if (!e?.cam) return false;
    this.setOrtho(false);
    e.node.updateWorldMatrix(true, true);
    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    e.node.getWorldPosition(wp);
    e.node.getWorldQuaternion(wq);
    this.persp.position.copy(wp);
    this.persp.quaternion.copy(wq);
    this.persp.fov = e.obj.camera?.fov ?? 45;
    this.persp.updateProjectionMatrix();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(wq);
    this.orbit.target.copy(wp).add(fwd.multiplyScalar(6));
    this.orbit.update();
    this.needsRender = true;
    return true;
  }

  /** Move the active scene camera to the current view. */
  viewToCamera(): boolean {
    const doc = getDoc();
    const id = doc.activeCamera;
    if (!id) return false;
    const p = this.camera.position;
    const r = this.camera.rotation;
    commit((d) => mapObjects(d, id, (o) => ({ ...o, parent: null, position: [p.x, p.y, p.z], rotation: [r.x, r.y, r.z] })), 'Kamera an Ansicht ausrichten');
    return true;
  }

  // ---------------------------------------------------------------- nav gizmo

  private navAxes: { x: number; y: number; preset: ViewPreset; label: string; color: string; z: number }[] = [];

  private drawNav() {
    const c = this.navCanvas;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const W = c.width;
    ctx.clearRect(0, 0, W, W);
    const cx = W / 2;
    const r = W * 0.34;
    const q = this.camera.quaternion.clone().invert();
    const axes: { v: THREE.Vector3; preset: ViewPreset; label: string; color: string }[] = [
      { v: new THREE.Vector3(1, 0, 0), preset: 'right', label: 'X', color: '#ff5c7a' },
      { v: new THREE.Vector3(0, 1, 0), preset: 'top', label: 'Y', color: '#34d399' },
      { v: new THREE.Vector3(0, 0, 1), preset: 'front', label: 'Z', color: '#4f8cff' },
      { v: new THREE.Vector3(-1, 0, 0), preset: 'left', label: '', color: '#ff5c7a' },
      { v: new THREE.Vector3(0, -1, 0), preset: 'bottom', label: '', color: '#34d399' },
      { v: new THREE.Vector3(0, 0, -1), preset: 'back', label: '', color: '#4f8cff' },
    ];
    this.navAxes = axes
      .map((a) => {
        const p = a.v.clone().applyQuaternion(q);
        return { x: cx + p.x * r, y: cx - p.y * r, z: p.z, preset: a.preset, label: a.label, color: a.color };
      })
      .sort((a, b) => a.z - b.z);
    ctx.fillStyle = 'rgba(20,24,48,0.35)';
    ctx.beginPath();
    ctx.arc(cx, cx, W * 0.47, 0, Math.PI * 2);
    ctx.fill();
    for (const a of this.navAxes) {
      if (a.label) {
        ctx.strokeStyle = a.color;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(cx, cx);
        ctx.lineTo(a.x, a.y);
        ctx.stroke();
      }
      ctx.fillStyle = a.label ? a.color : 'rgba(255,255,255,0.12)';
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.label ? 20 : 15, 0, Math.PI * 2);
      ctx.fill();
      if (!a.label) ctx.stroke();
      if (a.label) {
        ctx.fillStyle = '#0b0e1c';
        ctx.font = '700 22px Inter Variable, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(a.label, a.x, a.y + 1);
      }
    }
  }

  private onNavClick = (e: PointerEvent) => {
    const r = this.navCanvas.getBoundingClientRect();
    const sx = this.navCanvas.width / r.width;
    const x = (e.clientX - r.left) * sx;
    const y = (e.clientY - r.top) * sx;
    let best: ViewPreset | null = null;
    let bd = 28;
    for (const a of [...this.navAxes].reverse()) {
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bd) {
        bd = d;
        best = a.preset;
      }
    }
    if (best) this.setView(best);
  };

  // ---------------------------------------------------------------- misc

  worldToScreen(p: THREE.Vector3): { x: number; y: number; behind: boolean } {
    const v = p.clone().project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, behind: v.z > 1 };
  }

  /** Hide editor-only helpers (grid, icons, gizmo, outlines) for final renders. */
  setHelpersVisible(on: boolean) {
    this.grid.visible = on && getDoc().world.grid;
    this.gizmo.getHelper().visible = on;
    this.overlay.visible = on;
    for (const e of this.entries.values()) {
      e.content?.traverse((x) => {
        if (x.userData.helper) x.visible = on;
      });
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unsub();
    this.ro.disconnect();
    this.interaction?.dispose?.();
    this.gizmo.detach();
    this.gizmo.dispose();
    this.orbit.dispose();
    for (const e of this.entries.values()) this.disposeEntry(e);
    this.entries.clear();
    this.mats.dispose();
    this.envTex.dispose();
    this.composer.dispose();
    this.outline.dispose();
    this.scene.traverse((x) => {
      const m = x as THREE.Mesh;
      m.geometry?.dispose?.();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.navCanvas.remove();
  }
}


function isVisibleChain(o: THREE.Object3D | null): boolean {
  while (o) {
    if (!o.visible) return false;
    o = o.parent;
  }
  return true;
}

function hasSelectedAncestor(doc: SceneDoc, id: string, sel: string[]): boolean {
  let o = doc.objects.find((x) => x.id === id);
  while (o?.parent) {
    if (sel.includes(o.parent)) return true;
    const pid: string = o.parent;
    o = doc.objects.find((x) => x.id === pid);
  }
  return false;
}

export function applySkeletonPose(sk: THREE.SkinnedMesh, boneIds: string[], pose: Record<string, Vec3>) {
  const bones = sk.skeleton.bones;
  boneIds.forEach((id, i) => {
    const b = bones[i];
    if (!b) return;
    const r = pose[id] ?? [0, 0, 0];
    b.rotation.set(r[0], r[1], r[2]);
  });
  sk.skeleton.update();
}

// ---------------------------------------------------------------- modal transforms

export interface ModalTransform {
  done: boolean;
  begin(): void;
  move(e: PointerEvent): void;
  key(e: KeyboardEvent): void;
  confirm(): void;
  cancel(): void;
}

/**
 * Shared modal logic: mouse delta or typed number, optional axis
 * constraint (X/Y/Z), Enter or click confirms, Esc or right click cancels.
 */
export abstract class BaseModal implements ModalTransform {
  done = false;
  axis: 0 | 1 | 2 | null = null;
  typed = '';
  protected start: { x: number; y: number };
  protected cur: { x: number; y: number };
  protected pivotScreen: { x: number; y: number };
  constructor(
    protected view: SceneView,
    protected kind: 'grab' | 'rotate' | 'scale',
    pointer: { x: number; y: number },
    protected pivot: THREE.Vector3,
  ) {
    this.start = { ...pointer };
    this.cur = { ...pointer };
    this.pivotScreen = view.worldToScreen(pivot);
  }

  /** Start after construction (subclass fields are initialised by then). */
  begin() {
    this.view.holdContinuous(true);
    this.update();
  }

  /** Apply the transform described by (delta world, angle, factor). */
  protected abstract apply(t: { delta: THREE.Vector3; angle: number; axisVec: THREE.Vector3 | null; factor: THREE.Vector3 }): void;
  protected abstract commitResult(): void;
  protected abstract restore(): void;

  move(e: PointerEvent) {
    this.cur = { x: e.clientX, y: e.clientY };
    this.update();
  }

  key(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    e.preventDefault();
    if (k === 'escape') return this.cancel();
    if (k === 'enter') return this.confirm();
    if (k === 'x' || k === 'y' || k === 'z') {
      const a = k === 'x' ? 0 : k === 'y' ? 1 : 2;
      this.axis = this.axis === a ? null : a;
    } else if (/^[0-9.]$/.test(k) || (k === '-' && !this.typed)) this.typed += k;
    else if (k === ',') this.typed += '.';
    else if (k === 'backspace') this.typed = this.typed.slice(0, -1);
    this.update();
  }

  private update() {
    const cam = this.view.camera;
    const typed = this.typed && this.typed !== '-' && this.typed !== '.' ? Number(this.typed) : null;
    const axisVec = this.axis === null ? null : new THREE.Vector3(this.axis === 0 ? 1 : 0, this.axis === 1 ? 1 : 0, this.axis === 2 ? 1 : 0);
    const delta = new THREE.Vector3();
    let angle = 0;
    const factor = new THREE.Vector3(1, 1, 1);
    const axName = this.axis === null ? '' : ` ${'XYZ'[this.axis]}`;
    if (this.kind === 'grab') {
      if (typed !== null && axisVec) delta.copy(axisVec).multiplyScalar(typed);
      else {
        // mouse delta projected onto the view plane through the pivot
        const dist = cam.position.distanceTo(this.pivot);
        const r = this.view.canvas.getBoundingClientRect();
        const fov = (cam as THREE.PerspectiveCamera).isPerspectiveCamera ? THREE.MathUtils.degToRad((cam as THREE.PerspectiveCamera).fov) : 0;
        const unitsPerPx = fov ? (2 * dist * Math.tan(fov / 2)) / r.height : ((cam as THREE.OrthographicCamera).top - (cam as THREE.OrthographicCamera).bottom) / ((cam as THREE.OrthographicCamera).zoom * r.height);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
        delta.addScaledVector(right, (this.cur.x - this.start.x) * unitsPerPx).addScaledVector(up, -(this.cur.y - this.start.y) * unitsPerPx);
        if (axisVec) delta.copy(axisVec.clone().multiplyScalar(delta.dot(axisVec)));
      }
      this.view.onStatus(`Verschieben${axName}: ${delta.x.toFixed(3)}, ${delta.y.toFixed(3)}, ${delta.z.toFixed(3)}${this.typed ? `  [${this.typed}]` : ''}  (X/Y/Z Achse, Zahl tippen, Enter bestätigt, Esc bricht ab)`);
    } else if (this.kind === 'rotate') {
      if (typed !== null) angle = THREE.MathUtils.degToRad(typed);
      else {
        const a0 = Math.atan2(this.start.y - this.pivotScreen.y, this.start.x - this.pivotScreen.x);
        const a1 = Math.atan2(this.cur.y - this.pivotScreen.y, this.cur.x - this.pivotScreen.x);
        angle = -(a1 - a0);
      }
      this.view.onStatus(`Drehen${axName}: ${THREE.MathUtils.radToDeg(angle).toFixed(1)}°${this.typed ? `  [${this.typed}]` : ''}  (X/Y/Z Achse, Zahl tippen, Enter bestätigt, Esc bricht ab)`);
    } else {
      let f: number;
      if (typed !== null) f = typed;
      else {
        const d0 = Math.hypot(this.start.x - this.pivotScreen.x, this.start.y - this.pivotScreen.y) || 1;
        const d1 = Math.hypot(this.cur.x - this.pivotScreen.x, this.cur.y - this.pivotScreen.y);
        f = d1 / d0;
      }
      if (axisVec) factor.set(this.axis === 0 ? f : 1, this.axis === 1 ? f : 1, this.axis === 2 ? f : 1);
      else factor.set(f, f, f);
      this.view.onStatus(`Skalieren${axName}: ${f.toFixed(3)}${this.typed ? `  [${this.typed}]` : ''}  (X/Y/Z Achse, Zahl tippen, Enter bestätigt, Esc bricht ab)`);
    }
    const viewAxis = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    this.apply({ delta, angle, axisVec: this.kind === 'rotate' ? (axisVec ?? viewAxis) : axisVec, factor });
    this.view.requestRender();
  }

  confirm() {
    if (this.done) return;
    this.done = true;
    this.view.holdContinuous(false);
    this.view.endModal(this);
    this.view.onStatus(null);
    this.commitResult();
  }

  cancel() {
    if (this.done) return;
    this.done = true;
    this.view.holdContinuous(false);
    this.view.endModal(this);
    this.view.onStatus(null);
    this.restore();
    this.view.requestRender();
  }
}

class ObjectModal extends BaseModal {
  private startT = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; world: THREE.Vector3 }>();
  constructor(
    view: SceneView,
    kind: 'grab' | 'rotate' | 'scale',
    private ids: string[],
    pointer: { x: number; y: number },
  ) {
    const center = new THREE.Vector3();
    let n = 0;
    for (const id of ids) {
      const e = view.entry(id);
      if (!e) continue;
      center.add(e.node.getWorldPosition(new THREE.Vector3()));
      n++;
    }
    center.multiplyScalar(1 / Math.max(1, n));
    super(view, kind, pointer, center);
  }

  protected apply(t: { delta: THREE.Vector3; angle: number; axisVec: THREE.Vector3 | null; factor: THREE.Vector3 }) {
    if (!this.startT.size) {
      for (const id of this.ids) {
        const e = this.view.entry(id);
        if (e) this.startT.set(id, { p: e.node.position.clone(), q: e.node.quaternion.clone(), s: e.node.scale.clone(), world: e.node.getWorldPosition(new THREE.Vector3()) });
      }
    }
    for (const [id, st] of this.startT) {
      const e = this.view.entry(id);
      if (!e) continue;
      const parentInv = e.node.parent ? e.node.parent.matrixWorld.clone().invert() : new THREE.Matrix4();
      if (this.kind === 'grab') {
        const w = st.world.clone().add(t.delta).applyMatrix4(parentInv);
        e.node.position.copy(w);
      } else if (this.kind === 'rotate' && t.axisVec) {
        const q = new THREE.Quaternion().setFromAxisAngle(t.axisVec.clone().normalize(), t.angle);
        const off = st.world.clone().sub(this.pivot).applyQuaternion(q);
        e.node.position.copy(this.pivot.clone().add(off).applyMatrix4(parentInv));
        e.node.quaternion.copy(q).multiply(st.q);
      } else if (this.kind === 'scale') {
        e.node.scale.set(st.s.x * t.factor.x, st.s.y * t.factor.y, st.s.z * t.factor.z);
        const off = st.world.clone().sub(this.pivot).multiply(t.factor);
        e.node.position.copy(this.pivot.clone().add(off).applyMatrix4(parentInv));
      }
    }
  }

  protected commitResult() {
    this.view.commitNodeTransforms(this.ids, this.kind === 'grab' ? 'Verschieben' : this.kind === 'rotate' ? 'Drehen' : 'Skalieren');
  }

  protected restore() {
    for (const [id, st] of this.startT) {
      const e = this.view.entry(id);
      if (!e) continue;
      e.node.position.copy(st.p);
      e.node.quaternion.copy(st.q);
      e.node.scale.copy(st.s);
    }
  }
}
