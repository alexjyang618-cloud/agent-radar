/** What to say when there is nothing to show, or when part of the picture is missing. */

import type { EngineStatus } from '../../core/events';
import { clockTime } from '../../core/words';

interface Situation {
  connected: boolean;
  status: EngineStatus | null;
  isLive(): boolean;
}

export interface Quiet {
  /** For the board's Flight column, ten characters at most. */
  flaps: string;
  /** What to add beside the flaps. */
  note: string;
  /** The whole thing as one line, where there are no flaps. */
  sentence: string;
}

/** A source that cannot be read, in its own words, or null when all is well. */
export function sourceTrouble(s: Situation): string | null {
  const broken = s.status?.sources.find((x) => x.state === 'error');
  return broken ? (broken.message ?? 'Session files cannot be read.') : null;
}

/** Why there are no flights. Only meaningful when there are none. */
export function quietReason(s: Situation, t: number): Quiet {
  if (!s.connected || s.status?.loading) {
    return { flaps: 'CONNECTING', note: 'Reading session files.', sentence: 'Connecting. Reading session files.' };
  }
  const trouble = sourceTrouble(s);
  if (trouble) return { flaps: 'NO SIGNAL', note: trouble, sentence: trouble };
  if (!s.isLive()) {
    return { flaps: 'NO FLIGHTS', note: `Nothing was running at ${clockTime(t)}.`, sentence: `No flights at ${clockTime(t)}.` };
  }
  // The reader says so when Claude Code has never run here; otherwise the plain case.
  const idle = s.status?.sources.find((x) => x.state === 'empty' && x.message)?.message;
  const note = idle ?? 'Agents appear here when Claude Code is running.';
  return { flaps: 'NO FLIGHTS', note, sentence: `No flights. ${note}` };
}
