/**
 * Turns the lines of one session file into RadarEvents.
 *
 * One `FlightTranslator` per file. It is fed parsed lines in file order and
 * never looks at a clock: `advance(t)` says how far time has got, and history
 * and live reading both drive it with that, so they reach the same events.
 *
 * docs/claude-code-format.md describes the lines and which facts are verified.
 */

import type { FaultType, HoldReason, LandOutcome, OpenEvent, RadarEvent } from '../../core/events';
import type { ProjectBook } from './identity';
import { asObject, asString, isMcp, readToolCall, silenceMeansWaiting, type JsonObject } from './tools';

const SOURCE = 'claude-code' as const;

export const RULES = {
  /**
   * A gated call that has neither started nor finished for this long is
   * probably waiting for permission. In measured sessions that did not ask,
   * the longest unexplained delay was 17.6 seconds.
   */
  likelyWaitMs: 20_000,
  /** Lines reach the file a little after their timestamps. Wait this much more. */
  lagGraceMs: 1_500,
  /** A human answer faster than this is not worth showing as a wait. */
  minWaitMs: 1_000,
  /** Its text may still be streaming when a response ends on a thinking line. */
  thinkingEndMs: 60_000,
  /** A wait this old belongs to a session that was killed, not to the user. */
  abandonedMs: 12 * 60 * 60_000,
  titleChars: 80,
} as const;

/** What the files of one Claude Code folder need to know about each other. */
export interface SharedState {
  book: ProjectBook;
  /** Line uuids already used. Forked and resumed sessions copy old lines. */
  seenLines: Set<string>;
  /** Working folder each flight started in. */
  homes: Map<string, string>;
  /** Agent call id -> the flight that made it. */
  spawnOwner: Map<string, string>;
  /** Agent call id -> when it returned a finished subagent. */
  spawnDone: Map<string, { t: number; outcome: LandOutcome }>;
  /** Agent id -> the call that launched it. */
  agentSpawn: Map<string, string>;
  /** Agent id -> when the parent stopped it. */
  agentStopped: Map<string, number>;
  /** Sessions whose process has exited. Their subagents ended with it. */
  exited: Set<string>;
}

export function createSharedState(book: ProjectBook): SharedState {
  return {
    book,
    seenLines: new Set(),
    homes: new Map(),
    spawnOwner: new Map(),
    spawnDone: new Map(),
    agentSpawn: new Map(),
    agentStopped: new Map(),
    exited: new Set(),
  };
}

export interface SubagentFacts {
  agentId: string;
  parent: string;
  spawnId?: string;
  agentType?: string;
  title?: string;
  model?: string;
}

interface OpenCall {
  id: string;
  name: string;
  t: number;
  /** When every call issued before this one had finished. */
  free: number;
  /** The newest result before this call was seen. */
  earlierEnd: number;
  gated: boolean;
  startedAt?: number;
  holdAt?: number;
  /** Set for questions and plans, which are waits from the first moment. */
  asks: boolean;
}

/** An event without the fields every event shares. */
type Draft<T = RadarEvent> = T extends RadarEvent ? Omit<T, 'flight' | 'source'> : never;

const TURN_ENDS = new Set(['end_turn', 'stop_sequence', 'refusal', 'max_tokens']);
/** The first version measured to write `call-started`. */
const STARTS_SINCE = [2, 1, 352] as const;

export class FlightTranslator {
  /** Time of the newest line seen. */
  lastT = 0;
  inTurn = false;
  private opened = false;
  private openKey = '';
  private cwd = '';
  private facts: Pick<OpenEvent, 'project' | 'model' | 'via' | 'title'> | undefined;
  private aiTitle: string | undefined;
  private customTitle: string | undefined;
  private mode: string | undefined;
  private writesStarts = false;
  private readonly toolsSeenStarting = new Set<string>();
  /** Calls without a result yet, in the order they were issued. */
  private readonly calls = new Map<string, OpenCall>();
  private lastEnd = 0;
  private readonly knownCalls = new Set<string>();
  private readonly countedMessages = new Set<string>();
  private landedMessage: string | undefined;
  private pendingEnd: number | undefined;

