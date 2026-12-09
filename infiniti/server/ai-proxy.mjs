#!/usr/bin/env node
// INFINITI AI proxy: keeps provider API keys out of the browser.
//
// The INFINITI web app talks to this proxy like to any OpenAI-compatible
// endpoint (Settings > KI-Assistent > Eigener Endpunkt > Preset
// "INFINITI-Proxy", http://localhost:8787/v1). The proxy adds the API key
// from an environment variable and forwards the request to the provider.
//
// No dependencies, Node.js 18 or newer.
//
//   GROQ_API_KEY=... node server/ai-proxy.mjs --provider groq --model <model-id>
//   node server/ai-proxy.mjs --provider groq --list-models
//   node server/ai-proxy.mjs --help
//
// Security defaults:
//   - binds to 127.0.0.1 only (other devices cannot reach it)
//   - CORS allows only the INFINITI origins listed in ALLOWED_ORIGINS
//   - request bodies are capped (MAX_BODY_KB), max_tokens is capped
//   - a daily request limit protects your free-tier quota (DAILY_LIMIT)
//   - prompts and answers are never logged
//   - the client's own Authorization header is dropped, never forwarded
import { timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROVIDERS = {
  groq: { base: 'https://api.groq.com/openai/v1', keyEnv: 'GROQ_API_KEY', label: 'Groq' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', keyEnv: 'GEMINI_API_KEY', label: 'Google Gemini' },
  openrouter: { base: 'https://openrouter.ai/api/v1', keyEnv: 'OPENROUTER_API_KEY', label: 'OpenRouter' },
  mistral: { base: 'https://api.mistral.ai/v1', keyEnv: 'MISTRAL_API_KEY', label: 'Mistral' },
  openai: { base: 'https://api.openai.com/v1', keyEnv: 'OPENAI_API_KEY', label: 'OpenAI' },
  ollama: { base: 'http://127.0.0.1:11434/v1', keyEnv: '', label: 'Ollama (lokal)' },
  custom: { base: '', keyEnv: 'INFINITI_API_KEY', label: 'Eigener Anbieter' },
};

const HELP = `INFINITI AI-Proxy

Aufruf:
  node server/ai-proxy.mjs --provider <name> [--model <id>] [Optionen]

Anbieter (--provider oder INFINITI_PROVIDER):
${Object.entries(PROVIDERS)
  .map(([id, p]) => `  ${id.padEnd(11)} ${p.label.padEnd(17)} ${p.keyEnv ? `Schlüssel in ${p.keyEnv}` : 'kein Schlüssel nötig'}`)
  .join('\n')}
  Bei "custom" zusätzlich --base-url (oder INFINITI_BASE_URL) angeben.

Optionen (alternativ als Umgebungsvariable):
  --model <id>          INFINITI_MODEL      Modell; überschreibt die Angabe der App
  --port <n>            PORT                Standard 8787
  --host <adresse>      HOST                Standard 127.0.0.1 (nur dieser Rechner)
  --origins <liste>     ALLOWED_ORIGINS     Kommagetrennt, Standard: lokale INFINITI-Adressen
  --daily-limit <n>     DAILY_LIMIT         Anfragen pro Tag, Standard 200, 0 = aus
  --max-tokens <n>      MAX_TOKENS          Obergrenze pro Antwort, Standard 2048
                        INFINITI_PROXY_TOKEN Pflicht, wenn --host keine lokale Adresse ist
  --list-models                             Modelle des Anbieters anzeigen und beenden
  --help

Der API-Schlüssel wird nur aus der Umgebung gelesen, nie aus Argumenten
(Argumente landen in der Shell-Historie und in Prozesslisten).`;

// ------------------------------------------------------------------ config

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'help' || key === 'list-models') out[key] = true;
    else out[key] = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const providerId = String(args.provider || process.env.INFINITI_PROVIDER || '').toLowerCase();
const provider = PROVIDERS[providerId];
if (!provider) {
  console.error(providerId ? `Unbekannter Anbieter "${providerId}".\n` : 'Bitte einen Anbieter wählen.\n');
  console.error(HELP);
  process.exit(2);
}
const baseUrl = String(args['base-url'] || process.env.INFINITI_BASE_URL || provider.base).replace(/\/+$/, '');
if (!/^https?:\/\//.test(baseUrl)) {
  console.error('Ungültige oder fehlende Basis-URL (--base-url).');
  process.exit(2);
}
if (baseUrl.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(baseUrl)) {
  console.error('Unverschlüsseltes http ist nur für lokale Anbieter erlaubt. Bitte https verwenden.');
  process.exit(2);
}
const apiKey = provider.keyEnv ? process.env[provider.keyEnv] || process.env.INFINITI_API_KEY || '' : '';
if (provider.keyEnv && !apiKey) {
  console.error(`Kein API-Schlüssel gefunden. Bitte die Umgebungsvariable ${provider.keyEnv} setzen.`);
  process.exit(2);
}

const int = (v, d) => {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : d;
};
const MODEL = String(args.model || process.env.INFINITI_MODEL || '');
const PORT = int(args.port || process.env.PORT, 8787);
const HOST = String(args.host || process.env.HOST || '127.0.0.1');
const DAILY_LIMIT = int(args['daily-limit'] ?? process.env.DAILY_LIMIT, 200);
const MAX_TOKENS = Math.max(64, int(args['max-tokens'] ?? process.env.MAX_TOKENS, 2048));
const MAX_BODY = int(process.env.MAX_BODY_KB, 512) * 1024;
const UPSTREAM_TIMEOUT_MS = int(process.env.UPSTREAM_TIMEOUT_MS, 120_000);
const ORIGINS = new Set(
  String(
    args.origins ||
      process.env.ALLOWED_ORIGINS ||
      ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'].join(','),
  )
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
// Reachable from the network only with a shared secret: the INFINITI client
// sends it as its (session-only) API key, i.e. "Authorization: Bearer <token>".
const PROXY_TOKEN = process.env.INFINITI_PROXY_TOKEN || '';
if (!LOOPBACK_HOSTS.has(HOST)) {
  if (PROXY_TOKEN.length < 16) {
    console.error('Für eine Netzwerkadresse ist INFINITI_PROXY_TOKEN (mindestens 16 Zeichen) Pflicht.');
    process.exit(2);
  }
  console.warn(`Achtung: Der Proxy lauscht auf ${HOST} und ist im Netzwerk erreichbar (mit Zugangsschlüssel).`);
}
function tokenOk(req) {
  if (req.method === 'OPTIONS') return true;
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
  const a = Buffer.from(m ? m[1].trim() : '');
  const b = Buffer.from(PROXY_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ------------------------------------------------------------------ usage (daily limit)

const USAGE_FILE = process.env.INFINITI_USAGE_FILE || join(homedir(), '.infiniti-proxy-usage.json');
const today = () => new Date().toISOString().slice(0, 10);
let usage = { day: today(), count: 0 };
try {
  const u = JSON.parse(readFileSync(USAGE_FILE, 'utf8'));
  if (u && u.day === today() && Number.isFinite(u.count)) usage = { day: u.day, count: u.count };
} catch {
  /* first start */
}
function bump() {
  if (usage.day !== today()) usage = { day: today(), count: 0 };
  usage.count++;
  try {
    writeFileSync(USAGE_FILE, JSON.stringify(usage));
  } catch {
    /* read-only home: keep counting in memory */
  }
}
const remaining = () => {
  if (!DAILY_LIMIT) return Infinity;
  if (usage.day !== today()) return DAILY_LIMIT;
  return Math.max(0, DAILY_LIMIT - usage.count);
};

// ------------------------------------------------------------------ helpers

function upstreamHeaders(json = true) {
  const h = { Accept: json ? 'application/json' : 'text/event-stream' };
  if (json) h['Content-Type'] = 'application/json';
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  if (providerId === 'openrouter') h['X-Title'] = 'INFINITI';
  return h;
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true; // same machine tools (curl); the host check below still applies
  if (!ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function sendJSON(res, status, body) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const fail = (res, status, message, code = 'proxy_error') => sendJSON(res, status, { error: { message, type: code, code } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error(`Anfrage zu groß (max. ${Math.round(MAX_BODY / 1024)} KB)`), { status: 413 }));
        req.removeAllListeners('data');
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Keep only fields an OpenAI-compatible chat endpoint understands; cap tokens. */
function sanitizeChat(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages) || !body.messages.length) {
    throw Object.assign(new Error('messages fehlt'), { status: 400 });
  }
  if (body.messages.length > 200) throw Object.assign(new Error('Zu viele Nachrichten'), { status: 400 });
  const model = MODEL || (typeof body.model === 'string' ? body.model.slice(0, 200) : '');
  if (!model) {
    throw Object.assign(new Error('Kein Modell gesetzt. Modell in INFINITI eintragen oder den Proxy mit --model starten (Liste: --list-models).'), { status: 400 });
  }
  const out = { model, messages: body.messages, stream: body.stream === true };
  const requested = Number(body.max_tokens ?? body.max_completion_tokens);
  out.max_tokens = Number.isFinite(requested) && requested > 0 ? Math.min(requested, MAX_TOKENS) : MAX_TOKENS;
  for (const k of ['temperature', 'top_p', 'stop', 'tools', 'tool_choice', 'response_format', 'seed', 'presence_penalty', 'frequency_penalty']) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}

async function forwardChat(req, res) {
  if (remaining() <= 0) {
    return fail(res, 429, `Tageslimit des Proxys erreicht (${DAILY_LIMIT} Anfragen). Es wird um Mitternacht (UTC) zurückgesetzt.`, 'daily_limit');
  }
  let payload;
  try {
    payload = sanitizeChat(JSON.parse(await readBody(req)));
  } catch (e) {
    return fail(res, e.status || 400, e instanceof SyntaxError ? 'Ungültiges JSON' : e.message, 'invalid_request');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  res.on('close', () => ctrl.abort());
  bump();
  let up;
  try {
    up = await fetch(`${baseUrl}/chat/completions`, { method: 'POST', headers: upstreamHeaders(true), body: JSON.stringify(payload), signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    const aborted = e && e.name === 'AbortError';
    return fail(res, aborted ? 504 : 502, aborted ? 'Zeitüberschreitung beim Anbieter' : `Anbieter nicht erreichbar (${provider.label})`, 'upstream_unreachable');
  }
  const type = up.headers.get('content-type') || 'application/json';
  res.writeHead(up.status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Infiniti-Remaining': String(remaining() === Infinity ? -1 : remaining()),
  });
  log(`${req.method} /v1/chat/completions -> ${up.status} (${payload.model}${payload.stream ? ', stream' : ''})`);
  if (!up.body) {
    clearTimeout(timer);
    return res.end();
  }
  try {
    for await (const chunk of up.body) {
      if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
    }
  } catch {
    /* client went away or upstream aborted */
  } finally {
    clearTimeout(timer);
    res.end();
  }
}

async function listModels() {
  const r = await fetch(`${baseUrl}/models`, { headers: upstreamHeaders(false) });
  if (!r.ok) throw new Error(`Anbieter antwortet mit ${r.status}`);
  const j = await r.json();
  return Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
}

const log = (msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);

// ------------------------------------------------------------------ CLI: list models

if (args['list-models']) {
  try {
    const models = await listModels();
    if (!models.length) console.log('Der Anbieter hat keine Modelle gemeldet.');
    for (const m of models) console.log(m.id || m.name);
    process.exit(0);
  } catch (e) {
    console.error(`Modelle konnten nicht geladen werden: ${e.message}`);
    process.exit(1);
  }
}

// ------------------------------------------------------------------ server

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (PROXY_TOKEN && !tokenOk(req)) return fail(res, 401, 'Zugangsschlüssel fehlt oder ist falsch. In INFINITI als Schlüssel eintragen.', 'unauthorized');
  if (!cors(req, res)) return fail(res, 403, 'Herkunft nicht erlaubt. Adresse in ALLOWED_ORIGINS eintragen.', 'origin_forbidden');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const path = (req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';
  try {
    if (req.method === 'GET' && (path === '/' || path === '/health')) {
      return sendJSON(res, 200, {
        ok: true,
        name: 'INFINITI AI-Proxy',
        provider: provider.label,
        // true when requests never leave this machine (e.g. Ollama behind the proxy)
        local: /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(baseUrl),
        model: MODEL || null,
        dailyLimit: DAILY_LIMIT || null,
        remainingToday: remaining() === Infinity ? null : remaining(),
      });
    }
    if (req.method === 'GET' && path === '/v1/models') {
      if (MODEL) return sendJSON(res, 200, { object: 'list', data: [{ id: MODEL, object: 'model', owned_by: provider.label }] });
      const models = await listModels();
      return sendJSON(res, 200, { object: 'list', data: models.map((m) => ({ id: m.id || m.name, object: 'model' })) });
    }
    if (req.method === 'POST' && path === '/v1/chat/completions') return await forwardChat(req, res);
    return fail(res, 404, 'Unbekannter Pfad. Erwartet: /v1/chat/completions, /v1/models, /health', 'not_found');
  } catch (e) {
    log(`Fehler: ${e.message}`);
    return fail(res, 500, 'Interner Fehler im Proxy', 'internal');
  }
});

server.requestTimeout = UPSTREAM_TIMEOUT_MS + 10_000;
server.listen(PORT, HOST, () => {
  const shownHost = HOST.includes(':') ? `[${HOST}]` : HOST;
  console.log(`INFINITI AI-Proxy läuft auf http://${shownHost}:${PORT}/v1`);
  console.log(`Anbieter: ${provider.label} (${baseUrl})`);
  console.log(`Modell: ${MODEL || 'wie in INFINITI eingestellt'}`);
  console.log(`Tageslimit: ${DAILY_LIMIT || 'aus'}${DAILY_LIMIT ? `, heute noch ${remaining()}` : ''}`);
  console.log(`Erlaubte Herkunft: ${[...ORIGINS].join(', ')}`);
  console.log('Inhalte von Anfragen werden nicht protokolliert. Beenden mit Strg+C.');
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} ist belegt. Anderen Port mit --port wählen.` : e.message);
  process.exit(1);
});
