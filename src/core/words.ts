/**
 * Every word the app says about a flight comes from here, so the map, the
 * board, the strips and the detail panel always agree. Plain and short.
 */

import type { FaultType, Place } from './events';
import type { Airport, FlightView } from './world';

/** One or two words, upper case, for the board and data blocks. */
export function statusWord(v: FlightView): string {
  switch (v.status) {
    case 'holding':
      return 'HOLDING';
    case 'diverted':
      return 'DIVERTED';
    case 'lost':
      return 'NO CONTACT';
    case 'airborne':
      return 'EN ROUTE';
    case 'parked':
      if (v.neverDeparted) return 'AT GATE';
      if (v.returned) return 'RETURNED';
      if (v.outcome === 'interrupted') return 'STOPPED';
      return 'LANDED';
  }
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
      if (v.outcome === 'interrupted') return 'Stopped by you';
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

/** Fuel as a percentage, with `~` when the window size is assumed. */
export function fuelText(fuel: FlightView['fuel']): string {
  if (!fuel) return '--';
  const pct = Math.round(fuel.remaining * 100);
  return `${fuel.windowGuess ? '~' : ''}${pct}%`;
}
