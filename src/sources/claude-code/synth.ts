/**
 * Made-up Claude Code sessions in the real file shape, for tests and the demo
 * day. Nothing here comes from a real session.
 *
 *   const s = new SynthSession({ cwd: 'C:\\code\\harbour-lights', start: T0 });
 *   s.prompt('Add a tide clock')
 *     .read('src/clock.ts')
 *     .edit('src/clock.ts', { seconds: 2 })
 *     .bash('npm test', { seconds: 40, ok: false })
 *     .end('Done.');
 *   const events = synthEvents([s]);        // straight through the real parser
 *   await writeSynth(claudeDir, [s]);       // or onto disk, as Claude Code would
 *
 * Every session has its own clock. Steps move it forward; `wait` and `at` move
 * it by hand. Ids are derived from the session name, so output is repeatable.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RadarEvent } from '../../core/events';
import { ProjectBook, flightKey, foldPath } from './identity';
import { parseLine } from './lines';
import { FlightTranslator, cleanTitle, createSharedState } from './translate';
import type { JsonObject } from './tools';

export interface SynthOptions {
  /** Epoch ms of the first line. */
  start: number;
  cwd: string;
  /** Seeds every id. Two sessions need two names. */
  name?: string;
  entrypoint?: 'cli' | 'claude-desktop' | 't3-code' | 'sdk-ts';
  model?: string;
  version?: string;
  /** Permission mode. Only 'default' and 'acceptEdits' sessions stop to ask. */
  mode?: 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions';
  /** Tokens in the context window before the first response. */
  context?: number;
}

export interface CallOptions {
  /** How long the call runs. Default 1. */
  seconds?: number;
  ok?: boolean;
  /** Seconds the user takes to allow it first. Only makes sense in an asking mode. */
  waitForUser?: number;
  /** The user or a policy refuses it. */
  denied?: 'user' | 'policy';
  /** Leave it running: no result line. Finish it later with `result(id)`. */
  open?: boolean;
  /** Tokens this step adds to the context. Default 1200. */
  tokens?: number;
}

export interface SubagentOptions {
  description: string;
  agentType?: string;
  model?: string;
  /** Runs alongside the parent instead of holding it up. */
  background?: boolean;
  cwd?: string;
}

export interface SynthLine {
  t: number;
  data: JsonObject;
}

export interface SynthFile {
  /** Relative to `<claudeDir>/projects`, forward slashes. */
  path: string;
  /** In the order Claude Code would write them. */
  lines: SynthLine[];
}

const STARTS = /^(?:Edit|Write|NotebookEdit|Skill|Bash|PowerShell|mcp__.*)$/;

function hex(seed: string, length: number): string {
  return createHash('sha256').update(seed).digest('hex').slice(0, length);
}

