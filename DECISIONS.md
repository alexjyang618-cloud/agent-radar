# Decisions

The calls that shaped Agent Radar, newest last. Each says what was chosen and why.

## The repository is public

The brief said to keep the repository private, then noted it had been switched
to public. It was left public. Because of that, commits are authored with the
GitHub no-reply address rather than a personal email, and the pre-push check
for session data, personal paths and secrets covers history, screenshots and
the packaged app. Every published screenshot uses the demo day.

## One event format, and time as a query

Every source is translated by an adapter into `RadarEvent`s
(`src/core/events.ts`). The window builds a `History` from them and asks
`worldAt(history, t)` for any instant. Live view, replay and export are the
same query with a different `t`, so they cannot disagree, and replay needed no
separate engine. Events carry only what the map needs: no prompt text, tool
input or output, commands or absolute paths ever reach the window.

## Aircraft position is computed, not simulated

A plane's path is planned from its event history as arcs and straight lines
and evaluated for a time, rather than stepped by a physics loop. Scrubbing to
any moment gives the same picture that was shown live, and export can render
frame by frame.

## What the states mean

- **Airborne**: a turn is in progress.
- **Holding** (amber): waiting on you. Certain when Claude Code records it (a
  question, a plan to approve, a hook in Precise mode). Otherwise it is
  inferred from a tool call that has not started, and labelled "likely".
- **Landed**: the turn finished. The agent is ready for the next prompt. This
  is shown quietly, not in amber: amber is kept for agents blocked mid-task.
- **Diverted** (red): the turn ended in an error.
- **No contact**: airborne and silent for 4 minutes with no tool running, or
  20 minutes with one. Always marked as a guess.
- **Turbulence**: three failed tool calls inside two minutes.
- **Ground stop**: a rate limit was hit. It lasts until any agent gets a
  response, or until the reset time if Claude Code reports one.

## Worktrees fold into one airport without touching project folders

The brief forbids reading project folders, so a worktree is recognised from
the shape of its path in the session's `cwd`, never by opening `.git`.

## Electron, IPC, and one optional local listener

Electron packages through npm alone and can be driven in tests. The window
talks to the main process over IPC, so the app opens no port in normal use.
Precise mode adds one listener on `127.0.0.1` for Claude Code's HTTP hooks.
HTTP hooks were chosen over command hooks because they need no helper
program, and Claude Code treats a refused connection as a non-blocking error,
so closing Agent Radar cannot slow or break an agent.

## Fonts are committed

B612 and B612 Mono (SIL Open Font License) are copied into
`src/ui/design/fonts` so the app never fetches them.

## The board is canvas, and it pages

Each split-flap cell needs four moving halves, so a full board in elements
would be thousands of nodes. It is drawn on one canvas from an atlas of
characters, repaints only the cells that are turning, and stops when they
land. Invisible buttons over the rows keep it clickable, focusable and
readable by a screen reader. Type size depends on the window alone. Rows that
do not fit go on further pages, which turn every 20 seconds and wait while the
pointer is moving over the board; holding and failed flights are on every page. More
than three calm subagents become one line. Live destinations stay up for at
least five seconds so a busy agent does not make the board chatter; status and
remarks never wait, and replay is exact.

## Replay is marked by inverting the clock

Amber and red already mean something, so replay is shown by turning the clock
ivory with ink on it, in the timeline and the title bar, with the word REPLAY.
The control that ends it says "Now", not "Live", because Live and Demo in the
title bar choose the data.

## The timeline counts from flight stretches, not events

Each flight is reduced to a cached list of status stretches that must agree
with `flightAt` (tested at random times). Counting those keeps a day of
400,000 events within a frame.

## Clips are laid out at 1280 by 720 and drawn at 1.5 times

The file is 1920 by 1080 but its type is half as large again as on screen, so
it can be read in a feed. Camera moves are planned over the whole clip and
smoothed in both directions. With no flight followed the framing holds still.

## A likely permission wait needs three kinds of evidence

Session files never say "waiting for permission". The reader shows a likely
wait only when the session's mode asks, the call is of a kind that always
writes a start line, and it has been silent for 20 seconds with nothing ahead
of it. That is late on purpose: a false amber is worse. When the result later
shows a person answered, the past is corrected to a known wait.

## A nested folder is its own airport

A session started inside another project's folder is not folded into it. The
path cannot say whether the outer folder is a repository or a folder of them.
Its files go to the deepest known project that contains them.

## The demo is read by the real reader

The demo day is written as made-up Claude Code lines and hook notices, then
played through the same translators as live data as each moment comes. A fault
in the reader or the flight states therefore shows in the demo too. Opening an
earlier day in replay continues the same demo day rather than starting it again.
