/**
 * Plays made-up sessions through the real reader as time passes. Lines are
 * handed to `FlightTranslator` only once their moment has come, and hook
 * notices go through `translateHook`, so the demo shows whatever live data
 * would show, mistakes included. The only change is the `source` label.
 */

import type { RadarEvent } from '../../core/events';
import { ProjectBook, flightKey } from '../claude-code/identity';
import { parseLine } from '../claude-code/lines';
import type { SynthLine, SynthSession } from '../claude-code/synth';
import { asString } from '../claude-code/tools';
import { FlightTranslator, cleanTitle, createSharedState } from '../claude-code/translate';
import { translateHook } from '../hooks/translate';
import { PROJECT_LIST } from './cast';
import type { Family, Notice } from './pilot';
import type { Lane } from './traffic';

/** A family is forgotten this long after its last line. The reader has nothing left to say by then. */
const FORGET_MS = 2 * 60_000;

interface LaneState {
  lane: Lane;
  /** Every line before this has been written. */
  builtTo: number;
  reader?: FamilyReader;
  done: boolean;
}

export class Player {
  private readonly book = new ProjectBook();
  private readonly lanes: LaneState[];
  private readonly readers = new Set<FamilyReader>();

  constructor(lanes: readonly Lane[]) {
    this.lanes = lanes.map((lane) => ({ lane, builtTo: Number.NEGATIVE_INFINITY, done: false }));
    // The live reader also learns every project before it translates a line.
    for (const project of PROJECT_LIST) this.book.learn(project.cwd);
  }

  /** Everything that has happened up to `until` and was not returned before. */
  take(until: number): RadarEvent[] {
    for (const state of this.lanes) this.build(state, until);
    const out: RadarEvent[] = [];
    for (const reader of this.readers) {
      reader.read(until, out);
      if (reader.closed && reader.idleSince(until) > FORGET_MS) this.readers.delete(reader);
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /** Have the lane write its sessions a little past `until`. */
  private build(state: LaneState, until: number): void {
    while (!state.done && state.builtTo <= until) {
      const step = state.lane.next();
      if (step.done) {
        state.done = true;
        if (state.reader) state.reader.closed = true;
        state.reader = undefined;
        return;
      }
      const { family, until: builtTo } = step.value;
      state.builtTo = builtTo;
      if (state.reader?.family === family) continue;
      if (state.reader) state.reader.closed = true;
      state.reader = new FamilyReader(family, this.book);
      this.readers.add(state.reader);
    }
  }

  /** What is held in memory, so a test can see that it stays small. */
  size(): { families: number; lines: number } {
    let lines = 0;
    for (const reader of this.readers) for (const s of reader.family.root.family()) lines += s.lines.length;
    return { families: this.readers.size, lines };
  }
}

type Pending = { t: number } & ({ line: SynthLine; from: SynthSession } | { notice: Notice });

class FamilyReader {
  /** No more lines will be written. */
  closed = false;
  private lastT = Number.NEGATIVE_INFINITY;
  private readonly shared: ReturnType<typeof createSharedState>;
  private readonly translators = new Map<SynthSession, FlightTranslator>();
  private out: RadarEvent[] = [];

  constructor(
    readonly family: Family,
    private readonly book: ProjectBook,
  ) {
    this.shared = createSharedState(book);
  }

  idleSince(now: number): number {
    return this.family.notices.length > 0 || this.family.root.family().some((s) => s.lines.length > 0) ? 0 : now - this.lastT;
  }

  read(until: number, out: RadarEvent[]): void {
    this.out = out;
    const due: Pending[] = [];
    // Parents come first, so on a tie a launch is read before the subagent's first line.
    for (const session of this.family.root.family()) {
      const lines = session.lines;
      let n = 0;
      while (n < lines.length && lines[n]!.t <= until) due.push({ t: lines[n]!.t, line: lines[n++]!, from: session });
      // Read lines are let go. A session can run for hours.
      if (n > 0) lines.splice(0, n);
    }
    const later: Notice[] = [];
    for (const notice of this.family.notices) {
      if (notice.t <= until) due.push({ t: notice.t, notice });
      else later.push(notice);
    }
    this.family.notices = later;

    due.sort((a, b) => a.t - b.t);
    for (const item of due) {
      this.lastT = item.t;
      if ('notice' in item) this.hook(item.notice);
      else {
        const o = parseLine(Buffer.from(JSON.stringify(item.line.data)));
        if (o) this.translatorFor(item.from).line(o);
      }
    }
    for (const translator of this.translators.values()) translator.advance(until);
  }

  private emit = (event: RadarEvent): void => {
    this.out.push({ ...event, source: 'demo' });
  };

  private hook({ t, payload }: Notice): void {
    const events = translateHook(payload, t, { flightKey, projectFromCwd: (cwd) => this.book.project(cwd) });
    events.forEach(this.emit);
  }

  private translatorFor(s: SynthSession): FlightTranslator {
    let translator = this.translators.get(s);
    if (!translator) {
      const spawnId = asString(s.meta?.['toolUseId']);
      translator = new FlightTranslator(
        s.flight,
        s.sessionId,
        this.shared,
        this.emit,
        s.agentId
          ? {
              agentId: s.agentId,
              parent: (spawnId && this.shared.spawnOwner.get(spawnId)) || s.sessionId,
              spawnId,
              agentType: cleanTitle(s.meta?.['agentType']),
              title: cleanTitle(s.meta?.['description']),
              model: asString(s.meta?.['model']),
            }
          : undefined,
      );
      this.translators.set(s, translator);
    }
    return translator;
  }
}
