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
const only = process.argv.includes('--dev-only') ? 'dev' : process.argv.includes('--prod-only') ? 'prod' : 'all';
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
  for (const id of apps) {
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

  // Website screenshots: one composed scene per shot.
  const shots = [
    ['desktop', ["openApp('assistant')", "openApp('notes')"], 2600],
    ['assistant', ["openApp('assistant', { prompt: 'Was ist 7 * 6?' })"], 2400],
    ['studio3d', ["openApp('studio3d')"], 4000],
    ['airmusic', ["openApp('airmusic')"], 2500],
    ['airdraw', ["openApp('airdraw', { mode: '3d' })"], 4000],
    ['airdj', ["openApp('airdj')"], 3000],
    ['files', ["openApp('files')"], 2200],
    ['notes', ["openApp('notes')"], 2200],
    ['gallery', ["openApp('gallery')"], 3000],
    ['projects', ["openApp('projects')"], 2200],
    ['settings', ["openApp('settings', { tab: 'privacy' })"], 2000],
    ['handcontrol', ["openApp('handcontrol')"], 2200],
    ['launcher', ['openLauncher()'], 1200],
  ];
  for (const [name, steps, wait] of shots) {
    const s = await newPage(browser, 1600, 1000);
    await s.page.goto('http://127.0.0.1:5199/');
    await s.page.waitForFunction(() => !!window.__infiniti, null, { timeout: 30000 });
    await sleep(2200);
    for (const st of steps) {
      await s.page.evaluate(`(async () => { const { openApp, openLauncher } = window.__infiniti; await ${st}; })()`);
      await sleep(500);
    }
    await sleep(wait);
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
