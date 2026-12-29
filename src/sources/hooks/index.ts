/**
 * Precise mode.
 *
 * Session files do not say when an agent is waiting for permission. Claude
 * Code hooks do. When the user installs Precise mode, Claude Code posts a
 * small notice to this app on 127.0.0.1 at the moments that matter, and those
 * become certain `hold` events instead of guesses.
 *
 * It is never installed automatically. If the app is closed, Claude Code gets
 * a refused connection, treats it as a non-blocking error and carries on.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { PreciseState, RadarEvent } from '../../core/events';
import type { SourceAdapter, SourceSink, SourceStartOptions } from '../types';
import { addOurHooks, changeSettings, ourHookUrls, readSettings, removeOurHooks } from './settings';
import { translateHook, type Identity } from './translate';

export interface PreciseOptions {
  /** The app's own data folder. Backups, the port and token, and past hook events live here. */
  dataDir: string;
  /** Claude Code's config folder. Defaults to CLAUDE_CONFIG_DIR, then `~/.claude`. */
  claudeDir?: string;
  identity: Identity;
}

export interface PreciseMode {
  /** Feeds hook events into the engine alongside the session-file reader. */
  adapter: SourceAdapter;
  controls: {
    state(): Promise<PreciseState>;
    install(): Promise<PreciseState>;
    uninstall(): Promise<PreciseState>;
  };
}

interface Config {
  port: number;
  token: string;
}

const PREFERRED_PORT = 47615;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const KEEP_EVENTS_MS = 8 * 24 * 60 * 60 * 1000;

const urlFor = (c: Config): string => `http://127.0.0.1:${c.port}/agent-radar/${c.token}`;

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** A port nothing is listening on. Prefers one fixed number so reinstalls are rare. */
function findPort(): Promise<number> {
  const attempt = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const probe = http.createServer();
      probe.once('error', reject);
      probe.listen(port, '127.0.0.1', () => {
        const actual = (probe.address() as AddressInfo).port;
        probe.close(() => resolve(actual));
      });
    });
  return attempt(PREFERRED_PORT).catch(() => attempt(0));
}

