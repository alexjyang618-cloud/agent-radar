import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RadarEvent } from '../src/core/events';
import { buildHistory, flightAt } from '../src/core/world';
import { createPreciseMode } from '../src/sources/hooks';
import {
  HOOK_EVENTS,
  addOurHooks,
  changeSettings,
  hasOurHooks,
  ourHookUrls,
  removeOurHooks,
  type JsonObject,
} from '../src/sources/hooks/settings';
import { translateHook, type Identity } from '../src/sources/hooks/translate';

// Everything here runs in a scratch folder inside the repository. The real
// Claude Code settings are never touched.
const scratch = (): string => {
  const root = path.resolve('tmp');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'hooks-test-'));
};
const identity: Identity = {
  flightKey: (session, agent) => (agent ? `${session}/${agent}` : session),
  projectFromCwd: (cwd) => ({ key: `k:${cwd.toLowerCase()}`, name: cwd.split(/[\\/]/).pop() ?? cwd }),
};

const URL_A = 'http://127.0.0.1:47615/agent-radar/token-aaaaaaaaaaaaaaaa';
const URL_B = 'http://127.0.0.1:50001/agent-radar/token-bbbbbbbbbbbbbbbb';

describe('merging into Claude Code settings', () => {
  const mine: JsonObject & { hooks: { Stop: unknown[]; Notification: unknown[] } } = {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }],
      Notification: [{ matcher: 'idle_prompt', hooks: [{ type: 'command', command: 'beep' }] }],
    },
  };

  it('adds our hooks beside existing ones and keeps everything else', () => {
    const next = addOurHooks(mine, URL_A);
    expect(next.model).toBe('opus');
    expect(next.permissions).toEqual(mine.permissions);
    const hooks = next.hooks as Record<string, unknown[]>;
    expect(hooks.Stop).toEqual(mine.hooks.Stop);
    expect(hooks.Notification).toHaveLength(2);
    expect(hooks.Notification![0]).toEqual(mine.hooks.Notification[0]);
    for (const { event } of HOOK_EVENTS) expect(hooks[event]).toBeDefined();
    expect(ourHookUrls(next)).toEqual([URL_A]);
  });

  it('does not change the settings it was given', () => {
    const before = JSON.stringify(mine);
    addOurHooks(mine, URL_A);
    removeOurHooks(addOurHooks(mine, URL_A));
    expect(JSON.stringify(mine)).toBe(before);
  });

  it('installing twice does not duplicate, and a new address replaces the old', () => {
    const once = addOurHooks(mine, URL_A);
    expect(addOurHooks(once, URL_A)).toEqual(once);
    const moved = addOurHooks(once, URL_B);
    expect(ourHookUrls(moved)).toEqual([URL_B]);
  });

  it('removing leaves the settings exactly as they were', () => {
    expect(removeOurHooks(addOurHooks(mine, URL_A))).toEqual(mine);
    expect(removeOurHooks(addOurHooks({}, URL_A))).toEqual({});
    expect(hasOurHooks(removeOurHooks(addOurHooks(mine, URL_A)))).toBe(false);
  });

  it('removes only our hook from a group it shares', () => {
    const shared: JsonObject = {
      hooks: { SessionEnd: [{ hooks: [{ type: 'command', command: 'tidy' }, { type: 'http', url: URL_A, timeout: 2 }] }] },
    };
    expect(removeOurHooks(shared)).toEqual({ hooks: { SessionEnd: [{ hooks: [{ type: 'command', command: 'tidy' }] }] } });
  });

  it("leaves someone else's http hook alone", () => {
    const other: JsonObject = { hooks: { Stop: [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:9000/other' }] }] } };
    expect(removeOurHooks(other)).toEqual(other);
  });

  it('adds us to an allow-list only when the user has one', () => {
    expect(addOurHooks({}, URL_A).allowedHttpHookUrls).toBeUndefined();
    const listed = addOurHooks({ allowedHttpHookUrls: ['https://example.com/hook'] }, URL_A);
    expect(listed.allowedHttpHookUrls).toEqual(['https://example.com/hook', URL_A]);
    expect(removeOurHooks(listed).allowedHttpHookUrls).toEqual(['https://example.com/hook']);
  });
});

describe('changing the settings file', () => {
  let dir: string;
  beforeEach(() => {
    dir = scratch();
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('backs up, then writes, and the backup is the exact original', () => {
    const file = path.join(dir, 'settings.json');
    const original = '{\n    "model": "opus"\n}';
    fs.writeFileSync(file, original);
    const result = changeSettings(file, path.join(dir, 'backups'), (s) => addOurHooks(s, URL_A));
    expect(result.ok && result.changed).toBe(true);
    expect(fs.readFileSync(result.backupPath!, 'utf8')).toBe(original);
    const written = JSON.parse(fs.readFileSync(file, 'utf8')) as JsonObject;
    expect(written.model).toBe('opus');
    expect(hasOurHooks(written)).toBe(true);
  });

  it('refuses to touch a file that is not valid JSON', () => {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{ "model": ');
    const result = changeSettings(file, path.join(dir, 'backups'), (s) => addOurHooks(s, URL_A));
    expect(result).toMatchObject({ ok: false, reason: 'invalid', changed: false });
    expect(fs.readFileSync(file, 'utf8')).toBe('{ "model": ');
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false);
  });

  it('creates the file when there is none, with no backup', () => {
    const file = path.join(dir, 'settings.json');
    const result = changeSettings(file, path.join(dir, 'backups'), (s) => addOurHooks(s, URL_A));
    expect(result).toMatchObject({ ok: true, changed: true });
    expect(result.backupPath).toBeUndefined();
    expect(hasOurHooks(JSON.parse(fs.readFileSync(file, 'utf8')) as JsonObject)).toBe(true);
  });

  it('writes nothing when nothing would change', () => {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{"model":"opus"}');
    const result = changeSettings(file, path.join(dir, 'backups'), removeOurHooks);
    expect(result).toEqual({ ok: true, changed: false });
    expect(fs.readFileSync(file, 'utf8')).toBe('{"model":"opus"}');
  });
});

describe('translating hook notices', () => {
  const common = { session_id: 's1', cwd: 'C:\\work\\harbour-lights', transcript_path: 'ignored' };
  const kinds = (events: RadarEvent[]) => events.map((e) => e.kind);

  it('a permission request is a certain hold', () => {
    const events = translateHook(
      { ...common, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'secret --token abc' } },
      1000,
      identity,
    );
    expect(kinds(events)).toEqual(['open', 'hold']);
    expect(events[1]).toMatchObject({ flight: 's1', reason: 'permission', certainty: 'observed', t: 1000 });
  });

  it('never carries the prompt, the tool input or a path out of the notice', () => {
    const events = translateHook(
      {
        ...common,
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'curl -H "Authorization: hunter2"' },
        prompt: 'my private prompt',
        message: 'Claude needs your permission to use Bash',
        last_assistant_message: 'private',
      },
      1,
      identity,
    );
    const text = JSON.stringify(events);
    for (const secret of ['hunter2', 'private', 'curl', 'C:\\\\work', 'ignored', 'needs your permission']) {
      expect(text).not.toContain(secret);
    }
  });

  it('names a question and a plan for what they are', () => {
    const q = translateHook({ ...common, hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion' }, 1, identity);
    const p = translateHook({ ...common, hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode' }, 1, identity);
    expect(q[1]).toMatchObject({ kind: 'hold', reason: 'question' });
    expect(p[1]).toMatchObject({ kind: 'hold', reason: 'plan' });
  });

  it('maps notifications, and ignores the ones that are not waits', () => {
    const note = (notification_type: string) =>
      kinds(translateHook({ ...common, hook_event_name: 'Notification', notification_type }, 1, identity));
    expect(note('permission_prompt')).toEqual(['open', 'hold']);
    expect(note('elicitation_dialog')).toEqual(['open', 'hold']);
    expect(note('elicitation_complete')).toEqual(['open', 'resume']);
    expect(note('idle_prompt')).toEqual(['open']);
    expect(note('auth_success')).toEqual(['open']);
  });

  it('a rate limit ends the turn in error with the right fault', () => {
    const events = translateHook({ ...common, hook_event_name: 'StopFailure', error: 'rate_limit' }, 1, identity);
    expect(events[1]).toMatchObject({ kind: 'land', outcome: 'error', fault: 'rate_limit' });
    const other = translateHook({ ...common, hook_event_name: 'StopFailure', error: 'something_new' }, 1, identity);
    expect(other[1]).toMatchObject({ kind: 'land', outcome: 'error', fault: 'other' });
  });

  it('reports the real context window and the end of a session', () => {
    const submit = translateHook(
      { ...common, hook_event_name: 'UserPromptSubmit', prompt: 'private', context_window: { context_window_size: 1_000_000 } },
      1,
      identity,
    );
    expect(submit).toHaveLength(2);
    expect(submit[1]).toMatchObject({ kind: 'window', window: 1_000_000 });
    expect(kinds(translateHook({ ...common, hook_event_name: 'SessionEnd', reason: 'other' }, 1, identity))).toEqual(['open', 'close']);
  });

  it('puts a subagent notice on the subagent, under its parent', () => {
    const events = translateHook(
      { ...common, hook_event_name: 'PermissionRequest', tool_name: 'Write', agent_id: 'a1', agent_type: 'general-purpose' },
      1,
      identity,
    );
    expect(events.map((e) => e.flight)).toEqual(['s1', 's1/a1', 's1/a1']);
    expect(events[1]).toMatchObject({ kind: 'open', parent: 's1', agentType: 'general-purpose' });
  });

  it('ignores anything that is not a hook notice', () => {
    for (const junk of [null, 42, 'text', [], {}, { session_id: 's' }, { session_id: 5, cwd: 'x', hook_event_name: 'Stop' }]) {
      expect(translateHook(junk, 1, identity)).toEqual([]);
    }
  });

  it('a hook hold is not cleared by an unrelated result, and is cleared by the blocked call', () => {
    const t = 1_000_000;
    const project = identity.projectFromCwd(common.cwd);
    const at = (ms: number) => ({ t: t + ms, flight: 's1', source: 'claude-code' as const });
    const events: RadarEvent[] = [
      { ...at(0), kind: 'open', project },
      { ...at(10), kind: 'prompt', origin: 'human' },
      { ...at(100), kind: 'work', id: 'read', tool: 'Read', place: { kind: 'here' } },
      { ...at(100), kind: 'work', id: 'bash', tool: 'Bash', place: { kind: 'here' } },
      ...translateHook({ ...common, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, t + 150, identity),
      { ...at(200), kind: 'work-end', id: 'read', ok: true },
      { ...at(9000), kind: 'work-end', id: 'bash', ok: true },
    ];
    const h = buildHistory(events);
    const status = (ms: number) => flightAt(h, h.flights.get('s1')!, t + ms)!.status;
    expect(status(160)).toBe('holding');
    expect(status(300)).toBe('holding');
    expect(status(9001)).toBe('airborne');
  });
});

describe('the local receiver', () => {
  let dir: string;
  let stop: (() => Promise<void>) | null = null;

  beforeEach(() => {
    dir = scratch();
    fs.mkdirSync(path.join(dir, 'claude'));
  });
  afterEach(async () => {
    await stop?.();
    stop = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function post(url: string, body: string, headers: Record<string, string> = {}): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = http.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('is off until installed, receives while installed, and removes itself cleanly', async () => {
    const settingsFile = path.join(dir, 'claude', 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo' }] }] } }));
    const original = fs.readFileSync(settingsFile, 'utf8');

    const precise = createPreciseMode({ dataDir: path.join(dir, 'data'), claudeDir: path.join(dir, 'claude'), identity });
    const got: RadarEvent[] = [];
    await precise.adapter.start({ emit: (e) => got.push(...e), status: () => undefined }, { since: 0 });
    stop = () => precise.adapter.stop();

    expect(await precise.controls.state()).toEqual({ installed: false, message: undefined });
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);

    const installed = await precise.controls.install();
    expect(installed.installed).toBe(true);
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as JsonObject;
    expect((settings.hooks as Record<string, unknown[]>).Stop).toHaveLength(1);
    const [url] = ourHookUrls(settings);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/agent-radar\//);

    const notice = JSON.stringify({ session_id: 's9', cwd: 'C:\\work\\tide-tables', hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
    expect(await post(url!, notice)).toBe(204);
    expect(got.map((e) => e.kind)).toEqual(['open', 'hold']);

    // A web page cannot reach it: browsers always send an Origin on a cross-site POST.
    expect(await post(url!, notice, { Origin: 'https://example.com' })).toBe(404);
    // Nor can anything that does not know the token.
    expect(await post(url!.replace(/[^/]+$/, 'wrong-token-000000000000'), notice)).toBe(404);
    expect(await post(url!, 'not json')).toBe(204);
    expect(got).toHaveLength(2);

    const removed = await precise.controls.uninstall();
    expect(removed.installed).toBe(false);
    expect(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))).toEqual(JSON.parse(original));
    await expect(post(url!, notice)).rejects.toThrow();

    // What was received is kept for replay, as our own events only.
    const again = createPreciseMode({ dataDir: path.join(dir, 'data'), claudeDir: path.join(dir, 'claude'), identity });
    const replayed: RadarEvent[] = [];
    await again.adapter.start({ emit: (e) => replayed.push(...e), status: () => undefined }, { since: 0 });
    await again.adapter.stop();
    expect(replayed.map((e) => e.kind)).toEqual(['open', 'hold']);
  });
});
