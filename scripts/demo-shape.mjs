// Prints the shape of the demo day as numbers, without opening the app.
//
//   node scripts/demo-shape.mjs                 the opening, every 5 seconds
//   node scripts/demo-shape.mjs --hours 3       and three hours after it, every 5 minutes
//   node scripts/demo-shape.mjs --before        and the hours before launch
//
// Columns are flights shown at that moment. Holds are read live, so a likely
// wait counts as likely even though its answer later proves it.
import { build } from 'esbuild';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const hours = args.includes('--hours') ? Number(args[args.indexOf('--hours') + 1]) : 0;
const out = path.resolve('tmp/demo-shape.mjs');
await build({
  stdin: {
    contents: `export { demoDay } from './src/sources/demo'; export { DAY_BEGAN } from './src/sources/demo/traffic';
      export { applyEvents, createHistory, worldAt } from './src/core/world';`,
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error',
});
const { demoDay, DAY_BEGAN, applyEvents, createHistory, worldAt } = await import(pathToFileURL(out));

const launch = Date.now();
const day = demoDay(launch);
const history = createHistory();
let events = 0;
const until = (t) => {
  const batch = day.take(t);
  events += batch.length;
  applyEvents(history, batch);
};
const row = (t) => {
  const w = worldAt(history, t);
  const s = Math.round((t - launch) / 1000);
  const label = Math.abs(s) < 1200 ? `${s}s` : `${(s / 3600).toFixed(2)}h`;
  const c = w.counts;
  const subs = w.flights.filter((f) => f.depth > 0 && f.status === 'airborne').length;
  const extra = [
    ...w.flights.filter((f) => f.status === 'holding').map((f) => `${f.callsign} ${f.hold.certainty === 'inferred' ? 'likely ' : ''}${f.hold.reason}`),
    ...w.flights.filter((f) => f.turbulence).map((f) => `${f.callsign} turbulence`),
    ...w.flights.filter((f) => f.refuelling).map((f) => `${f.callsign} refuel`),
  ].join(', ');
  console.log([label, w.flights.length, c.airborne, subs, c.holding, c.diverted, c.lost, c.parked].map((v) => String(v).padStart(8)).join('') + `  ${w.groundStop ? 'STOP ' : '     '}${extra}`);
};
const head = () => console.log(['time', 'shown', 'air', 'subs', 'hold', 'divert', 'lost', 'parked'].map((v) => v.padStart(8)).join(''));

const started = performance.now();
head();
if (args.includes('--before')) {
  for (let t = launch - DAY_BEGAN; t < launch; t += 10 * 60_000) { until(t); row(t); }
}
until(launch);
console.log(`history: ${events} events in ${Math.round(performance.now() - started)} ms`);
for (let s = 0; s <= 330; s += 5) { until(launch + s * 1000); row(launch + s * 1000); }
for (let m = 10; m <= hours * 60; m += 5) { until(launch + m * 60_000); row(launch + m * 60_000); }
console.log(`${events} events in all, held in memory: ${JSON.stringify(day.size())}`);
