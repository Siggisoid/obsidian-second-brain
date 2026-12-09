// End-to-end check of INFINITI in a real browser (Playwright, Chromium).
//
//   npm run e2e            build must exist (npm run build) for the first part
//
// Part 1, production build (scripts/serve.mjs with its strict CSP):
//   boot, no console errors, no CSP violations, open apps through the
//   launcher with the keyboard, assistant offline commands, emergency stop.
// Part 2, dev server (has the window.__infiniti test handle):
//   open every registered app, wait, screenshot to e2e/out/apps/<id>.png,
//   collect errors per app; website screenshots to e2e/out/site/.
//
// Exit code 1 when any check fails.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require(join(require('node:child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}

const OUT = join(root, 'e2e/out');
mkdirSync(join(OUT, 'apps'), { recursive: true });
mkdirSync(join(OUT, 'site'), { recursive: true });
const only = process.argv.includes('--dev-only') || process.argv.includes('--shots-only') ? 'dev' : process.argv.includes('--prod-only') ? 'prod' : 'all';
const shotsOnly = process.argv.includes('--shots-only');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function start(cmd, args, url) {
  const p = spawn(cmd, args, { cwd: root, stdio: 'ignore', env: { ...process.env, BROWSER: 'none' } });
  return {
    p,
    ready: (async () => {
      for (let i = 0; i < 120; i++) {
        try {
          if ((await fetch(url)).ok) return true;
        } catch {
          /* not yet */
        }
        await sleep(500);
      }
      throw new Error(`Server nicht erreichbar: ${url}`);
    })(),
  };
}

const SETTINGS = { onboardingDone: true, user: { name: 'Alex' } };

async function newPage(browser, w = 1440, h = 900) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.addInitScript((s) => {
    if (!localStorage.getItem('infiniti.settings.v1')) localStorage.setItem('infiniti.settings.v1', JSON.stringify(s));
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, SETTINGS);
  return { page, errors, ctx };
}

const browser = await pw.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'] });

// ------------------------------------------------------------------ part 1: production
if (only !== 'dev') {
  if (!existsSync(join(root, 'dist/index.html'))) {
    check('Produktions-Build vorhanden', false, 'zuerst npm run build');
  } else {
    const srv = start('node', ['scripts/serve.mjs', '4179'], 'http://127.0.0.1:4179/');
    await srv.ready;
    const { page, errors, ctx } = await newPage(browser);
    await page.goto('http://127.0.0.1:4179/');
    await page.waitForSelector('.menubar', { timeout: 15000 }).catch(() => {});
    await sleep(2500);
    check('Start ohne Fehler (Produktion)', errors.length === 0, errors.slice(0, 3).join(' | '));

    for (const [query, title] of [
      ['Notizen', 'Notizen'],
      ['Einstellungen', 'Einstellungen'],
      ['Assistent', 'Assistent'],
    ]) {
      await page.keyboard.press('Control+k');
      await sleep(400);
      await page.keyboard.type(query);
      await sleep(300);
      await page.keyboard.press('Enter');
      await sleep(1800);
      const has = await page.evaluate((t) => [...document.querySelectorAll('.win-title-text')].some((e) => e.textContent?.includes(t)), title);
      check(`Launcher öffnet ${title}`, has);
    }

    const input = page.locator('textarea[placeholder^="Nachricht an INFINITI"], input[placeholder^="Nachricht an INFINITI"]').first();
    if (await input.count()) {
      for (const [cmd, expect] of [
        ['Was ist 12 * (3 + 4)?', '84'],
        ['Wie spät ist es?', 'Uhr'],
        ['Timer 2 Minuten für Tee', 'Tee'],
      ]) {
        await input.fill(cmd);
        await input.press('Enter');
        await sleep(900);
        const text = await page.evaluate(() => document.body.innerText);
        check(`Assistent offline: "${cmd}"`, text.includes(expect));
      }
    } else check('Assistent-Eingabe gefunden', false);

    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await sleep(80);
    }
    await sleep(200);
    const killed = await page.evaluate(() => !!document.querySelector('.kill-flash'));
    check('Not-Aus mit dreimal Esc', killed);

    const csp = await page.evaluate(() => window.__csp);
    check('Keine CSP-Verstöße', csp.length === 0, csp.slice(0, 3).join(' | '));
    check('Keine Konsolenfehler nach Bedienung', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.screenshot({ path: join(OUT, 'prod.png') });
    await ctx.close();

    // Simulated Claude artifact host: window.claude exists, every capability
    // resolves to null. The app must boot cleanly and say plainly that hand
    // control is not part of that build instead of offering dead buttons.
    {
      const a = await newPage(browser);
      await a.page.addInitScript(() => {
        Object.defineProperty(window, 'claude', { value: { use: async () => null }, configurable: true });
      });
      await a.page.goto('http://127.0.0.1:4179/');
      await a.page.waitForSelector('.menubar', { timeout: 15000 }).catch(() => {});
      await sleep(2000);
      await a.page.keyboard.press('Control+k');
      await sleep(400);
      await a.page.keyboard.type('Handsteuerung');
      await sleep(300);
      await a.page.keyboard.press('Enter');
      await sleep(2000);
      const state = await a.page.evaluate(() => ({
        note: document.body.innerText.includes('In der Claude-Ansicht gibt es keine Handsteuerung'),
        dead: [...document.querySelectorAll('.win button')].some((b) => /Kamera starten|Videodatei nutzen/.test(b.textContent ?? '')),
        sw: 'serviceWorker' in navigator && !!navigator.serviceWorker.controller,
      }));
      check('Claude-Host: Handsteuerung erklärt statt toter Knöpfe', state.note && !state.dead);
      check('Claude-Host: ohne Service Worker und ohne Fehler', !state.sw && a.errors.length === 0, a.errors.slice(0, 3).join(' | '));
      await a.ctx.close();
    }
    srv.p.kill();
  }
}

