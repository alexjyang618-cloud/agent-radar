/**
 * Claude Code source: finds session files, reads them, follows them.
 *
 * Touches only `<claudeDir>/projects`, and only to read. History and live
 * reading are the same path: a set of files that have something new is read,
 * translated, sorted by time and delivered. The first pass is the backfill.
 */

import { watch, type Dirent, type FSWatcher } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RadarEvent, SourceStatus } from '../../core/events';
import type { SourceAdapter, SourceSink, SourceStartOptions } from '../types';
import { ProjectBook, flightKey, foldPath } from './identity';
import { Breather, LineTail } from './lines';
import { asObject, asString } from './tools';
import { FlightTranslator, cleanTitle, createSharedState, type SubagentFacts } from './translate';

export { flightKey, projectFromCwd, ProjectBook } from './identity';

export interface ClaudeCodeAdapterOptions {
  /** Claude Code's config folder. Defaults to `~/.claude`. Read only. */
  claudeDir?: string;
}

const TIMING = {
  /** How often known-active files are checked, in case a change notice is late or lost. */
  pollMs: 750,
  /** Let a burst of writes settle before reading. */
  settleMs: 40,
  /** A file is checked by the poll while it changed this recently. */
  activeMs: 30 * 60_000,
  /** Full listing of the folder, to catch files the watcher missed. */
  rescanMs: 10_000,
  /** The same, when there is no watcher. */
  rescanBlindMs: 700,
  /** How long a new subagent file may wait for the facts that name its parent. */
  linkWaitMs: 1_000,
  /** `finished` in a meta file is believed once the subagent has been quiet this long. */
  finishedQuietMs: 10_000,
} as const;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const AGENT_FILE = /^agent-([\w-]+)$/;
const HEAD_BYTES = 64 * 1024;
const HEAD_FILES = 400;

interface FileId {
  path: string;
  sessionId: string;
  agentId?: string;
  /** Agent ids of enclosing folders, innermost last. */
  within: string[];
}

interface Meta {
  spawnId?: string;
  agentType?: string;
  title?: string;
  model?: string;
  depth: number;
  finished: boolean;
}

interface Tracked extends FileId {
  tail: LineTail;
  born: number;
  changedAt: number;
  seenAt: number;
  translator?: FlightTranslator;
  meta?: Meta;
  metaStale: boolean;
  /** Read even if older than the history asked for: it has a recent subagent. */
  needed?: boolean;
}

export function createClaudeCodeAdapter(options: ClaudeCodeAdapterOptions = {}): SourceAdapter {
  let reader: Reader | undefined;
  return {
    id: 'claude-code',
    async start(sink: SourceSink, { since }: SourceStartOptions): Promise<void> {
      await reader?.stop();
      const next = new Reader(path.join(options.claudeDir ?? path.join(os.homedir(), '.claude'), 'projects'), sink, since);
      reader = next;
      await next.start();
    },
    async stop(): Promise<void> {
      await reader?.stop();
      reader = undefined;
    },
  };
}

class Reader {
  private readonly shared = createSharedState(new ProjectBook());
  private readonly files = new Map<string, Tracked>();
  private readonly dirty = new Set<Tracked>();
  private readonly headsRead = new Set<string>();
  private watcher: FSWatcher | undefined;
  private timer: NodeJS.Timeout | undefined;
  private wake: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private stopped = false;
  private lastScan = 0;
  private statusKey = '';
  private batch: RadarEvent[] = [];
  private readonly isStopped = () => this.stopped;

  constructor(
    private readonly root: string,
    private readonly sink: SourceSink,
    private readonly since: number,
  ) {}

  async start(): Promise<void> {
    // Watch first, so nothing written during the backfill is missed.
    this.watch();
    await this.cycle(true);
    if (this.stopped) return;
    this.timer = setInterval(() => void this.cycle(false), TIMING.pollMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.wake);
    this.watcher?.close();
    this.watcher = undefined;
    await this.running;
  }

  // -------------------------------------------------------------- noticing ----