  constructor(
    readonly flight: string,
    private readonly sessionId: string,
    private readonly shared: SharedState,
    private readonly emit: (event: RadarEvent) => void,
    private sub?: SubagentFacts,
  ) {}

  get isOpen(): boolean {
    return this.opened;
  }

  get hasOpenCalls(): boolean {
    return this.calls.size > 0;
  }

  /** The meta file was read or changed. */
  setSubagent(facts: SubagentFacts): void {
    this.sub = facts;
    if (this.opened) this.sendOpen(this.lastT);
  }

  // ----------------------------------------------------------------- lines ----

  line(o: JsonObject): void {
    switch (o['type']) {
      case 'assistant':
      case 'user':
      case 'system':
        this.conversationLine(o);
        return;
      case 'call-started':
        this.callStarted(o);
        return;
      case 'permission-mode':
        if (this.owns(o)) this.mode = asString(o['permissionMode']) ?? this.mode;
        return;
      case 'ai-title':
        if (this.owns(o)) this.aiTitle = cleanTitle(o['aiTitle']) ?? this.aiTitle;
        this.titleChanged();
        return;
      case 'custom-title':
        if (this.owns(o)) this.customTitle = cleanTitle(o['customTitle']) ?? this.customTitle;
        this.titleChanged();
        return;
      case 'relocated':
        this.relocated(asString(o['relocatedCwd']));
        return;
      case 'cost-state':
        // Written when the process exits. A turn still in progress was cut off.
        if (!this.owns(o)) return;
        this.settleEnd();
        this.land(this.lastT, 'interrupted');
        if (!this.sub) {
          this.shared.exited.add(this.sessionId);
          // The session is over until someone resumes it. Says so, so that a
          // wait reported a moment later by a hook is not left showing.
          if (this.opened) this.send({ kind: 'close', t: this.lastT });
        }
        return;
      default:
        return;
    }
  }

  /** A line copied from another session belongs to that session's own file. */
  private owns(o: JsonObject): boolean {
    if (this.sub) return true;
    const id = o['sessionId'];
    return typeof id !== 'string' || id === this.sessionId;
  }

  private conversationLine(o: JsonObject): void {
    const t = timeOf(o);
    if (t === undefined || !this.owns(o)) return;
    const uuid = asString(o['uuid']);
    if (uuid) {
      if (this.shared.seenLines.has(uuid)) return;
      this.shared.seenLines.add(uuid);
    }

    if (!this.sub) this.shared.exited.delete(this.sessionId);
    this.advance(t);
    this.learn(o, t);
    if (!this.opened) return;

    if (o['type'] === 'assistant') this.assistantLine(o, t);
    else if (o['type'] === 'user') this.userLine(o, t);
    else this.systemLine(o, t);
  }

  /** Pick up the facts that ride along on every conversation line. */
  private learn(o: JsonObject, t: number): void {
    if (t > this.lastT) this.lastT = t;
    const cwd = asString(o['cwd']);
    if (cwd) this.cwd = cwd;
    this.mode = asString(o['permissionMode']) ?? this.mode;
    if (!this.writesStarts) this.writesStarts = versionAtLeast(asString(o['version']), STARTS_SINCE);

    if (!this.facts) {
      if (!cwd) return;
      const parentHome = this.sub && this.shared.homes.get(this.sub.parent);
      // A subagent shares its parent's airport even after a `cd`.
      const home = parentHome && this.shared.book.isInside(cwd, parentHome) ? parentHome : cwd;
      this.shared.homes.set(this.flight, home);
      this.facts = { project: this.shared.book.learn(home) };
    }
    this.facts.via = viaOf(asString(o['entrypoint'])) ?? this.facts.via;
    this.facts.title = this.customTitle ?? this.aiTitle;
    const model = o['type'] === 'assistant' ? asString(asObject(o['message'])?.['model']) : undefined;
    if (model && model !== '<synthetic>') this.facts.model = model;
    this.sendOpen(t);
  }

