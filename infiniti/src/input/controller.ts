// High-level switches for hand and voice control used by the shell, the
// control center, actions and the assistant. The voice engine is imported
// statically: inside the Claude viewer, dictation must start synchronously
// from the user's click.
import { notify } from '../core/notifications';
import { handStatus, startHands, stopHands } from './hands/service';
import { listenOnce, startWakeWord, stopVoice } from './voice/engine';
import { voiceStore } from './voice/state';

export async function toggleHands(): Promise<boolean> {
  const st = handStatus.get().state;
  if (st === 'running' || st === 'loading') {
    stopHands();
    notify({ title: 'Handsteuerung aus', body: 'Die Kamera ist ausgeschaltet.', tone: 'info' });
    return false;
  }
  return startHands('camera');
}

export async function toggleVoice(): Promise<void> {
  if (voiceStore.get().mode !== 'off') stopVoice();
  else await listenOnce();
}

export async function stopVoiceNow(): Promise<void> {
  stopVoice();
}

export async function setWakeWord(on: boolean): Promise<void> {
  if (on) await startWakeWord();
  else stopVoice();
}
