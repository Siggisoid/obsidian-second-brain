// Contract between the shell and every INFINITI app.
import type { ComponentType, ReactNode } from 'react';
import type { ActionDef } from '../core/actions';

export type AppCategory = 'system' | 'produktiv' | 'kreativ' | 'musik' | '3d' | 'air';

export interface AppIcon {
  /** SVG content drawn in a 24x24 viewBox (stroke icons, currentColor). */
  glyph: ReactNode;
  /** Gradient of the icon tile. */
  from: string;
  to: string;
}

/** Arguments passed when an app is opened, e.g. a file to load. */
export interface AppLaunchArgs {
  path?: string;
  [key: string]: unknown;
}

export interface AppProps {
  winId: string;
  /** Launch args. Single-instance apps receive new args (and a higher argsRev) when reopened. */
  args?: AppLaunchArgs;
  argsRev?: number;
}

export interface AppManifest {
  id: string;
  name: string;
  description: string;
  category: AppCategory;
  icon: AppIcon;
  /** Lazily loaded UI. Keep heavy dependencies (three, mediapipe) behind this. */
  load: () => Promise<{ default: ComponentType<AppProps> }>;
  defaultSize?: { w: number; h: number };
  minSize?: { w: number; h: number };
  /** Opening again focuses the existing window and passes the new args. */
  singleInstance?: boolean;
  /** File extensions this app opens from the Files app, e.g. ['.md', '.txt']. */
  fileTypes?: string[];
  keywords?: string[];
  /** Pinned in the dock by default; lower order is further left. */
  dock?: boolean;
  order?: number;
  /** Global actions (work even when the app is closed). */
  actions?: ActionDef[];
  /**
   * 'pointer' (default): the hand cursor emulates mouse/touch in this window.
   * 'raw': the app reads hand frames itself; the cursor does not click inside it.
   */
  handMode?: 'pointer' | 'raw';
  /** Runs once on the very first start (seed example files). */
  onFirstRun?: () => Promise<void>;
  /** Hidden from launcher (e.g. helper windows). */
  hidden?: boolean;
}
