// The assistant: understands typed and spoken requests, runs local commands
// offline, researches on Wikipedia and talks to the configured AI provider
// with INFINITI's actions as tools. Every step shows up in the orb state.
import { allApps, appForFile, getApp } from '../apps/registry';
import { logAction } from '../core/actionlog';
import { getAction, listActions, runAction, type ActionDef } from '../core/actions';
import { getAudioContext, getMasterInput } from '../core/audio';
import { confirmDialog } from '../core/dialogs';
import { registerStopper, triggerKillSwitch } from '../core/killswitch';
import { notify } from '../core/notifications';
import { canUseNetwork, OS_LABEL, platformStore, speak, stopSpeaking } from '../core/platform';
import { getSettings, updateSettings } from '../core/settings';
import { joinPath, vfs } from '../core/storage/vfs';
import { createStore } from '../core/store';
import { parseJSON, safeStorage, uid } from '../core/util';
import { setWakeWord, toggleHands } from '../input/controller';
import { handStatus, stopHands } from '../input/hands/service';
import { listenOnce, setVoiceHandler } from '../input/voice/engine';
import { voiceStore } from '../input/voice/state';
import { closeAll, closeWindow, minimizeAll, openApp, openFile, tileWindows, wmStore } from '../shell/wm';
import { GUARD_RULES, Taint, wrapUntrusted } from './guard';
import { formatNumber, parseIntent, researchQuery, type AppInfo, type Intent } from './intents';
import { AIError, chat, resolveProvider, resolvedInfo, toolName, type ChatTurn, type ProviderId, type ToolSpec } from './providers';
import { leadSentences, ResearchError, researchWeb, type ResearchSource } from './research';
import { assistantStore, setOrbState, type ChatMessage, type OrbState } from './state';

type Source = 'user' | 'voice';

interface Reply {
  text: string;
  tone?: 'success' | 'warning' | 'error' | 'idle';
  sources?: { title: string; url: string }[];
  actions?: { id: string; ok: boolean; message?: string }[];
  provider?: string;
  files?: string[];
  cta?: ChatMessage['cta'];
  /** Do not read this reply aloud. */
  silent?: boolean;
}

// ------------------------------------------------------------------ chat history

const CHAT_KEY = 'infiniti.chat.v1';
const MAX_MESSAGES = 80;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function persistChat() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const msgs = assistantStore.get().messages.filter((m) => !m.pending).slice(-MAX_MESSAGES);
    safeStorage.set(CHAT_KEY, JSON.stringify(msgs));
  }, 400);
}

function push(m: Omit<ChatMessage, 'id' | 't'>): ChatMessage {
  const msg: ChatMessage = { id: uid('msg'), t: Date.now(), ...m };
  assistantStore.set((s) => ({ messages: [...s.messages, msg].slice(-MAX_MESSAGES) }));
  persistChat();
  return msg;
}

function patch(id: string, p: Partial<ChatMessage>) {
  assistantStore.set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...p } : m)) }));
  persistChat();
}

export function clearChat() {
  assistantStore.set({ messages: [] });
  safeStorage.remove(CHAT_KEY);
  logAction('ki', 'Chatverlauf gelöscht');
}

// ------------------------------------------------------------------ timers

export interface TimerEntry {
  id: string;
  label: string;
  ends: number;
  seconds: number;
}

export const timerStore = createStore<{ timers: TimerEntry[] }>({ timers: [] });
const timerHandles = new Map<string, ReturnType<typeof setTimeout>>();

function chime() {
  try {
    const ctx = getAudioContext();
    const out = getMasterInput();
    [0, 0.22, 0.44].forEach((d, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = [880, 1175, 1568][i];
      const t = ctx.currentTime + d;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.55);
    });
  } catch {
    /* audio unavailable */
  }
}

