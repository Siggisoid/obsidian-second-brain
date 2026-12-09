// Small, safe Markdown engine for INFINITI notes. It never produces raw HTML
// from the source: text is parsed into a tree that is rendered either as React
// elements (preview) or as escaped HTML (export). Only https links survive.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'br' };

export interface ListItem {
  c: Block[];
  /** null: no checkbox; true/false: task item state. */
  task: boolean | null;
  /** Source line of the item marker (0-based), used to toggle tasks. */
  line: number;
}

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'hr' }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] };

interface Line {
  s: string;
  n: number;
}

// ---- inline -----------------------------------------------------------------

const ESC_CHARS = '\\`*_{}[]()#+-.!~|>';
const PLACEHOLDER_BASE = 0xe000;

function protectEscapes(s: string): string {
  return s.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (_m, ch: string) => String.fromCharCode(PLACEHOLDER_BASE + ESC_CHARS.indexOf(ch)));
}

function restoreEscapes(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    out += c >= PLACEHOLDER_BASE && c < PLACEHOLDER_BASE + ESC_CHARS.length ? ESC_CHARS[c - PLACEHOLDER_BASE] : ch;
  }
  return out;
}

export function isSafeHref(href: string): boolean {
  return /^https:\/\/[^\s<>"']+$/i.test(href.trim());
}

type Rule = { re: RegExp; make: (m: RegExpExecArray) => Inline | null };

const RULES: Rule[] = [
  { re: /`([^`\n]+)`/, make: (m) => ({ t: 'code', v: restoreEscapes(m[1]) }) },
  {
    re: /\[([^\]\n]+)\]\(([^)\s]+)\)/,
    make: (m) => (isSafeHref(restoreEscapes(m[2])) ? { t: 'link', href: restoreEscapes(m[2]), c: parseInlineRaw(m[1]) } : null),
  },
  { re: /https:\/\/[^\s<>()"'\]]*[^\s<>()"'\].,;:!?]/, make: (m) => ({ t: 'link', href: restoreEscapes(m[0]), c: [{ t: 'text', v: restoreEscapes(m[0]) }] }) },
  { re: /\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__/, make: (m) => ({ t: 'strong', c: parseInlineRaw(m[1] ?? m[2]) }) },
  { re: /~~(?=\S)([\s\S]*?\S)~~/, make: (m) => ({ t: 'del', c: parseInlineRaw(m[1]) }) },
  { re: /\*(?=[^\s*])([\s\S]*?[^\s*])\*|(?<![A-Za-z0-9])_(?=\S)([\s\S]*?\S)_(?![A-Za-z0-9])/, make: (m) => ({ t: 'em', c: parseInlineRaw(m[1] ?? m[2]) }) },
];

function pushText(out: Inline[], v: string) {
  if (!v) return;
  const parts = v.split('\n');
  parts.forEach((p, i) => {
    if (i > 0) out.push({ t: 'br' });
    if (!p) return;
    const last = out[out.length - 1];
    if (last && last.t === 'text') last.v += restoreEscapes(p);
    else out.push({ t: 'text', v: restoreEscapes(p) });
  });
}

function parseInlineRaw(s: string): Inline[] {
  const out: Inline[] = [];
  let rest = s;
  while (rest) {
    let best: { idx: number; m: RegExpExecArray; rule: Rule } | null = null;
    for (const rule of RULES) {
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.idx)) best = { idx: m.index, m, rule };
    }
    if (!best) {
      pushText(out, rest);
      break;
    }
    const node = best.rule.make(best.m);
    if (!node) {
      // Not allowed (e.g. a non-https link): keep the text but skip past the opening bracket.
      pushText(out, rest.slice(0, best.idx + 1));
      rest = rest.slice(best.idx + 1);
      continue;
    }
    pushText(out, rest.slice(0, best.idx));
    out.push(node);
    rest = rest.slice(best.idx + best.m[0].length);
  }
  return out;
}

export function parseInline(s: string): Inline[] {
  return parseInlineRaw(protectEscapes(s));
}

// ---- blocks -----------------------------------------------------------------

const RE_HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RE_HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const RE_FENCE = /^ {0,3}(```|~~~)\s*([\w+-]*)\s*$/;
const RE_QUOTE = /^ {0,3}> ?(.*)$/;
const RE_LIST = /^( {0,12})([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RE_TASK = /^\[( |x|X)\]\s+(.*)$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function splitRow(s: string): string[] {
  let t = s.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && t[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (t[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += t[i];
  }
  cells.push(cur.trim());
  return cells;
}

function isBlockStart(s: string): boolean {
  return RE_HEADING.test(s) || RE_HR.test(s) || RE_FENCE.test(s) || RE_QUOTE.test(s) || RE_LIST.test(s);
}

function parseLines(lines: Line[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const { s } = lines[i];
    if (!s.trim()) {
      i++;
      continue;
    }
    const fence = RE_FENCE.exec(s);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp('^ {0,3}' + fence[1] + '\\s*$').test(lines[i].s)) body.push(lines[i++].s);
      i++; // closing fence (or end)
      out.push({ t: 'code', lang: fence[2], v: body.join('\n') });
      continue;
    }
    const h = RE_HEADING.exec(s);
    if (h) {
      out.push({ t: 'h', level: h[1].length, c: parseInline(h[2]) });
      i++;
      continue;
    }
    if (RE_HR.test(s)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (RE_QUOTE.test(s)) {
      const inner: Line[] = [];
      while (i < lines.length && lines[i].s.trim() && RE_QUOTE.test(lines[i].s)) {
        inner.push({ s: RE_QUOTE.exec(lines[i].s)![1], n: lines[i].n });
        i++;
      }
      out.push({ t: 'quote', c: parseLines(inner) });
      continue;
    }
    const li = RE_LIST.exec(s);
    if (li) {
      const baseIndent = li[1].length;
      const ordered = /\d/.test(li[2]);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = RE_LIST.exec(lines[i].s);
        if (!m || m[1].length !== baseIndent || /\d/.test(m[2]) !== ordered) break;
        const itemLine = lines[i].n;
        let text = m[3];
        let task: boolean | null = null;
        const tm = RE_TASK.exec(text);
        if (tm) {
          task = tm[1] !== ' ';
          text = tm[2];
        }
        const body: Line[] = [{ s: text, n: itemLine }];
        i++;
        // Continuation lines: deeper indented content, or lazy paragraph continuation.
        while (i < lines.length) {
          const ln = lines[i].s;
          if (!ln.trim()) {
            const next = lines[i + 1]?.s ?? '';
            const nextIndent = next.length - next.trimStart().length;
            if (next.trim() && nextIndent > baseIndent && !(RE_LIST.exec(next)?.[1].length === baseIndent)) {
              body.push({ s: '', n: lines[i].n });
              i++;
              continue;
            }
            break;
          }
          const indent = ln.length - ln.trimStart().length;
          const sub = RE_LIST.exec(ln);
          if (sub && sub[1].length <= baseIndent) break;
          if (indent > baseIndent) {
            body.push({ s: ln.slice(Math.min(indent, baseIndent + 2 + (ordered ? 1 : 0))), n: lines[i].n });
            i++;
            continue;
          }
          if (isBlockStart(ln)) break;
          body.push({ s: ln, n: lines[i].n });
          i++;
        }
        items.push({ c: parseLines(body), task, line: itemLine });
      }
      out.push({ t: 'list', ordered, start: ordered ? parseInt(li[2], 10) || 1 : 1, items });
      continue;
    }
    // Table: header row followed by a separator row.
    if (s.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1].s) && lines[i + 1].s.includes('-')) {
      const head = splitRow(s);
      const align: Align[] = splitRow(lines[i + 1].s).map((c) => {
        const l = c.startsWith(':');
        const r = c.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
      });
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].s.trim() && lines[i].s.includes('|')) {
        const cells = splitRow(lines[i].s);
        rows.push(head.map((_, k) => parseInline(cells[k] ?? '')));
        i++;
      }
      out.push({ t: 'table', align: head.map((_, k) => align[k] ?? null), head: head.map((c) => parseInline(c)), rows });
      continue;
    }
    // Paragraph: until blank line or another block start.
    const para: string[] = [s];
    i++;
    while (i < lines.length && lines[i].s.trim() && !isBlockStart(lines[i].s)) para.push(lines[i++].s);
    out.push({ t: 'p', c: parseInline(para.map((p) => p.replace(/\s+$/, '')).join('\n')) });
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n').map((s, n) => ({ s: s.replace(/\t/g, '    '), n }));
  return parseLines(lines);
}

