// Viewport interactions that plug into SceneView: mesh edit mode (vertex,
// edge and face selection, box select, knife, modal G/R/S on components),
// sculpting brushes and bone picking in pose mode.
import * as THREE from 'three';
import { polyToGeometry } from './convert';
import { edgeKey, vertexNeighbors, vertexNormals, type PolyMesh, type V3 } from './mesh';
import { knifeCut } from './meshEdit';
import { activeId, activeObject, setActiveMesh, studio, type StudioState } from './store';
import { BaseModal, type Entry, type ModalTransform, type SceneView, type ViewInteraction } from './view';

const SEL = new THREE.Color('#ffa94d');
const VERT = new THREE.Color('#1b1f33');
const EDGE = new THREE.Color('#0d1020');

function activeEntry(view: SceneView): Entry | undefined {
  return view.entry(activeId());
}

/** Clone the entry's material with polygon offset so overlay lines win the depth test. */
class OffsetMaterials {
  private map = new Map<THREE.Material, THREE.Material>();
  apply(e: Entry | undefined) {
    if (!e?.mesh) return;
    const cur = e.mesh.material as THREE.Material;
    if ([...this.map.values()].includes(cur)) return;
    let m = this.map.get(cur);
    if (!m) {
      m = cur.clone();
      m.polygonOffset = true;
      m.polygonOffsetFactor = 1;
      m.polygonOffsetUnits = 1;
      this.map.set(cur, m);
    }
    e.mesh.material = m;
  }
  dispose() {
    for (const m of this.map.values()) m.dispose();
    this.map.clear();
  }
}

// ---------------------------------------------------------------- edit mode

export class EditInteraction implements ViewInteraction {
  /** Marker for SceneView.startModal: this interaction provides component modals. */
  readonly modalTargets = true;
  private group = new THREE.Group();
  private points: THREE.Points;
  private lines: THREE.LineSegments;
  private faces: THREE.Mesh;
  private knifeMark: THREE.Mesh;
  private offset = new OffsetMaterials();
  private down: { x: number; y: number; box: boolean } | null = null;
  private boxEl: HTMLDivElement;
  private knifeFirst: [number, number, number] | null = null;
  /** Mesh shown while a modal transform runs (not yet committed). */
  preview: PolyMesh | null = null;
  private builtFor: unknown = null;

