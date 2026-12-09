// Central action registry. Apps expose functions here once; the assistant,
// voice commands, AIR Control panels and gestures all call the same actions.
// Critical actions triggered by anything other than a direct click must be
// confirmed by the user.
import { logAction, type LogSource } from './actionlog';
import { confirmDialog } from './dialogs';
import { createStore } from './store';

export interface ActionParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
  required?: boolean;
  enum?: string[];
}

export interface ActionResult {
  ok: boolean;
  message?: string;
  data?: unknown;
}

export interface ActionDef {
  /** Namespaced id, e.g. "notes.create" or "system.openApp". */
  id: string;
  title: string;
  description: string;
  category?: string;
  params?: ActionParam[];
  /** Deletes data, sends data out, or changes something hard to undo. */
  critical?: boolean;
  /** Offered in AIR Control and the launcher (default true). */
  userVisible?: boolean;
  /** Only reads state and changes nothing (the AI may call it without extra confirmation). */
  readOnly?: boolean;
  run: (params: Record<string, unknown>) => Promise<ActionResult | void> | ActionResult | void;
}

const registry = new Map<string, ActionDef>();
export const actionsVersion = createStore({ v: 0 });

export function registerAction(def: ActionDef): () => void {
  registry.set(def.id, def);
  actionsVersion.set((s) => ({ v: s.v + 1 }));
  return () => {
    if (registry.get(def.id) === def) {
      registry.delete(def.id);
      actionsVersion.set((s) => ({ v: s.v + 1 }));
    }
  };
}

export function getAction(id: string): ActionDef | undefined {
  return registry.get(id);
}

export function listActions(): ActionDef[] {
  return [...registry.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function validate(def: ActionDef, params: Record<string, unknown>): string | null {
  for (const p of def.params ?? []) {
    const v = params[p.name];
    if (v === undefined || v === null || v === '') {
      if (p.required) return `Parameter "${p.name}" fehlt`;
      continue;
    }
    if (p.type === 'number' && typeof v !== 'number') {
      const n = Number(v);
      if (Number.isNaN(n)) return `Parameter "${p.name}" muss eine Zahl sein`;
      params[p.name] = n;
    }
    if (p.type === 'boolean' && typeof v !== 'boolean') params[p.name] = v === 'true' || v === true;
    if (p.type === 'string' && typeof v !== 'string') params[p.name] = String(v);
    if (p.enum && !p.enum.includes(String(params[p.name]))) return `"${p.name}" muss einer von ${p.enum.join(', ')} sein`;
  }
  return null;
}

export async function runAction(
  id: string,
  params: Record<string, unknown> = {},
  source: LogSource = 'user',
): Promise<ActionResult> {
  const def = registry.get(id);
  if (!def) return { ok: false, message: `Unbekannte Aktion: ${id}` };
  const p = { ...params };
  const err = validate(def, p);
  if (err) return { ok: false, message: err };
  if (def.critical && source !== 'user') {
    const ok = await confirmDialog({
      title: 'Aktion bestätigen',
      message: `${sourceLabel(source)} möchte "${def.title}" ausführen.`,
      details: [def.description, ...Object.entries(p).map(([k, v]) => `${k}: ${String(v).slice(0, 200)}`)],
      confirmLabel: 'Ausführen',
      danger: true,
    });
    if (!ok) {
      logAction(def.category ?? 'aktion', `Abgelehnt: ${def.title}`, { level: 'warn', source });
      return { ok: false, message: 'Vom Benutzer abgelehnt' };
    }
  }
  try {
    const res = (await def.run(p)) ?? { ok: true };
    logAction(def.category ?? 'aktion', `${def.title}${res.message ? ': ' + res.message : ''}`, {
      level: def.critical ? 'critical' : 'info',
      source,
    });
    return res;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logAction(def.category ?? 'aktion', `Fehler bei ${def.title}: ${message}`, { level: 'error', source });
    return { ok: false, message };
  }
}

function sourceLabel(s: LogSource): string {
  switch (s) {
    case 'ai':
      return 'Der KI-Assistent';
    case 'voice':
      return 'Ein Sprachbefehl';
    case 'gesture':
      return 'Eine Geste';
    case 'aircontrol':
      return 'Ein AIR-Control-Panel';
    default:
      return 'INFINITI';
  }
}
