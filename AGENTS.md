# Working on usage-band

A Claude Code mod: a plugin of function hooks, one module
(`plugin/hooks/register.tsx`) plus the pure drawing helpers it imports
(`plugin/hooks/bar.ts`). No package manager, no dependencies. `README.md`
covers what it does for a user — this file covers what will waste your time if
you assume it.

What earns a place here: the command, what it covers, and the trap. Rationale
belongs in the code comment or the commit body, not here; this file is loaded
into every session in the repo.

## `plugin/` is what ships, and what gets reviewed

The repo root is the marketplace; `plugin/` is the plugin. The marketplace
lists it with `source: "./plugin"`, so only that tree reaches an install and
only that tree goes through the official marketplace's review. Docs, tools, CI,
and the README images live outside it on purpose.

Keep it that way. The review holds a version when a shipped file names an image
or font (`UNREAD_ASSET_REFERENCED`), and reads a CI command that builds a path
at run time as "sends data off the machine" — paired with the usage token counts
the mod reads, that became a credential hold (`MCP_FORWARDS_CREDENTIAL_ENV`).
Both came from dev files under the old `source: "./"`. A root `CLAUDE.md` inside
the plugin also draws a warning. `plugin/.claude-plugin/icon.png` is the one
image that belongs in the tree, and nothing in the tree names it.

## Changes reach a session by two different paths

- **The checkout** — `claude --plugin-dir plugin` for one session, or the
  `plugin` directory's path in `CLAUDE_CODE_PLUGIN_DIRS` for every session,
  loads it as `usage-band@inline`. A mod loaded this way hot-reloads into the
  running session when a module changes. Fast loop.
- **The installed copy** — `usage-band@usage-band` from the marketplace lives
  under `plugins/cache/`, keyed by the `plugin.json` version. Edits here reach
  it only after a release lands on `main` and the user runs
  `claude plugin marketplace update usage-band` and
  `claude plugin update usage-band@usage-band`.

Symptom of confusing the two: a fix that tests green and is visibly absent from
the band.

## What the band must keep doing

Each of these is pinned by a test in `plugin/tests/band.test.ts`; a change that
reds one is a change in behaviour, not a test to update.

- **Render what is beneath.** `ui.render` for `AbovePrompt` awaits `next(e)`
  first and returns it inside the band. Dropping it erases every other plugin's
  band.
- **Draw nothing before the first measurement.** The atom starts `null`; an
  empty band with `0%` everywhere reads as a broken quota.
- **Keep the clock running.** `session.start` arms `$.clock.every(60_000, …)` to
  invalidate `ui.render`. Without it an idle session freezes every reset
  countdown and pace tick.
- **Come back after `/clear`, `/resume` and `/branch`.** No `session.start`
  follows them and `/clear` empties the session's state, so `classic.SessionStart`
  re-reads `$.session.usage()` for those three sources; without it the whole
  band vanishes until the next response. Not `compact`: `usage()` there still
  holds the fill the compaction removed. The clock is not re-armed — only a
  hot reload cancels it.
- **Hold `5h` and `wk` until a reading.** `usage().rateLimits` holds only what
  this process's API responses reported, so it is empty at a session's start —
  including when the desktop app relaunches an idle session's process (seen
  when an app update moved the engine; no `SessionStart` is logged). `seed` sets
  `limitsPending`, the band draws both windows at `—`, and the first
  `session.measure` replaces them with the windows the account really has.
  The last reading is not kept in `$.store`: the mod stays read-only.
- **Hold `ctx` until a reading.** `usage().context` has no `tokens` or `percent`
  until the live window's first response (a new session, `/clear`), while the
  prompt, tools and memory files already fill it: the band draws `—`, never
  `0%`. Not the breakdown's estimate either: before a first response it read
  46k where that response then reported 74k (2026-11-27). The card's
  `new number` line is plain, as on a window with no reading: a grey square
  there would read as one more category.
- **Count `ctx` down to auto-compact; put no percent and no total beside it.**
  The figure is `compact in N`, N being the breakdown's `autoCompactThreshold`
  less the tokens in context, and the bar is full at the threshold. Both shares
  tried before it were misread: of the compaction window (`rawMaxTokens`, as
  `/context` divides), the 400k passed for the model's total; of the model's
  window, a third-full bar went red and then emptied. Its colour is `tone()` of
  the tokens over `rawMaxTokens`, rounded, which is how the desktop's own
  context ring is coloured, so the two change together. The fill and the colour
  have different denominators on purpose. Red is brief: before 18 compactions at
  367k of a 400k window it showed for the last 0 to 8 responses, amber or red
  for the last 6 to 38 (measured 2026-12-26). The ring's one other rule is not
  copied: it also turns amber on a cold cache past a token floor. Idle
  compaction (`idleCompaction`, from 200k after about an hour) comes early and
  the band does not mark it; the README says so. Threshold and compaction window
  are capped at `context.window`, since after a switch to a smaller model they
  can still be the larger one's.