function uuidFrom(seed: string): string {
  const h = hex(seed, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export class SynthSession {
  readonly sessionId: string;
  readonly agentId: string | undefined;
  readonly lines: SynthLine[] = [];
  readonly children: SynthSession[] = [];
  /** Contents of the `.meta.json` beside a subagent's file. */
  meta: JsonObject | undefined;
  /** Epoch ms. */
  now: number;
  private readonly seed: string;
  private readonly root: SynthSession;
  private counter = 0;
  private context: number;
  private lastUuid: string | null = null;
  private readonly pendingReturn: { parent: SynthSession; id: string; later: boolean } | undefined;
  /** Finished subagents of a fleet whose results have not been written yet. */
  private homecoming: Array<{ t: number; id: string; agentId: string | undefined; text: string }> = [];
  private readonly depth: number;

  constructor(
    readonly options: SynthOptions,
    launch?: { parent: SynthSession; id: string; sub: SubagentOptions; later?: boolean },
  ) {
    this.now = options.start;
    this.context = options.context ?? 18_000;
    this.root = launch ? launch.parent.root : this;
    this.depth = launch ? launch.parent.depth + 1 : 0;
    if (launch) {
      this.seed = `${launch.parent.seed}/${launch.id}`;
      this.sessionId = launch.parent.sessionId;
      this.agentId = hex(this.seed, 17);
      if (!launch.sub.background) {
        this.pendingReturn = { parent: launch.parent, id: launch.id, later: launch.later === true };
      }
      this.meta = {
        agentType: launch.sub.agentType ?? 'general-purpose',
        isBuiltIn: true,
        description: launch.sub.description,
        toolUseId: launch.id,
        spawnDepth: this.depth,
        model: this.model,
        finished: false,
      };
    } else {
      this.seed = options.name ?? options.cwd;
      this.sessionId = uuidFrom(this.seed);
      this.bare('permission-mode', { permissionMode: this.mode });
    }
  }

  get flight(): string {
    return flightKey(this.sessionId, this.agentId);
  }

  /** Tokens in the context window now. */
  get contextTokens(): number {
    return this.context;
  }

  private get model(): string {
    return this.options.model ?? 'claude-opus-5-6';
  }

  private get mode(): string {
    return this.options.mode ?? 'auto';
  }

  // ----------------------------------------------------------------- clock ----

  /** Let time pass with nothing written. */
  wait(seconds: number): this {
    this.now += seconds * 1000;
    return this;
  }

  /** Move the clock to a moment. It never goes back. */
  at(t: number): this {
    this.now = Math.max(this.now, t);
    return this;
  }

  // ----------------------------------------------------------------- turns ----

  /** A person gives the agent work. */
  prompt(text = 'Please carry on.', from: 'human' | 'sdk' | 'peer' | 'task_notification' = 'human'): this {
    const typed = this.options.entrypoint === undefined || this.options.entrypoint === 'cli';
    const extra: JsonObject = this.agentId
      ? {}
      : {
          turnOrigin: from,
          promptSource: from === 'human' ? (typed ? 'typed' : 'sdk') : from === 'sdk' ? 'sdk' : 'system',
          permissionMode: this.mode,
          ...(from === 'sdk' ? {} : { origin: { kind: from.replace('_', '-') } }),
        };
    return this.user(text, extra);
  }

  /** A slash command that Claude Code handles by itself. The session exists, and no turn starts. */
  slash(command = '/clear'): this {
    return this.user(`<command-name>${command}</command-name>`, {});
  }

  /** A finished turn: a closing message, the stop hook, and the CLI's summary. */
  end(text = 'Done.'): this {
    this.response([{ type: 'text', text }], 'end_turn');
    if (this.agentId) return this.finished(text);
    this.wait(0.2).system('stop_hook_summary', { hookCount: 1, preventedContinuation: false });
    if ((this.options.entrypoint ?? 'cli') === 'cli') this.system('turn_duration', { durationMs: 1000 });
    return this;
  }

  /** A subagent reports back with its own tool, which ends its turn. */
  handback(text = 'Here is what I found.'): this {
    this.call('SubagentHandback', { message: text }, { seconds: 0.1, open: true });
    this.push('user', {
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: this.lastCall, content: 'ok' }] },
      toolEndsTurn: true,
    });
    return this.finished(text);
  }

  private finished(text: string): this {
    if (this.meta) this.meta['finished'] = true;
    const back = this.pendingReturn;
    if (back?.later) {
      back.parent.homecoming.push({ t: this.now + 200, id: back.id, agentId: this.agentId, text });
    } else if (back) {
      back.parent.at(this.now + 200);
      back.parent.result(back.id, {
        toolUseResult: { status: 'completed', agentId: this.agentId, content: [{ type: 'text', text }] },
      });
    }
    return this;
  }

  /** The user presses escape. */
  interrupt(): this {
    this.push('user', { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    return this;
  }

  /** The Claude Code process exits. */
  exit(): this {
    this.bare('cost-state', { totalCostUSD: 0, modelUsage: {} });
    return this;
  }

  // --------------------------------------------------------------- responses ----

  say(text = 'Looking at this now.', tokens = 400): this {
    this.context += tokens;
    return this.response([{ type: 'text', text }], null);
  }

  think(tokens = 800): this {
    this.context += tokens;
    return this.response([{ type: 'thinking', thinking: 'Considering the options.', signature: '' }], null);
  }

  /**
   * Any tool call. One response, written as Claude Code writes it: a thinking
   * line and a tool line that repeat the same message id and usage.
   */
  call(name: string, input: JsonObject, options: CallOptions = {}): this {
    const { seconds = 1, ok = true, waitForUser, denied, open, tokens = 1200 } = options;
    const id = `toolu_${hex(`${this.seed}#${this.counter}`, 22)}`;
    this.lastCall = id;
    this.context += tokens;
    this.response(
      [
        { type: 'thinking', thinking: 'Next step.', signature: '' },
        { type: 'tool_use', id, name, input },
      ],
      'tool_use',
    );
    if (waitForUser !== undefined) this.wait(waitForUser);
    if (denied) {
      const human = denied === 'user';
      return this.result(id, {
        ok: false,
        toolDenialKind: human ? 'user-rejected' : 'automode-blocked',
        permissionDecision: { decision: 'reject', source: human ? 'user_reject' : 'config' },
      });
    }
    if (STARTS.test(name)) {
      this.push('call-started', { toolUseId: id, name, input, sessionId: this.sessionId }, true);
    }
    if (open) return this;
    this.wait(seconds);
    return this.result(id, {
      ok,
      permissionDecision:
        waitForUser !== undefined
          ? { decision: 'accept', source: 'user_temporary' }
          : { decision: 'accept', source: 'config', reasonType: 'mode' },
    });
  }

  /** Id of the newest tool call. */
  lastCall = '';

  /** The result of an open call. */
  result(id: string, { ok = true, ...extra }: { ok?: boolean } & JsonObject = {}): this {
    this.push('user', {
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: 'made-up output', is_error: !ok }],
      },
      ...extra,
    });
    return this;
  }

  private file(relative: string): string {
    return path.win32.isAbsolute(relative) ? relative : path.win32.join(this.options.cwd, relative);
  }

  read(file: string, options?: CallOptions): this {
    return this.call('Read', { file_path: this.file(file) }, { seconds: 0.3, ...options });
  }
  edit(file: string, options?: CallOptions): this {
    return this.call('Edit', { file_path: this.file(file), old_string: 'a', new_string: 'b' }, options);
  }
  write(file: string, options?: CallOptions): this {
    return this.call('Write', { file_path: this.file(file), content: 'made up' }, options);
  }
  grep(pattern: string, folder?: string, options?: CallOptions): this {
    return this.call('Grep', { pattern, ...(folder ? { path: this.file(folder) } : {}) }, { seconds: 0.4, ...options });
  }
  bash(command: string, options?: CallOptions): this {
    return this.call('Bash', { command, description: 'Run a command' }, options);
  }
  fetch(url: string, options?: CallOptions): this {
    return this.call('WebFetch', { url, prompt: 'Summarise' }, { seconds: 4, ...options });
  }
  search(query: string, options?: CallOptions): this {
    return this.call('WebSearch', { query }, { seconds: 3, ...options });
  }
  mcp(server: string, tool: string, options?: CallOptions): this {
    return this.call(`mcp__${server}__${tool}`, {}, { seconds: 2, ...options });
  }
  /** Asks the user something and waits for the answer. */
  ask(waitSeconds: number, options?: CallOptions): this {
    return this.call('AskUserQuestion', { questions: [] }, { seconds: 0, waitForUser: waitSeconds, ...options });
  }
  /** Offers a plan and waits for the user to approve or refuse it. */
  plan(waitSeconds: number, approved = true): this {
    return this.call(
      'ExitPlanMode',
      { plan: 'A made-up plan' },
      { seconds: 0, waitForUser: waitSeconds, ...(approved ? {} : { denied: 'user' as const }) },
    );
  }

  /**
   * Launch a subagent. Returns it, with its clock at the launch. Finishing it
   * (`end` or `handback`) also returns the parent's call, unless it runs in the
   * background.
   */
  subagent(sub: SubagentOptions): SynthSession {
    const background = sub.background === true;
    this.call(
      'Agent',
      {
        description: sub.description,
        subagent_type: sub.agentType ?? 'general-purpose',
        prompt: 'A made-up task',
        ...(background ? { run_in_background: true } : {}),
      },
      { open: true },
    );
    const child = new SynthSession(
      { ...this.options, start: this.now + 300, cwd: sub.cwd ?? this.options.cwd, model: sub.model ?? this.options.model, context: 9_000 },
      { parent: this, id: this.lastCall, sub },
    );
    this.children.push(child);
    if (background) {
      this.wait(0.5).result(this.lastCall, { toolUseResult: { isAsync: true, status: 'async_launched', agentId: child.agentId } });
    }
    return child.prompt('A made-up task');
  }

  /**
   * Launch several subagents from one response, as Claude Code does when it
   * fans work out. They run side by side and may be built in any order. Call
   * `collect` once every one has finished.
   */
  subagents(subs: readonly SubagentOptions[], gapSeconds = 0.4): SynthSession[] {
    const stem = `${this.seed}#${this.counter}`;
    const launches = subs.map((sub, i) => ({ sub, id: `toolu_${hex(`${stem}.${i}`, 22)}` }));
    const first = this.now;
    this.context += 300 * subs.length;
    this.response(
      launches.map(({ sub, id }) => ({
        type: 'tool_use',
        id,
        name: 'Agent',
        input: { description: sub.description, subagent_type: sub.agentType ?? 'general-purpose', prompt: 'A made-up task' },
      })),
      'tool_use',
      gapSeconds,
    );
    const fleet = launches.map(({ sub, id }, i) => {
      const start = first + Math.round((i + 1) * gapSeconds * 1000) + 300;
      return new SynthSession(
        { ...this.options, start, cwd: sub.cwd ?? this.options.cwd, model: sub.model ?? this.options.model, context: 9_000 },
        { parent: this, id, sub, later: true },
      ).prompt('A made-up task');
    });
    this.children.push(...fleet);
    return fleet;
  }

  /** Write the results of a fleet launched with `subagents`, in the order they came home. */
  collect(): this {
    const home = this.homecoming.sort((a, b) => a.t - b.t);
    this.homecoming = [];
    for (const { t, id, agentId, text } of home) {
      this.at(t).result(id, { toolUseResult: { status: 'completed', agentId, content: [{ type: 'text', text }] } });
    }
    return this;
  }

  // ---------------------------------------------------------- everything else ----

  compact(after = 24_000): this {
    const before = this.context;
    this.context = after;
    return this.system('compact_boundary', {
      content: 'Conversation compacted',
      compactMetadata: { trigger: 'auto', preTokens: before, postTokens: after },
    });
  }

  /** A failed request that Claude Code retries by itself. */
  apiRetry(status = 529, attempt = 1): this {
    return this.system('api_error', { error: { status }, retryInMs: 800, retryAttempt: attempt, maxRetries: 10 });
  }

  /** An API error that ends the turn. Older shape, not seen in current files. */
  apiError(error = 'server_error', text = 'API Error'): this {
    this.push('assistant', {
      isApiErrorMessage: true,
      error,
      message: {
        id: this.nextId('err'),
        role: 'assistant',
        model: '<synthetic>',
        stop_reason: 'stop_sequence',
        content: [{ type: 'text', text }],
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    });
    return this;
  }

  rateLimit(resetsAt?: number): this {
    const text = resetsAt === undefined ? 'Usage limit reached' : `Usage limit reached|${Math.floor(resetsAt / 1000)}`;
    return this.apiError('rate_limit', text);
  }

  title(text: string, custom = false): this {
    this.bare(custom ? 'custom-title' : 'ai-title', custom ? { customTitle: text } : { aiTitle: text });
    return this;
  }

  setMode(mode: NonNullable<SynthOptions['mode']>): this {
    this.options.mode = mode;
    this.bare('permission-mode', { permissionMode: mode });
    return this;
  }

  /** A line written by hand, for shapes the builders do not cover. */
  raw(data: JsonObject): this {
    this.lines.push({ t: this.now, data });
    return this;
  }

  private user(content: string, extra: JsonObject): this {
    this.push('user', { message: { role: 'user', content }, ...extra });
    return this;
  }

  /** One response, one line per block, repeating id and usage as the real files do. */
  private response(blocks: JsonObject[], stop: string | null, gapSeconds = 0.4): this {
    const id = this.nextId('msg');
    const output = 180;
    for (const block of blocks) {
      this.now += Math.round(gapSeconds * 1000);
      this.push('assistant', {
        message: {
          id,
          type: 'message',
          role: 'assistant',
          model: this.model,
          stop_reason: stop,
          content: [block],
          usage: {
            input_tokens: 4,
            cache_creation_input_tokens: 600,
            cache_read_input_tokens: Math.max(0, this.context - 604 - output),
            output_tokens: output,
          },
        },
        requestedModel: this.model,
      });
    }
    return this;
  }

  private system(subtype: string, extra: JsonObject): this {
    this.push('system', { subtype, level: 'info', ...extra });
    return this;
  }

  private nextId(prefix: string): string {
    return `${prefix}_${hex(`${this.seed}:${prefix}:${this.counter++}`, 22)}`;
  }

  private bare(type: string, extra: JsonObject): void {
    this.lines.push({ t: this.now, data: { type, ...extra, sessionId: this.sessionId } });
  }

  private push(type: string, extra: JsonObject, plain = false): void {
    const timestamp = new Date(this.now).toISOString();
    if (plain) {
      this.lines.push({ t: this.now, data: { type, ...extra, timestamp } });
      return;
    }
    const uuid = uuidFrom(`${this.seed}:line:${this.counter++}`);
    this.lines.push({
      t: this.now,
      data: {
        parentUuid: this.lastUuid,
        isSidechain: this.agentId !== undefined,
        ...(this.agentId ? { agentId: this.agentId } : {}),
        type,
        ...extra,
        uuid,
        timestamp,
        userType: 'external',
        entrypoint: this.options.entrypoint ?? 'cli',
        cwd: this.options.cwd,
        sessionId: this.sessionId,
        version: this.options.version ?? '2.1.358',
        gitBranch: 'main',
      },
    });
    this.lastUuid = uuid;
  }

  /** This session's file and those of every subagent below it, parents first. */
  files(): SynthFile[] {
    const folder = this.root.options.cwd.replace(/[^a-zA-Z0-9]/g, '-');
    const name = this.agentId
      ? `${folder}/${this.sessionId}/subagents/agent-${this.agentId}.jsonl`
      : `${folder}/${this.sessionId}.jsonl`;
    return [{ path: name, lines: this.lines }, ...this.children.flatMap((c) => c.files())];
  }

  /** This session and every subagent below it, parents first. */
  family(): SynthSession[] {
    return [this, ...this.children.flatMap((c) => c.family())];
  }
}

