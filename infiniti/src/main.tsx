import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import './shell/shell.css';
import { runAction } from './core/actions';
import { applyToDocument, settingsStore } from './core/settings';
import { vfs } from './core/storage/vfs';
import { registerServiceWorker } from './core/sw';
import { Shell } from './shell/Shell';
import { allApps } from './apps/registry';
import { openLauncher, shellStore } from './shell/shellState';
import { injectHandFrame } from './input/hands/service';
import { keyboardStore } from './input/hands/keyboard';
import { closeWindow, openApp, wmStore } from './shell/wm';

applyToDocument();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
registerServiceWorker();

// Development handle for automated UI checks (not present in production builds).
if (import.meta.env.DEV) {
  (window as unknown as { __infiniti: unknown }).__infiniti = { openApp, closeWindow, openLauncher, apps: allApps, wmStore, vfs, runAction, shellStore, settingsStore, keyboardStore, injectHandFrame };
}
