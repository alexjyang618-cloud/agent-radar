/**
 * Precise mode edits one file that is not ours: Claude Code's user settings.
 * Everything here is written to be safe with it.
 *
 *  - Only the user starts an install or uninstall. Nothing runs on its own.
 *  - The file is backed up before every change.
 *  - Our entries are merged beside whatever hooks are already there, and
 *    removed without touching anything else.
 *  - If the file is not valid JSON, we stop and say so. We never overwrite
 *    something we could not read.
 *  - Writes are atomic: a temp file, then a rename.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Every hook we install posts to a URL of this shape. That is how we find ours again. */
export const HOOK_URL_PATTERN = /^http:\/\/127\.0\.0\.1:\d{2,5}\/agent-radar\/[A-Za-z0-9_-]+$/;

/** Seconds Claude Code waits for us before carrying on. We answer in a millisecond. */
const HOOK_TIMEOUT_SECONDS = 2;

/**
 * The events we listen to, and why. Kept as small as possible: each one is a
 * request Claude Code makes to us, so fewer is kinder.
 */
export const HOOK_EVENTS: ReadonlyArray<{ event: string; matcher?: string }> = [
  // A tool call needs the user's permission. The immediate signal for a hold.
  { event: 'PermissionRequest' },
  // Later or different waits: a prompt left unanswered, an MCP form, a subagent asking.
  {
    event: 'Notification',
    matcher: 'permission_prompt|elicitation_dialog|elicitation_url_dialog|elicitation_complete|elicitation_response|agent_needs_input',
  },
  { event: 'Elicitation' },
  { event: 'ElicitationResult' },
  // The turn ended in an API error. The only reliable sign of a rate limit.
  { event: 'StopFailure' },
  // The session is over for good, which the session file never says.
  { event: 'SessionEnd' },
  // Carries the real context window size at the start of each turn.
  { event: 'UserPromptSubmit' },
];

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOurHook(hook: Json): boolean {
  return isObject(hook) && hook.type === 'http' && typeof hook.url === 'string' && HOOK_URL_PATTERN.test(hook.url);
}

/** True when any of our hooks is present. */
export function hasOurHooks(settings: JsonObject): boolean {
  return ourHookUrls(settings).length > 0;
}

/** The distinct URLs our hooks post to, as found in the settings. */
export function ourHookUrls(settings: JsonObject): string[] {
  const urls = new Set<string>();
  const hooks = settings.hooks;
  if (!isObject(hooks)) return [];
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) continue;
      for (const hook of group.hooks) {
        if (isOurHook(hook) && isObject(hook) && typeof hook.url === 'string') urls.add(hook.url);
      }
    }
  }
  return [...urls];
}

/** Remove every hook of ours, and any group or event list that empties as a result. */
export function removeOurHooks(settings: JsonObject): JsonObject {
  const next: JsonObject = { ...settings };
  const hooks = settings.hooks;
  if (isObject(hooks)) {
    const nextHooks: JsonObject = {};
    for (const [event, groups] of Object.entries(hooks)) {
      if (!Array.isArray(groups)) {
        nextHooks[event] = groups;
        continue;
      }
      const kept: Json[] = [];
      for (const group of groups) {
        if (!isObject(group) || !Array.isArray(group.hooks)) {
          kept.push(group);
          continue;
        }
        const remaining = group.hooks.filter((h) => !isOurHook(h));
        if (remaining.length === group.hooks.length) kept.push(group);
        else if (remaining.length > 0) kept.push({ ...group, hooks: remaining });
        // A group that held only our hook is dropped whole.
      }
      if (kept.length > 0) nextHooks[event] = kept;
    }
    if (Object.keys(nextHooks).length > 0) next.hooks = nextHooks;
    else delete next.hooks;
  }
  // If the user keeps an allow-list of hook URLs, take ours back out of it.
  const allowed = settings.allowedHttpHookUrls;
  if (Array.isArray(allowed)) {
    next.allowedHttpHookUrls = allowed.filter((u) => !(typeof u === 'string' && HOOK_URL_PATTERN.test(u)));
  }
  return next;
}

