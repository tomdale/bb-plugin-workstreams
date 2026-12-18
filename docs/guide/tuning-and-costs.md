# Chapter 6: Tuning Models, Controlling Spend & Troubleshooting

Workstreams runs small, focused model calls behind the scenes so your sidebar
and recaps stay current. Use **Settings → Workstreams** and the **Usage** and
**Debug UI** tools to tune latency, cap spend, customize layout density, and
inspect model decisions.

## Picking models: Gateway vs. provider worker threads

Each model picker lives beside the feature it powers under **Settings →
Workstreams** (search `model` in the settings bar to view all three together):

| Model slot             | Location                          | Default                         | What it does                                                                                                                                                                                                                   |
| ---------------------- | --------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Thread model**       | **Threads → Titles & organizing** | `openai/gpt-6.2-sol` (`none`)   | Fast per-thread model: previews drafts, titles new threads, picks workstreams (starts, turn ends, group drops, and split arrivals), settles goals and fallback status, runs category-fit checks, and judges waiting subagents. |
| **Organize model**     | **Threads → Titles & organizing** | `openai/gpt-6.2-sol` (`medium`) | Proposes organizing suggestions (splits, merges, renames, group moves, and thread moves) for your review, and creates or rearranges categories inside workstreams holding `6+` visible threads.                                |
| **Enhanced responses** | **Recaps → Enhanced responses**   | `Off`, `openai/gpt-6-luna`      | Thread agent uses the thread's model. Presenter (default) adds a separate call to an AI Gateway model with JSON Schema support after eligible turns.                                                                           |

### AI Gateway models vs. BB provider worker models

- **AI Gateway models** (the built-in defaults and `pi` models prefixed
  `vercel-ai-gateway/`): Run directly on your connected **Analysis machine**
  using `~/.pi/agent/auth.json` or `AI_GATEWAY_API_KEY`. They enforce
  schema-constrained JSON output (`90 s` timeout), respond quickly, and report
  exact token counts and USD cost to the Usage ledger.
- **Other BB provider models:** Workstreams runs these inside a temporary hidden
  `"Workstreams worker"` BB thread in your configured **Worker project**
  (`120 s` timeout), then stops and archives that worker thread when the call
  completes. Worker calls work without an AI Gateway key, but add several
  seconds of overhead per call, cannot enforce output schemas during generation,
  and report `null` tokens and cost (so Usage counts them as unmetered requests
  rather than `$0.00`).

If you have multiple BB machines connected, select which machine supplies the AI
Gateway key under **Settings → Workstreams → Advanced → Where models run →
Analysis machine**.

## Monitoring spend and safety caps (`Usage`)

Every action Workstreams initiates that can spend provider money passes through
`UsageGate`: model calls, start-call retries, inspector replays, Enhanced
response compositions, debug threads, waiting-recap checks, and pull request
watch wakes. Workstreams stores usage records separately from model traces for
`90` days with no prompt or reply text.

Open **Workstreams → Usage** (`/plugins/workstreams/home/usage`) or run
`bb workstreams usage` to inspect spend across **Last hour**, **Last 24 hours**,
**Last 7 days**, **Last 30 days**, or **Last 90 days**:

- **Bar chart and totals:** The chart and summary row show reported cost, total
  requests, and input/output tokens. When a group's requests report no cost
  (such as provider worker threads, thread wakes, or failed/aborted calls),
  Workstreams labels the group **No cost reported** and counts those calls
  beside the reported total so reported spend never appears as `$0.00`.
- **Limits:** Workstreams tracks rolling windows against your warning and pause
  thresholds from **Settings → Workstreams → Usage**:
  - **Last hour:** default warn `$3` / pause `$10`
  - **Today:** default warn `$10` / pause `$30`
  - **This month:** off by default
  - **Requests per hour:** default warn `150` / pause `500` (covers unmetered
    calls too)
- **Anomaly flags:** With **Flag unusual usage** on (default), Workstreams
  surfaces spikes, repeated loops, and unmetered spend bursts with direct links
  to the thread behind each flag.
- **Breakdowns:** Tables break spend down by workstream, call kind, model, top
  `25` threads, and execution path (`gateway`, `worker`, `presentation`,
  `thread`).

### What happens when a pause threshold triggers

