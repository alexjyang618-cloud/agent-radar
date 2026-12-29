/**
 * Every word the app says about a flight comes from here, so the map, the
 * board, the strips and the detail panel always agree. Plain and short.
 */

import type { FaultType, HoldReason, Place } from './events';
import type { Airport, FlightView, WorldView } from './world';

/**
 * One or two words, upper case, for the board, strips and data blocks.
 * A guess carries its own mark: a leading `~`. Nothing else adds one.
 */
export function statusWord(v: FlightView): string {
  switch (v.status) {
    case 'holding':
      return v.hold?.certainty === 'inferred' ? '~HOLDING' : 'HOLDING';
    case 'diverted':
      return 'DIVERTED';
    case 'lost':
      return '~NO CONTACT';
    case 'airborne':
      // Caught by a rate limit: neither working nor waiting on the user. Not
      // "held", which reads too much like a hold that needs an answer.
      return v.groundStopped ? 'RATE LIMIT' : 'EN ROUTE';
    case 'parked':
      if (v.neverDeparted) return 'AT GATE';
      if (v.returned) return 'RETURNED';
      if (v.outcome === 'interrupted') return 'STOPPED';
      return 'LANDED';
  }
}

/**
 * The moment a flight's "for" clock counts from. For most states that is when
 * the state began. For lost contact it is when the flight was last heard,
 * which is the fact; the moment we gave up on it is our own threshold.
 */
export function stateSince(v: FlightView): number {
  return v.status === 'lost' ? v.contactAt : v.statusSince;
}

const FAULT: Record<FaultType, string> = {
  rate_limit: 'Stopped by a rate limit',
  overloaded: 'The API was overloaded',
  server: 'Ended in a server error',
  auth: 'Sign-in failed',
  other: 'Ended in an error',
};

const TOOL_VERB: Record<string, string> = {
  Read: 'Reading',
  Edit: 'Editing',
  MultiEdit: 'Editing',
  Write: 'Writing',
  NotebookEdit: 'Editing',
  Grep: 'Searching',
  Glob: 'Searching',
  Bash: 'Running a command',
  PowerShell: 'Running a command',
  WebFetch: 'Reading the web',
  WebSearch: 'Searching the web',
  Agent: 'Launching a subagent',
  Task: 'Launching a subagent',
  Skill: 'Using a skill',
};

/** What a tool is doing, as a short phrase. Unknown tools are named as they are. */
export function toolPhrase(tool: string): string {
  return TOOL_VERB[tool] ?? `Using ${tool}`;
}

const TOOL_NOUN: Record<string, string> = {
  Read: 'A file to read',
  Edit: 'An edit to a file',
  MultiEdit: 'An edit to a file',
  Write: 'A file to write',
  NotebookEdit: 'An edit to a notebook',
  Grep: 'A search',
  Glob: 'A search',
  Bash: 'A command',
  PowerShell: 'A command',
  WebFetch: 'A web page to read',
  WebSearch: 'A web search',
  Agent: 'A subagent',
  Task: 'A subagent',
  Skill: 'A skill',
};

/** What a tool call is, as a thing, for one that has not started. */
export function toolNoun(tool: string): string {
  return TOOL_NOUN[tool] ?? `A call to ${tool}`;
}

/** A plain sentence saying what the flight is doing. No full stop. */
export function statusSentence(v: FlightView): string {
  switch (v.status) {
    case 'holding': {
      const likely = v.hold?.certainty === 'inferred';
      switch (v.hold?.reason) {
        case 'permission':
          return likely ? 'Likely waiting for permission' : 'Waiting for permission';
        case 'question':
          return 'Waiting for your answer';
        case 'plan':
          return 'Waiting for you to approve the plan';
        default:
          return likely ? 'Likely waiting on you' : 'Waiting on you';
      }
    }
    case 'diverted':
      return FAULT[v.fault ?? 'other'];
    case 'lost':
      return 'Gone quiet. It may have stopped';
    case 'airborne': {
      if (v.groundStopped) return 'Held by the rate limit';
      const current = v.running[v.running.length - 1];
      if (current) return toolPhrase(current.tool);
      if (v.activeChildren > 0) return v.activeChildren === 1 ? 'Waiting on 1 subagent' : `Waiting on ${v.activeChildren} subagents`;
      return 'Thinking';
    }
    case 'parked':
      if (v.neverDeparted) return 'Not started';
      if (v.returned) return 'Back with its parent';
      // Only say who stopped it when that was recorded. Otherwise it just stopped.
      if (v.outcome === 'interrupted') return v.stoppedByUser ? 'Stopped by you' : 'Stopped before it finished';
      return 'Finished. Ready for the next prompt';
  }
}

