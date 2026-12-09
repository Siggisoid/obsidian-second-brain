// Local German intent parser. Works fully offline and handles everyday
// commands (apps, windows, design, volume, notes, timers, arithmetic, music,
// 3D objects, file search) without any AI service. Pure functions only: the
// engine executes the returned intent.

export interface AppInfo {
  id: string;
  name: string;
  keywords?: string[];
}

export type Intent =
  | { kind: 'openApp'; appId: string | null; target: string }
  | { kind: 'closeApp'; appId: string | null; target: string }
  | { kind: 'closeAll' }
  | { kind: 'minimizeAll' }
  | { kind: 'tile' }
  | { kind: 'theme'; mode: 'dark' | 'light' | 'auto' }
  | { kind: 'volume'; percent?: number; delta?: number }
  | { kind: 'hands'; on: boolean }
  | { kind: 'wakeWord'; on: boolean }
  | { kind: 'note'; title: string; text: string }
  | { kind: 'searchFiles'; query: string }
  | { kind: 'time' }
  | { kind: 'date' }
  | { kind: 'math'; expr: string; value: number }
  | { kind: 'timer'; seconds: number; label: string }
  | { kind: 'killSwitch' }
  | { kind: 'stop' }
  | { kind: 'help' }
  | { kind: 'greeting' }
  | { kind: 'thanks' }
  | { kind: 'settings'; tab: string | null }
  | { kind: 'research'; query: string }
  | { kind: 'question'; query: string }
  | { kind: 'action'; id: string; params: Record<string, unknown>; fallbackApp?: string; say: string }
  | { kind: 'none' };

/** Build a case-insensitive regex that accepts umlauts and their ASCII spellings. */
export function U(pattern: string, flags = 'i'): RegExp {
  return new RegExp(
    pattern.replace(/ä/g, '(?:ä|ae)').replace(/ö/g, '(?:ö|oe)').replace(/ü/g, '(?:ü|ue)').replace(/ß/g, '(?:ß|ss)'),
    flags,
  );
}

/** Lowercase and fold umlauts for loose comparisons. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const POLITE = U('^(?:(?:bitte|hey|hallo|ok(?:ay)?|also|infiniti|infinity)[,!]?\\s+|(?:kannst|könntest|würdest) du(?: mir)?(?: bitte)?\\s+|ich (?:möchte|will|hätte gern|würde gern)\\s+)');

/** Remove politeness, wake words and trailing punctuation. */
export function cleanInput(text: string): string {
  let t = text.trim().replace(/\s+/g, ' ');
  for (let i = 0; i < 4; i++) {
    const n = t.replace(POLITE, '');
    if (n === t) break;
    t = n;
  }
  t = t.replace(/[.!?]+$/, '').replace(/[\s,]+bitte$/i, '').replace(/[.!?]+$/, '').trim();
  return t;
}

// ------------------------------------------------------------------ apps

const APP_SYNONYMS: [string[], string][] = [
  [['notizen', 'notiz', 'notizbuch', 'notes', 'notepad'], 'notes'],
  [['dateien', 'datei', 'dateimanager', 'datei manager', 'explorer', 'finder', 'files'], 'files'],
  [['galerie', 'fotos', 'bilder', 'gallery', 'fotogalerie'], 'gallery'],
  [['einstellungen', 'settings', 'systemeinstellungen', 'optionen'], 'settings'],
  [['assistent', 'assistant', 'ki', 'chat', 'ki assistent'], 'assistant'],
  [['musik studio', 'musikstudio', 'music studio', 'air music', 'air music studio', 'musik'], 'airmusic'],
  [['musikbibliothek', 'bibliothek', 'sounds', 'musik bibliothek', 'mediathek'], 'musiclib'],
  [['3d studio', '3d', 'studio', 'modellierung', 'blender', '3d programm'], 'studio3d'],
  [['air draw', 'airdraw', 'zeichnen', 'malen', 'zeichenprogramm', 'luftzeichnen'], 'airdraw'],
  [['air dj', 'airdj', 'dj', 'dj pult', 'mischpult'], 'airdj'],
  [['air 3d', 'air3d'], 'air3d'],
  [['air control', 'aircontrol', 'steuerpanel', 'bedienfeld', 'bedienpanel'], 'aircontrol'],
  [['projekte', 'projektverwaltung', 'projekt', 'projects'], 'projects'],
  [['handsteuerung', 'hand tracking', 'handtracking', 'kalibrierung', 'gestensteuerung'], 'handcontrol'],
];

