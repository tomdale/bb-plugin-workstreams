# Chapter 5: Organizing at Scale

A handful of threads are easy to scan in any list. Once you juggle forty open
threads across five areas of work, manual folder maintenance breaks down.
Workstreams separates lasting structure (**workstreams** and two-level
**groups**) from temporary clustering (**categories**), narrows your view when
you need concentration (**Focus**), and proposes structural cleanups visually
(**Suggestions**) while recording every move with **Undo**.

![Using Focus mode, automatic categories, and visual organizing suggestions](../media/organizing-and-suggestions.webp)

## Structuring lasting areas: Workstreams and Groups

Keep these boundaries in mind as your sidebar grows:

- **Workstreams hold threads.** Give each lasting body of work its own
  workstream (for example `Checkout`, `Release Tools`, or `Billing › Payments`).
  Every workstream with at least one visible, non-archived, unsnoozed thread
  appears as its own native BB section with a deterministic color. Once its last
  thread is archived or snoozed, Workstreams removes the empty section from the
  sidebar while keeping the workstream definition saved for future work.
- **Groups hold workstreams, never threads, and never nest.** Use a group to
  pair related workstreams under a shared dimmed prefix (`Billing › Payments`,
  `Billing › Invoices`). Workstreams inside the same group receive related hues
  so you can recognize them as siblings at a glance.

### Everyday sidebar organization

- **Move threads by dragging:** Drag any thread onto another workstream header
  or between rows to move it (`manual` source); its child threads follow it.
  Drop a thread in **Other** to place it in **No workstream**. Drop a thread
  onto a **group** header and Workstreams calls the new-thread model to pick the
  right workstream inside that group, then records that choice as `manual`.
- **Reorder threads or workstreams:** Drag threads within a workstream to set
  manual order (new threads arrive at the top). Use the **Sort workstreams**
  menu to switch between **Name A–Z**, **Recent activity**, and **Manual order**
  (dragging headers within their tier).
- **Fold fast:** Click a workstream or group chevron to collapse or expand it;
  **`Shift+Click`** a chevron to collapse or expand every sibling workstream or
  group at that level together.
- **Dormant workstreams:** Workstreams moves unfocused workstreams with no
  activity for `30` days and nothing needing your input into the **Dormant**
  section automatically so active areas stay near the top.

## Automatic Categories inside busy workstreams

When one workstream swells to a large active sprint, splitting it into permanent
workstreams would scatter related history. Instead, Workstreams clusters threads
inside that workstream automatically using **Categories**:

- **Creates at `6` threads:** When a workstream reaches `6` visible,
  non-archived, unsnoozed threads (including completed ones; child threads do
  not count separately), the **Arrange categories** model groups them under
  themed category headings colored with a muted version of the workstream's hue.
- **Adapts incrementally:** As threads leave, they drop straight out of their
  category. When a new thread arrives or a substantive request changes an
  existing thread's work, Workstreams runs a fast check to see whether it fits
  an existing category; if it fits, nothing else moves. Only when a thread fits
  none (or most categories shrink to single threads) does Workstreams rearrange
  the collection.
- **Clears at `3` or fewer:** Between `4` and `5` threads, Workstreams leaves
  the existing categories in place. At `3` or fewer threads, Workstreams
  discards the categories without a model call.

Categories never change a thread's workstream, color, or native BB section, and
turning off **Suggest changes** does not disable automatic categories.

## Deep work with Focus mode

