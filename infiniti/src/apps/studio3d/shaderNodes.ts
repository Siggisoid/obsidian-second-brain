// Shader node definitions and the CPU compiler that turns a material node
// graph into constants and baked texture maps for three.js materials.
import { uid } from '../../core/util';
import type { MaterialDef } from './model';
import { defaultParams, inputLink, type GNode, type NodeDef, type NodeGraph } from './nodes';
import { bricks, checker, fbm, gradient, hexToRgb01, pixelsToCanvas, rgbToHex, type RGB } from './textures';

const num = (id: string, label: string, def: number, min = 0, max = 1, step = 0.01) => ({ id, label, kind: 'number' as const, def, min, max, step });
const col = (id: string, label: string, def: string) => ({ id, label, kind: 'color' as const, def });

export const SHADER_NODES: NodeDef[] = [
  {
    type: 'out_material',
    label: 'Materialausgabe',
    category: 'Ausgabe',
    output: true,
    inputs: [
      { id: 'color', label: 'Basisfarbe', type: 'color' },
      { id: 'metal', label: 'Metallisch', type: 'value' },
      { id: 'rough', label: 'Rauheit', type: 'value' },
      { id: 'emission', label: 'Emission', type: 'color' },
      { id: 'strength', label: 'Emissionsstärke', type: 'value' },
      { id: 'alpha', label: 'Alpha', type: 'value' },
      { id: 'bump', label: 'Relief', type: 'value' },
    ],
    outputs: [],
    params: [
      col('color', 'Basisfarbe', '#8fa8ff'),
      num('metal', 'Metallisch', 0),
      num('rough', 'Rauheit', 0.5),
      col('emission', 'Emission', '#000000'),
      num('strength', 'Emissionsstärke', 1, 0, 20, 0.1),
      num('alpha', 'Alpha', 1),
      num('bumpScale', 'Reliefstärke', 0.02, 0, 0.2, 0.001),
    ],
  },
  { type: 'color', label: 'Farbe', category: 'Eingabe', inputs: [], outputs: [{ id: 'color', label: 'Farbe', type: 'color' }], params: [col('color', 'Farbe', '#ff7a59')] },
  { type: 'value', label: 'Wert', category: 'Eingabe', inputs: [], outputs: [{ id: 'value', label: 'Wert', type: 'value' }], params: [num('value', 'Wert', 0.5, 0, 1, 0.01)] },
  {
    type: 'checker',
    label: 'Schachbrett',
    category: 'Textur',
    inputs: [],
    outputs: [
      { id: 'color', label: 'Farbe', type: 'color' },
      { id: 'fac', label: 'Faktor', type: 'value' },
    ],
    params: [num('scale', 'Skalierung', 8, 1, 64, 1), col('a', 'Farbe 1', '#e8ecff'), col('b', 'Farbe 2', '#2b3150')],
  },
  {
    type: 'noise',
    label: 'Rauschen',
    category: 'Textur',
    inputs: [],
    outputs: [
      { id: 'color', label: 'Farbe', type: 'color' },
      { id: 'fac', label: 'Faktor', type: 'value' },
    ],
    params: [num('scale', 'Skalierung', 6, 1, 64, 1), num('detail', 'Detail', 4, 1, 6, 1), num('seed', 'Zufallswert', 1, 0, 100, 1)],
  },
  {
    type: 'gradient',
    label: 'Verlauf',
    category: 'Textur',
    inputs: [],
    outputs: [{ id: 'fac', label: 'Faktor', type: 'value' }],
    params: [{ id: 'kind', label: 'Art', kind: 'select', options: [{ value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }], def: 'linear' }],
  },
  {
    type: 'bricks',
    label: 'Ziegel',
    category: 'Textur',
    inputs: [],
    outputs: [
      { id: 'color', label: 'Farbe', type: 'color' },
      { id: 'fac', label: 'Faktor', type: 'value' },
    ],
    params: [num('scale', 'Reihen', 8, 1, 40, 1), num('mortar', 'Fuge', 0.06, 0.01, 0.3, 0.01), col('a', 'Ziegel', '#b5553c'), col('b', 'Fuge', '#d9d2c5')],
  },
  {
    type: 'image',
    label: 'Bildtextur',
    category: 'Textur',
    inputs: [],
    outputs: [{ id: 'color', label: 'Farbe', type: 'color' }],
    params: [{ id: 'path', label: 'Bild (Pfad)', kind: 'text', def: '' }],
  },
  {
    type: 'mix',
    label: 'Farbe mischen',
    category: 'Farbe',
    inputs: [
      { id: 'fac', label: 'Faktor', type: 'value' },
      { id: 'a', label: 'A', type: 'color' },
      { id: 'b', label: 'B', type: 'color' },
    ],
    outputs: [{ id: 'color', label: 'Farbe', type: 'color' }],
    params: [
      num('fac', 'Faktor', 0.5),
      {
        id: 'mode',
        label: 'Modus',
        kind: 'select',
        options: [
          { value: 'mix', label: 'Mischen' },
          { value: 'multiply', label: 'Multiplizieren' },
          { value: 'add', label: 'Addieren' },
          { value: 'screen', label: 'Negativ multiplizieren' },
          { value: 'overlay', label: 'Überlagern' },
        ],
        def: 'mix',
      },
      col('a', 'A', '#ffffff'),
      col('b', 'B', '#000000'),
    ],
  },
  {
    type: 'ramp',
    label: 'Farbrampe',
    category: 'Farbe',
    inputs: [{ id: 'fac', label: 'Faktor', type: 'value' }],
    outputs: [{ id: 'color', label: 'Farbe', type: 'color' }],
    params: [num('fac', 'Faktor', 0.5), col('c1', 'Farbe 1', '#101632'), num('p1', 'Position 1', 0), col('c2', 'Farbe 2', '#8fb4ff'), num('p2', 'Position 2', 1)],
  },
  {
    type: 'math',
    label: 'Mathe',
    category: 'Wert',
    inputs: [
      { id: 'a', label: 'A', type: 'value' },
      { id: 'b', label: 'B', type: 'value' },
    ],
    outputs: [{ id: 'value', label: 'Wert', type: 'value' }],
    params: [
      {
        id: 'op',
        label: 'Operation',
        kind: 'select',
        options: [
          { value: 'add', label: 'Addieren' },
          { value: 'sub', label: 'Subtrahieren' },
          { value: 'mul', label: 'Multiplizieren' },
          { value: 'div', label: 'Dividieren' },
          { value: 'pow', label: 'Potenz' },
          { value: 'min', label: 'Minimum' },
          { value: 'max', label: 'Maximum' },
          { value: 'invert', label: 'Invertieren (1 - A)' },
          { value: 'gt', label: 'Größer als (Schwelle)' },
        ],
        def: 'mul',
      },
      num('a', 'A', 0.5, -10, 10, 0.01),
      num('b', 'B', 0.5, -10, 10, 0.01),
    ],
  },
];

