// Small layout helpers shared by the settings sections.
import type { ReactNode } from 'react';

export function Section({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-section">
      <h3>{title}</h3>
      {desc && <p className="st-desc">{desc}</p>}
      <div className="st-card">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children, wide }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={`st-row ${wide ? 'wide' : ''}`}>
      <div className="st-row-text">
        <div className="st-row-label">{label}</div>
        {hint && <div className="st-row-hint">{hint}</div>}
      </div>
      {children !== undefined && <div className="st-row-ctrl">{children}</div>}
    </div>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="st-kv">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
