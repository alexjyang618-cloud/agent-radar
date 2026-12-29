/**
 * The shared event format.
 *
 * Every source (Claude Code session files, Claude Code hooks, the demo day, and
 * later Codex) is translated by its adapter into this one stream. Everything
 * downstream (flight states, the map, the board, replay, export) reads only
 * these events. Nothing downstream knows what a session file looks like.
 *
 * Rules for adapters:
 *  - Events carry only what the map needs. Never prompt text, tool input, tool
 *    output, shell commands, or absolute paths.
 *  - `t` is when the thing happened (epoch ms), taken from the source record,
 *    not from when the adapter read it.
 *  - If the adapter is guessing, it says so with `certainty: 'inferred'`.
 *  - Unknown or malformed input is skipped. An adapter never throws on data.
 */

export type SourceId = 'claude-code' | 'demo';

/** How sure the adapter is. 'observed' means the source recorded it outright. */
export type Certainty = 'observed' | 'inferred';

/**
 * A project, shown as an airport. `key` is an opaque stable id (a hash of the
 * normalised repository root); it is never a path. Worktrees of one repository
 * share a key.
 */
export interface ProjectRef {
  key: string;
  /** Display name: the repository folder name. Hidden in redacted exports. */
  name: string;
}

/** Where an agent is working right now. This is what a plane flies to. */
export type Place =
  /** Inside a project. `area` is the top-level folder; absent for root files. */
  | { kind: 'project'; project: ProjectRef; area?: string; file?: string }
  /** The open web. `host` is a bare hostname, never a full URL. */
  | { kind: 'web'; host?: string }
  /** An MCP server. */
  | { kind: 'mcp'; server: string; tool?: string }
  /** A file on this machine that belongs to no known project. */
  | { kind: 'disk' }
  /** Nowhere in particular: thinking, planning, a shell in the working folder. */
  | { kind: 'here' };

export type HoldReason =
  /** A tool call is waiting for the user's permission. */
  | 'permission'
  /** The agent asked the user a question. */
  | 'question'
  /** The agent is waiting for the user to approve a plan. */
  | 'plan'
  /** Some other wait on the user (an MCP form, a sign-in). */
  | 'input';

export type FaultType = 'rate_limit' | 'overloaded' | 'server' | 'auth' | 'other';

export type LandOutcome =
  /** The turn finished normally. */
  | 'done'
  /** The turn ended in an error. Shown as a diversion. */
  | 'error'
  /** The user stopped it. */
  | 'interrupted';

interface Base {
  /** Epoch milliseconds. */
  t: number;
  /** Stable flight key, opaque to everything but the adapter that made it. */
  flight: string;
  source: SourceId;
}

/**
 * A flight exists. Sent once when a session or subagent is first seen, and
 * again whenever one of these facts changes; later values replace earlier ones.
 * The exception is `project`: a flight's home airport is fixed by its first
 * `open` that is not `provisional`.
 */
export interface OpenEvent extends Base {
  kind: 'open';
  project: ProjectRef;
  /** Flight key of the parent, for a subagent. */
  parent?: string;
  /** Id of the parent's `work` event that launched this subagent. */
  spawnId?: string;
  /** Model id as the source reports it, e.g. "claude-opus-5-6". */
  model?: string;
  /** Subagent type, e.g. "general-purpose". */
  agentType?: string;
  /** How the session was started: "cli", "t3-code", "desktop", "sdk". */
  via?: string;
  /** Short human title of the session or subagent task. Hidden in redacted exports. */
  title?: string;
  /**
   * The source is not sure of the project (a hook only knows the folder the
   * agent is in right now). A later sure `open` replaces the home.
   */
  provisional?: boolean;
}

/** A turn began: someone or something gave the agent work. The flight departs. */
export interface PromptEvent extends Base {
  kind: 'prompt';
  origin: 'human' | 'auto';
}

/** The agent started doing something somewhere. */
export interface WorkEvent extends Base {
  kind: 'work';
  /** Unique per flight. Matches a later `work-end`. */
  id: string;
  /** Short tool name for display: "Read", "Bash", "WebFetch", "notion". */
  tool: string;
  place: Place;
  /** True when this call launches a subagent. */
  spawns?: boolean;
}

export interface WorkEndEvent extends Base {
  kind: 'work-end';
  id: string;
  ok: boolean;
  /** The user or a policy refused the call. Not counted as a failure. */
  denied?: boolean;
}

