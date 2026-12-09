// Physics: rigid bodies (cannon-es), cloth (own Verlet solver) and particle
// systems. Rigid bodies and cloth are baked into a per-frame cache that the
// timeline plays back; particles are evaluated analytically per frame.
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { polyToGeometry } from './convert';
import { bbox, edgeMap, type PolyMesh } from './mesh';
import type { ParticleDef, SceneDoc, SimCache, SObject } from './model';
import { evaluateMesh } from './modifiers';
import { studio, type StudioState } from './store';
import type { SceneView } from './view';

// ---------------------------------------------------------------- particles

function rand(seed: number, i: number, k: number): number {
  let h = (seed * 73856093) ^ (i * 19349663) ^ (k * 83492791);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Writes live particle positions (emitter-local) into `out`; returns how many. */
export function particlePositions(P: ParticleDef, time: number, out: Float32Array): number {
  const count = Math.min(P.count, out.length / 3);
  const rate = Math.max(0.001, P.rate);
  const period = Math.max(P.lifetime, count / rate);
  let n = 0;
  if (time < 0) return 0;
  for (let i = 0; i < count; i++) {
    const birth = i / rate;
    if (time < birth) continue;
    const age = (time - birth) % period;
    if (age > P.lifetime) continue;
    const cycle = Math.floor((time - birth) / period);
    const th = rand(P.seed + cycle, i, 1) * Math.PI * 2;
    const spread = rand(P.seed + cycle, i, 2) * P.spread;
    const speed = P.speed * (0.7 + 0.3 * rand(P.seed + cycle, i, 3));
    const vx = Math.sin(spread) * Math.cos(th) * speed;
    const vy = Math.cos(spread) * speed;
    const vz = Math.sin(spread) * Math.sin(th) * speed;
    out[n * 3] = vx * age;
    out[n * 3 + 1] = vy * age + 0.5 * P.gravity * age * age;
    out[n * 3 + 2] = vz * age;
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- helpers

export function worldMatrix(doc: SceneDoc, id: string): THREE.Matrix4 {
  const chain: SObject[] = [];
  let o = doc.objects.find((x) => x.id === id);
  let guard = 0;
  while (o && guard++ < 100) {
    chain.unshift(o);
    const pid = o.parent;
    o = pid ? doc.objects.find((x) => x.id === pid) : undefined;
  }
  const m = new THREE.Matrix4();
  for (const c of chain) {
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(...c.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(c.rotation[0], c.rotation[1], c.rotation[2], 'XYZ')),
      new THREE.Vector3(...c.scale),
    );
    m.multiply(local);
  }
  return m;
}

function worldBounds(o: SObject, mesh: PolyMesh, doc: SceneDoc): THREE.Box3 {
  const m = worldMatrix(doc, o.id);
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < mesh.v.length; i += 3) box.expandByPoint(p.set(mesh.v[i], mesh.v[i + 1], mesh.v[i + 2]).applyMatrix4(m));
  return box;
}

function looksLikeSphere(mesh: PolyMesh): boolean {
  const { min, max } = bbox(mesh);
  const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (Math.max(...ext) / Math.max(1e-6, Math.min(...ext)) > 1.15) return false;
  const r = ext[0] / 2;
  let worst = 0;
  for (let i = 0; i < mesh.v.length; i += 3) worst = Math.max(worst, Math.abs(Math.hypot(mesh.v[i] - c[0], mesh.v[i + 1] - c[1], mesh.v[i + 2] - c[2]) - r));
  return worst < r * 0.08 && mesh.v.length / 3 > 30;
}

// ---------------------------------------------------------------- bake

let cache: SimCache | null = null;
const clothBase = new Map<string, PolyMesh>();

export function simCache() {
  return cache;
}

export function clearSimulation(view?: SceneView | null) {
  cache = null;
  clothBase.clear();
  studio.set({ simBaked: false });
  view?.forceRebuildAll();
}

/**
 * Simulate the frame range and store the result. Rigid bodies use cannon-es,
 * cloth uses Verlet integration with distance constraints and collisions
 * against colliders (sphere or box) and the ground plane.
 */
export function bakeSimulation(doc: SceneDoc, opts: { ground: boolean }): { frames: number; bodies: number; cloths: number } {
  const a = doc.animation;
  const fps = a.fps;
  const frames = Math.max(1, a.end - a.start + 1);
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = false;
  const material = new CANNON.Material('std');
  world.defaultContactMaterial.friction = 0.4;
  world.defaultContactMaterial.restitution = 0.2;
  if (opts.ground) {
    const ground = new CANNON.Body({ mass: 0, material, shape: new CANNON.Plane() });
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(ground);
  }
  const rigid: { o: SObject; body: CANNON.Body; parentInv: THREE.Matrix4; scale: THREE.Vector3 }[] = [];
  const colliders: { kind: 'sphere' | 'box'; box: THREE.Box3; center: THREE.Vector3; r: number }[] = [];
  const cloths: { o: SObject; mesh: PolyMesh; pos: Float32Array; prev: Float32Array; pinned: Uint8Array; edges: [number, number, number][]; inv: THREE.Matrix4 }[] = [];

  for (const o of doc.objects) {
    if (!o.physics || !o.visible) continue;
    const mesh = o.mesh ? evaluateMesh(o, o.mesh) : null;
    if (!mesh || !mesh.v.length) continue;
    const ph = o.physics;
    const wm = worldMatrix(doc, o.id);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    wm.decompose(pos, quat, scl);
    if (ph.kind === 'rigid' || ph.kind === 'collider') {
      const { min, max } = bbox(mesh);
      const half = new CANNON.Vec3(Math.max(0.01, ((max[0] - min[0]) / 2) * Math.abs(scl.x)), Math.max(0.01, ((max[1] - min[1]) / 2) * Math.abs(scl.y)), Math.max(0.01, ((max[2] - min[2]) / 2) * Math.abs(scl.z)));
      const centerLocal = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
      const sphere = looksLikeSphere(mesh);
      const shape = sphere ? new CANNON.Sphere(half.x) : new CANNON.Box(half);
      const dynamic = ph.kind === 'rigid' && ph.dynamic;
      const body = new CANNON.Body({ mass: dynamic ? Math.max(0.01, ph.mass) : 0, material: new CANNON.Material({ friction: ph.friction, restitution: ph.restitution }) });
      body.addShape(shape, new CANNON.Vec3(centerLocal.x * scl.x, centerLocal.y * scl.y, centerLocal.z * scl.z));
      body.position.set(pos.x, pos.y, pos.z);
      body.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      body.linearDamping = 0.05;
      body.angularDamping = 0.08;
      world.addBody(body);
      if (dynamic) {
        const parentInv = o.parent ? worldMatrix(doc, o.parent).invert() : new THREE.Matrix4();
        rigid.push({ o, body, parentInv, scale: new THREE.Vector3(...o.scale) });
      }
      const wb = worldBounds(o, mesh, doc);
      const c = wb.getCenter(new THREE.Vector3());
      if (!dynamic) colliders.push({ kind: sphere ? 'sphere' : 'box', box: wb, center: c, r: wb.getSize(new THREE.Vector3()).x / 2 });
    } else if (ph.kind === 'cloth' && o.mesh) {
      const base = o.mesh;
      const n = base.v.length / 3;
      const p = new Float32Array(n * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        v.set(base.v[i * 3], base.v[i * 3 + 1], base.v[i * 3 + 2]).applyMatrix4(wm);
        p[i * 3] = v.x;
        p[i * 3 + 1] = v.y;
        p[i * 3 + 2] = v.z;
      }
      const pinned = new Uint8Array(n);
      if (ph.pinTop) {
        let maxY = -Infinity;
        let minY = Infinity;
        for (let i = 0; i < n; i++) {
          maxY = Math.max(maxY, p[i * 3 + 1]);
          minY = Math.min(minY, p[i * 3 + 1]);
        }
        if (maxY - minY > 1e-3) {
          for (let i = 0; i < n; i++) if (p[i * 3 + 1] >= maxY - (maxY - minY) * 0.02) pinned[i] = 1;
        } else {
          let minZ = Infinity;
          for (let i = 0; i < n; i++) minZ = Math.min(minZ, p[i * 3 + 2]);
          for (let i = 0; i < n; i++) if (p[i * 3 + 2] <= minZ + 1e-4) pinned[i] = 1;
        }
      }
      const edges: [number, number, number][] = [];
      for (const e of edgeMap(base).values()) edges.push([e.a, e.b, Math.hypot(p[e.a * 3] - p[e.b * 3], p[e.a * 3 + 1] - p[e.b * 3 + 1], p[e.a * 3 + 2] - p[e.b * 3 + 2])]);
      // shear springs across quads
      for (const f of base.f) {
        if (f.length !== 4) continue;
        for (const [a, b] of [
          [f[0], f[2]],
          [f[1], f[3]],
        ]) edges.push([a, b, Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])]);
      }
      cloths.push({ o, mesh: base, pos: p, prev: p.slice(), pinned, edges, inv: wm.clone().invert() });
      clothBase.set(o.id, base);
    }
  }

  const out: Record<string, number[]>[] = [];
  const dt = 1 / fps;
  const sub = 10;
  const h = dt / sub;
  const v3 = new THREE.Vector3();
  for (let f = 0; f < frames; f++) {
    const rec: Record<string, number[]> = {};
    if (f > 0) {
      world.step(dt, dt, 4);
      for (const c of cloths) {
        const stiff = Math.max(0.05, Math.min(1, c.o.physics!.stiffness));
        for (let s = 0; s < sub; s++) {
          const P = c.pos;
          const Q = c.prev;
          for (let i = 0; i < P.length / 3; i++) {
            if (c.pinned[i]) continue;
            const x = P[i * 3];
            const y = P[i * 3 + 1];
            const z = P[i * 3 + 2];
            P[i * 3] += (x - Q[i * 3]) * 0.995;
            P[i * 3 + 1] += (y - Q[i * 3 + 1]) * 0.995 - 9.81 * h * h;
            P[i * 3 + 2] += (z - Q[i * 3 + 2]) * 0.995;
            Q[i * 3] = x;
            Q[i * 3 + 1] = y;
            Q[i * 3 + 2] = z;
          }
          for (let it = 0; it < 4; it++) {
            for (const [a, b, rest] of c.edges) {
              const dx = P[b * 3] - P[a * 3];
              const dy = P[b * 3 + 1] - P[a * 3 + 1];
              const dz = P[b * 3 + 2] - P[a * 3 + 2];
              const d = Math.hypot(dx, dy, dz) || 1e-9;
              const diff = ((d - rest) / d) * 0.5 * stiff;
              const wa = c.pinned[a] ? 0 : 1;
              const wb = c.pinned[b] ? 0 : 1;
              const sum = wa + wb;
              if (!sum) continue;
              const ka = (wa / sum) * 2 * diff;
              const kb = (wb / sum) * 2 * diff;
              P[a * 3] += dx * ka;
              P[a * 3 + 1] += dy * ka;
              P[a * 3 + 2] += dz * ka;
              P[b * 3] -= dx * kb;
              P[b * 3 + 1] -= dy * kb;
              P[b * 3 + 2] -= dz * kb;
            }
          }
          // collisions
          for (let i = 0; i < P.length / 3; i++) {
            if (c.pinned[i]) continue;
            v3.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
            for (const col of colliders) {
              if (col.kind === 'sphere') {
                const d = v3.distanceTo(col.center);
                const r = col.r + 0.02;
                if (d < r) v3.sub(col.center).multiplyScalar(r / (d || 1e-6)).add(col.center);
              } else if (col.box.clone().expandByScalar(0.02).containsPoint(v3)) {
                const b = col.box;
                const opts = [v3.y - b.max.y, b.min.y - v3.y, v3.x - b.max.x, b.min.x - v3.x, v3.z - b.max.z, b.min.z - v3.z];
                let k = 0;
                for (let j = 1; j < 6; j++) if (opts[j] > opts[k]) k = j;
                if (k === 0) v3.y = b.max.y + 0.02;
                else if (k === 1) v3.y = b.min.y - 0.02;
                else if (k === 2) v3.x = b.max.x + 0.02;
                else if (k === 3) v3.x = b.min.x - 0.02;
                else if (k === 4) v3.z = b.max.z + 0.02;
                else v3.z = b.min.z - 0.02;
              }
            }
            if (opts.ground && v3.y < 0.01) v3.y = 0.01;
            P[i * 3] = v3.x;
            P[i * 3 + 1] = v3.y;
            P[i * 3 + 2] = v3.z;
          }
        }
      }
    }
    for (const r of rigid) {
      const wmx = new THREE.Matrix4().compose(
        new THREE.Vector3(r.body.position.x, r.body.position.y, r.body.position.z),
        new THREE.Quaternion(r.body.quaternion.x, r.body.quaternion.y, r.body.quaternion.z, r.body.quaternion.w),
        new THREE.Vector3(1, 1, 1),
      );
      const local = r.parentInv.clone().multiply(wmx);
      const lp = new THREE.Vector3();
      const lq = new THREE.Quaternion();
      local.decompose(lp, lq, new THREE.Vector3());
      rec[r.o.id] = [lp.x, lp.y, lp.z, lq.x, lq.y, lq.z, lq.w];
    }
    for (const c of cloths) {
      const local: number[] = new Array(c.pos.length);
      for (let i = 0; i < c.pos.length / 3; i++) {
        v3.set(c.pos[i * 3], c.pos[i * 3 + 1], c.pos[i * 3 + 2]).applyMatrix4(c.inv);
        local[i * 3] = v3.x;
        local[i * 3 + 1] = v3.y;
        local[i * 3 + 2] = v3.z;
      }
      rec[c.o.id] = local;
    }
    out.push(rec);
  }
  cache = { frames: out, start: a.start };
  studio.set({ simBaked: true });
  return { frames, bodies: rigid.length, cloths: cloths.length };
}

