import type { CSSProperties } from 'react';
import type { AppManifest } from '../apps/types';

export function AppTile({ app, size = 50, style }: { app: AppManifest; size?: number; style?: CSSProperties }) {
  return (
    <div
      className="app-tile tile"
      style={{ width: size, height: size, background: `linear-gradient(140deg, ${app.icon.from}, ${app.icon.to})`, ...style }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        {app.icon.glyph}
      </svg>
    </div>
  );
}

/** INFINITI logo mark: an infinity loop drawn as a glowing ribbon. */
export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id="lg-inf" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#6fa6ff" />
          <stop offset="1" stopColor="#b38bff" />
        </linearGradient>
      </defs>
      <path
        d="M24 24c-4-5.5-7.5-8.5-11.5-8.5a8.5 8.5 0 0 0 0 17c4 0 7.5-3 11.5-8.5zm0 0c4 5.5 7.5 8.5 11.5 8.5a8.5 8.5 0 0 0 0-17c-4 0-7.5 3-11.5 8.5z"
        fill="none"
        stroke="url(#lg-inf)"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
