# Chapter 2: Working Your Queue

When you have ten or thirty threads open, hunting through workstreams one by one
hides the work that needs your answer. Workstreams puts the highest-priority
threads and due or critical todos into one live queue so you can act, defer, or
archive each turn without losing momentum.

![Triaging Up Next and acting on recap cards with Auto-advance](../media/up-next-and-recaps.webp)

## The daily triage loop with Up Next

**Up Next** sits in a sticky amber card at the top of the Workstreams sidebar
(and at the top of the phone Home screen). Every non-archived, unsnoozed, idle
thread is a candidate; a running thread joins Up Next only while it has a
pending question or approval card, and otherwise returns unread when its turn
ends. Workstreams keeps threads whose agent reported **Waiting** on a subagent
or timer in their workstream rather than listing them in Up Next.

### How Up Next ranks your attention

A thread you haven’t opened all day can outrank a new review request, even if
the work looks complete. Opening the thread resets its priority boost. A new
agent turn doesn’t.

For threads you viewed at the same time, **Prioritize unread threads** gives
unread threads a head start. The default order is:

1. **Unread blocked threads** (something only you can unblock)
2. **Unread threads needing input** (pending question/approval cards, explicit
   asks, or turns that stopped with work left)
3. **Other unread threads** (finished or failed turns you have not opened yet)
4. **Read blocked threads**
5. **Read threads needing input**
6. **Other read threads** (when **Show read threads** is on)

A blocked or needs-input turn older than `7` days ages out of priority; a
pending question or approval card never ages out. Turn **Prioritize unread
threads** off in **Settings → Workstreams → Up Next** if you prefer urgency
order (placing a read **Blocked** thread ahead of an unread **Needs input**
thread), or enable **Prioritize recent threads** to lift threads from the last
hour through the last week above older items.

### Waiting handoffs after a quick glance

With **Keep waiting handoffs in Up Next** on (the default), Workstreams checks
finished top-level turns for situations you might glance at and mean to return
to: an unposted colleague PR review, a staged external handoff, or a paused
mid-task unblock. Even after BB marks that thread read, Up Next keeps it in view
(reserving up to two rows during a `15 m` or `30 m` escalation delay, then
promoting it above normal unread turns afterward). Replying, snoozing,
archiving, or choosing **Dismiss from Up Next** from the thread menu clears that
hold for the turn.

### Working through Up Next without breaking focus

Workstreams keeps Up Next rows in place while you interact with them:

- The thread you currently have open keeps its row and position until you switch
  away.
- Moving your pointer over Up Next holds row positions in place (and for
  `500 ms` after your pointer stops) so rows do not jump underneath your click.
- **Auto-advance:** Flip the **Auto** switch in the **Up Next** header on (or
  run **Workstreams: toggle Advance after sending**). While **Auto** is on,
  starting a thread, sending a message, clicking a recap **Next action**, or
  submitting a question, PR approval, review, or plan card automatically opens
  the next Up Next thread and displays a toast with **Go back** in case you want
  to return. Hold `Option` (`Alt`) for a one-off override: `Option+Enter` in a
  composer or `Option+Click` on Send, a recap **Next action**, or a card submit
  button keeps the current thread open when **Auto** is on, and advances once to
  Up Next when **Auto** is off.
- **Put away and move on:** Snoozing or archiving the active thread from
  anywhere (the recap card, sidebar, thread header, or keyboard shortcut) always
  opens the next Up Next row after it, wrapping to the top, with an **Undo**
  toast.
- **Keyboard cycling:** Press `Cmd+Alt+J` (`Ctrl+Alt+J`) anywhere in BB to run
  **Workstreams: next Up Next thread** and jump straight to the next item.

## Reading and acting on Recap cards

When **End turns with a recap** is enabled (default), agents report the result
of each turn with `WorkstreamsRecap`, and Workstreams renders a color-coded card
above the composer:

- **Complete / Ready for review (emerald):** Displays the turn's headline, up to
  three completed results (`latest`), optional numbered **Review** steps (which
  switch the card header to **Ready for review**), clickable **Links** (HTTPS
  URLs or local file paths), up to three **Next actions**, and an **Archive**
  button once the thread and all of its child threads, goals, and todos are idle
  and finished.
- **Waiting (violet):** Appears while the agent waits on background subagents, a
  countdown timer (**Next check in M:SS**), or active **WatchPullRequest**
  subscriptions. Workstreams polls awaited agents every `4 s` and updates their
  live status dots.
