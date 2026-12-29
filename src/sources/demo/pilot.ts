/**
 * Flies one made-up session: what a coding agent does all day, written through
 * `SynthSession` as the lines Claude Code would have saved. A pilot has habits.
 * It stays in one folder for a while, reads before it edits, runs the tests,
 * and now and then looks something up.
 */

import { SynthSession, type CallOptions, type SynthOptions } from '../claude-code/synth';
import { MODEL, type DemoProject, type ModelSize } from './cast';
import { Random } from './random';
import type { Weather } from './weather';

/** A hook notice Claude Code would have sent, for the waits only hooks report. */
export interface Notice {
  t: number;
  payload: Record<string, unknown>;
}

/** One session, its subagents, and the notices about them. Read as one unit. */
export interface Family {
  root: SynthSession;
  notices: Notice[];
}

export interface Conditions {
  weather: Weather;
  /** Shortest and longest pause between calls, in seconds, at a moment. */
  pace(t: number): readonly [number, number];
}

export interface PilotOptions {
  name: string;
  project: DemoProject;
  start: number;
  title: string;
  model: ModelSize;
  mode?: SynthOptions['mode'];
  entrypoint?: SynthOptions['entrypoint'];
  context?: number;
}

export interface Job {
  title: string;
  area: string;
  model?: ModelSize;
  agentType?: string;
  /** How long it works, in seconds. */
  seconds: number;
  /** Something other than ordinary work. */
  special?: (pilot: Pilot, until: number) => void;
}

const SECOND = 1000;
/** Compaction starts when this much of the window is in use. */
const FULL = 0.955;

export class Pilot {
  private focus: string;
  private swarms = 0;
  private readonly window: number;

  private constructor(
    readonly s: SynthSession,
    readonly family: Family,
    readonly project: DemoProject,
    readonly size: ModelSize,
    readonly rng: Random,
    private readonly on: Conditions,
    area?: string,
  ) {
    this.window = size === 'light' ? 200_000 : 1_000_000;
    this.focus = area ?? Object.keys(project.areas)[0]!;
  }

  static open(o: PilotOptions, on: Conditions): Pilot {
    const s = new SynthSession({
      name: `demo/${o.name}`,
      start: Math.round(o.start),
      cwd: o.project.cwd,
      model: MODEL[o.model],
      mode: o.mode ?? 'auto',
      entrypoint: o.entrypoint ?? 'cli',
      context: o.context ?? 22_000,
    });
    s.title(o.title);
    return new Pilot(s, { root: s, notices: [] }, o.project, o.model, new Random(o.name), on);
  }

  get now(): number {
    return this.s.now;
  }

  // ------------------------------------------------------------- one call ----

  /** Before every response: sit out a rate limit, and compact when nearly full. */
  private ready(): void {
    if (this.s.contextTokens > this.window * FULL) this.refuel();
    // The first line of a response lands 0.4 seconds after it is asked for.
    const stop = this.on.weather.stopAt(this.now + 400);
    if (!stop) return;
    this.s.at(stop.from);
    // Claude Code retries by itself, a little slower each time.
    let pause = 6;
    for (let attempt = 1; ; attempt++) {
      this.s.apiRetry(429, attempt);
      const next = this.now + pause * this.rng.range(0.8, 1.2) * SECOND;
      if (next >= stop.to - SECOND) break;
      this.s.at(Math.round(next));
      pause = Math.min(45, pause * 1.7);
    }
    this.s.at(Math.round(stop.to + this.rng.range(0.1, 7) * SECOND));
  }

  private pause(): void {
    const [a, b] = this.on.pace(this.now);
    this.s.wait(Math.round(this.rng.range(a, b) * 10) / 10);
  }

  private took(from: number, to: number): number {
    return Math.round(this.rng.range(from, to) * 10) / 10;
  }

  private step(act: (s: SynthSession) => void): void {
    this.ready();
    act(this.s);
    this.pause();
  }

  private tokens(from: number, to: number): number {
    return Math.round(this.rng.range(from, to) * (this.size === 'light' ? 0.4 : 1));
  }

  private filePath(): string {
    return `${this.focus}/${this.rng.pick(this.project.areas[this.focus]!)}`;
  }

  // --------------------------------------------------------------- habits ----

  private wander(): void {
    const areas = Object.keys(this.project.areas);
    // The first two folders are where most of the work is.
    this.focus = this.rng.chance(0.55) ? areas[this.rng.int(0, 1)]! : this.rng.pick(areas);
  }

  look(): void {
    if (this.rng.chance(0.5)) this.step((s) => s.grep('made up', this.focus, { tokens: this.tokens(400, 2500) }));
    for (let n = this.rng.int(2, 4); n > 0; n--) {
      this.step((s) => s.read(this.filePath(), { seconds: this.took(0.1, 0.5), ok: this.rng.chance(0.98), tokens: this.tokens(700, 5000) }));
    }
  }