  private titleChanged(): void {
    if (!this.facts) return;
    this.facts.title = this.customTitle ?? this.aiTitle;
    this.sendOpen(this.lastT);
  }

  private relocated(to: string | undefined): void {
    if (!to || !this.facts || this.sub) return;
    const home = this.shared.homes.get(this.flight);
    if (home && this.shared.book.isInside(to, home)) return;
    this.shared.homes.set(this.flight, to);
    this.cwd = to;
    this.facts.project = this.shared.book.learn(to);
    this.sendOpen(this.lastT);
  }

  private sendOpen(t: number): void {
    if (!this.facts) return;
    const named = this.sub?.model && /^claude-/.test(this.sub.model) ? this.sub.model : undefined;
    const e: OpenEvent = {
      kind: 'open',
      t,
      flight: this.flight,
      source: SOURCE,
      project: this.facts.project,
      parent: this.sub?.parent,
      spawnId: this.sub?.spawnId,
      model: this.facts.model ?? named,
      agentType: this.sub?.agentType,
      via: this.facts.via,
      title: this.facts.title ?? this.sub?.title,
    };
    const key = JSON.stringify([e.project.key, e.parent, e.spawnId, e.model, e.agentType, e.via, e.title]);
    if (key === this.openKey) return;
    this.openKey = key;
    this.opened = true;
    this.emit(e);
  }

  private send(draft: Draft): void {
    this.emit({ ...draft, flight: this.flight, source: SOURCE } as RadarEvent);
  }

  // ------------------------------------------------------------- assistant ----

  private assistantLine(o: JsonObject, t: number): void {
    const message = asObject(o['message']);
    if (!message) return;
    if (o['isApiErrorMessage'] === true) {
      this.apiErrorEnd(o, message, t);
      return;
    }
    // Written by Claude Code itself, not by a model.
    if (message['model'] === '<synthetic>') {
      this.land(t, 'done');
      return;
    }

    const id = asString(message['id']);
    this.fuel(message, id, t);

    const content = Array.isArray(message['content']) ? message['content'] : [];
    let calls = 0;
    let spoke = false;
    for (const raw of content) {
      const block = asObject(raw);
      if (!block) continue;
      if (block['type'] === 'tool_use') {
        if (calls === 0) this.fly(t, false);
        calls++;
        this.toolUse(block, t);
      } else if (block['type'] !== 'thinking' && block['type'] !== 'redacted_thinking') {
        spoke = true;
      }
    }
    if (calls > 0) return;

    const stopReason = asString(message['stop_reason']) ?? '';
    const ends = TURN_ENDS.has(stopReason);
    if (id !== undefined && id === this.landedMessage) return;
    if (!ends) {
      this.fly(t, true);
      return;
    }
    if (!this.inTurn) this.fly(t, true);
    // A response cut off at the token limit is often continued. Land only if nothing follows.
    if (spoke && stopReason !== 'max_tokens') {
      this.landedMessage = id;
      this.land(t, 'done');
    } else {
      // The text of the same response usually follows as its own line.
      this.send({ kind: 'pulse', t });
      this.pendingEnd = t;
    }
  }

  /** Work after a landing, without a new prompt, puts the flight back up. */
  private fly(t: number, pulse: boolean): void {
    this.pendingEnd = undefined;
    this.inTurn = true;
    if (pulse) this.send({ kind: 'pulse', t });
  }

  private fuel(message: JsonObject, id: string | undefined, t: number): void {
    const usage = asObject(message['usage']);
    if (!usage || !id || this.countedMessages.has(id)) return;
    this.countedMessages.add(id);
    const n = (key: string) => {
      const v = usage[key];
      return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
    };
    const used =
      n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens') + n('output_tokens');
    if (used === 0) return;
    this.send({ kind: 'fuel', t, used, window: assumedWindow(asString(message['model']), used), windowGuess: true });
  }