- **Blocked (red):** Shows the blocker in the headline, lists `1–3` concrete
  steps under **To unblock**, and typically offers a retry **Next action** (such
  as **Try again**) to click once you clear the blocker.

### Acting directly from the card

- **Click a Next action** to send that follow-up message immediately.
- **Shift-click a Next action** (or hold `Shift` while picking from a collapsed
  **Next actions** menu) to copy the message into BB's composer so you can edit
  it before sending.
- **Option-click (`Alt-click`) a Next action** (or hold `Option` while picking
  from the **Next actions** menu) to send with **Auto** inverted for that action
  (staying in the current thread when **Auto** is on, or advancing once to Up
  Next when **Auto** is off).
- **Hover or click interactive chips:** Workstreams renders `@thread:<id>`
  mentions as status-tinted thread chips with a hover popover showing the
  thread's title, workstream, status, summary, and linked PRs. Git commit hashes
  and GitHub commit URLs render as `7`-character commit chips whose popover
  loads the subject, author, date, and diffstat on demand; clicking opens
  Workstreams' **Commit** side-panel tab with diffs.
- **Dismiss or restore:** Click **`×`** to hide a recap card (this also cancels
  any pending waiting countdown or pull request watch); click **Show recap** to
  bring it back.

## Reading sidebar status marks at a glance

Each thread row displays at most one mark before its title, in precedence order:

| Mark                          | Meaning                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| **Animated spinner**          | A turn is running (choose from `7` spinner styles in **Settings → Workstreams → Style**). |
| **Red exclamation circle**    | The latest turn failed; the sidebar shows this circle until the thread runs again.        |
| **Red struck-through circle** | **Blocked** on an action only you can take.                                               |
| **Amber dot / ring**          | **Needs input** (solid while unread, ring once read).                                     |
| **Grey spinner**              | **Waiting** on a background subagent, timer, or pull request watch.                       |
| **Green dot**                 | **Complete** (including **Ready for review**); appears only while unread.                 |

## Keyboard-first triage on the Workstreams page

Open **Workstreams** in BB's main navigation (`/plugins/workstreams/home`) to
work through your backlog one card at a time in the **Queue** tab. The queue
lists Up Next threads first, followed by **Waiting** threads (where you can
inspect or cancel countdowns and PR watches) and pending **Organizing
suggestions**.

Use the keyboard to fly through the stack without touching the mouse:

| Key                           | Action                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `1`–`3`                       | Send a recap **Next action** (hold `Shift` to edit it in the composer first) or Accept (`1`) / Decline (`2`) a suggestion. |
| `R`                           | Open an inline **Reply** composer (`Enter` sends, `Shift+Enter` adds a line, `Esc` cancels).                               |
| `S`                           | Open the **Snooze** preset menu (`1`–`6` picks a preset).                                                                  |
| `E`                           | **Archive** the thread.                                                                                                    |
| `O`                           | **Open** the full thread in BB.                                                                                            |
| `D`                           | **Dismiss recap** (cancels a waiting check and any active PR watches).                                                     |
| `U`                           | **Undo** the previous archive, snooze, dismissal, suggestion decision, or queued send.                                     |
| `↓`, `→`, `J` / `↑`, `←`, `K` | Skip ahead or step back through the stack without acting (hold `↓` or `↑` to flip quickly).                                |

Every message sent from the **Queue** waits `5` seconds behind a receipt line
before going out so pressing `U` can cancel a mistyped or accidental send.
Question cards embedded in the queue apply immediately on submit and keep draft
text synced with the thread view.

## Protecting action items with Todos and Pins

Threads represent ongoing agent conversations; **Todos** and **Pins** keep
specific items from slipping away.

![Adding a critical todo to Up Next and snoozing a thread on update](../media/todos-and-snooze.webp)

### When to use Todos (experimental)

**Todos** is an experimental feature, off by default. Enable it under **Settings
→ Workstreams → Advanced → Experimental** to show the **Todos** tab and Up Next
quick-add button, rank todos in Up Next, and give new agent sessions the
`WorkstreamsTodo` tool and `bb workstreams todo` CLI.

Use a **Todo** (`WorkstreamsTodo`) for a concrete obligation that should stay in
Up Next even when dozens of agent turns finish, such as reviewing a design doc,
approving a release checklist, or following up on a Slack thread.

- **Add a todo** from the **`+`** button in the **Up Next** header, from the
  **Todos** tab on the Workstreams page (`/plugins/workstreams/home/todos`), via
  `bb workstreams todo add`, or by asking an agent in any top-level thread to
  record one with `WorkstreamsTodo`.
