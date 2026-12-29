/**
 * Ordinary traffic, made as it is needed. A lane is one terminal window: it
 * runs a session for a few turns, closes it, and later starts another. The
 * hours before launch, earlier days and everything after the opening are lanes.
 */

import { OPENING, PROJECTS, PROJECT_LIST, SEED, type DemoProject, type ModelSize } from './cast';
import { Pilot, type Conditions, type Family, type Job } from './pilot';
import { Random } from './random';
import { Weather } from './weather';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** A lane has written every line of `family` before `until`. */
export interface Built {
  family: Family;
  until: number;
}
export type Lane = Iterator<Built, void>;

export interface LaneOptions extends Conditions {
  /** Seeds the lane. */
  name: string;
  index: number;
  from: number;
  /** When this lane may next start something, or undefined when its day is over. */
  shift(t: number): number | undefined;
  /** How often things go wrong, against 1 for normal. */
  trouble?: number;
}

const ENTRYPOINTS = ['cli', 'cli', 't3-code', 'claude-desktop'] as const;

/** Sessions one after another. `pilot` is a session already under way. */
export function* lane(o: LaneOptions, pilot?: Pilot): Generator<Built, void> {
  const rng = new Random(`${SEED}/${o.name}`);
  let count = 0;
  let next = pilot ? pilot.now + rng.range(0.4, 1.8) * MINUTE : o.from;
  let turns = rng.int(1, 3);

  for (;;) {
    const start = o.shift(next);
    if (start === undefined) return;
    if (!pilot) {
      pilot = openSession(o, rng, count++, start);
      turns = rng.int(2, 5);
      // Some sessions are opened and left at the gate for a while.
      if (rng.chance(0.15)) pilot.s.slash().wait(rng.int(30, 150));
    } else pilot.s.at(Math.round(start));

    const lost = turn(pilot, rng, o.trouble ?? 1);
    turns--;
    if (turns > 0 && !lost) {
      next = pilot.now + rng.range(0.3, 2.5) * MINUTE;
      yield { family: pilot.family, until: Math.min(next, o.shift(next) ?? next) };
    } else {
      if (!lost) pilot.s.wait(20).exit();
      next = pilot.now + rng.range(0.7, 4) * MINUTE;
      yield { family: pilot.family, until: next };
      pilot = undefined;
    }
  }
}

function openSession(o: LaneOptions, rng: Random, n: number, start: number): Pilot {
  // Each lane keeps to a project or two, as people do.
  const project = PROJECT_LIST[(o.index + (rng.chance(0.3) ? 1 + n : 0)) % PROJECT_LIST.length]!;
  const roll = rng.next();
  const model: ModelSize = roll < 0.18 ? 'heavy' : roll < 0.58 ? 'wide' : roll < 0.88 ? 'narrow' : 'light';
  // A few pick up a long conversation again, which is what runs low on context.
  const long = model !== 'light' && rng.chance(0.2);
  return Pilot.open(
    {
      name: `${o.name}/${n}`,
      project,
      start,
      title: project.titles[(o.index * 5 + n * 3) % project.titles.length]!,
      model,
      mode: rng.chance(0.5) ? 'default' : 'auto',
      entrypoint: rng.pick(ENTRYPOINTS),
      context: long ? rng.int(450_000, 860_000) : rng.int(18_000, 60_000),
    },
    o,
  );
}

/** One turn. Returns true when the session died in the middle and will say no more. */
function turn(p: Pilot, rng: Random, trouble: number): boolean {
  const length = rng.next();
  const minutes = length < 0.3 ? rng.range(0.7, 2) : length < 0.8 ? rng.range(2, 6) : rng.range(6, 14);
  const end = p.now + minutes * MINUTE;
  const middle = p.now + minutes * rng.range(0.3, 0.7) * MINUTE;
  p.prompt();
  p.work(middle);

  const event = rng.next() / trouble;
  if (event < 0.13) hold(p, rng);
  else if (event < 0.15) {
    p.fail(rng.chance(0.5) ? 'server_error' : 'overloaded_error');
    // Someone notices, and asks it to carry on.
    p.s.wait(rng.int(70, 300));
    p.prompt();
  } else if (event < 0.165) {
    p.s.interrupt().wait(rng.int(10, 40));
    p.prompt();
  } else if (event < 0.168) return true;
  if (rng.chance(minutes > 2 ? 0.16 : 0)) p.swarm(smallSwarm(p.project, rng));
  p.work(end);
  p.finish();
  return false;
}