// ------------------------------------------------------------------ part 2: dev server, every app
if (only !== 'prod') {
  const srv = start('npx', ['vite', '--port', '5199', '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], 'http://127.0.0.1:5199/');
  await srv.ready;
  const { page, errors, ctx } = await newPage(browser);
  await page.goto('http://127.0.0.1:5199/');
  await page.waitForFunction(() => !!window.__infiniti, null, { timeout: 30000 });
  await sleep(2500);
  const apps = await page.evaluate(() => window.__infiniti.apps().map((a) => a.id));
  check('Apps registriert', apps.length >= 10, `${apps.length}: ${apps.join(', ')}`);
  for (const id of shotsOnly ? [] : apps) {
    const before = errors.length;
    await page.evaluate((a) => window.__infiniti.openApp(a), id);
    await sleep(id === 'studio3d' || id === 'air3d' || id === 'airdraw' ? 3500 : 2200);
    await page.evaluate(() => document.querySelectorAll('vite-error-overlay').forEach((e) => e.remove()));
    await page.screenshot({ path: join(OUT, 'apps', `${id}.png`) });
    const opened = await page.evaluate((a) => window.__infiniti.wmStore.get().windows.some((w) => w.appId === a), id);
    const errs = errors.slice(before);
    check(`App ${id}`, opened && errs.length === 0, errs.slice(0, 2).join(' | ') || (opened ? '' : 'kein Fenster'));
    await page.evaluate(() => {
      const wm = window.__infiniti.wmStore.get();
      for (const w of wm.windows) window.__infiniti.closeWindow(w.id, true);
    });
    await sleep(300);
  }
  await ctx.close();

  // Website screenshots: one composed scene per shot, with a little real
  // interaction where an empty app would say little.
  const biggestCanvas = (page) =>
    page.evaluate(() => {
      let best = null;
      for (const c of document.querySelectorAll('.win canvas')) {
        const r = c.getBoundingClientRect();
        if (!best || r.width * r.height > best.w * best.h) best = { x: r.x, y: r.y, w: r.width, h: r.height };
      }
      return best;
    });
  const drawPath = async (page, pts) => {
    await page.mouse.move(pts[0][0], pts[0][1]);
    await page.mouse.down();
    for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 2 });
    await page.mouse.up();
  };
  const shots = [
    ['desktop', ["openApp('notes')", "openApp('assistant', { prompt: 'Timer 10 Minuten für Tee' })", "runAction('system.tile', {}, 'user')"], 2600],
    ['assistant', ["openApp('assistant', { prompt: 'Was ist 7 * 6?' })"], 2400],
    [
      'studio3d',
      ["openApp('studio3d')"],
      4000,
      async (page) => {
        await page.getByText('Würfel', { exact: true }).first().click().catch(() => {});
      },
    ],
    ['airmusic', ["openApp('airmusic')"], 2500],
    [
      'airdraw',
      ["openApp('airdraw', { mode: '3d' })"],
      3500,
      async (page) => {
        const r = await biggestCanvas(page);
        if (!r) return;
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h * 0.42;
        const A = Math.min(r.w, r.h) * 0.36;
        const lem = [];
        for (let i = 0; i <= 120; i++) {
          const t = (i / 120) * Math.PI * 2;
          const d = 1 + Math.sin(t) ** 2;
          lem.push([cx + (A * Math.cos(t)) / d, cy + (A * Math.sin(t) * Math.cos(t)) / d]);
        }
        await drawPath(page, lem);
        // The hidden 2D view carries the same swatch, so pick the visible one.
        await page.locator('[aria-label="#e86bff"]:visible').first().click({ timeout: 4000 }).catch(() => {});
        const spiral = [];
        for (let i = 0; i <= 90; i++) {
          const t = (i / 90) * Math.PI * 5;
          spiral.push([cx + Math.cos(t) * (8 + i * 0.9), r.y + r.h * 0.78 + Math.sin(t) * (4 + i * 0.25)]);
        }
        await drawPath(page, spiral);
      },
    ],
    [
      'airdj',
      ["openApp('airdj')"],
      8000,
      async (page) => {
        await page.locator('.adj-load.a').first().click().catch(() => {});
        await sleep(800);
        await page.locator('.adj-load.b').nth(1).click().catch(() => {});
        await sleep(2500);
      },
    ],
    [
      'files',
      ["openApp('files', { path: '/Bilder' })"],
      2200,
      async (page) => {
        await page.getByRole('radio', { name: 'Raster' }).click({ timeout: 4000 }).catch(() => {});
        await sleep(700);
        await page.getByText('Beispiel Kristall.png').first().click({ timeout: 4000 }).catch(() => {});
        await sleep(1200);
      },
    ],
    ['notes', ["openApp('notes')"], 2200],
    ['gallery', ["openApp('gallery')"], 3000],
    ['projects', ["openApp('projects')"], 2200],
    ['settings', ["openApp('settings', { tab: 'privacy' })"], 2000],
    ['handcontrol', ["openApp('handcontrol')"], 2200],
    ['launcher', ['openLauncher()'], 1200],
  ];
  const pick = process.argv.find((a) => a.startsWith('--shots='))?.slice(8).split(',');
  for (const [name, steps, wait, act] of shots) {
    if (pick && !pick.includes(name)) continue;
    const s = await newPage(browser, 1600, 1000);
    await s.page.goto('http://127.0.0.1:5199/');
    await s.page.waitForFunction(() => !!window.__infiniti, null, { timeout: 30000 });
    await sleep(2200);
    for (const st of steps) {
      await s.page.evaluate(`(async () => { const { openApp, openLauncher, runAction } = window.__infiniti; await ${st}; })()`);
      await sleep(500);
    }
    await sleep(wait);
    if (act) await act(s.page);
    await sleep(600);
    await s.page.evaluate(() => document.querySelectorAll('vite-error-overlay').forEach((e) => e.remove()));
    await s.page.screenshot({ path: join(OUT, 'site', `${name}.png`) });
    await s.ctx.close();
  }
  srv.p.kill();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} von ${results.length} Prüfungen bestanden.`);
process.exit(failed.length ? 1 : 0);