- **Give `ctx` its share of the model's window when there is no threshold.**
  `36% 358k/1M`, coloured by that share: there the window's end is a real limit.
  A slash on the row therefore always means the model's total. A breakdown
  without a threshold means auto-compact is off, and the card says so; no
  breakdown means unknown, and the card says nothing. `context.percent` goes
  unused. A `session.measure` that leaves the context alone fetches no breakdown
  and must carry the last `detail` across.
- **Move `ctx` inside a turn.** `session.measure` fires when a turn ends, not
  per response, so `turn.step` writes each main-thread response's input tokens, and
  `session.compact` writes the result's `tokensAfter` — after a compaction
  `$.session.usage()` still reports the last response's fill. `tokensAfter`
  is the summary alone, so it adds the breakdown's `used` rows other than
  `Messages` (the prompt, tools and memory the next request still carries);
  that breakdown is stale too, its `Messages` row the removed one, so the
  card shows `tokensAfter` in that row's place. Both skip
  subagents; compaction also skips `precompute`.
- **Keep the terminal band to one line.** It is one `Text` with
  `wrap="truncate-end"`; a row of sibling Texts wraps each meter in a column of
  its own once the line outgrows the terminal.
- **Drop the terminal line's figures by urgency, not from the right.** The line
  is sized to `e.props.bodyColumns` (an 80-column terminal leaves the band 75),
  and what does not fit goes in `DROP`'s order, a whole kind at a time; every
  meter's own figure stays, `ctx`'s countdown whole. `ctxDetail` drops something
  only with auto-compact off. Cut from the right alone, an 80-column line with a step
  on each window lost the cost, and a 60-column one lost `cache` and `wk`'s
  countdown, while `(84k/200k)` stayed (seen 2026-11-27). `truncate-end` is what
  is left for a terminal narrower than those figures.
- **Count a window's `+N%` from your last message.** A `prompt.submit` whose
  `origin.kind` is `composer`, `bridge` or `sdk` stores each window's reading
  as its `base`, and each `session.measure` shows the rise over it. Not from the
  last measure: one also fires whenever a window crosses a whole point, and
  readings come whole, so the turn's final step was always 0. Not from
  `turn.start`: a background agent's report starts a main turn of its own (its
  submission's origin is `peer`). When that reading is 10 min old or more
  (`readAt`, stamped by each measure and main-thread step; subagent steps
  skip it to spare the band a redraw each), or undated because `seed` wrote
  it, the submit drops each such window's base and the turn's first priced
  main-thread `turn.step` takes it from `$.session.usage()`, so other
  sessions' spend before your message stays out. 5h alone stops at an hour
  (`QUIET_MAX_MS`): past it the first response re-sends the context uncached,
  the message's own spend, which can be whole 5h points. The desktop shows the
  step on the row as well as in the card. That row fits one line in a
  default-width pane only with `BAR.width` at 60, half-cell gaps inside each
  meter, and the cost moved into cache's card: the cost grows without bound,
  so on the row it wraps sooner or later. Each meter pads its right by half a
  cell, so a block on a row with no room left stays off the next label.
- **Let the bars take the desktop row's spare room, and part the blocks evenly.**
  `barWidth()` costs the row from `e.viewport.columns` at `CELL_PX` per cell and
  its figures at `CHAR_PX` per character, and grows every bar alike between
  `BAR.width` and `BAR_MAX`; `justifyContent="space-between"` spreads what is
  left, so an error in the estimate never makes the gaps uneven. No block has a
  `minWidth`: sized to each block's widest likely content, they drew gaps of 30,
  85 and 88 px around a short `5h` and `wk` (seen 2026-12-13). The price is that
  the blocks move when a figure gains or loses a character. The constants are
  measured, not reported, so a font or zoom change can wrap the row;
  `OUTER_GAP_PX` is the margin. A window outside `FIRST_ROW` (a gateway's
  `spend_limit`, a kind the band does not know) is drawn after `cache` in a Box
  with `minWidth="100%"`, which puts it on a second row. A percent there must be
  whole: the engine drops the whole tree for `45.9%`.
