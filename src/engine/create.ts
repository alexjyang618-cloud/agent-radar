/**
 * Wires the real sources into an Engine. Used by the Electron main process and
 * by the browser dev server, so both run exactly the same pipeline.
 */

import type { EngineMode } from '../core/events';
import { createClaudeCodeAdapter } from '../sources/claude-code';
import { createDemoAdapter } from '../sources/demo';
import { Engine } from './engine';

export interface CreateEngineOptions {
  dataDir: string;
  appVersion: string;
  initialMode?: EngineMode;
  claudeDir?: string;
}

export function createEngine(options: CreateEngineOptions): Engine {
  return new Engine({
    dataDir: options.dataDir,
    appVersion: options.appVersion,
    initialMode: options.initialMode,
    adapters: (mode) =>
      mode === 'demo' ? [createDemoAdapter()] : [createClaudeCodeAdapter({ claudeDir: options.claudeDir })],
  });
}