export function createPreciseMode(options: PreciseOptions): PreciseMode {
  const claudeDir = options.claudeDir ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  const settingsPath = path.join(claudeDir, 'settings.json');
  const configPath = path.join(options.dataDir, 'precise.json');
  const eventsPath = path.join(options.dataDir, 'precise-events.jsonl');
  const backupDir = path.join(options.dataDir, 'backups');

  let server: http.Server | null = null;
  let sink: SourceSink | null = null;
  let listenProblem: string | undefined;

  // ------------------------------------------------------------- config ----

  function loadConfig(): Config | null {
    try {
      const c = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<Config>;
      if (typeof c.port === 'number' && typeof c.token === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(c.token)) {
        return { port: c.port, token: c.token };
      }
    } catch {
      // No config yet.
    }
    return null;
  }

  function saveConfig(c: Config): void {
    fs.mkdirSync(options.dataDir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(c));
  }

  // ----------------------------------------------------------- receiver ----

  function record(events: RadarEvent[]): void {
    if (events.length === 0) return;
    sink?.emit(events);
    // Kept so replay still has the holds after a restart. These are our own
    // translated events, never the hook payload.
    try {
      fs.mkdirSync(options.dataDir, { recursive: true });
      fs.appendFileSync(eventsPath, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    } catch {
      // Losing replay history for hooks is not worth interrupting anything.
    }
  }

  function handle(req: http.IncomingMessage, res: http.ServerResponse, config: Config): void {
    // Answer at once. Claude Code is waiting on this, and nothing we do with
    // the notice should ever slow an agent down.
    const reply = (code: number) => {
      res.writeHead(code, { 'Content-Length': '0', Connection: 'close' });
      res.end();
    };
    const host = req.headers.host ?? '';
    const expected = `/agent-radar/${config.token}`;
    const fromBrowser = req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined;
    if (
      req.method !== 'POST' ||
      fromBrowser ||
      (host !== `127.0.0.1:${config.port}` && host !== `localhost:${config.port}`) ||
      !safeEqual(req.url ?? '', expected)
    ) {
      reply(404);
      req.destroy();
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on('end', () => {
      reply(204);
      if (tooLarge) return;
      try {
        const payload: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        record(translateHook(payload, Date.now(), options.identity));
      } catch {
        // Not JSON, or not a shape we know. Ignore it.
      }
    });
    req.on('error', () => undefined);
  }

  function listen(config: Config): Promise<void> {
    return new Promise((resolve) => {
      if (server) return resolve();
      const s = http.createServer((req, res) => handle(req, res, config));
      s.once('error', () => {
        listenProblem = 'Precise mode is installed, but its local port is in use. Remove it and install it again.';
        resolve();
      });
      s.listen(config.port, '127.0.0.1', () => {
        server = s;
        listenProblem = undefined;
        resolve();
      });
    });
  }

  function close(): Promise<void> {
    return new Promise((resolve) => {
      const s = server;
      server = null;
      if (!s) return resolve();
      s.close(() => resolve());
      s.closeAllConnections();
    });
  }

  // -------------------------------------------------------------- state ----

  function currentState(extra?: string): PreciseState {
    // Claude Code's settings are opened only if Precise mode has ever been
    // turned on from this copy. Otherwise there is nothing of ours to find.
    if (!loadConfig()) return { installed: false, message: extra };
    const read = readSettings(settingsPath);
    if (!read.ok) {
      return { installed: false, message: 'Claude Code settings could not be read, so nothing was changed.' };
    }
    const urls = ourHookUrls(read.settings);
    const config = loadConfig();
    if (urls.length === 0) return { installed: false, message: extra };
    if (!config || !urls.includes(urlFor(config))) {
      return { installed: true, message: 'The installed hooks are out of date. Turn Precise mode off, then on again.' };
    }
    return { installed: true, message: extra ?? listenProblem };
  }

  // No path is given: it would carry the user's name to the window.
  const backupNote = (backupPath?: string): string =>
    backupPath ? " Your previous settings were saved in Agent Radar's data folder, under backups." : '';

  const controls: PreciseMode['controls'] = {
    async state() {
      return currentState();
    },

    async install() {
      let config = loadConfig();
      // A port that would not open last time is not tried again.
      if (config && listenProblem) config = null;
      if (!config) {
        config = { port: await findPort(), token: crypto.randomBytes(24).toString('base64url') };
        try {
          saveConfig(config);
        } catch {
          return { installed: false, message: 'Agent Radar could not write to its own data folder.' };
        }
      }
      const url = urlFor(config);
      const result = changeSettings(settingsPath, backupDir, (s) => addOurHooks(s, url));
      if (!result.ok) {
        const why =
          result.reason === 'invalid'
            ? 'Claude Code settings are not valid JSON, so nothing was changed.'
            : result.reason === 'unreadable'
              ? 'Claude Code settings could not be read, so nothing was changed.'
              : 'Claude Code settings could not be written. Nothing was changed.';
        return { installed: false, message: why };
      }
      await listen(config);
      const message = result.changed
        ? `Precise mode is on. It applies to Claude Code sessions started from now.${backupNote(result.backupPath)}`
        : 'Precise mode was already on.';
      return currentState(listenProblem ?? message);
    },

    async uninstall() {
      const result = changeSettings(settingsPath, backupDir, removeOurHooks);
      if (!result.ok) {
        return { ...currentState(), message: 'Claude Code settings could not be changed. Nothing was removed.' };
      }
      await close();
      // Forget the port and token, so the next install starts clean.
      try {
        fs.rmSync(configPath, { force: true });
      } catch {
        // Not important.
      }
      listenProblem = undefined;
      return currentState(
        result.changed ? `Precise mode is off. Your other hooks were not touched.${backupNote(result.backupPath)}` : undefined,
      );
    },
  };

  // ------------------------------------------------------------ adapter ----

  function loadPastEvents(since: number): RadarEvent[] {
    let text: string;
    try {
      text = fs.readFileSync(eventsPath, 'utf8');
    } catch {
      return [];
    }
    const cutoff = Date.now() - KEEP_EVENTS_MS;
    const kept: string[] = [];
    const out: RadarEvent[] = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const e = JSON.parse(line) as RadarEvent;
        if (typeof e.t !== 'number' || typeof e.flight !== 'string' || typeof e.kind !== 'string') continue;
        if (e.t >= cutoff) kept.push(line);
        if (e.t >= since) out.push(e);
      } catch {
        // Skip a damaged line.
      }
    }
    // Drop what has aged out, so the file stays small.
    if (kept.length < text.split('\n').filter(Boolean).length) {
      try {
        fs.writeFileSync(eventsPath, kept.length ? kept.join('\n') + '\n' : '');
      } catch {
        // Not important.
      }
    }
    return out;
  }

  const adapter: SourceAdapter = {
    id: 'claude-code',
    async start(target: SourceSink, startOptions: SourceStartOptions): Promise<void> {
      sink = target;
      const past = loadPastEvents(startOptions.since);
      if (past.length) target.emit(past);
      const config = loadConfig();
      if (config && currentState().installed) await listen(config);
    },
    async stop(): Promise<void> {
      sink = null;
      await close();
    },
  };

  return { adapter, controls };
}
