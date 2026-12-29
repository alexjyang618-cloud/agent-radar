/**
 * Runs the Claude Code reader against the real session folder, read only, and
 * prints counts and timings. Never prints names, paths, titles or content.
 *
 *   node scripts/check-reader.mjs [--hours 24] [--watch 30]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const hours = arg('hours', 24);
const watchSeconds = arg('watch', 30);

const out = path.resolve('tmp', 'check-reader.mjs');
fs.mkdirSync(path.dirname(out), { recursive: true });
await build({
  stdin: {
    contents: `export * from './src/sources/claude-code/index'; export { buildHistory, applyEvents, worldAt } from './src/core/world';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
});
const { createClaudeCodeAdapter, buildHistory, applyEvents, worldAt } = await import(pathToFileURL(out).href);

const count = (list, key) => {
  const n = {};
  for (const item of list) n[key(item)] = (n[key(item)] ?? 0) + 1;
  return n;
};
const quantile = (list, q) => (list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))] : null);

// The longest stretch the main process was kept busy.
let worst = 0;
let last = performance.now();
const beat = setInterval(() => {
  const now = performance.now();
  worst = Math.max(worst, now - last - 5);
  last = now;
}, 5);

const all = [];
const delays = [];
// Lines can reach the file well after their own timestamps. To measure the
// reader alone, note when each call id first shows up on disk.
const onDisk = new Map();
const readerDelays = [];
const sizes = new Map();
const projects = path.join(os.homedir(), '.claude', 'projects');
const recent = fs
  .readdirSync(projects, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => path.join(projects, f))
  .filter((f) => Date.now() - fs.statSync(f).mtimeMs < 30 * 60_000);
for (const f of recent) sizes.set(f, fs.statSync(f).size);
const spy = setInterval(() => {
  for (const [f, from] of sizes) {
    const size = fs.statSync(f, { throwIfNoEntry: false })?.size ?? from;
    if (size <= from) continue;
    const fd = fs.openSync(f, 'r');
    const chunk = Buffer.alloc(size - from);
    fs.readSync(fd, chunk, 0, chunk.length, from);
    fs.closeSync(fd);
    sizes.set(f, size);
    for (const m of chunk.toString('latin1').matchAll(/"(?:id|toolUseId)":"(toolu_\w+)"/g)) {
      if (!onDisk.has(m[1])) onDisk.set(m[1], Date.now());
    }
  }
}, 40);

const newFlights = new Set();
let backfilled = false;
let batches = 0;
const started = performance.now();
const adapter = createClaudeCodeAdapter();
await adapter.start(
  {
    emit(events) {
      const now = Date.now();
      batches++;
      for (const e of events) {
        all.push(e);
        if (!backfilled) continue;
        // Conclusions drawn after a deliberate wait are not a measure of delay.
        if (e.kind === 'work' || e.kind === 'work-end' || e.kind === 'prompt') delays.push(now - e.t);
        if (e.kind === 'work' && onDisk.has(e.id)) readerDelays.push(now - onDisk.get(e.id));
        if (e.kind === 'open') newFlights.add(e.flight);
      }
    },
    status: (s) => console.log('status:', s.state),
  },
  { since: Date.now() - hours * 3_600_000 },
);
console.log(`backfill: ${(performance.now() - started).toFixed(0)} ms, longest block ${worst.toFixed(0)} ms, batches ${batches}`);
backfilled = true;

const summarise = (label) => {
  const h = buildHistory([]);
  applyEvents(h, all);
  const flights = [...h.flights.values()];
  const opens = all.filter((e) => e.kind === 'open');
  const wantsParent = new Set(opens.filter((e) => e.parent).map((e) => e.flight));
  const attached = flights.filter((f) => f.parent);
  const spawns = new Map(all.filter((e) => e.kind === 'work' && e.spawns).map((e) => [e.id, e.flight]));
  console.log(`\n${label}`);
  console.log(' events', all.length, JSON.stringify(count(all, (e) => e.kind)));
  console.log(' places', JSON.stringify(count(all.filter((e) => e.kind === 'work'), (e) => e.place.kind)));
  console.log(' holds', JSON.stringify(count(all.filter((e) => e.kind === 'hold'), (e) => `${e.reason}/${e.certainty}`)));
  console.log(' lands', JSON.stringify(count(all.filter((e) => e.kind === 'land'), (e) => e.outcome)));
  console.log(' flights', flights.length, JSON.stringify(count(flights, (f) => f.via ?? 'unknown')));
  console.log(' airports', JSON.stringify(count([...h.airports.values()], (a) => a.kind)));
  console.log(' subagents', wantsParent.size, 'attached', attached.length, 'parents', new Set(attached.map((f) => f.parent)).size);
  console.log(' subagent launch call belongs to the parent:', attached.filter((f) => f.spawnId && spawns.get(f.spawnId) === f.parent).length);
  console.log(' subagents never closed', attached.filter((f) => f.closedAt === undefined).length);
  console.log(' now', JSON.stringify(worldAt(h, Date.now()).counts));
};
summarise('after backfill');
if (watchSeconds > 0) {
  await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1000));
  summarise(`after ${watchSeconds} s live`);
  console.log(` delay from timestamp to sink, ms: n ${delays.length} median ${quantile(delays, 0.5)} p90 ${quantile(delays, 0.9)} max ${quantile(delays, 1)}`);
  console.log(` reader alone, line on disk to sink, ms: n ${readerDelays.length} median ${quantile(readerDelays, 0.5)} max ${quantile(readerDelays, 1)}`);
  console.log(' over 2 s:', delays.filter((d) => d > 2000).length, ' flights opened or updated:', newFlights.size);
}
await adapter.stop();
clearInterval(beat);
clearInterval(spy);