  change(): void {
    const file = this.filePath();
    this.step((s) => s.read(file, { tokens: this.tokens(700, 4000) }));
    for (let n = this.rng.int(1, 3); n > 0; n--) {
      this.step((s) => s.edit(file, { seconds: this.took(0.2, 0.9), ok: this.rng.chance(0.97), tokens: this.tokens(500, 2200) }));
    }
  }

  check(until = Infinity, options: CallOptions = {}): void {
    const { command, seconds } = this.project.check;
    const room = Math.max(3, (until - this.now) / SECOND - 1);
    this.step((s) =>
      s.bash(command, {
        seconds: Math.round(Math.min(room, this.took(...seconds)) * 10) / 10,
        ok: this.rng.chance(0.86),
        tokens: this.tokens(900, 5000),
        ...options,
      }),
    );
  }

  web(fetches = this.rng.int(2, 4)): void {
    this.step((s) => s.search('made up', { seconds: this.took(1.5, 4), tokens: this.tokens(1500, 4000) }));
    for (; fetches > 0; fetches--) {
      const host = this.rng.pick(this.project.hosts);
      this.step((s) => s.fetch(`https://${host}/made-up`, { seconds: this.took(3, 9), ok: this.rng.chance(0.95), tokens: this.tokens(1500, 7000) }));
    }
  }

  mcp(calls = this.rng.int(2, 4)): void {
    const [server, tool] = this.rng.pick(this.project.servers);
    for (; calls > 0; calls--) {
      this.step((s) => s.mcp(server, tool, { seconds: this.took(1.5, 6), tokens: this.tokens(700, 4000) }));
    }
  }

  ponder(): void {
    this.ready();
    this.s.think().wait(this.took(3, 10));
  }

  /** Ordinary work until about `until`. It stops between habits, never mid-call. */
  work(until: number, home?: string): void {
    while (this.now < until) {
      if (home) this.focus = home;
      else if (this.rng.chance(0.3)) this.wander();
      const roll = this.rng.next();
      if (roll < 0.36) this.look();
      else if (roll < 0.7) this.change();
      else if (roll < 0.82) this.check(until);
      else if (roll < 0.89) this.web();
      else if (roll < 0.95) this.mcp();
      else this.ponder();
    }
  }

  /** Reading the web until about `until`. */
  readWeb(until: number): void {
    while (this.now < until) this.web(this.rng.int(3, 5));
  }

  // ---------------------------------------------------------------- turns ----

  prompt(): void {
    this.s.prompt();
  }

  /** Closing message. The turn is over. */
  finish(): void {
    this.ready();
    this.s.end();
  }

  refuel(): void {
    this.s.wait(this.took(18, 35)).compact(Math.round(this.window * this.rng.range(0.04, 0.09)));
  }

  /** The API fails and takes the turn down with it. */
  fail(error: 'server_error' | 'overloaded_error' = 'server_error'): void {
    this.s.apiError(error);
  }

  // ---------------------------------------------------------------- waits ----

  /**
   * A command that needs permission. The session file never says so. With
   * `hook`, Claude Code's own notice does; without it, the reader has to work
   * it out from the silence, and says "likely".
   */
  permission(wait: number, { hook = false, denied = false, runs = 6 } = {}): void {
    this.ready();
    if (hook) {
      this.family.notices.push({
        t: this.now + 1100,
        payload: {
          hook_event_name: 'PermissionRequest',
          session_id: this.s.sessionId,
          ...(this.s.agentId ? { agent_id: this.s.agentId, agent_type: this.s.meta?.['agentType'] } : {}),
          cwd: this.project.cwd,
          tool_name: 'Bash',
        },
      });
    }
    this.s.bash(this.project.risky, { waitForUser: wait, seconds: runs, ...(denied ? { denied: 'user' as const } : {}) });
    this.pause();
  }

  question(wait: number): void {
    this.step((s) => s.ask(wait));
  }

  plan(wait: number, approved = true): void {
    this.step((s) => s.plan(wait, approved));
  }

  // --------------------------------------------------------------- swarms ----

  /** Launch subagents, let each do its job, and wait for the last one. */
  swarm(jobs: readonly Job[], gapSeconds = 0.6): void {
    this.ready();
    this.swarms++;
    const kids = this.s.subagents(
      jobs.map((job) => ({
        description: job.title,
        agentType: job.agentType ?? 'general-purpose',
        model: MODEL[job.model ?? this.size],
      })),
      gapSeconds,
    );
    kids.forEach((kid, i) => {
      const job = jobs[i]!;
      const size = job.model ?? this.size;
      const area = job.area === 'web' ? undefined : job.area;
      const pilot = new Pilot(kid, this.family, this.project, size, new Random(`${this.rng.name}/${this.swarms}/${i}`), this.on, area);
      const until = kid.now + job.seconds * SECOND;
      if (job.special) job.special(pilot, until);
      else if (area) pilot.work(until, area);
      else pilot.readWeb(until);
      pilot.finish();
    });
    this.s.collect();
    this.pause();
  }
}
