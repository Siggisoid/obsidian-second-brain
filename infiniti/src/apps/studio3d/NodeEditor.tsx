// Generic node editor for shader and geometry node graphs: pan and zoom,
// drag nodes, connect sockets by dragging, inline parameters, add/delete.
import { useEffect, useMemo, useRef, useState } from 'react';
import { uid } from '../../core/util';
import { capturePointer, Icon, openContextMenu, type MenuItem } from '../../ui';
import { createsCycle, defaultParams, SOCKET_COLOR, type GNode, type NodeDef, type NodeGraph, type SocketType } from './nodes';
import { NumField } from './widgets';

const NODE_W = 196;
const HEADER = 28;
const ROW = 22;

type Change = (g: NodeGraph, label: string, merge?: string) => void;

function compatible(a: SocketType, b: SocketType) {
  if (a === b) return true;
  const field = (t: SocketType) => t === 'color' || t === 'value' || t === 'vector';
  return field(a) && field(b);
}

function outPos(n: GNode, def: NodeDef, socket: string) {
  const k = Math.max(0, def.outputs.findIndex((s) => s.id === socket));
  return { x: n.x + NODE_W, y: n.y + HEADER + ROW * k + ROW / 2 };
}

function inPos(n: GNode, def: NodeDef, socket: string) {
  const k = Math.max(0, def.inputs.findIndex((s) => s.id === socket));
  return { x: n.x, y: n.y + HEADER + ROW * (def.outputs.length + k) + ROW / 2 };
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

export function NodeEditor({ graph, defs, onChange, emptyHint }: { graph: NodeGraph; defs: NodeDef[]; onChange: Change; emptyHint?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 20, y: 20, z: 1 });
  const [sel, setSel] = useState<{ node?: string; link?: string }>({});
  const [drag, setDrag] = useState<{ from: string; socket: string; type: SocketType; x: number; y: number } | null>(null);
  const live = useRef(graph);
  live.current = graph;
  const defOf = useMemo(() => {
    const m = new Map(defs.map((d) => [d.type, d]));
    return (t: string) => m.get(t);
  }, [defs]);

  const toLocal = (cx: number, cy: number) => {
    const r = host.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };

  const fit = () => {
    const el = host.current;
    if (!el || !graph.nodes.length) return;
    const xs = graph.nodes.map((n) => n.x);
    const ys = graph.nodes.map((n) => n.y);
    const x0 = Math.min(...xs) - 20;
    const y0 = Math.min(...ys) - 20;
    const x1 = Math.max(...xs) + NODE_W + 20;
    const y1 = Math.max(...ys) + 220;
    const z = Math.min(1.2, Math.max(0.35, Math.min(el.clientWidth / (x1 - x0), el.clientHeight / (y1 - y0))));
    setView({ x: -x0 * z + (el.clientWidth - (x1 - x0) * z) / 2, y: -y0 * z + 8, z });
  };

  useEffect(() => {
    const id = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(id);
    // fit once when a different graph is shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.kind]);

  const removeNode = (id: string) => {
    const g = live.current;
    const n = g.nodes.find((x) => x.id === id);
    if (!n || defOf(n.type)?.output) return;
    onChange({ ...g, nodes: g.nodes.filter((x) => x.id !== id), links: g.links.filter((l) => l.from !== id && l.to !== id) }, 'Node löschen');
    setSel({});
  };

  const removeLink = (id: string) => {
    const g = live.current;
    onChange({ ...g, links: g.links.filter((l) => l.id !== id) }, 'Verbindung lösen');
    setSel({});
  };

  const addNode = (def: NodeDef, at?: { x: number; y: number }) => {
    const g = live.current;
    const el = host.current;
    const p = at ?? (el ? toLocal(el.getBoundingClientRect().left + el.clientWidth / 2 - 90, el.getBoundingClientRect().top + 40) : { x: 40, y: 40 });
    const n: GNode = { id: uid('n'), type: def.type, x: Math.round(p.x), y: Math.round(p.y), params: defaultParams(def) };
    onChange({ ...g, nodes: [...g.nodes, n] }, `Node: ${def.label}`);
    setSel({ node: n.id });
  };

  const addMenu = (e: { clientX: number; clientY: number }, at?: { x: number; y: number }) => {
    const items: MenuItem[] = [];
    const cats = [...new Set(defs.filter((d) => !d.output).map((d) => d.category))];
    cats.forEach((c, i) => {
      if (i) items.push({ label: '', separator: true });
      for (const d of defs.filter((x) => x.category === c && !x.output)) items.push({ label: `${c}: ${d.label}`, icon: 'plus', onSelect: () => addNode(d, at) });
    });
    openContextMenu(e, items);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'x') return;
    if ((e.target as HTMLElement).closest('input,select,textarea')) return;
    e.stopPropagation();
    if (sel.node) removeNode(sel.node);
    else if (sel.link) removeLink(sel.link);
  };

  const setParam = (n: GNode, key: string, value: number | string | boolean, final = true) => {
    const g = live.current;
    onChange({ ...g, nodes: g.nodes.map((x) => (x.id === n.id ? { ...x, params: { ...x.params, [key]: value } } : x)) }, 'Node-Wert ändern', final ? undefined : `np:${n.id}:${key}`);
  };

  const beginNodeDrag = (e: React.PointerEvent, n: GNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSel({ node: n.id });
    capturePointer(e.currentTarget, e);
    const start = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y };
    const el = e.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => {
      const g = live.current;
      const nx = Math.round(start.nx + (ev.clientX - start.x) / view.z);
      const ny = Math.round(start.ny + (ev.clientY - start.y) / view.z);
      onChange({ ...g, nodes: g.nodes.map((x) => (x.id === n.id ? { ...x, x: nx, y: ny } : x)) }, 'Node verschieben', `nm:${n.id}`);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const beginLinkDrag = (e: React.PointerEvent, from: string, socket: string, type: SocketType) => {
    e.stopPropagation();
    e.preventDefault();
    const p = toLocal(e.clientX, e.clientY);
    setDrag({ from, socket, type, x: p.x, y: p.y });
  };

  /** Dragging from a connected input detaches the link and keeps dragging from its source. */
  const beginInputDrag = (e: React.PointerEvent, n: GNode, socket: string) => {
    const g = live.current;
    const l = g.links.find((x) => x.to === n.id && x.toSocket === socket);
    if (!l) return;
    const src = g.nodes.find((x) => x.id === l.from);
    const sdef = src && defOf(src.type);
    const sock = sdef?.outputs.find((s) => s.id === l.fromSocket);
    if (!src || !sock) return;
    onChange({ ...g, links: g.links.filter((x) => x.id !== l.id) }, 'Verbindung lösen');
    beginLinkDrag(e, src.id, sock.id, sock.type);
  };

  useEffect(() => {
    if (!drag) return;
    const move = (ev: PointerEvent) => {
      const p = toLocal(ev.clientX, ev.clientY);
      setDrag((d) => (d ? { ...d, x: p.x, y: p.y } : d));
    };
    const up = (ev: PointerEvent) => {
      setDrag(null);
      const t = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-in]') as HTMLElement | null;
      if (!t) return;
      const to = t.dataset.node!;
      const toSocket = t.dataset.in!;
      const type = t.dataset.type as SocketType;
      const g = live.current;
      if (!compatible(drag.type, type)) return;
      if (createsCycle(g, drag.from, to)) return;
      const links = g.links.filter((l) => !(l.to === to && l.toSocket === toSocket));
      links.push({ id: uid('l'), from: drag.from, fromSocket: drag.socket, to, toSocket });
      onChange({ ...g, links }, 'Verbinden');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.from, drag?.socket]);

  const onBgDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    setSel({});
    capturePointer(e.currentTarget, e);
    const start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    const el = e.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => setView((v) => ({ ...v, x: start.vx + ev.clientX - start.x, y: start.vy + ev.clientY - start.y }));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = host.current!.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    setView((v) => {
      const z = Math.min(2, Math.max(0.3, v.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      return { z, x: mx - ((mx - v.x) / v.z) * z, y: my - ((my - v.y) / v.z) * z };
    });
  };

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const dragFrom = drag ? nodeById.get(drag.from) : undefined;
  const dragDef = dragFrom ? defOf(dragFrom.type) : undefined;

  return (
    <div className="s3d-nodes" ref={host} tabIndex={0} onKeyDown={onKey} onWheel={onWheel} onPointerDown={onBgDown} onContextMenu={(e) => addMenu(e, toLocal(e.clientX, e.clientY))}>
      <div className="s3d-nodes-tools" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="ui-btn sm" onClick={(e) => addMenu(e)}>
          <Icon name="plus" size={14} /> Node
        </button>
        <button type="button" className="ui-btn sm ghost" onClick={fit} title="Alles zeigen">
          <Icon name="maximize" size={14} /> Einpassen
        </button>
        {(sel.node || sel.link) && (
          <button type="button" className="ui-btn sm ghost" onClick={() => (sel.node ? removeNode(sel.node) : sel.link && removeLink(sel.link))} title="Entf">
            <Icon name="trash" size={14} /> Löschen
          </button>
        )}
        {emptyHint && <span className="s3d-nodes-hint">{emptyHint}</span>}
      </div>
      <div className="s3d-nodes-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <svg className="s3d-nodes-links" width="4000" height="4000" style={{ left: -2000, top: -2000 }} viewBox="-2000 -2000 4000 4000">
          {graph.links.map((l) => {
            const a = nodeById.get(l.from);
            const b = nodeById.get(l.to);
            const da = a && defOf(a.type);
            const db = b && defOf(b.type);
            if (!a || !b || !da || !db) return null;
            const type = da.outputs.find((s) => s.id === l.fromSocket)?.type ?? 'value';
            const d = curve(outPos(a, da, l.fromSocket), inPos(b, db, l.toSocket));
            return (
              <g key={l.id}>
                <path
                  d={d}
                  className="s3d-link-hit"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSel({ link: l.id });
                  }}
                  onContextMenu={(e) => {
                    e.stopPropagation();
                    openContextMenu(e, [{ label: 'Verbindung lösen', icon: 'close', danger: true, onSelect: () => removeLink(l.id) }]);
                  }}
                />
                <path d={d} className={`s3d-link ${sel.link === l.id ? 'sel' : ''}`} stroke={SOCKET_COLOR[type]} />
              </g>
            );
          })}
          {drag && dragFrom && dragDef && <path d={curve(outPos(dragFrom, dragDef, drag.socket), { x: drag.x, y: drag.y })} className="s3d-link drag" stroke={SOCKET_COLOR[drag.type]} />}
        </svg>
        {graph.nodes.map((n) => {
          const def = defOf(n.type);
          if (!def) return null;
          return (
            <div
              key={n.id}
              className={`s3d-node ${sel.node === n.id ? 'sel' : ''} ${def.output ? 'out' : ''}`}
              style={{ left: n.x, top: n.y, width: NODE_W }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSel({ node: n.id });
              }}
              onContextMenu={(e) => {
                e.stopPropagation();
                openContextMenu(e, [
                  { label: 'Duplizieren', icon: 'copy', disabled: !!def.output, onSelect: () => onChange({ ...live.current, nodes: [...live.current.nodes, { ...n, id: uid('n'), x: n.x + 30, y: n.y + 30, params: { ...n.params } }] }, 'Node duplizieren') },
                  { label: 'Löschen', icon: 'trash', danger: true, disabled: !!def.output, onSelect: () => removeNode(n.id) },
                ]);
              }}
            >
              <div className="s3d-node-head" onPointerDown={(e) => beginNodeDrag(e, n)}>
                <span>{def.label}</span>
                <small>{def.category}</small>
              </div>
              {def.outputs.map((s) => (
                <div key={`o-${s.id}`} className="s3d-node-row out">
                  <span>{s.label}</span>
                  <i className="s3d-sock" style={{ background: SOCKET_COLOR[s.type] }} onPointerDown={(e) => beginLinkDrag(e, n.id, s.id, s.type)} title={`${s.label} verbinden`} />
                </div>
              ))}
              {def.inputs.map((s) => {
                const linked = graph.links.some((l) => l.to === n.id && l.toSocket === s.id);
                return (
                  <div key={`i-${s.id}`} className={`s3d-node-row in ${linked ? 'linked' : ''}`}>
                    <i
                      className="s3d-sock"
                      data-in={s.id}
                      data-node={n.id}
                      data-type={s.type}
                      style={{ background: SOCKET_COLOR[s.type] }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (linked) beginInputDrag(e, n, s.id);
                      }}
                    />
                    <span>{s.label}</span>
                  </div>
                );
              })}
              {def.params.length > 0 && (
                <div className="s3d-node-params" onPointerDown={(e) => e.stopPropagation()}>
                  {def.params.map((p) => {
                    const v = n.params[p.id] ?? (p as { def: unknown }).def;
                    if (p.kind === 'number')
                      return <NumField key={p.id} label={p.label} value={Number(v)} step={p.step} min={p.min} max={p.max} digits={3} onChange={(x, final) => setParam(n, p.id, x, final)} />;
                    if (p.kind === 'color')
                      return (
                        <label key={p.id} className="s3d-node-color">
                          <span>{p.label}</span>
                          <input type="color" value={String(v)} onChange={(e) => setParam(n, p.id, e.target.value, false)} />
                        </label>
                      );
                    if (p.kind === 'select')
                      return (
                        <label key={p.id} className="s3d-node-select">
                          <span>{p.label}</span>
                          <select className="ui-select" value={String(v)} onChange={(e) => setParam(n, p.id, e.target.value)}>
                            {p.options.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    if (p.kind === 'bool')
                      return (
                        <label key={p.id} className="s3d-node-bool">
                          <input type="checkbox" checked={!!v} onChange={(e) => setParam(n, p.id, e.target.checked)} />
                          <span>{p.label}</span>
                        </label>
                      );
                    return (
                      <label key={p.id} className="s3d-node-text">
                        <span>{p.label}</span>
                        <input className="ui-input" defaultValue={String(v)} onBlur={(e) => e.target.value !== v && setParam(n, p.id, e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
