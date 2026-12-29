import { Random } from './random';

export interface Stop {
  from: number;
  to: number;
}

const MINUTE = 60_000;

/**
 * When the made-up rate limit is on. A real limit stops every session at once,
 * and the first response after it ends the ground stop, so all pilots share
 * this one timetable and none of them gets a response inside a stop.
 */
export class Weather {
  private readonly rng: Random;

  /** With `endless`, a new stop follows the last one every 20 to 30 minutes. */
  constructor(
    seed: string,
    private readonly stops: Stop[],
    private readonly endless: boolean,
  ) {
    this.rng = new Random(`${seed}/weather`);
  }

  /** The stop in force at `t`, if any. */
  stopAt(t: number): Stop | undefined {
    while (this.endless && this.stops[this.stops.length - 1]!.to <= t) {
      const from = this.stops[this.stops.length - 1]!.to + this.rng.range(20, 28) * MINUTE;
      this.stops.push({ from, to: from + this.rng.range(0.7, 2) * MINUTE });
    }
    for (let i = this.stops.length - 1; i >= 0; i--) {
      const stop = this.stops[i]!;
      if (t >= stop.to) return undefined;
      if (t >= stop.from) return stop;
    }
    return undefined;
  }
}
