// Command channel between the manifest's global actions and the mounted
// 3D Studio. Commands sent before the app is mounted are queued.
import { bus } from '../../core/bus';

export type StudioCommand =
  | { type: 'addObject'; kind: string }
  | { type: 'newScene' }
  | { type: 'render' }
  | { type: 'frameAll' };

const EVENT = 'studio3d:command';
const queue: StudioCommand[] = [];
let mounted = false;

export function sendStudioCommand(c: StudioCommand) {
  if (mounted) bus.emit(EVENT, c);
  else queue.push(c);
}

/** Called by the mounted app; delivers queued commands immediately. */
export function attachStudioCommands(handler: (c: StudioCommand) => void): () => void {
  mounted = true;
  const off = bus.on<StudioCommand>(EVENT, handler);
  for (const c of queue.splice(0)) handler(c);
  return () => {
    mounted = false;
    off();
  };
}
