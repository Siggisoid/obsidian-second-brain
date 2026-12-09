// Settings window with a section sidebar. Opened with args.tab to jump to a
// section (e.g. from the assistant or the menu bar).
import { useEffect, useState } from 'react';
import { usePlatform } from '../../shell/hooks';
import { Icon } from '../../ui/icons';
import type { AppProps } from '../types';
import { AISection } from './ai';
import { AboutSection, AudioSection, DesignSection, DesktopSection, UpdatesSection } from './general';
import { HandsSection, VoiceSection } from './sensors';
import { PerformanceSection, PrivacySection, StorageSection } from './system';
import './settings.css';

const TABS = [
  { id: 'design', label: 'Darstellung', icon: 'palette', C: DesignSection },
  { id: 'desktop', label: 'Desktop und Dock', icon: 'dock', C: DesktopSection },
  { id: 'hands', label: 'Kamera und Hände', icon: 'hand', C: HandsSection },
  { id: 'voice', label: 'Mikrofon und Sprache', icon: 'mic', C: VoiceSection },
  { id: 'audio', label: 'Audio', icon: 'volume', C: AudioSection },
  { id: 'ai', label: 'KI-Assistent', icon: 'sparkle', C: AISection },
  { id: 'storage', label: 'Speicher und Backup', icon: 'storage', C: StorageSection },
  { id: 'privacy', label: 'Datenschutz und Sicherheit', icon: 'shield', C: PrivacySection },
  { id: 'performance', label: 'Leistung und Hardware', icon: 'gauge', C: PerformanceSection },
  { id: 'updates', label: 'Updates', icon: 'refresh', C: UpdatesSection },
  { id: 'about', label: 'Über INFINITI', icon: 'info', C: AboutSection },
] as const;

type TabId = (typeof TABS)[number]['id'];

const ALIASES: Record<string, TabId> = { hardware: 'performance', ki: 'ai', kamera: 'hands', mikrofon: 'voice', datenschutz: 'privacy', speicher: 'storage' };

function toTab(v: unknown): TabId | null {
  if (typeof v !== 'string') return null;
  if (TABS.some((t) => t.id === v)) return v as TabId;
  return ALIASES[v] ?? null;
}

export default function SettingsApp({ args, argsRev }: AppProps) {
  const [tab, setTab] = useState<TabId>(toTab(args?.tab) ?? 'design');
  const compact = usePlatform().compact;
  useEffect(() => {
    const t = toTab(args?.tab);
    if (t) setTab(t);
  }, [args, argsRev]);
  const cur = TABS.find((t) => t.id === tab) ?? TABS[0];
  const C = cur.C;
  return (
    <div className={`app-root st-root ${compact ? 'compact' : ''}`}>
      <div className="app-body">
        <nav className="st-nav" aria-label="Einstellungsbereiche">
          {TABS.map((t) => (
            <button key={t.id} className={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={t.id === tab ? 'page' : undefined}>
              <Icon name={t.icon} size={17} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <main className="st-main" key={tab}>
          <h2 className="st-title">{cur.label}</h2>
          <C />
        </main>
      </div>
    </div>
  );
}