  private toolUse(block: JsonObject, t: number): void {
    const id = asString(block['id']);
    const name = asString(block['name']);
    if (!id || !name) return;
    if (this.knownCalls.has(id)) {
      // Already flying to it, from its `call-started` line. This line says when
      // the call was really made, which is where any wait began.
      const early = this.calls.get(id);
      if (early && t < early.t) {
        early.t = t;
        early.free = Math.max(t, early.earlierEnd);
      }
      return;
    }
    this.issue(id, name, asObject(block['input']) ?? {}, t);
  }

  private issue(id: string, name: string, input: JsonObject, t: number, startedAt?: number): void {
    this.knownCalls.add(id);
    const call = readToolCall(name, input, this.cwd, this.shared.book);
    this.send({
      kind: 'work',
      t,
      id,
      tool: call.tool,
      place: call.place,
      ...(call.spawns ? { spawns: true } : {}),
    });
    if (call.spawns) this.shared.spawnOwner.set(id, this.flight);
    if (name === 'TaskStop') {
      const target = asString(input['task_id']);
      if (target) this.shared.agentStopped.set(target, t);
    }

    const reason: HoldReason | undefined =
      name === 'AskUserQuestion' ? 'question' : name === 'ExitPlanMode' ? 'plan' : undefined;
    this.calls.set(id, {
      id,
      name,
      t,
      free: t,
      // A subagent's file does not record its permission mode, so no guess.
      gated: !this.sub && silenceMeansWaiting(name, input, this.mode, this.writesStarts, this.toolsSeenStarting),
      startedAt,
      earlierEnd: this.lastEnd,
      asks: reason !== undefined,
    });
    if (reason) this.send({ kind: 'hold', t, reason, certainty: 'observed', id });
  }

  private callStarted(o: JsonObject): void {
    const id = asString(o['toolUseId']);
    const t = timeOf(o);
    if (!id || t === undefined || !this.owns(o)) return;
    this.advance(t);
    if (t > this.lastT) this.lastT = t;
    this.writesStarts = true;
    const name = asString(o['name']);
    if (name && isMcp(name)) this.toolsSeenStarting.add(name);
    const call = this.calls.get(id);
    if (!call) {
      // The start is usually written before the line that holds the call, which
      // waits for the whole response. Going by the start shows it sooner.
      if (!this.opened || !name || this.knownCalls.has(id)) return;
      this.fly(t, false);
      this.issue(id, name, asObject(o['input']) ?? {}, t, t);
      // It is running, so it is not what any wait on the user is about.
      this.send({ kind: 'resume', t, id });
      return;
    }
    if (call.startedAt !== undefined) return;
    call.startedAt = t;
    // Always said, not only after our own guess: a hook may have reported the
    // wait, and only this line tells anyone that the call was let through.
    this.send({ kind: 'resume', t: Math.max(t, call.holdAt ?? t), id });
  }

  // ------------------------------------------------------------------ user ----

  private userLine(o: JsonObject, t: number): void {
    const content = asObject(o['message'])?.['content'];
    let text: string | undefined;
    let results = 0;
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
      for (const raw of content) {
        const block = asObject(raw);
        if (block?.['type'] === 'tool_result') {
          results++;
          this.toolResult(o, block, t);
        } else if (block?.['type'] === 'text' && text === undefined) {
          text = asString(block['text']);
        } else if (block?.['type'] === 'image' && text === undefined) {
          text = '';
        }
      }
    }
    if (text?.startsWith('[Request interrupted by user')) {
      this.land(t, 'interrupted', undefined, true);
      return;
    }
    if (results > 0) {
      if (o['toolEndsTurn'] === true) this.land(t, 'done');
      return;
    }
    if (text === undefined || o['isCompactSummary'] === true) return;

