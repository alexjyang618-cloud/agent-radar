// Saves screenshots at sizes larger than this machine's display. Electron
// windows cannot outgrow the screen, so this runs the interface on its own dev
// server and opens it in headless Microsoft Edge. Use shot.mjs to check the
// real app.
//
//   node scripts/shot-web.mjs --out shots/wide --sizes 1920x1080,2560x1440
//   node scripts/shot-web.mjs --scene busy --view board --scale 2
//   node scripts/shot-web.mjs --live --frames 4 --every 1500
//
// Options: --out <dir>, --sizes WxH,WxH (CSS pixels), --scale N (device pixels
// per CSS pixel), --wait <ms> before the first shot of each size, --view map|board,
// --frames N --every MS (several shots over time, to judge motion),
// --click "Sources" (click a button by its text first), --keys "b,Escape" (then
// press keys), --live (real sessions, not demo data), --scene states|busy|stop.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(opt('out', 'shots/web'));
const sizes = opt('sizes', '1920x1080,2560x1440').split(',').map((s) => s.trim().split('x').map(Number));
const scale = Number(opt('scale', '1'));
const wait = Number(opt('wait', '8000'));
const frames = Number(opt('frames', '1'));
const every = Number(opt('every', '1000'));
const view = opt('view', '');
const keys = opt('keys', '').split(',').filter(Boolean);
const clicks = opt('click', '').split(',').filter(Boolean);
const scene = opt('scene', '');

if (sizes.some((s) => s.length !== 2 || !s.every((n) => Number.isInteger(n) && n > 0))) {
  console.error('--sizes must look like 1920x1080,2560x1440');
  process.exit(1);
}

const SERVER_TIMEOUT_MS = 60_000;

/** @type {import('node:child_process').ChildProcess | undefined} */
let server;
let serverLog = '';

function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  // Vite starts helpers of its own, so the whole tree has to go.
  spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  server = undefined;
}

// Synchronous, so it also covers uncaught errors and process.exit. Playwright
// has its own exit hook that does the same for Edge.
process.on('exit', stopServer);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => process.exit(130));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const port = await freePort();
  // Set outright, so a variable left in the shell cannot turn demo shots live.
  const env = { ...process.env, RADAR_MODE: flag('live') ? 'live' : 'demo' };
  if (scene) env.RADAR_SCENE = scene;
  else delete env.RADAR_SCENE;

  server = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  const child = server;
  let failure = '';
  const keep = (chunk) => { serverLog = (serverLog + chunk).slice(-4000); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.once('error', (e) => { failure = String(e); });
  child.once('exit', (code) => { failure ||= `it exited with code ${code}`; });

  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  while (Date.now() < deadline && !failure) {
    try {
      const res = await fetch(url, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(5000) });
      await res.arrayBuffer();
      if (res.ok) return url;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the dev server never came up: ${failure || 'timed out'}\n${serverLog}`);
}

let browser;
try {
  const url = await startServer();
  fs.mkdirSync(out, { recursive: true });
  // The handlers above own the signals; Playwright's would race them.
  browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });

  const errors = [];
  for (const [w, h] of sizes) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const from = m.location().url;
      // Browsers ask for this on their own; the app has no web icon.
      if (from.endsWith('/favicon.ico')) return;
      errors.push(from ? `${m.text()} (${from})` : m.text());
    });
    // The engine stream stays open, so the network never goes idle.
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(wait);

    if (view) await page.keyboard.press(view === 'board' ? 'b' : 'm');
    for (const text of clicks) {
      await page.getByRole('button', { name: text, exact: true }).first().click();
      await page.waitForTimeout(400);
    }
    for (const key of keys) {
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
    }
    for (let i = 0; i < frames; i++) {
      const name = `${view || 'map'}-${w}x${h}${frames > 1 ? `-${i + 1}` : ''}.png`;
      await page.screenshot({ path: path.join(out, name) });
      console.log('saved', path.join(out, name));
      if (i < frames - 1) await page.waitForTimeout(every);
    }
    await context.close();
  }
  if (errors.length) console.log(`page errors (${errors.length}):\n` + [...new Set(errors)].slice(0, 10).join('\n'));
  else console.log('no page errors');
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopServer();
}
