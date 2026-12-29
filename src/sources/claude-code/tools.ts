/**
 * Reading a tool call: what to call it and where it takes the plane.
 *
 * This is the one place that looks inside a tool's input. Only a project
 * folder, a project-relative file name, a bare hostname or an MCP server name
 * may leave it. Commands, prompts, queries and URLs never do.
 */

import type { Place } from '../../core/events';
import type { ProjectBook } from './identity';

export type JsonObject = Record<string, unknown>;

export function asObject(v: unknown): JsonObject | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : undefined;
}

export function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export interface ToolCall {
  /** Display name. */
  tool: string;
  place: Place;
  spawns: boolean;
}

/** Tools whose input names one file. */
const FILE_TOOLS: Record<string, string> = {
  Read: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  NotebookRead: 'notebook_path',
};
/** Tools whose input may name a folder to search. */
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'LS']);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell']);

const HERE: Place = { kind: 'here' };

export function isMcp(name: string): boolean {
  return name.startsWith('mcp__');
}

export function readToolCall(name: string, input: JsonObject, cwd: string, book: ProjectBook): ToolCall {
  if (isMcp(name)) {
    const { server, tool } = mcpNames(name);
    return { tool: server, place: { kind: 'mcp', server, tool }, spawns: false };
  }
  const tool = name.replace(/[^\w .-]/g, '').slice(0, 40) || 'Tool';
  if (name === 'Agent' || name === 'Task') return { tool, place: HERE, spawns: true };

  const fileKey = Object.hasOwn(FILE_TOOLS, name) ? FILE_TOOLS[name] : undefined;
  if (fileKey) {
    const target = asString(input[fileKey]);
    return { tool, place: target ? book.place(target, cwd) : HERE, spawns: false };
  }
  if (SEARCH_TOOLS.has(name)) {
    const target = asString(input['path']);
    return { tool, place: target ? book.place(target, cwd, true) : HERE, spawns: false };
  }
  if (name === 'WebFetch') return { tool, place: webPlace(asString(input['url'])), spawns: false };
  if (name === 'WebSearch') return { tool, place: { kind: 'web' }, spawns: false };
  return { tool, place: HERE, spawns: false };
}

function webPlace(url: string | undefined): Place {
  if (!url) return { kind: 'web' };
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname;
    return host ? { kind: 'web', host } : { kind: 'web' };
  } catch {
    return { kind: 'web' };
  }
}

const VERBS = new Set(
  'add append apply batch cancel check clear close copy create delete describe download edit execute export fetch find get import insert list move open post publish query read remove rename reply request respond run save search send set share start stop submit suggest update upload view watch write'.split(' '),
);

/**
 * `mcp__<server>__<tool>`. Servers connected through a claude.ai account can
 * appear as a bare UUID. No line in the file gives those a name, so the name
 * comes from the tool when it carries one ("notion-fetch"), and otherwise from
 * the first characters of the id, which at least stays the same.
 */
export function mcpNames(name: string): { server: string; tool?: string } {
  const body = name.slice('mcp__'.length);
  const cut = body.indexOf('__');
  const rawServer = cut >= 0 ? body.slice(0, cut) : body;
  const tool = cut >= 0 ? body.slice(cut + 2) : '';
  const clean = (s: string) => s.replace(/[^\w .-]/g, '').slice(0, 40);
  let server: string;
  if (/^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(rawServer)) {
    const brand = /^([a-z][a-z0-9]{2,})-/i.exec(tool)?.[1]?.toLowerCase();
    server =
      brand && !VERBS.has(brand)
        ? brand.charAt(0).toUpperCase() + brand.slice(1)
        : `Connector ${rawServer.slice(0, 4).toLowerCase()}`;
  } else {
    server = clean(rawServer.replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_(?=.)/, '').replace(/_/g, ' ').trim());
  }
  return { server: server || 'MCP', tool: clean(tool) || undefined };
}

// ------------------------------------------------------- permission waits ----

/** Every word that may start a command that only looks. */
const LOOKING = new Set(
  'awk basename bat cat cd cut date df diff dir dirname du echo env false fd file find gc gci gi grep head hostname jq less ls measure-object more nl od printf ps pwd readlink realpath rg sed select select-object select-string set-location sleep sort sort-object stat tail tasklist test tr tree true type uname uniq wc where where-object whereis which whoami xargs'.split(' '),
);
const GIT_LOOKING = /^git\s+(?:-C\s+\S+\s+|--no-pager\s+)*(?:blame|branch|cat-file|config|describe|diff|grep|log|ls-files|ls-remote|ls-tree|remote|rev-list|rev-parse|shortlog|show|stash list|status|tag|worktree list)\b/i;

/**
 * True when a command might be one Claude Code treats as read only. Those never
 * get a `call-started` line, so its absence says nothing. Errs towards true.
 * The command is examined here and goes no further.
 */
export function mayBeReadOnly(command: string): boolean {
  const segments = command.split(/\|\|?|&&?|;|\r?\n|\$\(|`|[(){}]/);
  for (const segment of segments) {
    const s = segment.trim().replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, '');
    if (!s || s.startsWith('#') || s.startsWith('$') || s.startsWith('-')) continue;
    if (GIT_LOOKING.test(s)) continue;
    const word = /^["']?([^\s"']+)/.exec(s)?.[1]?.toLowerCase() ?? '';
    if (!LOOKING.has(word) && !/^get-/.test(word)) return false;
  }
  return true;
}

/** Permission modes in which Claude Code stops and asks. */
const ASKING_MODES = new Set(['default', 'acceptEdits', 'plan']);

/**
 * Whether silence from this call would mean it is waiting for permission. That
 * needs three things: a mode that asks, a Claude Code that writes
 * `call-started`, and a tool that always gets one.
 */
export function silenceMeansWaiting(
  name: string,
  input: JsonObject,
  mode: string | undefined,
  writesStarts: boolean,
  toolsSeenStarting: ReadonlySet<string>,
): boolean {
  if (!mode || !ASKING_MODES.has(mode) || !writesStarts) return false;
  if (EDIT_TOOLS.has(name)) return mode !== 'acceptEdits';
  if (SHELLS.has(name)) {
    const command = asString(input['command']);
    return command !== undefined && !mayBeReadOnly(command);
  }
  return isMcp(name) && toolsSeenStarting.has(name);
}
