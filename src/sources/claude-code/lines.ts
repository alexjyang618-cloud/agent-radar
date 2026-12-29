/**
 * Reading appended lines from a file another program is writing.
 *
 * Files are opened read only for the moment of the read. On Windows Node opens
 * with full sharing, so Claude Code can write, rename or delete meanwhile.
 */

import fs from 'node:fs/promises';
import { asObject, type JsonObject } from './tools';

const CHUNK = 1024 * 1024;
/** A single line longer than this is dropped rather than held in memory. */
const MAX_LINE = 64 * 1024 * 1024;
const NEWLINE = 10;

/** Line types the translator uses. The rest are skipped without parsing. */
const WANTED = new Set([
  'user',
  'assistant',
  'system',
  'call-started',
  'permission-mode',
  'ai-title',
  'custom-title',
  'relocated',
  'cost-state',
]);
const LEADING_TYPE = /^\{"type":"([^"\\]*)"/;
const LEADING_ATTACHMENT =
  /^\{"parentUuid":(?:null|"[^"\\]*"),"isSidechain":(?:true|false),(?:"agentId":"[^"\\]*",)?"attachment":/;

/**
 * Parse one line, or return undefined for one that is not needed or not whole.
 * The skip looks only at the first keys of the object, so text inside a
 * message can never be mistaken for them. An unfamiliar key order just means a
 * full parse.
 */
export function parseLine(buf: Buffer, start = 0, end = buf.length): JsonObject | undefined {
  while (end > start && buf[end - 1]! <= 32) end--;
  while (start < end && buf[start]! <= 32) start++;
  if (end - start < 2 || buf[start] !== 0x7b || buf[end - 1] !== 0x7d) return undefined;
  const head = buf.toString('latin1', start, Math.min(end, start + 200));
  const type = LEADING_TYPE.exec(head)?.[1];
  if (type !== undefined ? !WANTED.has(type) : LEADING_ATTACHMENT.test(head)) return undefined;
  try {
    const o = asObject(JSON.parse(buf.toString('utf8', start, end)));
    return o && typeof o['type'] === 'string' && WANTED.has(o['type']) ? o : undefined;
  } catch {
    return undefined;
  }
}

/** Gives the event loop a turn when a stretch of work has gone on too long. */
export class Breather {
  private since = performance.now();
  async pause(): Promise<void> {
    if (performance.now() - this.since < 12) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.since = performance.now();
  }
}

/** Follows one growing file, handing over whole lines once each. */
export class LineTail {
  /** Bytes read so far. */
  offset = 0;
  private parts: Buffer[] = [];
  private held = 0;
  private dropping = false;

  constructor(readonly path: string) {}

  /** Read everything new. Missing or locked files read as nothing new. */
  async read(onLine: (o: JsonObject) => void, breather: Breather, stopped: () => boolean): Promise<void> {
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(this.path, 'r');
      if ((await handle.stat()).size < this.offset) this.restart();
      for (;;) {
        if (stopped()) return;
        const chunk = Buffer.allocUnsafe(CHUNK);
        const { bytesRead } = await handle.read(chunk, 0, CHUNK, this.offset);
        if (bytesRead === 0) return;
        this.offset += bytesRead;
        await this.split(chunk.subarray(0, bytesRead), onLine, breather);
      }
    } catch {
      // Deleted, or briefly unreadable. The next poll tries again.
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  /** The file got shorter, so it was rewritten. Repeated lines are caught by uuid. */
  private restart(): void {
    this.offset = 0;
    this.parts = [];
    this.held = 0;
    this.dropping = false;
  }

  private async split(chunk: Buffer, onLine: (o: JsonObject) => void, breather: Breather): Promise<void> {
    let start = 0;
    for (;;) {
      const nl = chunk.indexOf(NEWLINE, start);
      if (nl < 0) break;
      let o: JsonObject | undefined;
      if (this.dropping) this.dropping = false;
      else if (this.held > 0) {
        this.parts.push(chunk.subarray(start, nl));
        o = parseLine(Buffer.concat(this.parts));
      } else o = parseLine(chunk, start, nl);
      this.parts = [];
      this.held = 0;
      start = nl + 1;
      if (o) onLine(o);
      await breather.pause();
    }
    if (start < chunk.length && !this.dropping) {
      const rest = chunk.subarray(start);
      this.held += rest.length;
      if (this.held > MAX_LINE) {
        this.dropping = true;
        this.parts = [];
        this.held = 0;
      } else {
        // Copied, so a few held bytes do not keep a whole chunk alive.
        this.parts.push(rest.length < CHUNK / 2 ? Buffer.from(rest) : rest);
      }
    }
  }
}
