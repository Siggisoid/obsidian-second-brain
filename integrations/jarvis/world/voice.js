// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// Takes the place of INFINITI's speech recognition. The Jarvis window listens; this page
// only gets the sentences that are dictated into a note.
import { Emitter } from '../core/util.js';
import { status } from '../core/status.js';

class Voice extends Emitter {
  supported = true;
  state = 'on';
  start() { status.set('listen', 'on'); return true; }
  stop() {}
  kick() {}
  suspend() {}
  setMode() {}
  async initDictation() { return null; }
  capture(fn) {
    window.jarvisWorld.heard = fn;
    window.parent.jarvisHost?.dictate();
    this.emit('capture', true);
    return () => {
      if (window.jarvisWorld.heard === fn) window.jarvisWorld.heard = null;
      this.emit('capture', false);
    };
  }
}
export const voice = new Voice();
