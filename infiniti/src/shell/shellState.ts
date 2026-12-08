import { createStore } from '../core/store';

export type Panel = null | 'launcher' | 'control' | 'notifications' | 'menu' | 'appmenu';

export const shellStore = createStore<{
  panel: Panel;
  launcherQuery: string;
  exited: boolean;
  booted: boolean;
  killFlash: number;
}>({
  panel: null,
  launcherQuery: '',
  exited: false,
  booted: false,
  killFlash: 0,
});

export function togglePanel(p: Exclude<Panel, null>) {
  shellStore.set((s) => ({ panel: s.panel === p ? null : p }));
}

export function openLauncher(query = '') {
  shellStore.set({ panel: 'launcher', launcherQuery: query });
}

export function closePanels() {
  shellStore.set({ panel: null });
}