When you want to block out distractions and finish one area of work, click the
**Focus** (viewfinder) button on one or more workstream headers in the sidebar
(or in a workstream's Overview **⋯** menu):

1. Focused workstreams jump to the top tier of the sidebar, with their Focus
   icon pinned visibly at the trailing edge.
2. Every other workstream, **Other**, and **Dormant** collapse behind a single
   **Show other workstreams** toggle that still summarizes how many hidden
   threads need you and how many exist in total.
3. **Up Next** narrows to threads from your focused workstreams while any of
   them has visible threads, displaying the Focus icon in the Up Next header. If
   every focused thread is running, waiting, or excluded by **Show read
   threads**, Up Next lists no threads until a focused thread becomes ready or
   you turn Focus off. When experimental **Todos** is enabled, critical and
   overdue todos still break through so urgent deadlines are never hidden by
   Focus.

Click the Focus icon again whenever you are ready to return to your full
workspace.

## Reviewing Organizing Suggestions visually

Over time, workstreams drift: two areas overlap, a workstream grows big enough
to split into a group of smaller areas, or a handful of threads sit in the wrong
place. With **Suggest changes** on (default), Workstreams watches for structural
improvements after thread membership settles and shows a count (such as
**`2 suggestions`**) on the sidebar's **Workstreams** heading. Nothing changes
until you accept.

Click the count (or open **Workstreams → Organize**) to review proposals in the
visual Suggestions modal:

- **Now vs. After accepting:** The left column lists each proposed change in one
  plain sentence (such as `"Merge Legacy Tools into Build Tools"` or
  `"Split Platform into 3 workstreams"`). The right side draws two side-by-side
  miniature diagrams of your entire sidebar: **Now** and **After accepting**
  that single suggestion, with colored ribbons connecting every moving thread to
  its destination.
- **Inspect moving threads:** Hover or focus any ribbon to see the exact thread
  titles and count moving along that path (archived threads that also move are
  counted underneath).
- **Decide quickly with the keyboard:** Step between suggestions with `J` and
  `K`, press `A` to **Accept**, or press `D` to **Decline**. Accepted
  suggestions apply immediately and keep an **Undo** button (`U`) for `6`
  seconds before dimming. Declined suggestions are remembered so Workstreams
  will not propose the exact same change again.
- **Reviewed splits:** Because a group cannot hold threads directly, converting
  an existing workstream into a group of new workstreams requires you to review
  a split showing where every active and archived thread goes.

You can also trigger a fresh suggestion pass anytime by clicking **Suggest now**
on **Workstreams → Organize** (or running `bb workstreams suggestions run`), or
review and accept suggestions from a terminal with `bb workstreams suggestions`.

## Auditing a workstream with Overview

Click any workstream header in the sidebar (or choose **Overview** from its
right-click menu or a thread's **Info** tab) to open that workstream's
**Overview** table (`/plugins/workstreams/home/overview/<workstream>`). Group
headers and **Other** have Overviews too.

Overview makes no model calls; it builds a live status table straight from
stored recaps, analysis, and linked PRs:

- Rows sort by urgency (**Blocked**, **Needs input**, **Failed**, **Working**,
  **Waiting**, **Complete**), newest turn first.
- Each row shows the thread's status mark, title, linked PR badges (with hover
  popovers), latest summary, and concrete **Next steps** (to-unblock steps, open
  question prompt, review steps, Next actions, or **Archive**).
- Fire any **Next action** or **Archive** directly from the table (`5`-second
  **Undo** receipt on sends; `Shift+Click` opens the thread without sending so
  you can edit first), or hover a row to **Pin**, **Snooze**, or **Archive**.
- Start a new thread in that workstream directly from **New work**, or
  focus/snooze the entire workstream from the header's **⋯** menu.

## Editing, batch previews, migrations, and Activity undo

Open **Workstreams → Organize** (`/plugins/workstreams/home/organize`) for full
structural control:

- **Edit workstreams and groups:** Click any workstream to edit its name, parent
  group, default project, description, and aliases (aliases help routing models
  recognize older or shorthand names), or choose **Add workstream…** or **Merge
  into…**.
- **Preview automatic moves:** Open the **⋯** menu on **Organize** and choose
  **Preview automatic moves…** (or run `bb workstreams preview`) to see where
  Workstreams would place up to `100` automatically routed visible threads under
  your current workstream tree. Workstreams moves nothing until you confirm the
  preview (valid for `30` minutes), and skips threads you placed manually.
- **Two-level migrations with backups:** If imported data ever contains
  workstreams deeper than two levels or threads sitting directly in a group,
  Workstreams pauses section changes until you run a reviewed migration
  (`bb workstreams migration preview` / `apply`). When you apply a migration,
  Workstreams saves an exportable backup of the replaced definitions and
  bindings (`bb workstreams migration backup <id>`).
- **Inspect and undo in Activity:** Open **Workstreams → Activity**
  (`/plugins/workstreams/home/activity`) for a day-grouped audit log of every
  thread start, move, retitle, workstream edit, category update, accepted
  suggestion, project association, and outside sidebar change (Workstreams keeps
  entries for `90` days or `2,000` records). Filter by workstream, action, or
  **Outside changes**, and click **Undo** on any reversible entry (or run
  `bb workstreams undo <entry-id>`) whenever current BB state still matches.

---

Previous:
**[Chapter 4: Shipping and Reviewing Pull Requests](pull-requests.md)** | Next:
**[Chapter 6: Tuning Models, Controlling Spend & Troubleshooting](tuning-and-costs.md)**
