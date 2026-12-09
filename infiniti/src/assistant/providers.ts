// Exchangeable AI providers. Nothing here holds a secret: Claude inside the
// Claude app needs no key, the browser's on-device model needs none, and
// OpenAI-compatible endpoints are either local (Ollama, LM Studio) or the
// INFINITI proxy (server/ai-proxy.mjs) that keeps the provider key on the
// server. An optional personal key can be entered for the current session
// only; it lives in memory and is never written to storage.
import { logAction } from '../core/actionlog';
import { confirmDialog } from '../core/dialogs';
import { requestPermission, setSensorActive } from '../core/permissions';
import { claudeCap, isArtifact } from '../core/platform';
import { getSettings, updateSettings } from '../core/settings';
import { createStore } from '../core/store';
import { localDateStamp, parseJSON, safeStorage, uid } from '../core/util';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (input: Record<string, unknown>) => Promise<unknown>;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  system: string;
  messages: ChatTurn[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText?: (full: string) => void;
}

export type ProviderId = 'claude' | 'builtin' | 'openai';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Data stays on this device. */
  local: boolean;
  /** Supports tool calls (app control). */
  tools: boolean;
}

export type AIErrorCode = 'not_granted' | 'rate_limited' | 'limit' | 'denied' | 'unavailable' | 'failed' | 'cancelled' | 'config';

export class AIError extends Error {
  constructor(
    message: string,
    public code: AIErrorCode,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ usage

const USAGE_KEY = 'infiniti.ai.usage.v1';
export const usageStore = createStore<{ day: string; count: number }>(
  (() => {
    const u = parseJSON<{ day: string; count: number }>(safeStorage.get(USAGE_KEY), { day: localDateStamp(), count: 0 });
    return u.day === localDateStamp() ? u : { day: localDateStamp(), count: 0 };
  })(),
);

export function usageToday(): number {
  const u = usageStore.get();
  return u.day === localDateStamp() ? u.count : 0;
}

function bumpUsage() {
  const day = localDateStamp();
  const u = usageStore.get();
  const next = { day, count: (u.day === day ? u.count : 0) + 1 };
  usageStore.replace(next);
  safeStorage.set(USAGE_KEY, JSON.stringify(next));
}

// ------------------------------------------------------------------ session key

let sessionKey = '';
export const keyStore = createStore({ hasKey: false });

/** Personal API key for this session only (memory, never persisted). */
export function setSessionKey(key: string) {
  sessionKey = key.trim();
  keyStore.set({ hasKey: !!sessionKey });
  logAction('ki', sessionKey ? 'Sitzungsschlüssel gesetzt (nur im Arbeitsspeicher)' : 'Sitzungsschlüssel entfernt', { level: 'warn' });
}

// ------------------------------------------------------------------ helpers

export function isLoopbackUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch {
    return false;
  }
}

export function chatUrl(endpoint: string): string {
  const e = endpoint.trim().replace(/\/+$/, '');
  return /\/chat\/completions$/.test(e) ? e : `${e}/chat/completions`;
}

/** Merge consecutive turns of the same role and drop leading assistant turns. */
export function normalizeTurns(turns: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    if (!t.content.trim()) continue;
    if (!out.length && t.role === 'assistant') continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += '\n\n' + t.content;
    else out.push({ ...t });
  }
  return out;
}