/** The agent produced output without touching anything. Proof of life only. */
export interface PulseEvent extends Base {
  kind: 'pulse';
}

/** Context window reading, taken from one model response. Counted once per response. */
export interface FuelEvent extends Base {
  kind: 'fuel';
  /** Tokens in the context window after this response. */
  used: number;
  /** Size of the window in tokens. */
  window: number;
  /** True when the window size is assumed from the model name rather than reported. */
  windowGuess: boolean;
}

/**
 * The real size of the context window, when a source reports it. Fuel readings
 * for this flight stop being marked as assumed.
 */
export interface WindowEvent extends Base {
  kind: 'window';
  window: number;
}

/** The context was compacted. Shown as refuelling. */
export interface RefuelEvent extends Base {
  kind: 'refuel';
  before?: number;
  after?: number;
}

/** The agent is waiting on the user. */
export interface HoldEvent extends Base {
  kind: 'hold';
  reason: HoldReason;
  certainty: Certainty;
  /** The `work` id that is blocked, when known. */
  id?: string;
}

/** The wait is over. Also implied by `work-end` for the same id, `prompt`, and `land`. */
export interface ResumeEvent extends Base {
  kind: 'resume';
  id?: string;
}

/** The turn ended. */
export interface LandEvent extends Base {
  kind: 'land';
  outcome: LandOutcome;
  fault?: FaultType;
  /** For 'interrupted': the user's own stop was recorded, not inferred from silence. */
  byUser?: boolean;
}

/** An API-level failure. A `rate_limit` fault starts a ground stop for the whole map. */
export interface FaultEvent extends Base {
  kind: 'fault';
  fault: FaultType;
  /** When the source says the limit resets, if it says. */
  until?: number;
}

/** The session or subagent is over for good. */
export interface CloseEvent extends Base {
  kind: 'close';
}

export type RadarEvent =
  | OpenEvent
  | PromptEvent
  | WorkEvent
  | WorkEndEvent
  | PulseEvent
  | FuelEvent
  | WindowEvent
  | RefuelEvent
  | HoldEvent
  | ResumeEvent
  | LandEvent
  | FaultEvent
  | CloseEvent;

export type RadarEventKind = RadarEvent['kind'];

/** Messages from the engine (main process) to the window. */
export type EngineMessage =
  /** Replace everything. Sent on connect, on mode change, and when a day is loaded. */
  | { type: 'reset'; mode: EngineMode; events: RadarEvent[]; status: EngineStatus }
  /** Append. Events are in time order within a flight. */
  | { type: 'events'; events: RadarEvent[] }
  | { type: 'status'; status: EngineStatus };

export type EngineMode = 'live' | 'demo';

export interface SourceStatus {
  id: SourceId;
  /** 'ok' reading normally; 'empty' nothing to read yet; 'error' cannot read. */
  state: 'ok' | 'empty' | 'error';
  /** Plain sentence for the user when state is not 'ok'. No paths. */
  message?: string;
}

export interface EngineStatus {
  mode: EngineMode;
  sources: SourceStatus[];
  /** Earliest time the loaded events cover. */
  since: number;
  appVersion: string;
  /** True when Claude Code hooks are installed (Precise mode). */
  precise: boolean;
  /** True while history is still being read. An empty sky is not yet "no flights". */
  loading: boolean;
}

/** Requests from the window to the engine. */
export interface EngineApi {
  /** Start receiving messages. The first is always a `reset`. Returns an unsubscribe. */
  subscribe(listener: (message: EngineMessage) => void): () => void;
  setMode(mode: EngineMode): Promise<void>;
  /** Reload with history going back to `since` (epoch ms). Replay uses it to open an earlier day. */
  loadSince(since: number): Promise<void>;
  /** Small persisted preferences (window layout, airport sites). JSON values only. */
  getPref<T>(key: string): Promise<T | undefined>;
  setPref(key: string, value: unknown): Promise<void>;
  /** Save an exported clip. Opens a save dialog. Resolves to the saved file's name, or null if cancelled. */
  saveFile(suggestedName: string, data: Uint8Array): Promise<string | null>;
  /** Precise mode (Claude Code hooks). Never installed automatically. */
  precise: {
    state(): Promise<PreciseState>;
    install(): Promise<PreciseState>;
    uninstall(): Promise<PreciseState>;
  };
}

export interface PreciseState {
  installed: boolean;
  /** Plain sentence describing the last install or uninstall result, or a problem. */
  message?: string;
}