export function startTimer(seconds: number, label: string): TimerEntry {
  const entry: TimerEntry = { id: uid('tmr'), label, seconds, ends: Date.now() + seconds * 1000 };
  timerStore.set((s) => ({ timers: [...s.timers, entry] }));
  timerHandles.set(
    entry.id,
    setTimeout(() => {
      timerHandles.delete(entry.id);
      timerStore.set((s) => ({ timers: s.timers.filter((t) => t.id !== entry.id) }));
      chime();
      notify({ title: 'Timer abgelaufen', body: label, tone: 'success', appId: 'assistant', duration: 12000 });
      setOrbState('success');
      if (getSettings().voice.speak) void speak(`Dein Timer ${label === 'Timer' ? '' : 'für ' + label + ' '}ist abgelaufen.`, getSettings().voice.language);
    }, seconds * 1000),
  );
  logAction('assistent', `Timer gestellt: ${label} (${formatDuration(seconds)})`);
  return entry;
}

export function cancelTimer(id: string) {
  const h = timerHandles.get(id);
  if (h) clearTimeout(h);
  timerHandles.delete(id);
  timerStore.set((s) => ({ timers: s.timers.filter((t) => t.id !== id) }));
}

export function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} ${h === 1 ? 'Stunde' : 'Stunden'}`);
  if (m) parts.push(`${m} ${m === 1 ? 'Minute' : 'Minuten'}`);
  if (s || !parts.length) parts.push(`${s} ${s === 1 ? 'Sekunde' : 'Sekunden'}`);
  return parts.join(' ');
}

// ------------------------------------------------------------------ helpers

function appInfos(): AppInfo[] {
  return allApps()
    .filter((a) => !a.hidden)
    .map((a) => ({ id: a.id, name: a.name, keywords: a.keywords }));
}

function appName(id: string): string {
  return getApp(id)?.name ?? id;
}

const HELP = [
  'Das verstehe ich auch ohne Internet:',
  '- **Apps und Fenster:** "Öffne Notizen", "Schließe die Galerie", "Ordne die Fenster an", "Zeig den Desktop"',
  '- **System:** "Dunkles Design", "Lautstärke 40 Prozent", "Leiser", "Handsteuerung an", "Not-Aus"',
  '- **Alltag:** "Notiz: Milch kaufen", "Timer 5 Minuten für Tee", "Was ist 12 mal 7?", "Wie spät ist es?"',
  '- **Dateien:** "Suche Datei Rechnung"',
  '- **Kreativ:** "Spiele C-Dur", "Tempo 120", "Füge einen Würfel hinzu"',
  '- **Wissen:** "Recherchiere Quantencomputer", "Was ist ein Quasar?" (Wikipedia, mit deiner Erlaubnis)',
  '',
  'Mit eingerichteter KI beantworte ich freie Fragen, schreibe Texte und steuere Apps für dich.',
].join('\n');

function nowText(): string {
  return new Date().toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

let lastActivity = Date.now();
function wake() {
  lastActivity = Date.now();
  if (assistantStore.get().state === 'sleep') setOrbState('idle');
}

// ------------------------------------------------------------------ local intents

async function createNote(title: string, text: string, source: Source): Promise<Reply> {
  const t = title.trim() || 'Neue Notiz';
  if (getAction('notes.create')) {
    const r = await runAction('notes.create', { title: t, text }, source);
    return r.ok ? { text: `Notiz "${t}" ist angelegt.`, tone: 'success', actions: [{ id: 'notes.create', ok: true }] } : { text: `Notiz konnte nicht angelegt werden: ${r.message}`, tone: 'error' };
  }
  const name = vfs.uniqueName('/Notizen', `${t.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Notiz'}.md`);
  const path = joinPath('/Notizen', name);
  await vfs.write(path, `# ${t}\n\n${text}\n`, { mime: 'text/markdown' });
  if (appForFile(path)) openFile(path, source);
  return { text: `Notiz "${t}" gespeichert unter ${path}.`, tone: 'success', files: [path] };
}

