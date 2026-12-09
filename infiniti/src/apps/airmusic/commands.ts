// Commands from actions (assistant, voice, AIR Control) to the running studio.
// Queued until the app window has mounted. Kept tiny: imported by the manifest.

export type InstrumentTab = 'piano' | 'guitar' | 'drums' | 'synth' | 'editor';

export type MusicCommand =
  | { type: 'tempo'; bpm: number }
  | { type: 'instrument'; instrument: InstrumentTab }
  | { type: 'record'; on: boolean }
  | { type: 'transport'; command: 'play' | 'stop' | 'rewind' }
  | { type: 'metronome'; on: boolean };

const queue: MusicCommand[] = [];
let handler: ((c: MusicCommand) => void) | null = null;

export function sendMusicCommand(c: MusicCommand) {
  if (handler) handler(c);
  else queue.push(c);
}

export function isStudioMounted(): boolean {
  return handler !== null;
}

export function setMusicCommandHandler(fn: (c: MusicCommand) => void): () => void {
  handler = fn;
  while (queue.length) fn(queue.shift()!);
  return () => {
    if (handler === fn) handler = null;
  };
}