function hold(p: Pilot, rng: Random): void {
  const wait = rng.chance(0.75) ? rng.int(25, 90) : rng.int(90, 260);
  const kind = rng.next();
  if (kind < 0.3) p.question(wait);
  else if (kind < 0.4) p.plan(wait, rng.chance(0.85));
  else if (kind < 0.7) {
    // Only a session that stops to ask can be seen waiting from its silence.
    p.s.setMode('default');
    p.permission(wait + 15, { denied: rng.chance(0.12), runs: rng.int(4, 25) });
  } else p.permission(wait, { hook: true, denied: rng.chance(0.12), runs: rng.int(4, 25) });
}

function smallSwarm(project: DemoProject, rng: Random): Job[] {
  const jobs = project.swarm.jobs;
  const size = Math.min(jobs.length, rng.int(3, 8));
  const first = rng.int(0, jobs.length - 1);
  return Array.from({ length: size }, (_, i) => {
    const [title, area] = jobs[(first + i) % jobs.length]!;
    const roll = rng.next();
    return {
      title,
      area,
      model: roll < 0.25 ? 'light' : roll < 0.75 ? 'narrow' : 'wide',
      agentType: roll < 0.25 ? 'Explore' : 'general-purpose',
      seconds: rng.range(35, 150),
    };
  });
}

// ------------------------------------------------------ the hours before ----

/** How long before launch the day began. */
export const DAY_BEGAN = 7.5 * HOUR;
const LUNCH = [4.4 * HOUR, 3.5 * HOUR] as const;
const LANES_BEFORE = 9;

/**
 * Today up to launch: a steady morning, a quiet lunch, a busier afternoon. The
 * lanes stop one by one shortly before launch, where the opening takes over.
 */
export function earlierToday(launch: number, on: Conditions): Lane[] {
  return Array.from({ length: LANES_BEFORE }, (_, index) => {
    const rng = new Random(`${SEED}/shift/${index}`);
    const morning = index < 5;
    const skipsLunch = index === 1;
    const from = launch - (morning ? DAY_BEGAN - rng.range(0, 40) * MINUTE : LUNCH[1] - rng.range(0, 35) * MINUTE);
    const lunch = launch - LUNCH[0] + rng.range(-12, 6) * MINUTE;
    const back = launch - LUNCH[1] + rng.range(-8, 12) * MINUTE;
    const home = launch - (12 + index * 4) * MINUTE;
    return lane({
      ...on,
      name: `today/${index}`,
      index,
      from,
      shift: (t) => {
        const at = t >= lunch && t < back && !skipsLunch ? back : t;
        return at < home ? at : undefined;
      },
    });
  });
}

/** An earlier weekday, nine to six. Weekends are empty. */
export function earlierDay(midnight: Date): Lane[] {
  const weekday = midnight.getDay();
  if (weekday === 0 || weekday === 6) return [];
  const at = (hour: number) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate(), Math.floor(hour), (hour % 1) * 60).getTime();
  const date = `${midnight.getFullYear()}-${midnight.getMonth() + 1}-${midnight.getDate()}`;
  const rng = new Random(`${SEED}/${date}`);
  const limit = at(14) + rng.range(0, 120) * MINUTE;
  const on: Conditions = {
    weather: new Weather(date, [{ from: limit, to: limit + rng.range(2, 6) * MINUTE }], false),
    pace: () => [6, 26],
  };
  return Array.from({ length: rng.int(4, 6) }, (_, index) => {
    const from = at(9) + rng.range(0, 60) * MINUTE;
    const lunch = at(12) + rng.range(5, 30) * MINUTE;
    const back = at(13) + rng.range(-10, 20) * MINUTE;
    const home = at(17) + rng.range(0, 50) * MINUTE;
    return lane({
      ...on,
      name: `${date}/${index}`,
      index: index + rng.int(0, 5),
      from,
      shift: (t) => {
        const next = t >= lunch && t < back ? back : t;
        return next < home ? next : undefined;
      },
    });
  });
}

/** Every name the demo may show. For tests. */
export function everyTitle(): string[] {
  return [...Object.values(OPENING).map((f) => f.title), ...Object.values(PROJECTS).flatMap((p) => [...p.titles, ...p.swarm.jobs.map((j) => j[0])])];
}
