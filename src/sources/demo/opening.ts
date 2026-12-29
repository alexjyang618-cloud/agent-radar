/**
 * The first minutes after launch, scripted, because that is when people look.
 * Times are seconds from launch; negative ones are already in the past.
 *
 *   before   a dozen flights up, one holding (likely), one quiet for minutes,
 *            one at the gate, some out over the water
 *   +10      the lead launches 26 subagents in 12 seconds
 *   +55      one of them starts to fail calls: turbulence
 *   +30      a flight lands normally
 *   +50      a subagent asks for permission (a hook says so, so it is certain)
 *   +54      a question for the user on another project
 *   +57      the first hold is answered, so something is always amber until here
 *   +80      the long flight, nearly out of context, is compacted
 *   +90      a flight ends in a server error
 *   +95      six more subagents leave from another project
 *   +120     the last of the 26 are home, and soon after the lead lands
 *   +150     a rate limit stops everything for 50 seconds
 *   +225     a plan to approve
 *
 * Afterwards most of these sessions carry on as ordinary lanes, so nothing
 * jumps when the script runs out.
 */

import { BIG_SWARM, OPENING, PROJECTS, QUERY_JOBS } from './cast';
import { Pilot, type Conditions, type Job } from './pilot';
import { lane, type Built, type Lane } from './traffic';

const SECOND = 1000;

export const RATE_LIMIT = { from: 150, to: 200 } as const;

/** Trouble in the swarm, by position in the list. */
const TURBULENT = 6;
const ASKS = 13;

export function opening(launch: number, on: Conditions): Lane[] {
  const at = (seconds: number) => launch + seconds * SECOND;
  const open = (id: keyof typeof OPENING, start: number, more: { mode?: 'default'; entrypoint?: 't3-code' | 'claude-desktop'; context?: number } = {}) => {
    const { project, title, model } = OPENING[id];
    return Pilot.open({ name: `opening/${id}`, project: PROJECTS[project], title, model, start: at(start), ...more }, on);
  };

  let index = 0;
  /** Play a script, then carry on as an ordinary lane unless it `leaves`. */
  function* scene(script: () => Pilot, leaves = false): Generator<Built, void> {
    const mine = index++;
    const pilot = script();
    yield { family: pilot.family, until: pilot.now };
    if (!leaves) yield* lane({ ...on, name: `after/${mine}`, index: mine, from: pilot.now, shift: (t) => t }, pilot);
  }

  return [
    scene(() => {
      const p = open('held', -19 * 60, { mode: 'default' });
      p.prompt();
      p.work(at(-100));
      p.s.at(at(-96));
      p.permission(152, { runs: 14 });
      p.work(at(265));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('lead', -6 * 60, { context: 64_000 });
      p.prompt();
      p.work(at(-8));
      p.look();
      p.s.at(at(9));
      p.swarm(bigSwarm(), 0.46);
      p.change();
      p.change();
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('question', -14 * 60, { entrypoint: 't3-code', context: 120_000 });
      p.prompt();
      p.work(at(28));
      p.s.at(at(53));
      p.question(74);
      p.work(at(330));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('queries', -9 * 60, { entrypoint: 'claude-desktop', context: 210_000 });
      p.prompt();
      p.work(at(-40));
      p.swarm(QUERY_JOBS.map(([title, area], i): Job => ({ title, area, model: i === 0 ? 'narrow' : 'light', seconds: 75 + i * 22 })));
      p.mcp(3);
      p.work(at(84));
      // Still out when the rate limit hits, so it stops more than single flights.
      p.swarm(routeSwarm());
      p.work(at(300));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('lookup', -3 * 60);
      p.prompt();
      p.work(at(58));
      p.finish();
      return p;
    }, true),

    scene(() => {
      const p = open('diverted', -11 * 60, { context: 90_000 });
      p.prompt();
      p.work(at(50));
      p.s.at(at(90));
      p.fail();
      // It stays down until after the rate limit, then someone tries again.
      p.s.at(at(400));
      p.prompt();
      p.work(at(560));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('tanker', -52 * 60, { entrypoint: 't3-code', context: 280_000 });
      p.prompt();
      p.work(at(-20));
      p.work(at(40), 'jobs');
      p.s.at(at(48));
      p.refuel();
      p.work(at(420));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('lands', -8 * 60);
      p.prompt();
      p.work(at(24));
      p.finish();
      p.s.at(at(250));
      p.prompt();
      p.work(at(420));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('lost', -16 * 60);
      p.prompt();
      p.work(at(-9 * 60));
      return p;
    }, true),

    scene(() => {
      const p = open('gate', -4 * 60, { entrypoint: 'claude-desktop' });
      p.s.slash();
      p.family.notices.push({
        t: p.now + 500,
        payload: { hook_event_name: 'SessionStart', session_id: p.s.sessionId, cwd: p.project.cwd, model: 'claude-opus-5-6' },
      });
      p.s.at(at(104));
      p.prompt();
      p.work(at(214));
      p.s.at(at(222));
      p.plan(66);
      p.work(at(480));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('reader', -13 * 60);
      p.prompt();
      p.work(at(-26));
      p.readWeb(at(24));
      p.work(at(300));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('picker', -24 * 60, { entrypoint: 't3-code', context: 300_000 });
      p.prompt();
      p.work(at(-18));
      p.mcp(5);
      p.work(at(270));
      p.finish();
      return p;
    }),

    scene(() => {
      const p = open('menus', -5 * 60);
      p.prompt();
      p.work(at(-15));
      p.web(4);
      p.work(at(290));
      p.finish();
      return p;
    }),
  ];
}

function routeSwarm(): Job[] {
  return PROJECTS.api.swarm.jobs.map(([title, area], i): Job => ({ title, area, model: i % 3 === 2 ? 'light' : 'narrow', seconds: 78 + i * 13 }));
}

function bigSwarm(): Job[] {
  const count = BIG_SWARM.length;
  return BIG_SWARM.map(([title, area, model], i): Job => {
    // Spread evenly over 42 to 95 seconds, out of order, so they come home in ones and twos.
    const job: Job = { title, area, model, seconds: 42 + (53 * ((i * 7) % count)) / count };
    if (area === 'web' || model === 'light') job.agentType = 'Explore';
    if (i === TURBULENT) {
      job.seconds = 84;
      job.special = (p, until) => {
        p.look();
        for (let n = 0; n < 4; n++) {
          p.check(p.now + 9 * SECOND, { ok: false });
          if (n % 2 === 1) p.change();
        }
        p.work(until, area);
      };
    }
    if (i === ASKS) {
      job.seconds = 92;
      job.special = (p, until) => {
        p.work(p.now + 24 * SECOND, area);
        p.permission(32, { hook: true });
        p.work(until, area);
      };
    }
    return job;
  });
}