const ARTICLES = /^(?:die|den|das|der|dem|mir|mal|bitte|meine?n?|the|app|programm)\s+/;

/** Resolve a spoken app reference to an installed app id. */
export function matchApp(query: string, apps: AppInfo[]): string | null {
  let q = fold(query);
  for (let i = 0; i < 3; i++) q = q.replace(ARTICLES, '');
  q = q.replace(/\s+(?:app|programm|anwendung|fenster)$/, '').trim();
  if (!q) return null;
  const ids = new Set(apps.map((a) => a.id));
  const byId = apps.find((a) => a.id === q);
  if (byId) return byId.id;
  const byName = apps.find((a) => fold(a.name) === q);
  if (byName) return byName.id;
  for (const [words, id] of APP_SYNONYMS) if (words.includes(q) && ids.has(id)) return id;
  const byKeyword = apps.find((a) => a.keywords?.some((k) => fold(k) === q));
  if (byKeyword) return byKeyword.id;
  const partial = apps.find((a) => fold(a.name).includes(q) || (q.length > 3 && q.includes(fold(a.name))));
  return partial?.id ?? null;
}

// ------------------------------------------------------------------ numbers

const NUM_WORDS: Record<string, number> = {
  null: 0, ein: 1, eine: 1, einer: 1, einen: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fuenf: 5, sechs: 6, sieben: 7, acht: 8,
  neun: 9, zehn: 10, elf: 11, zwoelf: 12, fuenfzehn: 15, zwanzig: 20, dreissig: 30, vierzig: 40, fuenfzig: 50, sechzig: 60,
  neunzig: 90, hundert: 100, halbe: 0.5, halben: 0.5,
};

function parseNumberWord(s: string): number | null {
  const raw = s.trim();
  if (/^\d+(?:[.,]\d+)?$/.test(raw)) return Number(raw.replace(',', '.'));
  const f = fold(raw);
  return f in NUM_WORDS ? NUM_WORDS[f] : null;
}

// ------------------------------------------------------------------ math

