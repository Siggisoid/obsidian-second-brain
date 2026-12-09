// Interactive orbit preview of a 3D model file from the VFS.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { IconButton } from '../../ui';
import { addStudioLights, disposeObject, frameObject, loadModel, modelStats } from './model3d';

export interface ModelStats {
  vertices: number;
  triangles: number;
  meshes: number;
}

interface Handle {
  frame: () => void;
  setWire: (on: boolean) => void;
  setAuto: (on: boolean) => void;
}

export function ModelView({ path, modified, onStats }: { path: string; modified: number; onStats?: (s: ModelStats | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<Handle | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(true);
  const [wire, setWire] = useState(false);
  const statsCb = useRef(onStats);
  statsCb.current = onStats;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    setState('loading');
    statsCb.current?.(null);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError('WebGL ist in diesem Browser nicht verfügbar. Das Modell kann nicht angezeigt werden.');
      setState('error');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.className = 'gl-model-canvas';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    addStudioLights(scene);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 1000);
    camera.position.set(2, 1.4, 3);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.2;
    // Stop the slow spin as soon as the user grabs the model.
    const stopSpin = () => {
      controls.autoRotate = false;
      setAuto(false);
    };
    controls.addEventListener('start', stopSpin);

    let obj: THREE.Object3D | null = null;
    let disposed = false;
    const wireMats: THREE.Material[] = [];

    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    handle.current = {
      frame: () => {
        if (!obj) return;
        frameObject(camera, obj, controls.target);
        controls.update();
      },
      setWire: (on) => {
        obj?.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
            if ('wireframe' in mat) {
              (mat as THREE.MeshStandardMaterial).wireframe = on;
              if (!wireMats.includes(mat)) wireMats.push(mat);
            }
          }
        });
      },
      setAuto: (on) => {
        controls.autoRotate = on;
      },
    };

    loadModel(path)
      .then((o) => {
        if (disposed) {
          disposeObject(o);
          return;
        }
        obj = o;
        scene.add(o);
        frameObject(camera, o, controls.target);
        controls.update();
        setState('ready');
        statsCb.current?.(modelStats(o));
      })
      .catch((e: unknown) => {
        if (disposed) return;
        setError(e instanceof Error ? e.message : String(e));
        setState('error');
      });

    return () => {
      disposed = true;
      handle.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.removeEventListener('start', stopSpin);
      controls.dispose();
      if (obj) disposeObject(obj);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [path, modified]);

  useEffect(() => {
    setAuto(true);
    setWire(false);
  }, [path]);

  return (
    <div className="gl-model">
      <div className="gl-model-host" ref={host} onWheel={(e) => e.stopPropagation()} />
      {state === 'loading' && <div className="gl-center-msg">Lade 3D-Modell...</div>}
      {state === 'error' && <div className="gl-center-msg err">Modell konnte nicht geladen werden: {error}</div>}
      {state === 'ready' && (
        <div className="gl-model-tools">
          <IconButton
            icon="refresh"
            label={auto ? 'Drehen anhalten' : 'Automatisch drehen'}
            active={auto}
            onClick={() => {
              const next = !auto;
              setAuto(next);
              handle.current?.setAuto(next);
            }}
          />
          <IconButton
            icon="grid"
            label={wire ? 'Flächen zeigen' : 'Drahtgitter zeigen'}
            active={wire}
            onClick={() => {
              const next = !wire;
              setWire(next);
              handle.current?.setWire(next);
            }}
          />
          <IconButton icon="target" label="Ansicht einpassen" onClick={() => handle.current?.frame()} />
        </div>
      )}
    </div>
  );
}