export const shaderNodeDef = (type: string) => SHADER_NODES.find((d) => d.type === type);

type Sampler = { c?: RGB | number; f?: (u: number, v: number) => RGB | number };

const toRGB = (x: RGB | number): RGB => (typeof x === 'number' ? [x, x, x] : x);
const toVal = (x: RGB | number): number => (typeof x === 'number' ? x : 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2]);

function constOrFn(f: (u: number, v: number) => RGB | number, deps: Sampler[]): Sampler {
  if (deps.every((d) => d.c !== undefined)) return { c: f(0.5, 0.5) };
  return { f };
}

const sample = (s: Sampler, u: number, v: number) => (s.c !== undefined ? s.c : s.f!(u, v));

export interface CompiledMaterial {
  color: string;
  colorMap?: HTMLCanvasElement;
  roughness: number;
  metalness: number;
  roughMetalMap?: HTMLCanvasElement;
  emissive: string;
  emissiveMap?: HTMLCanvasElement;
  emissiveStrength: number;
  alpha: number;
  alphaMap?: HTMLCanvasElement;
  bumpMap?: HTMLCanvasElement;
  bumpScale: number;
  imagePaths: string[];
}

/** Evaluate a material graph into constants and baked maps. */
export function compileShaderGraph(g: NodeGraph, size = 256): CompiledMaterial {
  const out = g.nodes.find((n) => n.type === 'out_material');
  const imagePaths: string[] = [];
  const memo = new Map<string, Sampler>();
  const p = (n: GNode, id: string, def: number | string) => n.params[id] ?? def;

  const input = (n: GNode, socket: string, fallback: RGB | number, depth: number): Sampler => {
    const l = inputLink(g, n.id, socket);
    if (!l || depth > 64) return { c: fallback };
    return nodeOut(l.from, l.fromSocket, depth + 1);
  };

  const nodeOut = (id: string, socket: string, depth: number): Sampler => {
    const key = `${id}:${socket}`;
    const m = memo.get(key);
    if (m) return m;
    const n = g.nodes.find((x) => x.id === id);
    let s: Sampler = { c: 0 };
    if (n) {
      switch (n.type) {
        case 'color':
          s = { c: hexToRgb01(String(p(n, 'color', '#ffffff'))) };
          break;
        case 'value':
          s = { c: Number(p(n, 'value', 0.5)) };
          break;
        case 'checker': {
          const sc = Number(p(n, 'scale', 8));
          const a = hexToRgb01(String(p(n, 'a', '#ffffff')));
          const b = hexToRgb01(String(p(n, 'b', '#000000')));
          s = { f: socket === 'fac' ? (u, v) => checker(u, v, sc) : (u, v) => (checker(u, v, sc) ? a : b) };
          break;
        }
        case 'noise': {
          const sc = Number(p(n, 'scale', 6));
          const det = Number(p(n, 'detail', 4));
          const seed = Number(p(n, 'seed', 1));
          s = {
            f:
              socket === 'fac'
                ? (u, v) => fbm(u, v, sc, seed, det)
                : (u, v) => [fbm(u, v, sc, seed, det), fbm(u, v, sc, seed + 101, det), fbm(u, v, sc, seed + 202, det)] as RGB,
          };
          break;
        }
        case 'gradient': {
          const kind = String(p(n, 'kind', 'linear')) as 'linear' | 'radial';
          s = { f: (u, v) => gradient(u, v, kind) };
          break;
        }
        case 'bricks': {
          const sc = Number(p(n, 'scale', 8));
          const mortar = Number(p(n, 'mortar', 0.06));
          const a = hexToRgb01(String(p(n, 'a', '#b5553c')));
          const b = hexToRgb01(String(p(n, 'b', '#d9d2c5')));
          s = { f: socket === 'fac' ? (u, v) => bricks(u, v, sc, mortar) : (u, v) => (bricks(u, v, sc, mortar) ? a : b) };
          break;
        }
        case 'image': {
          const path = String(p(n, 'path', ''));
          if (path) imagePaths.push(path);
          s = { c: [1, 1, 1] };
          break;
        }
        case 'mix': {
          const fac = input(n, 'fac', Number(p(n, 'fac', 0.5)), depth);
          const A = input(n, 'a', hexToRgb01(String(p(n, 'a', '#ffffff'))), depth);
          const B = input(n, 'b', hexToRgb01(String(p(n, 'b', '#000000'))), depth);
          const mode = String(p(n, 'mode', 'mix'));
          s = constOrFn((u, v) => {
            const t = Math.max(0, Math.min(1, toVal(sample(fac, u, v))));
            const a = toRGB(sample(A, u, v));
            const b = toRGB(sample(B, u, v));
            const blend = (x: number, y: number) =>
              mode === 'multiply' ? x * y : mode === 'add' ? Math.min(1, x + y) : mode === 'screen' ? 1 - (1 - x) * (1 - y) : mode === 'overlay' ? (x < 0.5 ? 2 * x * y : 1 - 2 * (1 - x) * (1 - y)) : y;
            return [0, 1, 2].map((k) => a[k] + (blend(a[k], b[k]) - a[k]) * t) as RGB;
          }, [fac, A, B]);
          break;
        }
        case 'ramp': {
          const fac = input(n, 'fac', Number(p(n, 'fac', 0.5)), depth);
          const c1 = hexToRgb01(String(p(n, 'c1', '#000000')));
          const c2 = hexToRgb01(String(p(n, 'c2', '#ffffff')));
          const p1 = Number(p(n, 'p1', 0));
          const p2 = Number(p(n, 'p2', 1));
          s = constOrFn((u, v) => {
            const t = Math.max(0, Math.min(1, (toVal(sample(fac, u, v)) - p1) / Math.max(1e-4, p2 - p1)));
            return [0, 1, 2].map((k) => c1[k] + (c2[k] - c1[k]) * t) as RGB;
          }, [fac]);
          break;
        }
        case 'math': {
          const A = input(n, 'a', Number(p(n, 'a', 0.5)), depth);
          const B = input(n, 'b', Number(p(n, 'b', 0.5)), depth);
          const op = String(p(n, 'op', 'mul'));
          s = constOrFn((u, v) => {
            const a = toVal(sample(A, u, v));
            const b = toVal(sample(B, u, v));
            switch (op) {
              case 'add':
                return a + b;
              case 'sub':
                return a - b;
              case 'div':
                return b === 0 ? 0 : a / b;
              case 'pow':
                return Math.pow(Math.max(0, a), b);
              case 'min':
                return Math.min(a, b);
              case 'max':
                return Math.max(a, b);
              case 'invert':
                return 1 - a;
              case 'gt':
                return a > b ? 1 : 0;
              default:
                return a * b;
            }
          }, [A, B]);
          break;
        }
      }
    }
    memo.set(key, s);
    return s;
  };

  const res: CompiledMaterial = { color: '#8fa8ff', roughness: 0.5, metalness: 0, emissive: '#000000', emissiveStrength: 1, alpha: 1, bumpScale: 0.02, imagePaths };
  if (!out) return res;
  const P = (id: string, def: number | string) => out.params[id] ?? def;
  const color = input(out, 'color', hexToRgb01(String(P('color', '#8fa8ff'))), 0);
  const metal = input(out, 'metal', Number(P('metal', 0)), 0);
  const rough = input(out, 'rough', Number(P('rough', 0.5)), 0);
  const emission = input(out, 'emission', hexToRgb01(String(P('emission', '#000000'))), 0);
  const strength = input(out, 'strength', Number(P('strength', 1)), 0);
  const alpha = input(out, 'alpha', Number(P('alpha', 1)), 0);
  const bump = input(out, 'bump', 0, 0);
  res.bumpScale = Number(P('bumpScale', 0.02));
  res.emissiveStrength = toVal(strength.c ?? 1);

  const bake = (fn: (u: number, v: number) => RGB) => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = fn((x + 0.5) / size, 1 - (y + 0.5) / size);
        const o = (y * size + x) * 4;
        data[o] = Math.max(0, Math.min(1, c[0])) * 255;
        data[o + 1] = Math.max(0, Math.min(1, c[1])) * 255;
        data[o + 2] = Math.max(0, Math.min(1, c[2])) * 255;
        data[o + 3] = 255;
      }
    }
    return pixelsToCanvas(size, data);
  };

  // image directly on base colour: use the image as map
  const colorLink = inputLink(g, out.id, 'color');
  const colorFromImage = colorLink && g.nodes.find((n) => n.id === colorLink.from)?.type === 'image';
  if (color.c !== undefined || colorFromImage) res.color = colorFromImage ? '#ffffff' : rgbToHex(toRGB(color.c!));
  else res.colorMap = bake((u, v) => toRGB(sample(color, u, v)));
  if (colorFromImage) imagePaths.splice(0, imagePaths.length, ...imagePaths.filter((x) => x === String(g.nodes.find((n) => n.id === colorLink!.from)!.params.path)));
  else imagePaths.length = 0;

  if (rough.c !== undefined && metal.c !== undefined) {
    res.roughness = toVal(rough.c);
    res.metalness = toVal(metal.c);
  } else {
    res.roughMetalMap = bake((u, v) => [0, toVal(sample(rough, u, v)), toVal(sample(metal, u, v))]);
  }
  if (emission.c !== undefined) res.emissive = rgbToHex(toRGB(emission.c));
  else res.emissiveMap = bake((u, v) => toRGB(sample(emission, u, v)));
  if (alpha.c !== undefined) res.alpha = toVal(alpha.c);
  else res.alphaMap = bake((u, v) => {
    const a = toVal(sample(alpha, u, v));
    return [a, a, a];
  });
  if (bump.c === undefined) res.bumpMap = bake((u, v) => {
    const b = toVal(sample(bump, u, v));
    return [b, b, b];
  });
  return res;
}

/** A starting graph that reproduces the material's current settings. */
export function graphFromMaterial(m: MaterialDef): NodeGraph {
  const outDef = shaderNodeDef('out_material')!;
  const out: GNode = {
    id: uid('n'),
    type: 'out_material',
    x: 520,
    y: 60,
    params: { ...defaultParams(outDef), color: m.color, metal: m.metalness, rough: m.roughness, emission: m.emissive, strength: m.emissiveIntensity, alpha: m.opacity },
  };
  const g: NodeGraph = { kind: 'material', nodes: [out], links: [] };
  if (m.texture && m.texture.kind !== 'image') {
    const type = m.texture.kind === 'noise' ? 'noise' : m.texture.kind;
    const def = shaderNodeDef(type)!;
    const tex: GNode = { id: uid('n'), type, x: 120, y: 60, params: { ...defaultParams(def), scale: m.texture.scale } };
    if (type === 'checker' || type === 'bricks') {
      tex.params.a = m.color;
      tex.params.b = m.texture.color2;
    }
    g.nodes.push(tex);
    g.links.push({ id: uid('l'), from: tex.id, fromSocket: type === 'gradient' ? 'fac' : 'color', to: out.id, toSocket: 'color' });
  }
  return g;
}
