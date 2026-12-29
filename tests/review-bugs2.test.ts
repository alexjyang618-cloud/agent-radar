// Reproductions from the independent bug review. Each failed before its fix.
import fs from 'node:fs'; import net from 'node:net'; import path from 'node:path';
import { expect, it } from 'vitest';
import { Engine } from '../src/engine/engine';
import { addOurHooks, changeSettings, removeOurHooks } from '../src/sources/hooks/settings';
import { createPreciseMode } from '../src/sources/hooks';
import { SynthSession, synthEvents } from '../src/sources/claude-code/synth';
const T0 = Date.UTC(2026, 0, 15, 9); const pr = { key: 'p', name: 'harbour' };
it('B a second loadSince waits for the history that is still loading', async () => {
  let release!: () => void;
  let gate = Promise.resolve();
  const e = new Engine({
    dataDir: 'tmp/none',
    appVersion: '0',
    initialMode: 'live',
    adapters: () => [{ id: 'claude-code', async start() { await gate; }, async stop() {} }],
  });
  await e.start();
  gate = new Promise((r) => { release = r; });
  const now = Date.now();
  const first = e.loadSince(now - 5 * 864e5);
  await new Promise((r) => setTimeout(r, 5));
  let secondDone = false;
  const second = e.loadSince(now - 3 * 864e5).then(() => { secondDone = true; });
  await new Promise((r) => setTimeout(r, 20));
  expect(secondDone).toBe(false);
  release();
  await first;
  await second;
  expect(e.status().loading).toBe(false);
  await e.stop();
});
it('C read-only settings', () => { const d = fs.mkdtempSync(path.resolve('tmp/ro-')); const f = path.join(d, 'settings.json'); fs.writeFileSync(f, '{"env":{"K":"made-up"}}'); fs.chmodSync(f, 0o444);
  const r = changeSettings(f, path.join(d, 'b'), (s) => addOurHooks(s, 'http://127.0.0.1:47615/agent-radar/token-aaaaaaaaaaaaaaaa')); fs.chmodSync(f, 0o666); expect(fs.readdirSync(d)).not.toContain('settings.json.agent-radar.tmp'); });
it('D odd hooks shapes survive', () => { const url = 'http://127.0.0.1:47615/agent-radar/token-aaaaaaaaaaaaaaaa'; for (const s of [{ hooks: ['x'] }, { hooks: { Notification: { a: 1 } } }]) expect(removeOurHooks(addOurHooks(s as never, url))).toEqual(s); });
it('E shutdown with a half-sent request', async () => { const d = fs.mkdtempSync(path.resolve('tmp/sh-')); fs.mkdirSync(path.join(d, 'c'));
  const m = createPreciseMode({ dataDir: path.join(d, 'd'), claudeDir: path.join(d, 'c'), identity: { flightKey: (a) => a, projectFromCwd: () => pr } }); await m.controls.install(); const c = JSON.parse(fs.readFileSync(path.join(d, 'd', 'precise.json'), 'utf8'));
  const s = net.connect(c.port, '127.0.0.1'); s.on('error', () => 0); s.write(`POST /agent-radar/${c.token} HTTP/1.1\r\nHost: 127.0.0.1:${c.port}\r\nContent-Length: 100\r\n\r\n{`); await new Promise((r) => setTimeout(r, 100)); const t = Date.now(); await m.adapter.stop(); });
it('F a turn that ends at the token limit lands', () => { const s = new SynthSession({ cwd: 'C:\\code\\harbour', start: T0, entrypoint: 'sdk-ts' }); s.prompt(); (s as never as { response(b: object[], r: string): void }).response([{ type: 'text', text: 'x' }], 'max_tokens'); // Not at once: a cut-off response is often continued. It lands when nothing follows.
  expect(synthEvents([s], s.now + 30_000).some((e) => e.kind === 'land')).toBe(false);
  expect(synthEvents([s], s.now + 120_000).some((e) => e.kind === 'land')).toBe(true); });
