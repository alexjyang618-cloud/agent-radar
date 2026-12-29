/**
 * Who is who: flight keys, and which project a path belongs to.
 *
 * Everything here works on the text of a path. Nothing opens, lists or stats a
 * project folder. Precise mode (Claude Code hooks) imports `flightKey` and
 * `projectFromCwd` so its events land on the same flights and airports.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Place, ProjectRef } from '../../core/events';

/** The session id for a main session, `<sessionId>/<agentId>` for a subagent. */
export function flightKey(sessionId: string, agentId?: string): string {
  return agentId ? `${sessionId}/${agentId}` : sessionId;
}

/** A path split into the project root it belongs to and what is left over. */
export interface FoldedPath {
  /** Project root with forward slashes, original letter case. */
  root: string;
  /** Path below the root (or below the worktree), forward slashes, '' for the root. */
  rest: string;
  /** True when the path was inside a worktree and was folded into its repository. */
  worktree: boolean;
  /**
   * T3 Code keeps worktrees away from the repository and records only its folder
   * name. When set, `root` is where T3 Code clones by default, and a known
   * project of this name elsewhere on the machine is a better match.
   */
  repoName?: string;
}

/** Forward slashes, no `.` or `..`, no trailing slash, upper-case drive letter. */
export function normalisePath(raw: string): string {
  let p = raw.trim().replace(/\//g, '\\');
  p = p.replace(/^\\\\\?\\(?!UNC\\)/i, '');
  // Git Bash spelling: /c/Users/... is C:\Users\...
  p = p.replace(/^\\([a-z])(?=\\|$)/i, '$1:');
  p = path.win32.normalize(p).replace(/\\/g, '/');
  if (/^[a-z]:/.test(p)) p = p.charAt(0).toUpperCase() + p.slice(1);
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

export function isAbsolutePath(p: string): boolean {
  return /^(?:[a-z]:[\\/]|[\\/])/i.test(p);
}

// The first match nearest the front of the path wins, so a worktree made from
// inside another worktree still folds to the outer repository.
const T3_WORKTREE = /^(.*?\/\.t3)\/worktrees\/([^/]+)\/[^/]+(?:\/(.*))?$/i;
const INNER_WORKTREE = /^(.+?)\/(?:\.claude\/worktrees|\.worktrees)\/[^/]+(?:\/(.*))?$/i;
const SIBLING_WORKTREE = /^(.*\/[^/]+?)[-._]worktrees\/[^/]+(?:\/(.*))?$/i;
// A home folder, on Windows or as seen from WSL or a Unix path.
const USER_HOME =
  /^(?:[a-z]:\/users|[a-z]:\/documents and settings|\/home|\/users|\/(?:mnt|cygdrive)\/[a-z]\/users|\/\/[^/]+\/(?:[^/]+\/)?home)\/[^/]+$/i;
const USER_CLAUDE = /^([a-z]:\/users\/[^/]+\/\.claude)\/(.+)$/i;
const REPO_CLAUDE = /^(.+?)\/(\.claude(?:\/.*)?)$/i;

/** Fold a path to its project root using only the shape of the path. */
export function foldPath(raw: string): FoldedPath {
  const p = normalisePath(raw);

  const t3 = T3_WORKTREE.exec(p);
  if (t3) {
    return { root: `${t3[1]!}/projects/${t3[2]!}`, rest: t3[3] ?? '', worktree: true, repoName: t3[2]! };
  }
  const inner = INNER_WORKTREE.exec(p);
  if (inner) return { root: inner[1]!, rest: inner[2] ?? '', worktree: true };
  const sibling = SIBLING_WORKTREE.exec(p);
  if (sibling) return { root: sibling[1]!, rest: sibling[2] ?? '', worktree: true };

  // Claude Code's own folder is one place, not one airport per subfolder. Its
  // subfolder names are encoded paths, which must not become airport names.
  const own = USER_CLAUDE.exec(p);
  if (own) return { root: own[1]!, rest: own[2]!, worktree: false };
  const settings = REPO_CLAUDE.exec(p);
  if (settings && !USER_HOME.test(settings[1]!)) return { root: settings[1]!, rest: settings[2]!, worktree: false };

  return { root: p, rest: '', worktree: false };
}

/** A user's home folder or a bare drive holds everything, so it owns nothing. */
function isSweeping(root: string): boolean {
  return USER_HOME.test(root) || /^(?:[a-z]:)?\/?$/i.test(root) || /^[a-z]:\/users$/i.test(root);
}

function refForRoot(root: string): ProjectRef {
  const key = `p${createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 12)}`;
  // A home folder is named after the person. That is not a project name.
  if (USER_HOME.test(root)) return { key, name: 'Home folder' };
  const last = root.split('/').filter(Boolean).pop() ?? '';
  return { key, name: /^[a-z]:$/i.test(last) ? `Drive ${last.charAt(0)}` : last || 'Unknown' };
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * The projects seen so far. Needed for two things a single path cannot answer:
 * which project owns a file outside the session's own folder, and where the
 * main checkout of a T3 Code worktree lives when it is not in T3 Code's folder.
 */
export class ProjectBook {
  /** Lower-case root -> reference. */
  private readonly roots = new Map<string, ProjectRef>();
  private readonly cache = new Map<string, ProjectRef>();

  /** Make a session's working folder a known project and return it. */
  learn(cwd: string): ProjectRef {
    const folded = foldPath(cwd);
    if (!folded.repoName) this.remember(folded.root);
    const ref = this.refOf(folded);
    if (folded.repoName && !this.elsewhere(folded.repoName)) this.remember(folded.root);
    return ref;
  }

  /** The project for a working folder, without adding it. */
  project(cwd: string): ProjectRef {
    return this.refOf(foldPath(cwd));
  }

  private remember(root: string): void {
    const id = root.toLowerCase();
    if (this.roots.has(id)) return;
    this.roots.set(id, refForRoot(root));
    this.cache.clear();
  }

  private refOf(folded: FoldedPath): ProjectRef {
    if (folded.repoName && !this.roots.has(folded.root.toLowerCase())) {
      const other = this.elsewhere(folded.repoName);
      if (other) return other;
    }
    return this.roots.get(folded.root.toLowerCase()) ?? refForRoot(folded.root);
  }

  /** The one known project with this folder name. Two candidates is no answer. */
  private elsewhere(repoName: string): ProjectRef | undefined {
    const want = slug(repoName);
    const t3 = `/.t3/projects/${repoName.toLowerCase()}`;
    let found: ProjectRef | undefined;
    for (const [root, ref] of this.roots) {
      if (root.endsWith(t3) || isSweeping(root) || slug(ref.name) !== want) continue;
      if (found) return undefined;
      found = ref;
    }
    return found;
  }

  /**
   * Where a file or folder is. The deepest known project that contains it wins;
   * outside all of them it is simply on this machine.
   * `folder` marks a search path, which names a folder rather than a file.
   */
  place(target: string, cwd: string, folder = false): Place {
    // Anything that is not plainly a path inside a folder (a URL, a drive-relative
    // path, a quoted or padded string, a home shortcut) is treated as elsewhere
    // on the machine, so nothing odd can be passed on as a file name.
    const tidy = target.trim();
    if (tidy !== target || /^["'~%]|^[a-z][a-z0-9+.-]*:(?![\\/])|^[a-z][a-z0-9+.-]+:/i.test(tidy)) return { kind: 'disk' };
    const abs = isAbsolutePath(target) ? target : `${cwd}/${target}`;
    const folded = foldPath(abs);
    let project: ProjectRef | undefined;
    let rest = folded.rest;

    if (folded.worktree) {
      const ref = this.refOf(folded);
      if (this.isKnown(ref)) project = ref;
    } else {
      const full = folded.rest ? `${folded.root}/${folded.rest}` : folded.root;
      let end = full.length;
      while (end > 0) {
        const candidate = full.slice(0, end);
        const ref = this.roots.get(candidate.toLowerCase());
        if (ref && !isSweeping(candidate)) {
          project = ref;
          rest = full.slice(end + 1);
          break;
        }
        end = full.lastIndexOf('/', end - 1);
      }
    }
    if (!project) return { kind: 'disk' };
    if (!rest) return { kind: 'project', project };
    // What is left must be a plain relative path.
    if (/[:*?"<>|]|^\.\.(?:\/|$)|\/\.\.(?:\/|$)/.test(rest)) return { kind: 'project', project };

    const parts = rest.split('/');
    if (folder) {
      // `src` is a folder, `package.json` at the root is not an area.
      const first = parts[0]!;
      const isRootFile = parts.length === 1 && /.\.[a-z0-9]+$/i.test(first);
      return isRootFile ? { kind: 'project', project } : { kind: 'project', project, area: first };
    }
    return parts.length > 1
      ? { kind: 'project', project, area: parts[0]!, file: rest }
      : { kind: 'project', project, file: rest };
  }

  private isKnown(ref: ProjectRef): boolean {
    let hit = this.cache.get(ref.key);
    if (hit) return true;
    for (const known of this.roots.values()) if (known.key === ref.key) hit = known;
    if (hit) this.cache.set(ref.key, hit);
    return hit !== undefined;
  }

  /** True when `cwd` sits at or below the project root of `home`. */
  isInside(cwd: string, home: string): boolean {
    const a = foldPath(cwd);
    const b = foldPath(home);
    if (this.refOf(a).key === this.refOf(b).key) return true;
    const root = b.root.toLowerCase();
    return !isSweeping(root) && a.root.toLowerCase().startsWith(`${root}/`);
  }
}

/**
 * The project for a session's working folder, from the path alone. Pass the
 * reader's `ProjectBook` when there is one, so a T3 Code worktree whose main
 * checkout lives outside `~/.t3/projects` still finds it.
 */
export function projectFromCwd(cwd: string, book?: ProjectBook): ProjectRef {
  return book ? book.project(cwd) : refForRoot(foldPath(cwd).root);
}
