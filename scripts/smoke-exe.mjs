// Checks a packaged Agent Radar .exe from the outside, the way a user meets it.
//
//   node scripts/smoke-exe.mjs [path to the .exe]
//
// Uses scratch data and session folders, so it never touches real settings or
// real sessions. Screenshots go to shots/exe/. Exits non-zero if anything fails.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isRunning, launchExe, sleep, until } from './lib/launch-exe.mjs';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const exe = path.resolve(process.argv[2] ?? path.join(root, 'release', `Agent-Radar-${version}-x64.exe`));
const shots = path.join(root, 'shots', 'exe');
const scratch = path.join(root, 'tmp', 'smoke');
// Spaces in every path, because real folders have them.
const dataDir = path.join(scratch, 'app data');
const claudeDir = path.join(scratch, 'no sessions');

const results = [];
function check(name, ok, detail = '') {
  results.push(Boolean(ok));
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail && !ok ? `  (${detail})` : ''}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Launches, then loads the page again with listeners attached so no early error is missed. */
async function open(mode, cwd = root) {
  const app = await launchExe({
    exe,
    cwd,
    args: [mode],
    env: { ...process.env, RADAR_DATA_DIR: dataDir, RADAR_CLAUDE_DIR: claudeDir },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.titlebar', { timeout: 15_000 });
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
  const painted = await page.evaluate(
    () => performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0].startTime,
  );
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => requests.push(r.url()));
  await page.reload();
  await page.waitForSelector('.titlebar', { timeout: 15_000 });
  return { app, page, errors, requests, startMs: Math.round(painted - app.startedAt) };
}

const windowState = (app) =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    return {
      bounds: w.getBounds(),
      full: w.isFullScreen(),
      maximized: w.isMaximized(),
      minimized: w.isMinimized(),
      visible: w.isVisible(),
      title: w.getTitle(),
    };
  });

const setBounds = (app, bounds) =>
  app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), bounds);

/** What is wrong with the title bar's layout, if anything. */
const titleBarProblem = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.titlebar');
    const area = navigator.windowControlsOverlay;
    const limit = area?.visible ? area.getTitlebarAreaRect().right : innerWidth;
    let previous = 0;
    for (const child of bar.children) {
      const box = child.getBoundingClientRect();
      if (box.right > limit + 0.5) return `${child.className} ends at ${box.right}, limit ${limit}`;
      if (box.left < previous - 0.5) return `${child.className} overlaps its neighbour`;
      if (child.scrollWidth > child.clientWidth + 1) return `${child.className} is cut off`;
      previous = box.right;
    }
    return '';
  });

/** Listening or outside connections held by the app, apart from this script's own debugging ports. */
function unexpectedSockets(app) {
  const lines = execFileSync('netstat', ['-ano'], { encoding: 'utf8' }).split(/\r?\n/);
  return lines
    .map((line) => line.trim().split(/\s+/))
    .filter(([protocol, local, remote, ...rest]) => {
      if (!/^(TCP|UDP)$/.test(protocol ?? '') || !app.pids.includes(Number(rest.at(-1)))) return false;
      if (app.ports.some((port) => local.endsWith(`:${port}`))) return false;
      return protocol === 'UDP' || rest[0] === 'LISTENING' || !/^(127\.0\.0\.1|\[::1\]):/.test(remote);
    })
    .map((parts) => parts.slice(0, 4).join(' '));
}

async function closeAndCheck(label, app) {
  const ended = await app.close();
  check(`${label}: the .exe ends when its window closes`, ended);
  await sleep(300);
  const left = app.pids.filter(isRunning);
  check(`${label}: no process is left running`, left.length === 0, `pids ${left}`);
  // The unpacker starts the app from its own temporary folder and removes it.
  if (app.pids.length > 1 && path.dirname(exe) !== app.folder) {
    check(`${label}: the temporary copy is deleted`, !fs.existsSync(app.folder));
  }
}