- **Priority and reserved slots:** Each todo has a priority (`critical`,
  `normal`, or `low`) plus optional due date, URL, notes, workstream, and linked
  thread. **Critical**, **overdue**, and **due-soon** (within `24` hours) todos
  keep reserved slots in Up Next so thread churn cannot push them behind **Show
  more**, and critical or overdue todos stay visible even while Focus mode is
  active on another workstream. Normal todos escalate after `24` hours unless
  completed or snoozed; low-priority todos wait in the backlog unless due or Up
  Next has spare room.
- **Act on a todo:** Clicking a todo opens its linked thread, opens its URL
  directly, or opens it in the **Todos** tab. Row actions let you mark it done
  (with **Undo**), snooze it with your snooze presets, or launch a new BB thread
  pre-filled with the todo's title, link, and notes.

### When to use Pins

Pin a thread from its header or sidebar hover action when you want a fast
bookmark to a long-running reference thread without cluttering Up Next.
Workstreams lists **Pinned** threads in a card directly beneath Up Next inside
the same sticky plate, without moving them out of their workstreams.

## Deferring threads cleanly with Snooze

Snoozing removes a thread (and its child threads) from **Up Next**, **Recents**,
and its workstream and places it in the **Snoozed** section until its wake
condition fires.

- **One-click snooze:** Click the alarm-clock icon on a thread row or thread
  header (or run **Workstreams: snooze this thread**) to apply your default
  preset (**Tomorrow morning** by default).
- **Choose a preset or custom rule:** Rest your pointer on the sidebar Snooze
  button (`350 ms`), click the split-button chevron in the thread header, or
  right-click the thread to choose from your `1–6` presets or **Custom…** (which
  lets you pick a **Duration**, **Time**, **On update**, or specific **Date** up
  to `366` days out).
- **Snooze a whole workstream:** Click the alarm-clock button on a workstream's
  sidebar header (or in its Overview menu) to snooze every thread in that
  workstream at once, with a single **Undo** to wake them all.
- **Run the CLI:** Use `bb workstreams thread snooze` and
  `bb workstreams thread unsnooze` from a terminal, script, or agent shell.

### Time-only snoozes vs. event-waking snoozes

Every **Duration** or **Time** preset includes a **Wake early on events** toggle
(on by default for durations like **1 hour**, off by default for scheduled times
like **Tomorrow morning** and **Next week**):

- **Time-only snooze (wake early off):** Ignores agent activity overnight or
  over the weekend so background finishes do not disturb you early. When the
  wake time arrives, Workstreams wakes the thread and marks it unread.
- **On update (or wake early on):** Wakes the thread unread as soon as the first
  enabled wake event occurs after you snoozed it: a thread ending **Blocked**,
  **Needs input**, **Complete**, or **Failed** (persisting `1` minute with no
  retry); a queued message failing to send; a machine wait lasting `5` minutes;
  a child thread needing input or failing with work stopped; or a tracked pull
  request moving to **Changes requested**, **Checks failed**, or **Ready to
  merge**.

Sending any message to a snoozed thread or clicking **Wake now** wakes it
immediately. Customize your `1–6` presets and individual wake events under
**Settings → Workstreams → Snooze**.

## Triaging away from the desktop: Phone Home and Stream Deck

- **Phone Home screen:** On compact viewports (with **Settings → Workstreams →
  Sidebar → Home screen → Up Next and workstreams on phones** enabled),
  Workstreams replaces BB's flat Recent list with **Up Next**, **Pinned**,
  expandable **Workstreams** sections (focused workstreams open automatically),
  and a collapsible **Snoozed** section at the bottom.
- **Stream Deck (macOS, optional):** Install the companion plugin in
  [stream-deck/README.md](../../stream-deck/README.md) for Stream Deck `7.1+` to
  put live **Up Next thread** keys, a **Next Up Next thread** key (glowing amber
  when items need you), an **Auto-advance** toggle key, and four coordinated
  **Stream Deck + dials** (**Workstream**, **Up Next**, **Thread Triage**, and
  **Snoozed**) on your desk. Pressing a key or dial brings BB forward to open a
  thread, while toggling Auto-advance or Focus, snoozing, unsnoozing, archiving,
  and undoing run directly from the deck without stealing window focus.

---

Previous: **[Chapter 1: Starting and Routing Work](starting-and-routing.md)** |
Next:
**[Chapter 3: Answering Questions, Enhanced Responses & Waiting Agents](collaborating-with-agents.md)**
