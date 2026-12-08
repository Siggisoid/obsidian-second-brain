// Shared voice state (separate from the engine so the shell can show it
// without loading speech code).
import { createStore } from '../../core/store';

export type VoiceMode = 'off' | 'wake' | 'command' | 'dictation';

export const voiceStore = createStore<{
  mode: VoiceMode;
  micOpen: boolean;
  clap: boolean;
  level: number;
  interim: string;
  lastHeard: string;
  error: string | null;
  engine: 'browser' | 'claude' | null;
}>({
  mode: 'off',
  micOpen: false,
  clap: false,
  level: 0,
  interim: '',
  lastHeard: '',
  error: null,
  engine: null,
});