async function execIntent(intent: Intent, source: Source): Promise<Reply | null> {
  const s = getSettings();
  switch (intent.kind) {
    case 'openApp': {
      if (intent.appId) {
        openApp(intent.appId, undefined, source);
        return { text: `${appName(intent.appId)} ist geöffnet.`, tone: 'success' };
      }
      const hits = (await vfs.search(intent.target, { limit: 6 })).filter((n) => n.kind === 'file');
      if (hits.length === 1) {
        const p = vfs.pathOf(hits[0]);
        openFile(p, source);
        return { text: `Ich habe ${hits[0].name} geöffnet.`, tone: 'success', files: [p] };
      }
      if (hits.length > 1) return { text: `Ich habe keine App "${intent.target}" gefunden, aber diese Dateien:`, files: hits.map((h) => vfs.pathOf(h)), tone: 'idle' };
      return {
        text: `Ich kenne keine App "${intent.target}". Verfügbar sind: ${appInfos().map((a) => a.name).join(', ')}.`,
        tone: 'warning',
      };
    }
    case 'closeApp': {
      if (!intent.appId) return { text: `Ich kenne keine App "${intent.target}".`, tone: 'warning' };
      const wins = wmStore.get().windows.filter((w) => w.appId === intent.appId);
      if (!wins.length) return { text: `${appName(intent.appId)} ist nicht geöffnet.`, tone: 'idle' };
      let closed = 0;
      for (const w of wins) if (await closeWindow(w.id)) closed++;
      return { text: closed ? `${appName(intent.appId)} ist geschlossen.` : 'Schließen abgebrochen.', tone: closed ? 'success' : 'warning' };
    }
    case 'closeAll':
      await closeAll();
      return { text: 'Alle Fenster sind geschlossen.', tone: 'success' };
    case 'minimizeAll':
      minimizeAll();
      return { text: 'Alle Fenster sind minimiert.', tone: 'success' };
    case 'tile':
      tileWindows();
      return { text: 'Fenster angeordnet.', tone: 'success' };
    case 'theme':
      updateSettings('theme', intent.mode);
      return { text: intent.mode === 'dark' ? 'Dunkles Design ist aktiv.' : intent.mode === 'light' ? 'Helles Design ist aktiv.' : 'Das Design folgt jetzt dem System.', tone: 'success' };
    case 'volume': {
      const cur = Math.round(s.audio.master * 100);
      const next = Math.max(0, Math.min(100, intent.percent ?? cur + (intent.delta ?? 0)));
      updateSettings('audio', { master: next / 100 });
      return { text: next === 0 ? 'Ton ist stumm.' : `Lautstärke: ${next} %.`, tone: 'success' };
    }
    case 'hands': {
      const st = handStatus.get().state;
      const running = st === 'running' || st === 'loading';
      if (intent.on === running) return { text: running ? 'Die Handsteuerung läuft bereits.' : 'Die Handsteuerung ist bereits aus.', tone: 'idle' };
      if (!intent.on) {
        stopHands();
        return { text: 'Handsteuerung ist aus, die Kamera ist geschlossen.', tone: 'success' };
      }
      const ok = await toggleHands();
      return ok ? { text: 'Handsteuerung läuft. Zeige deine Hand in die Kamera.', tone: 'success' } : { text: handStatus.get().error ?? 'Die Handsteuerung konnte nicht starten.', tone: 'warning' };
    }
    case 'wakeWord':
      await setWakeWord(intent.on);
      return { text: intent.on ? 'Ich höre jetzt auf "INFINITI". Das Mikrofon bleibt dafür offen und ist in der Menüleiste sichtbar.' : 'Wake Word ist aus, das Mikrofon ist geschlossen.', tone: 'success' };
    case 'note':
      return createNote(intent.title, intent.text, source);
    case 'searchFiles': {
      const hits = await vfs.search(intent.query, { content: true, limit: 10 });
      if (!hits.length) return { text: `Keine Dateien zu "${intent.query}" gefunden.`, tone: 'idle' };
      return { text: `${hits.length} Treffer zu "${intent.query}":`, files: hits.map((h) => vfs.pathOf(h)), tone: 'success', silent: true };
    }
    case 'time':
      return { text: `Es ist ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.` };
    case 'date':
      return { text: `Heute ist ${new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.` };
    case 'math':
      return { text: `${intent.expr.replace(/\*/g, '×').replace(/\//g, ':').replace(/sqrt/g, '√')} = **${formatNumber(intent.value)}**`, tone: 'success' };
    case 'timer': {
      startTimer(intent.seconds, intent.label);
      return { text: `Timer für ${formatDuration(intent.seconds)} gestellt${intent.label !== 'Timer' ? ` (${intent.label})` : ''}.`, tone: 'success' };
    }
    case 'killSwitch': {
      const stopped = triggerKillSwitch('Assistent');
      return { text: `Not-Aus ausgelöst. Gestoppt: ${stopped.join(', ') || 'nichts war aktiv'}.`, tone: 'warning', silent: true };
    }
    case 'stop':
      stopSpeaking();
      return { text: 'Okay.', silent: true };
    case 'help':
      return { text: HELP, silent: true };
    case 'greeting':
      return { text: `Hallo${s.user.name ? ' ' + s.user.name : ''}! Wie kann ich helfen?` };
    case 'thanks':
      return { text: 'Gern geschehen!' };
    case 'settings':
      openApp('settings', intent.tab ? { tab: intent.tab } : undefined, source);
      return { text: 'Einstellungen sind geöffnet.', tone: 'success' };
    case 'action': {
      if (getAction(intent.id)) {
        const r = await runAction(intent.id, intent.params, source);
        return r.ok
          ? { text: r.message && r.message.length > 3 ? r.message : intent.say, tone: 'success', actions: [{ id: intent.id, ok: true, message: r.message }] }
          : { text: `Das hat nicht geklappt: ${r.message ?? 'unbekannter Fehler'}`, tone: 'warning', actions: [{ id: intent.id, ok: false, message: r.message }] };
      }
      if (intent.fallbackApp && getApp(intent.fallbackApp)) {
        openApp(intent.fallbackApp, undefined, source);
        return { text: `Ich habe ${appName(intent.fallbackApp)} geöffnet.`, tone: 'success' };
      }
      return null;
    }
    case 'research':
    case 'question':
    case 'none':
      return null;
  }
}

