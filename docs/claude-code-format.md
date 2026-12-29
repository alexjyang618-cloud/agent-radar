# Claude Code session files

What the reader in `src/sources/claude-code` relies on. The format is internal
to Claude Code and changes without notice. This describes structure only; every
example is invented. Checked against versions 2.1.317 to 2.1.358 on Windows 11,
134 files, 549 MB.

## Files

```
<claudeDir>/projects/<encoded cwd>/<session uuid>.jsonl
<claudeDir>/projects/<encoded cwd>/<session uuid>/subagents/agent-<17 hex>.jsonl
<claudeDir>/projects/<encoded cwd>/<session uuid>/subagents/agent-<17 hex>.meta.json
```

One JSON object per line, appended. Nothing else in the folder is opened. The
encoded folder name is not decoded, because the encoding loses information; the
project comes from `cwd` inside the lines.

Files are opened for reading only, for the length of one read, with full
sharing. No handle is kept between reads. The folder watcher is the only thing
held open, and `stop()` closes it.

## Lines used

| Line | Used for |
| --- | --- |
| `assistant` | `work`, `pulse`, `fuel`, `land`, model |
| `user` | `prompt`, `work-end`, interrupts, permission decisions |
| `system` | `land` (`stop_hook_summary`, `turn_duration`), `refuel` (`compact_boundary`), `fault` (`api_error`) |
| `call-started` | `work`, `resume`, evidence about permission waits |
| `permission-mode` | whether the session ever stops to ask |
| `ai-title`, `custom-title` | `open.title`; a custom title wins |
| `relocated` | `open.project`, when the session moved to another repository |
| `cost-state` | the process exited |

All other types are skipped. Those that begin `{"type":"..."` and attachments
are recognised from their first keys and skipped without being parsed.

Conversation lines (`user`, `assistant`, `system`) look like this:

```json
{"parentUuid":"...","isSidechain":false,"type":"user","message":{"role":"user","content":"..."},
 "uuid":"...","timestamp":"2026-01-15T09:00:00.000Z","cwd":"C:\\code\\harbour-lights",
 "sessionId":"...","entrypoint":"cli","version":"2.1.358","permissionMode":"auto","turnOrigin":"human"}
```

## How lines become events

- **Flight key**: session id; `<session id>/<agent id>` for a subagent.
- **`open`**: at the first conversation line, and again when project, model,
  entrypoint, title or parent facts change. The home airport is the session's
  first `cwd`. A later `cd` does not move it; `relocated` does, unless the new
  folder is inside the old project. A subagent uses its parent's airport when
  its `cwd` is inside the parent's project.
- **`via`**: `entrypoint`, with `claude-desktop` as `desktop` and `sdk-*` as `sdk`.
- **`prompt`**: a `user` line that starts a turn. `turnOrigin: human` is
  `human`; `sdk`, `peer` and `task_notification` are `auto`. Without
  `turnOrigin`: `origin.kind`, then `promptSource`, then the text's leading tag.
  Not prompts: tool results, `isMeta` lines with no origin, `isCompactSummary`,
  slash command output, `!` command output, and notices delivered mid-turn.
- **`work`**: one per tool call id, from whichever line comes first,
  `call-started` or `assistant`. The assistant line waits for the whole
  response, so the start can be ten seconds or more ahead of it.
- **`work-end`**: `ok` from `is_error`. `toolDenialKind`, or a decision of
  `reject`, sets `denied`.
- **`fuel`**: once per `message.id`. Input, cache creation, cache read and
  output tokens added together.
- **`pulse`**: a response line with no tool call that does not end the turn.
- **`hold` for a question or plan**: from the `AskUserQuestion` or
  `ExitPlanMode` call to its result. Observed.
