# Agent Radar design system

This is the brief every screen is held to. If something on screen is not
covered here, it follows the nearest rule, not a default from a UI library.

## The idea in one line

A printed aeronautical chart that happens to be alive, read by someone who
flies. Precise, quiet, a little beautiful. References: Jeppesen en-route
charts, Admiralty nautical charts, the Airbus primary flight display, Solari
split-flap boards, paper flight progress strips.

## Colour

All values live in `src/ui/design/tokens.css`. Use the variables.

| Role | Token | Use |
| --- | --- | --- |
| Ink | `--ink-0..2` | Window chrome, panels, the board |
| Sea | `--sea-0..2` | Chart water, deep to shallow |
| Land | `--land-0..1` | Chart land |
| Chart line | `--chart-line`, `--chart-faint` | Coast, graticule, soundings, airways |
| Ivory | `--ivory-0..2` | Aircraft, type. Primary, secondary, tertiary |
| Amber | `--amber` | **Needs you.** Holding only |
| Red | `--red` | **Failed.** Diverted, errors |
| Rule | `--rule-0..2` | Hairlines |

Rules:

1. Amber and red are the only saturated colours anywhere. Amber means a
   flight is waiting on the user and nothing else. Red means something failed
   and nothing else. No green for "ok": ok is ivory.
2. No gradients, no glows, no blur, no shadows, no translucency over the map
   except flat ink panels. Depth on the chart is drawn with line and tint
   steps, like print.
3. A state is never colour alone. Holding is amber plus a racetrack plus the
   word HOLDING. Failed is red plus a symbol plus a word.
4. Guesses look like guesses: dashed line or hollow symbol, and the word
   "likely" or a leading `~` on the number. Observed facts are solid.

## Type

B612 for words. B612 Mono for anything that is data: callsigns, codes, times,
numbers. Both are bundled in `src/ui/design/fonts`.

Seven sizes, on a 4px baseline: 11, 12, 14, 16, 20, 28, 40. Nothing in
between. Weights are 400 and 700 only. Italic is for chart water features and
waypoint names, as on a printed chart.

- Body and labels: 14/20.
- Secondary detail: 12/16, `--ivory-1`.
- Chart annotations and units: 11/16.
- Section heading: 16/24 bold. No label above a heading.
- Numbers always tabular. The colon, comma and full stop in mono text come
  from B612, because B612 Mono sets them off-centre.
- Uppercase is for codes and callsigns (`RDR 104`, `AGR`), the board, and
  one-word states (`HOLDING`). Sentences are sentence case. No letterspaced
  uppercase micro-labels.

## Layout

- 4px grid. Spacing tokens `--s-1..12`. Everything aligns to something.
- Hairlines (`1px`, `--rule-1`) separate regions. No boxes around content, no
  cards, no rounded corners. Corner radius is 0 everywhere.
- Panels are flat `--ink-1` set against the chart with a single hairline.
- Data is laid out in columns with fixed mono widths so values do not shift.
- One window, three regions: title bar (40px), the stage (map or board), and
  the timeline (56px). The flight strip rail (296px, left) and the detail
  panel (344px, right) sit over the map and can be closed.

## The chart

- An invented coastline, generated from a fixed seed so it is identical on
  every launch. One mainland with the project airports, and an outer
  archipelago across open water for the overseas airports (the web and MCP
  servers). The crossing should read as a real distance.
- Drawn like print: a crisp coastline, two or three depth contours with small
  italic soundings, sparse relief hachures or contours on land, a graticule
  with ticked neatline and degree labels, a compass rose, a scale bar. Named
  water features in italic.
- Aeronautical symbols, drawn by us: airports as a circle with runway bars;
  waypoints (top-level folders) as small open triangles; MCP servers as a
  navaid hexagon; the web as the largest overseas field.
- Labels never collide. Place them with a collision pass and drop the least
  important first. Airport codes outrank names, names outrank waypoints.
- The chart is the background. At rest it should be calm enough that an
  amber aircraft is the first thing seen from three metres.

## Aircraft

- Our own top-view silhouettes, four sizes: heavy (four engines), widebody
  twin, narrowbody, turboprop. Ivory fill, drawn as vector paths with correct
  proportions. They rotate to their heading and bank into turns.
- A data block beside each aircraft, radar style: callsign on line one, then
  destination code and fuel. A thin leader line joins it to the aircraft.
  Blocks move out of each other's way.
- A trail of fading history dots behind each aircraft.
- States:
  - Airborne: ivory.
  - Holding: amber aircraft flying a racetrack, amber data block, the word
    HOLDING, and a slow amber range ring that is visible across a room.
  - Turbulence: the trail turns to a ripple; the data block says TURB. The
    aircraft itself never shakes.
  - Diverted: red, with a red cross at the alternate where it came down.
  - Lost contact: hollow outline at the last known position, dashed, with
    the time since last heard. Marked as a guess.
  - Refuelling (compaction): a short tanker tick on the data block and the
    fuel figure climbing.
  - Ground stop: a plain band across the top of the chart, airports marked
    closed with a cross.
- Subagents leave the parent from its position in the air, fan out, and
  rejoin it. Callsigns gain a letter: `RDR 104A`.

## Motion

- Aircraft fly arcs and straight lines at constant turn radius, like real
  traffic. Position is a pure function of the event history and the time, so
  live, replay and export draw the same frame for the same instant.
- Nothing snaps, pops, bounces or jitters. No fade-in-up. No hover scaling.
- Interface state changes take 120ms; panels 240ms; one easing curve.
- The split-flap board flips characters through the alphabet in order, with
  a small stagger per column, and only when a value actually changes.
- Honour `prefers-reduced-motion`.

## Words

Plain and short. Say what is known.

- "Waiting for permission" not "Awaiting user authorization".
- "No flights" not "Nothing to see here yet!".
- No exclamation marks, no emoji, no jokes, no marketing.
- Never show a progress bar or an ETA. Nobody knows them. Elapsed time is
  fine because it is a fact.
- If a value is assumed, say so: "Context window assumed 200k."
- Demo data is always marked DEMO, on screen and in every export.

## Never

Purple or blue gradients. Neon glow. Glass. Gradient text. Rounded cards. Stat
tiles. Pill badges. Default component-library styling. Inter. Stock icon sets.
Emoji. Sparkles. Hero sections. Filler copy. Fade-in-up. Hover scale. Fake
terminal styling. Small uppercase labels above headings.
