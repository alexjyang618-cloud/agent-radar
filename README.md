<img src="assets/icon.svg" width="64" height="64" alt="">

# Agent Radar

A live flight map for AI coding agents on Windows 11. Every running Claude Code
agent is a plane, every project is an airport, and a plane that is waiting on
you turns amber.

![Agent Radar showing the demo day](docs/screenshot.png)

## Run it

Download the `.exe` from Releases and double-click it. There is nothing to
install.

Windows may show a SmartScreen warning because the app is not code signed;
choose "More info", then "Run anyway".

The first start takes a few seconds while the portable app unpacks. If Claude
Code has never run on the machine, the app opens on the demo day: scripted
traffic, marked as a demo.

To remove the app, turn off Precise mode if you used it, then delete the `.exe`
and the folder `%APPDATA%\Agent Radar`.

## Reading the map

| On the map | Means |
| --- | --- |
| Airport | A project. Recognised worktrees share their project's airport |
| Waypoint, a small triangle | A top-level folder an agent has worked in |
| Overseas airports | The web, and one for each MCP server used |
| Callsign, `RDR 104` | One Claude Code session |
| Letter, `RDR 104A` | A subagent. It leaves its parent in the air and returns to it |
| Aircraft size | The model: Fable and Mythos are four-engined, Opus widebody, Sonnet narrowbody, Haiku turboprop |
| Fuel | Context window left. `~` means the window size is assumed |
| Holding, amber | Waiting on you: a permission, a question, a plan or other input |
| Likely holding | A guess: a tool call that should have started has been silent for 20 seconds |
| Landed | The turn finished. Stays on the map for 15 minutes |
| Diverted, red | The turn ended in an error. Stays for 45 minutes |
| No contact, dashed | A guess: silent for over 4 minutes, or over 20 with a tool running. Stays for 45 minutes |
| Turbulence, `TURB` | At least 3 failed tool calls within 2 minutes |
| Refuelling | The context was just compacted. Shows for 20 seconds |
| Ground stop | A rate limit was hit. Ends when an agent gets a response or at the reported reset time. With no reset time, it is dropped after an hour |

The board lists the same flights on a split-flap display, those waiting on you
first.

## What it reads, and what it never does

- It reads Claude Code's session files under `~/.claude/projects`, or under
  `CLAUDE_CONFIG_DIR` if that is set.
- The one other file it can open is Claude Code's user `settings.json`, and
  only once you have turned Precise mode on: to check its hooks are still
  there. It changes that file only when you turn Precise mode on or off.
- It never opens, lists or watches your project folders.
- Nothing leaves the machine. No accounts, analytics or update checks.
- Prompts, tool input and output, commands and full paths are not sent to the
  window. Project, folder and file names, web hosts and session titles are.
- Exported clips hide project, folder and file names unless you turn them on.
- It writes to its own data folder, to the place you choose when you save a
  clip, and to Claude Code's `settings.json` when you turn Precise mode on or
  off. Nowhere else.
- Closing it has no effect on Claude Code.

## Precise mode

Session files do not record that an agent is waiting for permission, so Agent
Radar has to infer it. In Precise mode, Claude Code reports waits as they
happen, along with failed turns and ended sessions. It is off by default and is
never turned on for you.

Turning it on adds HTTP hooks to your Claude Code user settings file,
`~/.claude/settings.json`, for these events:

- `PermissionRequest`
- `Notification`, for permission prompts, MCP input requests and agents that need input
- `Elicitation` and `ElicitationResult`
- `StopFailure`
- `SessionEnd`
- `UserPromptSubmit`

If you keep an `allowedHttpHookUrls` list there, the hook address is added to
it. An existing settings file is backed up to `%APPDATA%\Agent Radar\backups`
before each change, and your other hooks are kept. If the file is not valid
JSON, or its hooks section has a shape Agent Radar does not recognise, nothing
is changed. The backups are full copies of your settings and stay there after
Precise mode is turned off; delete them if you do not want them.

The hooks post to Agent Radar on `127.0.0.1`. Hook data can include your prompt
and tool input; the app takes the few fields it needs and does not store the
rest. With Precise mode off, the app opens no port.

To turn it on or off, open **Sources** in the title bar, or run the `.exe` with
one of these:

| Switch | Does |
| --- | --- |
| `--precise-install` | Turns it on |
| `--precise-uninstall` | Turns it off and removes only its own hooks |
| `--precise-status` | Says whether it is on |

It applies to sessions started after you turn it on. If Claude Code runs with a
sandboxed shell, you may need to allow `127.0.0.1` in its sandbox settings.

## Keys

| Key | Does |
| --- | --- |
| `M`, `B` | Map, board |
| `Up`, `Down` | Select the previous or next flight |
| `Enter` | Map: follow the selected flight, or stop. Board: show the focused, selected flight on the map |
| `F` | Map: follow the selected flight, or stop |
| `+`, `-`, `0` | Map: zoom in, zoom out, whole chart |
| `Page Up`, `Page Down` | Board: turn the page, when there is more than one |
| `Space` | Pause or play |
| `Left`, `Right` | Move 10 seconds. With `Shift`, 1 minute |
| `[`, `]` | Previous or next moment of the selected flight |
| `L` | Return to now |
| `Esc` | Close what is open or clear the selection, then return to now |
| `F11` | Full screen, and back |

On the map, drag to pan and scroll to zoom. Double-click zooms in, and with
`Shift` zooms out.

## Replay and clips

Drag along the timeline to go back, and play at 1x, 8x or 60x. The day menu
opens today or any of the seven days before it, if the session files are still
there. **Export clip** saves 15 seconds of video at 1920 x 1080, covering
between 15 seconds and 1 hour of traffic. It is an MP4 or WebM file, depending
on the video encoder available. Demo clips are marked as demo.

## Build from source

Needs Node 24 on Windows 11.

```
npm ci
npm run dev         # the interface in a browser tab, with demo data
npm run dev:app     # build and open the desktop app
npm run typecheck
npm test
npm run build
npm run package     # the .exe, into release/
npm run smoke:exe   # check the packaged .exe
```

The app also takes `--demo` or `--live` to choose what it opens on.

## Limits

- Windows 11 only.
- Claude Code only. Other tools can be added as adapters in `src/sources`.
- The session-file format is internal to Claude Code and may change.
- Permission waits are inferred unless Precise mode is on.
- Context window size is assumed unless Precise mode reports it.
- The app is not code signed.

## Licences

The code is [MIT](LICENSE). The B612 and B612 Mono fonts are under the
[SIL Open Font License](src/ui/design/fonts/OFL.txt).