/** Translate spoken arithmetic to symbols. */
export function toExpression(input: string): string {
  return input
    .toLowerCase()
    .replace(/(\d)\s*,\s*(\d)/g, '$1.$2')
    .replace(U('\\b(\\d+(?:\\.\\d+)?)\\s*(?:%|prozent)\\s+(?:von|aus)\\s+'), '($1/100)*')
    .replace(U('\\bgeteilt\\s+durch\\b|\\bdividiert\\s+durch\\b|\\bdurch\\b'), '/')
    .replace(U('\\bmultipliziert\\s+mit\\b|\\bmal\\b|\\btimes\\b|×'), '*')
    .replace(/(\d)\s*x\s*(\d)/g, '$1*$2')
    .replace(/\bplus\b|\bund\b/g, '+')
    .replace(/\bminus\b|\bweniger\b/g, '-')
    .replace(/\bhoch\b/g, '^')
    .replace(U('\\bquadrat\\b'), '^2')
    .replace(U('\\b(?:die\\s+)?wurzel\\s+(?:aus|von)\\s+'), 'sqrt ')
    .replace(/[=?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Safe recursive-descent evaluator: numbers, + - * / ^, parentheses, sqrt. */
export function evaluate(expr: string): number | null {
  const src = expr.replace(/\s+/g, '');
  if (!src || !/^[0-9+\-*/^().sqrt]+$/.test(src)) return null;
  let i = 0;
  const peek = () => src[i];
  function primary(): number {
    if (src.startsWith('sqrt', i)) {
      i += 4;
      return Math.sqrt(unary());
    }
    if (peek() === '(') {
      i++;
      const v = sum();
      if (peek() !== ')') throw new Error('paren');
      i++;
      return v;
    }
    const m = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return Number(m[0]);
  }
  function unary(): number {
    if (peek() === '-') {
      i++;
      return -unary();
    }
    if (peek() === '+') {
      i++;
      return unary();
    }
    return power();
  }
  function power(): number {
    const base = primary();
    if (peek() === '^') {
      i++;
      return Math.pow(base, unary());
    }
    return base;
  }
  function product(): number {
    let v = unary();
    while (peek() === '*' || peek() === '/') {
      const op = src[i++];
      const r = unary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  function sum(): number {
    let v = product();
    while (peek() === '+' || peek() === '-') {
      const op = src[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = sum();
    if (i !== src.length || !Number.isFinite(v)) return null;
    return v;
  } catch {
    return null;
  }
}

/** Format a result the German way, at most 10 significant digits. */
export function formatNumber(v: number): string {
  const r = Number(v.toPrecision(10));
  return r.toLocaleString('de-DE', { maximumFractionDigits: 8 });
}

// ------------------------------------------------------------------ music and 3D vocabularies

const INSTRUMENTS: [RegExp, string][] = [
  [U('^(?:das |ein )?(?:klavier|piano|flügel|keyboard)$'), 'piano'],
  [U('^(?:die |eine )?(?:gitarre|guitar|e-gitarre|bass(?:gitarre)?)$'), 'guitar'],
  [U('^(?:das |die )?(?:schlagzeug|drums|trommeln?|drumpads?)$'), 'drums'],
  [U('^(?:den |einen )?(?:synth(?:esizer)?)$'), 'synth'],
  [U('^(?:den )?instrument(?:en)?[- ]?editor$'), 'editor'],
];

const SHAPES: [RegExp, string][] = [
  [U('würfel|quader|box|cube'), 'cube'],
  [U('kugel|sphäre|ball|sphere'), 'sphere'],
  [U('zylinder|säule|cylinder'), 'cylinder'],
  [U('kegel|cone'), 'cone'],
  [U('torus|ring|donut'), 'torus'],
  [U('ebene|fläche|boden|plane'), 'plane'],
];

const CHORD_RE = U('^(?:spiel(?:e)?|spiel mal)\\s+(?:mir\\s+)?(?:den\\s+|einen\\s+|ein\\s+)?(?:akkord\\s+)?((?:as|es|[a-h])(?:is|es|#|b)?(?:\\s*-?\\s*(?:dur|moll)|m7|maj7|m|7|dim|aug|sus2|sus4)?)(?:\\s*-?\\s*akkord)?$');

/**
 * German chord names to the international form: "C-Dur" -> "C", "a-Moll" ->
 * "Am", "fis moll" -> "F#m", "H" -> "B", "B" -> "Bb", "Es-Dur" -> "Eb".
 */
export function normalizeChord(raw: string): string {
  const t = raw.toLowerCase().replace(/[\s-]+/g, '');
  const m = /^(as|es|[a-h])(is|es|#|b)?(dur|moll|m7|maj7|m|7|dim|aug|sus2|sus4)?$/.exec(t);
  if (!m) return raw;
  const base = m[1];
  let root: string;
  if (base === 'as') root = 'Ab';
  else if (base === 'es') root = 'Eb';
  else if (base === 'h') root = 'B';
  else if (base === 'b') root = 'Bb';
  else root = base.toUpperCase();
  if (base.length === 1 && base !== 'b') {
    if (m[2] === 'is' || m[2] === '#') root = (base === 'h' ? 'C' : root + '#');
    else if (m[2] === 'es' || m[2] === 'b') root = base === 'h' ? 'Bb' : root + 'b';
  }
  const q = m[3] ?? '';
  const suffix = q === 'moll' || q === 'm' ? 'm' : q === 'dur' ? '' : q;
  return root + suffix;
}

// ------------------------------------------------------------------ settings tabs

const SETTINGS_TABS: [RegExp, string][] = [
  [U('design|darstellung|aussehen|farben?|hintergrund|thema'), 'design'],
  [U('desktop|widgets?|dock'), 'desktop'],
  [U('kamera|hand|gesten'), 'hands'],
  [U('mikrofon|sprache|stimme|wake'), 'voice'],
  [U('audio|ton|sound|lautstärke'), 'audio'],
  [U('\\bki\\b|\\bai\\b|assistent|anbieter'), 'ai'],
  [U('speicher|backup|sicherung'), 'storage'],
  [U('datenschutz|sicherheit|privatsphäre|berechtigung|protokoll'), 'privacy'],
  [U('leistung|hardware|performance'), 'performance'],
  [U('update|version'), 'updates'],
  [U('über|info'), 'about'],
];

// ------------------------------------------------------------------ parser

export function parseIntent(input: string, apps: AppInfo[]): Intent {
  const t = cleanInput(input);
  if (!t) return { kind: 'none' };
  const f = fold(t);
  let m: RegExpExecArray | null;

  // Safety first.
  if (/^(?:not ?aus|notaus|notstopp|notfall ?stopp?|stopp? alles|alles (?:stoppen|stopp|aus|anhalten)|kill ?switch)$/.test(f)) return { kind: 'killSwitch' };
  if (/^(?:stopp?|halt|sei still|ruhe|hoer auf(?: zu reden)?|abbrechen|schweig|leise)$/.test(f)) return { kind: 'stop' };

  if (/^(?:hilfe|help|was kannst du(?: alles)?(?: tun| machen)?|wie funktionierst du|befehle|welche befehle gibt es)$/.test(f)) return { kind: 'help' };
  if (/^(?:hallo|hi|hey|servus|moin|guten (?:morgen|tag|abend)|gruess dich|infiniti|infinity|na)$/.test(f)) return { kind: 'greeting' };
  if (/^(?:danke|vielen dank|dankeschoen|danke schoen|super danke|perfekt danke|top danke)\b/.test(f)) return { kind: 'thanks' };

  // Time and date.
  if (/\b(?:wie spaet|wie viel uhr|wieviel uhr|uhrzeit)\b/.test(f)) return { kind: 'time' };
  if (/\b(?:welche[rsn]? (?:tag|datum|wochentag)|welches datum|das datum|heutige datum|den wievielten)\b/.test(f)) return { kind: 'date' };

  // Timer and reminders.
  if (/\b(?:timer|wecker|erinner\w*|countdown)\b/.test(f)) {
    const d = U('\\b(\\d+(?:[.,]\\d+)?|eine?r?|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|fünfzehn|zwanzig|dreißig|vierzig|fünfzig|sechzig|neunzig|halben?)\\s*(sekunden?|sek|s|minuten?|min|stunden?|std|h)\\b').exec(t);
    if (d) {
      const n = parseNumberWord(d[1]);
      if (n !== null && n > 0) {
        const unit = d[2].toLowerCase();
        const mult = /^(?:h|std|stunde)/.test(unit) ? 3600 : /^m/.test(unit) ? 60 : 1;
        const after = U('\\b(?:an|für|zum|zur|wegen)\\s+(.+)$').exec(t.slice(d.index + d[0].length))?.[1];
        const before = U('\\ban\\s+(.+?)\\s+in\\s+$').exec(t.slice(0, d.index))?.[1];
        const label = (after ?? before ?? '').replace(/^(?:das|die|den|dem)\s+/i, '').trim();
        return { kind: 'timer', seconds: Math.round(n * mult), label: label || 'Timer' };
      }
    }
  }

  // Notes.
  if ((m = U('^(?:neue |eine neue |erstelle (?:eine |mir eine )?(?:neue )?|erstell (?:eine )?|mach (?:eine |mir eine )?|lege? (?:eine )?)notiz(?: an)?(?:\\s+(mit dem titel|namens|mit titel|titel|über|zu|zum))?\\s*[:,]?\\s*(.*)$').exec(t))) {
    if (m[1] && !m[2].includes(':')) return { kind: 'note', title: m[2].trim(), text: '' };
    return splitNote(m[2]);
  }
  if ((m = U('^(?:notiz|notiere|notier|schreib(?:e)?(?: mir)? auf|merke? dir|merk dir|halte fest)\\s*[:,]?\\s*(?:dass\\s+)?(.+)$').exec(t))) {
    return splitNote(m[1]);
  }

  // Arithmetic (before questions: "was ist 12 mal 7").
  {
    const mm = U('^(?:rechne|berechne|was (?:ist|ergibt|sind|gibt)|wie ?viel (?:ist|sind|ergibt)|wieviel (?:ist|sind))\\s+(.+)$').exec(t);
    const raw = mm ? mm[1] : t;
    const expr = toExpression(raw);
    if (/\d/.test(expr) && /[+\-*/^]|sqrt/.test(expr)) {
      const v = evaluate(expr);
      if (v !== null) return { kind: 'math', expr: expr.replace(/\s+/g, ' '), value: v };
    }
  }

  // Theme.
  if (/^(?:(?:schalte |wechsle |aktiviere |mach |stell |setze )?(?:auf |in den |zum |das |den |es )?)?(dunkl\w*|dark|nacht\w*|hell\w*|light|auto\w*)(?: ?(?:mode|modus|design|thema|ansicht|darstellung))(?: an| ein| aktivieren| einschalten)?$/.test(f) ||
    /^(?:design|modus|thema|darstellung) (?:auf )?(dunkel|hell|automatisch|auto)$/.test(f) ||
    /^mach(?: es)? (dunkel|hell)(?:er)?$/.test(f)) {
    const mode = /dunk|dark|nacht/.test(f) ? 'dark' : /hell|light/.test(f) ? 'light' : 'auto';
    return { kind: 'theme', mode };
  }

  // Volume.
  if ((m = /\blautstaerke (?:auf |zu |bei )?(\d{1,3}|[a-z]+)(?: ?%| prozent)?$/.exec(f))) {
    const n = parseNumberWord(m[1]);
    if (n !== null) return { kind: 'volume', percent: Math.max(0, Math.min(100, n)) };
  }
  if (/^(?:mach(?: es| den ton)? |ton |etwas |bitte )?(lauter|leiser)$/.test(f) || /^lautstaerke (?:hoch|rauf|runter|erhoehen|verringern|senken)$/.test(f)) {
    return { kind: 'volume', delta: /lauter|hoch|rauf|erhoehen/.test(f) ? 15 : -15 };
  }
  if (/^(?:ton aus|stumm(?:schalten)?|mute|ton stumm|alles stumm|ruhe bitte)$/.test(f)) return { kind: 'volume', percent: 0 };
  if (/^(?:ton an|ton wieder an|stummschaltung aus)$/.test(f)) return { kind: 'volume', percent: 70 };

  // Hand tracking.
  {
    const handWord = '(?:handsteuerung|handtracking|hand tracking|gestensteuerung|kamera)';
    if (new RegExp(`^(?:starte|aktiviere|schalte|mach|oeffne)? ?(?:die |den )?${handWord} (?:an|ein|starten|aktivieren|einschalten)$`).test(f) ||
      new RegExp(`^(?:starte|aktiviere) (?:die |den )?${handWord}$`).test(f)) return { kind: 'hands', on: true };
    if (new RegExp(`^(?:stoppe|beende|deaktiviere|schalte|mach)? ?(?:die |den )?${handWord} (?:aus|ab|stoppen|beenden|deaktivieren|ausschalten)$`).test(f) ||
      new RegExp(`^(?:stoppe|stopp|beende|deaktiviere) (?:die |den )?${handWord}$`).test(f)) return { kind: 'hands', on: false };
  }

  // Wake word.
  if (/^(?:wake ?word|aktivierungswort|dauerhaft zuhoeren|zuhoeren) (?:an|ein|aktivieren|einschalten)$/.test(f) || /^hoer (?:dauerhaft|immer) zu$/.test(f)) return { kind: 'wakeWord', on: true };
  if (/^(?:wake ?word|aktivierungswort|zuhoeren) (?:aus|deaktivieren|ausschalten)$/.test(f) || /^hoer (?:auf zuzuhoeren|nicht mehr zu)$/.test(f)) return { kind: 'wakeWord', on: false };

  // Windows.
  if (/^(?:minimiere|minimier) alle(?:s| fenster)?$|^(?:zeig(?:e)?(?: mir)? (?:den )?(?:desktop|schreibtisch))$|^alle fenster (?:minimieren|weg|ausblenden)$/.test(f)) return { kind: 'minimizeAll' };
  if (/^(?:ordne|ordnen|sortiere|kachle) (?:die |alle )?fenster(?: an| nebeneinander)?$|^fenster (?:an)?ordnen$|^(?:alles |fenster )?nebeneinander$|^kacheln$/.test(f)) return { kind: 'tile' };
  if (/^(?:schliesse|schliess|beende|mach) alle(?:s| fenster| apps| programme)?(?: zu)?$/.test(f)) return { kind: 'closeAll' };

  // Settings with a section.
  if ((m = U('^(?:öffne |zeig(?:e)?(?: mir)? |geh(?:e)? (?:zu|in) )?(?:die )?einstellungen(?:\\s+(?:für|zu|zur|zum|der|des|von)\\s+(?:die |den |das )?(.+))?$').exec(t))) {
    const sub = m[1] ?? '';
    const tab = SETTINGS_TABS.find(([re]) => re.test(sub))?.[1] ?? null;
    return { kind: 'settings', tab };
  }

  // Music.
  if ((m = CHORD_RE.exec(t))) {
    const chord = normalizeChord(m[1]);
    return { kind: 'action', id: 'music.playChord', params: { chord }, fallbackApp: 'airmusic', say: `Ich spiele ${chord}.` };
  }
  if ((m = U('^(?:spiel(?:e)?)\\s+(?:die\\s+)?note\\s+([a-h](?:is|es|#|b)?\\d)$').exec(t))) {
    const raw = m[1];
    const note = raw[0].toLowerCase() === 'h' ? 'B' + raw.slice(1) : raw[0].toUpperCase() + raw.slice(1).replace(/is/i, '#').replace(/es/i, 'b');
    return { kind: 'action', id: 'music.playNote', params: { note }, fallbackApp: 'airmusic', say: `Note ${note}.` };
  }
  if ((m = /^(?:setze |stell(?:e)? )?(?:das )?tempo (?:auf )?(\d{2,3})(?: bpm)?$/.exec(f))) {
    return { kind: 'action', id: 'music.setTempo', params: { bpm: Number(m[1]) }, fallbackApp: 'airmusic', say: `Tempo ${m[1]} BPM.` };
  }

  // 3D objects.
  if ((m = U('^(?:füge?|füg|erstelle|erstell|erzeuge|mach|platziere)\\s+(?:mir\\s+)?(?:eine?[nm]?\\s+)?(?:neue[nsm]?\\s+)?(\\S+)(?:\\s+(?:hinzu|ein|an|in die szene|im 3d studio))*$').exec(t))) {
    const shape = SHAPES.find(([re]) => re.test(m![1]))?.[1];
    if (shape) return { kind: 'action', id: 'studio3d.addObject', params: { type: shape }, fallbackApp: 'studio3d', say: 'Objekt hinzugefügt.' };
  }

  // Open and close apps.
  if ((m = U('^(?:öffne|öffnen|starte|starten|zeig(?:e)?(?:\\s+mir)?|geh(?:e)?\\s+zu|wechsle\\s+zu|open|launch|start)\\s+(.+)$').exec(t))) {
    const target = m[1].trim();
    const instr = INSTRUMENTS.find(([re]) => re.test(target));
    if (instr) {
      return { kind: 'action', id: 'music.openInstrument', params: { instrument: instr[1] }, fallbackApp: 'airmusic', say: 'Instrument geöffnet.' };
    }
    if (!/^(?:datei|ordner)\b/i.test(target)) return { kind: 'openApp', appId: matchApp(target, apps), target };
  }
  if ((m = U('^(?:schließe|schließ|beende|close|quit)\\s+(.+?)(?:\\s+(?:app|fenster))?$').exec(t))) {
    return { kind: 'closeApp', appId: matchApp(m[1], apps), target: m[1] };
  }

  // File search.
  if ((m = U('^(?:such(?:e)?|finde?|zeig(?:e)?(?: mir)?|wo (?:ist|sind|liegt|liegen))\\s+(?:nach\\s+)?(?:der |die |den |meine[nr]? |alle )?(?:datei(?:en)?|dokument(?:e)?|notiz(?:en)?|bilder?|ordner)\\s+(?:mit |namens |über |zu |zum |zur |von |für )?[„"]?(.+?)[“"]?$').exec(t))) {
    return { kind: 'searchFiles', query: m[1] };
  }

  // Research and questions.
  if ((m = U('^(?:recherchiere|recherchier|such(?:e)?\\s+im\\s+(?:internet|netz|web)\\s+nach|google|schlag(?:e)?\\s+nach|wikipedia)\\s*(?:nach|zu|über)?\\s+(.+)$').exec(t))) {
    return { kind: 'research', query: m[1] };
  }
  if ((m = U('^(?:was (?:ist|sind|war|waren|bedeutet|heißt)|wer (?:ist|war|sind|waren)|erkläre?(?:\\s+mir)?|erklär mal|was weißt du über|wann (?:war|ist|wurde|fand)|wo (?:liegt|ist|befindet sich)|wie (?:funktioniert|funktionieren|hoch ist|groß ist|alt ist|viele einwohner hat))\\s+(.+)$').exec(t))) {
    return { kind: 'question', query: m[1] };
  }

  return { kind: 'none' };
}

function splitNote(rest: string): Intent {
  const body = rest.trim();
  if (!body) return { kind: 'note', title: '', text: '' };
  const colon = body.indexOf(':');
  if (colon > 0 && colon < 60) return { kind: 'note', title: body.slice(0, colon).trim(), text: body.slice(colon + 1).trim() };
  const firstWords = body.split(/\s+/).slice(0, 6).join(' ');
  return { kind: 'note', title: firstWords.length < body.length ? firstWords + ' ...' : firstWords, text: body };
}

/** Wikipedia-friendly query from a question remainder. */
export function researchQuery(q: string): string {
  return q
    .replace(U('^(?:der|die|das|ein|eine|einen|den|dem)\\s+'), '')
    .replace(/[?.!]+$/, '')
    .trim();
}
