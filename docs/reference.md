# Workstreams Technical Reference

Exhaustive behavior, surface, settings, CLI, debug, and development reference
for the Workstreams BB plugin. For a quick start, see [README.md](../README.md).
For workflow walkthroughs with UI demos, start with the
[User Manual](guide/README.md).

## Install and start

Requires **BB 0.44+** and a host with **Plugin SDK 0.6.188+** for thread
actions. From a retained local checkout:

```sh
git clone https://github.com/tomdale/bb-plugin-workstreams.git
cd bb-plugin-workstreams
npm ci
npm run build
bb plugin install "$PWD" --yes
```

Path installs load from that directory; do not delete it while installed. In
Tom's checkout, develop in a Workforest task and install only from canonical
`main` after integration.

1. Open **Settings → Workstreams → Threads** (or search `model` in the settings
   search bar) and choose the models that name and organize new threads and
   update threads after each turn. The default Gateway models need a connected
   BB machine with an AI Gateway key; see
   [model execution](#gateway-vs-provider-worker-models).
2. Select **Workstreams** as the sidebar thread list and open **Workstreams** in
   the main navigation to work through what needs you and to organize your
   workstreams and groups.
3. Start a thread with **Automatic**, or choose its **Workstream** yourself. To
   move existing work, drag a thread to another workstream or choose **Move to**
   from its menu.

See [ISSUES.md](../ISSUES.md) for current limitations and audit dispositions.

## Core concepts

| Term             | Meaning                                                                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thread**       | A BB thread; the unit of work shown across the UI. Workstreams organizes visible, non-archived threads that have no visible active parent.                                                |
| **Child thread** | A thread another thread started for separable work. A child thread goes wherever its parent goes and is nested under it.                                                                  |
| **Workstream**   | A lasting body of work that holds threads (`Vertex`, `bb › Workstreams Plugin`). It shows in the sidebar, as a native BB section, while it has open threads.                              |
| **Group**        | Holds workstreams and never nests. It shows as a dimmed name before its workstreams' names. A workstream doesn't have to be in a group.                                                   |
| **Category**     | An automatic, temporary cluster of threads inside a busy workstream. Categories survive restarts separately from workstreams, appear at `6` threads, and are discarded at `3` or fewer.   |
| **Other**        | The sidebar block for threads in no workstream. Those threads are in the **No workstream** state.                                                                                         |
| **Source**       | Where a thread's workstream came from: `manual`, `inherited`, `automatic`, or `composer` (see [Core rules](#core-rules)).                                                                 |
| **Title**        | A thread's display name: an -ing verb and its subject ("Redesigning work tab") that leaves out what its workstream and parent thread already say (`2–5` words, under `34` characters).    |
| **Goal**         | The outcome a thread is working toward, in one sentence shown below its title.                                                                                                            |
| **Status**       | One per thread, in this order of precedence: **Working**, **Failed**, **Blocked**, **Needs input**, **Waiting**, **Complete** (JSON: `blocked`, `needs-input`, `waiting`, `complete`).    |
| **Agent recap**  | A structured end-of-turn report submitted by the agent with the `WorkstreamsRecap` tool.                                                                                                  |
| **Next actions** | A recap's follow-ups: up to three **actions**, each a message you can send to the thread.                                                                                                 |
| **Up Next**      | The short ranked list of threads most worth your attention, shared by the sidebar, the phone Home screen, and the **next Up Next thread** command.                                        |
| **Focus**        | Moves a workstream to the top tier of the sidebar and narrows Up Next to focused workstreams' threads while they have visible threads.                                                    |
| **Suggestion**   | A proposed change to your workstreams and groups that changes nothing until you accept it. Review lists those that move threads apart from those that only change workstreams and groups. |
| **Organize**     | The page where you manage workstreams and groups, review suggestions, and preview automatic moves.                                                                                        |
| **Preview**      | A set of moves you review and then apply as a whole. A migration you apply saves a **backup** of the data it replaced.                                                                    |
| **Activity**     | The log of changes Workstreams made or observed, with undo where supported.                                                                                                               |

### Core rules

1. **A thread's workstream decides where it is listed.** Moving a thread between
   sections in BB's sidebar is logged as an outside change and reverted on the
   next organizer pass; move it to another workstream instead.
2. **Child threads follow their parent.** Child threads are in their parent's
   workstream and are nested under their parent in the sidebar, Home screen, and
   CLI.
3. **Source priority.** Workstream sources follow
   `manual > inherited > automatic > composer`:
   - `manual` (chosen by you in the composer, sidebar, Workstreams page, or CLI)
     is never overwritten by automatic analysis.
   - `inherited` (from a parent or source thread or a workstream's **＋**
     button) changes automatically only when a workstream choice reports a scope
     shift, or when you apply a preview or accept a suggestion.
   - `automatic` (chosen automatically from the thread's requests) replaces
     `composer` and earlier `automatic` choices.
   - `composer` (the workstream the composer guessed while you typed) holds a
     thread without a stronger source until its start call answers.
4. **Agent reports outrank fallback status.** Structured questions
   (`AskUserQuestion`) and agent recaps (`WorkstreamsRecap`) take precedence
   over the model's own reading of the turn for thread status, recap text, and
   what the thread asks of you, which the model supplies only when the agent did
   not report.
5. **A workstream holds threads; a group holds workstreams.** A group never
   holds threads directly, and groups don't nest, so a workstream path has at
   most two levels. Moves and merges that would put threads in a group are
   refused, whoever makes them, and workstream pickers list only workstreams.
   Splitting a workstream turns it into a group of new workstreams, and it needs
   a reviewed preview of where each thread goes, including archived work, using
   meaningful lasting areas rather than a General or Other catch-all.

---

## How it works

### 1. Starting a thread

When you compose a new thread, the composer includes a **Workstream** control
(in BB's picker row on wide viewports, or on its own strip above the prompt on
phones):

- **Automatic (`✦`, default):** After a typing pause (`1,500 ms`, or `1,800 ms`
  for drafts of `20` characters or fewer), the **Thread model** previews the
  thread's workstream and title. When you send the previewed draft unchanged,
  Workstreams reuses that settled answer directly (`automatic` source) without
  running a second model call.
- **Explicit workstream reference:** A draft containing `@section:<id>` resolves
  to that section's workstream without a model call when **Name and organize as
  you write** is on. For example, `@section:sec_0123456789` uses a native BB
  section ID, not a workstream name or ID. Run `bb workstreams list` to find
  section IDs. Unknown section IDs, or sections that belong to no workstream,
  are asked like any other draft. This is a preview shortcut, not a separate
  destination control.
- **Workstream `＋` button:** Clicking **New work in \<workstream\>** in a
  sidebar header seeds the composer with that workstream (`inherited` source). A
  group's header can't hold the thread, so one of its workstreams is chosen,
  with where it started as a hint.
- **Forked or spawned threads:** Inherit their source thread's workstream
  (`inherited` source).
- **Choosing a workstream yourself:** Opening the Workstream picker lets you
  search your workstreams, create **New workstream "\<query\>"** inline, or
  choose **No workstream** (`manual` source, keeping the thread under
  **Other**).

When a thread's first request is sent, one model call titles the thread and, for
a thread with no parent, chooses its workstream (the **Name and organize new
threads** model, default `openai/gpt-6.2-sol`, reasoning `none`, `15 s`
timeout). The header reads **Organizing…** while it runs. The title leaves out
the name of the workstream the same answer chose. A child thread is only titled;
it follows its parent's workstream. An answer whose workstream is invalid is
repaired once and never blocks a valid title. Workstreams retries a failed call
twice with short delays, then leaves the thread to its turn's end; a newer
request cancels the retries. Titles only fill threads that do not yet have one
while the first turn is still running. Hidden threads, such as workflow and
subagent workers, get neither a title nor a workstream.

When a draft or opening request includes a GitHub pull request or issue URL and
`gh` is installed and signed in on a connected active machine, Workstreams
fetches the item's title, description, labels, branch, and changed files (up to
`5` URLs per prompt) and passes them to the composer preview and start calls.
Fetched pull requests appear above the composer prompt box with their status
icon, number, and title, linking to GitHub. The server caches those lookups
across subsequent previews and the thread's start call. If no machine is
available or `gh` fails, Workstreams classifies the prompt without that
metadata.

In the composer, the **Workstream** picker and BB's **Project** picker act
independently: changing one never switches the other while you type. When you
open the composer from a workstream's **＋** button (sidebar header, Overview,
or Todo), Workstreams seeds the composer's project once on open:

1. If you set a default project on the workstream or its parent group,
   Workstreams selects that project (or **No project** if you set **No
   project**).
2. Otherwise, if every open top-level thread currently in that workstream (or
   group) uses one available project, Workstreams selects that project.
3. Otherwise (when open threads span multiple projects, no threads are open, or
   a configured project is unavailable), Workstreams selects the global
   **Default project** from **Settings → Workstreams → Threads → New threads**
   (defaulting to **No project**).

To override one workstream directly, open **Workstreams → Organize**, click the
workstream, and set **Project** to a specific project, **No project**, or
**Automatic** (which shows `Automatic · <project>` when inherited, unanimous
among open threads, or set by the global default, or `Automatic · No project`
otherwise). The composer keeps a draft's workstream selection for up to an hour
away from New thread until you send it.

### 2. When a turn ends

When a visible, non-archived thread goes idle after a turn (`5 s` debounce, up
to `4` concurrent runs), one model call (the **Thread model**, default
`openai/gpt-6.2-sol`, reasoning `none`) reads:

- The thread's opening request, recent substantive user requests (control-only
  replies such as `continue`, `yes`, or `ok` don't count as new requests),
  referenced continuation threads (`@thread:`), and the latest assistant reply.
- The thread's current title and who gave it, the goal and context digest it
  settled last time, and the latest agent recap if one was recorded.
- After a new request to a thread whose workstream you didn't choose: your
  workstreams and groups, the thread's current workstream, its project and
  checkout, and workstream hints.

It settles:

- **Title:** After a turn that followed a new request from you, when **Keep
  titles current** is enabled. A title names the goal you're working toward,
  phrased as what you're doing: an -ing verb that says what kind of work it is
  and the subject it acts on ("Reviewing Phase 1 security", not "Review Phase 1
  security and boundaries"). The model writes it as those two parts, and
  Workstreams joins them. The verb names the overall work, not the latest step,
  so Workstreams keeps a title it wrote while the thread diagnoses, tests, or
  ships, and replaces it when your requests change the goal or once turn-end
  analysis learns the pull request's subject for a bare PR-number title;
  Workstreams also replaces titles BB or an agent gave the thread. Titles keep
  identifiers such as a phase number, describe a pull request by what it changes
  instead of repeating its number, and omit what the thread's workstream and
  parent thread already show: Workstreams drops a leading workstream name unless
  doing so would leave one word or a bare pull request or issue reference. They
  aim under `34` characters; Workstreams drops titles over `48` rather than
  clipping them. If you rename a thread outside Workstreams, Workstreams stops
  titling it until the title is cleared.
- **Goal:** A concise desired outcome shown below the thread title, independent
  of recap headlines. It is usually one sentence of 12–20 words, with an
  explicit subject and only enough detail to recognize the purpose. It leads
  with success, or with the problem when the motivation would otherwise be
  unclear. Goals follow changes in your purpose, not testing, shipping,
  housekeeping, or completion updates. They are settled after new requests even
  when you gave the thread its title; turns without new requests carry the goal
  forward. Existing open threads receive goals through catch-up. Until a goal is
  available, the subtitle is omitted.
- **Context digest:** Two or three short sentences recording what the work is,
  what it has established, and the product or area that owns it. The same call
  reads the digest it settled last time and revises it in place, so established
  facts survive later sub-step requests and a workstream choice rests on the
  thread's accumulated context.
- **Fallback recap and status:** Only when the agent did not call
  `WorkstreamsRecap`, a one-line recap, a status (`needs-input`, `blocked`,
  `review`, or `complete`), and a short `ask` saying what you must answer or do
  when the status is `needs-input` or `blocked`. A turn that stopped with
  requested work left and asked nothing is `needs-input`. Failed turns read
  **Failed** with no model call.
- **Workstream:** After a new request to a thread with no parent, the workstream
  its work belongs to now, usually the one it already has (see below).

### 3. How a workstream is chosen

A thread's workstream is chosen when its first request is sent and again when a
turn ends after a new substantive request; both calls use the same rules.
Workstream edits, model changes, and turns without a new request never move a
thread. A thread that only lacks a workstream, for example one analyzed before
it had one, is placed by a call that asks for the workstream alone. An invalid
workstream is refused on its own and retried with backoff; the rest of the
answer stands.

- **Evidence:** the thread's opening and recent substantive requests (a routed
  request is read without its `[bb message from thread:…]` wrapper); at a turn's
  end, its title and context digest; its project; and its checkout. Subagent
  results verified against Subagents' run records are not requests. If those
  records are unavailable, Workstreams keeps the message rather than discarding
  a possible user request.
- **Closed choice:** only workstreams can be chosen, never groups. When none
  fits, the answer may propose one new workstream named for a lasting area of
  work, never for a task, pull request, or bug. Proposed workstream and group
  names use Title Case and join scopes with `&` instead of `and`. A proposed
  workstream inside a workstream that holds threads keeps the thread where it is
  and asks for a reviewed split. It does not create workstreams around existing
  threads. A workstream in a group covers finer areas without adding a third
  level.
- **Hints, not rules:** the workstream of the thread it continues (a fork's
  source or an explicit `Continue from @thread:…` request); the workstream or
  thread it was started from when that is a group; and the workstream most
  threads in its checkout have. A checkout whose threads point at other
  repositories (at least two of them name a GitHub repository or a `~/Code` path
  outside it) coordinates work elsewhere, so it gives no hint.
- **Source:** automatic choices write the `automatic` source under the priority
  above, and every update re-validates live thread evidence, the thread's
  current workstream, and whether your workstreams changed before writing. An
  answer that supplies both an existing workstream and a proposal is invalid;
  the thread's workstream and your workstreams stay intact.

### 4. The organizer and categories

The **Organizer** deterministically derives native BB sections from workstreams.
Every workstream with threads keeps its own section, regardless of volume. A
group's name is shown as a dimmed prefix before its workstream's name; an
already repeated prefix is omitted. A thread's workstream determines its native
section, and outside section moves are logged and reverted. Unused workstreams
that Workstreams found on its own are pruned. Collapse preferences follow
workstream IDs across windows and section recreation. Workstream colors are
allocated to each lasting workstream, so they survive section recreation and
renaming. Workstreams in one group receive related colors, chosen to separate
them from existing colors where the palette permits. Moving a workstream into or
out of a group can change its color. Native sections that belong to no
workstream use a section-based fallback color. Labels remain necessary when
colors look similar.

**Categories** arrange rows inside a workstream without changing any thread's
workstream, native section, or color. Both the sidebar and phone Home screen
show them. Any workstream can have categories, whether or not it is in a group.
Sidebar category headings use the workstream's color, as its name does:

- At **6 threads**, the category classifier sees the whole collection and
  creates useful categories. It counts visible, non-archived, unsnoozed threads,
  including completed ones; child threads follow their parent and do not count
  separately.
- While categories exist, a departing thread just leaves its category. When a
  thread arrives or a substantive request changes its work, a quick check asks
  whether it fits one of the current categories; if every such thread fits, it
  joins that category and nothing else moves. When one fits none, or most
  categories hold a single thread, the classifier reconsiders the whole
  collection: it sees the current arrangement and should preserve it unless a
  change offers a meaningful organizational benefit. Requests are assessed when
  dispatched, without waiting for the turn to end. There is no cooldown or
  periodic assessment.
- At **4–5 threads**, an existing category set remains active. At **3 or
  fewer**, it is discarded without a model call. Reaching 6 again creates a
  fresh set.
- Category IDs and memberships survive restarts separately from threads'
  workstreams. A restart restores settled state and resumes an interrupted
  assessment. Title, status, focus, scrolling, and header-collapse changes do
  not trigger inference.
- Departing threads leave categories immediately. Arrivals remain visible while
  classification is pending. Invalid or superseded responses cannot replace a
  valid arrangement or hide threads. A failed assessment waits for changed work
  or membership, or an explicit **Rebuild**, before retrying.

Categories describe distinctions useful among the current threads: each groups
threads that share one theme, and its name states that theme, joining scopes
with &. Workstreams identify lasting areas that threads can belong to
independently of that collection. Volume and recurring category names do not
create workstreams.

### 5. Organizing suggestions

Workstreams proposes changes to your workstreams and groups and applies them
only when you accept them: from the count on the sidebar's Workstreams heading,
on **Organize**, or with `bb workstreams suggestions`. Both organizing
suggestions and automatic categories use the **Organize model** (default
`openai/gpt-6.2-sol`, reasoning `medium`). Turning off organizing suggestions
does not disable automatic categories.

- **Unified pass (including splits):** Each organizing pass proposes at most `8`
  changes (`merge`, `move-workstream`, `rename`, `group`, `move-thread`, or
  `split`), each with a one-line reason. A `split` divides a top-level
  workstream into two or more lasting child workstreams over its visible
  threads; archived threads stay on the parent group. Only acceptance creates
  the new workstreams; a workstream already in a group cannot be split.
  Workstreams automatically retires a split to stale when fewer than two
  proposed workstreams keep visible threads or newer threads outnumber the
  remaining ones. A move into a group drops the words the names share: "Vercel
  Agent Code Review" moves into "Vercel Agent" as "Code Review", keeping the old
  name as an alias. With organizing suggestions on, Workstreams runs a pass
  after changes to your workstreams or visible thread membership settle, even
  while earlier suggestions await review. Automatic passes pause while the
  Organizing suggestions pane is open so proposed changes do not shift while you
  review them, and resume when you close it; a suggestion still retires if its
  thread or workstream changes state. Checks wait two seconds for bursty changes
  to settle and observe a fifteen-minute automatic cooldown between passes
  (coalescing rapid thread opens, archives, and moves into one pass), while
  titles and statuses alone do not start a pass. Once a pass answers for the
  current tree, it updates pending changes (keeping matching edits in place); a
  failed, paused, or superseded pass leaves them pending. **Suggest now**
  bypasses the cooldown and runs a pass right away. A pass shows up to `24`
  visible threads per top-level workstream, `12` per nested workstream or Other
  (with stored summaries when available), and up to `3` archived context samples
  for sparse workstreams, tightening automatically to stay within a
  `240,000`-character prompt budget; it can propose thread moves and splits only
  for the visible threads shown in that call. Passes also see whether you
  created a workstream and can suggest clearer, more concise names in context
  while preserving recognizable product identities and distinctions between
  workstreams. Workstream and thread IDs in its answer can include the brackets
  shown in the prompt; unknown workstreams and threads not shown in the pass are
  rejected.
- **Memory:** A pass sees recent manual thread moves, accepted suggestions that
  still match the current tree, and declined suggestions; a suggestion identical
  to a declined one is never proposed again.
