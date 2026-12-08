// Global event bus for loose coupling between shell, apps and services.
type Handler = (payload: any) => void;

const handlers = new Map<string, Set<Handler>>();

export const bus = {
  on<T = unknown>(event: string, fn: (payload: T) => void): () => void {
    let set = handlers.get(event);
    if (!set) handlers.set(event, (set = new Set()));
    set.add(fn as Handler);
    return () => set!.delete(fn as Handler);
  },
  once<T = unknown>(event: string, fn: (payload: T) => void): () => void {
    const off = bus.on<T>(event, (p) => {
      off();
      fn(p);
    });
    return off;
  },
  emit<T = unknown>(event: string, payload?: T): void {
    const set = handlers.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[bus] handler for "${event}" failed`, err);
      }
    }
  },
};

/** Well-known event names. Apps may define their own with an "appId:" prefix. */
export const EV = {
  killSwitch: 'system:killswitch',
  vfsChange: 'vfs:change',
  settingsChange: 'settings:change',
  openFile: 'system:open-file',
  appArgs: 'wm:app-args',
  online: 'system:online',
} as const;
