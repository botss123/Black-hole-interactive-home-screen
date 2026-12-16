// Screenshot check for the scene (Playwright script, not vitest).
//   node tests/scene/screenshots.spec.mjs            all shots
//   node tests/scene/screenshots.spec.mjs --quick    1920 only (faster while iterating)
// Serves the repo root on a free port, opens the scene with the mock bridge in Chromium
// (software WebGL here: correctness and looks only, never performance), saves screenshots to
// docs/screenshots/, logs the frame count over 5 s, and fails on any console error, if the
// centre pixel is not dark, or if 'paused' still renders frames.

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

// Playwright is installed globally (NODE_PATH), which only require() honours.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'docs/screenshots');
const quick = process.argv.includes('--quick');
const failures = [];
const fail = (msg) => { failures.push(msg); console.error('FAIL:', msg); };

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function startServer() {
  const port = await freePort();
  const bin = path.join(root, 'node_modules/http-server/bin/http-server');
  const proc = spawn(process.execPath, [bin, root, '-p', String(port), '-a', '127.0.0.1', '-c-1', '-s'], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url + '/src/scene/index.html'); if (r.ok) return { proc, url }; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error('http-server did not start');
}

async function pixelAt(page, x, y) {
  const buf = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return Array.from(g.getImageData(0, 0, 1, 1).data);
  }, buf.toString('base64'));
}