    const origin = this.promptOrigin(o, text);
    if (!origin) return;
    this.settleEnd();
    this.inTurn = true;
    this.send({ kind: 'prompt', t, origin });
  }

  /** Who started this turn, or undefined when the line does not start one. */
  private promptOrigin(o: JsonObject, text: string): 'human' | 'auto' | undefined {
    const turnOrigin = asString(o['turnOrigin']);
    if (turnOrigin) return turnOrigin === 'human' ? 'human' : 'auto';

    // Output of a slash command or `!` command the user ran locally.
    if (/^\s*<(?:command-name|local-command-|bash-(?:input|stdout|stderr))/.test(text)) return undefined;

    const kind = asString(asObject(o['origin'])?.['kind']);
    const meta = o['isMeta'] === true;
    if (kind === 'human' && !meta) return 'human';
    const automatic = kind !== undefined || o['promptSource'] === 'system' || this.sub !== undefined;
    if (automatic) return !this.inTurn && (!meta || kind !== undefined) ? 'auto' : undefined;
    if (meta) return undefined;
    // Older versions name no origin. A notice is not a person typing.
    return /^\s*<(?:task-notification|system-reminder)>/.test(text) ? (this.inTurn ? undefined : 'auto') : 'human';
  }

  private toolResult(o: JsonObject, block: JsonObject, t: number): void {
    const id = asString(block['tool_use_id']);
    const call = id ? this.calls.get(id) : undefined;
    if (!id || !call) return;
    this.calls.delete(id);
    if (t > this.lastEnd) this.lastEnd = t;

    const decision = asObject(o['permissionDecision']);
    const denial = asString(o['toolDenialKind']);
    const denied = denial !== undefined || decision?.['decision'] === 'reject';
    // `toolDenialKind: user-rejected` is no proof: it also appears within half a
    // second of the call with source `config`, which no person did.
    const byHuman = (asString(decision?.['source']) ?? '').startsWith('user');
    if (byHuman && !call.asks) this.pastWait(call, t, denied);

    const ok = block['is_error'] !== true && !denied;
    this.send({ kind: 'work-end', t, id, ok, ...(denied ? { denied: true } : {}) });

    // Calls are found in issue order, so everything left after this one waited for it.
    let after = false;
    for (const other of this.calls.values()) {
      after ||= other.t >= call.t;
      if (after && t > other.free) other.free = t;
    }

    if (call.name === 'Agent' || call.name === 'Task') {
      const result = asObject(o['toolUseResult']);
      const agentId = asString(result?.['agentId']);
      if (agentId) this.shared.agentSpawn.set(agentId, id);
      if (result?.['status'] !== 'async_launched') {
        this.shared.spawnDone.set(id, { t, outcome: ok ? 'done' : denied ? 'interrupted' : 'error' });
      }
    }
  }

  /**
   * The result says a person answered, so the gap before the call ran was a
   * real wait. Write it into the past. If a likely wait was already shown, the
   * same moment is sent again as observed, which replaces the guess.
   */
  private pastWait(call: OpenCall, t: number, denied: boolean): void {
    const end = call.startedAt ?? t;
    if (end - call.free < RULES.minWaitMs) return;
    // Without a start time the wait and the run cannot be told apart.
    const certainty = call.startedAt !== undefined || denied ? 'observed' : 'inferred';
    this.send({ kind: 'hold', t: call.free, reason: 'permission', certainty, id: call.id });
    if (call.holdAt !== undefined && call.holdAt < end) {
      this.send({ kind: 'hold', t: call.holdAt, reason: 'permission', certainty, id: call.id });
    }
    this.send({ kind: 'resume', t: end, id: call.id });
  }

  // ---------------------------------------------------------------- system ----

  private systemLine(o: JsonObject, t: number): void {
    switch (o['subtype']) {
      case 'turn_duration':
      case 'stop_hook_summary':
        this.settleEnd();
        this.land(t, 'done');
        return;
      case 'compact_boundary': {
        const meta = asObject(o['compactMetadata']);
        const before = meta?.['preTokens'];
        const after = meta?.['postTokens'];
        this.send({
          kind: 'refuel',
          t,
          ...(typeof before === 'number' ? { before } : {}),
          ...(typeof after === 'number' ? { after } : {}),
        });
        return;
      }
      case 'api_error': {
        // A failed request that Claude Code is about to retry.
        const error = asObject(o['error']);
        this.send({ kind: 'fault', t, fault: faultOf(error?.['status'], errorName(error)) });
        return;
      }
      default:
        return;
    }
  }

  private apiErrorEnd(o: JsonObject, message: JsonObject, t: number): void {
    const fault = faultOf(o['apiErrorStatus'], asString(o['error']));
    const until = resetTime(message, t);
    this.send({ kind: 'fault', t, fault, ...(until !== undefined ? { until } : {}) });
    this.inTurn = true;
    this.land(t, 'error', fault);
  }

  // ------------------------------------------------------------- turn ends ----

  private land(t: number, outcome: LandOutcome, fault?: FaultType, byUser = false): void {
    this.pendingEnd = undefined;
    if (!this.inTurn || !this.opened) return;
    let at = t;
    for (const call of this.calls.values()) if (call.holdAt !== undefined) at = Math.max(at, call.holdAt);
    this.inTurn = false;
    this.calls.clear();
    this.send({ kind: 'land', t: at, outcome, ...(fault ? { fault } : {}), ...(byUser ? { byUser: true } : {}) });
    if (this.sub) this.send({ kind: 'close', t: at });
  }

  private settleEnd(): void {
    if (this.pendingEnd !== undefined) this.land(this.pendingEnd, 'done');
  }

  /** Something other than this file says the subagent is over. */
  finish(t: number, outcome: LandOutcome): void {
    this.land(Math.max(t, this.lastT), outcome);
  }

  /** Time has reached `t` and every line up to about then has been read. */
  advance(t: number): void {
    if (this.pendingEnd !== undefined && t >= this.pendingEnd + RULES.thinkingEndMs) this.settleEnd();
    const first = this.calls.values().next().value;
    if (!first || !this.inTurn) return;

    // Only the call at the front of the line can be waiting on the user. The
    // ones behind it may just be waiting for it.
    if (first.gated && first.startedAt === undefined && first.holdAt === undefined) {
      const due = first.free + RULES.likelyWaitMs;
      if (t >= due + RULES.lagGraceMs) {
        first.holdAt = due;
        this.send({ kind: 'hold', t: due, reason: 'permission', certainty: 'inferred', id: first.id });
      }
    }

    if (t - this.lastT >= RULES.abandonedMs) {
      for (const call of this.calls.values()) {
        if (call.asks || call.holdAt !== undefined) {
          this.land(this.lastT + RULES.abandonedMs, 'interrupted');
          return;
        }
      }
    }
  }
}

