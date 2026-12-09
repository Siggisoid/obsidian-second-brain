// React renderer for the safe Markdown tree. No dangerouslySetInnerHTML.
import { memo, type ReactNode } from 'react';
import { isSafeHref, parseMarkdown, type Block, type Inline } from './markdown';

function inl(nodes: Inline[], key = ''): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.t) {
      case 'text':
        return n.v;
      case 'code':
        return <code key={k}>{n.v}</code>;
      case 'strong':
        return <strong key={k}>{inl(n.c, k)}</strong>;
      case 'em':
        return <em key={k}>{inl(n.c, k)}</em>;
      case 'del':
        return <del key={k}>{inl(n.c, k)}</del>;
      case 'br':
        return <br key={k} />;
      case 'link':
        return isSafeHref(n.href) ? (
          <a key={k} href={n.href} target="_blank" rel="noopener noreferrer" title={n.href}>
            {inl(n.c, k)}
          </a>
        ) : (
          <span key={k}>{inl(n.c, k)}</span>
        );
    }
  });
}

function blocks(list: Block[], onToggle: ((line: number) => void) | undefined, key = ''): ReactNode[] {
  return list.map((b, i) => {
    const k = `${key}${i}`;
    switch (b.t) {
      case 'h': {
        const H = `h${Math.min(6, b.level)}` as 'h1';
        return <H key={k}>{inl(b.c)}</H>;
      }
      case 'p':
        return <p key={k}>{inl(b.c)}</p>;
      case 'hr':
        return <hr key={k} />;
      case 'code':
        return (
          <pre key={k} data-lang={b.lang || undefined}>
            <code>{b.v}</code>
          </pre>
        );
      case 'quote':
        return <blockquote key={k}>{blocks(b.c, onToggle, k + '.')}</blockquote>;
      case 'list': {
        const items = b.items.map((it, j) => {
          const body = it.c.length === 1 && it.c[0].t === 'p' ? inl(it.c[0].c) : blocks(it.c, onToggle, `${k}.${j}.`);
          if (it.task === null) return <li key={j}>{body}</li>;
          return (
            <li key={j} className={`nt-task ${it.task ? 'done' : ''}`}>
              <input
                type="checkbox"
                checked={it.task}
                disabled={!onToggle}
                onChange={() => onToggle?.(it.line)}
                aria-label={it.task ? 'Als offen markieren' : 'Als erledigt markieren'}
              />
              <div className="nt-task-body">{body}</div>
            </li>
          );
        });
        return b.ordered ? (
          <ol key={k} start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={k}>{items}</ul>
        );
      }
      case 'table':
        return (
          <div key={k} className="nt-table-wrap">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>
                      {inl(c)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, j) => (
                      <td key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>
                        {inl(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export const MarkdownView = memo(function MarkdownView({ source, onToggleTask }: { source: string; onToggleTask?: (line: number) => void }) {
  return <div className="nt-md">{blocks(parseMarkdown(source), onToggleTask)}</div>;
});