- **Count the cost's `+~$N` from your last message too.** The same
  `prompt.submit` stores `costUsd` as `costBase`; `session.measure` rebuilds the
  state from its event, so it must carry `costBase` across or the step dies at
  the first reading. No quiet-stretch rule: the cost is this session's alone.
  Drawn in cache's card, and on the terminal line only for an account with no
  `5h` or `wk` window: on a plan the dollars are no charge.
- **Count the prompt cache down from the request's start.** A main-thread
  `turn.step` reads the clock before `next(e)`: a cache entry's lifetime runs
  from the start of the request that read or wrote it, and every such request
  restarts it. The lifetime is an hour when the step reports
  `ephemeral_1h_input_tokens`, else five minutes when it reports
  `ephemeral_5m_input_tokens`, else the one last named: a server tool adds
  five-minute writes of its own beside Claude Code's hour. Both fields are
  newer than the CI pin (in 2.1.331, not in 2.1.325) and are read through a
  cast: no field, no line. `session.measure` must carry `cacheTtlMs` and
  `cacheUntil` across, as it does `costBase`. Subagent steps are skipped: their
  cache is not the main thread's.
- **Name a fallback model only while it answers.** A main-thread `turn.step`
  whose `e.model` is not `$.session.model()` stores the step's model, and the
  next step on the session's model clears it. The session's model is read at
  each step, so a `/model` switch is no fallback. Both strings are full ids on
  2.1.325 and 2.1.331, whether the session was started by alias or by id, so
  they are compared as they come. Terminal: the name in `warning` in front of
  `ctx`, never dropped. Desktop: the row is full, so `ctx`'s label turns
  `warning` and its card gains a plain `answered by` line. Not caught: the API
  answering with another model than the request named. `session.measure` must
  carry `fallbackModel` across. A test that raises `turn.step` has to answer
  `session.model`.
- **Warn once per window.** A `session.measure` whose forecast runs a window
  out before its reset raises one `$.ui.toast`, remembered as `kind@resetsAt`
  in the `warned` atom. The membership check sits inside `update`'s callback:
  `update` retries on a version miss, and a `read` before it lets two
  overlapping measures both toast. `$.ui.notify` is no substitute: on the
  desktop it answers `no-surface` and shows nothing.
- **Time a burst by its rises, and only in the card.** A measure fires at every
  whole-point crossing, so each reading of the same `kind@resetsAt` that passes
  a whole point over the previous one is logged in the limit's `rises` with
  `$.clock.now()` (the last 16). Not every rise: a turn's end also reads tenths.
  A session's first reading is no rise, since when it was reached is unknown. A
  window card draws `at this speed: ~Xh left` from the newest run of three or
  more rises spanning ten minutes or longer, no gap past `BURST_GAP_MS`, and
  drops it once the last rise is older than that gap. It never colours a meter
  or raises a toast: on a 168 h window every fan-out would trip it.
- **Forecast only from a recent reading.** A window card's `at reset` /
  `runs out` line needs `readAt` under 10 min old (`QUIET_MIN_MS`, the same
  bound the `+N%` re-base uses); an undated reading has none. Spread over the
  idle time since, an old reading forecasts a slowdown other sessions may not
  have had. The toast is untouched: a measure always carries its own reading.

- **Step aside for a survey.** `e.props.hasSurvey` returns `below` untouched.
- **Write the headline before the breakdown.** `session.measure` writes the
  figures from the event first, then fetches the breakdown and writes again, so
  a failed breakdown leaves `ctx`, the windows and the cost current.
  `session.compact` does the same with `tokensAfter`.

Two more have no test, because the harness cannot see them:

- **Let a step with no usage, and a message before the first reading, pass.**
  `turn.step` returns early on `usage: null` and `prompt.submit` leaves a `null`
  atom alone. A hook that throws there is skipped and the event goes on, so the
  drawing and the result are the same with or without the guard.
- **Date a reset past a calendar week, not past 168 hours.** The two part only
  when the clocks change within that week, and a test cannot set its time zone.

## Colours