// --------------------------------------------------------------- helpers ----

function timeOf(o: JsonObject): number | undefined {
  const raw = asString(o['timestamp']);
  if (!raw) return undefined;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : undefined;
}

function versionAtLeast(version: string | undefined, want: readonly [number, number, number]): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return false;
  for (let i = 0; i < 3; i++) {
    const have = Number(m[i + 1]);
    if (have !== want[i]) return have > want[i]!;
  }
  return true;
}

export function viaOf(entrypoint: string | undefined): string | undefined {
  if (!entrypoint) return undefined;
  if (entrypoint === 'claude-desktop') return 'desktop';
  if (entrypoint.startsWith('sdk')) return 'sdk';
  return entrypoint.replace(/[^\w.-]/g, '').slice(0, 24) || undefined;
}

/** One short line, with any absolute path cut down to its last part. */
export function cleanTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw
    .slice(0, 2_000)
    // A link keeps only its host: paths and queries can carry names and tokens.
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>|]*/gi, (u) => {
      try {
        return new URL(u).hostname;
      } catch {
        return '';
      }
    })
    // A path under a user's folder keeps its last part at most, and a bare home folder nothing.
    .replace(/\b[a-z]:[\\/]users[\\/](?:[^"'<>|\n]*[\\/])?[^\s"'<>|]*/gi, (p) => leafBeyond(p, 3))
    .replace(/(?<![\w.])\/(?:mnt|cygdrive)\/[a-z]\/users\/[^\s"'<>|]*/gi, (p) => leafBeyond(p, 4))
    .replace(/(?<![\w.])\/[a-z]\/users\/[^\s"'<>|]*/gi, (p) => leafBeyond(p, 3))
    .replace(/\\\\[^\s"'<>|\\]+\\(?:[^\s"'<>|\\]+\\)?home\\[^\s"'<>|]*/gi, (p) => leafBeyond(p, 4))
    .replace(/\b[a-z]:[\\/]documents and settings[\\/][^\s"'<>|]*/gi, (p) => leafBeyond(p, 5))
    .replace(/(?<![\w.])\/(?:home|Users)\/[^\s"'<>|]*/g, (p) => leafBeyond(p, 2))
    .replace(/(?:\b[a-z]:[\\/]|\\\\|(?<![\w/:.])\/(?=[\w.-]+\/))[^\s"'<>|]*/gi, (p) => p.split(/[\\/]/).filter(Boolean).pop() ?? '')
    // Things shaped like credentials or addresses are never part of a title.
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{8,}|xox[a-z]-[A-Za-z0-9-]{8,})\b/g, '')
    .replace(/\bBearer\s+\S+/gi, '')
    .replace(/\b(?:password|passwd|pwd|token|secret|api[_-]?key)\s*[=:]\s*\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, '')
    .replace(/[\s\u0000-\u001f]+/g, ' ')
    .trim();
  const chars = [...s];
  if (chars.length === 0) return undefined;
  return chars.length > RULES.titleChars ? `${chars.slice(0, RULES.titleChars - 1).join('').trimEnd()}…` : s;
}

/** The last part of a path, if the path goes deeper than `depth` parts; otherwise nothing. */
function leafBeyond(p: string, depth: number): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > depth ? parts[parts.length - 1]! : '';
}

/**
 * No line records the size of the context window, so this goes by model name:
 * 1M for the current large models, 200k for Haiku and older ones. A reading
 * above the assumption proves it wrong and moves it up.
 */
export function assumedWindow(model: string | undefined, used: number): number {
  const m = /(fable|mythos|opus|sonnet)-(\d+)/i.exec(model ?? '');
  const large = (m !== null && Number(m[2]) >= 5 && Number(m[2]) < 100) || /\[1m\]/i.test(model ?? '');
  return large || used > 200_000 ? 1_000_000 : 200_000;
}

function errorName(error: JsonObject | undefined): string | undefined {
  let at = error;
  let name: string | undefined;
  for (let depth = 0; at && depth < 4; depth++) {
    const type = asString(at['type']);
    if (type && type !== 'error') name = type;
    at = asObject(at['error']);
  }
  return name;
}

export function faultOf(status: unknown, name: string | undefined): FaultType {
  const n = name ?? '';
  if (status === 429 || /rate_?limit|usage_?limit/i.test(n)) return 'rate_limit';
  if (status === 529 || /overloaded/i.test(n)) return 'overloaded';
  if (status === 401 || status === 403 || /auth|permission_error|oauth/i.test(n)) return 'auth';
  if ((typeof status === 'number' && status >= 500) || /server|api_error/i.test(n)) return 'server';
  return 'other';
}

/** Older versions end the message with `|<epoch seconds>`. Nothing vaguer is trusted. */
function resetTime(message: JsonObject, t: number): number | undefined {
  const content = message['content'];
  const text = Array.isArray(content) ? asString(asObject(content[0])?.['text']) : asString(content);
  const m = /\|(\d{10})\s*$/.exec(text ?? '');
  if (!m) return undefined;
  const until = Number(m[1]) * 1000;
  return until > t && until < t + 8 * 86_400_000 ? until : undefined;
}
