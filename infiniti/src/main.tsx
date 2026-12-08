import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import './shell/shell.css';
import { applyToDocument } from './core/settings';
import { registerServiceWorker } from './core/sw';
import { Shell } from './shell/Shell';

applyToDocument();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
registerServiceWorker();
