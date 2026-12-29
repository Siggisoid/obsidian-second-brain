// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// Simple pictures in a field of 100 x 100, drawn as lines.
const turn = (n, f) => Array.from({ length: n + 1 }, (_, i) => f((i / n) * Math.PI * 2));
const circle = (x, y, r, color, width) => ({ color, width, points: turn(40, (a) => [x + r * Math.cos(a), y + r * Math.sin(a)]) });
const line = (color, ...points) => ({ color, points });

const arc = (x, y, rx, ry, from, to, color, width) => ({ color, width, points: Array.from({ length: 31 }, (_, i) => { const a = ((from + ((to - from) * i) / 30) * Math.PI) / 180; return [x + rx * Math.cos(a), y + ry * Math.sin(a)]; }) });

export const MOTIFS = {
  herz: [{ color: '#ff375f', width: 12, points: turn(60, (a) => [50 + 2.3 * 16 * Math.sin(a) ** 3, 48 - 2.3 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]) }],
  stern: [{ color: '#ffd60a', width: 10, points: Array.from({ length: 11 }, (_, i) => { const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 17 : 42; return [50 + r * Math.cos(a), 52 + r * Math.sin(a)]; }) }],
  smiley: [circle(50, 50, 40, '#ffd60a', 10), circle(36, 40, 4, '#ffffff', 10), circle(64, 40, 4, '#ffffff', 10), { color: '#ffffff', width: 9, points: Array.from({ length: 21 }, (_, i) => { const a = 0.3 + (i / 20) * 2.54; return [50 + 24 * Math.cos(a), 52 + 24 * Math.sin(a)]; }) }],
  sonne: [circle(50, 50, 18, '#ffd60a', 12), ...Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return line('#ff9f0a', [50 + 26 * Math.cos(a), 50 + 26 * Math.sin(a)], [50 + 40 * Math.cos(a), 50 + 40 * Math.sin(a)]); })],
  blume: [line('#30d158', [50, 52], [51, 75], [50, 98]), line('#30d158', [50, 82], [62, 72], [68, 74], [60, 82], [50, 84]), ...Array.from({ length: 6 }, (_, i) => circle(50 + 15 * Math.cos((i * Math.PI) / 3), 36 + 15 * Math.sin((i * Math.PI) / 3), 9, '#ff375f')), circle(50, 36, 6, '#ffd60a', 14)],
  haus: [line('#64d2ff', [22, 48], [22, 92], [78, 92], [78, 48]), line('#ff9f0a', [14, 52], [50, 16], [86, 52]), line('#ffffff', [44, 92], [44, 68], [58, 68], [58, 92]), line('#ffd60a', [28, 60], [38, 60], [38, 72], [28, 72], [28, 60])],
  fisch: [arc(44, 50, 30, 19, 20, 340, '#ff9f0a', 10), line('#ff9f0a', [72, 43], [92, 30], [86, 50], [92, 70], [72, 57]), circle(27, 45, 2.5, '#ffffff', 9), arc(44, 50, 14, 14, -60, 60, '#ffd60a'), arc(52, 52, 14, 14, -55, 55, '#ffd60a'), circle(10, 30, 3, '#64d2ff', 5), circle(14, 18, 4, '#64d2ff', 5)],
  katze: [arc(50, 56, 30, 27, 0, 360, '#ff9f0a', 10), line('#ff9f0a', [25, 41], [22, 14], [42, 31]), line('#ff9f0a', [58, 31], [78, 14], [75, 41]), circle(39, 50, 3.5, '#30d158', 9), circle(61, 50, 3.5, '#30d158', 9), line('#ff375f', [46, 60], [54, 60], [50, 65], [46, 60]), arc(44, 66, 6, 6, 0, 160, '#ffffff', 6), arc(56, 66, 6, 6, 20, 180, '#ffffff', 6), ...[58, 64].flatMap((y) => [{ ...line('#ffffff', [30, y + 2], [6, y - 3 + (y - 58)]), width: 5 }, { ...line('#ffffff', [70, y + 2], [94, y - 3 + (y - 58)]), width: 5 }])],
  baum: [line('#c98a4b', [45, 95], [45, 62]), line('#c98a4b', [56, 95], [56, 62]), arc(32, 48, 17, 15, 60, 290, '#30d158', 11), arc(50, 27, 20, 18, 170, 370, '#30d158', 11), arc(68, 48, 17, 15, -110, 120, '#30d158', 11), line('#30d158', [40, 61], [60, 61])],
  auto: [line('#ff453a', [20, 72], [8, 72], [8, 54], [26, 50], [38, 32], [66, 32], [78, 50], [93, 55], [93, 72], [82, 72]), line('#ff453a', [38, 72], [64, 72]), line('#64d2ff', [32, 50], [41, 38], [51, 38], [51, 50], [32, 50]), line('#64d2ff', [56, 50], [56, 38], [63, 38], [71, 50], [56, 50]), circle(29, 73, 8, '#ffffff', 10), circle(73, 73, 8, '#ffffff', 10)],
  mond: [arc(50, 50, 38, 38, 50, 310, '#ffd60a', 11), arc(74, 50, 29, 29, 90, 270, '#ffd60a', 11), circle(84, 24, 2, '#ffffff', 7), circle(92, 48, 2, '#ffffff', 7)],
  regenbogen: ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2'].map((c, i) => arc(50, 78, 45 - i * 5.5, 45 - i * 5.5, 180, 360, c, 16)),
};