When usage hits any pause threshold, Workstreams stops issuing new model calls
and automated thread wakes (waiting checks and PR watch wakes) while letting
in-flight calls and your own agent turns finish normally. Nothing moves or turns
red.

To resume before the rolling window resets, click **Resume** on the **Usage**
tab (or in **Settings → Workstreams → Usage**), raise the threshold, or run
`bb workstreams usage resume`. Workstreams immediately catches up on deferred
analysis and delivers any pull request watch wakes held during the pause
(skipping enhanced responses for turns that passed during the pause).

## Tailoring density, visuals, and shortcuts

Small setting tweaks in **Settings → Workstreams** make a big difference
depending on how many threads you keep open:

- **Sidebar density (`Sidebar → Row details → Rows`):** Choose **`Compact`**
  (default) for uniform single-line rows in workstreams while keeping wrapped
  multi-line previews in Up Next, or **`Full`** to show a one-line status/goal
  preview beneath every open thread across your workstreams.
- **Timestamps and counts (`Sidebar → Row details`):** Set **Timestamp**
  (`Always`, `On hover`, `Never`) and **Thread count** / **Threads that need
  you** (`Always`, `When collapsed`, `Never`) to balance quietness against
  information density.
- **Colors and spinners (`Style`):** Keep **Use vivid colors** on to enhance
  Workstreams accents within your active BB theme, or expand **Customize status
  colors** to override individual tokens (`Complete`, `Blocked`, `Needs input`,
  `Waiting`, `Failed`, `Automatic`) with theme or custom `#rrggbb` values.
  Choose a spinner shape (`Spokes`, `Sunburst`, `Arc`, `Orbit`, `Ring`,
  `Braille`, or `Dots`) and indicator or track color under **Working
  indicator**.
- **Thread headers and action buttons (`Threads`):** Toggle **Pin**, **Snooze**,
  and **Archive** independently for thread title bars and row hover actions,
  choose whether the sticky heading minimizes or floats on scroll, and expand
  **Transition and motion** to pick a scroll transition (`Fade`, `Scroll`,
  `Morph`, `Stagger`, `Flip`, `Rack focus`, or `Cascade`).
- **Recap layout (`Recaps`):** Switch desktop recap cards between **`Full`** and
  **`Compact`** using the live preview carousel (phones always use `Compact`).

### Everyday keyboard shortcuts