async function openScene(browser, url, { width, height, query = '' }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${url}/src/scene/index.html${query}`);
  await page.waitForFunction(() => window.__scene && window.__scene.frames > 0, null, { timeout: 60000 });
  return { page, errors };
}

/** Wait until the intro has settled (or 4 s of scene time when there is no intro). */
async function waitSettled(page) {
  await page.waitForTimeout(4000);
  await page.waitForFunction(() => {
    const s = window.__scene;
    return s.introDone !== undefined ? s.introDone && s.time > 2.6 : s.time > 3;
  }, null, { timeout: 120000, polling: 200 });
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const { proc, url } = await startServer();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    await introAndSearch(browser, url);
    const sizes = quick ? [[1920, 1200]] : [[1920, 1200], [3840, 2160]];
    for (const [width, height] of sizes) {
      const { page, errors } = await openScene(browser, url, { width, height });
      await waitSettled(page);
      const f0 = await page.evaluate(() => window.__scene.frames);
      await page.waitForTimeout(5000);
      const f1 = await page.evaluate(() => window.__scene.frames);
      console.log(`${width}x${height}: ${f1 - f0} frames in 5 s (software WebGL; not a performance number)`);
      const file = path.join(outDir, `scene-${width}.png`);
      await page.screenshot({ path: file });
      console.log('saved', path.relative(root, file));
      const px = await pixelAt(page, Math.floor(width / 2), Math.floor(height / 2));
      const lum = (0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]) / 255;
      console.log(`centre pixel rgb(${px.slice(0, 3).join(',')}) lum ${lum.toFixed(3)}`);
      if (lum > 0.08) fail(`${width}: centre pixel is not dark (${px})`);

      if (width === 1920) {
        // paused must render nothing at all
        await page.evaluate(() => window.__bridge.emit('mode', 'paused'));
        const p0 = await page.evaluate(() => window.__scene.frames);
        await page.waitForTimeout(1500);
        const p1 = await page.evaluate(() => window.__scene.frames);
        console.log(`paused: ${p1 - p0} frames in 1.5 s`);
        if (p1 !== p0) fail(`paused still rendered ${p1 - p0} frames`);
        await page.evaluate(() => window.__bridge.emit('mode', 'full'));
        await page.waitForFunction((n) => window.__scene.frames > n, p1, { timeout: 30000 });

        await extraShots(page, width, height);
      }
      if (errors.length) fail(`${width}: console errors:\n  ${errors.join('\n  ')}`);
      await page.close();
    }
  } finally {
    await browser.close();
    proc.kill();
  }
  if (failures.length) {
    console.error(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log('\nscreenshots OK');
}

/** Hover and click shots (need the star system). */
async function extraShots(page, width, height) {
  const has = await page.evaluate(() => typeof window.__scene.findByLabel === 'function');
  if (!has) return;
  const target = await page.evaluate(() => {
    const s = window.__scene;
    const id = s.findByLabel('ELDEN RING').id;
    return s.project().find((p) => p.id === id);
  });
  if (!target) { fail('ELDEN RING star not projected'); return; }
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await page.waitForFunction((id) => window.__scene.hoveredId === id, target.id, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const hover = path.join(outDir, `scene-${width}-hover.png`);
  await page.screenshot({ path: hover });
  console.log('saved', path.relative(root, hover));

  // freeze the scene clock 0.6 s after the click, so the frame is deterministic
  await page.evaluate(() => window.__scene.holdAfterLaunch(0.6));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__scene.held, null, { timeout: 60000 });
  await page.waitForTimeout(800);
  const click = path.join(outDir, `scene-${width}-click.png`);
  await page.screenshot({ path: click });
  console.log('saved', path.relative(root, click));
  const launched = await page.evaluate(() => window.__bridge.launches.slice());
  if (!launched.includes(target.id)) fail('click did not launch ELDEN RING');
  await page.evaluate(() => window.__scene.release());
  await page.waitForFunction(() => !window.__scene.launch, null, { timeout: 60000 });

  // a broken target (steamapps): launch resolves {ok:false}, the star flashes red and returns
  const proj = async (label) => page.evaluate((l) => {
    const s = window.__scene;
    const id = s.findByLabel(l).id;
    return s.project().find((p) => p.id === id);
  }, label);
  const sa = await proj('steamapps');
  await page.evaluate(() => window.__scene.holdAfterLaunch(0.6));
  await page.mouse.move(sa.x, sa.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__scene.held, null, { timeout: 60000 });
  await page.waitForTimeout(800);
  const failShot = path.join(outDir, `scene-${width}-fail.png`);
  await page.screenshot({ path: failShot });
  console.log('saved', path.relative(root, failShot));
  const failed = await page.evaluate(() => window.__scene.launch && window.__scene.launch.failedAt !== null);
  if (!failed) fail('steamapps launch did not register as failed');
  await page.evaluate(() => window.__scene.release());
  await page.waitForFunction(() => !window.__scene.launch, null, { timeout: 60000 });

  // with Windows' own icons showing, star clicks open nothing
  await page.evaluate(() => window.__bridge.emit('iconsHidden', false));
  const before = await page.evaluate(() => window.__bridge.launches.length);
  const er = await proj('ELDEN RING');
  await page.mouse.move(er.x, er.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => window.__bridge.launches.length);
  if (after !== before) fail('a star click launched while Windows icons were showing');
  // a click on empty space opens nothing either
  await page.evaluate(() => window.__bridge.emit('iconsHidden', true));
  await page.mouse.move(40, height - 40);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(800);
  if ((await page.evaluate(() => window.__bridge.launches.length)) !== before) fail('a click on empty space launched something');

  // idle: capped at about 15 fps
  await page.evaluate(() => window.__bridge.emit('mode', 'idle'));
  const i0 = await page.evaluate(() => window.__scene.frames);
  await page.waitForTimeout(2000);
  const i1 = await page.evaluate(() => window.__scene.frames);
  console.log(`idle: ${i1 - i0} frames in 2 s (cap 15 fps)`);
  if (i1 - i0 > 34) fail(`idle rendered ${i1 - i0} frames in 2 s`);
  await page.evaluate(() => window.__bridge.emit('mode', 'full'));
}

/** The intro (packed cluster) frame and the search window. */
async function introAndSearch(browser, url) {
  const { page, errors } = await openScene(browser, url, { width: 1920, height: 1200 });
  await page.evaluate(() => window.__scene.holdAt(0.35));
  await page.waitForFunction(() => window.__scene.held, null, { timeout: 60000 });
  await page.waitForTimeout(600);
  const intro = path.join(outDir, 'scene-1920-intro.png');
  await page.screenshot({ path: intro });
  console.log('saved', path.relative(root, intro));
  if (errors.length) fail(`intro: console errors:\n  ${errors.join('\n  ')}`);
  await page.close();

  // a 150 %-scaled laptop: 1280x800 CSS px at DPR 1.5 (the user's 2880x1800-class panel)
  const hi = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
  const herr = [];
  hi.on('pageerror', (e) => herr.push(String(e)));
  hi.on('console', (m) => { if (m.type() === 'error') herr.push(m.text()); });
  await hi.goto(`${url}/src/scene/index.html`);
  await hi.waitForFunction(() => window.__scene && window.__scene.introDone && window.__scene.time > 3, null, { timeout: 120000 });
  const shown = await hi.evaluate(() => document.querySelectorAll('.star-label.on').length);
  console.log(`150 %: ${shown} of 25 labels shown`);
  const dprShot = path.join(outDir, 'scene-1280-dpr1.5.png');
  await hi.screenshot({ path: dprShot });
  console.log('saved', path.relative(root, dprShot));
  if (herr.length) fail(`150 %: errors:\n  ${herr.join('\n  ')}`);
  await hi.close();

  const sp = await browser.newPage({ viewport: { width: 900, height: 620 } });
  const serr = [];
  sp.on('pageerror', (e) => serr.push(String(e)));
  sp.on('console', (m) => { if (m.type() === 'error') serr.push(m.text()); });
  await sp.goto(`${url}/src/search/search.html`);
  await sp.waitForSelector('.sp-input');
  await sp.keyboard.type('eld');
  await sp.waitForSelector('.sp-item');
  const first = await sp.textContent('.sp-item .sp-name');
  if (first !== 'ELDEN RING') fail(`search: first result is ${first}`);
  const shot = path.join(outDir, 'search.png');
  await sp.screenshot({ path: shot });
  console.log('saved', path.relative(root, shot));
  if (serr.length) fail(`search: errors:\n  ${serr.join('\n  ')}`);
  await sp.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
