// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// Takes the place of INFINITI's speech output: Jarvis says it with his own voice.
import { Emitter } from '../core/util.js';

class TTS extends Emitter {
  available = true;
  async init() { return this; }
  voices() { return []; }
  unlock() {}
  stop() {}
  async speak(text) { window.parent.jarvisHost?.say(text); return true; }
}
export const tts = new TTS();