  constructor(private view: SceneView) {
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, depthTest: true }));
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
    this.faces = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: SEL, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    this.knifeMark = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshBasicMaterial({ color: 0x22d3ee, depthTest: false }));
    this.knifeMark.visible = false;
    this.knifeMark.renderOrder = 20;
    for (const x of [this.points, this.lines, this.faces]) x.frustumCulled = false;
    this.group.add(this.faces, this.lines, this.points, this.knifeMark);
    this.group.userData.helper = true;
    this.boxEl = document.createElement('div');
    this.boxEl.className = 's3d-boxsel';
    this.boxEl.hidden = true;
    view.container.appendChild(this.boxEl);
    this.sync(studio.get());
  }

  private mesh(): PolyMesh | null {
    return this.preview ?? activeObject()?.mesh ?? null;
  }

  /** Rebuild overlay geometry for the mesh and selection. */
  rebuild() {
    const e = activeEntry(this.view);
    const m = this.mesh();
    if (!e || !m) {
      this.group.removeFromParent();
      return;
    }
    if (this.group.parent !== e.node) e.node.add(this.group);
    const s = studio.get();
    const sel = new Set(s.editVerts);
    const n = m.v.length / 3;
    const pos = new Float32Array(m.v);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) (sel.has(i) ? SEL : VERT).toArray(col, i * 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.points.geometry.dispose();
    this.points.geometry = pg;
    this.points.visible = s.selectMode === 'vert';
    // edges
    const seen = new Set<string>();
    const lp: number[] = [];
    const lc: number[] = [];
    for (const face of m.f) {
      for (let k = 0; k < face.length; k++) {
        const a = face[k];
        const b = face[(k + 1) % face.length];
        const key = edgeKey(a, b);
        if (seen.has(key)) continue;
        seen.add(key);
        lp.push(m.v[a * 3], m.v[a * 3 + 1], m.v[a * 3 + 2], m.v[b * 3], m.v[b * 3 + 1], m.v[b * 3 + 2]);
        const c = sel.has(a) && sel.has(b) ? SEL : EDGE;
        lc.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
    this.lines.geometry.dispose();
    this.lines.geometry = lg;
    // selected faces
    const fsel: number[][] = m.f.filter((face) => face.every((i) => sel.has(i)));
    const { geo } = polyToGeometry({ v: m.v, f: fsel }, false);
    this.faces.geometry.dispose();
    this.faces.geometry = geo;
    this.view.requestRender();
  }

  /** Show a mesh preview while a modal transform runs. */
  showPreview(m: PolyMesh | null) {
    this.preview = m;
    const e = activeEntry(this.view);
    const src = m ?? activeObject()?.mesh;
    if (e?.mesh && src) {
      const { geo, triFace } = polyToGeometry(src, false);
      e.mesh.geometry.dispose();
      e.mesh.geometry = geo;
      e.triFace = triFace;
    }
    this.rebuild();
  }

  sync(s: StudioState, prev?: StudioState | null) {
    const o = activeObject();
    const key = [o?.mesh, s.editVerts, s.selectMode, s.shading];
    this.offset.apply(activeEntry(this.view));
    if (prev && Array.isArray(this.builtFor) && key.every((k, i) => k === (this.builtFor as unknown[])[i])) return;
    this.builtFor = key;
    this.rebuild();
  }

  // -------------------------------------------------------------- picking

  private localToScreen(e: Entry, m: PolyMesh): { x: Float32Array; y: Float32Array; z: Float32Array } {
    const n = m.v.length / 3;
    const xs = new Float32Array(n);
    const ys = new Float32Array(n);
    const zs = new Float32Array(n);
    const cam = this.view.camera;
    e.node.updateWorldMatrix(true, false);
    const mvp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(e.node.matrixWorld);
    const r = this.view.canvas.getBoundingClientRect();
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]).applyMatrix4(mvp);
      xs[i] = r.left + ((v.x + 1) / 2) * r.width;
      ys[i] = r.top + ((1 - v.y) / 2) * r.height;
      zs[i] = v.z;
    }
    return { x: xs, y: ys, z: zs };
  }

  /** Is a local-space point hidden behind the mesh surface? */
  private occluded(e: Entry, p: V3): boolean {
    if (!e.mesh) return false;
    const w = new THREE.Vector3(...p).applyMatrix4(e.node.matrixWorld);
    const cam = this.view.camera;
    const origin = (cam as THREE.PerspectiveCamera).isPerspectiveCamera ? cam.position.clone() : w.clone().add(new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion).multiplyScalar(500));
    const dir = w.clone().sub(origin);
    const dist = dir.length();
    this.view.raycaster.set(origin, dir.normalize());
    const hit = this.view.raycaster.intersectObject(e.mesh, false)[0];
    return !!hit && hit.distance < dist - Math.max(0.002, dist * 0.002);
  }

  private pick(ev: PointerEvent): number[] | null {
    const e = activeEntry(this.view);
    const m = this.mesh();
    if (!e || !m) return null;
    const mode = studio.get().selectMode;
    if (mode === 'face') {
      const hit = e.mesh ? this.view.raycastFrom(ev, [e.mesh]) : null;
      if (!hit || hit.faceIndex == null || !e.triFace) return null;
      const fi = e.triFace[hit.faceIndex];
      return m.f[fi] ? [...m.f[fi]] : null;
    }
    const scr = this.localToScreen(e, m);
    if (mode === 'vert') {
      let best = -1;
      let bestD = 14;
      let bestZ = Infinity;
      for (let i = 0; i < scr.x.length; i++) {
        const d = Math.hypot(scr.x[i] - ev.clientX, scr.y[i] - ev.clientY);
        if (d > 14 || scr.z[i] > 1) continue;
        const p: V3 = [m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]];
        if (this.occluded(e, p)) continue;
        if (d < bestD - 2 || (Math.abs(d - bestD) <= 2 && scr.z[i] < bestZ)) {
          best = i;
          bestD = d;
          bestZ = scr.z[i];
        }
      }
      return best >= 0 ? [best] : null;
    }
    // edges: nearest projected segment
    let best: [number, number] | null = null;
    let bestD = 10;
    const seen = new Set<string>();
    for (const face of m.f) {
      for (let k = 0; k < face.length; k++) {
        const a = face[k];
        const b = face[(k + 1) % face.length];
        const key = edgeKey(a, b);
        if (seen.has(key)) continue;
        seen.add(key);
        if (scr.z[a] > 1 || scr.z[b] > 1) continue;
        const d = segDist(ev.clientX, ev.clientY, scr.x[a], scr.y[a], scr.x[b], scr.y[b]);
        if (d >= bestD) continue;
        const mid: V3 = [(m.v[a * 3] + m.v[b * 3]) / 2, (m.v[a * 3 + 1] + m.v[b * 3 + 1]) / 2, (m.v[a * 3 + 2] + m.v[b * 3 + 2]) / 2];
        if (this.occluded(e, mid)) continue;
        best = [a, b];
        bestD = d;
      }
    }
    return best;
  }

  private applyPick(ids: number[] | null, ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    const cur = studio.get().editVerts;
    if (!ids) {
      if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey) studio.set({ editVerts: [] });
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const rm = new Set(ids);
      studio.set({ editVerts: cur.filter((i) => !rm.has(i)) });
    } else if (ev.shiftKey) {
      const all = ids.every((i) => cur.includes(i));
      studio.set({ editVerts: all ? cur.filter((i) => !ids.includes(i)) : [...new Set([...cur, ...ids])] });
    } else studio.set({ editVerts: ids });
  }

  // -------------------------------------------------------------- knife

  private knifeEdge(ev: PointerEvent): [number, number, number] | null {
    const e = activeEntry(this.view);
    const m = this.mesh();
    if (!e?.mesh || !m || !e.triFace) return null;
    const hit = this.view.raycastFrom(ev, [e.mesh]);
    if (!hit || hit.faceIndex == null) return null;
    const face = m.f[e.triFace[hit.faceIndex]];
    if (!face) return null;
    const p = e.node.worldToLocal(hit.point.clone());
    let best: [number, number, number] | null = null;
    let bestD = Infinity;
    for (let k = 0; k < face.length; k++) {
      const a = face[k];
      const b = face[(k + 1) % face.length];
      const A = new THREE.Vector3(m.v[a * 3], m.v[a * 3 + 1], m.v[a * 3 + 2]);
      const B = new THREE.Vector3(m.v[b * 3], m.v[b * 3 + 1], m.v[b * 3 + 2]);
      const ab = B.clone().sub(A);
      const t = Math.min(0.95, Math.max(0.05, p.clone().sub(A).dot(ab) / Math.max(1e-9, ab.lengthSq())));
      const d = A.clone().addScaledVector(ab, t).distanceTo(p);
      if (d < bestD) {
        bestD = d;
        best = [a, b, t];
      }
    }
    return best;
  }

  private knifeClick(ev: PointerEvent) {
    const edge = this.knifeEdge(ev);
    const m = this.mesh();
    if (!edge || !m) {
      this.view.onStatus('Messer: Klicke auf eine Fläche nahe einer Kante.');
      return;
    }
    if (!this.knifeFirst) {
      this.knifeFirst = edge;
      const [a, b, t] = edge;
      this.knifeMark.position.set(m.v[a * 3] + (m.v[b * 3] - m.v[a * 3]) * t, m.v[a * 3 + 1] + (m.v[b * 3 + 1] - m.v[a * 3 + 1]) * t, m.v[a * 3 + 2] + (m.v[b * 3 + 2] - m.v[a * 3 + 2]) * t);
      this.knifeMark.visible = true;
      this.view.onStatus('Messer: Klicke eine zweite Kante derselben Fläche an (Esc bricht ab).');
      this.view.requestRender();
      return;
    }
    const res = knifeCut(m, this.knifeFirst, edge);
    this.knifeFirst = null;
    this.knifeMark.visible = false;
    if (!res) {
      this.view.onStatus('Messer: Beide Punkte müssen auf Kanten derselben Fläche liegen.');
      return;
    }
    this.view.onStatus(null);
    setActiveMesh(res.mesh, 'Messer', res.sel);
  }

  // -------------------------------------------------------------- events

  onPointerDown(ev: PointerEvent): boolean {
    if (ev.button !== 0) return false;
    const tool = studio.get().tool;
    if (tool === 'knife') {
      this.knifeClick(ev);
      return true;
    }
    const box = tool === 'select';
    this.down = { x: ev.clientX, y: ev.clientY, box };
    return box;
  }

  onPointerMove(ev: PointerEvent): boolean {
    const d = this.down;
    if (!d?.box) return false;
    const r = this.view.container.getBoundingClientRect();
    const x0 = Math.min(d.x, ev.clientX) - r.left;
    const y0 = Math.min(d.y, ev.clientY) - r.top;
    Object.assign(this.boxEl.style, { left: `${x0}px`, top: `${y0}px`, width: `${Math.abs(ev.clientX - d.x)}px`, height: `${Math.abs(ev.clientY - d.y)}px` });
    this.boxEl.hidden = Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4;
    return true;
  }

  onPointerUp(ev: PointerEvent): boolean {
    const d = this.down;
    this.down = null;
    this.boxEl.hidden = true;
    if (!d || ev.button !== 0) return false;
    const moved = Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4;
    if (d.box && moved) {
      const e = activeEntry(this.view);
      const m = this.mesh();
      if (e && m) {
        const scr = this.localToScreen(e, m);
        const x0 = Math.min(d.x, ev.clientX);
        const x1 = Math.max(d.x, ev.clientX);
        const y0 = Math.min(d.y, ev.clientY);
        const y1 = Math.max(d.y, ev.clientY);
        const inside: number[] = [];
        for (let i = 0; i < scr.x.length; i++) if (scr.z[i] <= 1 && scr.x[i] >= x0 && scr.x[i] <= x1 && scr.y[i] >= y0 && scr.y[i] <= y1) inside.push(i);
        const cur = studio.get().editVerts;
        if (ev.ctrlKey || ev.metaKey) studio.set({ editVerts: cur.filter((i) => !inside.includes(i)) });
        else if (ev.shiftKey) studio.set({ editVerts: [...new Set([...cur, ...inside])] });
        else studio.set({ editVerts: inside });
      }
      return true;
    }
    if (!moved) this.applyPick(this.pick(ev), ev);
    return d.box;
  }

  onKey(ev: KeyboardEvent): boolean {
    if (ev.key === 'Escape' && this.knifeFirst) {
      this.knifeFirst = null;
      this.knifeMark.visible = false;
      this.view.onStatus(null);
      this.view.requestRender();
      return true;
    }
    return false;
  }

  /** Modal G/R/S on the selected vertices (called by SceneView.startModal). */
  createModal(kind: 'grab' | 'rotate' | 'scale', pointer: { x: number; y: number }): ModalTransform | null {
    const e = activeEntry(this.view);
    const m = activeObject()?.mesh;
    const sel = studio.get().editVerts;
    if (!e || !m || !sel.length) return null;
    return new VertexModal(this.view, this, e, m, sel, kind, pointer);
  }

  dispose() {
    this.group.removeFromParent();
    for (const x of [this.points, this.lines, this.faces, this.knifeMark]) {
      x.geometry.dispose();
      (x.material as THREE.Material).dispose();
    }
    this.offset.dispose();
    this.boxEl.remove();
    // restore the shared material on the entry
    this.view.rebuildEntry(activeId() ?? '');
  }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

