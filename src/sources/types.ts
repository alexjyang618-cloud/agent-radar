/**
 * A source adapter turns one tool's records into RadarEvents.
 *
 * Only Claude Code exists today. Codex or anything else is added by writing
 * another adapter; nothing else in the app changes.
 *
 * Adapters run in the main process (Node). They read. They never write to the
 * thing they are reading, never log record contents, and never throw on data
 * they do not recognise.
 */

import type { RadarEvent, SourceId, SourceStatus } from '../core/events';

export interface SourceSink {
  /** Deliver events. Within one flight they must be in time order. */
  emit(events: RadarEvent[]): void;
  /** Report a change in the source's health. */
  status(status: SourceStatus): void;
}

export interface SourceStartOptions {
  /** Load history back to this time (epoch ms) before going live. */
  since: number;
}

export interface SourceAdapter {
  readonly id: SourceId;
  /**
   * Read history, deliver it as one `emit` sorted by time, then keep delivering
   * new events as they happen. Resolves once history has been delivered.
   */
  start(sink: SourceSink, options: SourceStartOptions): Promise<void>;
  /** Stop watching and release every handle. Safe to call twice. */
  stop(): Promise<void>;
}