export function synthText(lines: readonly SynthLine[]): string {
  return lines.map((l) => `${JSON.stringify(l.data)}\n`).join('');
}

/** Write whole session folders under `claudeDir`, which must be a scratch folder. */
export async function writeSynth(claudeDir: string, sessions: readonly SynthSession[]): Promise<void> {
  for (const top of sessions) {
    for (const session of top.family()) {
      const [file] = session.files();
      const full = path.join(claudeDir, 'projects', file!.path);
      await fs.mkdir(path.dirname(full), { recursive: true });
      if (session.meta) await fs.writeFile(full.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(session.meta));
      await fs.writeFile(full, synthText(file!.lines));
    }
  }
}

/**
 * Run made-up sessions through the real parser in memory. `until` stops at a
 * moment, as if the files had only been written that far. Default: the last line.
 */
export function synthEvents(sessions: readonly SynthSession[], until?: number): RadarEvent[] {
  const events: RadarEvent[] = [];
  const book = new ProjectBook();
  const shared = createSharedState(book);
  const all = sessions.flatMap((s) => s.family());
  // Same order as the reader: real folders before T3 Code worktrees of them.
  for (const s of sessions) if (!foldPath(s.options.cwd).repoName) book.learn(s.options.cwd);
  for (const s of sessions) if (foldPath(s.options.cwd).repoName) book.learn(s.options.cwd);

  const stop = until ?? all.reduce((t, s) => Math.max(t, s.now), 0);
  for (const s of all) {
    const spawnId = typeof s.meta?.['toolUseId'] === 'string' ? s.meta['toolUseId'] : undefined;
    const translator = new FlightTranslator(
      s.flight,
      s.sessionId,
      shared,
      (e) => void events.push(e),
      s.agentId
        ? {
            agentId: s.agentId,
            parent: (spawnId && shared.spawnOwner.get(spawnId)) || s.sessionId,
            spawnId,
            agentType: cleanTitle(s.meta?.['agentType']),
            title: cleanTitle(s.meta?.['description']),
            model: typeof s.meta?.['model'] === 'string' ? s.meta['model'] : undefined,
          }
        : undefined,
    );
    for (const line of s.lines) {
      if (line.t > stop) break;
      const o = parseLine(Buffer.from(JSON.stringify(line.data)));
      if (o) translator.line(o);
    }
    translator.advance(stop);
  }
  return events.sort((a, b) => a.t - b.t);
}