  private watch(): void {
    if (this.watcher || this.stopped) return;
    try {
      const watcher = watch(this.root, { recursive: true, persistent: false }, (_event, name) => {
        if (name) this.noticed(String(name));
        else this.lastScan = 0;
      });
      watcher.on('error', () => {
        // Happens when the folder is removed. The poll takes over and retries.
        watcher.close();
        if (this.watcher === watcher) this.watcher = undefined;
      });
      this.watcher = watcher;
      // Anything could have happened while nobody was watching.
      this.lastScan = 0;
    } catch {
      this.watcher = undefined;
    }
  }

  private noticed(relative: string): void {
    if (this.stopped) return;
    if (relative.endsWith('.meta.json')) {
      const file = this.files.get(path.join(this.root, relative.replace(/\.meta\.json$/, '.jsonl')));
      if (!file) return;
      file.metaStale = true;
      this.dirty.add(file);
    } else {
      const id = identify(this.root, relative);
      if (!id) return;
      this.dirty.add(this.track(id));
    }
    this.wake ??= setTimeout(() => {
      this.wake = undefined;
      void this.cycle(false);
    }, TIMING.settleMs);
  }

  private track(id: FileId, born = Date.now(), changedAt = Date.now()): Tracked {
    let file = this.files.get(id.path);
    if (!file) {
      file = { ...id, tail: new LineTail(id.path), born, changedAt, seenAt: Date.now(), metaStale: id.agentId !== undefined };
      this.files.set(id.path, file);
      if (id.agentId) {
        // A subagent needs its parent on the map, however old the parent's file is.
        const parent = path.join(this.root, path.relative(this.root, id.path).split(path.sep)[0]!, `${id.sessionId}.jsonl`);
        const known = this.files.get(parent);
        if (!known?.needed) {
          const tracked = this.track({ path: parent, sessionId: id.sessionId, within: [] }, born, changedAt);
          tracked.needed = true;
          if (!known) this.dirty.add(tracked);
        }
      }
    }
    return file;
  }

