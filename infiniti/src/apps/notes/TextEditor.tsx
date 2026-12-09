// Markdown / plain text editor with formatting toolbar, live preview and
// autosave. Text changes go through execCommand where possible so the
// browser's own undo stack keeps working.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { notify } from '../../core/notifications';
import { useVfsVersion, vfs } from '../../core/storage/vfs';
import { extOf } from '../../core/util';
import { Icon } from '../../ui';
import { toggleTask } from './markdown';
import { MarkdownView } from './MarkdownView';
import type { EditorHandle } from './SketchEditor';

export type EditMode = 'edit' | 'split' | 'preview';

function insertText(ta: HTMLTextAreaElement, text: string) {
  ta.focus();
  let ok = false;
  try {
    ok = document.execCommand('insertText', false, text);
  } catch {
    ok = false;
  }
  if (!ok) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function wrap(ta: HTMLTextAreaElement, before: string, after: string, placeholder: string) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const inner = value.slice(s, e) || placeholder;
  // Toggle off when the selection is already wrapped.
  if (value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after && e > s) {
    ta.setSelectionRange(s - before.length, e + after.length);
    insertText(ta, inner);
    ta.setSelectionRange(s - before.length, s - before.length + inner.length);
    return;
  }
  insertText(ta, before + inner + after);
  ta.setSelectionRange(s + before.length, s + before.length + inner.length);
}