// ------------------------------------------------------------------ AI

const AI_EXCLUDED = new Set(['system.killSwitch', 'system.exit']);

interface TurnCtx {
  taint: Taint;
  actions: { id: string; ok: boolean; message?: string }[];
  sources: { title: string; url: string }[];
  signal: AbortSignal;
  replyId: string;
}

function paramSchema(def: ActionDef) {
  const props: Record<string, unknown> = {};
  for (const p of def.params ?? []) props[p.name] = { type: p.type, description: p.description, ...(p.enum ? { enum: p.enum } : {}) };
  return { type: 'object', properties: props, required: (def.params ?? []).filter((p) => p.required).map((p) => p.name) };
}

async function runTool(def: ActionDef, input: Record<string, unknown>, ctx: TurnCtx): Promise<unknown> {
  if (ctx.signal.aborted) throw new Error('Abgebrochen');
  if (ctx.taint.tainted && !def.readOnly && !def.critical) {
    const ok = await confirmDialog({
      title: 'KI-Aktion bestätigen',
      message: `Der Assistent hat externe Inhalte gelesen und möchte jetzt "${def.title}" ausführen.`,
      details: [...ctx.taint.reasons.map((r) => `Gelesen: ${r}`), ...Object.entries(input).map(([k, v]) => `${k}: ${String(v).slice(0, 160)}`)],
      confirmLabel: 'Ausführen',
    });
    if (!ok) {
      ctx.actions.push({ id: def.id, ok: false, message: 'abgelehnt' });
      patch(ctx.replyId, { actions: [...ctx.actions] });
      return { ok: false, error: 'Vom Benutzer abgelehnt' };
    }
  }
  setOrbState('working');
  const res = await runAction(def.id, input, 'ai');
  ctx.actions.push({ id: def.id, ok: res.ok, message: res.message });
  patch(ctx.replyId, { actions: [...ctx.actions] });
  let data: unknown = res.data;
  if (def.id === 'files.read' && res.ok) {
    ctx.taint.mark(`Datei ${String(input.path)}`);
    data = wrapUntrusted(`datei:${String(input.path)}`, String(res.data ?? ''), 12000);
  } else if (data !== undefined) {
    const json = JSON.stringify(data);
    if (json.length > 6000) data = json.slice(0, 6000) + ' ...';
  }
  setOrbState('thinking');
  return { ok: res.ok, message: res.message, data };
}