The desktop bar is an SVG image, so theme keys never reach it — `FILL` and the
tick colours in `plugin/hooks/bar.ts` are literals sampled from the app's own
usage panel. A tick the fill has passed turns white across the fill: that
`#fff` is chosen for contrast, not sampled. The image does follow the app's
own light or dark setting through `prefers-color-scheme` (probed 2026-11-02:
app Light over macOS Dark matched `light`), so a bar with a pace tick carries
a fixed `<style>` that darkens it to `PACE_TICK_LIGHT` on light, chosen to keep
the dark theme's contrast on the sampled light track, not sampled.
`rsvg-convert` ignores the rule, so the PNGs stay as they are, and the hero
strips it: it paints its own dark band, which a light-mode reader would see
under a darkened tick. The percent text beside it uses the
theme keys `warning` / `error`. The `ctx` hover card's category squares are literals too
(`CONTEXT_SWATCH` in `plugin/hooks/register.tsx`), sampled from the desktop
`/context` panel, which colours categories by rank — the four largest blue,
orange, green, amber, the rest grey — whatever their theme key. The card ranks
by the local estimate, so its colours mark rank, not a category's `/context`
colour. Under a card's title, lines that are always there are plain text and
come first; a line that comes and goes (a window's forecast, speed and step) opens
with the rest-grey square (`CONTEXT_SWATCH_REST`) and sits below them, so a
coloured square in a card always means a rank. A category's
own `color` key draws the terminal's palette instead. The 75% / 90% steps in `tone()` are
the desktop app's: its frontend bundle (`ion-dist.asar`) holds them as
`{warning:75,critical:90}`, read in app 20.3155.1. For `5h` and `wk` the app
takes the colour the server sends with each window, which a mod is not given, so
there the two can differ. `README.md` quotes them;
change both.

## `plugin/hooks/bar.ts` stays plain

It must not import `claude-code`. Every generator under `tools/` imports it
under plain node, and that import is what makes the images the mod's own
drawing rather than a copy of it.

## Commands

```bash
claude plugin validate .                 # the marketplace manifest ONLY — it does not descend into plugin/
claude plugin validate --strict plugin   # the plugin + every engine call the module makes; warnings fail
claude plugin test plugin                # plugin/**/*.test.ts in the engine's harness; exits 1 on a failure
(cd plugin && tsc -p .)                  # only after the mod has loaded once — see below
node tools/make-hero.mts                 # README hero; NO ARG OVERWRITES docs/band.svg
node tools/make-social-card.mts | rsvg-convert -o docs/social-card.png       # social preview
node tools/make-icon.mts | rsvg-convert -o plugin/.claude-plugin/icon.png    # marketplace icon
```

Neither local `validate` runs the official marketplace's review checks; the
holds above show up only in the developer portal.

`plugin/.claude-plugin/types/` is written by the engine when the mod loads and
is gitignored; `plugin/tsconfig.json` extends it, so `tsc` has nothing to
extend on a fresh clone. `tools/` sits outside it on purpose — it runs under
node, not the engine.

## The hero

`docs/band.svg` is generated, and byte-reproducible: the generator is string
assembly with no fonts or rasteriser involved. CI regenerates it and `cmp`s the
committed file, so changing `bar()`, `FILL` or a tick colour without rerunning
`node tools/make-hero.mts` reds the build. The README's `width=` must match the
SVG's own `width`; nothing checks that.

## The social card and the icon

`docs/social-card.png` is the repo's social preview, drawn by
`tools/make-social-card.mts` from the same `bar()` plus `plugin.json`'s
description, then rasterised by `rsvg-convert`. Two triggers stale it: the
drawing moving (`bar()`, a fill, a tick colour) and the description changing.
The script throws if the description stops reading `<tagline>: <accent>`.
GitHub takes the social preview only through Settings → General → Social
preview, so a regenerated PNG is not live until someone uploads it there.

`plugin/.claude-plugin/icon.png` is the marketplace listing icon, drawn by
`tools/make-icon.mts` from `bar()` alone. The marketplace takes the icon only
from the first save or submission in the developer portal, so regenerating it
after that changes the file and not the listing.

Neither PNG is checked in CI: both depend on the machine's rasteriser, so they
are not byte-reproducible.

## CI and releases

`.github/workflows/check.yml` installs Claude Code at a PINNED version from npm,
then validates the marketplace and the plugin (strict), tests, and checks the
hero, on every PR and push to `main`. The pin is the version the README's
requirements line and `llms-install.md` name; bump all three together.

The version line in `plugin/.claude-plugin/plugin.json` landing on `main` is
the publish; a tag or a GitHub release publishes nothing. After a release PR
merges, tag its merge commit with an annotated `vX.Y.Z` (`git tag -a vX.Y.Z
<merge> -m "usage-band X.Y.Z"`), push the tag, then
`gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes-file <notes>`:
the notes are the release PR's "What ships" list, plus a compare link to the
previous tag. Every release since 0.1.0 has both.

A repository ruleset on `main` takes a change only through a pull request whose
`check` job passed, and refuses a direct push, a force-push and deletion. Rename
the job and the ruleset's required check must follow, or every PR blocks.