class VertexModal extends BaseModal {
  private startW: THREE.Vector3[];
  private inv: THREE.Matrix4;
  private work: number[];
  constructor(
    view: SceneView,
    private edit: EditInteraction,
    private e: Entry,
    private base: PolyMesh,
    private sel: number[],
    kind: 'grab' | 'rotate' | 'scale',
    pointer: { x: number; y: number },
  ) {
    e.node.updateWorldMatrix(true, false);
    const mw = e.node.matrixWorld.clone();
    const startW = sel.map((i) => new THREE.Vector3(base.v[i * 3], base.v[i * 3 + 1], base.v[i * 3 + 2]).applyMatrix4(mw));
    const c = new THREE.Vector3();
    for (const p of startW) c.add(p);
    c.multiplyScalar(1 / Math.max(1, startW.length));
    super(view, kind, pointer, c);
    this.startW = startW;
    this.inv = mw.invert();
    this.work = base.v.slice();
  }

  protected apply(t: { delta: THREE.Vector3; angle: number; axisVec: THREE.Vector3 | null; factor: THREE.Vector3 }) {
    if (!this.startW) return;
    const q = this.kind === 'rotate' && t.axisVec ? new THREE.Quaternion().setFromAxisAngle(t.axisVec.clone().normalize(), t.angle) : null;
    const p = new THREE.Vector3();
    this.sel.forEach((vi, k) => {
      p.copy(this.startW[k]);
      if (this.kind === 'grab') p.add(t.delta);
      else if (q) p.sub(this.pivot).applyQuaternion(q).add(this.pivot);
      else if (this.kind === 'scale') p.sub(this.pivot).multiply(t.factor).add(this.pivot);
      p.applyMatrix4(this.inv);
      this.work[vi * 3] = p.x;
      this.work[vi * 3 + 1] = p.y;
      this.work[vi * 3 + 2] = p.z;
    });
    this.edit.showPreview({ v: this.work.slice(), f: this.base.f, uv: this.base.uv });
  }