- **`land`**: `stop_reason` of `end_turn`, `stop_sequence` or `refusal` on a line
  with text; else `stop_hook_summary` or `turn_duration`. A result with
  `toolEndsTurn` ends a subagent's turn. A line starting `[Request interrupted
  by user` lands as `interrupted`, and so does `cost-state` in the middle of a turn.
  Work after a landing with no new prompt (a stop hook asked for more) puts the
  flight back up.
- **`close`**: when a subagent's own turn ends. If its file never says so: the
  parent's result for its `spawnId` (not `async_launched`), a `TaskStop` for its
  id, the parent process exiting, or `finished` in the meta file after ten quiet
  seconds.
- **`refuel`**: `compactMetadata.preTokens` and `postTokens`.
- **`fault`**: `api_error` is a request about to be retried.

## Permission waits

No line says "waiting". Two facts stand in for it.

`call-started` is written when a call begins to run. Measured over versions
2.1.352 and 2.1.358, the only ones here that write it:

- Every `Edit` and `Write`, and every `Bash` and `PowerShell` command that
  changes something, got one.
- Read-only calls never did: `Read`, `Grep`, `WebFetch`, `WebSearch`, `Agent`,
  many MCP tools, and `Bash` commands such as `ls` or `git log`. Its absence
  means nothing for those.
- Calls in one response queue. The second gets its start when the first is done.

`permissionDecision.source` on a result starts with `user` when a person answered.

The rules, from timestamps alone, so history and live reading agree:

1. **Likely wait** (`inferred`). The oldest unfinished call has had no start and
   no result for 20 seconds since it was issued or the calls before it finished,
   and: the session's mode is `default`, `acceptEdits` or `plan`; the version
   writes starts; and the tool always gets one (edits; shell commands that are
   not plainly read only; an MCP tool already seen to write a start).
2. **Known wait** (`observed`). When the result shows a person answered, the
   hold is written into the past, from the call to its start. This also upgrades
   a likely wait that was already shown. Without a start line the wait cannot be
   told from the run, so it stays `inferred`.

Why 20 seconds: in 170 measured calls the longest delay not explained by
queueing was 17.6 seconds, in sessions that never asked anyone.

A wait nobody has answered for 12 hours, with nothing else written, is taken to
be a killed session and lands as `interrupted`.

`toolDenialKind: user-rejected` is not proof of a person: it was seen 0.3
seconds after the call with source `config`.

## Projects from paths

The path text alone decides. No project folder is ever opened.

| `cwd` | Project |
| --- | --- |
| `<repo>\.claude\worktrees\<name>`, `<repo>\.worktrees\<name>` | `<repo>` |
| `<x>\<repo>-worktrees\<name>` (also `.` or `_` before `worktrees`) | `<x>\<repo>` |
| `<home>\.t3\worktrees\<repo>\t3-<8 hex>-<16 hex>` | `<home>\.t3\projects\<repo>`, or the one known project named `<repo>` elsewhere |
| `<repo>\.claude\...` | `<repo>` |
| `<home>\.claude\...` | `.claude` |
| `<home>` | "Home folder", never the user's name |
| Anything else | itself |

- The key is a hash of the lower-cased root.
- A session started in a folder nested inside another known project is its own
  airport. Folding it would need to know whether the outer folder is a
  repository or just a folder of repositories, and the path does not say.
- A file belongs to the deepest known project containing it, otherwise to the
  local disk. A home folder or a drive never owns files.
- Known projects come from the first `cwd` of the 400 newest session files, read
  before anything is translated.

## Copied history

Forked and resumed sessions copy earlier lines into the new file, some with the
old `sessionId` and some restamped, keeping `uuid`. Lines naming another session
are skipped, and a `uuid` is used once across all files, oldest file first. If
the original is older than the loaded history, the copied lines count for the fork.

## Delay

Measured by `node scripts/check-reader.mjs`. Claude Code writes `call-started`
about 30 ms after its timestamp and tool results within about two seconds.
Thinking and text lines wait for the whole response, and were up to 14 seconds
behind their own timestamps. That delay is in the file and cannot be read away.
From a line reaching the disk to the app receiving it, the median was 16 ms.

## Verified on real files

Line types and fields above; subagent folders and meta files; repeated usage;
`call-started` behaviour; `api_error` lines (connection errors only);
compaction; questions; denials; interrupts; `toolEndsTurn`; `cost-state` as the
last line of ended sessions, never in running ones; copied history; the T3 Code
worktree path and entrypoint.

## Assumed, not seen here

- **Context window size.** Not recorded in any line. Assumed 1M for Fable,
  Mythos, Opus and Sonnet from version 5, 200k otherwise, raised if a reading
  exceeds it, and always flagged as a guess. The largest readings seen fit:
  967k (Fable 5.2), 604k (Opus 5.5), 222k (Sonnet 5.5), 178k (Haiku 5.5).
  `total_tokens_reminder` is a spending budget, not the window.
- **A real permission prompt.** No session here had one answered by a person, so
  both permission rules are untested on real files.
- **Plan approval** (`ExitPlanMode`) and its result.
- **API errors that end a turn**: `isApiErrorMessage: true`, model
  `<synthetic>`, an `error` name. From older versions.
- **Rate limits.** From HTTP status 429 or an error name. A reset time is used
  only in the older `...|<epoch seconds>` form.
- **Subagents inside subagents.** None here. The parent is found by the call id
  in the meta file, then by an enclosing `agent-<id>` folder, then the session.
- **Subagent permission waits** are not inferred: their files do not record the mode.
- **T3 Code prompts** arrive as `turnOrigin: sdk`, so one typed by a person there
  cannot be told from an automatic one and counts as `auto`.