function buildTools(ctx: TurnCtx): ToolSpec[] {
  const tools: ToolSpec[] = listActions()
    .filter((a) => !AI_EXCLUDED.has(a.id))
    .map((def) => ({
      name: toolName(def.id),
      description: `${def.title}: ${def.description}`.slice(0, 900),
      parameters: paramSchema(def),
      run: (input) => runTool(def, input, ctx),
    }));
  if (canUseNetwork() && getSettings().ai.research) {
    tools.push({
      name: 'web_research',
      description: 'Sucht aktuelle Informationen bei Wikipedia (Deutsch, sonst Englisch). Liefert Auszüge mit Quellen-URLs. Nenne die Quellen in der Antwort.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Suchbegriff' } }, required: ['query'] },
      run: async (input) => {
        ctx.taint.mark('Wikipedia');
        setOrbState('researching');
        try {
          const r = await researchWeb(String(input.query ?? ''), { signal: ctx.signal, source: 'ai' });
          for (const s of r.sources) if (!ctx.sources.some((x) => x.url === s.url)) ctx.sources.push({ title: s.title, url: s.url });
          patch(ctx.replyId, { sources: [...ctx.sources] });
          return { results: r.sources.map((s) => ({ title: s.title, url: s.url, extract: wrapUntrusted(`wikipedia:${s.title}`, s.text, 2200) })) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        } finally {
          setOrbState('thinking');
        }
      },
    });
  }
  return tools;
}

function systemPrompt(withTools: boolean, research: boolean): string {
  const s = getSettings();
  const p = platformStore.get();
  const wins = wmStore.get().windows.map((w) => `${w.title} [${w.appId}${w.minimized ? ', minimiert' : ''}]`).join('; ') || 'keine';
  const apps = appInfos().map((a) => `${a.name} [${a.id}]`).join(', ');
  return [
    'Du bist der KI-Assistent von INFINITI, einer futuristischen Arbeitsumgebung, die im Browser oder als installierte Web-App läuft. Du erscheinst als leuchtender Pixel-Orb.',
    `Benutzer: ${s.user.name || 'unbekannt'}. Antworte auf Deutsch, freundlich, präzise und knapp (meist 1 bis 6 Sätze). Markdown ist erlaubt (fett, Listen, Code).`,
    `Jetzt: ${nowText()}. Betriebssystem: ${OS_LABEL[p.os]}. Umgebung: ${p.host === 'artifact' ? 'Claude-App (Kamera, Mikrofon und Internet gesperrt)' : 'Browser/Web-App'}.`,
    `Installierte Apps: ${apps}.`,
    `Offene Fenster: ${wins}.`,
    withTools
      ? 'Du kannst INFINITI über Werkzeuge steuern (Apps, Fenster, Design, Notizen, Dateien, Musik, 3D und mehr). Nutze sie nur, wenn der Benutzer etwas erledigt haben möchte, und sage danach kurz, was passiert ist. Kritische Aktionen bestätigt der Benutzer selbst in einem Dialog. Werkzeugnamen verwenden "__" statt Punkt.'
      : 'In diesem Modus kannst du keine Aktionen ausführen. Möchte der Benutzer etwas steuern, nenne den passenden Sprachbefehl, z. B. "Öffne Notizen" oder "Timer 5 Minuten".',
    research ? 'Für aktuelle oder spezielle Fakten nutze web_research und nenne die Quellen. ' : '',
    'Wenn du etwas nicht sicher weißt, sag es offen. Erfinde keine Fakten, Dateien oder Ergebnisse.',
    GUARD_RULES,
  ]
    .filter(Boolean)
    .join('\n');
}

function history(): ChatTurn[] {
  return assistantStore
    .get()
    .messages.filter((m) => !m.pending && !m.error && (m.role === 'user' || m.role === 'assistant') && m.text.trim())
    .slice(-12)
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.text.slice(0, 4000) }));
}

