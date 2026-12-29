/**
 * Wires the real sources into an Engine. Used by the Electron main process and
 * by the browser dev server, so both run exactly the same pipeline.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineMode } from '../core/events';
import { createClaudeCodeAdapter, flightKey, projectFromCwd } from '../sources/claude-code';
import { createDemoAdapter } from '../sources/demo';
import { createPreciseMode } from '../sources/hooks';
import { Engine } from './engine';

export interface CreateEngineOptions {
  dataDir: string;
  appVersion: string;
  initialMode?: EngineMode;
  claudeDir?: string;
}

/** Claude Code's config folder: the given one, CLAUDE_CONFIG_DIR, or `~/.claude`. */
export function resolveClaudeDir(given?: string): string {
  return given ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
}

/**
 * Live, unless Claude Code has never run on this machine. Then there would be
 * nothing to see, so the app opens on the demo day, which is labelled as one.
 */
function defaultMode(claudeDir: string): EngineMode {
  try {
    return fs.statSync(path.join(claudeDir, 'projects')).isDirectory() ? 'live' : 'demo';
  } catch {
    return 'demo';
  }
}

export function createEngine(options: CreateEngineOptions): Engine {
  const claudeDir = resolveClaudeDir(options.claudeDir);
  // Precise mode shares the reader's flight keys and project identity, so a
  // hook notice lands on the same flight as the session file.
  const precise = createPreciseMode({
    dataDir: options.dataDir,
    claudeDir,
    identity: { flightKey, projectFromCwd: (cwd) => projectFromCwd(cwd) },
  });
  return new Engine({
    dataDir: options.dataDir,
    precise: precise.controls,
    appVersion: options.appVersion,
    initialMode: options.initialMode ?? defaultMode(claudeDir),
    adapters: (mode) =>
      mode === 'demo' ? [createDemoAdapter()] : [createClaudeCodeAdapter({ claudeDir }), precise.adapter],
  });
}
