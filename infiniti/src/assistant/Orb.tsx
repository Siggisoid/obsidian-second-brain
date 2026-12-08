// Floating assistant orb on the desktop. Shows the assistant's state at all
// times; click opens the assistant.
import { useStore } from '../core/store';
import { voiceStore } from '../input/voice/state';
import { openApp, wmStore } from '../shell/wm';
import { OrbCanvas } from './OrbCanvas';
import { assistantStore, ORB_LABEL } from './state';

export function Orb() {
  const { state, visible } = useStore(assistantStore, (s) => ({ state: s.state, visible: s.orbVisible }));
  const interim = useStore(voiceStore, (v) => v.interim);
  const assistantOpen = useStore(wmStore, (s) => s.windows.some((w) => w.appId === 'assistant' && !w.minimized));
  const covered = useStore(wmStore, (s) => s.windows.some((w) => w.fullscreen && !w.minimized));
  if (!visible || covered) return null;
  return (
    <button
      className="orb-float"
      onClick={() => openApp('assistant')}
      title={`INFINITI Assistent: ${ORB_LABEL[state]}`}
      aria-label={`Assistent oeffnen (${ORB_LABEL[state]})`}
      data-state={state}
      style={{ opacity: assistantOpen && state === 'idle' ? 0.55 : 1 }}
    >
      <OrbCanvas state={state} size={58} />
      {(state !== 'idle' || interim) && <span className="orb-label">{interim ? `"${interim.slice(-40)}"` : ORB_LABEL[state]}</span>}
    </button>
  );
}