function aiErrorReply(e: unknown): Reply {
  if (e instanceof AIError) {
    if (e.code === 'cancelled') return { text: 'Abgebrochen.', tone: 'idle', silent: true };
    const cta = e.code === 'config' || e.code === 'denied' || e.code === 'limit' || e.code === 'not_granted' ? { label: 'KI-Einstellungen', app: 'settings', args: { tab: 'ai' } } : undefined;
    return { text: e.message, tone: e.code === 'rate_limited' || e.code === 'limit' ? 'warning' : 'error', cta };
  }
  return { text: `Fehler: ${e instanceof Error ? e.message : String(e)}`, tone: 'error' };
}

async function askAI(id: ProviderId, replyId: string, signal: AbortSignal, source: Source): Promise<Reply> {
  const info = await resolvedInfo(id);
  const ctx: TurnCtx = { taint: new Taint(), actions: [], sources: [], signal, replyId };
  const tools = info.tools ? buildTools(ctx) : [];
  const research = tools.some((t) => t.name === 'web_research');
  const text = await chat(
    id,
    {
      system: systemPrompt(tools.length > 0, research),
      messages: history(),
      tools,
      signal,
      onText: (t) => {
        if (assistantStore.get().state === 'thinking') setOrbState('working');
        patch(replyId, { text: t });
      },
    },
    source,
  );
  return {
    text: text.trim() || '(Keine Antwort erhalten.)',
    provider: info.label,
    sources: ctx.sources,
    actions: ctx.actions,
    tone: ctx.actions.some((a) => !a.ok) ? 'warning' : 'success',
  };
}

function sourceList(src: ResearchSource[]) {
  return src.map((s) => ({ title: s.title, url: s.url }));
}

async function doResearch(query: string, replyId: string, signal: AbortSignal, source: Source, provider: ProviderId | null): Promise<Reply> {
  setOrbState('researching');
  patch(replyId, { text: `Suche bei Wikipedia nach "${query}" ...` });
  const r = await researchWeb(query, { signal, source });
  if (provider) {
    setOrbState('thinking');
    const info = await resolvedInfo(provider);
    const material = r.sources.map((s) => wrapUntrusted(`wikipedia:${s.title} (${s.url})`, s.text, 2200)).join('\n\n');
    const text = await chat(
      provider,
      {
        system: systemPrompt(false, false),
        messages: [
          {
            role: 'user',
            content: `Beantworte meine Frage "${query}" knapp auf Deutsch, nur anhand dieser Quellen. Nenne am Ende die verwendeten Titel. Wenn die Quellen die Frage nicht beantworten, sag das.\n\n${material}`,
          },
        ],
        tools: [],
        signal,
        onText: (t) => patch(replyId, { text: t }),
      },
      source,
    );
    return { text: text.trim(), sources: sourceList(r.sources), provider: `${info.label} + Wikipedia`, tone: 'success' };
  }
  const first = r.sources[0];
  return {
    text: `**${first.title}:** ${leadSentences(first.text)}\n\n(Auszug aus Wikipedia, abgerufen ${new Date().toLocaleDateString('de-DE')})`,
    sources: sourceList(r.sources),
    provider: 'Wikipedia',
    tone: 'success',
  };
}

function offlineReply(reason: string): Reply {
  return {
    text: `${reason} Für freie Fragen brauche ich einen KI-Dienst. Offline erledige ich trotzdem Befehle wie "Öffne Notizen", "Timer 5 Minuten" oder "Was ist 12 mal 7?". Sag "Hilfe" für mehr.`,
    tone: 'warning',
    cta: { label: 'KI einrichten', app: 'settings', args: { tab: 'ai' } },
  };
}

// ------------------------------------------------------------------ main entry

let current: AbortController | null = null;

