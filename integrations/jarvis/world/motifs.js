// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// Simple pictures in a field of 100 x 100, drawn as lines.
const turn = (n, f) => Array.from({ length: n + 1 }, (_, i) => f((i / n) * Math.PI * 2));
const circle = (x, y, r, color, width) => ({ color, width, points: turn(40, (a) => [x + r * Math.cos(a), y + r * Math.sin(a)]) });
const line = (color, ...points) => ({ color, points });

export const MOTIFS = {
  herz: [{ color: '#ff375f', width: 12, points: turn(60, (a) => [50 + 2.3 * 16 * Math.sin(a) ** 3, 48 - 2.3 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]) }],
  stern: [{ color: '#ffd60a', width: 10, points: Array.from({ length: 11 }, (_, i) => { const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 17 : 42; return [50 + r * Math.cos(a), 52 + r * Math.sin(a)]; }) }],
  smiley: [circle(50, 50, 40, '#ffd60a', 10), circle(36, 40, 4, '#ffffff', 10), circle(64, 40, 4, '#ffffff', 10), { color: '#ffffff', width: 9, points: Array.from({ length: 21 }, (_, i) => { const a = 0.3 + (i / 20) * 2.54; return [50 + 24 * Math.cos(a), 52 + 24 * Math.sin(a)]; }) }],
  sonne: [circle(50, 50, 18, '#ffd60a', 12), ...Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return line('#ff9f0a', [50 + 26 * Math.cos(a), 50 + 26 * Math.sin(a)], [50 + 40 * Math.cos(a), 50 + 40 * Math.sin(a)]); })],
  blume: [line('#30d158', [50, 52], [51, 75], [50, 98]), line('#30d158', [50, 82], [62, 72], [68, 74], [60, 82], [50, 84]), ...Array.from({ length: 6 }, (_, i) => circle(50 + 15 * Math.cos((i * Math.PI) / 3), 36 + 15 * Math.sin((i * Math.PI) / 3), 9, '#ff375f')), circle(50, 36, 6, '#ffd60a', 14)],
  haus: [line('#64d2ff', [22, 48], [22, 92], [78, 92], [78, 48]), line('#ff9f0a', [14, 52], [50, 16], [86, 52]), line('#ffffff', [44, 92], [44, 68], [58, 68], [58, 92]), line('#ffd60a', [28, 60], [38, 60], [38, 72], [28, 72], [28, 60])],
};