export interface PlaceWords {
  /** Airport code, e.g. "AGR". */
  code: string;
  /** Waypoint or detail after the code, e.g. "src". May be empty. */
  detail: string;
}

/**
 * Where a place is, in chart terms. `airports` is the current list from the
 * world; `home` is the flight's own airport id, used for the 'here' place.
 */
export function placeWords(place: Place, airports: readonly Airport[], home: string): PlaceWords {
  const find = (id: string) => airports.find((a) => a.id === id);
  switch (place.kind) {
    case 'project':
      return { code: find(`project:${place.project.key}`)?.code ?? '---', detail: place.area ?? '' };
    case 'web':
      return { code: find('web')?.code ?? 'WEB', detail: place.host ?? '' };
    case 'mcp':
      return { code: find(`mcp:${place.server}`)?.code ?? '---', detail: place.tool ?? '' };
    case 'disk':
      return { code: find('disk')?.code ?? 'DSK', detail: '' };
    case 'here':
      return { code: find(home)?.code ?? '---', detail: '' };
  }
}

const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** Local 24-hour time, "14:02". */
export function clockTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local 24-hour time with seconds, "14:02:37". */
export function clockTimeSeconds(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Elapsed time as a fact: "42s", "4m 12s", "1h 04m". */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${pad(total % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

/** A context window size: "200k", "1M". */
export function windowSize(tokens: number): string {
  const short = (n: number) => String(Math.round(n * 10) / 10);
  return tokens >= 1_000_000 ? `${short(tokens / 1_000_000)}M` : `${short(tokens / 1000)}k`;
}

/** Fuel as a percentage, with `~` when the window size is assumed. */
export function fuelText(fuel: FlightView['fuel']): string {
  if (!fuel) return '--';
  const pct = Math.round(fuel.remaining * 100);
  return `${fuel.windowGuess ? '~' : ''}${pct}%`;
}

/** Time in a state for the board and the strips, to the minute, in the same form as `elapsed`: "<1m", "4m", "1h 04m". */
export function elapsedShort(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

const HOLD_REMARK: Record<HoldReason, string> = {
  permission: 'PERMISSION',
  question: 'QUESTION',
  plan: 'PLAN',
  input: 'YOUR INPUT',
};

const FAULT_REMARK: Record<FaultType, string> = {
  rate_limit: 'RATE LIMIT',
  overloaded: 'OVERLOADED',
  server: 'SERVER ERROR',
  auth: 'SIGN-IN FAILED',
  other: 'ERROR',
};

/** The board's remarks column: why a flight is held or failed, or what is unusual. Often empty. */
export function remarkWord(v: FlightView): string {
  switch (v.status) {
    case 'holding': {
      const reason = HOLD_REMARK[v.hold?.reason ?? 'input'];
      return v.hold?.certainty === 'inferred' ? `LIKELY ${reason}` : reason;
    }
    case 'diverted':
      return FAULT_REMARK[v.fault ?? 'other'];
    case 'lost':
      return 'LIKELY STOPPED';
    case 'airborne':
      if (v.refuelling) return 'REFUEL';
      if (v.turbulence) return 'TURB';
      return '';
    case 'parked':
      return '';
  }
}

/**
 * A sentence for a flight that is up but not flying normally, or null. No full
 * stop. A ground stop is not here: it is said once for everyone.
 */
export function troubleSentence(v: FlightView): string | null {
  if (v.status !== 'airborne' && v.status !== 'holding') return null;
  if (v.refuelling) return 'Refuelling: context was compacted';
  if (v.turbulence) return 'Turbulence: several tool calls failed';
  return null;
}

/** Why a state is a guess, in plain words, or null when it was observed. */
export function guessSentence(v: FlightView): string | null {
  if (v.status === 'holding' && v.hold?.certainty === 'inferred') {
    return 'This is a guess. A tool call was requested and has not started, which usually means it is waiting on you.';
  }
  if (v.status === 'lost') {
    return `This is a guess. Nothing has been heard since ${clockTime(stateSince(v))}. It may have stopped, or it may be on a long task.`;
  }
  return null;
}

/** What a ground stop is and when it ends. */
export function groundStopSentence(stop: NonNullable<WorldView['groundStop']>): string {
  const start = `Rate limit hit at ${clockTime(stop.since)}.`;
  if (stop.until !== undefined) {
    return `${start} ${stop.certainty === 'inferred' ? 'Likely resets' : 'Resets'} at ${clockTime(stop.until)}.`;
  }
  return `${start} Likely still on. No reset time was given.`;
}

const VIA: Record<string, string> = {
  cli: 'Command line',
  't3-code': 'T3 Code',
  desktop: 'Desktop app',
  sdk: 'SDK',
};

/** How the session was started. Unknown values are shown as they are. */
export function viaLabel(via: string): string {
  return VIA[via] ?? via;
}
