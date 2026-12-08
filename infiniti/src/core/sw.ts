// Offline support for the standalone/PWA host. The sandboxed artifact host
// refuses service workers, so registration is skipped there.
import { isArtifact } from './platform';
import { createStore } from './store';

export const swStore = createStore<{ state: 'none' | 'active' | 'update' | 'unsupported'; reg: ServiceWorkerRegistration | null }>({
  state: 'none',
  reg: null,
});

export function registerServiceWorker() {
  if (import.meta.env.DEV || isArtifact() || !('serviceWorker' in navigator)) {
    swStore.set({ state: 'unsupported' });
    return;
  }
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register(`./sw.js?v=${__INFINITI_VERSION__}`, { scope: './' });
      swStore.set({ state: 'active', reg });
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) swStore.set({ state: 'update' });
        });
      });
    } catch (err) {
      console.warn('[sw] Registrierung fehlgeschlagen', err);
      swStore.set({ state: 'unsupported' });
    }
  });
}

/** Ask the browser for a newer version of INFINITI (Settings > Updates). */
export async function checkForUpdate(): Promise<'update' | 'current' | 'unsupported'> {
  const reg = swStore.get().reg;
  if (!reg) return 'unsupported';
  await reg.update();
  return reg.waiting || reg.installing ? 'update' : 'current';
}

export function applyUpdate() {
  const reg = swStore.get().reg;
  reg?.waiting?.postMessage('skip-waiting');
  setTimeout(() => location.reload(), 300);
}
