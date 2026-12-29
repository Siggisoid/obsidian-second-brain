// The star map: Jarvis' core in the middle, every app a constellation around it.
import { h } from '../core/util.js';

// Each app as a figure in a 64 x 64 field: its stars, and the lines between them by number.
const FIGURES = {
  studio: ['32,8 54,20 54,44 32,56 10,44 10,20 32,32', '01 12 23 34 45 50 56 61 63'],
  draw: ['8,56 14,38 44,8 56,20 26,50', '01 12 23 34 40 14'],
  assistant: ['32,4 38,26 60,32 38,38 32,60 26,38 4,32 26,26', '01 12 23 34 45 56 67 70'],
  map: ['32,60 14,32 17,14 32,5 47,14 50,32 32,24', '01 12 23 34 45 50'],
  show: ['4,32 19,17 45,17 60,32 45,47 19,47 32,32', '01 12 23 34 45 50'],
  photos: ['7,13 57,13 57,51 7,51 23,30 34,42 43,33', '01 12 23 30 34 45 56 62'],
  music: ['12,54 23,46 23,16 53,8 53,38 42,46', '01 12 23 34 45'],
  notes: ['13,7 39,7 52,20 52,57 13,57 23,32 42,32 23,44 36,44', '01 12 23 34 40 56 78'],
  timer: ['13,7 51,7 32,32 51,57 13,57', '01 12 23 34 42 20'],
  gestures: ['32,42 8,30 19,11 32,5 45,11 56,26 32,60', '01 02 03 04 05 06'],
  settings: ['7,15 24,15 57,15 7,32 42,32 57,32 7,49 18,49 57,49', '01 12 34 45 67 78'],
  tutorial: ['32,18 58,10 58,46 32,54 6,46 6,10', '01 12 23 34 45 50 03'],
};

/** The figure of an app as SVG content; it takes the text colour. */
export function figure(id) {
  const [stars, lines] = (FIGURES[id] || FIGURES.assistant).map((s) => s.split(' '));
  const line = ([a, b]) => `<path pathLength="1" d="M${stars[a]}L${stars[b]}"/>`;
  const star = (p, i) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="${i % 3 ? 2.4 : 3.4}"/>`;
  return `<g class="ln">${lines.map(line).join('')}</g><g class="st">${stars.map(star).join('')}</g>`;
}

/** The night sky: drawn once, turned slowly by CSS around the core. */
export class Ambient {
  constructor(canvas) {
    this.c = canvas;
    this.draw();
    addEventListener('resize', () => this.draw());
  }
  start() {
    this.c.classList.add('on');
  }
  draw() {
    const size = Math.min(2600, Math.ceil(Math.hypot(innerWidth, innerHeight) * 1.1));
    if (this.c.width === size) return;
    this.c.width = this.c.height = size;
    this.c.style.width = this.c.style.height = size + 'px';
    const g = this.c.getContext('2d');
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) {
      const band = i % 3; // two thirds of the stars gather in a band, like the Milky Way
      const across = band ? (rnd() + rnd() + rnd() - 1.5) * 0.3 : rnd() - 0.5;
      const along = rnd() - 0.5;
      const bright = rnd() ** 5;
      g.globalAlpha = 0.12 + rnd() * 0.3 + bright * 0.55;
      g.fillStyle = ['#ffe8c4', '#ffcf8f', '#fff8ec'][i % 7 % 3];
      g.beginPath();
      g.arc((0.5 + along * 0.8 - across * 0.6) * size, (0.5 + along * 0.6 + across * 0.8) * size, 0.45 + bright * 1.4, 0, 7);
      g.fill();
    }
  }
}

/** The apps around the core. Shown while nothing else is open. */
export class SkyMap {
  constructor(root, apps, free) {
    this.apps = apps;
    this.free = free;
    this.clock = h('div.sky-time');
    this.links = h('div.sky-links');
    this.el = h('nav#sky', { 'aria-label': 'Apps', inert: '' }, this.links, this.clock);
    root.append(this.el);
    this.fill();
    addEventListener('resize', () => this.layout());
    const tick = () => (this.clock.textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
    tick();
    setInterval(tick, 5000);
  }

  fill() {
    this.stars?.forEach((s) => s.remove());
    this.stars = this.apps.all().filter((a) => a.id !== 'assistant').map((a, i) => { // he is the core himself
      const b = h('button.sky-app', { 'data-t': '', title: a.hint || '', style: `--i:${i}`,
        html: `<svg viewBox="0 0 64 64" aria-hidden="true">${figure(a.id)}</svg><span></span>` });
      b.lastChild.textContent = a.name;
      b.addEventListener('click', () => this.apps.open(a.id, b.getBoundingClientRect()));
      this.el.append(b);
      return b;
    });
    this.layout();
  }

  layout() {
    const w = innerWidth, hh = innerHeight;
    const cx = w / 2, cy = hh * 0.44; // the same place as .home #core in ui/index.html
    const core = Math.min(w, hh) * 0.18 + 14;
    const n = this.stars.length;
    const size = Math.max(46, Math.min(84, Math.min(w, hh) * 0.1));
    this.el.style.setProperty('--s', size + 'px');
    const at = this.stars.map((el, i) => {
      const a = ((128 + (284 * i) / Math.max(1, n - 1)) * Math.PI) / 180; // leaves the bottom to his words
      const far = i % 2 ? 1 : 0.82;
      const edge = size / 2 + 32;
      const x = Math.max(edge, Math.min(w - edge, cx + Math.cos(a) * Math.min(w * 0.42, 640) * far)), y = cy + Math.sin(a) * hh * 0.355 * far;
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      return [x, y];
    });
    const line = (a, b, cutA, cutB, cls) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
      if (d < cutA + cutB + 8) return '';
      const p = (q, c) => `${(q[0] + (dx / d) * c).toFixed(1)} ${(q[1] + (dy / d) * c).toFixed(1)}`;
      return `<path class="${cls}" pathLength="1" d="M${p(a, cutA)}L${p(b, -cutB)}"/>`;
    };
    const cut = size * 0.72;
    this.links.innerHTML = `<svg width="${w}" height="${hh}" aria-hidden="true">${at.map((p, i) =>
      line([cx, cy], p, core, p[1] < cy - Math.abs(p[0] - cx) ? cut + 24 : cut, 'ray') + (i ? line(at[i - 1], p, cut, cut, 'way') : '')).join('')}</svg>`;
  }

  /** Home means nothing is open: the map shows and the core moves to the middle. */
  sync() {
    const on = this.free();
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle('on', on);
    this.el.toggleAttribute('inert', !on);
    try { parent.jarvisHost?.home?.(on); } catch { /* opened outside of Jarvis' window */ }
  }
}