| Shortcut                                       | Where                                 | What it does                                                                                                |
| ---------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Cmd+Alt+J` / `Ctrl+Alt+J`                     | Anywhere in BB                        | Jump to the next thread in **Up Next** (wrapping to the top).                                               |
| `Option+Enter` / `Alt+Enter`                   | Thread & new-thread composers         | Send the draft with **Auto** inverted for that send (keep this thread open when on, advance once when off). |
| `Cmd+Alt+B` / `Ctrl+Alt+B`                     | Any thread (Debug UI on)              | Open the **Feedback** composer with optional window screenshot clipping.                                    |
| `Enter` / `Shift+Enter` / `Cmd/Ctrl+Enter`     | **Feedback** & **Debug** dialogs      | Start thread in background (`Enter`), add a newline (`Shift+Enter`), or start and open (`Cmd/Ctrl+Enter`).  |
| `Shift+Click`                                  | Sidebar workstream/group chevron      | Expand or collapse all sibling workstreams or groups at that level.                                         |
| `Shift+Click`                                  | Recap **Next actions** button/menu    | Copy the action text into BB's composer for editing instead of sending immediately.                         |
| `Option+Click` / `Alt+Click`                   | Recap **Next actions** / Send button  | Send with **Auto** inverted for that single action (stay when **Auto** is on, advance once when off).       |
| `1`–`4`, `Enter` / `Shift+Enter`               | `AskUserQuestion` card                | Pick an option by number; advance or submit (`Enter`) or add a newline (`Shift+Enter`).                     |
| `Cmd/Ctrl+Enter`                               | `RequestPullRequestApproval` card     | Approve the pull request(s) as shown.                                                                       |
| `[` / `]` (with `Shift` for range), `D`        | PR review modal                       | Shift comment anchor lines across diff lines; press `D` to discuss a finding.                               |
| `1`–`3`, `R`, `S`, `E`, `O`, `D`, `U`, `J`/`K` | Workstreams page **Queue**            | Send Next action, reply, snooze, archive, open, dismiss recap, undo, or step cards.                         |
| `J`/`K`, `A`, `D`, `U`                         | Organizing Suggestions & **Organize** | Move between suggestions, accept, decline, or undo.                                                         |

Bind shortcuts for **Workstreams: toggle Advance after sending** and
**Workstreams: toggle debug UI** under **Settings → Keyboard**.

## Troubleshooting and debugging (`Debug UI`)

Workstreams records redacted model traces automatically by default (**Settings →
Workstreams → Advanced → Record model traces**, retained for `7` days or `1,000`
records) even while the debug interface is hidden. When something routes
strangely, misses an enhanced response, or behaves unexpectedly:

1. **Toggle Debug UI without changing recording:** Run **Workstreams: toggle
   debug UI** from the command palette (or flip **Settings → Workstreams →
   Advanced → Debug UI**). Hide it again before screen-sharing; trace recording
   continues uninterrupted.
2. **Inspect and replay any decision:** Click an **Inspect trace** button (or
   **Inspect model traces…** in a thread menu) to open the **Thread Inspector**
   side pane. Read the redacted inputs, prompt, reasoning summary, raw response,
   parsed output, tokens, cost, and applied outcome, or click **Replay** to
   re-run that stored prompt against your current model and compare results
   without mutating thread state.
3. **Debug in a new thread (beaker button):** Almost every AI-generated result
   (a suggestion, composer preview, thread analysis, Activity entry, or trace)
   shows a small beaker icon while Debug UI is on. Click it to add an optional
   question (`Shift+Enter` inserts a newline), then press `Enter` to spawn a
   background thread in your **Debug threads project** (or `Cmd/Ctrl+Enter` to
   start and switch to it), preloaded with the exact result and underlying
   traces.
4. **Report bugs with Feedback composer (`Cmd+Alt+B` / `Ctrl+Alt+B`):** Press
   `Cmd+Alt+B` (`Ctrl+Alt+B`) anywhere in BB (even while a modal such as the
   pull request review dialog is open or on a non-thread screen) or click
   **Feedback** in any thread's header to capture a bug report or question
   (`Shift+Enter` inserts a newline), optionally click **Clip window** to
   drag-select a screenshot of the current screen, and press `Enter` to start a
   background thread (or `Cmd/Ctrl+Enter` to start and switch to it).
   Workstreams creates the thread in a fresh git worktree of your debug project
   whose first message includes your note, screenshot, diagnostic context
   (thread metadata, analysis, recap, linked PRs, recent Activity, and trace IDs
   when on a thread unless you uncheck **Include thread context**, or the
   current route, visible surfaces, recent Activity, and trace IDs elsewhere),
   and Workstreams settings.
5. **Inspect specialized debug tabs on the Workstreams page:**
   - **Traces:** Activity filtered to recorded model calls, with kind and
     **Failures only** filters, total cost, and **Delete model traces…** (leaves
     Activity and Usage intact).
   - **Priority:** Every active thread's Up Next placement, score factors, and
     System One waiting-handoff probabilities.
   - **GitHub:** Live PR polling cadence, active and past `WatchPullRequest`
     baselines, PR review and approval sessions, GitHub context cache TTLs, and
     machine `gh` readiness.
   - **Missing enhanced response bar:** In Presenter mode, when a turn has no
     stored enhanced response, a compact bar beneath the reply states why it was
     skipped or failed and offers **Retry** / **Generate**.

### Useful CLI diagnostics

```sh
bb workstreams list                        # Sidebar workstreams, Other, Dormant, and counts
bb workstreams organize                    # Show section coverage (--rebuild to force a pass)
bb workstreams analyze <thread-id>         # Re-run turn-end analysis on one thread now
bb workstreams log --since 24h --outside   # Inspect outside BB section moves
bb workstreams trace --thread <thread-id>  # Print recorded model traces for a thread
bb workstreams usage --range 24h           # Check limits, flags, and top spenders
bb workstreams pr list --include-ended     # Inspect all tracked PRs
bb workstreams pr watches --thread <id>    # Inspect active watches on a thread
```

For every CLI flag, setting default, wake event rule, and development command,
continue to the **[Technical Reference](../reference.md)**.

---

Previous: **[Chapter 5: Organizing at Scale](organizing-at-scale.md)** |
**[Technical Reference](../reference.md)**