async function demoPass() {
  // Started from another folder, as Explorer or a shortcut might.
  const { app, page, errors, requests, startMs } = await open('--demo', process.env.SystemRoot);
  console.log(`start to first paint: ${(startMs / 1000).toFixed(1)} s`);
  let bounds;
  try {
    const first = await windowState(app);
    check('window title', first.title === 'Agent Radar' && (await page.title()) === 'Agent Radar');
    check('window is visible', first.visible);
    const shown = await app.evaluate(({ app: a }) => a.getVersion());
    check('version matches package.json', shown === version, shown);

    // A small screen opens maximised the first time. The rest needs a plain window.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await sleep(400);

    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    for (const width of [960, 1100, 1600].filter((w) => w <= area.width)) {
      await setBounds(app, { x: area.x, y: area.y, width, height: Math.min(700, area.height) });
      await sleep(400);
      const problem = await titleBarProblem(page);
      check(`title bar clears the caption buttons at ${width} px`, problem === '', problem);
      await page.screenshot({ path: path.join(shots, `demo-${width}.png`) });
    }

    const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => d.bounds));
    for (const [i, display] of displays.entries()) {
      const label = `display ${i + 1} of ${displays.length}`;
      await setBounds(app, { x: display.x + 40, y: display.y + 30, width: 1100, height: 700 });
      await sleep(300);
      const before = (await windowState(app)).bounds;
      await page.keyboard.press('F11');
      await until(async () => (await windowState(app)).full, 5000, 'full screen').catch(() => undefined);
      await sleep(600);
      const during = await windowState(app);
      check(`F11 fills ${label}`, during.full && same(during.bounds, display), JSON.stringify(during.bounds));
      const bar = await page.evaluate(() => {
        const el = document.querySelector('.titlebar');
        return { full: el.dataset.full, pad: parseFloat(getComputedStyle(el).paddingRight) };
      });
      check(`title bar reclaims the caption space on ${label}`, bar.full === 'true' && bar.pad < 40, JSON.stringify(bar));
      await page.screenshot({ path: path.join(shots, `demo-fullscreen-${i + 1}.png`) });
      await page.keyboard.press('F11');
      await until(async () => !(await windowState(app)).full, 5000, 'leaving full screen').catch(() => undefined);
      await sleep(600);
      const after = await windowState(app);
      check(`F11 again restores the window on ${label}`, !after.full && same(after.bounds, before), JSON.stringify(after.bounds));
    }
    if (displays.length === 1) console.log('note  one display connected: a second monitor was not tested');

    // A second launch hands over to the first window, even if it is minimised.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
    const second = spawn(exe, ['--demo'], {
      env: { ...process.env, RADAR_DATA_DIR: dataDir, RADAR_CLAUDE_DIR: claudeDir },
      stdio: 'ignore',
    });
    const ended = await Promise.race([new Promise((r) => second.once('exit', () => r(true))), sleep(30_000)]);
    if (!ended) second.kill();
    const revived = await windowState(app);
    check('a second launch ends and brings back the first window', ended && !revived.minimized && revived.visible);

    // Saving writes to the dialog's answer and nowhere else.
    const target = path.join(scratch, 'saved clip.mp4');
    await app.evaluate(({ dialog }, filePath) => {
      const answers = [{ canceled: true, filePath: '' }, { canceled: false, filePath }];
      dialog.showSaveDialog = async () => answers.shift();
    }, target);
    const save = () => page.evaluate(() => window.radar.saveFile('../../clip.mp4', new Uint8Array([1, 2, 3])));
    const cancelled = await save();
    check('cancelling the save dialog writes nothing', cancelled === null && !fs.existsSync(target));
    const saved = await save();
    check('saving writes the chosen file', saved === 'saved clip.mp4' && same([...fs.readFileSync(target)], [1, 2, 3]));

    check('page has no errors', errors.length === 0, [...new Set(errors)].slice(0, 5).join(' | '));
    const remote = requests.filter((url) => !/^(file|blob|data):/.test(url));
    check('page requests only its own files', remote.length === 0, remote.slice(0, 3).join(' '));
    const sockets = unexpectedSockets(app);
    check('no listening port or outside connection', sockets.length === 0, sockets.join(' | '));

    // These are meant to fail inside the page, so they come after the error check.
    const escapes = await page.evaluate(async () => {
      const got = [];
      await fetch('https://example.com/').then(() => got.push('fetch'), () => undefined);
      if (window.open('https://example.com/')) got.push('window.open');
      if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'denied') got.push('geolocation');
      if (typeof window.require !== 'undefined' || typeof window.process !== 'undefined') got.push('node');
      location.href = 'https://example.com/';
      await new Promise((r) => setTimeout(r, 500));
      return got;
    });
    check('page cannot reach the network, open windows or use Node', escapes.length === 0, escapes.join(', '));
    check('page cannot navigate away', page.url().startsWith('file:'), page.url());

    await setBounds(app, { x: area.x + 52, y: area.y + 36, width: 1040, height: 660 });
    await sleep(300);
    bounds = (await windowState(app)).bounds;
  } finally {
    await closeAndCheck('demo', app);
  }
  return bounds;
}

async function relaunchPass(bounds) {
  const { app } = await open('--demo');
  try {
    const now = await windowState(app);
    check('relaunch restores the window bounds', same(now.bounds, bounds), `${JSON.stringify(now.bounds)} was ${JSON.stringify(bounds)}`);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
    await sleep(500);
  } finally {
    await closeAndCheck('relaunch', app);
  }
}

async function livePass(bounds) {
  const { app, page, errors } = await open('--live');
  try {
    const now = await windowState(app);
    check('relaunch restores the maximised state', now.maximized);
    await sleep(1500);
    const live = await page.locator('.titlebar-mode button[aria-pressed="true"]').textContent();
    check('--live opens in live mode', live?.trim() === 'Live', String(live));
    check('live with no sessions: page has no errors', errors.length === 0, [...new Set(errors)].slice(0, 5).join(' | '));
    const problem = await titleBarProblem(page);
    check('title bar clears the caption buttons when maximised', problem === '', problem);
    await page.screenshot({ path: path.join(shots, 'live-empty.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await sleep(400);
    const normal = (await windowState(app)).bounds;
    check('un-maximising returns to the earlier bounds', same(normal, bounds), `${JSON.stringify(normal)} was ${JSON.stringify(bounds)}`);
  } finally {
    await closeAndCheck('live', app);
  }
  check('the sessions folder was left untouched', fs.readdirSync(claudeDir).length === 0);
}

if (!fs.existsSync(exe)) {
  console.error(`No such file: ${exe}`);
  process.exit(1);
}
fs.rmSync(scratch, { recursive: true, force: true });
for (const dir of [shots, dataDir, claudeDir]) fs.mkdirSync(dir, { recursive: true });
console.log(`${path.basename(exe)}  ${(fs.statSync(exe).size / 1024 / 1024).toFixed(1)} MB`);

try {
  const bounds = await demoPass();
  await relaunchPass(bounds);
  await livePass(bounds);
} catch (error) {
  check('ran to the end', false, error instanceof Error ? error.message : String(error));
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${failed ? 'FAIL' : 'PASS'}  ${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
