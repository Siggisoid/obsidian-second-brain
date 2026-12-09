// Test environment: in-memory IndexedDB and small browser shims for jsdom.
import 'fake-indexeddb/auto';

if (typeof globalThis.matchMedia !== 'function') {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof matchMedia;
}

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (<T>(v: T): T => JSON.parse(JSON.stringify(v))) as typeof structuredClone;
}
