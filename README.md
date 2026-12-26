<div align="center">

# 📶 usage-band

[![CI: check](https://github.com/zexion7873/usage-band/actions/workflows/check.yml/badge.svg)](https://github.com/zexion7873/usage-band/actions/workflows/check.yml)

<img src="docs/band.svg" width="629" title="Drawn by the mod's own bar() from sample figures — not a screenshot." alt="The usage band, drawn by the mod's own bar() from sample figures rather than a screenshot: ctx just over half full in blue and reading compact in 76k, 5h at 78% in amber with 1h48m to reset and its pace tick at 64% drawn white where the fill covers it, wk at 92% in red with 2d21h to reset and its pace tick at 59% likewise white, then cache 83%.">

**Context fill and every rate-limit window Claude Code reports, always on, right
above the Claude Code prompt — in the desktop app's Code tab as well as the
terminal.**

[![License: MIT](https://img.shields.io/github/license/zexion7873/usage-band?style=flat)](LICENSE)
[![Surface: desktop | terminal](https://img.shields.io/badge/surface-desktop%20%7C%20terminal-lightgrey?style=flat)](#%EF%B8%8F-desktop-and-terminal)
[![Network: none](https://img.shields.io/badge/network-none-brightgreen?style=flat)](#-how-it-works)

No status-line script. No network requests. No model calls. One mod reading
Claude Code's own session usage.

</div>

---

## 🚀 Install

### 🤖 Hand it to your agent

Paste this and walk away:

```text
Fetch and follow https://raw.githubusercontent.com/zexion7873/usage-band/main/llms-install.md
```

It installs from the CLI and verifies the install. Recipe in
[llms-install.md](llms-install.md).

### 🧑 Or type it yourself

From inside a Claude Code terminal session:

```text
/plugin marketplace add zexion7873/usage-band
/plugin install usage-band@usage-band
```

Pick the user scope. The band appears in that session at once. Installed at the
user scope, it also loads in sessions the desktop app starts — the desktop Code
tab cannot run `/plugin` itself, so install from a terminal once.

> [!IMPORTANT]
> **Requirements:** a Claude Code build with function-hook plugins (mods). CI
> validates and tests against Claude Code 2.1.308; older builds are unmeasured.

---

## 📊 What it shows

|   | Item | Meaning |
|:-:|------|---------|
| 🧠 | **`ctx`** | How many tokens are left before auto-compact: `compact in 283k`. The bar is full at the compact point (`compact due` from there on) and drops back after a compaction. With auto-compact off, it is the share of the model's window instead: `36% 358k/1M`. |
| ⏱️ | **`5h`**, **`wk`** | Each rate-limit window: percent used and time until it resets. A grey tick marks the share of the window already elapsed, white where the fill has passed it — a fill past the tick is burning faster than an even pace. Once a window has moved since your last message, `+N%` beside its percent says how far, and the window's card on the desktop repeats it. The windows are the account's, so every session on it counts toward that step, not only this one — except after 10 minutes or more with no response in this session's main thread (up to an hour for `5h`), or after a `/clear`, `/resume` or `/branch`, when the step counts from your message's first response, leaving out what was spent before you wrote. |
| 💳 | **`spend`** | The spend limit, when the account has one. |
| ♻️ | **`cache N%`** | Cache reads as a share of all input tokens in the last response. |
| 💵 | **`~$N.NN`** | Session cost at API token prices: an estimate Claude Code prices locally, hence the `~`, and it can run over or under the bill. On a subscription the plan counts requests against the `5h` / `wk` limits or bills them as usage credits — fast mode does even with plan usage left — and only the credits are charged on top of the plan. On the desktop it is in the card that opens over `cache`, so the meters keep one row however large it grows. |

Meters turn amber at 75% and red at 90%, the steps the desktop app uses for its own
usage ring. While `ctx` counts down, its colour follows the share of the
compaction window in use, as that ring's does: with the default 400k window on a
1M model, amber from about 300k in context and red from about 360k, just short of
the compaction at 367k.

The countdown can end early. It counts what the last request sent, not the reply
or the tool results since, so auto-compact usually fires with some tokens still
showing, up to about 20k. Where the prompt cache lasts an hour (the default within
a subscription's included usage), Claude Code also compacts a conversation of 200k
tokens or more left idle for about an hour ([`idleCompaction`](https://code.claude.com/docs/en/settings-reference#idlecompaction),
on by default), whatever the countdown says. After `/model` or `/autocompact` it
is right again from the end of the next turn.

When a `5h` or `wk` window is on course to run out before it resets, at the
rate it has burned so far, a toast says so once per window: `5h runs out in
~40m, before its 15:00 reset`. Claude Code's own notice comes near the limit;
this one comes while there is still time to slow down.

### 🖥️ Desktop and terminal

On the desktop each meter is a bar, and the bars stretch into the room their
figures leave: longer in a wide pane, or on an account with fewer windows (a
verified Ultra plan has no `5h`, an API key has none). Hover a bar for a card
with its detail, which a screen reader also reads:

- **`ctx`**: the tokens in context, the compact point, the model's window and
  the share of it in use, then the five largest context categories. `/context`
  and the desktop's own context panel divide by the compaction window instead,
  so their percent is higher where that is smaller than the model's (400k by
  default on current 1M models, from Claude Code 2.1.334). The categories' sizes
  are a local estimate (`~`) and can differ from `/context`, which counts them
  exactly. Each square marks a rank the way `/context` colours its own — blue,
  orange, green, amber, then grey — so where the two rankings differ, a
  category's colour differs too. In every card, a line that comes and goes opens
  with a grey square, so a coloured one always marks a rank.
- **A rate-limit window**: how much of the window has elapsed and the local
  time it resets (its date, when that is more than a week away); then, when
  they apply, where it ends up if the rest of it burns at the rate so far — in
  amber when that runs it out before the reset, and only from a reading under
  10 minutes old, as other sessions may have spent since —, how long the rest
  lasts at the speed of the last few points while they keep coming, and how far
  it moved since your last message.
- **`cache`**: the three token counts behind the percent — read from the cache,
  written to it, and not cached — then how long the prompt cache still lasts,
  the session cost, what it is priced at, and how much your last message has
  added to it, subagents' requests included. The cache's lifetime starts over
  with every response in the main conversation; once it has run out, the card
  says the next message goes out uncached and the row's `cache N%` turns amber,
  in the terminal too. That needs a Claude Code new enough to report the
  lifetime of a cache write (2.1.331 does, 2.1.325 does not); on an older one
  the line is simply absent.

The terminal draws the headline figures as one line of text:

```text
ctx compact in 76k · 5h 67% (1h48m) · wk 89% (2d21h) · cache 83% · ~$1.23
```

On an account with no `5h` or `wk` window (an API key, a gateway), where the
dollars are what is charged, the cost is followed by what your last message has
added to it: `~$1.23 +~$0.42`.

In a terminal too narrow for all of it, the line stays one line and gives up
its least urgent figures first: the step on the cost, the `(358k/1M)` beside
`ctx` when auto-compact is off, the cost, `cache`, the `+N%` steps, then the
reset countdowns. The countdown on `ctx` and every percent stay; only a terminal
narrower than those ends the line in `…`.

When Claude Code answers with a model other than the session's — a fallback —
the band names it for as long as that lasts: the terminal line begins with the
model's name in amber (`haiku-5-5 · ctx compact in 76k …`), and on the desktop the `ctx`
label turns amber and its card says `answered by: haiku-5-5`. The windows burn
at a different rate then; `ctx` still counts to the session model's compact point. A model you
switch to with `/model` is the session's own and is not marked.

Reset countdowns and pace ticks keep moving while the session sits idle — the
band redraws once a minute rather than waiting for the next response. A window
whose reset passes while the session sits idle reads `— (reset)` until the next
response brings its new figure; not `0%`, since other sessions on the account may
already have spent from the new window. A session that starts with no reading
yet — a new one, or one the desktop app relaunched while it sat idle — holds
`5h` and `wk` at `—` until the first response says which windows the account has.
`ctx` holds `—` until that first response too, and again after `/clear`: the
system prompt, tools and memory files already fill the window, so `0%` would be
a reading nobody took.

### 🎯 Use cases

- **Compact on your terms.** Before starting a long task, read the countdown on
  `ctx`. If the task needs more than is left, run `/compact` or start a fresh
  session now, instead of having auto-compact fire halfway through the work.
- **Pace a rate-limit window.** On the desktop, when the `5h` fill runs past its tick, you
  are spending faster than an even pace and will hit the limit before it
  resets. The countdown beside it says how long the rest has to last.
- **See usage in the desktop app at all.** In the Code tab, where status-line
  meters never run, glance above the prompt instead of opening the usage panel.

---

## 🖥️ Desktop and terminal

A `statusLine` command never runs in the desktop Code tab, so every status-line
usage meter is invisible there. usage-band is a **mod** — a plugin of function
hooks — and draws into the prompt area itself, which both surfaces render.

It steps aside while Claude Code shows a survey above the prompt, and keeps
whatever other plugins drew beneath it.

---

## 🔧 How it works

```mermaid
flowchart LR
    Start["session.start, /clear, /resume, /branch<br/>usage + breakdown"]
    Measure["session.measure<br/>after every turn"]
    Step["turn.step<br/>ctx after every response"]
    Compact["session.compact<br/>size it leaves"]
    State[("usage atom<br/>plugin state")]
    Render["ui.render · AbovePrompt"]
    Desk["🖥️ desktop<br/>SVG bars"]
    Term["⌨️ terminal<br/>one line of text"]
    Clock["every 60 s"]

    Start --> State
    Measure --> State
    Step --> State
    Compact --> State
    State --> Render
    Render --> Desk
    Render --> Term
    Clock -.->|"invalidate"| Render
```

Every figure comes from Claude Code's own session usage, read locally. The mod
writes no files, opens no ports, and makes no network requests or model calls —
`claude plugin validate plugin` prints every engine call it makes.

Every hook hands its event on, and its result back, unchanged — none of them
adds context, touches your prompt, or alters a response. What each one does
with what it sees:

| Hook | Reads | Changes |
|------|-------|---------|
| `session.start` | The session's usage. | Its own state; starts the 60 s redraw. |
| `classic.SessionStart` | The session's usage again, after `/clear`, `/resume` and `/branch` only. | Its own state. Nothing in the event: no context is added, no setting or instruction is touched. |
| `prompt.submit` | Where the submission came from, never its text. | Its own state: each window's reading becomes the base for `+N%`. The prompt goes on as you wrote it. |
| `session.measure` | The figures in the event. | Its own state; raises the run-out toast. |
| `turn.step` | The response's token counts, never its content. | Its own state: `ctx`, and after a quiet stretch the base for `+N%`. |
| `session.compact` | The size the compaction leaves. | Its own state. |
| `ui.render` · `AbovePrompt` | Its own state. | Draws the band above whatever is already there. |

---

## 🩺 Troubleshooting

| Symptom | Check |
|---|---|
| No band at all | `claude plugin list` should show `usage-band@usage-band` as loaded. A session picks up plugins only when it starts, so open a new one after installing or updating. Mods also need a recent Claude Code — see Requirements. The band draws in a terminal session (an editor's integrated terminal included) and the desktop app's Code tab; the VS Code extension's panel and the mobile app draw none. |
| Band missing for a moment | It steps aside while Claude Code shows a survey above the prompt, and draws nothing until the session has started. |
| No `5h` / `wk` / `spend` | Only the windows Claude Code reports for your account are drawn; `spend` appears only with a spend limit. |
| No per-model weekly window (Fable) | Claude Code reads it but does not pass it to mods, whichever model the session runs, so `wk` is the account's overall week. Tracked upstream in [anthropics/claude-code#101847](https://github.com/anthropics/claude-code/issues/101847); once mods receive it, the band draws it after `cache`. |
| A figure looks wrong | Compare it with Claude Code's own usage panel, then [open a bug](https://github.com/zexion7873/usage-band/issues/new?template=bug.yml) with both values and where you ran it. |

---

## 🧹 Uninstall

```text
/plugin uninstall usage-band@usage-band
```

The mod writes nothing to disk of its own, so there is nothing else to clean up.

---

## 🛠️ Develop

```bash
claude plugin validate --strict plugin
claude plugin test plugin
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the dev loop and the traps worth
knowing first; [AGENTS.md](AGENTS.md) has the rest.

---

## ⚖️ Disclaimer

Unofficial community project. Not affiliated with, endorsed by, or sponsored by
Anthropic.
