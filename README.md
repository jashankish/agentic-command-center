# Agentic Command Center

Hi folks! I'm publishing a useful little tool I've built for managing multiple AI-enabled projects in parallel. This dashboard is something that's intended to stay up on your screen during development so you can stay organized and focus on what's most important.

The tool is designed as a macOS desktop app (Electron + React + TypeScript) that is a single, always-on-top **command
center** for every project you work on. Instead of juggling terminals, GitHub tabs, and Claude
Code, it pulls all of it into one window: each repo's git status, CI result, open pull requests,
Claude Code cost and sessions, running dev servers, your GitHub inbox, and your contribution graph.
A pull-out **activity feed** adds a live, cross-repo stream of your latest commits — each summarized
by a **local LLM** — so you can see what your agents have shipped at a glance. A second pull-out, the
**terminals panel**, lists every open terminal with live Claude session states: sessions **blocked on
a permission prompt or your reply flash**, and clicking one jumps straight to that window. A
**"Looping now"** strip in that panel keeps every running `/loop` and scheduled (**cron**) session
pinned in view, and its **Scheduled** tab pulls in the cloud scheduled tasks from
[claude.ai/code/routines](https://claude.ai/code/routines) — what each runs, when it fires next,
and how its last runs went — so long-running automations never slip off your radar, on this Mac or
off it. And an **awake** pill in the
window's bottom-right corner keeps the Mac awake — **lid closed included** — for exactly as long as
you choose, so overnight agent runs don't stall when the laptop sleeps, then puts everything back.

Everything is **read-only and local-first** — the app shells out to tools you already have (`git`,
the [GitHub CLI](https://cli.github.com), Claude Code) and **never stores a single credential of its
own**. If a tool isn't installed or signed in, that one panel simply shows as unavailable and the
rest keeps working.

<p align="center">
  <img src="docs/screenshot.png" alt="Agentic Command Center dashboard: the health bar leading with a 'waiting on you' chip, grouped repository cards, the GitHub inbox, Claude Code quota bars and cost, the GitHub contribution graph, an Awake chip, and the awake pill counting down in the bottom-right corner" width="420" />
</p>

> **macOS only.** This app targets macOS exclusively. Several core features rely on macOS-specific
> APIs: the Claude usage token is read from the **macOS Keychain**, calendar events and the
> terminals panel (tab listing + click-to-focus) use **AppleScript**, dev-server detection uses
> **`lsof`**, editor/Finder/Terminal launching uses **`open -a`**, and awake sessions rely on
**`pmset`**, **`ioreg`**, and a **launchd** recovery agent. The prebuilt `.dmg` runs on
> Apple Silicon (arm64); Intel Mac users can build from source with `npm run dist`. **Linux and
> Windows are not supported.**

---

## Table of contents

- [Features at a glance](#features-at-a-glance)
- [Requirements](#requirements)
- [Install](#install)
- [The interface, explained](#the-interface-explained)
  - [Toolbar](#toolbar)
  - [Health bar](#health-bar)
  - [Repository cards (dashboard view)](#repository-cards-dashboard-view)
  - [Compact view](#compact-view)
  - [Command palette (⌘K)](#command-palette-k)
  - [Standup digest](#standup-digest)
  - [Activity feed](#activity-feed)
  - [Terminals panel](#terminals-panel)
  - [GitHub inbox](#github-inbox)
  - [Claude Code Usage & cost](#claude-code-usage--cost)
  - [GitHub Contributions](#github-contributions)
  - [Info card](#info-card)
  - [Awake sessions (keep the Mac awake)](#awake-sessions-keep-the-mac-awake) —
    [quick start](#quick-start), [settings](#settings-), [lid-close access](#lid-close-access)
- [Where your data comes from (and privacy)](#where-your-data-comes-from-and-privacy)
- [Refresh cadence](#refresh-cadence)
- [Configuration & persisted state](#configuration--persisted-state)
- [How it works (architecture)](#how-it-works-architecture)
- [Security model](#security-model)
- [Project layout](#project-layout)
- [Development](#development)
- [Building & releasing](#building--releasing)
- [FAQ](#faq)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Features at a glance

**Repositories**
- Import any number of local git repos; see commit/push/pull state at a glance.
- One-click **sync** (stage → commit → push) and **fetch** per repo.
- Per-repo **CI status**, **open-PR / needs-review / assigned-issue** counts (via `gh`).
- Last-commit age, expandable **changed-file list**, and **npm script runner** (dev/build/test/…).
- Quick actions: open in **editor / Terminal / Finder / GitHub**.
- **Favorite** (★) and **group** repos; the dashboard organizes into labeled sections.
- **Compact view** — the classic colored-tile grid — toggleable from the toolbar.
- **Activity feed** (pull-out) — a live, RSS-/social-style stream of recent commits across **every**
  repo, each summarized **on-device by Apple Intelligence** (macOS 26+); falls back to raw commit
  messages when the model isn't available.

**Agentic / Claude Code**
- Per-project **estimated cost** (today / this week / all-time) computed from local transcripts.
- **Active session** detection ("working now"), session counts, and your **recent plan files**.
- **Quota bars** (5-hour, weekly, weekly-Opus) with a reset countdown.
- **Terminals panel** (pull-out) — every open Terminal.app / iTerm2 tab with **live Claude session
  states** (working / your turn / **needs permission**, incl. what the tool wants to run). Blocked
  sessions **flash**, a red **"waiting on you"** chip + dock badge + native notification route the
  attention, and clicking an entry **jumps straight to that terminal**. Optional one-click
  **Claude Code hooks** upgrade states from inferred to exact, updating instantly.
- **"Looping now" strip** — a glowing pop-out pinned inside the terminals panel that surfaces every
  active **`/loop`** run and scheduled (**cron**) prompt, each flashing its live state, so
  long-running automations stay visible **between iterations**. Identified straight from the
  submitted prompt — and detected even **without the hooks**, since a loop usually outlives any
  hook install. A **cloud** run in flight joins the same strip.
- **Scheduled tab** — the **cloud scheduled tasks** ("routines") on your claude.ai account, read
  from the same listing [claude.ai/code/routines](https://claude.ai/code/routines) draws: on/off,
  the schedule in words, the **next run** countdown, the repo, and a row of pips for how the **last
  runs** ended (succeeded / failed / cancelled). A task mid-run says **running**; clicking any row
  opens it on claude.ai, where editing and **Run now** live.

**Keeping the Mac awake**
- **Awake sessions** — a corner pill that keeps the Mac awake for a **set duration** (days / hours /
  minutes, or a preset), never an open-ended toggle. Shows a live countdown, adds time in one click,
  and ends early only on a **press-and-hold**.
- Survives **closing the lid** (via `pmset disablesleep`, after a one-time, password-approved
  four-command sudoers rule); without it, sessions still hold while the lid is open.
- **Lid-close actions**: sleep the display, mute audio, Low Power Mode, and **freeze** chat apps
  (Slack, WhatsApp, Discord by default) — all undone when the lid opens.
- **Start automatically when agents work** (opt-in) — no session running and a Claude session
  starts working? A 30-minute session starts on its own and follows the agents until they're idle.
- **Stay awake while agents work** (opt-in) — if the timer runs out while a Claude session in the
  terminals panel is still mid-turn, the session keeps going 15 minutes at a time (12 h cap).
- **App Nap off for agent apps** (opt-in) — terminals, editors, and agent apps stay unthrottled for
  the session; each app's previous setting is journaled and put back afterwards.
- **tmux "continue" nudge** (opt-in) — when the network returns after a 90 s+ outage, types
  `continue` into tmux panes you've marked, so agents stalled on failed API calls retry.
- **Unthrottled browsers** — spots Chrome / Chromium / Arc / Comet running without the flags that
  stop them throttling hidden windows (every window, once the lid closes) and offers a confirmed
  one-click relaunch with them, so browser-driven agents keep going.
- **Battery & heat floors** (Low Power Mode below 40%, end below 10%, heat rules) and a
  **crash-safe recovery journal** + launchd backstop so a crash never leaves sleep disabled.

**GitHub**
- **Contribution graph** (incl. private contributions) with a current-streak readout.
- **Inbox**: notifications + your open PRs with checks and review state.

**Local environment & productivity**
- Running **dev servers** detected and mapped to the owning repo (click the port to open it).
- **Aggregate health bar** summarizing everything in one line, plus CPU/RAM and next calendar event.
- **⌘K command palette**, cross-repo **standup digest**, **folder scanning** to bulk-import repos.
- **Native notifications** on CI failures, new review requests, high Claude usage, and Claude
  sessions blocked on a permission prompt (with a once-per-spell stale nudge) — each class
  toggleable from the terminals panel.
- **Settings export/import** to move your setup between machines.

---

## Requirements

| To use… | You need… |
|---|---|
| **The app at all** | macOS (Apple Silicon for the prebuilt `.dmg`; build from source for Intel). |
| **Repo status / commit / push / fetch** | `git` on your `PATH`, plus your usual push auth (HTTPS credential helper or SSH key). |
| **CI, PRs, issues, inbox, contribution graph** | [`gh`](https://cli.github.com) installed and signed in (`brew install gh && gh auth login`). |
| **Claude usage bars + cost panel** | [Claude Code](https://claude.com/claude-code) installed and signed in on this machine. |
| **Scheduled tab (cloud tasks)** | [Claude Code](https://claude.com/claude-code) signed in with a claude.ai account (the same token the quota bars use). Scheduled tasks need Pro, Max, Team, or Enterprise; with none on the account the tab just says so. |
| **Terminals panel** | Terminal.app and/or iTerm2 running, plus a one-time macOS **Automation** consent per app. Exact session states are an *optional* one-click hook install from the panel. |
| **Activity-feed AI summaries** | An Apple Silicon Mac on macOS 26+ with **Apple Intelligence** enabled — *optional*; without it the feed shows raw commit messages. |
| **Awake sessions** | Nothing for the basic timer. To survive **closing the lid**, a one-time admin approval of the four-command `pmset` rule (**Set up…** in the popover). The tmux nudge needs [tmux](https://github.com/tmux/tmux) 3.0+; the agent-aware rules use the terminals panel's session detection. |
| **Today's calendar event** | macOS Calendar with at least one account (grants an Automation prompt once). |
| **Building from source** | Node.js ≥ 22.12 with npm (plus Xcode 26+ or its Command Line Tools to compile the on-device summarizer helper — optional). |

Everything is **optional and independent** — missing `gh`, Claude Code, or Calendar only disables
that specific panel, and without **Apple Intelligence** the activity feed simply shows raw commit
messages instead of AI summaries.

---

## Install

### Option A — Prebuilt app (`.dmg`)

1. Download the latest **`.dmg`** (Apple Silicon / arm64 — e.g.
   `Agentic.Command.Center-<version>-arm64.dmg`) from the
   [**Releases**](https://github.com/jashankish/agentic-command-center/releases) page.
2. Open the `.dmg` and drag **Agentic Command Center** into **Applications**.
3. **First launch (ad-hoc signed app).** The build isn't notarized with an Apple Developer
   certificate, so Gatekeeper blocks it once. Double-click the app (macOS says it *"could not
   verify"* it — click **Done**), then open **System Settings → Privacy & Security**, scroll down,
   and click **Open Anyway**. On macOS 14 and earlier, **right-click → Open → Open** also works.
   Or skip the dialog entirely by clearing the quarantine flag:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Agentic Command Center.app"
   ```
   > Seeing **"damaged and can't be opened"** instead? That's a `.dmg` from **v1.2.0 or older**,
   > whose app bundle had no valid signature — grab v1.2.1+ (or run the `xattr` command above,
   > which clears it too).
4. Launch it, click **+** to import repos, and (optionally) run `gh auth login` for the GitHub
   panels and enable **Apple Intelligence** (System Settings) for AI-summarized activity-feed
   entries.

### Option B — Build it yourself

```bash
git clone https://github.com/jashankish/agentic-command-center.git
cd agentic-command-center
npm install

npm run dev        # run from source with hot reload
# — or —
npm run dist       # package a .dmg for your Mac's architecture → dist/
open dist/
```

A self-built `.dmg` is ad-hoc signed too (an `afterPack` hook runs `codesign -s -`), but macOS only
quarantines files downloaded from a browser — a locally built app launches without the Gatekeeper
step. The [`build.sh`](#building--releasing) helper wraps `npm run dist` and can commit/push/release
in one command.

Both `npm run dev` and `npm run dist` first compile the small Swift helper behind the activity
feed's on-device summaries (`native/summarizer.swift` → `resources/bin/commit-summarizer`), which
needs **Xcode 26+** (or its Command Line Tools) for the macOS 26 SDK. Without it the build prints a
warning, skips the helper, and everything else works — the feed just shows raw commit messages.

---

## The interface, explained

The window stacks, top to bottom: **toolbar → health bar → repositories → GitHub inbox → Claude
Code usage → GitHub contributions**. Hover almost anything for a tooltip, and click the **ℹ️**
toolbar button anytime for an in-app legend of every icon plus the cost math.

### Toolbar

| Button | Does |
|---|---|
| 〰️ **Activity** | Slide out the [activity feed](#activity-feed) — recent commits across every repo (highlighted while open). |
| ⌨ **Terminals** | Slide out the [terminals panel](#terminals-panel) — every open terminal with live Claude session states and click-to-jump. **Pulses** while a session waits on you. |
| 🔍 **Search** | Open the [command palette](#command-palette-k) (also **⌘K**). |
| 📋 **Standup** | Open the [standup digest](#standup-digest). |
| ℹ️ **Info** | Open the [info card](#info-card) — a legend for every symbol and the cost logic. |
| ▦ / ▤ **Layout** | Toggle **dashboard** (cards) ↔ **compact** (tiles). |
| ↻ **Refresh** | Re-fetch every panel now. |
| **+** **Import** | Add local git repos via a folder picker. |
| 📌 **Pin** | Keep the window floating above other apps (on by default; highlighted when active). |

### Health bar

A live, one-line summary directly under the toolbar. Each chip only appears when relevant:

- **N waiting on you** — Claude Code sessions blocked on a permission prompt or your reply; open
  the [terminals panel](#terminals-panel) and click one to jump there. Permission prompts always
  count; finished turns only while recent, so a session left idle overnight doesn't nag.
- **N need attention** — repos that are uncommitted, unpushed, unpulled, or have no upstream.
- **N CI failing** — repos whose latest GitHub Actions run failed.
- **N to review** — open PRs across your repos that request *your* review.
- **$X Claude today** — estimated Claude Code spend today (see [cost](#claude-code-usage--cost)).
- **N sessions active** — Claude Code sessions touched in the last few minutes.
- **N dev servers up** — running local servers mapped to an imported repo.
- **Awake · 2h 48m** — an [awake session](#awake-sessions-keep-the-mac-awake) is holding the Mac
  awake (blue = lid-close safe, amber = lid open only); *Awake restore pending* flags an unfinished
  restore. Click it to open the awake popover.
- **&lt;event&gt; · time** — your next calendar event today.
- **CPU x% · RAM y%** — system load (1-minute average) and memory use.

### Repository cards (dashboard view)

Each imported repo is a card. The **left accent stripe** and **status dot** encode git state:

| Color | Meaning | Example badge |
|---|---|---|
| 🟢 Green | Clean and pushed | `Up to date` |
| 🟡 Amber | Ahead and/or behind the remote | `2 to push`, `1 to pull`, `2 to push · 1 to pull` |
| 🔴 Red | Uncommitted changes in the working tree | `4 changed`, `4 changed · 2 to push` |
| ⚪ Gray | No upstream branch, or not a git repo / error | `No upstream`, `Missing Repo` |

Other elements on a card:

- **Branch · age** — current branch and time since the last commit (e.g. `main · 4h ago`).
- **CI badge** (✓ / ✕ / …) — pass / fail / running for the latest Actions run (needs `gh`).
- **Chips** — `$ today` (green pulse = a session is active right now), a clickable **`:port`** for a
  running dev server, **`N PRs`**, **`N to review`**, **`N issues`**, and a **`# group`** chip.
- **Actions row**:
  - **Sync** — stage all → commit (you'll be prompted for a message) → push the current branch
    (sets upstream with `-u origin <branch>` on first push). Only shown when there's something to do.
  - **Fetch** (⬇) — `git fetch origin` so ahead/behind counts stay accurate.
  - **Start Claude session** (✳ spark) — a new Terminal window at the repo running `claude`,
    tracked in the [terminals panel](#terminals-panel) even without the global hooks.
  - **Editor / Terminal / Finder / GitHub** — open the repo in your editor (Cursor, VS Code, Zed, or
    Sublime — whichever is installed), a Terminal, Finder, or its GitHub page.
  - **Expand** (chevron) — reveals the **changed-file list** and **npm script buttons**
    (`dev`/`build`/`test`/`lint`); clicking a script runs `npm run <name>` in a new Terminal window.
- **★ Favorite** — pins the repo to the top of its group.
- **`# group`** — click to assign a label; the dashboard then renders cards in **grouped sections**
  (favorites first within each group).
- **×** — removes the repo from the app's list. *This only forgets it — it never touches your files.*

### Compact view

The toolbar layout toggle switches to the original **GitHub-Desktop-style grid** of square colored
tiles (same status colors as above). Click any non-green tile to open the commit dialog and
sync. Useful when you want a denser overview.

<p align="center">
  <img src="docs/screenshot-compact-view.png" alt="Compact view showing colored status tiles for all repos" width="420" />
</p>

### Command palette (⌘K)

Press **⌘K** (or the 🔍 button) for a fuzzy-searchable list. It includes **every action** — Import,
Scan folder, Standup, Refresh, toggle view, Export/Import settings — plus per-repo **Start Claude
session / Open in editor / Reveal in Finder / Open on GitHub** entries, and the
[awake-session](#awake-sessions-keep-the-mac-awake) shortcuts — **Keep Mac awake for 1h / 4h / 8h**,
or **Keep awake 1 hour longer** and **End awake session** while one runs — so you can drive the
whole app from the keyboard.

<p align="center">
  <img src="docs/screenshot-command-palette.png" alt="Command palette showing a searchable list of actions — import, scan, standup, refresh, view toggle, the awake-session commands (keep awake 1 hour longer, end awake session, awake session…), and settings export/import" width="420" />
</p>

### Standup digest

The 📋 button opens a digest of **your own commits across all repos** over **Today / 24h / 7 days**
(filtered by your `git config user.email`). Click **Copy** to put a plain-text summary on your
clipboard — handy for standups or work logs. It also shows your estimated Claude spend over the same
window.

<p align="center">
  <img src="docs/screenshot-standup.png" alt="Standup digest showing recent commits grouped by repo with a Copy button" width="420" />
</p>

### Activity feed

The 〰️ button (first in the toolbar's action row) slides out a **live activity feed** — a real-time,
RSS-/social-style stream of the **most recent commits across every imported repo**, newest first, so
you can see what your agents have been building at a glance.

- **Each entry** shows the **repo**, a **relative timestamp**, the commit **summary**, the **author**,
  and a short **hash** that links straight to the commit on GitHub. When a summary differs from the
  raw commit subject, the original is shown underneath in monospace.
- **On-device AI summaries.** On an Apple Silicon Mac running macOS 26+ with **Apple Intelligence**
  enabled, each commit is condensed into an exceptionally brief one-liner (at most ~8 words) by
  Apple's on-device foundation model — ideal when agent-authored commits are terse or
  auto-generated. The model sees the full commit message plus per-file change stats, not just the
  subject line. The header shows an **AI** badge; otherwise a **raw** badge (hover it for the
  reason — e.g. Apple Intelligence disabled, or the model still downloading) and the original
  subjects. Summaries are generated **in the background** (commits appear instantly, then upgrade
  as the model finishes), **cached on disk per commit hash** so the model is never asked twice —
  even across restarts — and **never leave your machine**.
- **Its own window.** The feed renders in a separate, frameless window docked just off the main
  window's edge — it **extends beyond** the app without resizing it or covering any content, carries
  the same native rounded corners, **follows** the window as you move or resize it, and **floats with
  it** when pinned. Click the 〰️ button again to slide it away.
- **Live.** While open it refreshes **every 20 seconds** (and immediately whenever re-shown), so new
  commits and freshly-finished summaries stream in on their own.

It reads the 5 most-recent non-merge commits per repo (across all branches), merges them, and shows
the latest 40 entries.

<p align="center">
  <img src="docs/screenshot-activity-feed.png" alt="Activity feed panel showing cross-repo commit stream with AI summaries, repo tags, timestamps, and authors" width="300" />
</p>

### Terminals panel

The ⌨ button slides out a second docked window listing **every open terminal** — each Terminal.app
tab and iTerm2 session — with its title, repo, and what's running in it. It exists to answer one
question at a glance: **which of my Claude sessions needs me right now?**

<p align="center">
  <img src="docs/screenshot-terminals.png" alt="Terminals panel listing open terminals with live Claude session states — needs-permission, your-turn, and working badges with the pending tool, telemetry chips, an Elsewhere section for tmux/IDE sessions, a glowing 'Looping now' strip surfacing active /loop, scheduled cron, and cloud runs with loop/cron/cloud badges and live states, preference toggles, and the exact-states hooks card" width="330" />
  <img src="docs/screenshot-terminals-events.png" alt="The terminals panel's Events tab — a newest-first timeline of agent lifecycle moments: session started, prompt submitted, asked to use a tool, turn finished, session ended" width="330" />
</p>
<p align="center">
  <img src="docs/screenshot-terminals-scheduled.png" alt="The terminals panel's Scheduled tab — cloud scheduled tasks from claude.ai with an on/off dot, the schedule in words and a next-run countdown, repo and trigger chips, how the last run ended, a row of pips for recent run outcomes, one task shown running, a paused task, and the running task repeated in the Looping now strip with a cloud badge" width="330" />
</p>

- **Live Claude session badges.** Terminals running Claude Code show their state: **working**,
  **your turn** (turn finished / waiting for input), or **needs permission** — including which tool
  is asking and a short summary of what it wants (e.g. `Bash — npm test`). Entries that need you
  **flash** (red for permission, amber for your-turn) and sort to the top, each with how long it
  has been waiting.
- **Click to jump.** Clicking an entry selects that exact window/tab/session (matched by its tty)
  and brings the terminal app forward. Focus is the *only* action — nothing is ever typed or sent.
- **Attention routing.** The red **"N waiting on you"** chip leads the [health bar](#health-bar),
  the toolbar button pulses while the panel is closed, the dock icon carries a badge count, and a
  native notification fires when a session starts waiting for permission — plus one nudge if it's
  still waiting five minutes later.
- **"Looping now" strip.** A glowing accent card pinned to the foot of the panel calls out every
  session driven by a **`/loop`** run or a scheduled (**cron**) prompt — bright `loop`/`cron`
  badges, a pulsing live dot, a count, and per-row state flashing that mirrors the rows above (green
  while working, red/amber when blocked on you). A loop stays listed **between iterations**, not just
  while a prompt is mid-flight, so an automation that quietly keeps going — or suddenly needs you — is
  impossible to miss against the calmer terminal rows. Membership is read from the submitted prompt
  (a leading `/loop`, or the internal autonomous-loop / cron markers), so it's exact rather than
  guessed from tab titles. Because loops are long-lived and usually predate any hook install, the
  same tag is also re-derived from the **transcript — no hooks required**. Rows stay
  click-to-focus, tmux and IDE sessions included; the strip hides itself entirely when nothing is
  looping. A **cloud** scheduled task that is mid-run joins the same strip with a green `cloud`
  badge — the same automation, just running off this Mac — and clicking it opens that run on
  claude.ai.
- **Scheduled tab — your cloud routines.** `/loop` runs die with the terminal that started them;
  **cloud scheduled tasks** don't, and until now they were invisible from here. The **Scheduled**
  tab lists every task on your claude.ai account exactly as
  [claude.ai/code/routines](https://claude.ai/code/routines) does, read from the same listing
  endpoint with the OAuth token Claude Code already stores — no second sign-in, nothing written.
  Each row carries an on/off dot, the schedule **in words** ("Every weekday at 8:00 AM", rendered
  from the cron expression when the API doesn't phrase it), a **next run** countdown, the repo and
  any non-schedule trigger (`github`, `api`), how the **last run ended**, and a row of pips for the
  recent ones — green succeeded, red failed, grey cancelled. A task mid-run is bordered green and
  badged **running**; a paused one dims and says **paused**. The tab header counts the tasks that
  are switched on. Everything here is **read-only**: clicking a row opens that task (or its live
  run) on claude.ai, where editing, pausing, and **Run now** belong.
- **Inferred vs exact states.** Out of the box states are *inferred* from each session's transcript
  and process activity (drawn as dashed badges — right nearly always, but a guess). Click
  **"Enable exact states…"** in the panel's footer to install six Claude Code lifecycle hooks: the
  consent box shows the exact JSON merged into `~/.claude/settings.json`, a timestamped backup is
  kept beside it, and **Disable** removes exactly those entries. With hooks on, Claude Code itself
  reports permission prompts and finished turns, and the panel updates **instantly** instead of on
  the next poll. The hooks fire only on session lifecycle events — never per tool call — so Claude
  is not slowed down. An optional **per-tool detail** checkbox adds PreToolUse/PostToolUse so
  entries read "working · Bash" while a tool runs, at the cost of one recorder spawn around every
  tool call.
- **Events tab.** The panel's second tab is a newest-first timeline of agent lifecycle moments —
  session started, prompt submitted, *asked to use a tool* (with the redacted command), turn
  finished, session ended — for sessions covered by the hooks (or launched from the app).
- **Start a session.** The spark button on each repo card — or **⌘K → "Start Claude session
  in …"** — opens a new Terminal window at that repo running `claude`. Sessions launched this way
  are tracked even without the global hooks (a per-launch `--settings` file wires the same
  recorder).
- **Preferences.** Footer toggles control the alerts (permission / your-turn / stale nudge) and
  whether plain shell tabs are listed; they persist with the app's other settings.
- **tmux.** Sessions inside tmux run on server-owned ptys, so the app maps pane → tmux session →
  **attached client** → the tab hosting it. The entry is titled `tmux · session:window`, and
  clicking it selects the right window **and pane inside tmux** before surfacing the tab.
- **Elsewhere.** Claude sessions the app can't reach per-tab (detached tmux sessions, IDE terminal
  panes) still appear, labeled with their hosting app when derivable from the process tree —
  clicking one brings that app to the front (detached tmux excepted).
- macOS asks once per terminal app for **Automation** permission ("wants to control Terminal /
  iTerm2") the first time the panel lists or focuses it; declining just hides that app's tabs.

### GitHub inbox

Appears below the repositories when `gh` is signed in and you have items:

- **Your open PRs** across all repos, each with a checks badge (✓/✕/…) and review state
  (approved / changes requested / review required) — click to open on GitHub.
- **Notifications** (mentions, review requests, CI activity, assignments) with unread dots.

### Claude Code Usage & cost

Two parts:

1. **Quota bars** — your **Session** (5-hour), **Weekly**, and (if your plan has one) **Opus**
   windows as progress bars (amber ≥ 70%, red > 90%), with a "Session quota resets in …" countdown.
   This is your *real plan usage*, from Claude's official endpoint. The main process watches Claude
   Code's credential store, so after a `/login` (or a background token refresh) the cached result is
   dropped and the bars recover within seconds — no restart, no waiting out the poll interval.
2. **Cost panel** (dashboard view) — **estimated dollar cost** for **Today**, **This week**, and
   **All-time**, plus your **Recent plans** (the plan files Claude Code saved in `~/.claude/plans`).

**How the dollar figures are calculated.** Cost is computed entirely on your machine by reading
Claude Code's local session transcripts (`~/.claude/projects/**/*.jsonl`). Every assistant message
records its token usage; each message's cost is:

```
cost = (input×rate_in + output×rate_out + cacheWrite×rate_cw + cacheRead×rate_cr) ÷ 1,000,000
```

Claude Code often writes several transcript lines for the same API response (streamed updates, and
history copied into forked/resumed sessions), so lines repeating the same message + request id are
counted once. Per-million-token rates by model (anything unrecognized is priced at Sonnet rates;
cache writes bill at 1.25× the input rate for the 5-minute cache and 2× for the 1-hour cache):

| Model | Input | Output | Cache write (5m / 1h) | Cache read |
|---|---|---|---|---|
| Fable 5 | $10 | $50 | $12.50 / $20 | $1.00 |
| Opus 4.5+ | $5 | $25 | $6.25 / $10 | $0.50 |
| Opus 4 / 4.1 | $15 | $75 | $18.75 / $30 | $1.50 |
| Sonnet | $3 | $15 | $3.75 / $6 | $0.30 |
| Haiku 4.5 | $1 | $5 | $1.25 / $2 | $0.10 |
| Haiku 3.5 | $0.80 | $4 | $1.00 / $1.60 | $0.08 |

The three totals differ only by which messages are counted, by timestamp: **Today** = since local
midnight, **This week** = the rolling last 7 days, **All-time** = every message in that project's
transcripts on disk. These are **estimates** for your own visibility; the quota bars above remain
the source of truth for how close you are to your limits.

### GitHub Contributions

Your real GitHub contribution heatmap for the last year — the same data as your profile, **including
private contributions** — with a **current-streak** readout (🔥 N-day streak). It re-renders the
moment the local day rolls over so the newest column appears right after midnight.

### Info card

The **ℹ️** button opens a scrollable help dialog that renders the *actual* icons next to plain
descriptions for every toolbar button, status color, CI badge, card chip, quick action, and the
awake-session pill and badges — plus a full explanation of the cost logic above. Its footer shows
the installed **version**. It's the fastest way for a new user to learn the UI.

<p align="center">
  <img src="docs/screenshot-info.png" alt="Info card dialog explaining every icon, status color, the awake-session pill and badges, and the cost calculation" width="420" />
</p>

### Awake sessions (keep the Mac awake)

Long agent runs die when the laptop sleeps. The pill in the window's **bottom-right corner** keeps
the Mac awake for a **fixed, chosen duration** — never an open-ended toggle — then gives sleep back.
A **closed eye** means the Mac may sleep; an **open eye** with a draining **countdown ring** means a
session holds it awake (an amber dot flags anything needing attention). While one runs, an
**Awake · 2h 48m** chip also sits in the [health bar](#health-bar) — click it to open the same
popover. Behaviour follows [Insomnia](https://github.com/krishhgg/Insomnia), rebuilt inside the
command center, plus agent-aware rules of its own.

#### Quick start

1. **Click the eye** in the bottom-right corner of the window.
2. **Pick how long** — type **Days / Hours / Minutes** (capped at 30 / 23 / 59; ↑/↓ nudge a field)
   or tap a preset (**30m · 1h · 2h · 4h · 8h · 12h · 1d · 3d**). The button shows when it ends.
3. **Press Enter** or click **Stay awake until …**. The pill turns into an open eye with a
   countdown.
4. **Want it to survive closing the lid?** Click **Set up…** once and approve the macOS admin
   prompt (details under [Lid-close access](#lid-close-access)). Until then the badge reads
   **Lid open only** — the Mac stays awake, but closing the lid still sleeps it.
5. **Optional:** open **⚙** and turn on **Start automatically when agents work** — from then on you
   never have to start a session for agent runs at all.

<p align="center">
  <img src="docs/screenshot-awake-start.png" alt="The awake popover's start view above the closed-eye corner pill: Days, Hours, and Minutes fields with 4 hours entered, preset chips from 30m to 3d with 4h selected, a Stay awake until 5:08 AM button, a Lid open only badge, the one-time Set up card explaining the four pmset commands, and the time the last session ended" width="300" />
</p>

#### While a session runs

- **Add time** — `+15m` / `+30m` / `+1h` / `+2h` chips, or `+…` for a custom amount (30-day cap).
  The palette's **Keep awake 1 hour longer** does the same.
- **End early** — **press and hold** the stop control (or focus it and **hold Space / Enter**): a
  red ring draws for 0.6 s and only a completed ring ends it, so a stray click or keypress can't
  kill a session. **End awake session** in the ⌘K
  palette works too, and quitting the app ends the session first.
- **Status tags** — lid open/closed (or *Clamshell*), battery % (or *Plugged in*), agents working, *Offline* during a
  network outage, and what the session currently holds (*Low Power*, *Muted*, *N apps frozen*,
  *App Nap off · N*, *Hot*).
- **Badge** — **Lid-close safe** (green) when closing the lid won't sleep the Mac; **Lid open
  only** (amber) when it will.
- **Notifications** — the app tells you when a session starts for agents, extends for them, or
  ends (and why); clicking one brings the command center forward with this popover open.

<p align="center">
  <img src="docs/screenshot-awake.png" alt="The awake popover over the bottom-right corner pill: a 02:48:00 countdown until 8:10 PM with +1h added, a gradient progress bar, +15m/+30m/+1h/+2h/+… add-time chips, lid, battery, and agents-working status tags, a notice offering to relaunch Google Chrome unthrottled, a Lid-close safe badge, and the press-and-hold end control" width="300" />
</p>

#### Settings (⚙)

Every rule beyond the timer is opt-in or adjustable from the gear in the popover:

| Setting | Default | What it does |
|---|---|---|
| **Start automatically when agents work** | off | Starts a 30-min session when a Claude session begins working; follows the agents until they're idle. |
| **Stay awake while agents work** | off | When the timer runs out mid-turn, extends 15 min at a time (12 h cap). |
| **Keep agent apps out of App Nap** | off | Holds App Nap off for installed terminals, editors, and agent apps; restores each app's own setting afterwards. |
| **Type "continue" into marked tmux panes** | off | After a 90 s+ network outage, nudges tmux panes you've marked (Enter optional). |
| **Sleep the display / Mute audio / Low Power Mode** | on | What happens when the lid closes. |
| **Freeze while closed** | Slack, WhatsApp, Discord | Apps paused while the lid is closed; add by name or bundle id. |
| **Low Power Mode below / End session below** | 40% / 10% | Battery floors (0 turns the end off). |
| **Heat rules** | on | Low Power Mode at serious heat, end at critical. |
| **Lid-close access** | not set up | **Set up…** / **Remove access** for the four-command `pmset` rule. |

<p align="center">
  <img src="docs/screenshot-awake-settings.png" alt="Awake settings: Start automatically when agents work, Stay awake while agents work, and Keep agent apps out of App Nap toggles; a toggle to type continue into marked tmux panes after a network outage, with the pane-mark command; toggles to sleep the display, mute audio, and turn on Low Power Mode when the lid closes; a freeze list with Slack, WhatsApp, and Discord; battery floors at 40% and 10%; heat rules; and the lid-close access status" width="300" />
</p>

#### Lid-close access

macOS sleeps on lid close no matter what an app asks, unless sleep is disabled system-wide.
**Set up…** asks for your admin password once and installs `/etc/sudoers.d/agentic-command-center`,
allowing **exactly four** commands without a password: `pmset -a disablesleep 1|0` and
`pmset -b lowpowermode 1|0` (validated with `visudo` first). They're the same four as
[Insomnia](https://github.com/krishhgg/Insomnia), so either app's rule works for both. Any program
running as you can use those four commands too — the **Details** link shows the rule before you
approve it, and **⚙ → Remove access** (or `sudo rm /etc/sudoers.d/agentic-command-center`) takes it
away. Without it, a power assertion keeps the Mac awake while the lid is open.

#### When the lid closes

During a lid-close-safe session (each toggleable under ⚙, all undone on open; the timer keeps
running and opening the lid doesn't end the session — in *lid open only* mode the Mac simply
sleeps, so none of these run). **Clamshell use is exempt:** with an external display attached, a
closed lid means you're working on the big screen, so nothing is muted, frozen, slowed, or
darkened — a *Clamshell* tag says so. Unplug the display with the lid still shut and the actions
apply; plug it back in (or open the lid) and they're undone.
- the **display sleeps** (best effort — with sleep disabled macOS no longer does it itself),
- audio is **muted** (and unmuted on open only if it was unmuted before),
- **Low Power Mode** turns on (off again on open unless a battery/heat rule still wants it),
- changing these settings while the lid is shut applies at once — unticking *Mute audio* unmutes,
  removing an app from the freeze list resumes it, adding one freezes it,
- apps on the **freeze list** are paused with `SIGSTOP` — the whole bundle, helpers included — and
  resumed with `SIGCONT`. Each pid is journaled with its start time first, and only a process whose
  start time still matches is ever resumed. Agent hosts, terminals, editors, and `com.apple.*` apps
  can't be added.

#### Agent-aware rules

**Start automatically when agents work** — the hands-off option. With no session running, the app
checks every minute; as soon as a Claude session is **working** it starts a **30-minute** session
(*started for agents* under the countdown, plus a notification) that always follows the agents —
extending 15 minutes at a time while any is still working, up to 12 hours, then ending once they're
idle. It's still a timed session, never an open-ended toggle. If you end one by hand, that stands:
it won't start again until every agent has gone idle first.

**Stay awake while agents work** — when the timer runs out but a Claude session the terminals panel
sees is still **working** (mid-turn), the session extends itself by **15 minutes** instead of
ending, re-checking each time, up to **12 hours** of automatic time; a notification says so the
first time. The countdown notes *+Nm for agents* and a tag shows how many agents are working.
Sessions waiting on you (permission / your turn) don't count — only real work.

**Keep agent apps out of App Nap** — for the length of a session it sets `NSAppSleepDisabled` for
each **installed** agent app — Terminal, iTerm2, Ghostty, Warp, VS Code, Cursor, Zed, Antigravity,
Claude, ChatGPT/Codex, T3 Code, Conductor, Chrome/Chromium/Arc, Docker Desktop, Tailscale, LM
Studio, Ollama — so macOS's App Nap can't slow them while they're in the background. Each app's
previous value (set, unset, or absent) is journaled *before* the write, apps already opted out are
left alone, and the value is put back when the session ends (the crash backstop does it too). macOS
reads the key at launch, so it applies to apps opened during the session; switching the rule on or
off mid-session applies or restores it at once. Off, the app never writes
another app's preferences.

**After a network outage** — if the network drops during a session (an amber *Offline* tag shows
how long) and comes back after **90 s or more**, the app types `continue` into every tmux pane
you've marked, so an agent that gave up on failed API calls carries on. Only panes carrying the
pane-scoped mark are touched — the same one Insomnia uses:

```bash
tmux set-option -p -t <session:window.pane> @insomnia-nudge on
```

The mark is re-read on the pane itself (never inherited from the window or session) right before
each send, and a pane that is dead, in copy/choose mode, or not accepting input is skipped. **Enter
is off by default** — turn on *Press Enter after it* to submit, knowing it also submits anything
already typed there; mark a dedicated agent pane, not one you type in.

#### Browser throttling

Chromium browsers slow down windows macOS reports as hidden, which is every window once the lid is
closed, so browser-driven agents (or a web app left working) stall. When lid-close access is set
up, the popover lists any running **Chrome, Chromium, Arc, or Comet** launched without
`--disable-backgrounding-occluded-windows` and `--disable-renderer-backgrounding`, each with
**Relaunch unthrottled**. That asks first — it quits the browser, and windows and tabs come back
only if the browser reopens them on startup — then quits it politely, waits up to 10 s, and reopens
it with both flags plus its `--user-data-dir` / `--profile-directory`. If it hasn't quit in 10 s
**nothing is launched** (a second copy would be worse than a throttled one); if it doesn't come back
within 5 s, you're told. Nothing is ever relaunched automatically.

#### Battery, heat & recovery

**Battery & heat** — on battery, Low Power Mode below **40%** and the session ends below **10%**
(0 turns the end off); heat rules turn on Low Power Mode at *serious* and end at *critical*. A
session won't **start** in either state — the popover says why (plug in, lower the limit, or let
the Mac cool) instead of starting one that would end a moment later.

**Recovery** — every change is written to `awake/journal.json` *before* it is made. On launch the
app resumes a session still in progress or undoes what an earlier run left changed; a failed
restore stays visible with **Retry restore** (and an *Awake restore pending* health-bar chip).
While a session runs, a **launchd backstop**
(`~/Library/LaunchAgents/com.jashan.agenticcommandcenter.awake-backstop.plist`, every 60 s) undoes
an *expired* session's changes if the app has crashed — sleep, Low Power Mode, audio, frozen apps,
App Nap — then removes itself.

**One copy at a time** — if a second copy of the app runs on the same profile (say, a dev build
beside the installed app), it leaves the awake session to the copy that owns it and says so,
rather than taking it over or ending it when it quits. If the owning copy quits first, the other
picks the session up within a minute (or as soon as you open its popover).

> Use a stable, well-ventilated surface — never a closed bag. A running timer is not a safety
> guarantee.

The full design — ownership rules, journal format, concurrency, test hooks, and the verification
record — lives in [`docs/awake-sessions.md`](docs/awake-sessions.md).

---

## Where your data comes from (and privacy)

This is the important part: **the app never asks you for credentials and never stores any.** Each
panel delegates to a tool you've already authenticated and only ever sees the *result*, never a
token. Here is exactly what is read and how:

| Data | How it's pulled | Auth / credential | Network? |
|---|---|---|---|
| **Repo status, commit, push, fetch** | Your system `git` via [`simple-git`](https://github.com/steveukx/git-js) | Your git config + push credentials (OS keychain / SSH agent), used by `git` itself | Only your own `git push/fetch` |
| **GitHub contribution graph** | `gh api graphql` for `viewer.contributionsCollection` | `gh`'s own stored token | Yes, by `gh` |
| **CI / PRs / issues / inbox** | `gh run list`, `gh pr list`, `gh issue list`, `gh search prs`, `gh api notifications` | `gh`'s own stored token | Yes, by `gh` |
| **Claude quota bars** | HTTPS GET to Claude's OAuth **usage** endpoint (`api.anthropic.com/api/oauth/usage`) | Claude Code's OAuth token, **read** from the macOS Keychain (`Claude Code-credentials`) or `~/.claude/.credentials.json` | Yes, one request |
| **Cloud scheduled tasks** | HTTPS GET to Claude's own session listing (`claude.ai/v1/code/sessions`, filtered to trigger sessions) — the same one the routines page uses | Claude Code's OAuth token, **read** from the macOS Keychain (`Claude Code-credentials`) or `~/.claude/.credentials.json` | Yes, up to two requests a minute |
| **Claude cost & sessions & plans** | **Reading local files** in `~/.claude/projects/**/*.jsonl` and `~/.claude/plans/*.md` | None — local files only | **No** |
| **Activity feed** | `git log` / `git show` per repo via `simple-git`, plus one-line commit **summaries from Apple's on-device foundation model** (bundled `commit-summarizer` helper) | None — on-device model | **No** |
| **Dev servers** | `lsof` for listening TCP ports, mapped to repos by working directory | None | No |
| **Terminals panel (tabs & titles)** | AppleScript enumeration of Terminal.app / iTerm2 (only when already running) joined with one `ps` pass, `lsof` working dirs, and `tmux list-panes`/`list-clients` for pane↔client mapping | macOS **Automation** permission, prompted once per app | No |
| **Claude session states** | Transcript tails in `~/.claude/projects/**` and, with the opt-in hooks, event files Claude Code writes to the app's own data folder | None — local files only | **No** |
| **Awake sessions** | `pmset` (sleep hold, Low Power Mode, battery), `ioreg` (lid state), `osascript` (mute), `ps` / `lsappinfo` / `mdfind` (freeze list, browsers), `defaults` (App Nap), Electron `powerMonitor` / `net` (heat, connectivity), a journal in the app's data folder | Your one-time admin approval of the four-command sudoers rule (only for lid-close) | No |
| **Today's calendar** | AppleScript query against Calendar.app | macOS Automation permission (prompted once) | No |
| **CPU / RAM** | Node's `os` module | None | No |

Key guarantees:

- **No credential ever enters the app's storage.** For git and `gh`, the external tool performs the
  request with its own auth; the app only parses stdout. The Claude usage token is *read* to make a
  single request and is **never stored, written, refreshed, or shown** — and it never leaves the
  main process. The credential watch that detects a re-login keeps only a tiny in-memory
  fingerprint (expiry + token length + last 8 characters), never the token itself, and never
  persists it.
- **Claude cost is fully offline.** It's derived purely from transcript files already on your disk;
  no Anthropic API call is made to compute it.
- **Errors are scrubbed.** Before any `git`/`gh`/usage error is shown in the UI or logs, `redactError`
  strips URL userinfo and GitHub/Anthropic token patterns, so a secret can't leak into a dialog or
  screenshot.
- **Session-event files are transcript-class data.** With the optional hooks enabled, per-session
  event files live `0700` under the app's data folder, are deleted shortly after each session ends,
  are never included in settings export, and only short credential-scrubbed summaries of tool
  inputs ever reach the UI.
- **Best-effort, undocumented bits.** The Claude usage endpoint and the transcript folder layout are
  **undocumented Claude Code internals** that can change without notice; treat the quota bars and
  cost as best-effort. They degrade gracefully (the panel shows "unavailable") if anything changes
  or the token has expired — open Claude Code (or `/login`) to refresh it, and the bars recover on
  their own as soon as the new token lands in the Keychain or credentials file.

---

## Refresh cadence

Every panel refreshes on its own timer, so the window stays current without a restart. Heavier or
rate-limited sources are polled gently:

| Source | Interval |
|---|---|
| Git status, dev servers, CPU/RAM | every 15s |
| Claude cost/sessions, GitHub inbox | every 60s |
| CI/PR/issue insights, calendar | every 5 min |
| Claude quota bars | every 3 min (2-min cache + 429 backoff in the main process); a credential watch **pushes immediately** when Claude Code's token changes (`/login` / refresh) |
| Contribution graph | on day-rollover + ~every 10 min |
| Activity feed | every 20s while open (and on re-show); summaries fill in as the on-device model finishes |
| Awake sessions | countdown every 1s; **only while a session runs:** lid every 2s, network every 5s, deadline check every 15s, battery + throttled browsers every 60s; the agent watcher (when *Start automatically* is on) every 60s; launchd backstop every 60s |
| Cloud scheduled tasks | every 60s while the panel is open, and on opening the **Scheduled** tab (1-min cache + 429 backoff in the main process) |
| Terminals panel & session states | every 5s while the panel is open; every 15s for the chip/badge; **hook events push instantly** |

`gh`-backed data is cached per repo (insights 5 min, inbox 2 min) to stay well under GitHub's rate
limits. You can always force an immediate refresh with the ↻ button.

---

## Configuration & persisted state

The things saved are your **repo list**, your **favorite/group** labels per repo, your
**view mode** (compact/dashboard), and the **terminals-panel preferences** (alert toggles +
shell-tab visibility), and the **awake-session settings** (lid-close actions, freeze list, battery
floors). They live in the OS user-data directory as JSON:

```
~/Library/Application Support/agentic-command-center/config.json
```

- **Favorites & groups** — set from each card (★ and the `# group` chip).
- **Export / Import settings** — via the command palette. Exports the repo list, groups, view mode,
  and **awake-session settings** (agent rules, lid-close actions, freeze list, battery floors) to a
  `.json` file you choose; import replaces them — handy for moving between machines. A running
  session, its journal, and the lid-close sudoers rule are never exported — set up lid-close access
  on each Mac.

Two caches also live beside it: `summary-cache.json` (the activity feed's AI summaries, keyed by
commit hash so the on-device model is never asked twice) and, with the exact-states hooks
enabled, the short-lived per-session event files under `agent-events/` (deleted when sessions
end, never exported). Awake sessions keep their recovery journal and backstop script under
`awake/` (owner-only). Nothing secret is ever written.

---

## How it works (architecture)

Stack: **Electron 44 + React 19 + TypeScript**, bundled by **electron-vite 6** (Vite 8). Two runtime
deps:
`simple-git` (git) and `electron-store` (persistence). It runs in the standard three Electron
contexts:

```
┌───────────────────────────────────────────────────────────────┐
│  Main process (Node)        src/main/   → out/main             │
│   • creates the BrowserWindow, registers IPC handlers          │
│   • all privileged work: git, gh, lsof, file reads, fetch()    │
└───────────────▲───────────────────────────────────────────────┘
                │  ipcRenderer.invoke / ipcMain.handle (async)
┌───────────────┴───────────────────────────────────────────────┐
│  Preload (contextBridge)    src/preload/ → out/preload         │
│   • exposes a small typed `window.api` to the renderer         │
└───────────────▲───────────────────────────────────────────────┘
                │  window.api.*   (no Node access in the renderer)
┌───────────────┴───────────────────────────────────────────────┐
│  Renderer (React)           src/renderer/ → out/renderer       │
│   • the UI: health bar, cards, panels, dialogs, polling        │
└───────────────────────────────────────────────────────────────┘
```

The renderer never touches Node, git, or the network directly. Every capability is a thin
`ipcRenderer.invoke(channel, …)` wrapper in `src/preload/index.ts`, matched by an
`ipcMain.handle(channel, …)` in `src/main/ipc.ts`. The main process holds all the logic; shared
TypeScript types in `src/shared/types.ts` are imported by all three layers, so the IPC contract is
type-checked end to end.

**Selected IPC channels** (see `src/main/ipc.ts` for the full list):

| `window.api` method | Main-process action |
|---|---|
| `getStatus` / `commitPush` / `fetchRepo` | git status / stage+commit+push / fetch (`git.ts`) |
| `getInsights` | CI / PR / review / issue counts via `gh` (`insights.ts`) |
| `getClaudeActivity` | per-project cost/sessions from transcripts (`claude.ts`) |
| `getUsage` / `onUsageUpdate` | Claude quota via the OAuth usage endpoint / instant push when Claude Code's credentials change (`usage.ts`) |
| `getContributions` | contribution calendar via `gh api graphql` (`contributions.ts`) |
| `getInbox` | notifications + your PRs via `gh` (`inbox.ts`) |
| `listDevServers` / `getScripts` / `runScript` | `lsof` mapping / package.json scripts / run (`devservers.ts`, `actions.ts`) |
| `getStandup` | cross-repo commit digest (`standup.ts`) |
| `getCommitFeed` / `toggleFeed` | activity-feed commits + on-device AI summaries / show-hide the docked feed window (`commitfeed.ts`, `applesummarizer.ts`, `index.ts`) |
| `getTerminals` / `focusTerminal` / `toggleTerminals` | terminal enumeration + session states / tty-matched (and tmux-pane-aware) focus / show-hide the docked panel (`terminals.ts`, `agentsessions.ts`, `tmux.ts`, `index.ts`) |
| `getRoutines` / `openClaudeUrl` | cloud scheduled tasks + their recent runs / open a task or run on claude.ai (`routines.ts`, `claudeauth.ts`, `actions.ts`) |
| `getAgentTimeline` / `onSessionsUpdate` | recent agent lifecycle events / instant push when hook events land (`agentevents.ts`) |
| `getHooksStatus` / `installHooks` / `uninstallHooks` | the opt-in exact-states hooks, incl. the per-tool-detail variant (`hooks-setup.ts`) |
| `launchAgent` / `getPanelPrefs` / `setPanelPrefs` / `setBadge` | tracked Claude launch / panel preferences / dock badge (`actions.ts`, `store.ts`, `ipc.ts`) |
| `getAwake` / `startAwake` / `extendAwake` / `endAwake` / `setAwakeConfig` / `setupAwakeLid` / `relaunchAwakeBrowser` / `onAwakeUpdate` | awake sessions: sleep hold, lid actions, floors, journal + backstop, agent rules, sudoers setup, browser relaunch; state pushed on every change (`awake.ts`, `browsers.ts`, `tmux.ts`, `store.ts`) |
| `getCalendar` / `getSystemStats` | Calendar via AppleScript / CPU+RAM (`calendar.ts`, `system.ts`) |
| `scanForRepos` | scan a folder for `.git` repos (`discover.ts`) |
| `getRepoMeta` / `setRepoMeta` / `exportSettings` / `importSettings` | persistence (`store.ts`) |

A pure function, `deriveState()` in `src/renderer/src/lib/status.ts`, turns a repo's raw status into
its `{ color, badge, detail, canSync, needsAttention }` so the color/label rules live in one place.

The **activity feed** and the **terminals panel** each run in their own `BrowserWindow` — frameless
children docked to the main window's edges (feed right, terminals left, chaining outward and
swapping sides when the display runs out of room) — loading the same renderer bundle with a `#feed`
/ `#terminals` hash that mounts only that surface. They talk to the main process over the same
`window.api`; `commitfeed.ts` reads the commits and summarizes each one in the background with
**Apple's on-device foundation model**, spawning the bundled `commit-summarizer` helper (a small
Swift binary linking the macOS 26 FoundationModels framework) once per batch over a JSON-lines pipe.
Results are cached on disk per commit hash, and the feed falls back to the raw message when the
model is unavailable.

**Session states** come from three independent, individually-degradable layers: AppleScript
enumeration binds ttys to tabs; one `ps` pass identifies each tty's foreground process (and the
Claude CLIs); and per-session state is either folded from hook-event files (`agentevents.ts`,
exact, push-driven) or inferred from the transcript tail (`agentsessions.ts`, heuristic). Either
layer also tags a session as a **`/loop`** or scheduled-**`cron`** automation when its submitted
prompt matches a recurring-run signature (`automationKind`); the tag is **sticky** for the session's
life and rides the existing session spreads to the panel's "Looping now" strip, so a loop stays
surfaced between iterations — and, because it's re-derived from the transcript too, is caught even
with **no hooks installed**. A transcript write newer than a waiting event clears it back to
*working* — so an answered permission prompt un-flashes immediately even though no hook fires for
the answer itself. A fourth, wholly independent layer sits beside them for work that isn't on this
Mac at all: `routines.ts` lists the account's **cloud scheduled tasks** over HTTPS, matches each
one's recent runs back to it by trigger id, and feeds both the Scheduled tab and the cloud rows of
the "Looping now" strip; if Claude Code isn't signed in, the tab says so and every other layer
carries on untouched.

Sessions inside tmux get a fourth join (`tmux.ts`): pane tty → tmux session →
attached client → the client's tab,
with focus routed through `switch-client`/`select-window`/`select-pane` first. The same event
stream feeds the panel's **Events** tab through a capped, duplicate-free timeline.

The full design — signal layers, state machine, security guarantees, failure modes, and the
delivery record — lives in
[`docs/terminal-awareness-plan.md`](docs/terminal-awareness-plan.md).

**Awake sessions** live in the main process (`awake.ts`). One serialized promise chain runs every
lifecycle step — start, extend, lid close/open, battery and heat floors, expiry, end — so they never
interleave. Each change to the system (sleep bit, Low Power Mode, mute, frozen pids, App Nap values)
is written to an owner-only journal **before** it is made and cleared only after it's undone, which
lets a relaunch resume or restore and lets a small launchd shell **backstop** (reading the journal
with `plutil`) undo an expired session even when the app has crashed. The renderer's corner widget
(`AwakeWidget.tsx`) and health-bar chip are pure views of an `AwakeState` the main process pushes
over `awake:update`. The agent-aware rules reuse the terminals snapshot (`getTerminals`) to count
working Claude sessions. Full design, ownership rules, and the verification record:
[`docs/awake-sessions.md`](docs/awake-sessions.md).

---

## Security model

Designed to be safe to open-source and run on any developer's machine:

- **No secrets in the repo or the app.** Auth is delegated to your `git`/`gh`/Claude Code setup and
  the OS keychain (full breakdown in [Where your data comes from](#where-your-data-comes-from-and-privacy)).
  `.gitignore` also blocks common secret files as a contributor safety net.
- **Locked-down renderer.** `contextIsolation: true`, `nodeIntegration: false`, **`sandbox: true`**,
  `webSecurity: true`, and a strict CSP (`default-src 'self'; script-src 'self'`). The renderer can
  only reach the main process through the small, typed `window.api` surface. The docked activity-feed
  window uses the **same** `webPreferences` and CSP.
- **No untrusted navigation.** In-app navigation is blocked; new-window requests are denied. Only
  `https` links and `localhost` dev-server links are handed to the system browser.
- **Read-only Claude token use.** The usage token is read to make one request and never stored,
  written, refreshed, or surfaced.
- **Credential scrubbing.** `redactError` removes URL userinfo and GitHub/Anthropic token patterns
  from every error before it reaches the UI or logs.
- **Hooks are opt-in, transparent, and reversible.** The exact-states integration is the only thing
  the app ever writes outside its own data folder: six hook entries in `~/.claude/settings.json`,
  added only after showing the exact JSON, with a timestamped backup and a surgical uninstall that
  leaves any other hooks untouched. The recorder script never writes to stdout, so it cannot
  influence a Claude Code permission decision; settings that fail to parse abort the operation
  rather than being rewritten.
- **Awake sessions are scoped and journaled.** Lid-close access is a sudoers rule naming four exact
  `pmset` commands (no wildcards), installed only after an explicit admin prompt, validated with
  `visudo`, and removable from settings. Any program running as you can use those four commands too,
  so the details view shows the rule before you approve it. Every change is journaled before it is
  made; frozen processes are resumed only after their start time is re-verified; the launchd
  backstop exists only while a session or an unfinished restore does. The tmux nudge is off by
  default and only ever types into panes you explicitly marked, never pressing Enter unless asked.
  Browser relaunches happen only after an in-panel confirmation, and never launch a second copy.
  The App Nap rule is off by default; when on, it only touches installed agent apps' own
  `NSAppSleepDisabled` key, journaling and restoring each previous value.

---

## Project layout

```
agentic-command-center/
├── build.sh                    # build the .dmg + commit/push + (--release) publish
├── electron.vite.config.ts     # electron-vite build config (main / preload / renderer)
├── native/summarizer.swift     # Swift helper: commit summaries via Apple's on-device model
├── package.json                # scripts, deps, electron-builder config
├── src/
│   ├── shared/types.ts         # all shared IPC types
│   ├── main/                   # main process (Node) — all privileged work
│   │   ├── index.ts            # windows (main + docked feed), lifecycle, lockdown
│   │   ├── ipc.ts              # IPC channel registrations
│   │   ├── git.ts              # status / commit+push / fetch / remote parsing
│   │   ├── gh.ts               # shared gh-binary PATH resolution
│   │   ├── insights.ts         # CI / PR / review / issue counts via gh
│   │   ├── inbox.ts            # notifications + your PRs via gh
│   │   ├── contributions.ts    # contribution calendar via gh graphql
│   │   ├── claude.ts           # per-project cost/sessions from ~/.claude transcripts
│   │   ├── claudeauth.ts       # Claude Code's OAuth credentials (Keychain, then file fallback)
│   │   ├── usage.ts            # Claude quota via the OAuth usage endpoint + credential watch
│   │   ├── routines.ts         # cloud scheduled tasks + their runs, cron rendering, next-run clock
│   │   ├── devservers.ts       # lsof dev-server detection + package.json scripts
│   │   ├── procs.ts            # process table: foreground-per-tty, claude detection, lsof cwd
│   │   ├── terminals.ts        # Terminal.app/iTerm2 enumeration + click-to-focus (AppleScript)
│   │   ├── agentsessions.ts    # Claude session states: heuristic classifier + event merge
│   │   ├── agentevents.ts      # hook-event watcher: exact states, timeline, instant push, cleanup
│   │   ├── hooks-setup.ts      # opt-in installer for the exact-states Claude Code hooks
│   │   ├── tmux.ts             # tmux pane↔client mapping + pane reveal on focus
│   │   ├── actions.ts          # open in editor/terminal/Finder/GitHub, run scripts
│   │   ├── standup.ts          # cross-repo commit digest
│   │   ├── commitfeed.ts       # activity feed: recent commits + on-device AI summaries
│   │   ├── applesummarizer.ts  # spawns the bundled FoundationModels helper (availability + batches)
│   │   ├── discover.ts         # scan a folder for git repos
│   │   ├── system.ts           # CPU/memory snapshot
│   │   ├── awake.ts            # awake sessions: pmset sleep hold, lid actions, floors, journal, backstop
│   │   ├── calendar.ts         # today's macOS Calendar events (AppleScript)
│   │   ├── redact.ts           # scrub credentials from error text
│   │   └── store.ts            # electron-store: repos, view mode, metadata, settings I/O
│   ├── preload/index.ts        # contextBridge → window.api
│   └── renderer/src/           # React UI
│       ├── App.tsx             # state, polling, orchestration of every panel
│       ├── components/         # HealthBar, RepoCard, RepoBox, InboxPanel, ClaudePanel,
│       │                       #   CommandPalette, StandupDialog, DiscoverDialog, InfoDialog,
│       │                       #   PromptDialog, CommitDialog, ContributionGraph, UsageWidget,
│       │                       #   FeedWindow (docked feed), TerminalsWindow (docked terminals
│       │                       #   panel), AwakeWidget (corner keep-awake pill), icons
│       └── lib/                # status.ts (deriveState), format.ts, notify.ts, awake.ts
├── out/                        # build output (gitignored)
└── dist/                       # packaged .dmg (gitignored)
```

---

## Development

```bash
npm install
npm run dev        # launch Electron with a hot-reloading renderer
```

| Script | Purpose |
|---|---|
| `npm run dev` | Run in development with HMR |
| `npm run build` | Type-safe build of main/preload/renderer to `out/` |
| `npm run preview` | Preview the production build |
| `npm run dist` | Build **and** package a macOS `.dmg` into `dist/` |
| `npm run screenshots [filter]` | Regenerate the README screenshots from synthetic data (see [`scripts/screenshots/`](scripts/screenshots)) |
| `npm run fix:electron` | Re-sign (and if needed re-download) the dev Electron binary when macOS kills it on launch |

TypeScript is strict; `npx tsc --noEmit` type-checks the whole project (electron-vite/Vite do the
actual bundling).

---

## Building & releasing

`build.sh` wraps everything into one command — it produces a fresh `.dmg`, optionally commits and
pushes your source changes, and optionally publishes a GitHub release with the `.dmg` attached.

```bash
./build.sh                   # build the .dmg, then commit & push source (auto message)
./build.sh "my message"      # …with a custom commit message
./build.sh --no-git          # build the .dmg only
./build.sh --release         # build + commit/push + publish/update the GitHub release
./build.sh "msg" --release   # flags and a message combine, in any order
```

What it does: installs deps if needed → `npm run dist` (build + `electron-builder --mac`) → finds the
newest `dist/*.dmg` → commits & pushes source changes (unless `--no-git`; `out/`/`dist/` are
gitignored so the `.dmg` is never committed) → with `--release`, creates or updates the
`v<version>` GitHub release and uploads the `.dmg` (this is what the [Releases](#install) download
comes from). To cut a new version, bump `version` in `package.json`, then run
`./build.sh "Release vX.Y.Z" --release`.

---

## FAQ

### Claude cost & usage

**How far back does the "all-time" spend metric go?**
As far back as the transcript files still on your disk — the app applies no date cutoff and sums
every recorded message in every `.jsonl` under each matched project. In practice the floor is Claude
Code's own transcript retention: it deletes old sessions after `cleanupPeriodDays` (default **30
days**), so out of the box "all-time" reaches back ~30 days. Raise that setting and it reaches
further; once a transcript is cleaned up, its cost is gone.

**Are the dollar amounts real charges?**
No — they're **estimates** computed locally from token counts in your transcripts, using a built-in
per-model price table. They're for your own visibility, not a bill.

**Why don't they match my Anthropic invoice or Claude subscription?**
A few reasons: if you're on a Claude **subscription** (Pro/Max) you aren't billed per token at all,
so the figure is a notional "what this would cost at API rates" number; the built-in rates are a
snapshot and can drift from current pricing; an unrecognized model is priced at Sonnet rates; and
cache accounting is an approximation. Treat it as a relative gauge, not accounting.

**What's the difference between the dollar cost and the percentage bars?**
The **bars** (Session/Weekly/Opus) are your real plan **quota**, from Claude's official usage
endpoint — the source of truth for how close you are to your limits. The **dollars** are an
**estimate** derived separately from local transcript files. Different sources, different meaning.

**How does the app know which Claude project maps to which repo?**
Claude Code stores each project's sessions in `~/.claude/projects/<encoded-cwd>/`, where the folder
name is the working directory with `/` and `.` replaced by `-`. The app matches that against the
paths of the repos you've imported — so only imported repos contribute, and work done elsewhere
isn't counted.

**What counts as an "active" session?**
A project's transcript was written to within the last **5 minutes** — i.e. Claude Code is (or just
was) working there. That's what drives the green pulse on a card and the "N sessions active" chip.

**How are "today" and "this week" defined?**
By each message's timestamp: **today** = since local midnight in your timezone; **this week** = the
rolling last 7 days (not a calendar week).

**Does computing cost send my code or transcripts to Anthropic?**
No. Cost, sessions, and plans are read **entirely from local files** — no network request is made to
compute them. (The quota bars are the only Claude feature that makes a network call, and that's a
single read-only request.)

**Does running this app consume any Claude tokens?**
No. It never calls a model. It only *reads* usage numbers and transcript files that already exist.

**The bars said "unavailable" after my Claude token expired — do I need to restart the app?**
No. Sign back in (`/login` in Claude Code) and the bars refresh on their own: the main process
watches the credential store (macOS Keychain via polling, `~/.claude/.credentials.json` via file
watch — polling faster while the widget is in an error state), invalidates its usage cache the
moment the token changes, and pushes a `usage:update` to the renderer so the widget refetches
immediately instead of waiting for the next 3-minute poll.

### GitHub data

**Why is a repo's CI / PR / issue data missing or "unavailable"?**
That data needs `gh` installed and signed in (`gh auth login`) **and** a GitHub remote on the repo.
Non-GitHub remotes, or a repo with no `origin`, simply show no insights. It's also cached ~5 minutes
and only covers `github.com`.

**How is the "to review" count computed?**
It's the open PRs whose reviewers include **you** — so the app reads your `gh` login once to match.
If `gh` isn't authenticated, review counts read zero.

**Does the contribution graph match my GitHub profile? Does it include private work?**
Yes to both — it fetches the same `viewer.contributionsCollection` calendar your profile uses,
**including private contributions**, via `gh`.

**Why does a repo show "0 to pull" when I know the remote moved?**
Ahead/behind counts reflect your **last fetch**. Click the **Fetch** (⬇) action (or Refresh) to
update them against the remote.

### Repos, git & actions

**Does the app ever change my repos or push without asking?**
No. It only acts when you click: **Sync** stages → commits (after you confirm a message) → pushes;
**Fetch** runs `git fetch`; a script button runs `npm run <name>` in a new Terminal. Nothing is
committed or pushed automatically, and polling is read-only.

**Does removing a repo delete my files?**
No — the **×** only forgets the repo in the app's list. Your files are never touched.

**What does "needs attention" mean in the health bar?**
A repo that is uncommitted, has commits to push, has commits to pull, or has no upstream branch —
anything that isn't clean-and-in-sync.

**Why isn't my dev server showing up?**
The app lists listening localhost ports whose process looks like a dev server (node, npm, vite,
next, python, etc.) **and** whose working directory is inside one of your imported repos. Servers
outside your repos, or from unrecognized commands, are intentionally hidden to avoid noise.

**Which editor does "Open in editor" use?**
The first of **Cursor → VS Code → Zed → Sublime Text** that's installed.

### Activity feed

**What do I need for AI summaries in the activity feed?**
An Apple Silicon Mac on macOS 26+ with **Apple Intelligence** enabled (System Settings → Apple
Intelligence & Siri). Without that the feed still works — it just shows the raw commit subjects
(with a **raw** badge; hover it for the exact reason). With it, each commit is condensed on-device
into a one-line summary of at most ~8 words, with an **AI** badge.

**Does the feed send my commits or code anywhere?**
No. Commits are read locally with `git`, and summaries are produced by Apple's foundation model
running **entirely on your machine** (the same on-device model behind Apple Intelligence). The feed
makes no network request of its own — no commit data leaves your computer.

**Which commits show up, and how many?**
The 5 most-recent non-merge commits from each imported repo (across all branches), merged and sorted
newest-first, capped at 40 entries. Repos with a GitHub remote get clickable commit hashes.

**Why do summaries appear a moment after the commits?**
They're generated in the background so the feed never blocks on the model: entries appear instantly
with their raw messages and upgrade to AI summaries as the on-device model finishes. Each result is
cached on disk by commit hash, so reopening the feed — or relaunching the app — is instant and the
model is never asked twice.

**Does opening the feed resize or cover the main window?**
No. It opens as its own window docked beside the app, leaving the main window's size, position, and
content untouched; it follows the app as you move it and floats with it when pinned.

### Terminals panel

**What do I need for the terminals panel?**
Just a running Terminal.app or iTerm2 — macOS asks once per app for Automation permission the
first time the panel lists it. Sessions inside tmux bind to the tab of an **attached client**
(focusing selects the pane inside tmux too); detached tmux sessions and IDE terminal panes appear
under **Elsewhere**, labeled with the hosting app when derivable.

**What's the difference between inferred and exact session states?**
*Inferred* (dashed badge): derived from the session's transcript tail and process activity — right
nearly always, but a guess, and two sessions in the same project can blur together. *Exact*: with
the opt-in hooks enabled, Claude Code itself reports permission prompts, finished turns, and
session starts/ends per session id, and the panel updates instantly instead of on the next poll.

**What exactly does "Enable exact states" change on my machine?**
Two things: a small recorder script is written under the app's data folder, and six hook entries
pointing at it (eight with the per-tool detail option) are merged into `~/.claude/settings.json` —
the consent box shows the exact JSON first, and a timestamped backup of the previous file is kept
beside it. The default hook set fires only on session lifecycle events (never per tool call), so
Claude is not slowed down. **Disable** removes exactly those entries and the script, leaving any
other hooks you have untouched.

**Where do hook events go, and what's in them?**
One small JSON-lines file per session under the app's data folder (`agent-events/`, permissions
`0700`) — the same sensitivity class as the transcripts Claude Code already keeps. Files are
deleted shortly after their session ends, never leave your machine, are excluded from settings
export, and only short credential-scrubbed summaries of tool inputs ever reach the UI.

**Does clicking an entry type anything into my terminal?**
No. Focusing is the only action — the click selects that window/tab/session and brings the app
forward. The panel never sends keystrokes, never answers prompts, and never writes to a terminal.

**Why did a "needs permission" badge clear on its own?**
You answered it (or the tool ran). No hook fires for the answer itself, but the session's
transcript advances the moment Claude continues — the app watches for that write and flips the
state back to *working* immediately.

**What is the "Looping now" strip, and what counts as a loop?**
It's a glowing pop-out pinned to the foot of the terminals panel that lists every Claude session
currently driven by an automation — a **`/loop`** run (the `/loop` slash command, typed or
self-paced) or a scheduled (**cron**) prompt — so a long-running agent stays visible even after it
scrolls out of the terminal list above. A session is tagged the moment its submitted prompt matches
one of those signatures, and the tag is **sticky**: a `/loop` only re-injects its prompt each
interval, so the strip keeps the session listed *between* iterations instead of flickering in and
out. Each row flashes its live state (working / your turn / needs permission) and stays
click-to-focus. The strip hides itself entirely when nothing is looping.

**How does the Scheduled tab know about my cloud routines, and is it a second login?**
No second login. It calls the same session listing that
[claude.ai/code/routines](https://claude.ai/code/routines) and the Claude Code CLI use, filtered to
*trigger* sessions, signed with the OAuth token Claude Code already keeps in your Keychain — the
very token the quota bars use. Nothing is written, no task is ever created, edited, paused or
fired from here, and the list is cached for a minute so the panel can poll it freely. If Claude
Code isn't signed in (or the token has expired), the tab says so and tells you to run `claude`
once; everything else in the panel keeps working.

**Why does a task's schedule read differently here than on the web?**
Because the app renders it from the task's cron expression when the listing doesn't send a phrase
for it — "Every weekday at 8:00 AM", "At 10:17 AM and 10:17 PM, every day". The **next run**
countdown is computed from the same expression in your Mac's local timezone, so a task whose cron
is read in a different zone can be off by that offset; hover the schedule line to see the raw
expression. Claude's own page is always the authority, which is why every row links to it.

**The Scheduled tab says there are no tasks, but the web page shows some.**
That listing endpoint is undocumented, so the app probes a few known query forms and keeps the one
that answers; a server-side change can outrun it. The main process logs one line naming the fields
it got back (`[routines] listing: …` — field names only, never a task's name or
prompt), which is enough to see what moved.

**Do loops show up without the exact-states hooks?**
Yes. Loops are long-lived and the session is almost always started *before* you install the hooks,
so Claude Code never loads the recorder for it and no hook events are written. The same `/loop`/cron
signature is therefore also matched against the session's transcript tail (a `/loop` re-submits its
prompt verbatim each interval, so it's recorded there) — which needs no hooks — so a running loop
appears in the strip either way.

### Awake sessions

**Why does keeping the Mac awake with the lid closed need my password?**
macOS sleeps on lid close regardless of power assertions; only `pmset disablesleep 1` (a root
command) prevents it. The one-time setup installs a sudoers rule for exactly four `pmset` commands
so sessions can flip it without prompting. Skip it and sessions still keep the Mac awake while the
lid is open.

**What if the app crashes mid-session?**
The session keeps holding until its end time — then the launchd backstop turns sleep back on,
switches Low Power Mode off, unmutes, and resumes frozen apps. Relaunching the app does the same
immediately for an expired session, or picks a running one back up.

**Can a session last exactly as long as my agents take?**
Turn on **Start automatically when agents work** (⚙ → Agents) and you don't even have to start
one. Or turn on **Stay awake while agents work** and start a short session yourself. When it runs out
while a Claude session is still mid-turn, it extends 15 minutes at a time (up to 12 hours extra)
and ends on its own once every session is idle or waiting on you.

**I already use Insomnia — do they conflict?**
They share the same four-command rule, so either install works for both. If sleep is already
disabled when a session starts, the session uses it without claiming it (a **Shared hold** tag) and
never turns it back on underneath the other app.

### Privacy, storage & platform

**Does the app store my GitHub or Claude credentials?**
No. It stores none of its own. `git` and `gh` use their own auth to make requests; the Claude usage
token is only *read* to make one request and is never stored, written, or shown.

**Where is my configuration stored, and can I move it to another Mac?**
In `~/Library/Application Support/agentic-command-center/config.json` (your repo list, groups, and view
mode). Use **Export settings** / **Import settings** in the ⌘K palette to move it between machines.

**Does it work offline?**
Partly. Git status, Claude cost, dev servers, and system stats are all local and work offline.
Contributions, the GitHub inbox/insights, and the Claude quota bars need network access.

**Can I run it on Intel Macs, Linux, or Windows?**
The prebuilt `.dmg` is Apple-Silicon macOS; on an Intel Mac, build it yourself with `npm run dist`.
Several integrations are macOS-specific (the Keychain read, Calendar via AppleScript, `open -a`,
`lsof`), so it targets macOS.

**Is the window always on top, and can I change that?**
Yes by default — click the 📌 pin button in the toolbar to toggle it.

## Troubleshooting

| Symptom | Fix |
|---|---|
| **"Agentic Command Center is damaged / can't be opened"** on first launch | Expected for an unsigned app — `xattr -dr com.apple.quarantine "/Applications/Agentic Command Center.app"`, or right-click → Open → Open. |
| **Contribution graph / CI / PRs say unavailable** | Install and sign in to `gh`: `brew install gh && gh auth login`. The app finds `gh` even when launched from Finder (it probes `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`). |
| **Claude usage bars say "unavailable" or "session expired"** | Open Claude Code and sign in (running it refreshes the Keychain token). The cost panel works from transcripts even when the quota endpoint doesn't. |
| **No Claude cost numbers** | You have no transcripts yet under `~/.claude/projects`, or none of your imported repos match a project folder. Use Claude Code in those repos and they'll appear. |
| **Push fails with an auth error** | The app uses your normal git auth — configure an HTTPS credential helper or an SSH key and try the push from a terminal once. |
| **Calendar event never shows** | Grant Automation access when macOS prompts (System Settings → Privacy & Security → Automation), or ignore — it's optional. |
| **Terminals panel shows a "grant access" notice** | You declined Automation for that terminal app — System Settings → Privacy & Security → Automation → Agentic Command Center, enable Terminal / iTerm2. |
| **Session states look wrong / two sessions show the same task** | That's the inferred mode's known blur for two sessions in one project — enable **exact states** in the panel footer. |
| **Awake badge says "Lid open only"** | Lid-close access isn't set up — click **Set up…** in the awake popover (or ⚙ → Lid-close access) and approve the admin prompt. |
| **Sleep stays disabled after a session** | Open the awake popover and click **Retry restore**, or run `sudo pmset -a disablesleep 0` in Terminal. |
| **`npm run dev` dies at launch** ("Electron exited with signal SIGKILL", or `Electron.app` vanishes from `node_modules`) | macOS killed the dev Electron binary (this happens when Apple revokes an Electron build's notarization). Run `npm run fix:electron` — it re-downloads the binary if needed and gives it a valid ad-hoc signature, as releases already get. |
| **"Open in editor" does nothing** | Install one of Cursor, VS Code, Zed, or Sublime Text. |

---

## License

This project is licensed under the [MIT License](LICENSE).

---
