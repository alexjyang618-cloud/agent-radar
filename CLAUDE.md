# Agent Radar

A live flight map for AI coding agents. Every running agent is a plane, every
project is an airport. Windows 11 desktop app: Electron, TypeScript, React,
Canvas 2D.

## Hard limits

These apply to every agent working in this repository, with no exceptions.

1. **Only change files in this repository and its worktrees**, plus the app's
   own data folder. Treat `~/.claude` as read-only. Never write, move or delete
   anything else on the machine.
2. **Never scan, list, watch or read project folders.** The only user data
   this app or any agent may read is Claude Code's own session files under
   `~/.claude/projects`. A session's `cwd` is a string to parse, not a folder
   to open. (The app also reads Claude Code's `settings.json`, only to see
   whether its own Precise mode hooks are there.)
3. **Session files can contain code and passwords.** Never print their
   contents, never copy them into the repository, tests, fixtures, logs,
   screenshots or commit messages. Study structure only: key names, types,
   counts. Test data is invented.
4. **No network.** The app listens on `127.0.0.1` only when it must, and makes
   no outside requests. No accounts, analytics, telemetry, update checks, CDN
   fonts or remote assets. No API keys, no model calls.
5. **The window receives only what the map needs**: see the rules at the top
   of `src/core/events.ts`. No prompt text, tool input or output, commands, or
   absolute paths cross from the main process to the window.
6. **Exports hide project names, file names and prompt text** unless the user
   turns them on. Use `Naming` from `src/core/names.ts`.
7. **No global installs, no spending, no system settings, no admin prompts.**
   `npm install` inside the repository is fine.
8. **Git:** commit to your own branch. Never push, never force, never touch
   `main`. No personal paths, usernames, emails or secrets in commits.
9. **Never fake data.** No progress bars, no ETAs. If the app is guessing, it
   says so (`certainty: 'inferred'`, a leading `~`, the word "likely").
10. **The screen:** do not use mouse, keyboard or computer-control tools. To
    look at the app, use `node scripts/shot.mjs` (it drives its own window and
    its own scratch data folder) or a browser tab on the dev server. Close
    everything you open.
11. Windows 11 only. Spend nothing on macOS or Linux.

## Layout

```
src/core/        Pure TypeScript. No DOM, no Node. Shared by everything.
  events.ts      The event format every source is translated into.
  world.ts       Flight states: History (built from events) and worldAt(t).
  words.ts       Every status word and sentence the app says.
  names.ts       Naming, including the redacted naming used by exports.
  airframe.ts    Model -> aircraft size.   codes.ts  Three-letter codes.
src/sources/     Node only. One adapter per tool; only Claude Code today.
src/engine/      Node only. Runs the sources, serves events to the window.
src/ui/          The window. React for chrome, Canvas 2D for the chart.
  design/        tokens.css and the bundled B612 fonts.
  app/           Shell, title bar, store (store.ts), bridge to the engine.
  map/ board/ replay/
electron/        Main process and preload.
scripts/         Build, screenshot and packaging scripts.
tests/           Vitest. Invented sample data only.
```

Data flows one way: source adapter -> `RadarEvent[]` -> engine -> window ->
`History` -> `worldAt(history, t)` -> map, board, strips. Live, replay and
export are the same query at a different `t`.

## Working here

- `npm run typecheck`, `npm test`, `npm run build` must pass before you say
  you are done. Say plainly what you ran and what you could not check.
- `npm run dev` serves the interface on 127.0.0.1 with the engine attached
  (demo data by default; `RADAR_MODE=live` for real sessions).
- `npm run build && node scripts/shot.mjs --out shots/x --sizes 1440x900`
  launches the real Electron app and saves screenshots. Look at them.
- `DESIGN.md` is binding. Read it before writing any interface code. Every
  colour, size and duration comes from `src/ui/design/tokens.css`.
- TypeScript is strict. No `any`. No new runtime dependencies without a
  reason you can state in one line.
- Comments explain why, in plain words. No decorative banners.
- Wording in the interface is plain and short. No emoji, no exclamation
  marks, no filler.
- Big calls go in `DECISIONS.md`, one short entry each.