/** Bake the current cloth frame into the object's mesh. */
export function clothMeshAt(id: string, frame: number): PolyMesh | null {
  const base = clothBase.get(id);
  if (!cache || !base) return null;
  const rec = cache.frames[Math.max(0, Math.min(cache.frames.length - 1, frame - cache.start))];
  const v = rec?.[id];
  return v ? { v: v.slice(), f: base.f, uv: base.uv } : null;
}

/** Apply the baked simulation at the current frame (called by the view). */
export function simPlaybackApply(view: SceneView, s: StudioState) {
  if (!cache || !s.simBaked) return;
  const idx = s.frame - cache.start;
  if (idx < 0 || idx >= cache.frames.length) return;
  const rec = cache.frames[idx];
  for (const [id, v] of Object.entries(rec)) {
    const e = view.entry(id);
    if (!e) continue;
    if (clothBase.has(id)) {
      if (!e.mesh) continue;
      const base = clothBase.get(id)!;
      const poly = evaluateMesh(e.obj, { v, f: base.f, uv: base.uv }) ?? { v, f: base.f };
      const { geo, triFace } = polyToGeometry(poly, !!e.obj.smooth);
      e.mesh.geometry.dispose();
      e.mesh.geometry = geo;
      e.triFace = triFace;
      e.simTouched = true;
    } else if (v.length === 7) {
      e.node.position.set(v[0], v[1], v[2]);
      e.node.quaternion.set(v[3], v[4], v[5], v[6]);
    }
  }
}