  protected commitResult() {
    this.edit.preview = null;
    setActiveMesh({ v: this.work.slice(), f: this.base.f, uv: this.base.uv }, this.kind === 'grab' ? 'Verschieben' : this.kind === 'rotate' ? 'Drehen' : 'Skalieren');
  }

  protected restore() {
    this.edit.showPreview(null);
    void this.e;
  }
}

// ---------------------------------------------------------------- sculpt mode

const FALLOFF = {
  smooth: (x: number) => (1 - x * x) * (1 - x * x),
  linear: (x: number) => 1 - x,
  sharp: (x: number) => (1 - x) * (1 - x) * (1 - x),
};

export class SculptInteraction implements ViewInteraction {
  private ring: THREE.Mesh;
  private stroke: {
    e: Entry;
    base: PolyMesh;
    pos: number[];
    normals: Float32Array;
    nb: number[][];
    cornerVert: Int32Array;
    last: THREE.Vector3 | null;
    grab: { start: { x: number; y: number }; verts: number[]; w: number[]; p0: number[]; plane: THREE.Plane } | null;
  } | null = null;
  private nbCache = new WeakMap<PolyMesh, number[][]>();

  constructor(private view: SceneView) {
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }));
    this.ring.renderOrder = 30;
    this.ring.visible = false;
    this.ring.userData.helper = true;
    view.overlay.add(this.ring);
  }

  private hit(ev: { clientX: number; clientY: number }): { e: Entry; point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const e = activeEntry(this.view);
    if (!e?.mesh) return null;
    const h = this.view.raycastFrom(ev, [e.mesh]);
    if (!h || !h.face) return null;
    const n = h.face.normal.clone().transformDirection(e.mesh.matrixWorld);
    return { e, point: h.point.clone(), normal: n };
  }

  /** Brush radius in the object's local space (the setting is in world units). */
  private localRadius(e: Entry): number {
    const sc = e.node.getWorldScale(new THREE.Vector3());
    const avg = (Math.abs(sc.x) + Math.abs(sc.y) + Math.abs(sc.z)) / 3 || 1;
    return studio.get().sculpt.radius / avg;
  }

  private showRing(h: { point: THREE.Vector3; normal: THREE.Vector3; e: Entry } | null) {
    if (!h) {
      if (this.ring.visible) {
        this.ring.visible = false;
        this.view.requestRender();
      }
      return;
    }
    const r = studio.get().sculpt.radius;
    this.ring.visible = true;
    this.ring.position.copy(h.point).addScaledVector(h.normal, 0.002);
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), h.normal);
    this.ring.scale.setScalar(r);
    const inv = studio.get().sculpt.invert;
    (this.ring.material as THREE.MeshBasicMaterial).color.set(inv ? 0x7fb2ff : 0xffffff);
    this.view.requestRender();
  }

  onPointerDown(ev: PointerEvent): boolean {
    if (ev.button !== 0) return false;
    const h = this.hit(ev);
    if (!h) return false;
    const base = h.e.obj.mesh;
    if (!base) return false;
    let nb = this.nbCache.get(base);
    if (!nb) {
      nb = vertexNeighbors(base);
      this.nbCache.set(base, nb);
    }
    const built = polyToGeometry(base, !!h.e.obj.smooth);
    if (h.e.mesh) {
      h.e.mesh.geometry.dispose();
      h.e.mesh.geometry = built.geo;
      h.e.triFace = built.triFace;
    }
    this.stroke = { e: h.e, base, pos: base.v.slice(), normals: vertexNormals(base), nb, cornerVert: built.cornerVert, last: null, grab: null };
    this.view.holdContinuous(true);
    const s = studio.get().sculpt;
    if (s.brush === 'grab') {
      const local = h.e.node.worldToLocal(h.point.clone());
      const r = this.localRadius(h.e);
      const verts: number[] = [];
      const w: number[] = [];
      for (let i = 0; i < base.v.length / 3; i++) {
        const d = Math.hypot(base.v[i * 3] - local.x, base.v[i * 3 + 1] - local.y, base.v[i * 3 + 2] - local.z);
        if (d < r) {
          verts.push(i);
          w.push(FALLOFF[s.falloff](d / r));
        }
      }
      const camDir = new THREE.Vector3();
      this.view.camera.getWorldDirection(camDir);
      this.stroke.grab = { start: { x: ev.clientX, y: ev.clientY }, verts, w, p0: base.v.slice(), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, h.point) };
    } else this.dab(h.point);
    return true;
  }

  onPointerMove(ev: PointerEvent): boolean {
    const st = this.stroke;
    if (!st) {
      this.showRing(this.hit(ev));
      return false;
    }
    if (st.grab) {
      this.grabMove(ev);
      return true;
    }
    const h = this.hit(ev);
    this.showRing(h);
    if (!h) return true;
    const r = studio.get().sculpt.radius;
    if (!st.last || st.last.distanceTo(h.point) > r * 0.12) this.dab(h.point);
    return true;
  }

  onPointerUp(): boolean {
    const st = this.stroke;
    if (!st) return false;
    this.stroke = null;
    this.view.holdContinuous(false);
    const brush = studio.get().sculpt.brush;
    const label: Record<string, string> = { draw: 'Zeichnen', smooth: 'Glätten', inflate: 'Aufblasen', grab: 'Greifen', flatten: 'Abflachen', pinch: 'Kneifen' };
    setActiveMesh({ v: st.pos, f: st.base.f, uv: st.base.uv }, `Sculpten: ${label[brush] ?? brush}`);
    return true;
  }

  private grabMove(ev: PointerEvent) {
    const st = this.stroke!;
    const g = st.grab!;
    this.view.raycaster.setFromCamera(this.ndc(ev), this.view.camera);
    const p1 = new THREE.Vector3();
    const p0 = new THREE.Vector3();
    if (!this.view.raycaster.ray.intersectPlane(g.plane, p1)) return;
    this.view.raycaster.setFromCamera(this.ndc(g.start), this.view.camera);
    if (!this.view.raycaster.ray.intersectPlane(g.plane, p0)) return;
    const inv = st.e.node.matrixWorld.clone().invert();
    const d = p1.applyMatrix4(inv).sub(p0.applyMatrix4(inv));
    const strength = studio.get().sculpt.strength * 2;
    g.verts.forEach((vi, k) => {
      const f = Math.min(1, g.w[k] * strength);
      st.pos[vi * 3] = g.p0[vi * 3] + d.x * f;
      st.pos[vi * 3 + 1] = g.p0[vi * 3 + 1] + d.y * f;
      st.pos[vi * 3 + 2] = g.p0[vi * 3 + 2] + d.z * f;
    });
    this.updateGeometry();
  }

  private ndc(e: { clientX?: number; clientY?: number; x?: number; y?: number }): THREE.Vector2 {
    const r = this.view.canvas.getBoundingClientRect();
    const cx = e.clientX ?? e.x ?? 0;
    const cy = e.clientY ?? e.y ?? 0;
    return new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  }

  /** Apply one brush dab at a world point (plus its X mirror with symmetry). */
  private dab(world: THREE.Vector3) {
    const st = this.stroke!;
    st.last = world.clone();
    const local = st.e.node.worldToLocal(world.clone());
    const s = studio.get().sculpt;
    this.dabLocal(local, s);
    if (s.symmetry && Math.abs(local.x) > 1e-4) this.dabLocal(new THREE.Vector3(-local.x, local.y, local.z), s);
    this.updateGeometry();
  }

  private dabLocal(c: THREE.Vector3, s: StudioState['sculpt']) {
    const st = this.stroke!;
    const r = this.localRadius(st.e);
    const pos = st.pos;
    const n = pos.length / 3;
    const idx: number[] = [];
    const wt: number[] = [];
    const an = new THREE.Vector3();
    const ac = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const dx = pos[i * 3] - c.x;
      const dy = pos[i * 3 + 1] - c.y;
      const dz = pos[i * 3 + 2] - c.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d >= r) continue;
      const w = FALLOFF[s.falloff](d / r);
      idx.push(i);
      wt.push(w);
      an.x += st.normals[i * 3] * w;
      an.y += st.normals[i * 3 + 1] * w;
      an.z += st.normals[i * 3 + 2] * w;
      ac.x += pos[i * 3] * w;
      ac.y += pos[i * 3 + 1] * w;
      ac.z += pos[i * 3 + 2] * w;
    }
    if (!idx.length) return;
    const wsum = wt.reduce((a, b) => a + b, 0) || 1;
    an.normalize();
    ac.multiplyScalar(1 / wsum);
    const sign = s.invert ? -1 : 1;
    const amt = s.strength * r * 0.12;
    const old = s.brush === 'smooth' ? pos.slice() : pos;
    idx.forEach((i, k) => {
      const w = wt[k];
      const o = i * 3;
      switch (s.brush) {
        case 'draw':
          pos[o] += an.x * amt * w * sign;
          pos[o + 1] += an.y * amt * w * sign;
          pos[o + 2] += an.z * amt * w * sign;
          break;
        case 'inflate':
          pos[o] += st.normals[o] * amt * w * sign;
          pos[o + 1] += st.normals[o + 1] * amt * w * sign;
          pos[o + 2] += st.normals[o + 2] * amt * w * sign;
          break;
        case 'smooth': {
          const nb = st.nb[i];
          if (!nb?.length) break;
          let x = 0;
          let y = 0;
          let z = 0;
          for (const j of nb) {
            x += old[j * 3];
            y += old[j * 3 + 1];
            z += old[j * 3 + 2];
          }
          const f = Math.min(1, s.strength * w);
          pos[o] += (x / nb.length - old[o]) * f;
          pos[o + 1] += (y / nb.length - old[o + 1]) * f;
          pos[o + 2] += (z / nb.length - old[o + 2]) * f;
          break;
        }
        case 'flatten': {
          const d = (pos[o] - ac.x) * an.x + (pos[o + 1] - ac.y) * an.y + (pos[o + 2] - ac.z) * an.z;
          const f = Math.min(1, s.strength * w * 0.5);
          pos[o] -= an.x * d * f;
          pos[o + 1] -= an.y * d * f;
          pos[o + 2] -= an.z * d * f;
          break;
        }
        case 'pinch': {
          const f = Math.min(1, s.strength * w * 0.25) * sign;
          pos[o] += (c.x - pos[o]) * f;
          pos[o + 1] += (c.y - pos[o + 1]) * f;
          pos[o + 2] += (c.z - pos[o + 2]) * f;
          break;
        }
        default:
          break;
      }
    });
  }

  private updateGeometry() {
    const st = this.stroke;
    if (!st?.e.mesh) return;
    const geo = st.e.mesh.geometry;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const cv = st.cornerVert;
    for (let c = 0; c < cv.length; c++) {
      const vi = cv[c] * 3;
      arr[c * 3] = st.pos[vi];
      arr[c * 3 + 1] = st.pos[vi + 1];
      arr[c * 3 + 2] = st.pos[vi + 2];
    }
    attr.needsUpdate = true;
    if (st.e.obj.smooth) {
      const vn = vertexNormals({ v: st.pos, f: st.base.f });
      const nAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
      const na = nAttr.array as Float32Array;
      for (let c = 0; c < cv.length; c++) {
        const vi = cv[c] * 3;
        na[c * 3] = vn[vi];
        na[c * 3 + 1] = vn[vi + 1];
        na[c * 3 + 2] = vn[vi + 2];
      }
      nAttr.needsUpdate = true;
    } else geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    this.view.requestRender();
  }

  dispose() {
    this.ring.removeFromParent();
    this.ring.geometry.dispose();
    (this.ring.material as THREE.Material).dispose();
    this.view.rebuildEntry(activeId() ?? '');
  }
}

