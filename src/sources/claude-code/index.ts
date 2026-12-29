/**
 * Claude Code source. PLACEHOLDER: reports that nothing is being read.
 * The real adapter replaces this file. Keep the export name and signature.
 */

import type { SourceAdapter, SourceSink } from '../types';

export interface ClaudeCodeAdapterOptions {
  /** Claude Code's config folder. Defaults to `~/.claude`. Read only. */
  claudeDir?: string;
}

export function createClaudeCodeAdapter(_options: ClaudeCodeAdapterOptions = {}): SourceAdapter {
  return {
    id: 'claude-code',
    async start(sink: SourceSink): Promise<void> {
      sink.status({ id: 'claude-code', state: 'empty', message: 'The Claude Code reader is not built yet.' });
    },
    async stop(): Promise<void> {},
  };
}
