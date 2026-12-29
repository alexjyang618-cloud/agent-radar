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

A flight keeps its row until the next page turn, because a row that moves has
to turn every flap in it. A flight that leaves leaves its row blank until then.
Only a new holding or failed flight lays the board out early. Replay above 8x
sets values without flaps.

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

## Packaging without admin rights

Older electron-builder set the icon and version details with a tool from its
`winCodeSign` archive, whose symlinks cannot be unpacked without admin rights.
Version 26 edits the executable in JavaScript, and with no certificate to sign
with it never fetches that archive, so no workaround was needed. An empty
download cache confirms it: only 7-Zip and NSIS arrive. `npm run package` keeps
those downloads in `tmp/cache` and touches nothing else on the machine.

## A larger .exe that opens sooner

A portable `.exe` unpacks itself on every launch. The best compression gave
98 MB and 6 to 7 seconds of unpacking; light compression gives about 140 MB and
3 seconds to first paint; none gives 326 MB and under 2. The middle one was
chosen, since the download happens once and the wait happens every time. The
first launch of a new file takes 6 to 10 seconds, most likely because Windows
scans it. A plain splash with the name covers the wait.

Each launch unpacks to its own folder. A shared folder would be reused, but
electron-builder empties it at the start of every launch, so opening the app
twice would delete files from under the running copy.

## The page loads from disk behind three locks

A Content-Security-Policy allows only the app's own files, the main process
cancels any request that is not one of them, and no host name resolves. Each
would do alone. Together they make "no outside requests" hard to break by
accident.

## Aircraft respond 1.2 seconds after the event

A flight changes course 1.2 seconds after the event that caused it, and flies
a new course for at least 1.5 seconds. Events reach the window a little after
they happen, so without the delay an aircraft would jump when one arrived.
With it, live and replay agree exactly as long as events arrive within that
time. Bursts of tool calls become one turn. Status words and colours do not
wait.

Some events arrive up to 15 seconds late. In the live view the aircraft then
starts its new course from where it was last drawn, at its normal speed. An
offset bled away over a second or two was considered, but the gap can be half
the chart, which is several times faster than anything here flies. Replay and
export work the course out from event times alone, so a frame there depends on
nothing but the history and the time. The two can differ for a while (measured: usually under twenty seconds, at worst about two minutes)
after a late event.

## Everyone who waits has their own air

Aircraft work and wait in circles on the far side of a field from its name, one
circle or berth each, and every circle takes 18 seconds. A subagent swarm turns
as rings about one centre. The title and scale are printed in the margin, so
nothing covers a site.

## Data blocks remember their side at fixed marks in time

Blocks need memory so they do not flicker between sides, and a frame may not
depend on the frame before it. The layout is worked out at half-second marks
of flight time, each from the one before, starting from a fixed earlier mark.

## An airport's site is permanent

Sites are chosen by a hash of the airport's id and saved, live and demo apart.
Projects fill 24 main sites, then 16 spare ones, then stand beside another
airport.

## The demo is read by the real reader

The demo day is written as made-up Claude Code lines and hook notices, then
played through the same translators as live data as each moment comes. A fault
in the reader or the flight states therefore shows in the demo too. Opening an
earlier day in replay continues the same demo day rather than starting it again.

## The fallback CI build is parked in docs/ci

Packaging works on this machine, so the GitHub Actions build was never needed.
The GitHub sign-in used for publishing lacked the `workflow` scope, and GitHub
refuses a push that adds a workflow without it, so the workflow file lives at
`docs/ci/build.yml`. Moving it to `.github/workflows/` turns it on.