/**
 * True when the hooks section has the shape Claude Code documents: an object
 * whose values are lists. Anything else is left alone rather than rewritten.
 */
export function hooksShapeKnown(settings: JsonObject): boolean {
  const hooks = settings.hooks;
  if (hooks === undefined) return true;
  if (!isObject(hooks)) return false;
  return Object.values(hooks).every((groups) => Array.isArray(groups));
}

/** Add our hooks for `url`, replacing any older ones of ours. Everything else is kept as it is. */
export function addOurHooks(settings: JsonObject, url: string): JsonObject {
  if (!HOOK_URL_PATTERN.test(url)) throw new Error('bad hook url');
  // A hooks section we do not recognise is left exactly as it is.
  if (!hooksShapeKnown(settings)) return settings;
  const next = removeOurHooks(settings);
  const existing = next.hooks;
  const hooks: JsonObject = isObject(existing) ? { ...existing } : {};
  for (const { event, matcher } of HOOK_EVENTS) {
    const group: JsonObject = { hooks: [{ type: 'http', url, timeout: HOOK_TIMEOUT_SECONDS }] };
    if (matcher) group.matcher = matcher;
    const current = hooks[event];
    hooks[event] = Array.isArray(current) ? [...current, group] : [group];
  }
  next.hooks = hooks;
  // An allow-list, where one exists, has to name us or Claude Code will not call.
  const allowed = next.allowedHttpHookUrls;
  if (Array.isArray(allowed) && !allowed.includes(url)) next.allowedHttpHookUrls = [...allowed, url];
  return next;
}

export type ReadResult =
  | { ok: true; settings: JsonObject; exists: boolean; raw: string }
  | { ok: false; reason: 'invalid' | 'unreadable' };

export function readSettings(settingsPath: string): ReadResult {
  let raw: string;
  try {
    raw = fs.readFileSync(settingsPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, settings: {}, exists: false, raw: '' };
    return { ok: false, reason: 'unreadable' };
  }
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (text.trim() === '') return { ok: true, settings: {}, exists: true, raw };
  try {
    const parsed = JSON.parse(text) as Json;
    if (!isObject(parsed)) return { ok: false, reason: 'invalid' };
    return { ok: true, settings: parsed, exists: true, raw };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export interface ChangeResult {
  ok: boolean;
  /** Where the previous settings were saved, when there were any. */
  backupPath?: string;
  reason?: 'invalid' | 'unreadable' | 'unwritable';
  changed: boolean;
}

/**
 * Apply `change` to the settings file. Backs up first, writes atomically, and
 * does nothing at all if the result would be identical.
 */
export function changeSettings(
  settingsPath: string,
  backupDir: string,
  change: (settings: JsonObject) => JsonObject,
  now: Date = new Date(),
): ChangeResult {
  const read = readSettings(settingsPath);
  if (!read.ok) return { ok: false, reason: read.reason, changed: false };

  if (!hooksShapeKnown(read.settings)) return { ok: false, reason: 'invalid', changed: false };
  const next = change(read.settings);
  if (JSON.stringify(next) === JSON.stringify(read.settings)) return { ok: true, changed: false };

  let backupPath: string | undefined;
  try {
    if (read.exists) {
      fs.mkdirSync(backupDir, { recursive: true });
      backupPath = path.join(backupDir, `claude-settings-${stamp(now)}.json`);
      fs.writeFileSync(backupPath, read.raw);
    }
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const tmp = `${settingsPath}.agent-radar.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
      fs.renameSync(tmp, settingsPath);
    } catch (error) {
      // Never leave a copy of the settings lying beside the original.
      fs.rmSync(tmp, { force: true });
      throw error;
    }
  } catch {
    return { ok: false, reason: 'unwritable', backupPath, changed: false };
  }
  return { ok: true, backupPath, changed: true };
}