- **Review and undo:** Each suggestion is a plain sentence saying what it does
  ("Merge Payments into Billing") and, in the app, a drawing of the sidebar now
  and after accepting that one change, with a ribbon from the threads it moves.
  `bb workstreams suggestions` lists each move instead, and both say why a
  suggestion can't apply when your workstreams changed since. A sentence names
  one or two destinations and counts three or more ("Split Agent Skills into 5
  workstreams"), since the drawing shows each one. Accepting one records it in
  Activity with **Undo**, which restores your workstreams, groups, and threads
  as they were while nothing has changed since.

---

## Surfaces in BB

### Sidebar (`Workstreams` thread list)

Select **Workstreams** as your sidebar thread list to organize threads into:

1. **Up Next:** A sticky amber card at the top of the sidebar with the few
   threads most worth your attention. Up Next and **Pinned** share one sticky
   plate at the top of the list, and the list fades into the sidebar background
   as it scrolls beneath them. Every thread that isn't archived, snoozed, or
   running is a candidate, except review-only threads whose linked pull requests
   have all merged or closed (authored pull requests and casual references stay
   in Up Next); a running thread joins only while it has a question card or
   approval pending, and otherwise returns, unread, when its turn ends. A thread
   with **Blocked** status or a question for you (`AskUserQuestion` or approval
   pending, or **Needs input** status) _needs your action_; anything else
   (complete, failed) does not. A blocked or needs-input turn that ended more
   than `7` days ago ages out and no longer counts; a pending question card or
   approval never ages out. A thread the agent reported **Waiting** on a
   subagent or timer is never a candidate in the sidebar, Home screen, or next
   Up Next command: it stays in its workstream until it asks for you or
   finishes. The queue page lists those threads after everything else, because
   it is where a Waiting recap's status check is watched and cancelled.

   Each thread gains priority between visits. The weight doubles every hour, so
   even a completed thread can overtake a new approval request. Opening the
   thread or returning to the app with it open resets the boost. Until
   Workstreams records a view, it uses BB’s last read time, or the creation time
   for a thread you’ve never read.

   For equally recent views, **Prioritize unread threads** (on by default) gives
   these tiers a head start in order:
   1. Unread blocked threads
   2. Unread threads needing input
   3. Other unread threads (including unread complete turns)
   4. Read blocked threads
   5. Read threads needing input
   6. Other read threads

   A failed turn gets no boost, so a thread that just failed cues up with the
   other unread threads by its turn-end time. With the setting off, each thread
   ranks by its kind alone, so a read blocked thread comes before an unread
   needs-input thread:
   1. Blocked
   2. Needs input
   3. Other threads

   **Prioritize recent threads** in those settings moves the threads whose turn
   ended within the chosen window ahead of others with equally recent views, and
   keeps the tier order inside each group. With **Keep waiting handoffs in Up
   Next** on (the default), after an idle turn ends Workstreams evaluates eight
   factual predicates via AI Gateway's System One model
   (`openai/gpt-6-luna-decisions`) to detect unposted colleague reviews, staged
   external handoffs, and paused mid-task unblocks. Up Next counts those waiting
   handoffs as needing you even after BB marks them read, reserves up to two
   rows inside **Threads shown** during their escalation delay (`15 m` for
   waiting colleague asks, `30 m` for staged handoffs and mid-task unblocks),
   and promotes them above normal unread turns (up to three rows, below live
   pending question or approval cards) once that delay passes, while
   **Prioritize recent threads** gives recent turns a head start. Within each
   tier, Workstreams sorts threads by a unified priority score that combines
   those System One predicates with pending cards, thread status, recap review
   steps, pins, recency, post-escalation waiting time, and multi-day age decay,
   breaking ties by turn-end time. The **Workstreams debug** panel shows each
   thread's score, Up Next category, factor breakdown, and raw System One
   probabilities, and the debug-only **Priority** tab on the Workstreams page
   lists every active thread with its computed score and expandable breakdown.
   Replying, snoozing, archiving, or choosing **Dismiss from Up Next** from the
   thread menu clears that hold for the turn. Up Next shows at most **Threads
   shown** threads (`5` by default). Turning **Show read threads** off limits
   the list to unread threads and threads that need you.

   **Show N more** lists the remaining unread, blocked, and needs-input threads
   below the cut, and **Show less** collapses them; read threads that do not
   need your action stay in Recents and their workstreams. It re-ranks as
   recaps, read state, and activity change. A change in its rows waits until
   changes have been quiet for `120 ms`, so a burst moves once, and then
   everything moves together on one spring. A row that leaves or changes rank
   within `2 s` of opening another thread waits for `1.5 s` of quiet instead, so
   rows do not move as you switch threads; a row joining is not delayed. While
   the pointer moves over Up Next, and for `500 ms` after it stops, rows hold
   their places. A row joining Up Next opens its slot and fades in, a row
   leaving fades as its slot closes, and a row that changes rank travels to its
   new place over the rows it passes. A row the count pushes out slides under
   **Show N more** without fading, and a row that **Show N more** held rises out
   from under it into the last slot. The card's edge, **Pinned**, and the
   workstreams below follow the rows. A row's highlight and marks change at
   once, and **Show N more** and **Show less** apply without waiting. With
   reduced motion enabled, the new order appears at once, with nothing fading.
   The thread you have open keeps its row and place until you open another
   thread. Putting that thread away moves you on: snoozing it, or archiving it
   from anywhere (the recap card, the sidebar, the thread header, or a keyboard
   shortcut), opens the next row of Up Next after it, wrapping to the top. That
   is the same thread **Workstreams: next Up Next thread** opens from it, and
   the row you see below it in the sidebar, even when reading the thread changed
   its rank or **Show N more** is open. A child thread counts as its parent's
   row. When Up Next has no other thread, archiving a child thread leaves you on
   its parent, and archiving a thread with no parent opens the next thread in
   its workstream, then the most recently active thread, so you land on the
   composer only when no other thread is open. When a recap-card archive, a
   script, or another device puts the thread away, Workstreams shows a toast
   with the thread that left, the thread that opened, and **Undo** to unarchive
   or wake it and reopen it. Archives you start through BB and snoozes you start
   in this app use their own toast with **Undo**, so only one toast appears.
   With the **Auto** switch in the **Up Next** header turned on (or via
   **Workstreams: toggle Advance after sending** in the command palette),
   starting a new thread, sending a message, clicking a recap next action, or
   submitting a question, approval, review, or plan card also opens the next Up
   Next thread and shows a toast with **Go back** to reopen the thread you
   started or sent from, keeping the thread open when Up Next has no other
   thread or when a card submission would leave an unsent composer draft behind.
   The **Auto** switch persists across reloads; turning **Show Auto toggle** off
   in **Settings → Workstreams → Up Next** hides the switch and disables
   advancing after sending. While **Show Auto toggle** is on, holding `Option`
   (`Alt` on Windows and Linux) inverts **Auto** for one action: `Option+Enter`
   (the rebindable **Workstreams: send and invert Advance after sending**
   composer command) or `Option+Click` on the composer Send button, a recap
   **Next action** button or menu item, or an interactive card submit button
   keeps the current thread open when **Auto** is on, and advances once to the
   next Up Next thread when **Auto** is off. Child threads do not appear as
   separate Up Next entries; find them under their parent in your workstream.
   - **Focus:** While any focused workstream has visible threads, Up Next
     applies these rules to focused workstreams' threads only and marks its
     header with the focus icon. If every focused thread is running, waiting, or
     hidden by **Show read threads**, Up Next lists no threads until a focused
     thread becomes ready or you stop focusing.

2. **Pinned:** The threads you pinned in BB, in a quiet card directly under Up
   Next and inside the same sticky plate. Rows keep BB's pin order: pins you
   reordered lead, then the pins never reordered, newest first. Pinning is a
   second way to see a thread, not a move: the thread also stays in its
   workstream, and a pinned child thread stays under its parent. A snoozed pin
   waits in **Snoozed** until it wakes, and a pin's child threads list under it,
   hidden until you open them, as in Up Next.
3. **Workstreams (focused and other tiers):**
   - **Workstreams and categories:** Each workstream has its own header, with
     its group's name dimmed before its name when it is in a group (**Vercel
     Agent** Automations). The group's name reads in its own color, dimmed, so
     one group looks alike over every workstream in it, and the workstream name
     uses its own color. Categories are row headings inside that workstream, not
     additional workstreams: a heading starts where its threads' titles do, and
     its threads sit where threads outside any category sit. Focus, ordering,
     and Dormant continue to apply to workstreams.
   - **Small workstreams:** Every workstream with threads keeps its own header,
     regardless of its size.
   - **Indentation:** Child threads sit one step in from their parent thread.
     Categorized threads sit further in than their category heading, and child
     threads sit further in than their parent. Category headings use a muted
     version of the workstream color and have no independent focus, project, or
     New work action. Threads can be reordered within a category; dragging
     between workstreams moves the thread to another workstream, not to another
     category.
   - **Empty workstreams:** A workstream shows only while it holds a visible,
     non-archived, unsnoozed thread. The moment its last one is archived or
     snoozed, its group, header and **New work** action leave the sidebar, and
     its empty section is deleted on the next organizing pass. Threads and the
     workstream are kept, so a later thread in that workstream shows it again.
     Focusing an empty workstream keeps it no longer than any other.
   - Click a workstream's header, anywhere but its buttons, to open its
     **Overview** on the Workstreams page. The header takes a thread row's hover
     fill, and its selected fill while its Overview is open. Dragging the header
     by its name still reorders the workstream and opens nothing.
   - Press the chevron beside a workstream's name to collapse or expand its
     threads, or hold `Shift` while clicking to expand or collapse all sibling
     workstreams or groups at that level to match. The group closes and opens
     its height over `260 ms` with a fade, like rows and bands, so what follows
     slides rather than jumps, and the chevron turns a quarter turn. Each
     archived workstream's group folds the same way (and supports `Shift+Click`
     across its siblings), and so does every sidebar section (**Recents**,
     **Workstreams**, **Dormant**, **Snoozed**, and **Archived**) from its
     heading's name or chevron, showing its count while folded. Under reduced
     motion they change at once.
   - Click the **Focus** button (viewfinder icon) on any workstream header to
     move it to the top tier. When at least one workstream is focused, the other
     workstreams, **Other**, and **Dormant** collapse behind **Show/Hide other
     workstreams**. While collapsed, the toggle sums how many of their threads
     need you and how many threads they hold, using the same amber and grey
     treatments and count settings as workstream headers.
   - Click **New work in \<workstream\>** (`＋`) on a workstream header to open
     the composer pre-seeded with that workstream.
   - Click **Snooze** (alarm-clock icon) on a workstream header to snooze its
     threads with your default preset, child threads included and whether or not
     it is collapsed; rest the pointer on it for the snooze menu. Each thread is
     snoozed with its child threads, as if snoozed from its own row, and
     **Undo** in the confirmation wakes them all. The button appears only while
     the header lists threads.
   - Use the **Sort workstreams** menu to order workstreams by **Name A–Z**,
     **Recent activity**, or **Manual order** (drag headers within their tier).
   - While organizing suggestions wait for review, their count ("2 suggestions")
     appears on the **Workstreams** heading. Click it to open them in a modal
     over the app, or a drawer from the bottom on a narrow window. On the left,
     each suggestion is one sentence, and the selected one is highlighted. On
     the right, that sentence is the title, with **Decline** and **Accept** at
     its end and the keys `D` and `A` on them. Below it are two small drawings
     of the whole sidebar, **Now** and **After accepting** that one change. Each
     workstream with a visible thread is its name over a tick for each thread,
     in your sort, with the sidebar's own nesting and name prefixes; dormant
     workstreams are drawn too, and categories are not. Snoozed threads, which
     the sidebar doesn't list, are dashed ticks, drawn only in the workstreams
     the change touches. A workstream the change touches is always drawn, as a
     name alone when it has no thread to show. Archived threads are never drawn,
     only counted under the drawing ("5 archived threads also move"). Under
     **Manual order** a workstream the change creates sits beside the one it
     grew from in the second drawing. The workstreams the change touches take
     their colors, and a ribbon runs from the threads that move to where they
     land; everything else is quiet gray. Rest the pointer on a ribbon, or focus
     it, to list its threads' titles and their number. A workstream draws about
     twelve ticks at most, shared out by its threads, so a ribbon's thickness is
     its real share. If the drawings are taller than the window they scroll
     together with the touched rows in view and count the rows beyond the edge.
     A decision applies at once. Its row keeps its place with **Undo** for six
     seconds (`U` undoes the latest), then dims until the modal closes, and the
     highlight moves to the next suggestion; `J` and `K` step between them. The
     **⋯** menu holds **Accept all**, **Decline all** and **Open Organize**, and
     the foot counts suggestions your workstreams have since outgrown ("1 out of
     date"). If your workstreams change while the modal is open, a suggestion
     that no longer applies stays where it was, dimmed and out of date, with its
     buttons off. **Close**, `Esc`, or a click outside closes the modal and
     leaves the rest waiting; deciding the last one closes it once its Undo has
     passed.
   - Drag a thread to another workstream to move it there; its child threads
     follow it. Drop on a row to place it before or after that thread, or on a
     header to place it first, including a collapsed workstream. Drop in
     **Other** to move it to No workstream. When you drop it on a group's
     header, the **Thread model** chooses one of that group's workstreams. The
     sidebar shows **Choosing a workstream in the destination group…** while it
     chooses, then saves the choice as your own (`manual` source). When a
     group's workstreams list inline under its header, the chosen workstream's
     order applies. If the call fails, returns an invalid workstream, or the
     thread or your workstreams change while it runs, the thread stays where it
     was and the sidebar shows an error.
   - Drag threads within a workstream to set manual thread order (new threads
     appear at the top of their workstream; new workstreams appear at the
     bottom).
4. **Other:** Threads in no workstream.
5. **Dormant:** Unfocused workstreams with no activity in the last `30` days and
   nothing that needs you.
6. **Recents, Snoozed, and Archived sections:**
   - **Recents** lists the most recently active threads (`1–20`, default `5`),
     newest first, including the threads Up Next lists or holds. Child threads
     list under their parent, hidden until you open them, as in Up Next and
     Pinned. When more threads follow, **Show N more** reveals the next batch of
     that size and **Show less** collapses back to the first. Recents is a
     section like **Workstreams**, under its own heading. Snoozed threads stay
     out.
   - **Snoozed** lists snoozed threads (`1–20`, default `5`) ordered by soonest
     wake time (or `On update`), with their child threads under them while
     snoozed, revealing further batches with **Show N more** and **Show less**.
   - **Archived** lists archived threads (`1–20`, default `5`) with **Show N
     more** and **Show less**, and loads older archive pages via BB's archive
     list.
   - Each section has a **⋯** menu for **Sort by** (`Recent activity`,
     `Title A–Z`, `Soonest to wake`, or `Archive date`) and **Show by
     workstream**. Grouped sections show each workstream under a header with its
     count; the header folds the group, and Archived groups start folded.

#### Row indicators and actions

Thread ages and the wake time a snooze button shows refresh once a minute, and
snoozes wake at their expiry time. An empty workstream leaves the list as soon
as its last visible thread does. Active rows use a highlighted background and
foreground text without changing title weight. When a thread opens, the sidebar
expands its collapsed workstream (and parent group, if nested) and scrolls just
far enough to show its highlighted row in that workstream (or in Snoozed or
Archived); its copies in Up Next, Pinned, and Recents don't count. A thread
hidden inside another collapsed section (such as a collapsed Workstreams
heading, Snoozed, Archived, or hidden other workstreams in Focus mode) leaves
the scroll position alone. Unread titles use medium weight.

- **Status marks:** Each row shows at most one mark before its title, in this
  order of precedence: the working spinner (customizable) while a turn runs, a
  red exclamation circle for a failed turn, a **red struck-through circle** when
  the thread is **Blocked** on something only you can do, an **amber Needs
  input** dot when the thread needs your input (a pending question or approval,
  an explicit ask, or a turn that stopped with requested work left), a grey
  spinner when the agent reported it is **Waiting** on a subagent or timer, and
  a **green Complete** dot when the latest turn finished (including turns ready
  for review). When a thread has an enabled [arrival notice](#arrival-crown) and
  no spinner, failure circle, or blocked circle, Workstreams draws a teal
  diamond mark in place of its dot and shows the arrival cue on the second line
  in Up Next. The Needs input dot is solid while the thread is unread and
  switches to a ring once read. The Complete dot appears only while the thread
  is unread. Unread threads without a dot mark use a medium-weight foreground
  title so every row's title keeps the same left edge. A failed turn keeps its
  circle until the thread runs again, so reading the row does not clear it. Rows
  in a list share one mark column, as wide as the widest mark any of them draws,
  so titles keep one left edge. A list with only dots has a narrow column, and a
  thread that has children adds its chevron without widening it. A spinner,
  failure circle, or blocked circle widens the column, and the titles slide over
  as marks come and go. The spinner shape chosen in Settings sets its own width.
- **Hover actions:** **Pin**, **Snooze** (click to snooze with your default
  preset; rest the pointer for `350 ms` to open the snooze menu, or click **Wake
  now** on a snoozed row), and **Archive**, matching the thread title bar's
  order. Enable or disable each button independently for title bars and row
  hover under **Settings → Workstreams → Threads → Action buttons**. Thread rows
  and workstream headers share one set of buttons at the row's end: they appear
  while the row is hovered, holds keyboard focus, or has a menu open, and take
  no room otherwise. Workstream headers show **New work**, **Snooze**, then
  **Focus**. A focused workstream's **Focus** mark always shows, at the trailing
  edge so revealing other actions doesn't move it. Touch screens, which can't
  hover, show only that mark; the rest live in the row's long-press menu.
  Section **⋯** menus always show, dimmed until used.
- **Row hover card:** Resting the pointer on a sidebar thread row for `450 ms`
  after pointer movement settles opens a floating detail card beside the
  sidebar, matching the pull request popover's layout. The card shows the
  thread's workstream, status, full title, project or category, age, latest
  summary or open prompt, distinct goal, snooze wake details, and linked pull
  requests. Top-level rows in **Up Next** add an **Up Next** section with a
  plain-English summary of why the thread is listed there and a **Why**
  disclosure that explains the placement rule and groups signals raising or
  lowering its rank (showing internal tier and score details only when the debug
  UI is enabled). Moving onto a row's pull request badge or hover buttons closes
  the row card so their popovers and menus appear without overlap, and clicks,
  drags, right-clicks, sidebar scrolls, and `Escape` dismiss it.
- **Right-click context menu:** Thread rows open BB's unified thread actions
  menu (the same menu as the thread header's **⋯** button), listing BB's core
  actions, other plugins' thread actions, and Workstreams' registered actions
  (**Open parent** on child threads, **Snooze**, **Move to workstream**, and
  **Inspect model traces…** while the debug UI is on). A workstream header's
  menu holds **Overview** and its hover actions: **Focus / Stop focusing**,
  **New work**, and **Snooze \<N\> threads**. On touch screens, a long press
  opens either menu.

#### Pull requests

Threads with a tracked pull request show a clickable badge containing the
status-colored branch glyph and muted pull request number (such as `#46`, plus
`+2` when the thread links two more). The badge represents the thread's most
urgent pull request: one whose review you owe comes first, in amber, then ready,
failing, running, waiting, draft, merged, and closed. Hovering or focusing the
badge opens a floating popover with the pull request's title, repository,
number, status, and check and review summary; clicking opens the pull request on
GitHub in the browser. Hovering a row floats the action buttons to the left of
the pull request badge (on the description line for multi-line rows and on the
single line for compact rows), leaving the badge in place and clickable. A
thread with no tracked pull request shows the GitHub PR Status badge there
instead, with the pull request number and failed or pending checks.

Agents are instructed to track every PR they open or work on while it is open.
Track a pull request from an agent thread with `bb workstreams pr track <url>`.
The command links the pull request to the thread and reads it with the thread’s
machine. Pass `--thread <id>` to link another thread. Pass `--role author`,
`--role review`, or `--role related` to record what the thread does with it. The
machine needs `gh` installed and logged in. Any thread can link a pull request,
whatever its workstream, and one thread can link several.

When a prompt, turn reply, or recap link mentions pull request URLs (or explicit
`owner/repo#N` or unambiguous `PR #N` references to already-tracked pull
requests), the thread's start and turn-end analysis link only the pull requests
the thread is directly working on, skipping background references, examples,
prior merged work, and pasted logs or traces. Turn-end analysis also receives
titles for linked and candidate pull requests so thread titles describe the pull
request's subject rather than its number. Workstreams also links a pull request
when the agent asks you to approve an update to it with
`RequestPullRequestApproval`. These links are best effort: they never delay the
message, and Workstreams skips any pull request the thread’s machine can’t read.

One pull request is tracked once, however many threads link it. Tracking a
linked URL from another thread adds that thread’s link and leaves the others in
place. Every tracked pull request belongs to one or more threads; unlinking the
last thread stops tracking the pull request.

Turn off **Show pull request badges in sidebar** in **Settings → Workstreams →
GitHub** to hide tracked pull request badges from sidebar thread rows; tracking,
polling, CLI commands, the thread's chips, and the Info row continue to run.

Inside a thread, Workstreams lists linked pull requests under **Pull requests**
in the thread context card beside the transcript when that card is visible, and
hides the composer strip so they do not appear twice. When the card is hidden or
unpinned (for example in a narrow pane or side panel), the pull requests appear
as a row of chips above the composer. Threads with no linked pull requests omit
both surfaces. Each entry shows the status-colored branch glyph, the title, and
the pull request number, plus an eye icon beside the number in the context card
when the thread has an active
[pull request watch](#pull-request-watches-watchpullrequest) on that pull
request. Hovering the watch icon opens a tooltip describing the watch status
(active, paused by the spend cap, or unable to refresh), watched events, expiry,
and any watch note or auto-archive rule. Hovering or focusing the rest of an
entry opens the same lightweight popover as the sidebar badge, showing the
title, repository, number, status, checks, review decision, unresolved review
threads, and any active watch summary; clicking opens the pull request on GitHub
in the browser.

A thread's Info tab lists its linked pull requests under **Pull requests**.
Hovering or focusing one shows the same popover, clicking opens it on GitHub in
the browser, and **Link pull request** links another pull request URL to the
thread. Threads with no linked pull requests omit the row.

A workstream's Overview lists each thread's pull requests by number under its
title in their status color. Hovering or focusing a number shows the same
popover, and clicking opens it on GitHub in the browser.

A connected, active machine polls pull requests with running checks or unknown
mergeability every 30 seconds, open pull requests with an active
[pull request watch](#pull-request-watches-watchpullrequest) every 60 seconds,
and other open pull requests every 5 minutes. Reads run only on the captured
machine, and only while at least one linked thread is not archived; a snoozed
thread counts. When every linked thread is archived, Workstreams stops reading
the pull request; unarchiving one starts a read at once. **Ready** means GitHub
reports `CLEAN`, after failing and running checks are ruled out; a repository
with no checks can be ready. Each read also records the author, reviews and
review requests, the latest review threads and comments, auto-merge, and
mergeability.

Merged and closed pull requests stop polling and leave the sidebar one hour
after GitHub’s merge or close time. Workstreams does not delete their last read
or thread links, so `bb workstreams pr list --include-ended`, the thread's
composer chips, and the Info row still show them. Tracking a closed pull request
again with `bb workstreams pr track` checks whether it reopened. Deleting a
thread removes its links.

```sh
bb workstreams pr track <url> [--thread <id>] [--role author|review|related] [--json]
bb workstreams pr list [--thread <id>] [--include-ended] [--limit 1..100] [--json]
bb workstreams pr unlink <url-or-id> [--thread <id>] [--json]
bb workstreams pr untrack <url-or-id> [--thread <id>] [--all] [--json]
```

`pr list --thread` lists one thread’s pull requests in the order it linked them.
`pr untrack` unlinks the pull request from the thread, like `pr unlink`; `--all`
stops tracking it for every thread. For event watches (`pr watch`, `pr watches`,
and `pr unwatch`), see
[Pull request watches](#pull-request-watches-watchpullrequest).

`bb workstreams pr review-check <session> --approval <id> [--plan] [--thread <id>]`
is the agent's last read before posting an approved review (with `--plan`, it
prints the approved GitHub API plan JSON on stdout once the check passes); see
[Pull request feedback card](#pull-request-feedback-card-addpullrequestreviewfinding-and-requestpullrequestreviewapproval).

`bb workstreams pr triage-plan <session> --approval <id> [--thread <id>]` prints
the approved GitHub reply and thread-resolution operations JSON for a confirmed
triage card without writing to GitHub; see
[Review and comment triage card](#review-and-comment-triage-card-requestreviewtriage).

### Phone Home screen

On compact viewports (when **Sidebar → Home screen → Up Next and workstreams on
phones** is enabled), Workstreams replaces BB's flat Recent list on the Home
screen with:

- The **Up Next** card at the top, with the **Pinned** card directly under it.
  Its rows use the same motion as the sidebar's Up Next rows.
- **Workstreams** sections with workstream color dots, needs-you and total
  badges, an **Expand all / Collapse all** toggle, and per-parent child thread
  fold controls. Focused workstreams (or a single active workstream) start
  expanded.
- A collapsible **Snoozed** section at the bottom.

### Stream Deck

An optional Stream Deck plugin in [stream-deck/](../stream-deck/README.md) puts
Up Next, workstream filtering and Focus, Auto-advance, snooze and archive
triage, and snoozed threads on Stream Deck keys and Stream Deck + dials. You
install it into Stream Deck 7.1 or later on the Mac that runs BB, separately
from Workstreams.

- **Up Next thread** keys each show one Up Next thread by position, drawn like
  its sidebar row with the row mark, workstream color, and title. Positions past
  **Threads shown** continue with the threads **Show N more** lists. Pressing a
  key opens its thread in BB.
- The **Next Up Next thread** key shows how many Up Next threads are unread or
  need your answer or review, and pressing it runs **Workstreams: next Up Next
  thread** in each connected BB app.
- The **Auto-advance** key mirrors the sidebar's **Auto** switch and toggles
  Auto-advance after sending across connected BB apps.
- Four coordinated **Stream Deck + dials** use the touch strip, pushable rotary
  encoders, push-and-rotate gestures, long presses, and touch-hold:
  **Workstream** (scrub workstreams to filter **Up Next**, push to toggle
  **Focus** in BB's sidebar, or tap to open its top thread), **Up Next** (scrub
  Up Next, filter, open, or quick-snooze), **Thread Triage** (snooze with your
  configured presets, toggle wake-on-events, archive idle threads with
  confirmation, or touch-hold undo), and **Snoozed** (browse snoozed threads,
  peek, or wake).

Workstreams ranks threads for the keys and **Up Next** dial using the sidebar's
rules and your **Up Next** settings, pushing updates over a live WebSocket as
state changes. They omit the thread currently open in BB so each button moves to
a different thread, while **Thread Triage** receives that open thread separately
so you can snooze or archive it directly from the deck. With BB open on several
devices, the open thread comes from the app you focused last. All Stream Deck
routes require the plugin token (`bb plugin token workstreams`), which the
plugin reads from the `bb` CLI.

### Thread view and header

- **Sticky goal header:** Displays the thread's workstream (in its deterministic
  hue) above the thread title and its concise, success-first goal below it. The
  goal describes the thread's desired outcome, independently of the latest recap
  headline, and remains visible while later turns run. Goals wrap to fit the
  pane, with ellipsis only beyond three lines; generation favors concise wording
  that fits within that space. The header reserves room for the visible lines.
  As you scroll away from the newest message, the large heading hands off to a
  minimized title in the title bar over a feathered background. When the bar is
  too narrow, the heading stays in the timeline: it keeps its expanded size
  until you have scrolled back past it, then steps down to the minimized block
  in one move, and the band dissolves into the timeline along its bottom edge so
  the messages come up through it rather than being sliced by it; the **Title
  transition** does not apply. A heading that stays in the timeline keeps its
  title and workstream name left aligned. In **Settings → Workstreams →
  Threads**, choose **Title on scroll → Float** to leave the heading over the
  thread and let the timeline move beneath its shadow, **Title transition** to
  change how the large heading hands off to the minimized one (**Fade**,
  **Scroll**, **Morph**, **Stagger**, **Flip**, **Rack focus**, or **Cascade**),
  or **Title alignment → Centered** to center the minimized title's slot in the
  bar. Those last two appear only while the title minimizes. **Scroll**,
  **Morph**, **Stagger**, **Flip**, **Rack focus** and **Cascade** time each
  line separately and shade each large line on its own instead of under one
  plate. **Scroll style** sets how your scroll carries them. **Direct** follows
  the scroll over 360 px at the 14px body size (2.5 times the title's height for
  **Scroll**). **Latch**, the default, follows the scroll for the first 48 px
  (64 px for **Rack focus**), then a spring finishes the handoff in about 0.7 s
  (0.86 s for **Rack focus**), starting at the speed you scrolled at; a slight
  scroll back, 4 px below where it caught, reverses it. Once the large heading
  has gone into the title bar, the room above the oldest message shrinks from
  the heading's height to a fixed gap. **Scroll** slides both copies past each
  other. **Morph** carries the title to the bar, shrinking it as it goes.
  **Stagger** slides each line away and the next in behind it. **Flip** turns
  each line edge-on. **Rack focus** blurs the large title out while the
  minimized one sharpens in, so one of the two is always mostly legible.
  **Cascade** lifts the letters away one by one. With **Title alignment →
  Centered**, all of them also center the minimized title and workstream name on
  the slot's middle. **Fade** keeps all title and workstream text left aligned.
  Reduced motion uses the stationary crossfade in the title bar for every
  transition, and removes the animation from the step down of a heading that
  stays in the timeline. Switching threads preserves your reading position. When
  you follow the newest message, the view stays attached to it as the heading
  loads. The minimized title uses the available title-bar width and truncates
  only when its text exceeds that space.
- **Info tab:** The **Info** tab shows the **Workstream**, the **Goal** when
  recorded, and the thread's **Pull requests** when it links any (see
  [Pull requests](#pull-requests)). Select the workstream name to open its
  **Overview**. The row also shows the thread's category when it has one. Use
  the chevron next to the workstream (or select **No workstream** when unplaced)
  to choose a workstream or switch back to **Automatic**. Child threads follow
  their parent and cannot be moved on their own.
- **Thread context card:** On desktop panes that show BB's thread context card,
  Workstreams adds the thread's assigned **Workstream** in the top row block,
  its goal (up to three lines, expanding on click when truncated) and
  **Created** and **Updated** relative timestamps directly below it (tracking
  creation and the last message or turn, with exact local times on hover), and a
  foldable **Similar threads** section below when peer threads exist. Selecting
  the workstream opens its **Overview**, and hovering reveals the **Move to**
  picker on non-fork threads. **Similar threads** lists top-level threads
  (active unsnoozed threads and recently archived threads) linked to the current
  top-level thread by summary-embedding similarity, shared linked pull requests,
  or explicit `@thread:<id>` references in either direction. Active threads lead
  the primary list alongside up to three promoted archived matches (semantic
  similarity `0.55+`, shared pull requests scoring `0.60+`, or direct `@thread:`
  mentions). The card draws archived rows in muted text to separate them from
  live threads and collapses remaining archived matches behind an expandable
  toggle. Shared pull-request and `@thread:` links show an icon beside the row
  age, hovering or focusing a row opens its thread popover with workstream,
  summary, goal, age, and link reason, and the row hover action copies
  `@thread:<id>`. Child threads omit the **Similar threads** section. Turn off
  **Workstream and similar threads** under **Settings → Workstreams → Threads →
  Context card** to hide both items.
- **Thread header actions** (each on by default under **Settings → Workstreams →
  Threads → Action buttons**):
  - **Pin:** Icon button that pins or unpins the current thread in BB, using a
    filled background while pinned.
  - **Snooze:** Split button on desktop (one-click default snooze + chevron menu
    for all presets and **Custom…**) or menu button on phones; shows **Snoozed
    \<time\>** with a **Wake now** option while snoozed. Hiding the button keeps
    the command palette's snooze and wake commands available.
  - **Archive:** Runs BB's archive flow on the current thread.
- **Workstreams actions in BB's thread menus:** On BB builds that take plugin
  thread actions, BB's unified thread menu (the thread header's **⋯** menu,
  sidebar right-click, Overview right-click, and phone Home long-press) lists
  Workstreams' **Open parent** (on child threads), **Snooze** (with your
  presets, after **Wake now** while snoozed), **Move to workstream**
  (**Automatic** or any leaf workstream), and **Inspect model traces…** (while
  the debug UI is on). Add **Snooze** or **Move to workstream** to the Quick
  Actions plugin's ring under its **Actions** settings. Snooze in BB's menus
  lists preset names without wake times and omits **Custom…**.

### Arrival crown

When a thread enters your attention from outside your active work, Workstreams
shows a single-line teal crown fused above the recap card (squaring the recap
crown's top corners) or directly above BB's follow-up composer when no recap
crown appears. The crown explains why the thread surfaced, links to any
spawning, forked, or acting thread, and provides **Skip** and **Dismiss**
buttons.

Workstreams tracks arrival triggers in precedence order so a lower trigger never
replaces an active higher one (`unseen > unsnoozed > stale-active`):

- **Unseen background threads:** Threads started outside BB's new-thread
  composer that you have not viewed yet. Workstreams marks threads you submit
  from BB's composer as user-started and never retroactively flags threads
  already read or viewed. It classifies origins from BB metadata (background
  spawns, scheduled automations, workflows, detached background agents, spawning
  threads, and forks). When BB's `automations` plugin starts a thread,
  Workstreams queries `automations_list`, `automations_overview`, and
  `automations_runs` (with a `2 s` timeout) for the automation's name, omitting
  the name when it matches the thread title. Threads started at least `6` hours
  ago whose latest turn ended at least `2` hours after creation also show when
  they were updated, and running threads append `and still running`.
- **Unsnoozed threads:** Threads that wake automatically when a snooze timer
  expires or a wake event fires, showing the snooze duration and any saved
  snooze reason. Manual **Wake now** clicks do not create an arrival crown.
- **Stale threads with new activity:** Threads you have not viewed for at least
  **Stale after (hours)** (default `24`) that finish a turn while closed. When a
  [pull request watch](#pull-request-watches-watchpullrequest) woke the turn,
  Workstreams includes the watch trigger summary.

Workstreams clears an arrival notice as soon as you send a message, submit a
Workstreams card, click **Dismiss**, or navigate away after at least `5` seconds
of visible viewing (pausing the dwell timer while the window is hidden). Leaving
in under `5` seconds keeps the notice active. Clicking **Skip** on the crown or
on an **Advance after sending** toast moves to the next Up Next thread without
clearing the notice, even after `5` seconds. Configure the master switch,
per-trigger switches, and stale threshold under **Settings → Workstreams →
Threads → Arrival notices**.

### Agent recap card (`WorkstreamsRecap`)

When **End turns with a recap** is enabled (default), agents report the outcome
of each turn using `WorkstreamsRecap`, rendered as a card above the composer:

- **States and accents:**
  - **Complete** (emerald): Shows the turn's headline, completed `latest`
    bullets (none for a short answer, whose headline states the answer),
    optional numbered **Review** steps (`1–3`) with up to `8` clickable
    **Links** (HTTPS URLs or absolute workspace/host file paths, including paths
    with spaces), optional **Next actions**, and **Archive** when the thread and
    all of its child threads, goals, and todos are finished and idle. When the
    recap supplies review steps, the card header shows **Ready for review**
    while the thread's sidebar status is **Complete**. Archiving opens the next
    Up Next thread, as archiving from anywhere does (see **Up Next**).
  - **Waiting** (violet): Appears when the agent waits on background subagents,
    a timer, or a [pull request watch](#pull-request-watches-watchpullrequest).
    Lists **Awaited agents** with live status dots (polled every `4 s`,
    including hidden worker threads) and a draining countdown bar (**Next check
    in M:SS**). When the timer expires, Workstreams prompts the agent once to
    check status and report back. If sending that prompt fails before it reaches
    BB (BB restarting, say), Workstreams sends it again after `5` seconds, then
    waits twice as long before each further try, including across plugin
    restarts; once the next try would come more than `2` minutes after the first
    failure, or BB cannot say whether a turn started, it cancels the check and
    the card shows **Check cancelled**. A check sent early because a pull
    request changed is retried for that change. Once the prompt reaches BB,
    Workstreams clears the card; if another plugin then refuses the prompt, or
    you delete it from the thread's queue, the check ends there. When the
    thread's active pull request watches cover what the recap waits on, the card
    shows those watches with **Check now** and **Cancel** buttons in place of
    the countdown, and Workstreams pauses the timer so the agent wakes only when
    a watched event occurs (see
    [Waiting recap and polling](#waiting-recap-and-polling)).
  - **Blocked** (destructive red by default, configurable in Colors): Used when
    the agent can't continue until you do something only you can do. The
    headline says what blocks it, and **To unblock** lists `1–3` steps for you.
    It can also offer **Next actions**, typically a retry (such as **Try
    again**) you click once you have cleared the blocker. Use a question card
    when the agent needs a specific choice.
- **Interactive tokens:** Workstreams renders `@thread:<id>` mentions (with
  optional `#msg=<seq>` anchors) and bare `thr_<id>` thread IDs (including
  single-token backtick spans) as status-tinted thread chips across recaps,
  enhanced responses, question cards, pull request approval and review cards,
  Todos, Usage, Activity, Overview, Queue, and Thread Info. Hovering or focusing
  a thread chip opens a popover with the thread's full title, workstream,
  status, summary, and linked pull requests. Git commit hashes (`7–40` hex
  characters with both letters and digits) and GitHub commit URLs
  (`/commit/<sha>` or `/pull/<number>/commits/<sha>`, bare or Markdown links)
  render as shortened `7`-character commit chips. Hovering or focusing a commit
  chip loads its subject, author, date, diffstat, changed files, full SHA, body
  excerpt, and parents on demand from local Git (falling back to the host's `gh`
  CLI for GitHub commit links missing locally), or shows the hash with a GitHub
  or copy hint when neither source is available. Clicking a commit chip opens
  Workstreams' Commit side-panel tab with commit details, diffs from `bb--git`,
  a Copy SHA button, and a GitHub link when `origin` points to GitHub; without a
  Git workspace (or when a linked commit is missing locally), clicking opens the
  GitHub URL or copies the full hash.
- **Next actions:** Up to `3` follow-up actions. After completed work and
  factual answers, agents surface concrete follow-ups, gaps or limits worth
  addressing, and unresolved optional improvements as self-contained actions,
  including recommendations in the reply. Agents execute authorized
  continuations and use question cards for blocking input or approval. An answer
  omits actions only when no concrete follow-up exists. **Click** an action to
  send its message immediately, **Shift-click** to insert it for editing, or
  **Option-click** (`Alt-click`) to send with **Auto** inverted for that action
  (keeping the thread open when **Auto** is on, or advancing once to Up Next
  when **Auto** is off). When the actions do not fit, **Next actions** collapses
  into a menu where a pick sends its message, holding `Shift` shows an **Edit in
  composer** hint that inserts the text, and holding `Option` (`Alt`) shows a
  **Send and stay** or **Send and advance** hint.
- **Fallback next actions:** When an agent ends a turn without calling
  `WorkstreamsRecap` or opening an interactive card while **End turns with a
  recap** is enabled, Workstreams asks turn-end analysis for up to `3` follow-up
  actions and shows them in the slim composer crown and in the Queue. On a turn
  that turn-end analysis classifies as **Complete**, the crown also offers
  **Archive** once the server confirms the thread has no outstanding work.
  Turning **End turns with a recap** off disables fallback next actions and
  turn-end **Archive** offers.
- **Dismiss and restore:** Click **Dismiss recap** (`×`) to hide the card (and
  cancel any pending waiting-recap countdown or active pull request watches);
  click the **Show recap** pill to restore it.
- **Tool loop guard:** If an active thread makes `5` identical tool calls in a
  row (the same failures, or the same arguments and the same output),
  Workstreams stops the turn to prevent an infinite retry loop.

### Enhanced responses (experiment)

**Enhanced responses** is off by default (Settings → Workstreams → Recaps). Turn
it on and choose a **Response author**. Workstreams remembers your choice and
the presenter model when you turn the setting off. Existing installations start
with **Presenter**. Both modes leave child threads and side chats alone. BB
picks up the skill and instructions the next time it configures the thread
agent.

- **Thread agent** configures the thread with the `workstreams-response` skill
  and instructions that direct the agent to emit inline Workstreams component
  fences (`ws-checks`, `ws-findings`, `ws-rows`, `ws-comparison`,
  `ws-decisions`, `ws-excerpt`, `ws-caveat`, `ws-review`, `ws-discussion`,
  `ws-list`, `ws-links`, `ws-plan`, or generic `ws` / `workstreams` JSON blocks)
  interleaved with Markdown. Workstreams validates each fence through the same
  `DocumentView` schema and renders it live inside the assistant message via
  BB's code-fence renderer (falling back to BB's code block when a fence is
  invalid or Enhanced responses is off). With **End turns with a recap** on, the
  recap tool returns guidance tailored to the reported results, review steps,
  and links, and the completed recap appears while BB streams the reply (Next
  actions wait for the turn to end). This mode makes no presenter request.
- **Presenter** uses the selected AI Gateway model after the turn. Switching
  away cancels pending compositions. You can read saved documents in either mode
  while Enhanced responses is on.

In Presenter mode:

- Agents in top-level threads write each final response as plain Markdown: the
  answer first, qualifications beside the claims they limit, exact source names,
  what was checked and where, and who acts next. The recap tool, waiting checks,
  and question cards work as before. Child threads and side chats keep their
  usual contract.
- When a turn in a visible top-level thread finishes, Workstreams reads the
  thread's events to find that turn's final assistant message by its turn and
  item ids, then composes an enhanced response for it on the analysis machine.
  Workstreams skips composition for interrupted or failed turns, waiting-check
  turns that stay waiting or return a short reply, empty turns, reply blocks,
  single fenced code blocks, short waiting replies under 800 characters, short
  directory-switch turns, bare interactive card acknowledgements under 200
  characters with no lists, headings, or tables, plugin-reload card retries
  under 800 characters, short plain replies under 450 characters with no links,
  paths, commits, mentions, code, lists, tables, or questions, and responses
  over 64,000 characters. When an agent writes context immediately before
  calling `AskUserQuestion`, `RequestPullRequestApproval`, or
  `RequestPullRequestReviewApproval` and ends with a short closing line,
  Workstreams includes that pre-tool context in the enhanced response and hides
  the duplicate prose until you click **Show agent response**. When a BB system
  continuation or another plugin's agent-only turn finishes with a substantive
  reply, Workstreams composes an enhanced response using the latest visible user
  request and preserves opening Slack or pull request trigger cards if the first
  turn had none.
- Workstreams replaces the assistant message column in place with an enhanced
  response. A top-ruled document header sits directly on BB's thread background,
  aligned with every section below. When the enhanced response includes a short
  result label (such as **Ready for review**, **Draft ready**, or **Root
  cause**, omitted when the headline stands alone), the header places it in
  tracked uppercase inline with the 2px top rule; otherwise the 2px rule spans
  the column above the headline. The right end of that top row (and the header
  of plans and block documents) shows how long ago the response finished as live
  relative time (switching to a calendar date after four weeks), with the exact
  local date and time in a tooltip on hover. A full-contrast summary follows the
  headline, with a hairline divider before any body sections. When the thread
  belongs to a workstream, the header and modules use that workstream's
  calculated OKLCH accent tint ladder (`--ws-accent` for the headline,
  `--ws-accent-muted` for inline section headings, `--ws-accent-eyebrow` for the
  eyebrow, `--ws-accent-rule` for the top rule, `--ws-accent-hairline` for the
  bottom divider, and `--ws-accent-surface` for recommended table rows). When
  BB's unread **New** divider sits immediately above the enhanced response's
  timeline row, Workstreams hides its top rule so the two lines do not stack.
  When you switch to a thread whose latest turn ends with an enhanced response,
  Workstreams scrolls the thread viewport to the top of that response (or to the
  unread **New** divider immediately above it) below any visible thread heading,
  unless you scroll first or open an explicit message link (`#msg=`). When the
  turn opened an interactive form (`AskUserQuestion`,
  `RequestPullRequestApproval`, or `RequestPullRequestReviewApproval`),
  Workstreams renders the form inline at the bottom of the enhanced response
  (and reveals both together as soon as composition finishes). A **Show agent
  response** toggle at the bottom expands BB's original Markdown underneath
  while keeping the enhanced response visible. When BB's Read aloud plugin
  (`tts`) is active, enhanced responses show a **Read aloud** button beside
  **Show agent response** (and Plans and documents show it beside **Copy**);
  clicking it speaks a spoken-prose version of the enhanced response and mounts
  Read aloud's inline player directly beneath it. Enhanced responses replace the
  assistant message column automatically as soon as composition finishes.
- When an enhanced response arrives while you’re reading the original reply, the
  original fades out before the enhanced response appears. Opening a thread with
  a stored enhanced response shows it immediately. With reduced motion, the text
  fades in place.
- When the current turn has a live enhanced response on screen (and is not in
  the **Waiting** state), the recap card switches to a slim composer crown fused
  onto the top of BB's composer box with a single internal hairline and zero
  gap. The crown holds **Next actions** buttons (click to send, `Shift+Click` to
  edit in the composer), **Archive**, and dismiss (`×`), hiding altogether when
  the turn has none of those controls. Relevant links and files from
  `recap.links` float directly above the crown so multiple resources stay open
  without collapsing Next actions. A soft upward gradient fade appears behind
  the floating links only while scrolled content sits beneath the dock and
  vanishes when scrolled flush to the bottom. Once the crown is dismissed or a
  newer turn starts, artifact links appear at the bottom of the enhanced
  response for scrollback history. Workstreams shows the full recap card on
  turns without an enhanced response and on **Waiting** turns.
- Interactive elements match the recap card: `@thread:<id>` mentions (including
  code-wrapped ones) render as status-tinted thread chips with the shared hover
  popover (also used in Activity entries and waiting-agent rows), lowercase
  commit hashes and GitHub commit links render as commit chips with the
  on-demand commit hover popover and open BB's Commit side-panel tab on click
  (or open the GitHub URL or copy the hash without a local commit), file links
  open BB's file preview (workspace-relative or host paths, with optional line
  ranges), HTTP(S) URLs open directly, and code excerpts include a Copy button.
  Open code excerpts with 14 or more lines show a 9-line faded preview, a line
  count, and a **Show all N lines** button, while **Copy** still copies the full
  code. Secondary diffs and code snippets with `collapsed: true` start folded
  behind a full-width header bar, showing `+N −N` diffstat counts for diffs or
  line counts for code, and reveal **Copy** once open. If a `prose`, `rows`, or
  `list` item mentions a file modified in a cited commit, or in the working tree
  on the thread's latest enhanced response, Workstreams adds a clickable `+N −N`
  diffstat chip right after the file link. When you click that chip, Workstreams
  reads the file's unified patch from `bb--git` and draws it inline below the
  item with syntax highlighting. Likewise, when an enhanced response cites a
  commit resolvable in local Git or through the host's `gh` CLI for a GitHub
  commit URL, Workstreams attaches a collapsed commit toggle showing the short
  SHA, subject, file count, and diffstat; expanding it reveals the commit
  details, Copy SHA, Commit tab and GitHub links, and changed files whose
  unified patches expand inline with syntax highlighting. GitHub pull request
  references use
  `[owner/repo#number](https://github.com/owner/repo/pull/number)` in composed
  output and render as status-tinted pull request chips throughout the enhanced
  response (`#number` in the thread's primary repository and `repo#number`
  across repositories). Tracked chips show status-colored icons and the shared
  hover popover, and clicking any chip opens the pull request on GitHub in the
  browser. BB's stored messages, the CLI, exports, notifications, forks, and the
  agent's own context keep the original.
- Composition runs one structured-output completion on the analysis machine
  (plus at most one retry when validation rejects the output), with a 120-second
  deadline and no headless browser. The model receives the thread's title,
  thread goal, thread digest, recent substantive user requests, earlier enhanced
  response headers, linked pull requests, workstream, checkout root when known,
  user prompt, the turn's recap card (when reported for the same turn), and the
  response, and answers with a composable enhanced response (`version: 2`,
  `kind: "brief"`), a plan, or `none`. The composer asks the model to keep
  handoffs, optional actions, and key verification results visible. It treats a
  test that fails as expected on deliberately reverted code as evidence for the
  fix. Workstreams removes repeated artifact links from the footer when the same
  destination appears in the lead, an open list, or a gallery. It restores
  missing `recap.review` or `recap.unblock` steps and puts review steps before
  collapsed discussion. Inline text fields accept only `` `code` `` and
  `[label](target)` Markdown, which Workstreams parses into typed code, file,
  and URL spans before running `validateDocument` on both the analysis machine
  and the server. The renderer draws every string as React text, and the
  validator checks every link's URL scheme and file path before Workstreams
  stores the document.
- Workstreams runs up to two compositions at a time and queues additional
  finished turns in FIFO order. Before calling the model, Workstreams writes
  each queued message to `ws_post_turn_pending` and removes it once Workstreams
  stores a document or skips the turn; if a plugin reload or worker exit
  interrupts composition, Workstreams resumes pending messages for open
  top-level threads on startup (up to three attempts per message).
- One document is stored per assistant message, so a repeated turn end, a second
  pane, a scroll, or a reload reads it without another model call. A document
  composed after a newer turn started still appears under the response it was
  composed for. Deleting a thread deletes its documents and pending queue
  entries; archiving cancels pending queue entries while keeping stored
  documents; turning the setting off hides every document until it is turned on
  again.
- When any step fails, Workstreams stores nothing and writes the reason to the
  plugin log (`bb plugin logs workstreams`); the original response stays as it
  was.
- A response that proposes a plan and asks for approval before acting is drawn
  as a **Plan**, without the document surface: its title and summary, numbered
  steps with short technical details, **Risks**, **Notes**, and **Approve**. The
  plan leaves out effort estimates and deadlines; the original response keeps
  them. Below the plan, up to four suggested replies (questions, or changes to
  the plan) span the full width. **Approve** sends `Approved.` to the thread as
  your message, and the replies disappear; clicking a reply sends its text as
  your message and hides **Approve** and the remaining replies. A plan takes one
  answer, shared by every pane, and only while it is current: once you or
  another thread sends the thread a message, its **Approve** and replies are
  gone. Waiting checks leave it open.

An enhanced response (`version: 2`, `kind: "brief"`) includes an optional
verdict (state and declarative headline), an optional plain-English context
sentence with optional orientation bullet points (`leadPoints`), optional
`artifacts` links, and 1–8 composable modules: `slack` triggering messages;
`pull_request` task-context cards; open structured `prose` sections with
optional margin headings, paragraphs, and inline bulleted or numbered lists for
proposals, explanations, and Q&A answers; labelled `rows` for compact key/value
facts; neutral bulleted or numbered `list` modules; structured `findings` with
`sections`, collapsible area `groups`, embedded proof `blocks` (code excerpts,
diffs, quotes, paragraphs, lists), multi-file `sources`, verification
provenance, and footer `appendices`; `comparison` tables with an optional
recommended row; `checks` folded when passing and expanded on failure with
per-row CI counts; numbered `review` or unblock steps; interactive `decisions`
pickers (1–3 option-based choices on completed turns with no pending interactive
form that draft the selected follow-up text into BB's composer without sending
or overwriting unrelated text); `discussion` disclosures collapsed by default,
holding prose paragraphs, aligned key/value `items`, or both; copyable `excerpt`
blocks supporting syntax-highlighted code, inline line annotations, diffs, and
quoted prose with optional source links; `caveat` modules (amber warnings for
urgent risks and quiet inline notes for minor caveats); inline verification
`images` strips served from the thread's host for files cited in the enhanced
response (clicking a thumbnail opens a pane-sized preview where clicking the
image or **Full size**, the `−`/`+` controls, `Ctrl`/`⌘`+wheel or trackpad
pinch, and `+`/`-`/`1`/`0` zoom between fit and 25%–400% with drag-to-pan); and
extra `links` strips. When a thread starts from a Slack mention or DM,
Workstreams extracts the triggering messages from the first prompt, orders them
chronologically, strips inter-message `---` separators, and prepends a `slack`
module to the first enhanced response. Each message renders with a
rounded-square initials avatar, an `APP` badge for bots, `@mention` and
`#channel` highlights, inline code, blockquotes, and **Open in Slack** links.
Threads that include the parent message show a reply-count divider before the
replies and keep the first reply separate from the parent, while consecutive
same-day messages from the same sender group beneath one header. When a thread's
first prompt supplies one or more GitHub pull requests as task context,
Workstreams resolves their metadata through `gh` (falling back to tracked
snapshots or structured prompt details) and prepends up to three `pull_request`
cards to the first enhanced response (after any `slack` trigger). Each card
collapses and expands from its header bar, where a collapsed card shows the
repository, `#number`, state pill, title, and **Open on GitHub** link; setting
`collapsed: true` starts the card collapsed by default. Expanded cards also show
diffstat, author and branch flow, labels, and a collapsible Markdown
description. Unlike attached pull requests in the composer strip and sidebar,
these cards capture only the pull requests given as opening task context and do
not appear on follow-up turns. On pull request reviews, enhanced responses
orient and walk through what the pull request changes before listing review
findings. The renderer also supports approval `plan` documents. The validator
rejects unknown fields, unsafe URL schemes, directory paths, HTML in text,
oversized fields, and enhanced responses over 28,000 characters or 8 modules,
pointing to the field at fault. The composing model must be an AI Gateway model
(a Pi `vercel-ai-gateway/…` pick) that supports structured JSON Schema outputs.

### Structured question card (`AskUserQuestion`)

When an agent needs a structured decision (and the active provider does not
supply its own native question tool), `AskUserQuestion` opens a durable form
without locking BB's composer. Nothing pops up mid-turn; after the turn ends,
Workstreams shows a **Preparing response and questions…** bar with a **Show
now** button while the enhanced response composes, then renders the form inline
at the bottom of the response (or inline at the end of the timeline when
Enhanced responses are off, skipped, or fail). Submitting sends your answer as
the next message in the thread, and typing your own reply directly in the
composer supersedes the form:

- Supports `1–4` questions in tabs, each with up to `4` single-select or
  multi-select options (concise labels, optional short descriptions, number-key
  shortcuts, and optional Markdown previews) plus an **Other…** freeform input.
  `@thread:<id>` mentions (with optional `#msg=<seq>` anchors) and bare
  `thr_<id>` thread IDs (bare or wrapped in single backticks) render as
  status-tinted thread chips with the hover popover across question prompts,
  details outside fenced code blocks, Markdown artifacts, option labels and
  descriptions, and expanded question history cards. Clicking a thread chip
  inside an option opens that thread without selecting the option, while
  collapsed history summaries and tab tooltips show the referenced thread's
  title.
- A question can hold up to `4` artifacts: the exact content it asks you to
  approve or review, such as an issue title and body, a review comment, or a
  patch. The card shows one artifact at a time between the question and its
  options, without selecting anything; with several, the arrows beside its title
  (or the left and right arrow keys) move between them. Markdown renders as in
  chat, diffs in BB's diff viewer (one per file), code with syntax highlighting,
  and plain text as written. You can edit Markdown, code, and plain-text
  artifacts inline via **Preview / Edit** (or by clicking the preview text),
  inspect **Your edits** as a diff, press `Escape` to return to **Preview**, or
  click **Reset** to restore the original. Workstreams sends any edited artifact
  text verbatim with your answer and shows a **Final / Your edits** toggle in
  the expanded question history card. A long artifact scrolls in place, and the
  panel shrinks on a short card so the options stay in view. On a BB without the
  diff or code viewer, those show as plain text.
- Freeform answers support pasted images and project file attachments. `Enter`
  advances to the next question or submits the final answer; `Shift+Enter`
  inserts a newline. On a compact viewport with a coarse pointer, `Enter`
  inserts a newline. Answers remain while the viewport or pointer mode changes.
  Switching between questions or options keeps the text you have typed.
- Draft answers save automatically to `sessionStorage` (`250 ms` debounce) and
  recover across page reloads or interrupted turns.
- A question outlives its turn when the turn is interrupted, so you can still
  answer it inline until a newer turn or message (a reply of your own, an
  inter-thread message, a later turn's recap, or a new question) supersedes it
  and closes the form.
- **Dismiss** hides the form while leaving the question open so you can bring it
  back with **Show question**. Sending your own message in the composer
  supersedes the open question.
- Submitted questions remain inline as read-only cards, collapsed by default to
  a compact summary of each question and answer. Expand a card to see the
  original question text, details, artifacts, all options and previews, selected
  answers, free text, notes, and downloadable image or file attachments. They
  use the same display after an interruption, recovery, or page reload, without
  an extra raw JSON answer. Older answers retain the information saved with
  them; exact selections are marked when the structured submission is available.
  Cards expand and collapse with a short animation, unless reduced motion is
  enabled. Expanding at the bottom keeps the card's top in place and detaches
  the thread from the bottom. A question superseded by a newer turn or message
  shows its original content with a superseded notice.

### Pull request review card (`RequestPullRequestApproval`)

Before opening a GitHub pull request (ready or draft) or updating an existing
pull request's title or description, agents call `RequestPullRequestApproval`.
Workstreams registers this tool for every non-worker, non-side-chat thread
across all providers, including providers that supply their own question tool.

The tool renders a dedicated pull request review form inline at the bottom of
the enhanced response (or inline at the end of the timeline when none is
produced, and inside the Workstreams page queue) using the same unlocked
composer, composing-placeholder, recovery, and supersession lifecycle as
`AskUserQuestion`:

- The card leads with the action being approved (**New pull request**, **New
  draft pull request**, **Update pull request #N**, or **Review N pull
  requests**), an **Expand** button that opens the review in a full-height
  dialog without losing edits, the pull request title (`256`-character GitHub
  limit), destination repository, `head into base` branch routing, a GitHub
  **Compare** link for new PRs (or `#N` link for updates), and the rendered
  GitHub-flavored Markdown description.
- Multi-PR stacks (`2–8` pull requests) show a base-to-tip stack rail with
  reviewed counts (`1 of 2 reviewed`), arrow-key navigation, a broken-chain
  warning if a base branch does not match the previous PR's head, and a **Next:
  PR K of N** primary button until you have opened every PR (alongside an
  **Approve all N** shortcut on desktop). Narrow viewports show a compact dot
  stepper.
- For an update, Workstreams reads the current title, body, and draft flag from
  its tracked PR store (or a bounded `gh` read) and opens the card on a
  **Changes** diff view showing title, state, and description differences
  against GitHub.
- Workstreams reads `base..head` commits, three-dot diffstat (`filesChanged`,
  `+additions`, `−deletions`), changed files, and local push status from the
  thread's checkout when the agent omits them (or displays values passed by the
  agent). The card displays a compact diffstat summary (plus **Not pushed** when
  `origin/<head>` does not match `head`) and a **Commits & files** panel view.
- Click the title (or its edit icon) to edit it inline, flip the description
  between **Preview**, **Edit**, and **Your edits** (once modified) to inspect
  your diff against the agent's proposal, or switch between **Ready** and
  **Draft** before approving. **Reset edits** restores the agent's original text
  and draft flag for the active pull request.
- **Approve PR** (or **Approve PR with edits**, **Approve draft PR**, **Approve
  update**, or **Approve N PRs**, also triggered with `Cmd/Ctrl+Enter`) returns
  your approval together with the exact final title, body, draft flag,
  repository, and branches, so the agent publishes directly without asking a
  second time.
- **Request changes** opens an inline feedback field (with pasted images, file
  attachments, and a **PR K** / **Whole stack** scope switch on stacks) and
  sends revision instructions back to the agent without publishing.
- **Dismiss** hides the form without approving and leaves a **Show PR approval**
  button at the bottom edge of the thread.
- Completed reviews appear inline in the timeline as neutral collapsible cards
  showing the outcome (**Approved**, **Approved with edits**, **Changes
  requested**, **Dismissed**, or **Superseded**), final PR details, original
  title and a **Show edits** diff toggle when edited, and any requested changes.

### Pull request feedback card (`AddPullRequestReviewFinding` and `RequestPullRequestReviewApproval`)

When finishing a fresh review of an open pull request on a non-archived
repository, agents open the pull request review card by default (unless you ask
for a brief only). They stream candidate findings into Workstreams with
`AddPullRequestReviewFinding` and finalize the review with
`RequestPullRequestReviewApproval`. Nothing posts to GitHub until you approve,
and you can dismiss the card or reply in chat without posting. If a chat message
closes an unsubmitted card on the same commit, reopening it with the previous
session ID keeps your recorded decisions. When you already submitted a review on
the pull request, the card shows a **Re-review** heading and links to your prior
review. It warns when you already reviewed the current commit, and agents skip
opening a fresh review card when an existing approval covers the latest commits
with no new issues. Workstreams registers both tools for every non-worker,
non-side-chat thread across all providers.

Workstreams renders the collapsed review summary card at the end of the timeline
as soon as the first finding streams in or `RequestPullRequestReviewApproval`
runs, without waiting for the turn to end or for an enhanced response to
compose, while leaving BB's composer unlocked. Once an enhanced response
finishes composing, Workstreams embeds the collapsed card at the bottom of that
response unless you are focused in the card or have the review modal open:

- The collapsed card shows the pull request link, live status (when tracked in
  Workstreams), reviewed commit SHA (or moved-head notice), pull request title,
  branch flow and diffstat, disposition breakdown, and decision progress dots.
  Click **Review findings** (or **Continue review** / **Review & submit**), or
  click any progress dot or the **Submit review** check, to open the review
  modal at that step; **Dismiss** hides the card and leaves a **Show PR review**
  button at the bottom edge of the thread.
- The expanded review modal (`84rem` wide) keeps the current pull request
  context pinned across the top bar on every step, lists findings grouped by
  disposition in a left sidebar on wide screens (or a compact progress rail and
  **All findings** toggle on narrower viewports), and preserves your position
  and edits across streaming updates, close/reopen cycles, and discussion
  rounds.
- Each finding displays orientation (file and GitHub blob links), a numbered
  trace of what happens, an assessment (disposition, origin, verification
  evidence, and fix), and the draft GitHub comment. At `44rem` and wider, the
  finding splits into two columns with sticky code on the left and explanation
  and comment on the right; narrower viewports stack them.
- Before adding a finding or opening the card, Workstreams checks the live pull
  request head on GitHub and every comment target against the diff in the
  thread's checkout. When a multi-line range spills past a hunk edge by up to
  three lines and has no `suggestion` block, Workstreams trims the range to the
  overlapping hunk lines automatically. Workstreams rejects stale heads,
  out-of-diff single lines, cross-hunk ranges, suggestion ranges outside the
  hunk, and file targets on unchanged files with the valid hunk ranges so the
  agent fixes them before you start reviewing.
- Workstreams loads the diff hunk, bounded file contents, commentable diff
  lines, and moved-head shifts from the thread's checkout. Existing GitHub
  review comments on the same file appear below the code viewer so you do not
  post duplicates.
- Hovering or focusing a trace step highlights its line in the **File** viewer
  and loads cross-file references on demand.
- Edit any comment in **Preview** or **Markdown**, inspect diffs against the
  agent's draft (**Your edits**) or its previous revision (**Show changes**),
  switch targets between **Line**, **File**, and **Review body**, step anchor
  lines across commentable diff lines (`[` and `]`, plus `Shift` for ranges), or
  insert a GitHub `suggestion` block with **Suggest change** rendered live as a
  diff.
- Press `D` (or click **Discuss**) to ask a question or request a rewrite scoped
  to one finding or all undecided findings. When you send notes, Workstreams
  returns them to the agent without discarding your other decisions; the agent
  replies in-card and updates only the changed findings.
- On the **Submit review** step, choose **Comment**, **Request changes**,
  **Approve**, or **Save as pending**, edit the opening summary, and inspect
  every approved comment. Workstreams enables submitting **Request changes**
  once an independent verifier checks every approved blocking finding
  (`confirmed` or `partly_confirmed`, not `refuted`), and lists partly confirmed
  findings with a reminder to inspect their caveats. After you confirm, the
  modal closes right away and Workstreams shows a five-second countdown toast
  with an **Undo** button before sending the GitHub review payloads to the agent
  (clicking **Undo** cancels submission and reopens the modal while the thread
  is open).
- GitHub allows one pending review per reviewer, so when you already have one on
  the pull request, the approved comments join it. The **Submit review** step
  shows that review's summary, which the submitted review keeps with yours added
  after it, and lists its draft comments. Submitting with any event but **Save
  as pending** publishes those drafts too, and the submit button includes them
  in its count. When the pending review already holds an approved comment (same
  file, lines, and wording), the card labels it **Already in your pending
  review** and Workstreams leaves it out of the GitHub payloads. The card also
  flags a skipped finding whose comment is already a draft, since submitting
  still publishes that draft. When the card cannot read the whole pending review
  (for example, one with more than `100` drafts), it does not submit; submit or
  discard the pending review on GitHub first.
- Right before posting, the agent runs `bb workstreams pr review-check --plan`
  (redirected to a temporary file), which verifies the approval and exports the
  approved GitHub API plan on stdout. The check stops the post when the card was
  approved again since the agent's plan, the card could not read GitHub when it
  opened, `gh` is signed in to a different GitHub account than the card read as,
  the pull request's head moved, or your pending review's summary or drafts
  changed on GitHub since the card read them.
- The GitHub payloads include the host from the pull request URL the agent
  passed, and the agent runs every call against it, so reviews of GitHub
  Enterprise pull requests post there.
- When GitHub rejects part of the review, the agent reopens the card.
  Workstreams first reads the pull request's reviews on GitHub and leaves out of
  the new payloads every comment the failed attempt already added to the pending
  review. Workstreams refuses to reopen the card, and returns an error to the
  agent, when it cannot read GitHub or your latest submitted review is not the
  one GitHub showed when the card opened, which may mean the failed attempt
  published after all.
- Completed rounds and submitted reviews appear inline in the timeline as
  collapsible cards showing the review event, summary, posted comments (with
  **Show edits** when modified), skipped findings, and discussion notes.

### Review and comment triage card (`RequestReviewTriage`)

When an agent triages incoming pull request review comments or local audit
findings item by item, it calls `RequestReviewTriage`. The card supports both
pre-fix triage (deciding which items to fix, reply to, defer, skip, or discuss)
and post-fix reply and thread-resolution approval.

- Each item displays its title, severity, recommendation, optional file/diff
  viewer (read from PR commits when `pullRequest.headSha` is present, or from
  the live workspace checkout otherwise), optional incoming comment with prior
  thread replies, assessment, and (for pull request sessions) an editable
  Markdown reply with a **Resolve review thread after posting** toggle when
  `source.threadId` is present.
- Reopening the same `session` after a **Discuss** round or after pushing fixes
  preserves every unchanged decision while resetting only revised items.
- When you confirm decisions that include GitHub replies, the modal closes right
  away and Workstreams shows a five-second countdown toast with an **Undo**
  button before delivering a compact decision summary and an approval token
  (clicking **Undo** cancels confirmation and reopens the modal while the thread
  is open). The agent exports the ordered `gh api --hostname <host>` operations
  (`addPullRequestReviewThreadReply`, `resolveReviewThread`, or REST comment
  replies) with `bb workstreams pr triage-plan <session> --approval <id>`.
  Completed sessions appear in the timeline as collapsible
  `workstreams/review-triage` receipts with **Show edits** diffs.

### Pull request watches (`WatchPullRequest`)

When **Watch opened and reviewed pull requests** is on in **Pull requests**
settings (the default), Workstreams injects instructions telling the agent to
subscribe with `WatchPullRequest` for open pull requests the agent creates,
contributes to (pushes, rebases, CI fixes or reruns, review fixes, PR edits, or
merge coordination), or submits a review on. Each watch keeps running while the
pull request is open until cancelled, expired, or merged or closed, so the agent
does not re-arm it after each wake (diagnosing CI failures, handling feedback,
verifying fixes, resolving addressed threads, or re-reviewing as needed). The
instructions tell the agent to leave unrelated pull requests it only read or
cited unwatched unless you ask, offering to watch an external blocking pull
request in **Next** when needed. Turn that setting off to keep
`WatchPullRequest` available only when you ask. Workstreams registers
`WatchPullRequest` on every non-worker, non-side-chat thread across all
providers, polls GitHub on the server through the thread's connected, active
machine, and wakes the agent whenever a watched event matches so the agent does
not wake on a timer to poll. The agent reports a **Waiting** recap when it will
resume work on the watched pull request, or **Complete** when the user's request
is finished and the watch monitors for later updates.

#### Tool and CLI

`WatchPullRequest` accepts `action` (`"watch"` by default, `"list"`, or
`"cancel"`):

- `watch` takes `events` (at least one event name), optional `urls` (`1–10` open
  pull request URLs), optional `note` (up to `160` characters describing what to
  do on wake), optional `timeoutMinutes` (`5–10080`, default `10080` minutes or
  `7` days), optional `archiveOnTimeout` (default `false`), and optional
  `archiveOnClose` (default `false`). When `archiveOnTimeout` is `true` and a
  watch expires, Workstreams archives the thread once no active watches remain
  on it and every watch expiring in that sweep had `archiveOnTimeout` set. When
  `archiveOnClose` is `true` and the watched pull request merges or closes
  without firing a watched event (for example when `state_changed` is omitted),
  Workstreams archives the thread once no active watches remain on it. Both
  archive paths skip threads that are busy or awaiting user input, and each
  records a **Thread archived** entry in Activity with **Undo** to unarchive the
  thread. If any active watch on the thread does not have `archiveOnTimeout`
  set, expiring another watch does not archive the thread. Omitting `urls`
  watches every open pull request already linked to the current thread.
  Workstreams tracks and links any unlinked URL, always refreshes already-linked
  pull requests before capturing a baseline after reads finish, and rejects
  archived threads or merged or closed pull requests.
- `list` returns the current thread's active watches.
- `cancel` cancels one active watch on the current thread by `watchId`, or every
  active watch on that thread when `watchId` is omitted.

The CLI manages watches for the current thread, or for another thread with
`--thread <id>`:

```sh
bb workstreams pr watch <url> --on <events> [--note <text>] [--timeout 5..10080] [--archive-on-timeout] [--archive-on-close] [--thread <id>] [--json]
bb workstreams pr watches [--check-now <watch-id>] [--thread <id>] [--json]
bb workstreams pr unwatch <watch-id|all> [--thread <id>] [--json]
```

`pr watch` takes one pull request URL and comma-separated events in `--on`, with
the same `--note`, `--timeout`, `--archive-on-timeout`, and `--archive-on-close`
options. `pr watches` lists that thread's active watches; passing
`--check-now <watch-id>` refreshes that watch's pull request and evaluates it
before listing. `pr unwatch` cancels one watch by ID, or `all` active watches on
that thread.

Watches belong to one thread. `WatchPullRequest` acts only on its calling
thread, and `pr watches --check-now` and `pr unwatch` act only on active watches
for the target thread. Watching several URLs creates one watch per pull request;
when one watch wakes the thread, the thread's other watches keep running. A
thread has at most one active watch per pull request: watching a pull request
the thread already watches updates that watch's events, note, deadline,
`archiveOnTimeout`, and `archiveOnClose` settings without resetting its
baseline, so changes since the first call still match. If that watch already
matched and holds its wake during a spend pause, Workstreams leaves it
unchanged.

#### Events, defaults, and deadline

| Event                | Triggers when                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks_settled`     | GitHub reports at least one check, none running, and either checks were running on the current head commit or a check started and finished between polls.                                                                                                                                                                                                                                    |
| `checks_failed`      | GitHub reports new failed check runs (keyed by check name and completion time or URL).                                                                                                                                                                                                                                                                                                       |
| `checks_passed`      | GitHub reports at least one check and all checks passing after an earlier read on the current head commit showed running or failing checks.                                                                                                                                                                                                                                                  |
| `merge_conflicts`    | GitHub reports a conflict (`CONFLICTING` or `DIRTY`) after a known non-conflicting merge state; Workstreams ignores `UNKNOWN` and `BEHIND`.                                                                                                                                                                                                                                                  |
| `conflicts_resolved` | GitHub reports a known non-conflicting merge state after a conflict; Workstreams ignores `UNKNOWN`.                                                                                                                                                                                                                                                                                          |
| `new_commits`        | GitHub reports a new head commit SHA or a higher commit count.                                                                                                                                                                                                                                                                                                                               |
| `review_submitted`   | Another user or bot submits a new review of any verdict, including one that only comments, or an existing review's state, timestamp, or commit changes; Workstreams ignores reviews authored by the machine's signed-in GitHub user so inline replies do not wake the thread.                                                                                                                |
| `review_requested`   | GitHub adds a new requested reviewer.                                                                                                                                                                                                                                                                                                                                                        |
| `new_comments`       | Another user or bot posts new pull request comments or review-thread comments; Workstreams ignores comments authored by the machine's signed-in GitHub user.                                                                                                                                                                                                                                 |
| `re_review_needed`   | While the pull request is open, GitHub reports new commits or a review request for the machine's signed-in user, another human user comments (ignoring bot accounts), or Workstreams detects that the pull request needs re-review. Merged or closed pull requests never match `re_review_needed`, so `APPROVE` watches archive idle threads on merge or close when `archiveOnClose` is set. |
| `ready_to_merge`     | The pull request's status changes to `ready`.                                                                                                                                                                                                                                                                                                                                                |
| `state_changed`      | The pull request merges, closes, or switches between draft and ready for review.                                                                                                                                                                                                                                                                                                             |
| `any_change`         | Any event above occurs.                                                                                                                                                                                                                                                                                                                                                                      |

Check events (`checks_settled`, `checks_failed`, and `checks_passed`) inspect
check run data exclusively; Workstreams ignores derived pull request status and
empty check lists, and resets prior running and failed check tracking whenever
the head commit SHA changes. For merge conflicts, Workstreams keeps the previous
known merge state in the baseline across `UNKNOWN` snapshots. Each watch
compares new GitHub snapshots against its baseline and advances that baseline on
unmatched snapshots, so only changes after the watch starts trigger a wake. At
the deadline, Workstreams marks unmatched watches expired. When the last watch
expires, Workstreams schedules the Waiting recap's next check.

When GitHub returns a pull request without some of its details (reviews, review
requests, comments, or review threads), for example after a partial GraphQL
error, Workstreams compares only the details it received. The baseline keeps its
earlier values for the rest, so a partial read is not mistaken for reviews or
comments being removed and added again. A watch that starts while a detail is
unavailable learns it from the first read that returns it, without waking the
thread.

#### Waiting recap and polling

Watches stand in for a Waiting recap's status check only when they cover what
the recap waits on. The recap waits on the pull requests its headline names by
URL or `#N`; with none named, on the thread's open linked pull requests when the
headline is about pull request activity (CI, checks, reviews, commits, comments,
or merging). The watches cover the recap when it waits on at least one pull
request, every one of them has an active watch, the headline names no pull
request Workstreams does not track, and the recap does not wait on agents.
Linking or unlinking a pull request re-checks the cover. A recap that waits on
agents, or on something no watch reports (such as a benchmark), keeps its status
check while watches run.

While watches cover the recap, its **Waiting** card (above the composer in Full
or Compact layout, and in the Workstreams page queue) replaces the **Next check
in M:SS** countdown with the watched pull requests; otherwise the card shows the
watched pull requests above the countdown. Each row links to the pull request
(`owner/repo#N`), lists the events it is watching for and any watch note, shows
**Waiting for spend cap** when a pause threshold defers its wake and **Couldn’t
read this pull request** with GitHub's error when its latest read failed, and
provides **Check now** (refreshes the pull request immediately and shows **Still
watching** briefly if nothing matched) and **Cancel**. Clicking **Cancel** on
the thread's last active watch in the UI also cancels the current Waiting
recap's status check when the watches covered it; if the last watch ends through
expiry, the tool, or the CLI, the card switches back to its countdown.

An active unmatched watch tightens polling on its open pull request from `5`
minutes to `60` seconds while keeping the `30`-second interval when checks are
running or mergeability is unknown. While watches cover the current Waiting
recap, or for up to `5` minutes after any of the thread's watches triggers for
it (that wake will start the agent's next turn), Workstreams pauses that recap's
status-check timer and pull-request watchdog so Workstreams does not wake the
agent to poll. If the server crashes or restarts between marking a watch
triggered and delivering the wake, the Waiting recap's timer recovers after that
`5`-minute window. When reads of a watched pull request have failed for `10`
minutes, the watch stops covering the recap and the status check runs.

Without a covering watch, a Waiting recap that waits on pull requests is
re-checked whenever a read changes one of them in a way that matters: its
status, a read failure, or which checks are failing or running. Workstreams
wakes the agent when a check fails, the pull request merges or closes, or its
checks finish, and leaves it asleep while checks run, including on a draft pull
request. Changes to other pull requests do not wake it early, and neither do
changes to a pull request the thread watches: its watch wakes the thread for the
events it names.

#### Cap deferral and lifecycle

When a watch matches, Workstreams checks the usage gate (`pr-watch`, shown as
**Pull request watch** in **Usage** with no reported cost) before sending an
agent-only wake message (queued if the thread is active) with the matched event
details and the watch note. If a spend or request pause threshold is active,
Workstreams saves the matched wake without marking the watch triggered or
counting a failed attempt, and stops the `60`-second poll override for that
watch. When the pause ends, Workstreams sends the original match once, even if
the deadline passed, the pull request changed again, or the plugin restarted.
Cancelling the watch discards its pending wake.

Once admitted, Workstreams atomically claims the pending wake and advances the
watch's baseline to the matched snapshot before calling BB to send the message,
preventing duplicate wakes across overlapping polls, manual checks, or restarts.
On an open pull request before the deadline, the watch keeps running (`active`);
on a merged or closed pull request, or when a spend-cap-deferred wake is
delivered after the deadline, Workstreams marks the watch `triggered`. If the
send fails, Workstreams marks the watch `failed`, logs the failure, and records
a failed usage entry without replaying it; the thread's Waiting recap keeps its
status check. A wake sent while the thread is running waits in BB's queue; if
your own message reaches the thread first, Workstreams cancels that queued wake
when BB delivers it so it does not collide with your message, while active
watches keep running for later events until they expire, the pull request merges
or closes, or you or the agent cancel them explicitly (through **Cancel**,
`WatchPullRequest`, or `bb workstreams pr unwatch`). Workstreams cancels active
watches automatically when you dismiss the Waiting recap or the Waiting turn
ends interrupted or failed, when you archive or delete the thread, when a
command unlinks or untracks the pull request from that thread, or when the pull
request merges or closes without matching the watched events. Cancelling a
thread's watches also aborts any watch creation still in flight for that thread.
Workstreams stores watches in SQLite across plugin restarts: on startup, it
cancels watches whose thread link is gone, evaluates stored snapshots and
deferred wakes, and prunes ended watches older than `30` days.

### Todos (`WorkstreamsTodo`, experimental)

Todos is an experimental feature, off by default. Turn on **Todos** under
**Settings → Workstreams → Advanced → Experimental** to show the todo UI,
include todos in Up Next, and enable the `WorkstreamsTodo` tool (for new
sessions) and `bb workstreams todo` CLI. Turning the setting off hides todo UI
and disables the tool and CLI without deleting stored todos.

When enabled, todos are personal or agent-captured action items that feed
directly into Up Next alongside threads in the sidebar, phone Home, and the
**Priority** debug view.

- Each todo has a priority (`critical`, `normal`, or `low`), plus optional
  notes, an HTTP(S) URL, a workstream, a linked BB thread, and a due date. Up
  Next reserves slots for critical, overdue, and due-soon (within 24 hours)
  todos so thread churn does not push them behind **Show more**, and shows
  critical or overdue todos even when focus is active on another workstream.
  Normal todos escalate after 24 hours unless completed or snoozed, while
  low-priority todos wait in the backlog unless due or Up Next has spare slots.
- Add a todo from the **+** button in the Up Next header, from the **Todos** tab
  on the Workstreams page (`/plugins/workstreams/home/todos`), from the
  `bb workstreams todo` CLI, or from any top-level thread via the
  `WorkstreamsTodo` agent tool.
- Clicking a todo in Up Next opens its linked thread when one is set, opens its
  URL directly when it has a link, or opens the todo in the **Todos** tab when
  it is plain text. Row actions mark a todo done (with Undo), snooze it with
  Workstreams' snooze presets, or start a new BB thread pre-filled with the
  todo's title, link, and notes.

### Workstreams page (`/plugins/workstreams/home`)

Open **Workstreams** in the main navigation panel. The page is a queue that
shows one thing at a time that needs you: Up Next's threads in the sidebar's
order, then the threads that are still waiting, then the organizer's
suggestions. A waiting thread's card carries its status-check countdown, which
the sidebar's Up Next never shows. The order holds while the page is open. The
next items wait as a stack of cards behind the current one, the next two peeking
out above it. Acting on an item, or skipping it, tucks its card under: it drops
clear of the stack, slips behind it, and rises to the back while the others move
up a place; going back reverses the path. A card too tall to fit behind the next
one fades away on its way. A moving card follows a sideways loop and banks
slightly. Presses are taken one card at a time, at least 120 ms apart and only
when the previous card clears; a press that arrives while one waits is dropped,
and a press the other way is always taken. Holding `↓` moves cards on, and
holding `↑` brings them back. Repeats start after 250 ms and run every 25 ms,
and a held key starts at about 6 cards a second and, once it has been held for
1.2 s, tightens to about 9, so a short hold stays readable and a long one covers
ground; presses made one at a time are held only to the card clearing. As a hold
continues, the springs stiffen and clearing loosens while cards stay whole;
letting go rests on a whole card. When a card comes back from behind the stack
it regains its colour, and the card it is about to cover dims its content and
shrinks to the size it will have under it, keeping its frame and background.
Under reduced motion the new item only fades in. To look ahead or back without
acting, use the footer's arrows, which also show where you are ("2 of 9"), or
press `↓`, `→` or `J` for the next item and `↑`, `←` or `K` for the previous
one. The card stack's top edge sits about a quarter of the way down the page,
and the heading sits in a fixed place just above the stack. The replies and
actions follow the card and the page grows downward, so opening Reply, holding
`Shift`, or a receipt appearing above never moves anything. The stack keeps that
place from item to item and follows the window as you resize it; it only glides
down when the next item's heading wraps to more lines. The new heading fades in
place; the receipt line crossfades to the next one with a small drift. Under
reduced motion the card only fades in and the heading changes in place.

Question cards on this page use the same form as the thread: choose options,
review previews, add notes, answer in your own words, or attach files and
images, then submit or dismiss. Draft answers follow you between the page and
the thread. Submission resumes an active question tool; an interrupted question
sends its recovered answer to the thread. Question footers run edge to edge
inside the card, with **Dismiss** aligned to the question text and **Submit** on
the opposite side.

Waiting recaps show their status-check countdown, or their active pull request
watches with **Check now** and **Cancel** (cancelling the last watch in the UI
also cancels the waiting check). **Dismiss recap** (`D`) cancels the status
check and any active pull request watches and removes the item from the queue;
**Undo** restores the recap with its check and watches still cancelled. Review
and complete recaps keep their links and Next actions, and suggestions offer
**Accept** and **Decline**.

Each thread shows its workstream (click it to open **Organize**) and title above
its latest recap card. Under the card:

- **Next actions:** the agent's proposed next messages, in full. Click one or
  press `1`–`3` to send it; hold `Shift` while clicking or pressing the number
  to edit it in the composer first. A hint saying so fades in while the pointer
  is over the actions, an action has keyboard focus, or `Shift` is held.
- **Reply** (`R`) opens a composer in place of the Next actions: `Enter` sends,
  `Shift+Enter` adds a line, `Esc` goes back.
- **Snooze…** (`S`) opens the snooze presets at the button; press `1`–`6` to
  choose one, or **Custom…**.
- **Archive** (`E`) and **Open** (`O`). On a complete recap with no Next
  actions, Archive comes first.

The row of actions is centered in the column.

A suggestion shows the workstreams its threads would move to (new ones marked),
with **Accept and move N threads** (`1`) and **Decline** (`2`).

Actions leave a receipt above the next item. Archive, snooze, recap dismissal,
and suggestion decisions offer **Undo** (`U`). A sent message waits `5` seconds
behind its receipt before it goes out, so Undo can keep it from sending.
Question answers apply immediately and cannot be undone. **Dismiss** on a
question hides its card, ends the agent's wait, and leaves the question open in
its thread, where **Show question** brings it back. While a question is open,
its form replaces the Next actions and the **Reply** action. The queue arrows
stay below the scrollable cards, including long questions. When Up Next is
clear, the page says so and offers to go through the earlier open threads, which
include threads still waiting on something else.

A top tab bar switches directly between **Queue** and the other views:

- **Activity:** Day-grouped log of automatic and outside changes. Each entry
  says what changed, who made the change (**You**, **Workstreams**, or **Outside
  Workstreams**), and how it stands (**Applied**, **Partially applied**,
  **Failed**, **Undone**, or **Declined**). Filter by workstream, by action, or
  with **Outside changes**. The actions are:
  - **Thread started:** a thread started from New thread, in the workstream
    Workstreams chose for it.
  - **Thread moved:** one or more threads moved to another workstream, by you,
    by Workstreams, or outside Workstreams.
  - **Thread archived:** Workstreams archived an idle thread after its pull
    request watch ended on close or timeout.
  - **Title updated:** a thread was given its title, from its opening request or
    after a turn.
  - **Workstream created**, **Workstream renamed**, and **Workstream removed:**
    a workstream was added to the sidebar, renamed, or left it. A workstream
    Workstreams found is removed when nothing uses it; its threads are not
    deleted.
  - **Categories updated:** a workstream's categories changed; no thread changed
    workstream.
  - **Suggestion accepted:** you accepted an organizing suggestion, which
    changed your workstreams and groups or moved a thread.
  - **Change undone:** a previous change was reversed.

  Hover or focus any reversible entry and click **Undo** to revert its effect
  when current BB state still matches.

- **Organize:** The organizer's status with **Suggest now** (**Try again** after
  a failure) and, when more than one suggestion can apply, **Accept all N**. Its
  **⋯** menu holds **Rebuild** and **Preview automatic moves…**. Below that come
  every suggestion waiting for a decision (**Threads move**, which also lists
  threads with no workstream, each with a workstream picker; **Workstreams
  change**, where no threads move; and the collapsed **N out of date**), and
  every workstream and group, with **New workstream…**. Click a workstream to
  edit its name, group, project, description, and aliases, or choose **Add
  workstream…** or **Merge into…**. **Preview automatic moves…** shows where
  Workstreams would move up to `100` visible threads it placed itself (model
  calls only) and applies the preview when you confirm; a preview expires after
  `30` minutes, leaves out threads you moved, and skips threads whose evidence
  changed. On Organize, `j`/`k` move between suggestions and `a`/`d`/`u` accept,
  decline, and undo.
- **Usage:** What Workstreams' model calls cost, over **Last hour**, **Last 24
  hours** (the default), **Last 7 days**, **Last 30 days**, or **Last 90 days**.
  The page refreshes every `30` seconds and shows, in order:
  - **Model calls are paused**, once usage reaches a pause threshold: the
    threshold, when calls resume by themselves, and **Resume**. Usage that
    reaches a warning gets one line.
  - A bar chart of reported cost over the range. Hover or focus a bar for its
    time, cost, and requests; the arrow keys move between bars. A stub on the
    baseline marks a span whose requests reported no cost.
  - The range's totals: reported cost, requests, and tokens in and out.
  - **Limits:** the last hour, today, this month, and requests in the last hour,
    each with what it has used and its warning and pause thresholds. A spend
    window whose requests all reported no cost shows **No cost reported**.
  - **Flags:** what the detectors found, critical flags first and the newest
    first within a severity, with a link to the thread behind a flag when it has
    one.
  - Tables by workstream, call kind, model, thread (the `25` that spent most),
    and path.

  A total can understate spend. Calls that run in a worker thread or an agent
  thread report no cost, and neither does a request that failed or was aborted
  before it answered. The page labels every amount **reported** and counts
  beside it the requests that amount leaves out. A group none of whose requests
  reported a cost shows a dash and **No cost reported**, never `$0.00`. The
  **Usage** tab shows **Paused**, **Warning**, or the number of flags while one
  applies. See [docs/usage.md](usage.md) for the rules behind the ledger,
  limits, and flags.

- **Traces** (debug UI, badged with the debug bug icon): Activity filtered to
  the recorded model calls behind Workstreams' decisions.
- **Priority** (debug UI, badged with the debug bug icon): lists active threads
  with their Up Next placement, score factors, and System One signals.
- **GitHub** (debug UI, badged with the debug bug icon): inspects tracked pull
  request polling, pull request watches, review sessions, approval cards, the
  GitHub context cache, machine availability, snooze PR wake checks, and Waiting
  recap PR coverage.
- **Gallery** (debug UI, badged with the debug bug icon): mounts the Workstreams
  design system gallery directly inside BB's page using live Workstreams and BB
  components, theme, portals, Markdown renderer, and diff/source viewers.

Deep links open any view directly: `/plugins/workstreams/home/activity`,
`/organize`, `/usage`, `/traces` (or `/debug`), `/priority`, `/github` (or
`/prs`), `/gallery` (or `/gallery/<page>`), and `/overview/<workstream>`.

#### Overview

Click a workstream's header in the sidebar, or choose **Overview** from its
header's menu, to see that workstream's open threads as a table at
`/plugins/workstreams/home/overview/<workstream>`. It lists the threads the
header lists in the sidebar: a group's header lists all of its workstreams'
threads, and **Other** has an Overview too. Archived and snoozed threads are
left out, and child threads get no rows of their own. The heading shows the
workstream's name in its color and how many threads need you. **New work**
starts a thread in the workstream, and the **⋯** menu holds **Focus / Stop
focusing** and **Snooze \<N\> threads**.

Rows are ordered by status, then newest turn first:

| Status      | Summary                                           | Next steps                                                                      |
| ----------- | ------------------------------------------------- | ------------------------------------------------------------------------------- |
| Blocked     | The recap's headline, or the latest recap line    | The recap's **To unblock** steps, or what the thread asks                       |
| Needs input | The latest recap line                             | The pending question card's first question, or what the thread asks             |
| Failed      | The last turn failed. Open the thread to see why. | Nothing                                                                         |
| Working     | Nothing, or the message you sent from the table   | Nothing                                                                         |
| Waiting     | The recap's headline                              | The awaited agents' tasks and the status-check countdown                        |
| Complete    | The recap's headline                              | The recap's review steps (when present), Next actions, or **Archive** when none |

A thread whose latest turn has no status yet shows its analysis line when there
is one. Status marks match the sidebar's: a solid dot while unread and a ring
once read, and a read Complete thread has no mark. Unread titles use medium
weight. Everything comes from the recaps and analysis already stored, so opening
an Overview makes no model calls.

- **Open a thread:** click its title.
- **Next actions:** click one to send its message to the thread. The message
  waits `5` seconds behind a receipt that takes the place of the thread counts,
  where **Undo** keeps it from sending, and the row reads Working with the
  message until that turn ends. Leaving the page sends a waiting message at
  once. **Shift-click** opens the thread without sending, so you can edit the
  action from its recap card.
- **Archive** in Next steps appears on a complete recap that proposes no next
  action, once the thread has no turn, queued message, pending question, or
  background work. It archives the thread with its child threads and leaves a
  receipt with **Undo**.
- **Row actions:** Hovering or focusing a row shows **Pin**, **Snooze**, and
  **Archive** in place of its age, matching sidebar rows and controlled by
  **Settings → Workstreams → Threads → Action buttons**. Right-clicking a row
  opens BB's unified thread menu. Snooze confirms in a toast with **Undo**.

Summary has its own column when the page is wider than `1000px`. Below that it
sits under the title, and below `600px` each row stacks its status, title,
summary, and next steps.

---

## Commands and keyboard shortcuts

| Command / Shortcut                                                                  | Where                              | Action                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Workstreams: search threads` (`Cmd+Alt+K` / `Ctrl+Alt+K`)                          | Global command palette / sidebar   | Opens the Workstreams hybrid thread search dialog, pairing instant keyword matching over live threads with semantic and lexical search across active and archived threads.                                       |
| `Workstreams: next Up Next thread` (`Cmd+Alt+J` / `Ctrl+Alt+J`)                     | Global command palette / shortcut  | Opens the Up Next row after the open thread's, wrapping to the top: the thread archiving the open thread would open.                                                                                             |
| `Workstreams: toggle Advance after sending`                                         | Global command palette             | Toggles advancing to the next Up Next thread after starting a thread, sending a message, or submitting a card while **Show Auto toggle** is on; bind a shortcut in **Settings → Keyboard** (unbound by default). |
| `Workstreams: send and invert Advance after sending` (`Option+Enter` / `Alt+Enter`) | Thread & new-thread composers      | Sends the draft with **Auto** inverted for that send (keeps the current thread open while **Auto** is on, or advances once to Up Next while **Auto** is off).                                                    |
| `Workstreams: snooze this thread`                                                   | Command palette (active thread)    | Snoozes the current thread using your default snooze preset.                                                                                                                                                     |
| `Workstreams: wake this snoozed thread`                                             | Command palette (snoozed thread)   | Wakes the current snoozed thread immediately.                                                                                                                                                                    |
| `Workstreams: toggle debug UI`                                                      | Global command palette             | Shows or hides the debug UI without touching recording; bind a shortcut in **Settings → Keyboard** (unbound by default).                                                                                         |
| `1`–`3`, `Shift`, `R`, `S`, `E`, `O`, `U`, `↑`/`↓`/`←`/`→`                          | Workstreams page                   | Sends a Next action (`Shift` edits it first), replies, snoozes, archives, opens, undoes, or skips (`↓`/`→`/`J` ahead, `↑`/`←`/`K` back).                                                                         |
| `Shift+Click`                                                                       | Sidebar workstream or group fold   | Expands or collapses all sibling workstreams or groups at that level to match the clicked header's new state.                                                                                                    |
| `Shift+Click`                                                                       | Recap card **Next actions** action | Copies the action's message into the composer for editing instead of sending immediately.                                                                                                                        |
| `Option+Click` / `Alt+Click`                                                        | Recap card **Next actions** / Send | Sends the action or composer draft with **Auto** inverted for that single send (keeps the thread open when **Auto** is on, or advances once when **Auto** is off).                                               |
| `Shift`+pick / `Option`+pick                                                        | Recap card **Next actions** menu   | Holding `Shift` copies the chosen action's message into the composer (**Edit in composer**); holding `Option` (`Alt`) sends with **Auto** inverted (**Send and stay** or **Send and advance**).                  |
| `1`–`4`, `Enter` / `Shift+Enter`                                                    | `AskUserQuestion` card             | Selects an option by number; submits the answer (`Enter`) or inserts a newline (`Shift+Enter`).                                                                                                                  |

---

## Snooze presets and wake behavior

You can snooze or wake threads from the sidebar hover button, the sidebar
right-click menu, the thread header, the command palette, or the
`bb workstreams thread snooze` and `unsnooze` CLI commands. Clicking the
alarm-clock button on a workstream's sidebar header snoozes every thread in that
workstream together. Every snooze menu lists your presets in order, then
**Custom…**; clicking a snooze button uses the default preset.

You keep between `1` and `6` presets in **Settings → Workstreams → Snooze**.
Each preset has an optional label (an empty label names it by its **Wake**
choice) and one **Wake** choice, which resolves to a wake time at the moment you
choose it:

| Wake          | Wakes                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Duration**  | That many minutes or hours from now (up to `999`), or that many days from now at the same clock time (up to `365`).                                                            |
| **Time**      | At a clock time on **Today** (tomorrow once that time has passed), **Tomorrow**, **Next workday** (Friday through Sunday wake on Monday), or the coming weekday (never today). |
| **On update** | At the first wake event (below), with no time (`until: null`).                                                                                                                 |

A **Duration** or **Time** preset also has **Wake early on events**: when on,
the thread wakes at its time or at the first wake event, whichever comes first.
It starts on for a duration (a short break while something runs) and off for a
time (work put away until then); a duration preset saved before this setting
existed wakes early until you turn it off.

The defaults are **1 hour** (wakes early), **Tomorrow morning** (tomorrow at
`9 AM`, the default), **Next week** (Monday at `9 AM`), and **On update**.

**Custom…** opens a dialog for a one-off snooze. Its **Wake** field lists the
same choices (**Duration**, **Time**, **On update**) plus **Date** as radio
buttons, and the chosen one shows its fields just beneath it, with **Wake early
on events** below for the timed ones (on for a duration, off for a time or date,
until you change it). It opens on **Date**, which picks any date and time up to
`366` days out. Editing a preset never moves a thread that is already snoozed: a
snooze stores only its wake time and whether it wakes on events.

### Wake events

A snooze that wakes on events ends at the first of these that happens after it
was set and is turned on in **Settings → Workstreams → Snooze** (all are on by
default; with every one off, **On update** never wakes on its own). The thread
returns marked unread.

| Group            | Event                        | Happens when                                                                                                                                 |
| ---------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thread**       | **Blocked**                  | A turn ends blocked on something only you can do.                                                                                            |
|                  | **Needs input**              | A question card or approval is pending, or a turn ends needing your input.                                                                   |
|                  | **Complete**                 | A turn ends complete (including turns ready for review).                                                                                     |
|                  | **Failed**                   | A turn fails and stays failed for a minute with no retry queued.                                                                             |
|                  | **Message fails to send**    | A queued message fails to send.                                                                                                              |
|                  | **Machine restart stops it** | The thread or a child thread has waited `5` minutes for its machine.                                                                         |
| **Child thread** | **Needs input**              | A child thread has a question card or approval pending, or its turn ends blocked or needing input.                                           |
|                  | **Fails and work stops**     | A child thread failed and, for `5` minutes, nothing in the tree runs, queues, or asks you anything while the thread's last turn waits on it. |
| **Pull request** | **Changes requested**        | The thread's pull request moves to changes requested.                                                                                        |
|                  | **Checks failed**            | Its checks move to failed.                                                                                                                   |
|                  | **Ready to merge**           | It moves to approved, green, and mergeable.                                                                                                  |

A turn that ends **Waiting** on an external task, a turn starting, an automatic
retry, a background job, a retitle or move, and Workstreams re-summarizing a
thread never wake it: a turn counts by how it first read. Workstreams checks a
snoozed thread's pull request when you snooze and then every `5` minutes while
the snooze wakes on events and a pull request event is on, stopping once the
pull request is merged. Only a change counts: a pull request already failing its
checks when you snooze doesn't wake the thread. Likewise a question, failed
send, or machine wait already there when you snooze never wakes it.

- Snoozing a thread removes it and all of its child threads from its workstream
  and from **Up Next** / **Recents**, placing them in the **Snoozed** section
  until wake.
- **Time-only snoozes ignore agent activity** so an overnight run does not wake
  a thread before morning; when a timed snooze expires, Workstreams wakes the
  thread and marks it unread.
- Sending a message to a snoozed thread or clicking **Wake now** wakes it
  immediately.
- Snoozing the thread you have open opens the next thread in **Up Next** (the
  row after it, wrapping to the top) once the snooze lands, so the next thing to
  look at comes with it. Snoozing another thread leaves you where you are.

### Snoozing from the CLI

`bb workstreams thread snooze` and `bb workstreams thread unsnooze` manage
snoozes from a terminal, script, or agent shell. Both commands accept any active
thread (defaulting to the current thread when run inside BB) and snooze its
subtree in the sidebar. `thread show` also reports a snooze inherited from an
active snoozed parent, and `thread unsnooze` points to that parent when a child
inherits a snooze.

| Option                | Meaning                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--until <date\|iso>` | ISO date (`YYYY-MM-DD`, waking at `9:00 AM` local time) or ISO datetime up to `366` days out. Defaults wake-on-events to off.                                          |
| `--for <duration>`    | Relative span (`30m`, `2h`, `3d`, `1w`, `1h30m`, or words like `2 hours`) up to `366` days out. Defaults wake-on-events to on.                                         |
| `--preset <label>`    | Configured preset label (`"Tomorrow morning"`, `"Next week"`, `"1 hour"`, `"On update"`), `"default"`, or preset ID. Uses the preset's rule and wake-on-events choice. |
| `--on-update`         | Snooze with no wake time (`until: null`) until the next enabled wake event (**On update**).                                                                            |
| `--wake-on-events`    | Override a timed snooze to also wake early on enabled wake events.                                                                                                     |
| `--no-wake-on-events` | Ignore wake events until the wake time. Workstreams rejects this flag with `--on-update` or an **On update** preset.                                                   |
| `--reason <text>`     | Optional short note (up to `200` characters). `thread show`, `--json` output, and debug feedback display it, while sidebar rows omit it.                               |

Pass at most one of `--until`, `--for`, `--preset`, or `--on-update`; omitting
all four applies the default preset.

When a running thread snoozes itself through the CLI with wake-on-events
enabled, Workstreams ignores that same turn's outcome (`complete`, `blocked`, or
`needs-input`) so finishing the turn does not immediately wake the thread. Turn
failures (`thread.failed`) and pending question cards still wake it, and any
subsequent turn outcome wakes it normally.

---

## Settings reference

In **Settings → Workstreams**, choose one of nine sections from the top row or
the section picker in narrow panes. Press `/` to search across all sections,
including collapsed options. **Modified** filters to settings changed from
defaults, and **Show in** opens the matching section.

| Section     | Setting                                                                 | Default                                   | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Sidebar** | **Up Next**, **Recents**, **Archived**, **Snoozed**                     | All `On`                                  | Under **Sections** (listed in sidebar order): one-click switches toggle each band on or off while preserving its count, beside a pure live sidebar preview.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Sidebar** | Thread counts (**Up Next**, **Recents**, **Archived**, **Snoozed**)     | `5` (`1–10` Up Next; `1–20` others)       | Under **Sections**, a stepper beside each section's switch: how many threads each section shows before **Show N more** and adds per batch. Up Next's count shares **Up Next → Threads shown**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Sidebar** | **Rows**                                                                | `Compact`                                 | Under **Row details**: `Compact` gives each thread one uniform-height line in workstreams and bands, while Up Next rows show the title with its right-aligned workstream, a wrapped description, and bottom-right pull request status and hover actions. `Full` uses that multi-line layout in workstreams and active bands, adding a description line under each title (the open card prompt or question while needing input, the blocker while blocked, the turn's headline result while waiting or complete, and the thread's goal while working), while overlay rows (Up Next, Pinned, Recents, Snoozed) show the workstream right-aligned on the title line. Up Next descriptions wrap up to two lines; other Full rows truncate to one line and keep a uniform height even when detail is empty. Archived rows use one line in both modes. |
| **Sidebar** | **Timestamp**                                                           | `Always`                                  | Under **Row details**: show each row's age, right-aligned on the title line, `Always`, `On hover` (as a hover overlay with a faded tail), or `Never`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Sidebar** | **Thread count** / **Threads that need you**                            | `When collapsed`                          | Under **Row details**: show a workstream header's thread count, and how many of its threads need you (Blocked or Needs input), `Always`, `When collapsed`, or `Never`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Sidebar** | **Category hairlines**                                                  | `On`                                      | Under **Row details**: show a faint workstream-tinted hairline rule trailing each category heading in the sidebar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Sidebar** | **Up Next and workstreams on phones**                                   | `On`                                      | Under **Home screen**: replaces BB's Recent list on a phone's Home screen with Up Next over your threads by workstream.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Up Next** | **Threads shown**                                                       | `5` (`1–10`)                              | Under **Rows & controls**: how many rows Up Next shows before **Show N more**, shared across the sidebar, phone Home, and Queue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Up Next** | **Show read threads**                                                   | `On`                                      | Under **Rows & controls**: on, threads you have already read can rise to the top over time. Off, it skips read threads that do not need your action, so Up Next holds fewer rows than **Threads shown**, or none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Up Next** | **Show Auto toggle**                                                    | `On`                                      | Under **Rows & controls**: shows or hides the compact **Auto** switch in the **Up Next** header (sidebar and phone Home). The switch persists whether starting a thread, sending a message, picking a recap next action, or submitting a card opens the next Up Next thread. Turning **Show Auto toggle** off hides the switch and disables advancing after sending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Up Next** | **Prioritize unread threads**                                           | `On`                                      | Under **Ranking**: on, unread threads get a head start over read ones. Off, urgency sets the starting order regardless of read status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Up Next** | **Prioritize recent threads**                                           | `Don't prioritize`                        | Under **Ranking**: threads whose turn ended within the chosen window (`Last hour` through `Last week`) get a head start over older ones. Time since your last view can outweigh that advantage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Up Next** | **Keep waiting handoffs in Up Next**                                    | `On`                                      | Under **Ranking**: evaluates finished top-level turns with `openai/gpt-6-luna-decisions` to detect unposted colleague reviews, staged handoffs, and paused mid-task unblocks. Up Next counts waiting handoffs as needing you after a glance, reserves up to two rows during their `15 m`/`30 m` escalation delay, and promotes them oldest-first afterward (below live pending cards and within **Prioritize recent threads**). Use **Dismiss from Up Next** in the thread menu to clear one without replying, snoozing, or archiving.                                                                                                                                                                                                                                                                                                           |
| **Threads** | **Name and organize as you write**                                      | `On`                                      | Under **New threads**: previews a new thread's workstream in the composer after you pause typing, using the thread model. Sending the previewed draft reuses that result without a second call.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Threads** | **Default project**                                                     | `No project`                              | Under **New threads**: project used when starting a thread from a workstream's `＋` button if no project is set on the workstream and its open threads don't share one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Threads** | **Keep titles current**                                                 | `On`                                      | Under **Titles & organizing**: Workstreams titles new threads and updates titles as focus evolves, leaving manual title edits made outside Workstreams alone until you clear them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Threads** | **Thread model** (model)                                                | `openai/gpt-6.2-sol` (reasoning `none`)   | Under **Titles & organizing**: fast per-thread model that titles new threads, chooses workstreams (composer previews, thread starts, group drops, and split arrivals), updates goals and fallback status after turns, checks category fit, and judges waiting subagents.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Threads** | **Organize model** (switch + model)                                     | `On`, `openai/gpt-6.2-sol` (`medium`)     | Under **Titles & organizing**: the switch turns organizing suggestions on or off, and the picker chooses the model that writes organizing suggestions (including splits) and arranges busy workstreams (`6+` visible threads) into categories. **Suggest now** and automatic categories run either way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Threads** | **Arrival notices**                                                     | `On`                                      | Under **Arrival notices**: master switch for the [arrival crown](#arrival-crown) above the composer, the Up Next arrival diamond mark and cue, and **Skip** actions on **Advance after sending** toasts. Turning it off hides the per-trigger options below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Threads** | **Unseen background threads**                                           | `On`                                      | Under **Arrival notices**: shows the arrival crown and Up Next cue for threads started outside BB's composer that you have not viewed yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Threads** | **Unsnoozed threads**                                                   | `On`                                      | Under **Arrival notices**: shows the arrival crown and Up Next cue when a snoozed thread wakes automatically on a timer or wake event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Threads** | **Stale threads with new activity**                                     | `On`                                      | Under **Arrival notices**: shows the arrival crown and Up Next cue when a thread you have not viewed for at least **Stale after (hours)** receives new activity while closed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Threads** | **Stale after (hours)**                                                 | `24` (`1–168`)                            | Under **Arrival notices**: stepper setting how many unviewed hours must pass before new activity counts as stale. The Settings page shows this stepper while **Arrival notices** and **Stale threads with new activity** are both on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Threads** | **Pin**, **Snooze**, **Archive** (**Title bar** / **Row hover**)        | All `On`                                  | Under **Action buttons**: enable or disable **Pin**, **Snooze**, and **Archive** independently for the thread title bar and for Sidebar and Overview row hover, shown in the live thread preview below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Threads** | **Title on scroll**                                                     | `Minimize`                                | Under **Heading**: `Minimize` shrinks the heading into the title bar as you scroll; `Float` leaves it over the thread, which moves beneath its shadow. The live preview above switches between **At top** and **Scrolled** to show both states.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Threads** | **Title alignment**                                                     | `Left`                                    | Under **Heading**: chooses where the minimized title's slot sits in the title bar (`Left` after the thread's controls, or `Centered` in the bar's middle). Hidden when **Title on scroll** is `Float`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Threads** | **Title transition** / **Scroll style**                                 | `Fade` / `Latch`                          | Under **Heading → Transition and motion** (collapsible): chooses how the large heading hands off to the minimized title (`Fade`, `Scroll`, `Morph`, `Stagger`, `Flip`, `Rack focus`, or `Cascade`) and how scrolling drives non-`Fade` transitions (`Direct` or `Latch`). Hidden when **Title on scroll** is `Float`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Threads** | **Show workstream and similar threads in context card**                 | `On`                                      | Under **Context card**: adds the thread's assigned workstream and a foldable **Similar threads** section to BB's thread context card.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Recaps**  | **End turns with a recap**                                              | `On`                                      | Under **Recap card**: gives agents `WorkstreamsRecap` and displays the recap card above the composer. Turning it off hides **Layout** and the preview carousel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Recaps**  | **Layout**                                                              | `Full` (`Full` / `Compact`)               | Under **Recap card**: card layout on desktop (`Compact` is always used on phones), with a live preview carousel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Recaps**  | **Enhanced responses** (switch, author and model)                       | `Off`, `openai/gpt-6-luna`                | Choose **Thread agent** for Markdown with writing guidance or **Presenter** (default) for a separate document from the selected AI Gateway model. Workstreams uses the provider's default reasoning level for the presenter. See [Enhanced responses](#enhanced-responses-experiment).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **GitHub**  | **Watch opened and reviewed pull requests**                             | `On`                                      | Under **Tracking & display**: controls whether Workstreams tells agents to watch open pull requests they create, contribute to, or submit a review on with `WatchPullRequest`, leaving unrelated pull requests they only read or cite unwatched unless you ask. New sessions pick up changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **GitHub**  | **Show pull request badges in sidebar**                                 | `On`                                      | Under **Tracking & display**: shows or hides tracked pull request badges on sidebar thread rows while keeping tracking, polling, CLI commands, and thread chips running.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **GitHub**  | **Wake snoozed threads on pull request updates**                        | All `On`                                  | `Changes requested`, `Checks failed`, and `Ready to merge` switches, synced directly with **Snooze → Wake events**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Snooze**  | **Presets**                                                             | `4` presets, **Tomorrow morning** default | `1–6` presets every snooze menu lists before **Custom…**: add, edit, delete, drag to reorder, and choose the **Default** a click uses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Snooze**  | **Wake events** (collapsible)                                           | All `11` `On`                             | Header-level disclosure listing **Thread events**, **Child thread events**, and **Pull request events** for snoozes that wake early on events (see [Wake events](#wake-events)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Style**   | **Working indicator** (**Style**, **Indicator color**, **Track color**) | `Spokes`, `Subtle gray`, `Faded color`    | Choose from `7` spinner shapes (`Spokes`, `Sunburst`, `Arc`, `Orbit`, `Ring`, `Braille`, `Dots`), named or custom `#rrggbb` colors, and track styles for `Arc`/`Orbit`/`Ring`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Style**   | **Use vivid colors** & **Customize status colors** (collapsible)        | `On`, all `Default`                       | Under **Colors**: enhances the active BB theme inside Workstreams. Expand **Customize status colors** to override **Complete**, **Blocked**, **Needs input**, **Waiting**, **Failed**, or **Automatic** with a theme color or custom `#rrggbb` (custom colors bypass vivid enhancement).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

| Section   | Setting                                  | Default                          | Details                                                                                                                                                                                                                           |
| --------- | ---------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Usage** | **Last hour**, **Today**, **This month** | `$3` / `$10`, `$10` / `$30`, off | Spend thresholds as **Warn at** / **Pause at**, in dollars of reported cost: the last 60 minutes, since local midnight, and since the first of the month. A blank field is off, and a pause threshold can't be below its warning. |
| **Usage** | **Requests per hour**                    | `150` / `500`                    | **Warn at** / **Pause at** for requests in the last 60 minutes, which also counts calls that report no cost.                                                                                                                      |
| **Usage** | **Flag unusual usage**                   | `On`                             | Flags spikes, loops, and spend with no reported cost on the Usage page.                                                                                                                                                           |

When a pause threshold is reached, Workstreams stops calling models and sending
automated thread wakes: turn-end analysis, new-thread titles and workstream
choices, the composer's preview, categories, suggestions, enhanced responses,
debug threads, waiting checks, and pull request watch wakes. Calls already
running finish, and your agents keep working. Nothing moves or is marked failed,
and an action you start says that Workstreams is paused. The composer makes no
new workstream suggestion during a pause; with **Composer routing diagnostics**
on, its **Debug** disclosure gives the reason. The pause ends when its window
resets, when you choose **Resume** in the top banner of **Settings →
Workstreams** or on the Usage page, or when you raise the threshold; Workstreams
then catches up on what it deferred, except enhanced responses for messages that
arrived meanwhile.

| Section      | Setting                          | Default                  | Details                                                                                                                                                                                                                                                                                                                      |
| ------------ | -------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Advanced** | **Analysis machine**             | `Only connected machine` | Under **Where models run**: machine whose Pi key is used for AI Gateway calls. Shown only while more than one machine is connected; the default uses any connected machine.                                                                                                                                                  |
| **Advanced** | **Worker project**               | `First project`          | Under **Where models run**: where Workstreams' own background threads run when a model call runs as a BB thread. **First project** uses the first project BB lists.                                                                                                                                                          |
| **Advanced** | **Todos**                        | `Off`                    | Under **Experimental**: shows the **Todos** tab and Up Next quick-add, ranks todos alongside threads in Up Next, and enables the `WorkstreamsTodo` agent tool (for new sessions) and `bb workstreams todo` CLI. Off hides todo UI, leaves todos out of Up Next, and disables the tool and CLI without deleting stored todos. |
| **Advanced** | **Record model traces**          | `On`                     | Under **Diagnostics**: saves each model call's prompt, reasoning, and response as a redacted model trace (`7` days / `1,000` records), whether or not the debug UI is showing.                                                                                                                                               |
| **Advanced** | **Debug UI**                     | `Off`                    | Under **Diagnostics**: shows the surface switches below. The **toggle debug UI** command flips it without touching recording.                                                                                                                                                                                                |
| **Advanced** | **Inspect trace buttons**        | `On`                     | The trace buttons and thread menu item that open the recorded model traces behind a decision.                                                                                                                                                                                                                                |
| **Advanced** | **Debug thread buttons**         | `On`                     | The beaker button beside an AI-generated result: it starts a thread with that result and its recorded model traces.                                                                                                                                                                                                          |
| **Advanced** | **Feedback composer**            | `On`                     | The bug **Feedback** header button in any thread and app-wide `⌘⌥B` / `Ctrl+Alt+B` shortcut (working anywhere in BB, including over open modals) that open a feedback composer with optional window clipping.                                                                                                                |
| **Advanced** | **Model traces in Activity**     | `On`                     | Model traces listed in Activity, with kind and failure filters, reported cost, and **Delete model traces…**.                                                                                                                                                                                                                 |
| **Advanced** | **Composer routing diagnostics** | `On`                     | The **Debug** disclosure under the new-thread composer: confidence, inputs, and the server's notes on each routing step.                                                                                                                                                                                                     |
| **Advanced** | **Thread Info and context card** | `On`                     | The **Workstreams debug** section listing the metadata Workstreams accumulated for a thread.                                                                                                                                                                                                                                 |
| **Advanced** | **Debug threads project**        | `Automatic`              | Where debug and feedback threads start. **Automatic** picks `bb-plugin-workstreams` when BB knows it, else the worker project.                                                                                                                                                                                               |
| **Advanced** | **Debug threads workstream**     | `Automatic`              | Which workstream a feedback thread starts in. **Automatic** uses the leaf workstream linked to the debug project, or classifies each thread when the project belongs to a group.                                                                                                                                             |

### Gateway vs. provider worker models

- **AI Gateway models** (the built-in defaults and `pi` models prefixed
  `vercel-ai-gateway/`) run directly on the connected analysis host via
  `~/.pi/agent/auth.json` or `AI_GATEWAY_API_KEY` (`90 s` timeout,
  schema-constrained JSON, no silent model fallback).
- **Other BB provider models** run inside a temporary hidden
  `"Workstreams worker"` BB thread in the **Worker project** (`120 s` timeout,
  automatically stopped and archived after completion), which takes several
  seconds longer per call. The released SDK does not expose schema-constrained
  generation or output-token limits for spawned threads. Responses still pass
  the same parser, validation, and bounded repair rules, but generation itself
  is unconstrained. Each worker call counts as a request in the usage record,
  but its token usage, cost, and reasoning metadata are unavailable (`null` in
  traces), not evidence that the call was free. While worker calls exist, the
  reported cost is not total spend.

---

## CLI reference

Run `bb workstreams --help` or any subcommand below. Every command except
`migration backup`, which always prints JSON, accepts `--json` for
machine-readable output.

### Workstreams, organization, analysis, and activity

```sh
# List the sidebar's workstreams, Other, and Dormant with thread counts and how many threads need you
bb workstreams list [--json]

# Show the threads in one workstream (by name or section ID, or "other" for threads in no workstream), child threads under their parents
bb workstreams show <workstream> [--json]

# Show how threads are listed in workstreams and agent-report coverage, or run an organizer pass now
bb workstreams organize [--rebuild] [--json]

# Analyze one thread now as its turn's end would, or queue every thread whose latest turn isn't analyzed yet
bb workstreams analyze [<thread-id>] [--json]

# Find active and archived threads semantically and structurally related to a thread (defaults to the current thread)
bb workstreams related [<thread-id>] [--limit <1-50>] [--scope all|active|archived] [--archived-days <n>] [--project <id>] [--workstream <name-or-id>] [--min-score <float>] [--json]

# Search active and archived threads semantically by topic or concept
bb workstreams search "<query>" [--limit <1-50>] [--scope all|active|archived] [--archived-days <n>] [--project <id>] [--workstream <name-or-id>] [--min-score <float>] [--json]

# Read the activity log (retained for 90 days / 2,000 entries; default --since unit is hours)
bb workstreams log [--limit 1..500] [--since <duration, e.g. 90m or 7d>] [--outside] [--json]

# Undo a logged activity entry when current BB state still matches
bb workstreams undo <entry-id> [--json]

# List organizing suggestions waiting for you (--all adds recent decisions), or suggest changes now
bb workstreams suggestions [--all] [--json]
bb workstreams suggestions run [--json]

# Accept or decline suggestions by id, or all waiting ones
bb workstreams suggestions accept <id...|all> [--json]
bb workstreams suggestions decline <id...|all> [--json]

# Show recorded model traces (kinds: start, turn-end, workstream-choice, categories, category-fit, split, tidy)
bb workstreams trace [<trace-id>] [--thread <id>] [--entry <id>] [--kind <kind>] [--limit 1..500] [--json]

# Show whether model calls are paused, each limit, what a range spent, the flags, and the top sources, models, and workstreams
bb workstreams usage [--range 1h|24h|7d|30d|90d] [--json]
# Let model calls through past every limit reached now, until its window resets
bb workstreams usage resume [--json]

# Compose an enhanced response for a thread's latest finished response, or validate and store a given document (requires Presenter mode)
bb workstreams present <thread-id> [--turn <turn-id>] [--document <json>] [--json]
# --document needs the BB server started with WORKSTREAMS_PRESENT_DOCUMENTS=1, for testing the drawn view
```

`show` returns at most 200 rows and reports truncation; JSON includes `count`,
`shown`, and `hasMore`. `log` defaults to 50 entries (maximum 500), applies
`--since` to the matching query window, and reports whether more matching
entries remain. Its JSON adds `count`, `limit`, and `hasMore`. `trace` defaults
to 20 records (maximum 500). `usage` defaults to the last 24 hours and prints at
most 20 flags and the top 5 of each grouping; its JSON is the whole report the
Usage page reads. These are bounded inspection commands, not full history
exports. Text output prints status labels such as **Needs input**; `--json`
prints their ids, such as `needs-input`.

### Workstreams, groups, previews, and migration

```sh
# List every workstream and group by full path (bb › Workstreams Plugin), including ones with no open threads
bb workstreams tree [--json]

# Show a workstream's or group's ID, path, description, group, aliases, and thread count
bb workstreams describe <workstream-or-group> [--json]

# Create, rename or edit, move, or merge workstreams and groups (each runs the organizer)
bb workstreams create <name> [--description <text>] [--group <group-name-or-id>] [--aliases <a,b,c>] [--json]
bb workstreams edit <workstream-or-group> [--name <name>] [--description <text>] [--aliases <a,b,c>] [--json]
bb workstreams move <workstream> [--to <group-name-or-id|top>] [--json]
bb workstreams merge <source> <target> [--json]

# Preview where Workstreams would move threads now (up to 100 threads; previews expire after 30m), then apply it
bb workstreams preview [<thread-id>] [--json]
bb workstreams apply <preview-id> [--json]

# Preview folding deeper workstreams into two levels; blocked threads need explicit destinations
bb workstreams migration preview [--mapping '<JSON choices, newWorkstreams, resetThreadIds>'] [--json]
bb workstreams migration apply <preview-id> [--json]
bb workstreams migration backup <backup-id>
```

`move --to top` takes a workstream out of its group. `describe --json` adds
`path`, `listedInWorkstreamId`, and the thread IDs in the workstream.

A migration preview proposes folding deeper workstreams into their existing
second-level ancestor. It leaves threads in a first-level workstream blocked
when that workstream has become a group: supply a meaningful destination for
each, rather than creating a catch-all. `--mapping` accepts an object with
`choices` (`threadId`, `workstreamId`) and `newWorkstreams` (`key`, `name`,
`description`, `parentId`, optional `aliases`). A choice can refer to a new
workstream's `key`. Explicit `resetThreadIds` remove automatic workstream
choices instead of inventing destinations for obsolete work. Reset and move
choices cannot overlap, and a thread you moved yourself cannot be reset.
Resetting a choice does not delete threads or transcripts; a reopened thread may
stay under Other until Workstreams or you move it again.

A preview changes no workstreams or threads. Apply requires the reviewed preview
ID, refuses changed workstream definitions or thread workstreams, and keeps each
moved thread's source and evidence. It saves the original definitions, thread
workstreams, section bindings, and layout in a backup. Removed workstream paths
become aliases of their destination. Explicit project defaults require separate
review. A backup is exportable data, not an Undo that reinstates an invalid set
of workstreams.

### A thread's workstream and snooze

```sh
# Inspect a thread's workstream, snooze state, provenance, and where the sidebar lists it
bb workstreams thread show <thread-id> [--json]

# Move a thread to a workstream yourself, or to No workstream with "none" (manual source; automatic changes leave it there)
bb workstreams thread move <thread-id> <workstream-name-or-id|none> [--json]

# Let Workstreams choose the thread's workstream from its requests again, now and from then on
bb workstreams thread automatic <thread-id> [--json]

# Snooze an active thread (defaults to the current thread and your default snooze preset)
bb workstreams thread snooze [<thread-id>] [--until <YYYY-MM-DD|iso> | --for <duration> | --preset <label-or-id> | --on-update] [--wake-on-events | --no-wake-on-events] [--reason "<text>"] [--json]

# Wake a snoozed thread now (defaults to the current thread)
bb workstreams thread unsnooze [<thread-id>] [--json]
```

`thread show` and `thread move` also accept archived threads; moving an archived
child thread updates its top-level parent's workstream. `thread automatic`
accepts only open threads whose top-level parent is open. `thread snooze`
accepts active threads, interprets a bare `YYYY-MM-DD` date as `9:00 AM` local
time, and accepts relative durations such as `30m`, `2h`, `3d`, `1w`, or `1h30m`
up to `366` days out (see **Snoozing from the CLI** above for wake-on-events
defaults).

### Todos (experimental)

Requires **Todos** to be enabled under **Settings → Workstreams → Advanced →
Experimental** (off by default).

```sh
# List open todos ranked by Up Next priority (--all adds completed and dismissed items)
bb workstreams todo list [--all] [--workstream <name-or-id>] [--priority critical|normal|low] [--json]

# Add a todo that feeds into Up Next
bb workstreams todo add "<title>" [--url <url>] [--notes "<text>"] [--priority critical|normal|low] [--due <YYYY-MM-DD|iso>] [--workstream <name-or-id>] [--thread <thread-id>] [--json]

# Inspect, update, complete, reopen, snooze, or delete a todo
bb workstreams todo show <todo-id> [--json]
bb workstreams todo update <todo-id> [--title "<text>"] [--url <url>] [--notes "<text>"] [--priority critical|normal|low] [--due <YYYY-MM-DD|iso|none>] [--workstream <name-or-id|none>] [--thread <thread-id|none>] [--json]
bb workstreams todo done <todo-id> [--json]
bb workstreams todo reopen <todo-id> [--json]
bb workstreams todo snooze <todo-id> [--minutes <n> | --until <iso> | --wake] [--json]
bb workstreams todo rm <todo-id> [--json]
```

---

## Recording and the debug UI

Recording and the debug UI are separate settings under **Settings → Workstreams
→ Advanced**:

- **Record model traces**, on by default, controls what gets recorded. Model
  traces accumulate whether or not the debug UI is showing, so hiding the UI for
  a screen share keeps the record for later.
- **Debug UI**, off by default, controls what the UI shows, with one switch per
  surface beneath it while it is on. The **Workstreams: toggle debug UI**
  command and its keyboard shortcut flip **Debug UI** without touching
  recording, and the surface switches keep their own choices across those
  toggles.

What gets recorded:

- **Model traces and redaction:** Every model call (new thread, turn end,
  workstream choice, category check and arrangement, split suggestion, and
  suggested changes) records its redacted input, prompt, raw response, reasoning
  summary, parsed output, token usage, cost, duration, and applied outcome.
  Common secret patterns (`sk-…`, `ghp_…`, `github_pat_…`, `xoxb-…`, `Bearer …`,
  and `api_key`/`token`/`password`/`secret` assignments) are masked before
  prompts reach a model or trace store. Redaction is best effort, not a security
  boundary; do not put secrets in requests or assume diagnostics are safe to
  share without inspection. Conversation excerpts go to your selected model
  provider under that provider's policies. Model traces are retained for `7`
  days or `1,000` records and pruned automatically, and they keep arriving
  whether or not the debug UI is showing.
- **Usage record:** Workstreams keeps usage separately from model traces, for
  `90` days. **Delete model traces…** does not remove it, and turning trace
  recording off does not stop it. It holds no prompt or response text. A
  worker-thread call counts as a request but reports no cost.

What the UI shows:

- **Thread Inspector:** Click an **Inspect trace** button or **Inspect model
  traces…** in a thread menu to open the side-pane inspector. Inspect every
  recorded trace for a thread, copy the full trace with **Copy JSON**, or click
  **Replay** to replay the stored prompt against the current model and compare
  canonical results (`Same result` vs. `Differs in <fields>`) without mutating
  thread state. Replays use the recorded output schema when available; a trace
  without one replays without a schema. The current parser interprets the reply,
  so a comparison can also differ when the output contract has changed.
- **Thread Info and context card:** Each thread's Info tab and context card
  shows a **Workstreams debug** section with the thread's status, workstream and
  provenance, title, and latest analysis model and age, plus full-width **Goal**
  and **Digest** blocks below. In the context card, **Goal** and **Digest**
  clamp to two lines and expand when clicked; the wider Info tab shows both in
  full. **Inspect trace** and **Debug thread** buttons sit above **Activity**,
  which starts collapsed with a count, shows five items at a time with a button
  to reveal more, and combines related Activity events with the thread's
  new-thread, turn-end, and workstream-choice traces. Turn end rows label their
  historical assessment as **Work status**, distinct from whether the call
  succeeded. Hovering or focusing a row reveals a chevron and the debug-thread
  button. Click an event to open every recorded model trace behind it, including
  the exact prompt, reasoning, raw response, and parsed result.
- **Show model traces:** Check **Show model traces** in **Activity**, or choose
  the **Model traces** action, to list recorded calls among the entries. Filter
  them by kind (**New thread** `start`, **Turn end** `turn-end`, **Workstream
  choice** `workstream-choice`, **Category check** `category-fit`,
  **Categories** `categories`, or **Suggested changes** `tidy`) and **Failures
  only**, view total reported cost for the filtered calls, or click **Delete
  model traces…** to delete recorded model traces while keeping the Activity log
  intact.
- **Debug in a new thread:** Every AI-generated result has a small beaker
  button: an organizing suggestion in the sidebar or Organize, the composer's
  routing preview, a thread's workstream and analysis, a project association, an
  Activity event, or a recorded model call. Clicking the button opens a prompt
  for an optional question or feedback (press `Shift+Enter` for a newline).
  Press `Enter` (or click **Start thread**) to start a background thread in the
  **debug threads project** with a toast button to open it, or press `⌘↵`
  (`Ctrl+Enter`, or **Start & open**) to start it and switch to it. Its first
  message contains your note, the result, what accepting it would change, and
  the exact prompt, response, parsed output, and applied outcome of every model
  call behind it, and `bb workstreams trace <id>` reprints any call by ID. The
  thread starts a turn at once, so it spends tokens like any other thread.
- **Feedback composer:** Press `⌘⌥B` (`Ctrl+Alt+B`) anywhere in BB (including
  while a modal such as the pull request review dialog is open, or away from a
  thread), click the **Feedback** button in any thread's header, or run
  **Workstreams: report feedback** to open the feedback dialog on top of the
  current view. Type a bug report or question (press `Shift+Enter` for a
  newline), optionally click **Clip window** to drag-select a region or capture
  the full BB window as a PNG screenshot (or paste and attach images directly),
  and press `Enter` (or click **Start thread**) to start the thread in the
  background, or `⌘↵` (`Ctrl+Enter`, or **Start & open**) to start it and switch
  to it. Workstreams uploads the screenshots and starts a thread in a fresh git
  worktree of the **debug threads project** (defaulting to
  `bb-plugin-workstreams`) assigned to the **debug threads workstream**;
  background submissions leave you on the current screen with a toast button to
  open the new one. When you open the dialog from a thread, the **Include thread
  context** checkbox is checked by default and adds the source thread's BB
  state, workstream assignment, latest analysis and recap, linked pull requests,
  recent activity, recent model trace IDs, and client viewport details to the
  opening message; uncheck it to omit thread context and send only your note,
  screenshots, viewport info, and Workstreams settings. When you open the dialog
  away from a thread, it includes the active route, visible surfaces, recent
  activity and traces, and Workstreams settings.
- **Composer routing diagnostics:** Expand the **Debug** disclosure in the
  new-thread composer to inspect the live preview's confidence, inputs, token
  usage, reasoning, and copyable JSON diagnostics.
- **Missing enhanced response status and retry:** In **Presenter** mode,
  Workstreams shows a compact debug bar under finished top-level replies with no
  stored enhanced response. It includes the failure or skip reason (such as a
  worker exit, validation error, or short-reply skip), a trace-inspect button
  when a presentation trace was recorded, and a **Retry** or **Generate** button
  that composes one on demand. While an automatic retry is pending, the bar
  shows the failing error beside the spinner.
- **GitHub and pull request diagnostics:** With **Debug UI** on, the Workstreams
  page adds a **GitHub** tab (`/plugins/workstreams/home/github` or `/prs`)
  covering:
  - **Tracked PRs:** every tracked pull request with its GitHub status, polling
    cadence (`30s fast`, `60s watch`, `5m quiet`, backoff retry, paused while
    all linked threads are archived, or stopped after merge/close), host
    binding, linked threads with link source and role, failing or running
    checks, a per-PR **Refresh** button, and copyable JSON.
  - **Watches:** active, spend-cap deferred, triggered, superseded, cancelled,
    expired, and failed `WatchPullRequest` records with their watched events,
    diff baseline, Waiting recap coverage flag, and **Check now** / **Cancel**
    controls.
  - **Review & approval:** streaming, awaiting-review, submitted, dismissed, and
    orphaned `AddPullRequestReviewFinding` / `RequestPullRequestReviewApproval`
    sessions (including head-moved detection, disposition and decision counts,
    and existing GitHub pending drafts), plus pending and recent
    `RequestPullRequestApproval` cards.
  - **Context & pollers:** tracker and watch scheduler timers, spend-guard pause
    state, machine readiness and `gh_missing` backoff windows, cached
    `GitHubContextFetcher` entries with TTLs, active Waiting recaps covered by
    watches, and snoozed threads checking `bb--github-pr-status`.

  In a thread's Info tab and context card, **Workstreams debug** also lists that
  thread's linked pull requests and active watches with an **Open GitHub debug**
  link.

---

## Development

Build and verify in an isolated Workforest task worktree; deploy only from the
canonical checkout.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

### UI performance

Client views share preference loads and pending-question polling. Equal server
and sidebar snapshots retain their unchanged values, so unrelated updates do not
redraw every thread row or reparse stable reply text. Timeline observers check
mutation records before scanning for delivered questions, subagent results, or a
replacement message scroller. The thread heading follows the active pane without
measuring intermediate pane replacements during navigation.

The New thread composer shares one identity reporter per draft. Text and
picker-only updates stay in the full model for submission and diagnostics;
workstream controls subscribe to the fields they draw. Identity reports remain
prompt for Enter: equal payloads and intermediate updates before the next
microtask are coalesced, without a typing debounce or waiting for an earlier
RPC. Clearing or disposing a draft flushes its pending nonempty report before it
can be discarded.

Profile the composer's one-view and kept-alive two-view cases with
`npm test -- tests/app/typing-performance.test.tsx`. The tests count React
commits and RPCs across 60 edits, and verify that both views still share one
preview.

Run the render-count regressions with:

```sh
npm test -- tests/app/client-performance.test.tsx tests/app/sidebar-performance.test.tsx tests/app/home-performance.test.tsx tests/app/stable-content-rendering.test.tsx tests/app/duplicate-request-performance.test.tsx
```

The regressions count work with advancing clocks and JSON-cloned sidebar
updates; React duration samples are diagnostic, not timing thresholds.

Profile the Up Next shimmer in headless Chrome with `npm run profile:shimmer`.
The command writes Chrome traces and a JSON report to a temporary directory. Set
`CHROME_PATH` if Chrome is not installed in a standard location. To compare
another stylesheet, pass `-- --baseline /path/to/styles.css`. The profiler uses
an isolated card and does not load BB thread data. Browser regressions also
check the gradient trajectory, light and dark rendering, compositor activity,
and reduced motion.

### Browser performance harness

`npm run perf` measures what a piece of the UI costs the browser. It builds a
fixture page from `gallery/perf.html`, opens it in headless Chrome, runs each
scenario ten times after a discarded warm-up, and prints each metric's median,
minimum, and maximum. A full run takes about two minutes and writes every sample
to `.perf/report.json`. The command draws fixtures and does not read the running
BB app. The page runs React's profiling build so the Profiler can report
commits, which raises absolute timings: read them as an upper bound and compare
arms or before-and-after runs. Set `CHROME_PATH` if Chrome is not installed in a
standard location.

| Scenario  | What it does                                                |
| --------- | ----------------------------------------------------------- |
| `render`  | Loads the page and draws it for the first time              |
| `hover`   | Crosses up to 16 hover targets, then opens a tooltip        |
| `fold`    | Collapses and expands the first two folds, 350 ms apart     |
| `idle`    | Leaves the page untouched for two seconds                   |
| `updates` | Re-renders the page from its root 20 times, one frame apart |

| Page       | What it draws                                                                            |
| ---------- | ---------------------------------------------------------------------------------------- |
| `sidebar`  | The production thread list: 64 threads in eight workstreams, with Up Next and Recents    |
| `question` | The production question card with eight options. It has no folds, so `fold` does not run |

With no arguments the command runs every scenario on `sidebar`. Name scenarios
to run only those, and pass `--page`, `--size`, or `--samples` to change the
page, its item count, or the sample count. Each scenario reports main-thread
task, script, style, and layout time; the number of style recalculations,
layouts, and paints; React commits and render time; and the machine's load
average. `npm run perf -- --help` describes every option with examples, and
`npm run perf -- list` prints the scenarios, pages, switches, and metrics.

To learn what one suspect costs, switch it off with `--without`. The command
then alternates two arms in one session, the page as it is and the page with the
suspect off, and prints the change between their medians. This run measures what
the spinners cost while the sidebar is at rest:

```sh
npm run perf -- idle --without spinners
```

```text
idle on sidebar, 10 samples: Two seconds untouched: what animations cost at rest
  metric                         current          min to max    without spinners          min to max              change
  task ms                            9.0         8.0 to 10.2                 3.2          2.9 to 3.4                -5.8        ranges apart
  style ms                           2.1          1.9 to 2.5                 0.1          0.1 to 0.2                -2.0        ranges apart
  style recalcs                       11            10 to 13                   2              2 to 3                  -9        ranges apart
  layouts                              0              0 to 0                   0              0 to 0                   0
  load average                     30.37         20.53 to 50               33.16         20.53 to 50               +2.79      ranges overlap
```

In that run the spinners accounted for about 6 ms of main-thread time and 9
style recalculations in each two idle seconds, and neither arm ran a layout.
"ranges apart" means the two arms' minimum-to-maximum ranges do not intersect.
"ranges overlap" means they do, so the change may be chance.

`--without` takes a switch (`animations`, `spinners`, `shimmer`, or `nothing`,
which runs the same arm twice to show how far equal runs differ) or CSS of your
own, as in `--without '.ws-row-actions { transition: none }'`. To measure a code
change, save a report with `--output` before the change and pass that file to
`--baseline` after it.

To add a scenario, page, switch, or metric, add an entry to its table at the top
of `scripts/perf.mjs`. A new page also needs a fixture in `gallery/perf/`.

### Queue motion lab

The [queue motion lab](../prototypes/queue-motion/README.md) tests the queue's
motion outside the Workstreams page. When its BB file link opens in an external
browser on the BB machine, Workstreams launches the built lab on an isolated
loopback origin so named presets can use browser storage. The BB file preview
cannot save presets; copy its settings before using **Open in external browser**
and paste the copied hash into the browser address to restore them.

### Standalone design system gallery

Run `npm run gallery` and open the local URL printed by Vite to browse the
Workstreams design system outside BB. The development-only app in `gallery/`
imports the plugin's actual components and vendored BB controls and is not
registered or shipped in the plugin. Build a static copy with
`npm run gallery:build`. It writes `gallery/dist/index.html` and
`gallery/dist/sidebar.html`, each a single file with its script, styles, fonts,
and icons inline, so you can open them directly from disk with no server.
`npm run build` runs it after building the plugin, so the pages stay current
whenever the plugin is rebuilt.

The gallery includes foundations, a **Primitives** group, work identity,
settings, overlays, and recap and question playgrounds. Its **Sidebar
playground** opens a separate development-only page with side-by-side Trial and
Current examples, configurable row treatments, and independent connecting lines
for the Workstreams section, shared parents, workstreams, categories, and child
threads. Trial starts with the plugin's sidebar defaults, drawn from its
geometry, typography, and preferences; reset returns to those defaults. Sidebar
width is a shared preview control because BB owns the actual width. Experimental
treatments with no app counterpart keep their own settings. Line controls set
visibility, width, color, indent, and spacing. Changes and expandable state can
be shared in the URL; fragments from older playground settings URLs can be
applied to this page. The examples use the plugin's thread rows and workstream
names with local fixtures, while the alternative grouping and layout treatments
are simulated. Workstream and status colors use the playground's light and dark
fixtures, not your live BB settings. Nothing writes to BB or ships in the
plugin.

The playground batches real thread rows and workstream names into one React
update per affected preview. Trial-only settings leave Current untouched; focus
and sort update both previews, while width, theme, and bounds update their
styling without rebuilding rows. Each preview keeps its own collapse and
lower-tier state.

Settings and overlay actions show their latest outcome after interaction, with
earlier actions in an optional disclosure. Question presets cover freeform and
multi-question forms, submission states, and retained answers; recap presets add
artifacts, hashes, long content, and awaited-agent states. Color choices use the
production token generator and reset when you leave the example. The standalone
theme supplies neutral registry aliases and a Purple fixture from Workstreams'
default **Automatic** color; it is not a live BB theme.

The Primitives group documents the small pieces the plugin's components share,
one page each with its variants side by side: status dot, count pill, key chip,
section heading, and menu classes. They live in `src/app/primitives/`, and the
sidebar, Home screen, queue, Organize, and settings use them directly.

Gallery configuration sits in panels labeled **Gallery controls**. Frames
labeled **Live example** identify the demonstrated components and link to their
production sources. Interaction outcomes, action history, generated CSS, and
source disclosures sit outside those frames. Controls inside a live frame belong
to the demonstrated component, such as a settings switch or a question's answer
choices.

Use the theme and preview-width controls to inspect the components, and open
each example's source disclosure to see its imports. Preview width resizes the
live examples, not gallery configuration or documentation. Overlay presentation
can follow the viewport or use the registry's compact-view override; a drawer
preview does not emulate touch media queries or a soft keyboard. The
introduction preview fills the selected width: Wide uses the available space,
Narrow caps it at 640px, and Phone caps it at 360px. All three fit within the
page. Navigation links preserve the selected page in the URL hash.

Examples use synthetic data and local state. The standalone host cannot send
messages, change threads, upload attachments, or call the Workstreams server. It
supplies a development theme and Markdown renderer; BB-specific host behavior
still needs verification inside BB. Reply examples show the current renderer,
not the target presentation described in
[docs/design-system.md](design-system.md).

### Tests and verification

`npm test` runs domain, server, DOM interaction, and browser layout tests. The
browser tests require Chromium (install it with
`npx playwright-core install chromium`) or a Chrome executable in `CHROME_PATH`;
ordinary runs skip them if neither is available. The optional real-snapshot test
requires `WORKSTREAMS_SNAPSHOT`. Paid model evaluations and the plugin
activation smoke check run separately.

Tests use up to eight worker processes with isolated VM test contexts and
reusable compiled dependency code. Each process owns its native modules. DOM
tests use jsdom; layout checks use real Chrome with a fresh browser context per
test. Server fixtures use real, disposable SQLite databases with synchronous
disk flushing disabled; they cover transactions, migrations, and reopening
storage, not recovery after power loss. Fake worlds copy an empty current-schema
image into each fresh database. Real migrations produce that image once per test
module, and plugin installation still verifies the migration ledger. Migration
and storage-boundary tests use `createTestPluginHost` to start from an empty
database. Fixture tests compare the cloned schema and hashes with a fresh
migration and check isolation, rollback, reopen, and cleanup.

Gallery browser scenarios run in separate specimen, sidebar playground, and
built-from-disk files. Each development server uses a separate dependency cache.
Specimen and playground files run up to five scenarios concurrently, each in a
fresh browser context. Each file starts a browser server and kills it during
teardown.

Vitest caches transformed modules between runs with
`experimental.fsModuleCache`. Heading settlement and preview-loop tests advance
fake time past their observation intervals. Compositing tests finish finite
entrance animations before tracing the running loop; Braille tracing covers a
full 800 ms cycle.

Component tests mount the real component through the SDK harness without loading
unrelated UI surfaces. `tests/app/registration.test.tsx` checks the plugin's
production slot bindings, feature order, and new-thread integration. Sidebar
action tests use `sidebar-action-fixture.tsx` when broader list wiring is not
under test; it still mounts the real `ThreadList` for snooze, menu, and group
actions. Consolidated cases keep negative controls and cross-group states that
make their assertions discriminating. Sidebar fixtures omit Up Next and Recents
unless the case requests `mountWithBands`. Related gestures and display variants
can share a mounted scenario; keep failure, cancellation, and ownership
boundaries explicit. Ranking policy matrices belong in domain tests, with
representative UI cases checking rendering and interactions.

Stateful UI rules also run through production headless interfaces:
`src/app/sidebar/upNextState.ts` plans Up Next's selected-row anchor and
expanded rows, and `src/app/page/activityLoader.ts` owns Activity's pagination
and request invalidation. Their tests drive state changes and deferred responses
without mounting a page. DOM tests cover the React boundary: selection and
Snooze, pagination controls, filter changes, realtime refresh, and effect
cleanup. The Activity wiring test supplies a small loader result; the headless
tests exercise the real loader with full pages. Sidebar row presentation, count
preferences, archive ancestry, band sorting, tree folding, and batch snooze
membership run headlessly through `src/app/sidebar/{presentation,rows}.ts`.
Grouping policy matrices live in
`tests/domain/{groups,nested-groups,project}.test.ts`; sidebar integration tests
keep representative rendering and interaction cases. Native row shortcuts,
Archive, disclosure, and realtime preferences are tested on a single real row
through the SDK harness, without mounting the whole sidebar. Keep these tests in
`npm test`, not a separate fast suite.

Run `npm run test:benchmark -- --runs 5 --output-dir /tmp/workstreams-benchmark`
to measure full-suite wall-clock time, including npm and Vitest startup. The
command saves each test report and log plus `benchmark.json` with
machine/runtime information and min/median/p95/max timings. It exits nonzero if
a test fails, a browser layout test is skipped, or any run takes ten seconds or
longer. Dependencies and Chrome must already be installed; each run starts a
fresh process, keeps existing transform caches, and executes every test again.
Add `--workers 12` to compare a different worker count without changing the
Vitest configuration. Benchmark samples include load averages before and after
each run; compare timings under similar machine load. To check order
independence, run `npm test -- --sequence.shuffle --sequence.seed=104729`.

The app draws with its color tokens (`src/app/theme/tokens.css`) and BB's theme
variables; `tests/app/color-lint.test.ts` fails on Tailwind palette classes and
color literals in `src/app`.

Then run the repository's `scripts/bb-plugin-smoke` against this package to
verify activation in an isolated throwaway BB server. Opt-in model evaluations
live in [eval/README.md](../eval/README.md) (they make paid model calls and are
not part of the unit test suite). The
[reply comparison](../eval/README.md#reply-comparison) compares **Answer and
format in one step**, **Show the answer as written**, and **Answer first, format
in a second step** on one code-inspection task. Both steps that choose UI blocks
receive the same worked examples. Results show whether the format is valid, how
many UI blocks were used, whether broken text was found, and whether the meaning
was kept. The default command previews the experiment without paid calls. See
[PLUGIN_OVERVIEW.md](../PLUGIN_OVERVIEW.md) and
[docs/organization.md](organization.md) for architectural details. See
[docs/design-system.md](design-system.md) for the BB visual foundation and
Workstreams' semantic colors, components, and layout idioms.
