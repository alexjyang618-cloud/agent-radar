// Launches the app (the dev build by default, or a packaged .exe) and saves
// screenshots. Uses its own data folder so it never disturbs real settings.
//
//   node scripts/shot.mjs --out shots/round1 --sizes 1440x900,1920x1080 --wait 8000
//   node scripts/shot.mjs --exe release/Agent-Radar-0.1.0-x64.exe --out shots/exe
//   node scripts/shot.mjs --live --view board --frames 4 --every 1500
//
// Options: --demo (default) | --live, --view map|board, --frames N --every MS
// (several shots over time, to judge motion), --keys "b,Escape" (press keys first),
// --click "Sources" (click a button by its text first).
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { launchExe } from './lib/launch-exe.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const out = path.resolve(opt('out', 'shots/latest'));
const sizes = opt('sizes', '1440x900').split(',').map((s) => s.split('x').map(Number));
const wait = Number(opt('wait', '6000'));
const frames = Number(opt('frames', '1'));
const every = Number(opt('every', '1000'));
const view = opt('view', '');
const keys = opt('keys', '').split(',').filter(Boolean);
const clicks = opt('click', '').split(',').filter(Boolean);
const exe = opt('exe', '');
const dataDir = path.resolve(opt('data', 'tmp/shot-data'));

fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const mode = flag('live') ? '--live' : '--demo';
// Electron's own download cache stays inside the repository too.
const env = { ...process.env, RADAR_DATA_DIR: dataDir, electron_config_cache: path.resolve('tmp/cache/electron') };
if (opt('claude-dir', '')) env.RADAR_CLAUDE_DIR = path.resolve(opt('claude-dir', ''));

const app = exe
  ? await launchExe({ exe, args: [mode], env })
  : await electron.launch({ args: ['.', mode], env });

try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await win.waitForLoadState('domcontentloaded');

  for (const [w, h] of sizes) {
    await app.evaluate(({ BrowserWindow }, size) => {
      const bw = BrowserWindow.getAllWindows()[0];
      bw.setFullScreen(false);
      bw.setContentSize(size.w, size.h);
    }, { w, h });
    await win.waitForTimeout(sizes.indexOf(sizes.find((s) => s[0] === w && s[1] === h)) === 0 ? wait : 1500);
    if (view) await win.keyboard.press(view === 'board' ? 'b' : 'm');
    for (const text of clicks) {
      await win.getByRole('button', { name: text, exact: true }).first().click();
      await win.waitForTimeout(400);
    }
    for (const key of keys) {
      await win.keyboard.press(key);
      await win.waitForTimeout(300);
    }
    for (let i = 0; i < frames; i++) {
      const name = `${view || 'map'}-${w}x${h}${frames > 1 ? `-${i + 1}` : ''}.png`;
      await win.screenshot({ path: path.join(out, name) });
      console.log('saved', path.join(out, name));
      if (i < frames - 1) await win.waitForTimeout(every);
    }
  }
  if (errors.length) console.log(`page errors (${errors.length}):\n` + [...new Set(errors)].slice(0, 10).join('\n'));
  else console.log('no page errors');
} finally {
  await app.close();
}