/** Tool names must match ^[a-zA-Z0-9_-]{1,64}$ for all providers. */
export function toolName(actionId: string): string {
  return actionId.replace(/\./g, '__').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

// ------------------------------------------------------------------ built-in (browser on-device model)

type BuiltinState = 'available' | 'downloadable' | 'downloading' | 'unavailable';
const LM_OPTS = { expectedInputs: [{ type: 'text', languages: ['de', 'en'] }], expectedOutputs: [{ type: 'text', languages: ['de'] }] };

function lm(): any {
  return (globalThis as any).LanguageModel;
}

export async function builtinAvailability(): Promise<BuiltinState> {
  const L = lm();
  if (!L?.availability || isArtifact()) return 'unavailable';
  try {
    const a = await L.availability(LM_OPTS);
    if (a !== 'unavailable') return a;
  } catch {
    /* options not supported, try without */
  }
  try {
    return await L.availability();
  } catch {
    return 'unavailable';
  }
}

/** Download the on-device model. Must be called from a click. */
export async function downloadBuiltin(onProgress: (p: number) => void): Promise<boolean> {
  const L = lm();
  if (!L?.create) return false;
  try {
    const s = await L.create({
      ...LM_OPTS,
      monitor(m: any) {
        m.addEventListener('downloadprogress', (e: any) => onProgress(Number(e.loaded) || 0));
      },
    });
    s.destroy?.();
    return true;
  } catch {
    return false;
  }
}

async function chatBuiltin(req: ChatRequest): Promise<string> {
  const L = lm();
  if (!L?.create) throw new AIError('Das Browser-Modell ist nicht verfügbar.', 'unavailable');
  const turns = normalizeTurns(req.messages);
  const last = turns.pop();
  if (!last || last.role !== 'user') throw new AIError('Keine Frage', 'failed');
  let session: any;
  try {
    session = await L.create({
      ...LM_OPTS,
      signal: req.signal,
      initialPrompts: [{ role: 'system', content: req.system }, ...turns.map((t) => ({ role: t.role, content: t.content }))],
    });
  } catch {
    session = await L.create({ signal: req.signal, initialPrompts: [{ role: 'system', content: req.system }, ...turns] });
  }
  try {
    let full = '';
    if (typeof session.promptStreaming === 'function') {
      const stream = session.promptStreaming(last.content, { signal: req.signal });
      for await (const chunk of stream as AsyncIterable<string>) {
        // Older implementations stream the whole text, newer ones deltas.
        full = full && chunk.startsWith(full) ? chunk : full + chunk;
        req.onText?.(full);
      }
    } else {
      full = await session.prompt(last.content, { signal: req.signal });
      req.onText?.(full);
    }
    return full;
  } finally {
    session.destroy?.();
  }
}

// ------------------------------------------------------------------ Claude (artifact host)

async function chatClaude(req: ChatRequest): Promise<string> {
  const sample = await claudeCap<any>('sample');
  if (!sample) throw new AIError('Claude ist in dieser Ansicht nicht verfügbar.', 'unavailable');
  const turns = normalizeTurns(req.messages);
  const input = [
    { role: 'user', content: `${req.system}\n\nAntworte ab jetzt direkt auf die folgenden Nachrichten.` },
    { role: 'assistant', content: 'Verstanden.' },
    ...turns,
  ];
  try {
    const res = await sample(input, {
      cache: false,
      signal: req.signal,
      onText: ({ text }: { text: string }) => {
        if (text && !/^Thinking\.*$/i.test(text.trim())) req.onText?.(text);
      },
      tools: req.tools.length
        ? req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
            execute: (inp: Record<string, unknown>) => t.run(inp ?? {}),
          }))
        : undefined,
    });
    return String(res?.text ?? '');
  } catch (e: any) {
    const code = e?.code as string | undefined;
    if (code === 'not_granted') throw new AIError('Claude-Anfragen wurden in dieser Ansicht nicht erlaubt.', 'not_granted');
    if (code === 'rate_limited') throw new AIError('Claude ist gerade ausgelastet oder das Kontingent ist erreicht. Bitte später erneut versuchen.', 'rate_limited');
    if (code === 'cancelled' || e?.name === 'AbortError') throw new AIError('Abgebrochen', 'cancelled');
    throw new AIError(e?.message ? `Claude: ${e.message}` : 'Claude hat nicht geantwortet.', 'failed');
  }
}

// ------------------------------------------------------------------ OpenAI-compatible endpoints

async function* sse(res: Response): AsyncGenerator<any> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        yield JSON.parse(data);
      } catch {
        /* keep-alive or partial line */
      }
    }
  }
}

