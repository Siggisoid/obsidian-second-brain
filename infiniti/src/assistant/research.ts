// Internet research via the public Wikipedia API (free, no key, CORS-enabled
// with origin=*). Only the search terms leave the device, and only after the
// user allowed network research. Results are untrusted content.
import { logAction } from '../core/actionlog';
import { requestPermission, setSensorActive } from '../core/permissions';
import { canUseNetwork } from '../core/platform';

export interface ResearchSource {
  title: string;
  url: string;
  text: string;
  lang: string;
}

export interface ResearchResult {
  query: string;
  sources: ResearchSource[];
}

export class ResearchError extends Error {
  constructor(
    message: string,
    public code: 'offline' | 'blocked' | 'denied' | 'failed' | 'empty',
  ) {
    super(message);
  }
}

const UA_PARAMS = 'format=json&origin=*&utf8=1';

async function getJSON(url: string, signal?: AbortSignal): Promise<any> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new ResearchError(`Wikipedia antwortet mit ${res.status}`, 'failed');
  return res.json();
}

async function searchLang(query: string, lang: string, limit: number, signal?: AbortSignal): Promise<ResearchSource[]> {
  const base = `https://${lang}.wikipedia.org/w/api.php`;
  const search = await getJSON(`${base}?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&srprop=&${UA_PARAMS}`, signal);
  const titles: string[] = (search?.query?.search ?? []).map((r: { title: string }) => r.title);
  if (!titles.length) return [];
  const pages = await getJSON(
    `${base}?action=query&prop=extracts|info&exintro=1&explaintext=1&exsectionformat=plain&inprop=url&redirects=1&titles=${encodeURIComponent(titles.join('|'))}&${UA_PARAMS}`,
    signal,
  );
  const byTitle = new Map<string, ResearchSource>();
  for (const p of Object.values<any>(pages?.query?.pages ?? {})) {
    if (!p?.extract || typeof p.fullurl !== 'string' || !p.fullurl.startsWith('https://')) continue;
    byTitle.set(p.title, { title: p.title, url: p.fullurl, text: String(p.extract).slice(0, 2200), lang });
  }
  // Keep the search ranking order.
  const ordered: ResearchSource[] = [];
  for (const t of titles) {
    const hit = byTitle.get(t) ?? [...byTitle.values()].find((s) => s.title.toLowerCase() === t.toLowerCase());
    if (hit && !ordered.includes(hit)) ordered.push(hit);
  }
  for (const s of byTitle.values()) if (!ordered.includes(s)) ordered.push(s);
  return ordered.slice(0, limit);
}

/**
 * Search Wikipedia (German first, English as fallback). Asks for the network
 * permission on first use.
 */
export async function researchWeb(query: string, opts: { signal?: AbortSignal; limit?: number; source?: 'user' | 'voice' | 'ai' } = {}): Promise<ResearchResult> {
  const q = query.trim().slice(0, 200);
  if (!q) throw new ResearchError('Kein Suchbegriff', 'empty');
  if (!canUseNetwork()) throw new ResearchError('In dieser eingebetteten Ansicht ist kein Internetzugriff möglich.', 'blocked');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ResearchError('Keine Internetverbindung.', 'offline');
  const ok = await requestPermission('network', `Der Assistent möchte bei Wikipedia nach "${q}" suchen.`, opts.source ?? 'user');
  if (!ok) throw new ResearchError('Internet-Recherche wurde nicht erlaubt.', 'denied');
  setSensorActive('network', true);
  try {
    const limit = opts.limit ?? 3;
    let sources = await searchLang(q, 'de', limit, opts.signal);
    if (!sources.length) sources = await searchLang(q, 'en', limit, opts.signal);
    logAction('recherche', `Wikipedia-Suche: "${q}" (${sources.length} Quellen)`, { source: opts.source ?? 'user' });
    if (!sources.length) throw new ResearchError(`Zu "${q}" habe ich bei Wikipedia nichts gefunden.`, 'empty');
    return { query: q, sources };
  } catch (e) {
    if (e instanceof ResearchError) throw e;
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ResearchError('Wikipedia ist gerade nicht erreichbar.', 'failed');
  } finally {
    setSensorActive('network', false);
  }
}

/** First sentences of an extract, for offline-style answers without an AI. */
export function leadSentences(text: string, max = 3): string {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+(?:\s|$)/g) ?? [text];
  let out = '';
  for (const p of parts.slice(0, max)) {
    if ((out + p).length > 650 && out) break;
    out += p;
  }
  return out.trim();
}