  /** One pass at a time. A pass asked for during another runs straight after it. */
  private async cycle(first: boolean): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.pass(first).catch(() => undefined);
        first = false;
      } while (this.again && !this.stopped);
    })();
    try {
      await this.running;
    } finally {
      this.running = undefined;
    }
  }

  private async pass(first: boolean): Promise<void> {
    if (this.stopped) return;
    this.watch();
    const now = Date.now();
    if (first || now - this.lastScan >= (this.watcher ? TIMING.rescanMs : TIMING.rescanBlindMs)) {
      this.lastScan = now;
      await this.scan(first);
    } else {
      await this.checkActive(now);
    }
    if (this.stopped) return;
    await this.readDirty();
    this.deliver();
  }

  /** List the folder and mark every session file with something new. */
  private async scan(first: boolean): Promise<void> {
    let folders: Dirent[];
    try {
      folders = await fs.readdir(this.root, { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        this.watcher?.close();
        this.watcher = undefined;
        this.report({ state: 'empty', message: 'Claude Code has not saved any sessions on this computer yet.' });
      } else {
        this.report({ state: 'error', message: 'The Claude Code session folder could not be read.' });
      }
      return;
    }

    const found: FileId[] = [];
    for (const folder of folders) {
      if (!folder.isDirectory()) continue;
      const names = await list(path.join(this.root, folder.name));
      for (const entry of names) {
        const relative = path.join(folder.name, entry.name);
        if (entry.isDirectory()) {
          if (UUID.test(entry.name)) await this.scanSubagents(path.join(relative, 'subagents'), found, 0);
        } else {
          const id = identify(this.root, relative);
          if (id) found.push(id);
        }
      }
    }

    const heads: Array<{ path: string; at: number }> = [];
    await Promise.all(
      found.map(async (id) => {
        const stat = await fs.stat(id.path).catch(() => undefined);
        if (!stat) return;
        if (!id.agentId && !this.headsRead.has(id.path)) heads.push({ path: id.path, at: stat.mtimeMs });
        const known = this.files.get(id.path);
        if (known) {
          if (stat.size !== known.tail.offset) this.dirty.add(known);
          known.born = Math.min(known.born, stat.birthtimeMs);
        } else if (stat.mtimeMs >= this.since) {
          this.dirty.add(this.track(id, stat.birthtimeMs, stat.mtimeMs));
        }
      }),
    );
    if (first) await this.learnProjects(heads.sort((a, b) => b.at - a.at).slice(0, HEAD_FILES));
    this.report(
      found.length > 0
        ? { state: 'ok' }
        : { state: 'empty', message: 'Claude Code has not saved any sessions on this computer yet.' },
    );
  }

  private async scanSubagents(relative: string, found: FileId[], depth: number): Promise<void> {
    if (depth > 8) return;
    for (const entry of await list(path.join(this.root, relative))) {
      const next = path.join(relative, entry.name);
      if (entry.isDirectory()) await this.scanSubagents(next, found, depth + 1);
      else {
        const id = identify(this.root, next);
        if (id) found.push(id);
      }
    }
  }

  /**
   * Learn every project from the first lines of the session files before
   * translating any, so a file in another project is recognised no matter
   * which session is read first.
   */
  private async learnProjects(heads: Array<{ path: string }>): Promise<void> {
    const cwds: string[] = [];
    for (const head of heads) {
      if (this.stopped) return;
      this.headsRead.add(head.path);
      const cwd = await firstCwd(head.path);
      if (cwd) cwds.push(cwd);
    }
    // Real folders first: a T3 Code worktree looks for its repository among them.
    for (const cwd of cwds) if (!foldPath(cwd).repoName) this.shared.book.learn(cwd);
    for (const cwd of cwds) if (foldPath(cwd).repoName) this.shared.book.learn(cwd);
  }

  private async checkActive(now: number): Promise<void> {
    const active = [...this.files.values()].filter((f) => now - f.changedAt < TIMING.activeMs && !this.dirty.has(f));
    await Promise.all(
      active.map(async (file) => {
        const stat = await fs.stat(file.path).catch(() => undefined);
        if (stat && stat.size !== file.tail.offset) this.dirty.add(file);
      }),
    );
  }

  // --------------------------------------------------------------- reading ----

  private async readDirty(): Promise<void> {
    const files = [...this.dirty];
    this.dirty.clear();
    const breather = new Breather();
    for (const file of files) {
      if (file.metaStale) {
        const meta = await readMeta(file.path);
        if (meta) {
          file.meta = meta;
          file.metaStale = false;
        }
      }
    }
    // Parents before children, and originals before the sessions forked from them.
    const rank = (f: Tracked) => (f.agentId ? Math.max(1, f.meta?.depth ?? 1, f.within.length + 1) : 0);
    files.sort((a, b) => rank(a) - rank(b) || a.born - b.born);

    for (const file of files) {
      if (this.stopped) return;
      if (file.tail.offset === 0 && !file.needed) {
        // A change notice can be about attributes. That does not make it recent.
        const stat = await fs.stat(file.path).catch(() => undefined);
        if (!stat || stat.mtimeMs < this.since) {
          this.files.delete(file.path);
          continue;
        }
      }
      const translator = this.translatorFor(file);
      if (!translator) {
        this.dirty.add(file);
        continue;
      }
      const before = file.tail.offset;
      await file.tail.read((o) => translator.line(o), breather, this.isStopped);
      if (file.tail.offset !== before) file.changedAt = before === 0 ? file.changedAt : Date.now();
      await breather.pause();
    }
  }

  private translatorFor(file: Tracked): FlightTranslator | undefined {
    const emit = (event: RadarEvent) => void this.batch.push(event);
    if (!file.agentId) {
      file.translator ??= new FlightTranslator(flightKey(file.sessionId), file.sessionId, this.shared, emit);
      return file.translator;
    }
    if (!file.translator && Date.now() - file.seenAt < TIMING.linkWaitMs && Date.now() - file.born < TIMING.activeMs) {
      const spawnId = file.meta?.spawnId;
      const nested = (file.meta?.depth ?? 1) > 1;
      if (!file.meta || (nested && spawnId && !this.shared.spawnOwner.has(spawnId))) return undefined;
    }
    const facts = this.factsFor(file, file.agentId);
    if (file.translator) file.translator.setSubagent(facts);
    else file.translator = new FlightTranslator(flightKey(file.sessionId, file.agentId), file.sessionId, this.shared, emit, facts);
    return file.translator;
  }

  private factsFor(file: Tracked, agentId: string): SubagentFacts {
    const spawnId = file.meta?.spawnId ?? this.shared.agentSpawn.get(agentId);
    const enclosing = file.within[file.within.length - 1];
    return {
      agentId,
      parent:
        (spawnId !== undefined ? this.shared.spawnOwner.get(spawnId) : undefined) ??
        flightKey(file.sessionId, enclosing),
      spawnId,
      agentType: file.meta?.agentType,
      title: file.meta?.title,
      model: file.meta?.model,
    };
  }

  /** Let time pass for flights in the air, then hand over what was gathered. */
  private deliver(): void {
    if (this.stopped) return;
    const now = Date.now();
    for (const file of this.files.values()) {
      const translator = file.translator;
      if (!translator?.inTurn || this.dirty.has(file)) continue;
      translator.advance(now);
      if (file.agentId && translator.inTurn) this.settleSubagent(file, file.agentId, translator, now);
    }
    if (this.batch.length === 0) return;
    const events = this.batch;
    this.batch = [];
    events.sort((a, b) => a.t - b.t);
    this.sink.emit(events);
  }

  /** End a subagent whose own file does not say it ended. */
  private settleSubagent(file: Tracked, agentId: string, translator: FlightTranslator, now: number): void {
    const spawnId = file.meta?.spawnId ?? this.shared.agentSpawn.get(agentId);
    const done = spawnId !== undefined ? this.shared.spawnDone.get(spawnId) : undefined;
    // A subagent can be given more work after it reported back.
    const slack = 5_000;
    if (done && done.t >= translator.lastT - slack) {
      translator.finish(done.t, done.outcome);
      return;
    }
    const stoppedAt = this.shared.agentStopped.get(agentId);
    if (stoppedAt !== undefined && stoppedAt >= translator.lastT - slack) {
      translator.finish(stoppedAt, 'interrupted');
      return;
    }
    if (this.shared.exited.has(file.sessionId)) {
      translator.finish(translator.lastT, 'interrupted');
      return;
    }
    if (file.meta?.finished && !translator.hasOpenCalls && now - translator.lastT > TIMING.finishedQuietMs) {
      translator.finish(translator.lastT, 'done');
    }
  }

  private report(status: Omit<SourceStatus, 'id'>): void {
    const key = `${status.state}|${status.message ?? ''}`;
    if (key === this.statusKey || this.stopped) return;
    this.statusKey = key;
    this.sink.status({ id: 'claude-code', ...status });
  }
}

