<img src="assets/icon.svg" width="64" height="64" alt="">

# Agent Radar

A live flight map for AI coding agents on Windows 11. Every running Claude Code
agent is a plane, every project is an airport, and a plane that is waiting on
you turns amber.

![The map during the demo day](docs/screenshot.png)

## Run it

1. Download `Agent-Radar-<version>-x64.exe` from Releases.
2. Double-click it. There is nothing to install.

Windows may show a SmartScreen warning because the app is not code signed.
"More info", then "Run anyway", opens it.

The file unpacks itself to a temporary folder each time it starts, which takes
a few seconds, and deletes that copy when you close it. To remove the app,
delete the `.exe` and the folder `%APPDATA%\Agent Radar`.

## What it reads, and what it never does

- It reads Claude Code's own session files under `~/.claude/projects`, and
  nothing else of yours. It never opens, lists or watches your project folders.
- It makes no outside requests. No accounts, analytics, telemetry or update
  checks.
- It opens no port in normal use.
- Prompts, tool input and output, commands and full paths are never shown on
  the map. They do not leave the part of the app that reads the files.
- Exports hide project names, file names and prompt text unless you turn them
  on.
- It writes only to its own data folder, and to a file you choose when you save
  an export.
- Closing it has no effect on Claude Code.
- When it is guessing, it says so: "likely", a leading `~`, or a dashed line.

## Reading the map

| On the map | Means |
| --- | --- |
| Airport | A project. Its worktrees share one airport |
| Small triangle | A top-level folder in the project |
| Overseas airport | The web, or an MCP server |
| Plane | A Claude Code session. Bigger models are bigger aircraft |
| Plane with a letter, `RDR 104A` | A subagent, launched from its parent |
| Fuel | How much of the context window is left |
| Airborne | A turn is in progress |
| Holding, amber | Waiting on you: a permission, a question or a plan |
| Landed | The turn finished. Ready for the next prompt |
| Diverted, red | The turn ended in an error |
| No contact | Silent for longer than expected. Always a guess |
| Turbulence | Three failed tool calls inside two minutes |
| Refuelling | The context is being compacted |
| Ground stop | A rate limit was hit |

## Keyboard

| Key | Does |
| --- | --- |
| `M` | Map |
| `B` | Board |
| `Esc` | Close the detail panel, then return to live |
| `F11` | Full screen on the monitor the window is on, and back |

## Precise mode

Optional Claude Code hooks that report a hold the moment it happens.
Off by default.

## Build from source

Needs Node 24 on Windows 11.

```
npm ci
npm run dev        # the interface in a browser tab, with demo data
npm run dev:app    # the desktop app
npm test
npm run package    # the .exe, into release/
npm run smoke:exe  # checks the packaged .exe
```

Packaging needs no admin rights. The first run downloads Electron and the
packaging tools into `tmp/cache`.

## Licences

The code is [MIT](LICENSE). The B612 and B612 Mono fonts are under the
[SIL Open Font License](src/ui/design/fonts/OFL.txt).