function prefixLines(ta: HTMLTextAreaElement, prefix: string | ((i: number) => string), matcher: RegExp) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const ls = value.lastIndexOf('\n', s - 1) + 1;
  let le = value.indexOf('\n', e > s && value[e - 1] === '\n' ? e - 1 : e);
  if (le < 0) le = value.length;
  const lines = value.slice(ls, le).split('\n');
  const all = lines.every((l) => matcher.test(l));
  const out = lines.map((l, i) => (all ? l.replace(matcher, '') : (typeof prefix === 'function' ? prefix(i) : prefix) + l.replace(/^\s*([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?|^\s*>\s?|^#{1,6}\s+/, ''))).join('\n');
  ta.setSelectionRange(ls, le);
  insertText(ta, out);
  ta.setSelectionRange(ls, ls + out.length);
}

const TABLE_TEMPLATE = '\n| Spalte 1 | Spalte 2 |\n|---|---|\n| Wert | Wert |\n';

export const TextEditor = forwardRef<
  EditorHandle,
  { path: string; mode: EditMode; onStatus: (s: 'saved' | 'dirty' | 'saving' | 'error') => void; onStats?: (words: number, chars: number) => void }
>(function TextEditor({ path, mode, onStatus, onStats }, ref) {
  const v = useVfsVersion();
  const isMd = extOf(path) === '.md';
  const effMode: EditMode = isMd ? mode : 'edit';
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<string | null>(null);
  const loadedMod = useRef(0);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const taRef = useRef<HTMLTextAreaElement>(null);
  const pvRef = useRef<HTMLDivElement>(null);

  textRef.current = text;

  const load = useCallback(async () => {
    try {
      const t = await vfs.readText(path);
      loadedMod.current = vfs.resolve(path)?.modified ?? 0;
      dirty.current = false;
      setText(t);
      setError(null);
      onStatus('saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [path, onStatus]);

  useEffect(() => {
    setText(null);
    void load();
  }, [load]);

  // Reload when another app changed the file and we have no unsaved edits.
  useEffect(() => {
    const n = vfs.resolve(path);
    if (n && text !== null && !dirty.current && n.modified !== loadedMod.current) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);

  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    const t = textRef.current;
    if (!dirty.current || t === null) return true;
    onStatus('saving');
    try {
      dirty.current = false;
      const node = await vfs.write(path, t, { mime: isMd ? 'text/markdown' : 'text/plain' });
      loadedMod.current = node.modified;
      onStatus('saved');
      return true;
    } catch (e) {
      dirty.current = true;
      onStatus('error');
      notify({ title: 'Notiz nicht gespeichert', body: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  }, [path, isMd, onStatus]);

  useImperativeHandle(ref, () => ({ flush: save }), [save]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (dirty.current) void save();
    },
    [save],
  );

  useEffect(() => {
    if (text === null || !onStats) return;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    onStats(words, text.length);
  }, [text, onStats]);

  const change = (t: string) => {
    setText(t);
    dirty.current = true;
    onStatus('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 700);
  };

  const ta = () => taRef.current;
  const act = (fn: (t: HTMLTextAreaElement) => void) => () => {
    const t = ta();
    if (t) fn(t);
  };
  const tools: { label: string; icon?: string; glyph?: string; run: () => void; key?: string }[] = [
    { label: 'Überschrift', icon: 'type', run: act((t) => prefixLines(t, '## ', /^#{1,6}\s+/)) },
    { label: 'Fett (Strg+B)', glyph: 'B', run: act((t) => wrap(t, '**', '**', 'fett')) },
    { label: 'Kursiv (Strg+I)', glyph: 'I', run: act((t) => wrap(t, '*', '*', 'kursiv')) },
    { label: 'Durchgestrichen', glyph: 'S', run: act((t) => wrap(t, '~~', '~~', 'Text')) },
    { label: 'Code', icon: 'code', run: act((t) => (t.value.slice(t.selectionStart, t.selectionEnd).includes('\n') ? wrap(t, '```\n', '\n```', 'Code') : wrap(t, '`', '`', 'Code'))) },
    { label: 'Aufzählung', icon: 'list', run: act((t) => prefixLines(t, '- ', /^\s*[-*+]\s+(?!\[[ xX]\])/)) },
    { label: 'Nummerierte Liste', glyph: '1.', run: act((t) => prefixLines(t, (i) => `${i + 1}. `, /^\s*\d{1,9}[.)]\s+/)) },
    { label: 'Aufgabe', icon: 'check', run: act((t) => prefixLines(t, '- [ ] ', /^\s*[-*+]\s+\[[ xX]\]\s+/)) },
    { label: 'Zitat', glyph: '"', run: act((t) => prefixLines(t, '> ', /^\s*>\s?/)) },
    { label: 'Link (Strg+K)', icon: 'link', run: act((t) => wrap(t, '[', '](https://)', 'Linktext')) },
    { label: 'Tabelle', icon: 'grid', run: act((t) => insertText(t, TABLE_TEMPLATE)) },
    { label: 'Trennlinie', icon: 'minus', run: act((t) => insertText(t, '\n\n---\n\n')) },
  ];

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (isMd && mod && k === 'b') {
      e.preventDefault();
      wrap(t, '**', '**', 'fett');
      return;
    }
    if (isMd && mod && k === 'i') {
      e.preventDefault();
      wrap(t, '*', '*', 'kursiv');
      return;
    }
    if (isMd && mod && k === 'k') {
      e.preventDefault();
      e.stopPropagation();
      wrap(t, '[', '](https://)', 'Linktext');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: en, value } = t;
      if (s === en && !e.shiftKey) {
        insertText(t, '  ');
        return;
      }
      const ls = value.lastIndexOf('\n', s - 1) + 1;
      const le = value.indexOf('\n', en) < 0 ? value.length : value.indexOf('\n', en);
      const block = value
        .slice(ls, le)
        .split('\n')
        .map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l))
        .join('\n');
      t.setSelectionRange(ls, le);
      insertText(t, block);
      t.setSelectionRange(ls, ls + block.length);
      return;
    }
    if (isMd && e.key === 'Enter' && !e.shiftKey && !mod) {
      const { selectionStart: s, selectionEnd: en, value } = t;
      if (s !== en) return;
      const ls = value.lastIndexOf('\n', s - 1) + 1;
      const line = value.slice(ls, s);
      const m = /^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/.exec(line);
      if (!m) return;
      e.preventDefault();
      if (line.trim() === m[0].trim()) {
        t.setSelectionRange(ls, s);
        insertText(t, '');
        return;
      }
      let marker = m[2];
      if (/\d/.test(marker)) marker = `${parseInt(marker, 10) + 1}${marker.slice(-1)}`;
      insertText(t, `\n${m[1]}${marker} ${m[3] ? '[ ] ' : ''}`);
    }
  };

  const syncScroll = () => {
    const a = taRef.current;
    const b = pvRef.current;
    if (!a || !b || effMode !== 'split') return;
    const ratio = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight);
    b.scrollTop = ratio * (b.scrollHeight - b.clientHeight);
  };

  if (error) {
    return (
      <div className="nt-sketch-error">
        <Icon name="alert" size={28} />
        <span>Notiz konnte nicht geladen werden: {error}</span>
      </div>
    );
  }
  if (text === null) return <div className="nt-loading">Lade Notiz...</div>;

  return (
    <div className={`nt-editor mode-${effMode}`}>
      {isMd && effMode !== 'preview' && (
        <div className="nt-fmt" role="toolbar" aria-label="Formatierung">
          {tools.map((t) => (
            <button key={t.label} type="button" className="nt-fmt-btn" title={t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={t.run}>
              {t.icon ? <Icon name={t.icon} size={15} /> : <span className={`nt-glyph g-${t.glyph === 'B' ? 'b' : t.glyph === 'I' ? 'i' : t.glyph === 'S' ? 's' : 'x'}`}>{t.glyph}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="nt-panes">
        {effMode !== 'preview' && (
          <textarea
            ref={taRef}
            className="nt-textarea"
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            onScroll={syncScroll}
            onBlur={() => void save()}
            spellCheck
            placeholder={isMd ? 'Schreibe los. Markdown wird unterstützt: # Überschrift, **fett**, - [ ] Aufgabe ...' : 'Text eingeben ...'}
            aria-label="Notiztext"
          />
        )}
        {isMd && effMode !== 'edit' && (
          <div className="nt-preview" ref={pvRef}>
            {text.trim() ? (
              <MarkdownView source={text} onToggleTask={(line) => change(toggleTask(textRef.current ?? '', line))} />
            ) : (
              <div className="ui-muted nt-preview-empty">Noch kein Inhalt.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