async function chatOpenAI(req: ChatRequest): Promise<string> {
  const { endpoint, model } = getSettings().ai;
  if (!endpoint) throw new AIError('Kein Endpunkt eingerichtet (Einstellungen > KI).', 'config');
  const url = chatUrl(endpoint);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionKey) headers.Authorization = `Bearer ${sessionKey}`;
  const byName = new Map(req.tools.map((t) => [t.name, t]));
  const msgs: any[] = [{ role: 'system', content: req.system }, ...normalizeTurns(req.messages)];
  let shown = '';
  for (let round = 0; round < 6; round++) {
    const body: any = { messages: msgs, stream: true, temperature: 0.4 };
    if (model) body.model = model;
    if (req.tools.length) body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: req.signal });
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new AIError('Abgebrochen', 'cancelled');
      throw new AIError(`Endpunkt nicht erreichbar (${new URL(url).host}). Läuft der Dienst und erlaubt er diese Herkunft (CORS)?`, 'failed');
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      if (res.status === 401 || res.status === 403) throw new AIError(`Zugriff verweigert (${res.status}). Schlüssel oder Proxy prüfen.`, 'denied');
      if (res.status === 429) throw new AIError('Kontingent des Anbieters erreicht (429). Bitte später erneut versuchen.', 'rate_limited');
      throw new AIError(`Fehler ${res.status} vom Endpunkt${detail ? ': ' + detail : ''}`, 'failed');
    }
    let text = '';
    const calls: { id: string; name: string; args: string }[] = [];
    if ((res.headers.get('content-type') ?? '').includes('text/event-stream') && res.body) {
      for await (const ev of sse(res)) {
        const delta = ev?.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === 'string' && delta.content) {
          text += delta.content;
          req.onText?.(shown + text);
        }
        for (const tc of delta.tool_calls ?? []) {
          const i = typeof tc.index === 'number' ? tc.index : calls.length;
          calls[i] ??= { id: '', name: '', args: '' };
          if (tc.id) calls[i].id = tc.id;
          if (tc.function?.name) calls[i].name += tc.function.name;
          if (tc.function?.arguments) calls[i].args += tc.function.arguments;
        }
      }
    } else {
      const j = await res.json();
      const m = j?.choices?.[0]?.message ?? {};
      text = typeof m.content === 'string' ? m.content : '';
      req.onText?.(shown + text);
      for (const tc of m.tool_calls ?? []) calls.push({ id: tc.id ?? '', name: tc.function?.name ?? '', args: tc.function?.arguments ?? '{}' });
    }
    const real = calls.filter(Boolean);
    if (!real.length) return shown + text;
    shown += text ? text + '\n\n' : '';
    const withIds = real.map((c) => ({ ...c, id: c.id || uid('call') }));
    msgs.push({
      role: 'assistant',
      content: text || null,
      tool_calls: withIds.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })),
    });
    for (const c of withIds) {
      const tool = byName.get(c.name);
      let out: unknown;
      try {
        out = tool ? await tool.run(parseJSON<Record<string, unknown>>(c.args, {})) : { ok: false, error: `Unbekanntes Werkzeug ${c.name}` };
      } catch (e) {
        out = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      msgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out).slice(0, 12000) });
    }
  }
  return shown + '\n(Zu viele Werkzeugaufrufe, abgebrochen.)';
}

// ------------------------------------------------------------------ selection

export interface ProviderStatus {
  info: ProviderInfo;
  ready: boolean;
  reason: string;
}

const INFO: Record<ProviderId, ProviderInfo> = {
  claude: { id: 'claude', label: 'Claude (in der Claude-App)', local: false, tools: true },
  builtin: { id: 'builtin', label: 'Browser-KI auf diesem Gerät', local: true, tools: false },
  openai: { id: 'openai', label: 'Eigener Endpunkt (OpenAI-kompatibel)', local: false, tools: true },
};

export function providerInfo(id: ProviderId): ProviderInfo {
  if (id === 'openai') {
    const ep = getSettings().ai.endpoint;
    const local = !!ep && isLoopbackUrl(ep);
    return { ...INFO.openai, local, label: local ? `Lokaler Endpunkt (${new URL(ep).host})` : ep ? `Endpunkt ${safeHost(ep)}` : INFO.openai.label };
  }
  return INFO[id];
}

function safeHost(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return u.slice(0, 40);
  }
}

export async function providerStatuses(): Promise<ProviderStatus[]> {
  const out: ProviderStatus[] = [];
  const sample = isArtifact() ? await claudeCap('sample') : null;
  out.push({
    info: INFO.claude,
    ready: !!sample,
    reason: sample ? 'Bereit. Läuft über dein Claude-Konto, beim ersten Mal fragt Claude nach Zustimmung.' : isArtifact() ? 'In dieser Ansicht nicht freigegeben.' : 'Nur verfügbar, wenn INFINITI in der Claude-App läuft.',
  });
  const b = await builtinAvailability();
  out.push({
    info: INFO.builtin,
    ready: b === 'available',
    reason:
      b === 'available'
        ? 'Bereit. Läuft offline auf diesem Gerät, kostenlos.'
        : b === 'downloadable'
          ? 'Verfügbar nach einmaligem Download des Modells.'
          : b === 'downloading'
            ? 'Modell wird heruntergeladen.'
            : 'Dieser Browser bietet kein eingebautes Sprachmodell.',
  });
  const ep = getSettings().ai.endpoint;
  out.push({
    info: providerInfo('openai'),
    ready: !!ep && !isArtifact(),
    reason: isArtifact() ? 'In der Claude-App nicht erreichbar (Netzwerk gesperrt).' : ep ? 'Eingerichtet.' : 'Kein Endpunkt eingetragen.',
  });
  return out;
}