/** Toggle the task checkbox on a given source line. Returns the new text. */
export function toggleTask(src: string, line: number): string {
  const lines = src.split('\n');
  const l = lines[line];
  if (l === undefined) return src;
  lines[line] = l.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[( |x|X)\]/, (_m, pre: string, st: string) => `${pre}[${st === ' ' ? 'x' : ' '}]`);
  return lines.join('\n');
}

// ---- HTML (export) ----------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function inlineHtml(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case 'text':
          return escapeHtml(n.v);
        case 'code':
          return `<code>${escapeHtml(n.v)}</code>`;
        case 'strong':
          return `<strong>${inlineHtml(n.c)}</strong>`;
        case 'em':
          return `<em>${inlineHtml(n.c)}</em>`;
        case 'del':
          return `<del>${inlineHtml(n.c)}</del>`;
        case 'br':
          return '<br>';
        case 'link':
          return isSafeHref(n.href) ? `<a href="${escapeHtml(n.href)}" rel="noopener noreferrer">${inlineHtml(n.c)}</a>` : inlineHtml(n.c);
      }
    })
    .join('');
}

function blocksHtml(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case 'h':
          return `<h${b.level}>${inlineHtml(b.c)}</h${b.level}>`;
        case 'p':
          return `<p>${inlineHtml(b.c)}</p>`;
        case 'hr':
          return '<hr>';
        case 'code':
          return `<pre><code${b.lang ? ` class="language-${escapeHtml(b.lang)}"` : ''}>${escapeHtml(b.v)}</code></pre>`;
        case 'quote':
          return `<blockquote>${blocksHtml(b.c)}</blockquote>`;
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul';
          const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
          const items = b.items
            .map((it) => {
              const box = it.task === null ? '' : `<input type="checkbox" disabled${it.task ? ' checked' : ''}> `;
              const inner = it.c.length === 1 && it.c[0].t === 'p' ? inlineHtml(it.c[0].c) : blocksHtml(it.c);
              return `<li${it.task !== null ? ' class="task"' : ''}>${box}${inner}</li>`;
            })
            .join('');
          return `<${tag}${start}>${items}</${tag}>`;
        }
        case 'table': {
          const al = (k: number) => (b.align[k] ? ` style="text-align:${b.align[k]}"` : '');
          const head = b.head.map((c, k) => `<th${al(k)}>${inlineHtml(c)}</th>`).join('');
          const rows = b.rows.map((r) => `<tr>${r.map((c, k) => `<td${al(k)}>${inlineHtml(c)}</td>`).join('')}</tr>`).join('');
          return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
        }
      }
    })
    .join('\n');
}

