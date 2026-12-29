// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// Takes the place of INFINITI's assistant: the talk happens in the Jarvis window around this page.
import { Emitter, norm } from '../core/util.js';
import { parseLocal, findColor } from './intents.js';
import { clap } from './clap.js';
import { startJobs } from '../jarvis/jobs.js';
import { MODELS, findModel } from '../jarvis/models.js';

const host = () => window.parent.jarvisHost;
const NOT_OURS = /\b(lauter|leiser|stumm|lautstaerke|spotify|youtube|chrome|browser)\b/;

class Assistant extends Emitter {
  constructor() {
    super();
    this.isOpen = false;
    this.apps = [];
    this.run = null; // executes local intents and returns the reply
    window.jarvisWorld = { hear: (text) => this.hear(text), heard: null, jobs: null };
  }
  init(root) {
    this.el = root;
    clap.on('double', () => this.open());
  }
  begin(ctx) { this.jobs = window.jarvisWorld.jobs = startJobs(ctx); }
  open(opts = {}) {
    this.emit('open', opts.via); // the tutorial waits for this
    this.emit('close');
    host()?.talk(opts.text);
  }
  toggle() { this.open(); }
  close() {}
  chip() {}
  bindDictation() {}
  afterReply(fn) { if (fn) setTimeout(fn, 300); }

  /** What the user said while this page is open. Resolves the reply, or '' when it is no matter of this page. */
  async hear(text) {
    const n = norm(text);
    if (NOT_OURS.test(n)) return '';
    const { build, change, map, draw, show } = this.jobs;
    let m;
    if ((m = /\b(?:route|weg|fahr\w*)\b.*?(?:von (.+?) )?(?:nach|zu[mr]?|bis) (.+)$/i.exec(text.replace(/[.?!]+$/, '')))) return map({ from: m[1], to: m[2] });
    if ((m = /^(?:zeig\w* (?:mir )?(.+?) auf der (?:karte|map)|wo liegt (.+))$/i.exec(text.replace(/[.?!]+$/, '')))) return map({ place: m[1] || m[2] });
    if ((m = /^zeig\w* mir (?:ein |mal ein )?(?:bild|foto) (?:von |vom )(?:einem |einer |der |dem )?(.+)$/i.exec(text.replace(/[.?!]+$/, '')))) return show({ topic: m[1] });
    if (/\b(mal|male|zeichne)\b/.test(n)) return draw({ text: n });
    const said = changeOf(n); // before building: "mach das Auto größer" is about the one that stands there
    if (said) {
      const reply = change(said);
      if (reply) return reply;
    }
    if (/\b(bau|baue|erstell|erstelle|mach|mache|erschaff|konstruier\w*|zeig|zeige)\b/.test(n)) {
      const name = findModel(n);
      if (name) return build({ name, parts: MODELS[name], color: findColor(n) });
    }
    const intent = parseLocal(text, this.apps);
    return intent && intent.type !== 'dismiss' && this.run ? (await this.run(intent)) || '' : '';
  }
}

/** "mach es rot", "dreh das Haus", "lösch das": what to do with an object. */
function changeOf(n) {
  if (n.split(' ').length > 8 || /\b(timer|notiz|datei|ordner|fenster|kamera|app)\b/.test(n)) return null;
  const about = /\b(es|das|den|die|ihn|sie|dieses|objekt)\b/.test(n);
  if (/^(mach |mache |bitte )*.*\b(groesser|kleiner)\b/.test(n)) return { action: 'size', value: /groesser/.test(n) ? 1.4 : 0.7, name: n };
  if (/\b(dreh|drehe|rotier|rotiere)\b/.test(n)) return { action: 'rotate', value: /links/.test(n) ? -45 : 45, name: n };
  if (about && /\b(loesch|loesche|entfern|entferne)\b/.test(n)) return { action: /\balles\b/.test(n) ? 'clear' : 'delete', name: n };
  if (/\b(verdoppel\w*|kopier\w*|dupliziere?)\b/.test(n)) return { action: 'copy', name: n };
  if (/^(rueckgaengig|mach das rueckgaengig|zurueck)$/.test(n)) return { action: 'undo' };
  const side = /\b(?:schieb|schiebe|beweg|bewege|stell|stelle)\b.*\b(links|rechts|oben|hoch|unten|runter|vorne|hinten)\b/.exec(n);
  if (side) return { action: 'move', value: side[1], name: n };
  if (about && /\b(mach|mache|faerb|faerbe)\b/.test(n)) {
    const kind = /\b(glas|metall|matt|glanz)\b/.exec(n);
    if (kind) return { action: 'material', value: kind[1], name: n };
    if (findColor(n)) return { action: 'color', value: findColor(n), name: n };
  }
  return null;
}

export const assistant = new Assistant();