// --------------------------------------------------------------- helpers ----

async function list(folder: string): Promise<Dirent[]> {
  return fs.readdir(folder, { withFileTypes: true }).catch(() => []);
}

/**
 * `<project>/<session>.jsonl` or `<project>/<session>/subagents/**\/agent-<id>.jsonl`.
 * Anything else in the folder is not a session and is never opened.
 */
function identify(root: string, relative: string): FileId | undefined {
  if (!relative.endsWith('.jsonl')) return undefined;
  const parts = relative.split(/[\\/]/);
  const base = parts[parts.length - 1]!.slice(0, -'.jsonl'.length);
  const full = path.join(root, relative);
  if (parts.length === 2) return UUID.test(base) ? { path: full, sessionId: base, within: [] } : undefined;
  if (parts.length < 4 || parts[2] !== 'subagents' || !UUID.test(parts[1]!)) return undefined;
  const agentId = AGENT_FILE.exec(base)?.[1];
  if (!agentId) return undefined;
  const within = parts.slice(3, -1).flatMap((p) => AGENT_FILE.exec(p)?.[1] ?? []);
  return { path: full, sessionId: parts[1]!, agentId, within };
}

async function readMeta(jsonl: string): Promise<Meta | undefined> {
  try {
    const o = asObject(JSON.parse(await fs.readFile(jsonl.replace(/\.jsonl$/, '.meta.json'), 'utf8')));
    if (!o) return undefined;
    const depth = o['spawnDepth'];
    return {
      spawnId: asString(o['toolUseId']),
      agentType: cleanTitle(o['agentType']),
      title: cleanTitle(o['description']),
      model: asString(o['model']),
      depth: typeof depth === 'number' && depth > 0 && depth < 100 ? depth : 1,
      finished: o['finished'] === true,
    };
  } catch {
    // Not written yet, or caught halfway through a write.
    return undefined;
  }
}

/** The working folder in the first lines of a session file. */
async function firstCwd(file: string): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, 'r');
    const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead));
    return m ? asString(JSON.parse(m[1]!)) : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
