// Node graphs used by the shader editor (materials) and geometry nodes.
// Types live here; definitions and evaluation are in shaderNodes.ts and
// geoNodes.ts.

export type SocketType = 'color' | 'value' | 'vector' | 'geometry' | 'points';

export interface GNode {
  id: string;
  type: string;
  x: number;
  y: number;
  params: Record<string, number | string | boolean>;
}

export interface GLink {
  id: string;
  from: string;
  fromSocket: string;
  to: string;
  toSocket: string;
}

export interface NodeGraph {
  kind: 'material' | 'geometry';
  nodes: GNode[];
  links: GLink[];
}

export interface SocketDef {
  id: string;
  label: string;
  type: SocketType;
}

export type ParamDef =
  | { id: string; label: string; kind: 'number'; min: number; max: number; step: number; def: number }
  | { id: string; label: string; kind: 'color'; def: string }
  | { id: string; label: string; kind: 'select'; options: { value: string; label: string }[]; def: string }
  | { id: string; label: string; kind: 'bool'; def: boolean }
  | { id: string; label: string; kind: 'text'; def: string };

export interface NodeDef {
  type: string;
  label: string;
  category: string;
  inputs: SocketDef[];
  outputs: SocketDef[];
  params: ParamDef[];
  /** Exactly one output node per graph; it cannot be deleted. */
  output?: boolean;
}

export const SOCKET_COLOR: Record<SocketType, string> = {
  color: '#f2c94c',
  value: '#a0a7c8',
  vector: '#7c8cff',
  geometry: '#34d399',
  points: '#22d3ee',
};

export function defaultParams(def: NodeDef): GNode['params'] {
  const p: GNode['params'] = {};
  for (const d of def.params) p[d.id] = d.def;
  return p;
}

/** Topological order from the output node backwards; ignores cycles. */
export function inputLink(g: NodeGraph, nodeId: string, socket: string): GLink | undefined {
  return g.links.find((l) => l.to === nodeId && l.toSocket === socket);
}

/** Would linking from -> to create a cycle? */
export function createsCycle(g: NodeGraph, from: string, to: string): boolean {
  if (from === to) return true;
  const stack = [from];
  const seen = new Set<string>();
  while (stack.length) {
    const n = stack.pop()!;
    if (n === to) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const l of g.links) if (l.to === n) stack.push(l.from);
  }
  return false;
}
