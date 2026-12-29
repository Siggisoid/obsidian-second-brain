// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// The apps "Karte" (Google Maps) and "Zeigen" (a picture with a few words from Wikipedia).
import { h } from '../core/util.js';

const open = (url, text) => h('a.btn.s.lq', { href: url, target: '_blank', rel: 'noreferrer', text, style: { alignSelf: 'start', textDecoration: 'none' } });
const box = () => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', height: '100%', padding: '0 16px 16px', boxSizing: 'border-box' } });
const field = (label, run) => {
  const input = h('input.field', { type: 'text', placeholder: label, 'aria-label': label });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.value.trim() && run(input.value.trim()));
  return input;
};

const MODES = { auto: 'd', bahn: 'r', fuss: 'w', rad: 'b' };
export const map = {
  spec: { w: 860, h: 640, minW: 360, minH: 400 },
  build(win, ctx, opts) {
    const root = box();
    win.go = ({ place = 'Deutschland', from, to, by }) => {
      const q = to ? `saddr=${encodeURIComponent(from || '')}&daddr=${encodeURIComponent(to)}&dirflg=${MODES[by] || 'd'}` : `q=${encodeURIComponent(place)}`;
      const frame = h('iframe', { src: `https://maps.google.com/maps?${q}&hl=de&output=embed`, title: 'Google Maps', style: { flex: 1, border: 0, borderRadius: '16px', width: '100%' } });
      const from_ = field('Start', (v) => win.go({ from: v, to, by })), goal = field('Ort oder Ziel', (v) => win.go(from_.value.trim() ? { from: from_.value.trim(), to: v } : { place: v }));
      from_.value = from || '';
      goal.value = to || (place === 'Deutschland' ? '' : place);
      root.replaceChildren(h('div', { style: { display: 'flex', gap: '8px' } }, from_, goal), frame,
        open(to ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from || '')}&destination=${encodeURIComponent(to)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`, 'In Google Maps öffnen'));
    };
    win.go(opts);
    return root;
  },
  onReopen: (win, opts) => (opts.place || opts.to) && win.go(opts),
};

export const show = {
  spec: { w: 640, h: 680, minW: 340, minH: 400 },
  build(win, ctx, opts) {
    const root = box(), body = h('div', { style: { overflowY: 'auto', flex: 1 } });
    win.go = async ({ topic }) => {
      if (!topic) return;
      body.replaceChildren(h('p', { text: 'Ich suche ...' }));
      try {
        const q = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: topic, gsrlimit: 1, prop: 'pageimages|extracts', exintro: 1, explaintext: 1, piprop: 'thumbnail', pithumbsize: 900, format: 'json', origin: '*' });
        const { query } = await (await fetch('https://de.wikipedia.org/w/api.php?' + q)).json();
        const page = Object.values(query.pages)[0];
        body.replaceChildren(h('h2', { text: page.title }),
          page.thumbnail ? h('img', { src: page.thumbnail.source, alt: page.title, style: { width: '100%', borderRadius: '16px' } }) : '',
          h('p', { text: page.extract.slice(0, 600), style: { lineHeight: 1.5 } }),
          open('https://de.wikipedia.org/?curid=' + page.pageid, 'Bei Wikipedia lesen'));
      } catch { body.replaceChildren(h('p', { text: 'Dazu habe ich nichts gefunden.' })); }
    };
    root.append(field('Was soll ich dir zeigen?', (topic) => win.go({ topic })), body);
    win.go(opts);
    return root;
  },
  onReopen: (win, opts) => win.go(opts),
};
