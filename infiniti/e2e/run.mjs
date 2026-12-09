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
    {
      // Hands only from the start: with the camera allowed permanently and
      // auto start switched on, hand control comes up without any click.
      const a = await newPage(browser);
      await a.page.addInitScript(() => {
        localStorage.setItem('infiniti.settings.v1', JSON.stringify({ onboardingDone: true, user: { name: 'Alex' }, hand: { autoStart: true } }));
        localStorage.setItem('infiniti.permissions.v1', JSON.stringify({ camera: 'granted' }));
      });
      await a.page.goto('http://127.0.0.1:4179/');
      const up = await a.page
        .waitForSelector('.hand-layer', { state: 'attached', timeout: 30000 })
        .then(() => true)
        .catch(() => false);
      const toast = await a.page.evaluate(() => document.body.innerText.includes('Handsteuerung aktiv'));
      check('Handsteuerung startet automatisch (Kamera dauerhaft erlaubt)', up && toast, `${up} ${toast}`);
      check('Automatischer Start ohne Fehler', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));
      await a.ctx.close();
    }
    {
      // Without a permanent camera grant nothing starts by itself.
      const a = await newPage(browser);
      await a.page.addInitScript(() => {
        localStorage.setItem('infiniti.settings.v1', JSON.stringify({ onboardingDone: true, user: { name: 'Alex' }, hand: { autoStart: true } }));
      });
      await a.page.goto('http://127.0.0.1:4179/');
      await a.page.waitForSelector('.menubar', { timeout: 15000 }).catch(() => {});
      await sleep(5000);
      const cam = await a.page.evaluate(() => ({ layer: !!document.querySelector('.hand-layer'), dialog: !!document.querySelector('.dialog-wrap') }));
      check('Kein Kamerastart ohne dauerhafte Erlaubnis', !cam.layer && !cam.dialog, JSON.stringify(cam));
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

  // Hands only: drive INFINITI with simulated hand frames (the same HandFrame
  // objects the MediaPipe tracker produces) and no mouse or keyboard input.
  if (!shotsOnly) {
    const { page: hp, errors: herr, ctx: hctx } = await newPage(browser);
    await hp.goto('http://127.0.0.1:5199/');
    await hp.waitForFunction(() => !!window.__infiniti, null, { timeout: 30000 });
    await sleep(2500);
    await hp.evaluate(() => {
      for (const w of window.__infiniti.wmStore.get().windows) window.__infiniti.closeWindow(w.id, true);
      window.__hand = (x, y, o = {}) => {
        const pt = { x: 0.5, y: 0.5, z: 0 };
        const h = {
          id: 'R',
          handedness: 'Right',
          landmarks: Array.from({ length: 21 }, () => ({ ...pt })),
          screen: { x, y },
          norm: { x: x / innerWidth, y: y / innerHeight },
          pinch: { active: !!o.pinch, strength: o.pinch ? 1 : 0, x, y, startedAt: 0 },
          pinch2: !!o.pinch2,
          gesture: o.gesture ?? (o.pinch ? 'pinch' : 'point'),
          fingers: { thumb: false, index: true, middle: false, ring: false, pinky: false },
          velocity: { x: 0, y: 0 },
          palm: { x, y },
          size: 0.2,
          tips: Array.from({ length: 5 }, () => ({ x, y })),
          angle: 0,
        };
        window.__infiniti.injectHandFrame({ t: performance.now(), hands: [h], two: null });
      };
    });
    const hand = (x, y, o = {}) => hp.evaluate(([x, y, o]) => window.__hand(x, y, o), [x, y, o]);
    const holdFor = async (ms, x, y, o) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        await hand(x, y, o);
        await sleep(33);
      }
    };
    const centerOf = (sel, text) =>
      hp.evaluate(
        ([sel, text]) => {
          const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent?.trim() === text);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2, r.x, r.width];
        },
        [sel, text],
      );
    const pinchAt = async (x, y) => {
      await holdFor(80, x, y);
      await holdFor(70, x, y, { pinch: true });
      await holdFor(70, x, y);
    };
    const pinchOn = async (sel, text) => {
      const c = await centerOf(sel, text);
      if (!c) return false;
      await pinchAt(c[0], c[1]);
      return true;
    };
    const hs = (fn) => hp.evaluate(fn);

    await holdFor(300, 700, 450);
    await holdFor(1150, 700, 450, { gesture: 'victory' });
    await holdFor(150, 700, 450);
    const opened = await hs(() => ({ panel: window.__infiniti.shellStore.get().panel, kb: !!document.querySelector('.hkb') }));
    check('Hand: Victory halten öffnet die Suche und die Tastatur', opened.panel === 'launcher' && opened.kb, JSON.stringify(opened));

    for (const ch of 'notizen') await pinchOn(`.hkb-key[aria-label="${ch}"]`);
    const typed = await hs(() => document.querySelector('.launcher input')?.value);
    check('Hand: Tippen auf der Bildschirmtastatur', typed === 'notizen', String(typed));

    await pinchOn('.hkb-key.k-enter');
    await sleep(900);
    const notes = await hs(() => window.__infiniti.wmStore.get().windows.some((w) => w.appId === 'notes'));
    check('Hand: Eingabe-Taste startet die gefundene App', notes);
    await holdFor(600, 700, 450);
    const kbAfter = await hs(() => ({ kb: window.__infiniti.keyboardStore.get(), active: document.activeElement?.tagName }));
    check('Hand: Tastatur schließt mit ihrem Feld oder bleibt bei neuem Textfeld', !kbAfter.kb.open || /INPUT|TEXTAREA/.test(kbAfter.active ?? ''), JSON.stringify(kbAfter));

    // Right click: thumb on the middle finger over a dock item.
    const dockItem = await centerOf('.dock-item[data-app="notes"]');
    if (dockItem) {
      await holdFor(100, dockItem[0], dockItem[1]);
      await holdFor(80, dockItem[0], dockItem[1], { pinch2: true, gesture: 'open' });
      await holdFor(100, dockItem[0], dockItem[1]);
    }
    const ctxMenu = await hs(() => !!document.querySelector('.ctx-menu'));
    check('Hand: Daumen an Mittelfinger öffnet das Kontextmenü', !!dockItem && ctxMenu);
    await hp.keyboard.press('Escape');
    await sleep(200);

    // Native select list through the hand picker.
    await hs(() => {
      for (const w of window.__infiniti.wmStore.get().windows) window.__infiniti.closeWindow(w.id, true);
      window.__infiniti.openApp('settings', { tab: 'voice' });
    });
    await sleep(1200);
    await pinchOn('.win select.ui-select');
    await sleep(200);
    const picker = await hs(() => !!document.querySelector('.hpick'));
    await pinchOn('.hpick-opt', 'Englisch (USA)');
    await sleep(200);
    const lang = await hs(() => window.__infiniti.settingsStore.get().voice.language);
    check('Hand: Auswahlliste über die Hand-Auswahl', picker && lang === 'en-US', `${picker} ${lang}`);

    // Native slider: pinch sets the value, dragging changes it.
    await hs(() => window.__infiniti.openApp('settings', { tab: 'audio' }));
    await sleep(1000);
    const sl = await centerOf('.win input[type="range"]');
    let vol = [];
    if (sl) {
      const [, y, x0, w] = sl;
      await holdFor(80, x0 + w * 0.25, y);
      await holdFor(80, x0 + w * 0.25, y, { pinch: true });
      vol.push(await hs(() => window.__infiniti.settingsStore.get().audio.master));
      for (let i = 1; i <= 10; i++) await holdFor(35, x0 + w * (0.25 + i * 0.05), y, { pinch: true });
      await holdFor(80, x0 + w * 0.75, y);
      vol.push(await hs(() => window.__infiniti.settingsStore.get().audio.master));
    }
    check('Hand: Schieberegler setzen und ziehen', vol.length === 2 && Math.abs(vol[0] - 0.25) < 0.04 && Math.abs(vol[1] - 0.75) < 0.04, vol.join(' -> '));

    // Double pinch opens a desktop icon.
    await hs(() => {
      for (const w of window.__infiniti.wmStore.get().windows) window.__infiniti.closeWindow(w.id, true);
    });
    await sleep(500);
    const icon = await centerOf('.desk-icon');
    if (icon) {
      await pinchAt(icon[0], icon[1]);
      await pinchAt(icon[0], icon[1]);
    }
    await sleep(900);
    const dbl = await hs(() => window.__infiniti.wmStore.get().windows.length);
    check('Hand: zweimal pinchen ist ein Doppelklick', !!icon && dbl > 0, `${dbl} Fenster`);

    // Thumbs up toggles the keyboard; the gesture test tab suppresses it.
    await holdFor(1100, 700, 300, { gesture: 'thumbsUp' });
    await holdFor(150, 700, 300);
    const kbOn = await hs(() => window.__infiniti.keyboardStore.get().open);
    await pinchOn('.hkb-key.k-close');
    const kbOff = await hs(() => window.__infiniti.keyboardStore.get().open);
    check('Hand: Daumen hoch halten blendet die Tastatur ein, Schließen-Taste aus', kbOn && !kbOff);

    check('Hand: keine Fehler im Nur-Hand-Durchlauf', herr.length === 0, herr.slice(0, 3).join(' | '));
    await hctx.close();
  }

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
    [
      'handsonly',
      ["openApp('notes')"],
      1500,
      async (page) => {
        // Simulated hand: hold victory (search opens with the keyboard), type, hover a key.
        await page.evaluate(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const st = window.__infiniti.settingsStore;
          st.set({ hand: { ...st.get().hand, showPreview: false } });
          const frame = (x, y, o = {}) =>
            window.__infiniti.injectHandFrame({
              t: performance.now(),
              two: null,
              hands: [
                {
                  id: 'R',
                  handedness: 'Right',
                  landmarks: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
                  screen: { x, y },
                  norm: { x: x / innerWidth, y: y / innerHeight },
                  pinch: { active: !!o.pinch, strength: o.pinch ? 1 : 0.25, x, y, startedAt: 0 },
                  pinch2: false,
                  gesture: o.gesture ?? (o.pinch ? 'pinch' : 'point'),
                  fingers: { thumb: false, index: true, middle: false, ring: false, pinky: false },
                  velocity: { x: 0, y: 0 },
                  palm: { x, y },
                  size: 0.2,
                  tips: [],
                  angle: 0,
                },
              ],
            });
          const hold = async (ms, x, y, o) => {
            const end = performance.now() + ms;
            while (performance.now() < end) {
              frame(x, y, o);
              await sleep(33);
            }
          };
          await hold(200, 800, 500);
          await hold(1100, 800, 500, { gesture: 'victory' });
          await hold(150, 800, 500);
          for (const ch of '3d stu') {
            const sel = ch === ' ' ? '.hkb-key.k-space' : `.hkb-key[aria-label="${ch}"]`;
            const r = document.querySelector(sel).getBoundingClientRect();
            await hold(60, r.x + r.width / 2, r.y + r.height / 2);
            await hold(60, r.x + r.width / 2, r.y + r.height / 2, { pinch: true });
            await hold(60, r.x + r.width / 2, r.y + r.height / 2);
          }
          const d = document.querySelector('.hkb-key[aria-label="d"]').getBoundingClientRect();
          await hold(200, d.x + d.width / 2 + 4, d.y + d.height / 2 + 6);
        });
      },
    ],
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