/** The provider used for the next request, or null with the reason. */
export async function resolveProvider(): Promise<{ id: ProviderId } | { id: null; reason: string }> {
  const choice = getSettings().ai.provider;
  if (choice === 'off') return { id: null, reason: 'Die KI ist in den Einstellungen ausgeschaltet.' };
  const st = await providerStatuses();
  const ready = (id: ProviderId) => st.find((s) => s.info.id === id)!;
  if (choice !== 'auto') {
    const s = ready(choice);
    return s.ready ? { id: choice } : { id: null, reason: `${s.info.label}: ${s.reason}` };
  }
  for (const id of ['claude', 'builtin', 'openai'] as ProviderId[]) if (ready(id).ready) return { id };
  return { id: null, reason: 'Kein KI-Dienst eingerichtet.' };
}

// A loopback endpoint can still be the INFINITI AI proxy (server/ai-proxy.mjs),
// which forwards requests to an online provider. It says so on /health.
const proxyCache = new Map<string, Promise<{ provider: string; local: boolean } | null>>();

/** If the endpoint is the INFINITI AI proxy: the provider behind it. */
export function proxyUpstream(endpoint: string): Promise<{ provider: string; local: boolean } | null> {
  let p = proxyCache.get(endpoint);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(new URL('/health', new URL(endpoint).origin), { signal: AbortSignal.timeout(1500), cache: 'no-store' });
        if (!r.ok) return null;
        const j = await r.json();
        if (!j || j.name !== 'INFINITI AI-Proxy' || typeof j.provider !== 'string') return null;
        return { provider: j.provider.slice(0, 60), local: j.local === true };
      } catch {
        return null;
      }
    })();
    proxyCache.set(endpoint, p);
    // Not reachable right now: try again on a later request.
    void p.then((v) => v === null && setTimeout(() => proxyCache.delete(endpoint), 10_000));
  }
  return p;
}

/** Provider info with the real destination of a local proxy resolved. */
export async function resolvedInfo(id: ProviderId): Promise<ProviderInfo> {
  const info = providerInfo(id);
  if (id !== 'openai' || !info.local) return info;
  const up = await proxyUpstream(getSettings().ai.endpoint);
  if (!up) return info;
  return { ...info, local: up.local, label: `INFINITI-Proxy, weiter an ${up.provider}` };
}

/** Consent, cost and limit checks, then the request. */
export async function chat(id: ProviderId, req: ChatRequest, source: 'user' | 'voice' = 'user'): Promise<string> {
  const info = await resolvedInfo(id);
  const s = getSettings().ai;
  if (!info.local) {
    if (usageToday() >= s.dailyLimit) {
      throw new AIError(`Tageslimit von ${s.dailyLimit} KI-Anfragen erreicht. Du kannst es unter Einstellungen > KI ändern.`, 'limit');
    }
    if (id === 'openai' && !s.costConsent) {
      const ok = await confirmDialog({
        title: 'Externer KI-Endpunkt',
        message: `Anfragen gehen an ${info.label.startsWith('INFINITI-Proxy') ? info.label.replace('INFINITI-Proxy, weiter an ', '') : safeHost(s.endpoint)}. Je nach Anbieter und Tarif können dort Kosten entstehen.`,
        details: [
          'INFINITI selbst kauft nichts und schließt keine Abos ab.',
          `Tageslimit: ${s.dailyLimit} Anfragen (änderbar in Einstellungen > KI).`,
          'Kostenlose Kontingente der Anbieter sind begrenzt und können sich ändern.',
        ],
        confirmLabel: 'Verstanden, fortfahren',
      });
      if (!ok) throw new AIError('Abgebrochen: Kostenhinweis nicht bestätigt.', 'denied');
      updateSettings('ai', { costConsent: true });
    }
    const granted = await requestPermission('ai', `Deine Nachricht und der nötige Kontext werden an ${info.label} gesendet.`, source);
    if (!granted) throw new AIError('Die KI-Nutzung wurde nicht erlaubt.', 'denied');
  }
  setSensorActive('ai', true);
  try {
    if (!info.local) bumpUsage();
    if (id === 'claude') return await chatClaude(req);
    if (id === 'builtin') return await chatBuiltin({ ...req, tools: [] });
    return await chatOpenAI(req);
  } catch (e: any) {
    if (e instanceof AIError) throw e;
    if (e?.name === 'AbortError') throw new AIError('Abgebrochen', 'cancelled');
    throw new AIError(e?.message ?? String(e), 'failed');
  } finally {
    setSensorActive('ai', false);
  }
}
