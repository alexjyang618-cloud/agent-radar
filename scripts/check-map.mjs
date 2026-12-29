// Works the map's controls in the real app, on demo data, and checks that the
// camera and the selection do what they should. Playwright sends the input to
// the app's own window; the real mouse and keyboard are not touched.
//
//   npm run build && node scripts/check-map.mjs
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve('tmp/check-map');
fs.mkdirSync(dataDir, { recursive: true });
const app = await electron.launch({ args: ['.', '--demo'], env: { ...process.env, RADAR_DATA_DIR: dataDir } });
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};

try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 760));
  const map = win.locator('.map-canvas');
  await win.waitForFunction(() => document.querySelector('.map-canvas')?.dataset.camera);
  await win.waitForTimeout(1200);
  const camera = async () => {
    const [x, y, zoom] = (await map.getAttribute('data-camera')).split(' ').map(Number);
    return { x, y, zoom };
  };
  const settle = () => win.waitForTimeout(900);
  const near = (a, b, by) => Math.abs(a - b) <= by;
  const same = (a, b) => near(a.x, b.x, 0.5) && near(a.y, b.y, 0.5) && near(a.zoom, b.zoom, 0.001);
  const show = (c) => `${c.x} ${c.y} @${c.zoom}`;
  const box = await map.boundingBox();
  const at = { x: box.x + box.width * 0.62, y: box.y + box.height * 0.5 };
  /** The chart point under the pointer. */
  const under = (c) => ({ x: c.x + (at.x - box.x - box.width / 2) / c.zoom, y: c.y + (at.y - box.y - box.height / 2) / c.zoom });
  const panel = win.locator('aside.panel');
  const selected = () => panel.isVisible().catch(() => false);
  /** Look for an aircraft, or for open water, by moving the pointer over the chart. */
  const find = async (wanted) => {
    for (let y = 70; y < box.height - 90; y += 13) {
      for (let x = 330; x < box.width - 60; x += 13) {
        await win.mouse.move(box.x + x, box.y + y);
        if (wanted === 'flight') await win.waitForTimeout(3);
        else await win.waitForTimeout(60);
        if (((await map.getAttribute('data-over')) === 'flight') === (wanted === 'flight')) {
          if (wanted !== 'flight') return { x: box.x + x, y: box.y + y };
          await win.waitForTimeout(50);
          if ((await map.getAttribute('data-over')) === 'flight') return { x: box.x + x, y: box.y + y };
        }
      }
    }
    return null;
  };

  const home = await camera();
  await win.keyboard.press('+');
  await settle();
  const closer = await camera();
  check('+ zooms in by half', near(closer.zoom / home.zoom, 1.5, 0.02), show(closer));

  await win.keyboard.press('-');
  await settle();
  const back = await camera();
  check('- zooms back out', near(back.zoom, home.zoom, 0.005), show(back));

  await win.mouse.move(at.x, at.y);
  await win.mouse.wheel(0, -400);
  await settle();
  const wheeled = await camera();
  check('wheel zooms about the pointer', wheeled.zoom > home.zoom * 1.3 && near(under(wheeled).x, under(back).x, 2) && near(under(wheeled).y, under(back).y, 2), show(wheeled));

  await win.mouse.down();
  await win.mouse.move(at.x - 120, at.y - 60, { steps: 6 });
  await win.waitForTimeout(150);
  await win.mouse.up();
  await settle();
  const panned = await camera();
  check('drag moves the chart with the pointer', near((panned.x - wheeled.x) * wheeled.zoom, 120, 4) && near((panned.y - wheeled.y) * wheeled.zoom, 60, 4), show(panned));

  await win.keyboard.press('0');
  await settle();
  const again = await camera();
  check('0 shows the whole chart', same(again, home), show(again));

  const sea = await find('nothing');
  await win.mouse.dblclick(sea.x, sea.y);
  await settle();
  const doubled = await camera();
  check('double-click zooms in by two', near(doubled.zoom / home.zoom, 2, 0.02), show(doubled));
  await win.keyboard.press('0');
  await settle();

  // A trackpad pinch reaches the page as a wheel with ctrl held.
  await win.mouse.move(at.x, at.y);
  await win.keyboard.down('Control');
  for (let i = 0; i < 8; i++) await win.mouse.wheel(0, -8);
  await win.keyboard.up('Control');
  await settle();
  const pinched = await camera();
  const scale = await win.evaluate(() => window.visualViewport.scale);
  check('pinch zooms the chart, not the page', near(pinched.zoom / home.zoom, Math.exp(0.64), 0.05) && scale === 1, show(pinched));
  await win.keyboard.press('0');
  await settle();

  check('nothing is selected yet', !(await selected()));
  const plane = await find('flight');
  check('the pointer finds an aircraft', plane !== null);
  await win.mouse.click(plane.x, plane.y);
  await settle();
  check('clicking an aircraft selects it', await selected());
  await win.keyboard.press('f');
  await win.waitForTimeout(1800);
  const following = await camera();
  check('F follows, close up', following.zoom > 1.5, show(following));
  const empty = await find('nothing');
  await win.mouse.click(empty.x, empty.y);
  await settle();
  check('clicking open chart deselects', !(await selected()));
  await win.keyboard.press('0');
  await settle();
  check('0 returns home afterwards', same(await camera(), home));

  // Pan well away, then choose a flight from the list.
  for (let i = 0; i < 6; i++) await win.keyboard.press('+');
  await settle();
  await win.mouse.move(at.x, at.y);
  await win.mouse.down();
  await win.mouse.move(at.x + 380, at.y + 260, { steps: 8 });
  await win.waitForTimeout(150);
  await win.mouse.up();
  await settle();
  const away = await camera();
  await win.locator('.rail button, [class*=strip]').filter({ hasText: /RDR/ }).first().click();
  await settle();
  const shown = await camera();
  check('choosing a flight from the list brings it into view', (await selected()) && !same(away, shown), show(shown));
  await win.keyboard.press('0');
  await settle();
  const beside = await camera();
  check('opening the panel keeps the scale of the whole chart', near(beside.zoom, home.zoom, 0.001), show(beside));
  check('no page errors', errors.length === 0, errors[0] ?? '');
} finally {
  await app.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