// ---------------------------------------------------------------- pose mode

export class PoseInteraction implements ViewInteraction {
  private down: { x: number; y: number } | null = null;
  constructor(private view: SceneView) {}

  onPointerDown(ev: PointerEvent): boolean {
    this.down = ev.button === 0 ? { x: ev.clientX, y: ev.clientY } : null;
    return false;
  }

  onPointerUp(ev: PointerEvent): boolean {
    const d = this.down;
    this.down = null;
    if (!d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) return false;
    const e = activeEntry(this.view);
    if (!e?.rig) return false;
    const meshes: THREE.Object3D[] = [];
    e.rig.root.traverse((x) => x.userData.boneId && meshes.push(x));
    this.view.raycaster.setFromCamera(
      new THREE.Vector2(((ev.clientX - this.view.canvas.getBoundingClientRect().left) / this.view.canvas.clientWidth) * 2 - 1, -((ev.clientY - this.view.canvas.getBoundingClientRect().top) / this.view.canvas.clientHeight) * 2 + 1),
      this.view.camera,
    );
    const hit = this.view.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return false;
    studio.set({ activeBone: hit.object.userData.boneId as string });
    this.view.requestRender();
    return true;
  }

  sync(s: StudioState, prev: StudioState | null) {
    if (prev && prev.activeBone === s.activeBone) return;
    for (const en of [activeEntry(this.view)]) en?.rig?.highlight(s.activeBone);
    this.view.requestRender();
  }
}