export function markdownToHtml(src: string): string {
  return blocksHtml(parseMarkdown(src));
}

/** Standalone HTML document for export (all content escaped, no scripts). */
export function markdownToHtmlDocument(title: string, src: string): string {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title>
<style>
body{font:16px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1b1f3a}
h1,h2,h3{line-height:1.25}code{background:#eef0fb;padding:1px 5px;border-radius:4px;font-size:.92em}
pre{background:#11152e;color:#e7eaff;padding:14px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}
blockquote{border-left:3px solid #6b7cff;margin:0;padding:2px 14px;color:#4a5078}
table{border-collapse:collapse}th,td{border:1px solid #ccd2ee;padding:5px 9px}li.task{list-style:none}
</style>
</head>
<body>
${markdownToHtml(src)}
</body>
</html>
`;
}

// ---- plain text -------------------------------------------------------------

function inlineText(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case 'text':
        case 'code':
          return n.v;
        case 'br':
          return '\n';
        case 'link': {
          const label = inlineText(n.c);
          return label === n.href ? n.href : `${label} (${n.href})`;
        }
        default:
          return inlineText(n.c);
      }
    })
    .join('');
}

function blocksText(blocks: Block[], indent = ''): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case 'h':
        case 'p':
          return indent + inlineText(b.c).replace(/\n/g, '\n' + indent);
        case 'hr':
          return indent + '----------';
        case 'code':
          return b.v
            .split('\n')
            .map((l) => indent + '    ' + l)
            .join('\n');
        case 'quote':
          return blocksText(b.c, indent + '| ');
        case 'list':
          return b.items
            .map((it, k) => {
              const mark = it.task !== null ? (it.task ? '[x] ' : '[ ] ') : '';
              const bullet = b.ordered ? `${b.start + k}. ` : '- ';
              const body = blocksText(it.c, indent + '   ').trimStart();
              return `${indent}${bullet}${mark}${body}`;
            })
            .join('\n');
        case 'table':
          return [b.head, ...b.rows].map((r) => indent + r.map((c) => inlineText(c)).join(' | ')).join('\n');
      }
    })
    .join('\n\n');
}

export function markdownToText(src: string): string {
  return blocksText(parseMarkdown(src));
}

/** First meaningful line as a short plain-text snippet. */
export function snippetOf(src: string, max = 120): string {
  for (const raw of src.split('\n')) {
    const l = raw
      .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s*/, '')
      .replace(/^\[( |x|X)\]\s*/, '')
      .replace(/[*_~`]/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .trim();
    if (l && !/^[-*_]{3,}$/.test(l)) return l.length > max ? l.slice(0, max - 3) + '...' : l;
  }
  return '';
}
