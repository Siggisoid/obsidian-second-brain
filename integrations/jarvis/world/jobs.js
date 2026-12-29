// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// What Jarvis can do in here. Spoken orders call these directly (assistant.js); the
// language model reaches them through pc_server.py and start.py (/world/next).
import { norm } from '../core/util.js';
import { findColor } from '../assistant/intents.js';
import { findModel, MODELS } from './models.js';
import { MOTIFS } from './motifs.js';

const SHAPES = new Set(['cube', 'sphere', 'cylinder', 'cone', 'pyramid', 'torus']);
const three = (v, d) => [0, 1, 2].map((i) => (Number.isFinite(+v?.[i]) && v?.[i] !== null ? Math.max(-50, Math.min(50, +v[i])) : d));
const colorOf = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : findColor(norm(String(c || ''))) || (CSS.supports('color', c) ? c : '#c7c7cc'));

export function startJobs({ apps, wm }) {
  const aside = () => ['map', 'show'].forEach((id) => wm.close(id)); // they would cover the new thing
  const studio = async () => {
    aside();
    await apps.open('studio');
    return (await import('../apps/studio.js')).active;
  };
  const jobs = {
    async build({ name = 'Objekt', parts, color }) {
      const known = !parts?.length || parts === MODELS[name] ? findModel(norm(name)) : null;
      const list = known ? MODELS[known] : (parts || []).slice(0, 60).filter((p) => SHAPES.has(p.shape)).map((p) => ({
        shape: p.shape, color: colorOf(p.color), position: three(p.position, 0), rotation: three(p.rotation, 0),
        size: three(p.size, 1).map((v) => Math.max(0.02, Math.abs(v))) }));
      if (!list.length) return 'Dafür brauche ich Einzelteile.';
      const title = (known || name).replace(/^./, (c) => c.toUpperCase());
      return (await studio()).build(title, list, color) ? `Fertig: ${title}. Du kannst es mit der Faust oder der Maus greifen.` : 'Im Studio ist kein Platz mehr.';
    },
    change({ action, name = '', value }) {
      const open = wm.get('studio')?.api;
      if (!open?.count) return '';
      if (action === 'color') value = colorOf(value);
      return open.change(action, norm(name), value);
    },
    async draw({ text = '', strokes }) {
      const motif = Object.keys(MOTIFS).find((k) => norm(text).includes(k));
      if (!strokes && !motif) return '';
      aside();
      await apps.open('draw');
      const { active } = await import('../apps/draw.js');
      const color = findColor(norm(text));
      active.draw((strokes || MOTIFS[motif]).slice(0, 80).map((s) => ({
        points: (s.points || []).slice(0, 400).map((p) => [+p[0] || 0, +p[1] || 0]),
        color: color || colorOf(s.color), width: Math.max(2, Math.min(40, +s.width || 9)) })).filter((s) => s.points.length));
      return 'Ist gemalt.';
    },
    async map({ place, from, to, by }) {
      wm.close('show');
      await apps.open('map', null, { place, from, to, by });
      return to ? `Hier ist die Route nach ${to}.` : `Hier ist ${place}.`;
    },
    async show({ topic }) {
      wm.close('map');
      await apps.open('show', null, { topic });
      return `Hier siehst du ${topic}.`;
    },
    async open({ app }) {
      const id = apps.vocab().find((a) => a.id === app || a.words.some((w) => norm(w) === norm(app)))?.id;
      if (!id) return `Diese App gibt es nicht. Es gibt: ${apps.all().map((a) => a.id).join(', ')}`;
      await apps.open(id);
      return `${apps.get(id).name} ist offen.`;
    },
    list() {
      return JSON.stringify({ windows: wm.list.map((w) => w.title), objects: wm.get('studio')?.api?.list() || [] });
    },
  };
  (async () => {
    for (;;) {
      try {
        const { job } = await (await fetch('/world/next')).json();
        if (!job) { await new Promise((r) => setTimeout(r, 400)); continue; }
        let result;
        try { result = (Object.hasOwn(jobs, job.action) && (await jobs[job.action](job.args))) || 'Not possible: nothing to do that with.'; }
        catch (e) { result = 'Failed: ' + e.message; }
        await fetch('/world/done', { method: 'POST', body: JSON.stringify({ id: job.id, result }) });
      } catch { await new Promise((r) => setTimeout(r, 2000)); }
    }
  })();
  return jobs;
}
