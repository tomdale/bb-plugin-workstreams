# Chapter 1: Starting and Routing Work

Every thread begins in BB's composer. Workstreams reads what you write, predicts
the lasting workstream it belongs to, applies that workstream's default project
when you have not picked one, and assigns a short title and goal once your first
turn starts.

![Starting a new thread with Automatic routing and workstream project defaults](../media/start-and-route.webp)

## Letting Automatic route as you type

In the new-thread composer, the **Workstream** control defaults to **Automatic
(`✦`)** (in BB's picker row on wide screens, or on its own strip above the
prompt on phones).

1. Start typing your request as usual.
2. Wait briefly (`250 ms`, or `900 ms` while the draft is `20` characters or
   fewer) for the fast **Name and organize as you write** model to predict the
   matching workstream and show it in the composer.
3. Press **Enter** or click send. Workstreams assigns that predicted workstream
   immediately (`composer` source) while the **Name and organize new threads**
   model runs in the background; the thread header shows **Organizing…** until
   the start call writes the thread's title and final workstream (`automatic`
   source).

### Shortcuts that skip the guess

- **Paste a GitHub PR or issue URL:** When your draft mentions up to `5` GitHub
  pull request or issue URLs and `gh` is signed in on a connected machine,
  Workstreams fetches each item's title, description, labels, branch, and
  changed files and passes them to the routing models. Fetched pull requests
  appear as clickable chips above the composer box with their status icon,
  number, and title.
- **Reference a section explicitly:** Include `@section:<id>` (a native BB
  section ID from `bb workstreams list`) in your draft to resolve straight to
  that section's workstream without a preview model call.
- **Start from a workstream header:** Click the **`＋`** (**New work in
  \<workstream\>**) button on any workstream header in the sidebar or on its
  Overview page. That opens the composer pre-seeded with that workstream
  (`inherited` source). Clicking **`＋`** on a group header hints that group so
  Workstreams picks one of its child workstreams.

## Choosing or creating a workstream yourself

When you already know where a thread belongs, open the **Workstream** picker in
the composer:

- Search existing workstreams and pick one directly.
- Type a new area name and select **New workstream "\<query\>"** inline.
- Choose **No workstream** to keep a one-off conversation under **Other** in the
  sidebar.

Picking a workstream yourself assigns the `manual` source. Workstreams respects
source priority strictly:

```text
manual  >  inherited  >  automatic  >  composer
```

- **`manual`** (chosen in the composer, sidebar, thread Info tab, Workstreams
  page, or CLI): automatic analysis never overwrites it.
- **`inherited`** (from a workstream's **`＋`** button, a forked thread, or a
  parent thread): automatic analysis changes it only if a later turn reports a
  clear scope shift, or if you accept a suggestion or preview.
- **`automatic`** (chosen by Workstreams from the thread's requests): replaces
  `composer` and earlier `automatic` choices.
- **`composer`** (the as-you-write preview): applies only until the start call
  answers.

If you later want Workstreams to resume routing a manually placed thread
automatically, open the thread's **Info** tab, click the chevron beside its
workstream, and select **Automatic** (or run
`bb workstreams thread automatic <thread-id>`).

## Working with project defaults

Workstreams pairs workstreams with BB projects so starting work in a familiar
area automatically lands in the right checkout, without ever locking you into
it.

### How project learning works

Every workstream starts with **Automatic · No project**. Workstreams watches
independent threads started in that workstream (archived threads count; child
threads, forks, plugin-created threads, hidden workers, and Personal do not).
Once at least three independent threads all use the same available BB project,
Workstreams learns that association (**Automatic · \<project\>**) without making
an extra model call.

When you later start a new thread and select that workstream (manually, via
**Automatic** routing, or via its **`＋`** button), the composer switches to the
workstream's default project automatically if you have not already picked a
project yourself. Workstreams waits for that switch to finish before sending, so
the thread starts in the right project.

### Overriding or saving a default

Workstreams tracks your workstream choice and project choice independently:

- Picking a different project keeps your workstream, while picking a different
  workstream keeps a project you chose yourself.
- When you choose both a workstream and a different project in the composer, a
  **Save as default project** button appears under the picker row. Click it to
  update that workstream's default immediately (it changes to **Saved**), or
  ignore it for a one-off thread.
- To set or disable a workstream's default project directly, open **Workstreams
  → Organize**, click the workstream, and choose a project (explicit manual
  default), **No project** (disables learning and group inheritance), or
  **Automatic** (re-enables learning).

If your recent threads consistently diverge from a learned project association,
**Project associations** on the **Organize** tab proposes updating or clearing
it so you can accept or decline in one click.

## Child threads and forks

When an agent spawns a **child thread** for separable work, Workstreams treats
the parent and its children as one unit:

- Child threads always follow their parent's workstream and nest one level under
  their parent in the sidebar, phone Home, and CLI.
- Child threads get their own title, omitting context the parent title and
  workstream already provide, without being routed independently.
- Moving, snoozing, or archiving a parent moves, snoozes, or archives its child
  threads together.
- Hidden worker threads (such as subagent or workflow workers) receive neither a
  workstream nor a title.

Forked threads and explicit `Continue from @thread:<id>` threads start by
inheriting their source thread's workstream (`inherited` source), giving the
routing model a strong hint while still allowing a real scope shift to move the
thread later.

## How titles and goals evolve over a thread's life

After each turn in a visible, non-archived thread finishes (`5 s` debounce), the
**Update threads after each turn** model updates these fields:

1. **Title:** The model writes an `-ing` verb and its subject (such as
   `Fixing webhook retry loop` or `Reviewing Phase 1 security`), aiming under
   `34` characters and stripping any leading workstream name. Workstreams
   updates the title after substantive new requests when **Keep titles current**
   is on, while ignoring control-only replies like `yes`, `ok`, or `continue`.
   If you rename a thread manually in BB, Workstreams stops rewriting that title
   until you clear it.
2. **Goal:** A concise `12–20` word sentence shown below the title in the thread
   header, stating the outcome you are working toward. Unlike a turn's recap
   headline (which reports what the last turn finished), Workstreams keeps the
   goal across testing, shipping, and review turns until your objective changes.
3. **Context digest:** Two or three internal sentences recording what the thread
   has established so later turns keep accurate routing context even when your
   follow-up message is brief.

If a follow-up request shifts the thread into a different lasting area (and its
workstream source is not `manual`), turn-end analysis moves the thread to the
matching workstream and logs the move in **Activity** with **Undo**.

---

Previous: **[User Manual Contents](README.md)** | Next:
**[Chapter 2: Working Your Queue](working-your-queue.md)**
