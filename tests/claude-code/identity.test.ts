import { describe, expect, it } from 'vitest';
import { ProjectBook, flightKey, foldPath, projectFromCwd } from '../../src/sources/claude-code/identity';

const key = (p: string) => projectFromCwd(p).key;

describe('flight keys', () => {
  it('names a session and its subagents', () => {
    expect(flightKey('s1')).toBe('s1');
    expect(flightKey('s1', 'a1')).toBe('s1/a1');
  });
});

describe('worktree folding', () => {
  const repo = 'C:\\code\\harbour-lights';
  it.each([
    ['the same folder in another case', 'c:\\CODE\\Harbour-Lights'],
    ['forward slashes and a trailing one', 'C:/code/harbour-lights/'],
    ['Git Bash spelling', '/c/code/harbour-lights'],
    ['the long path prefix', '\\\\?\\C:\\code\\harbour-lights'],
    ['.claude/worktrees', `${repo}\\.claude\\worktrees\\brave-otter`],
    ['deep inside .claude/worktrees', `${repo}\\.claude\\worktrees\\brave-otter\\src\\ui`],
    ['.worktrees', `${repo}\\.worktrees\\fix-tides`],
    ['a sibling -worktrees folder', 'C:\\code\\harbour-lights-worktrees\\fix-tides'],
    ['a sibling .worktrees folder', 'C:\\code\\harbour-lights.worktrees\\fix-tides'],
    ['the repository\'s own .claude folder', `${repo}\\.claude\\skills\\x`],
  ])('folds %s', (_name, cwd) => {
    expect(key(cwd)).toBe(key(repo));
  });

  it('folds T3 Code worktrees into the T3 Code checkout', () => {
    const main = 'C:\\Users\\sam\\.t3\\projects\\tide-tables';
    const tree = 'C:\\Users\\sam\\.t3\\worktrees\\tide-tables\\t3-0a1b2c3d-0123456789abcdef';
    expect(projectFromCwd(tree)).toEqual(projectFromCwd(main));
    expect(projectFromCwd(`${tree}\\src`)).toEqual(projectFromCwd(main));
    expect(projectFromCwd(tree).name).toBe('tide-tables');
  });

  it('finds a T3 Code repository that lives elsewhere once it is known', () => {
    const tree = 'C:\\Users\\sam\\.t3\\worktrees\\tide-tables\\t3-0a1b2c3d-0123456789abcdef';
    const book = new ProjectBook();
    const real = book.learn('D:\\work\\Tide-Tables');
    expect(book.learn(tree)).toEqual(real);
    expect(projectFromCwd(tree, book)).toEqual(real);
    // Two folders of that name: no way to tell, so neither is chosen.
    book.learn('E:\\other\\tide-tables');
    expect(book.project(tree)).toEqual(projectFromCwd(tree));
  });

  it('keeps different repositories and similar names apart', () => {
    expect(key('C:\\code\\a')).not.toBe(key('C:\\code\\b'));
    expect(key('C:\\code\\worktrees')).not.toBe(key('C:\\code'));
    expect(foldPath('C:\\code\\worktrees\\x').worktree).toBe(false);
    expect(key('C:\\code\\harbour-lights\\packages\\web')).not.toBe(key('C:\\code\\harbour-lights'));
  });

  it('never puts a path or a user name in the reference', () => {
    const home = projectFromCwd('C:\\Users\\sam');
    expect(home.name).toBe('Home folder');
    expect(home.key).toMatch(/^p[0-9a-f]{12}$/);
    expect(projectFromCwd('C:\\Users\\sam\\.claude\\projects\\C--Users-sam-secret').name).toBe('.claude');
    expect(projectFromCwd('C:\\').name).toBe('Drive C');
  });
});

describe('places', () => {
  const cwd = 'C:\\code\\harbour-lights';
  const book = new ProjectBook();
  const home = book.learn(cwd);
  const other = book.learn('C:\\code\\tide-tables');
  const nested = book.learn('C:\\code\\harbour-lights\\packages\\web');
  book.learn('C:\\Users\\sam');

  it('gives folder and project-relative file', () => {
    expect(book.place(`${cwd}\\src\\ui\\lamp.ts`, cwd)).toEqual({ kind: 'project', project: home, area: 'src', file: 'src/ui/lamp.ts' });
    expect(book.place('src/lamp.ts', cwd)).toEqual({ kind: 'project', project: home, area: 'src', file: 'src/lamp.ts' });
    expect(book.place(`${cwd}\\README.md`, cwd)).toEqual({ kind: 'project', project: home, file: 'README.md' });
  });
  it('uses the other project for a file inside it', () => {
    expect(book.place('C:\\code\\tide-tables\\lib\\moon.ts', cwd)).toEqual({ kind: 'project', project: other, area: 'lib', file: 'lib/moon.ts' });
    expect(book.place('..\\tide-tables\\lib\\moon.ts', cwd)).toMatchObject({ project: other });
  });
  it('gives a nested project its own files', () => {
    expect(book.place(`${cwd}\\packages\\web\\app\\a.ts`, cwd)).toMatchObject({ project: nested, area: 'app' });
  });
  it('drops the worktree from a file path', () => {
    expect(book.place(`${cwd}\\.claude\\worktrees\\otter\\src\\a.ts`, cwd)).toEqual({ kind: 'project', project: home, area: 'src', file: 'src/a.ts' });
  });
  it('calls everything else the local disk, even under a known home folder', () => {
    expect(book.place('D:\\elsewhere\\x.txt', cwd)).toEqual({ kind: 'disk' });
    expect(book.place('C:\\Users\\sam\\notes.txt', cwd)).toEqual({ kind: 'disk' });
    expect(book.place('C:\\code\\harbour-lights-old\\x.ts', cwd)).toEqual({ kind: 'disk' });
  });
  it('treats a search path as a folder', () => {
    expect(book.place(`${cwd}\\src`, cwd, true)).toEqual({ kind: 'project', project: home, area: 'src' });
    expect(book.place(`${cwd}\\package.json`, cwd, true)).toEqual({ kind: 'project', project: home });
    expect(book.place(cwd, cwd, true)).toEqual({ kind: 'project', project: home });
  });
});
