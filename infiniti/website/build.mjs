// Builds the INFINITI product website into website/dist:
//  - injects the real pixel-orb renderer from src/assistant/OrbCanvas.tsx
//  - stamps version and build date from package.json
//  - converts the app screenshots (e2e/out/site/*.png) to WebP
// Usage: node website/build.mjs [app-url]
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithOxc } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(here, 'dist');
const shotsIn = join(root, 'e2e/out/site');
const appUrl = process.argv[2] || process.env.INFINITI_APP_URL || '';

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// 1. Orb renderer: everything from the palette table to the end of drawOrb.
const orbSrc = readFileSync(join(root, 'src/assistant/OrbCanvas.tsx'), 'utf8');
const start = orbSrc.indexOf('const G = 32;');
const end = orbSrc.indexOf('export function OrbCanvas');
if (start < 0 || end < 0) throw new Error('drawOrb nicht gefunden');
const orbTs = orbSrc.slice(start, end).replace(/^export /gm, '').replace("import type { OrbState } from './state';", '');
const orbJs = (await transformWithOxc(`type OrbState = string;\n${orbTs}`, 'orb.ts', { lang: 'ts' })).code.trim();

// 2. Page.
const date = new Date();
const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const dateText = `${date.getDate()}. ${months[date.getMonth()]} ${date.getFullYear()}`;
let html = readFileSync(join(here, 'src.html'), 'utf8');
html = html.replace('/*ORB*/', orbJs);
html = html.replace("'/*APP_URL*/'", JSON.stringify(appUrl.startsWith('https://') ? appUrl : ''));
html = html.replace('<span id="ver">0.9.0</span>', `<span id="ver">${pkg.version}</span>`);
html = html.replace('<span class="v2">0.9.0</span>', `<span class="v2">${pkg.version}</span>`);
html = html.replace(/<span id="date">[^<]*<\/span>/, `<span id="date">${dateText}</span>`);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'shots'), { recursive: true });
writeFileSync(join(out, 'index.html'), html);

// 3. Screenshots.
// Every screenshot the page uses (hero, feature sections and the gallery).
const names = ['desktop', 'handsonly', 'handcontrol', 'studio3d', 'airmusic', 'assistant', 'airdraw', 'airdj', 'files', 'notes', 'gallery', 'projects', 'settings', 'launcher'];
let converted = 0;
const missing = [];
for (const n of names) {
  const png = join(shotsIn, `${n}.png`);
  if (!existsSync(png)) {
    missing.push(n);
    continue;
  }
  const webp = join(out, 'shots', `${n}.webp`);
  try {
    execFileSync('convert', [png, '-resize', '1600x1000>', '-quality', '82', webp]);
    converted++;
  } catch {
    copyFileSync(png, webp.replace(/\.webp$/, '.png'));
    html = html.replaceAll(`shots/${n}.webp`, `shots/${n}.png`);
    writeFileSync(join(out, 'index.html'), html);
  }
}
const files = readdirSync(join(out, 'shots'));
console.log(`Website gebaut: ${join(out, 'index.html')}`);
console.log(`Screenshots: ${converted} konvertiert, ${files.length} Dateien`);
if (missing.length) console.log(`Fehlende Screenshots (e2e/out/site): ${missing.join(', ')}`);
if (!appUrl) console.log('Hinweis: keine App-Adresse angegeben, die Start-Knöpfe zeigen auf die Installationsanleitung.');