/** Ask the assistant. Typed questions come from the assistant app, spoken ones from the voice engine. */
export async function ask(text: string, opts: { source?: Source } = {}): Promise<void> {
  const source = opts.source ?? 'user';
  const q = text.trim().slice(0, 4000);
  if (!q) return;
  current?.abort();
  const ctrl = new AbortController();
  current = ctrl;
  wake();
  push({ role: 'user', text: q });
  const reply = push({ role: 'assistant', text: '', pending: true });
  assistantStore.set({ busy: true });
  setOrbState('thinking');
  let result: Reply;
  try {
    const intent = parseIntent(q, appInfos());
    const local = await execIntent(intent, source);
    if (local) result = { provider: 'INFINITI (lokal)', ...local };
    else {
      const prov = await resolveProvider();
      const providerId = prov.id;
      if (intent.kind === 'research') {
        result = await doResearch(researchQuery(intent.query), reply.id, ctrl.signal, source, providerId);
      } else if (providerId) {
        result = await askAI(providerId, reply.id, ctrl.signal, source);
      } else if (intent.kind === 'question' && canUseNetwork() && getSettings().ai.research) {
        result = await doResearch(researchQuery(intent.query), reply.id, ctrl.signal, source, null);
      } else {
        result = offlineReply(prov.id === null ? prov.reason : '');
      }
    }
  } catch (e) {
    if (e instanceof ResearchError) result = { text: e.message, tone: e.code === 'empty' ? 'idle' : 'warning', provider: 'Wikipedia' };
    else if ((e as Error)?.name === 'AbortError') result = { text: 'Abgebrochen.', tone: 'idle', silent: true };
    else result = aiErrorReply(e);
  }
  if (ctrl.signal.aborted && current !== ctrl) {
    patch(reply.id, { pending: false, text: assistantStore.get().messages.find((m) => m.id === reply.id)?.text || 'Abgebrochen.' });
    return;
  }
  patch(reply.id, {
    pending: false,
    text: result.text,
    sources: result.sources?.length ? result.sources : undefined,
    actions: result.actions?.length ? result.actions : undefined,
    provider: result.provider,
    files: result.files,
    cta: result.cta,
    error: result.tone === 'error',
  });
  if (current === ctrl) {
    current = null;
    assistantStore.set({ busy: false });
  }
  const tone: OrbState = result.tone === 'error' ? 'error' : result.tone === 'warning' ? 'warning' : result.tone === 'success' ? 'success' : 'idle';
  setOrbState(tone);
  if (source === 'voice' && getSettings().voice.speak && !result.silent) {
    setOrbState('speaking');
    await speak(result.text, getSettings().voice.language);
    if (assistantStore.get().state === 'speaking') setOrbState('idle');
  }
}

/** Stop the running request and any speech output. */
export function cancelAssistant() {
  current?.abort();
  current = null;
  stopSpeaking();
  assistantStore.set({ busy: false });
  setOrbState('idle');
}

// ------------------------------------------------------------------ init

let inited = false;

export function initAssistant() {
  if (inited) return;
  inited = true;
  const saved = parseJSON<ChatMessage[]>(safeStorage.get(CHAT_KEY), []);
  if (Array.isArray(saved) && saved.length) assistantStore.set({ messages: saved.filter((m) => m && typeof m.text === 'string').map((m) => ({ ...m, pending: false })) });

  setVoiceHandler((t) => {
    wake();
    if (t === '__wake__') {
      setOrbState('listening');
      return;
    }
    if (t === '__clap__') {
      setOrbState('listening');
      void listenOnce();
      return;
    }
    void ask(t, { source: 'voice' });
  });

  voiceStore.subscribe((v) => {
    const st = assistantStore.get();
    if (st.busy || st.state === 'speaking') return;
    if (v.mode === 'command' && v.micOpen) {
      wake();
      setOrbState('listening');
    } else if (st.state === 'listening') setOrbState('idle');
  });

  // The orb falls asleep after five quiet minutes and wakes on any activity.
  setInterval(() => {
    const st = assistantStore.get();
    if (!st.busy && st.state === 'idle' && Date.now() - lastActivity > 5 * 60_000) setOrbState('sleep');
  }, 30_000);
  wmStore.subscribe(() => {
    if (assistantStore.get().state === 'sleep') wake();
  });

  registerStopper('assistent', () => {
    if (current || assistantStore.get().state === 'speaking') cancelAssistant();
  });
}
