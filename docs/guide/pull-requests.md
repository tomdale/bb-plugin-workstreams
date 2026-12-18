# Chapter 4: Shipping and Reviewing Pull Requests

Pull request work spans three phases: authoring and updating PRs, reviewing
other people's code, and tracking CI and review activity until merge.
Workstreams connects all three directly to your threads so you can inspect
diffs, approve exact GitHub payloads, step through review findings, and hand off
post-publish monitoring without polling GitHub tabs.

![Approving a pull request and stepping through multi-finding PR review feedback](../media/pr-approval-and-review.webp)

## Tracking PRs across every Workstreams surface

Any thread can link one or more GitHub pull requests, regardless of its
workstream. Workstreams links PRs automatically or on demand:

- **Automatic linking:** When a prompt, reply, or recap cites a PR URL (or an
  explicit `owner/repo#N` / unambiguous `PR #N` reference to an already-tracked
  PR) that the thread is actively working on, Workstreams links it automatically
  while ignoring incidental mentions in pasted logs or background references.
  Opening an update via `RequestPullRequestApproval` links the PR as well.
- **Manual or agent linking:** Agents are instructed to run
  `bb workstreams pr track <url> --role author|review|related` for every open PR
  they open or work on. You can also click **Link pull request** in a thread's
  **Info** tab or run `bb workstreams pr track` from a terminal.

Once tracked, Workstreams shows the PR's status consistently everywhere you
look:

- **Sidebar rows:** A compact badge displays the status-colored branch glyph and
  `#number` (plus `+N` when a thread links more than one). When a thread links
  multiple PRs, the badge shows the most urgent one (reviews you owe appear
  first in amber, followed by ready, failing, running, waiting, draft, merged,
  and closed). Hover or focus the badge for a popover with title, repository,
  check summary, and review decision; click to open GitHub. Hide sidebar badges
  anytime under **Settings → Workstreams → GitHub → Show pull request badges in
  sidebar** while keeping tracking active everywhere else.
- **Inside the thread:** Linked PRs appear under **Pull requests** in the thread
  context card beside the transcript (or as a strip of chips above the composer
  when the context card is hidden or narrow) and in the thread's **Info** tab.
  When an active **WatchPullRequest** subscription monitors a PR for this
  thread, the context card row shows an eye icon beside the PR number; hovering
  that icon opens a tooltip with the watch status, watched events, expiry, and
  optional note or auto-archive rule, and hovering or focusing the rest of the
  row includes the same watch summary inside the PR popover.
- **Workstream Overview:** Each thread row lists its linked PR numbers in their
  status colors with the same hover popover and click-through.

### Polling cadence and lifecycle

A connected, active machine with `gh` signed in polls each open tracked PR
automatically while at least one linked thread is unarchived (snoozed threads
still count):

- Every **`30` seconds** while checks are running or mergeability is unknown.
- Every **`60` seconds** while an active **WatchPullRequest** subscription
  monitors the PR.
- Every **`5` minutes** for quiet open PRs.

Once a PR merges or closes, Workstreams stops polling and removes its sidebar
badge `1` hour later, while keeping its last snapshot in the thread's chips,
Info tab, and `bb workstreams pr list --include-ended`.

## Opening and updating PRs (`RequestPullRequestApproval`)

Before an agent creates a new pull request (ready or draft) or edits an existing
PR's title or body on GitHub, it calls `RequestPullRequestApproval`. Workstreams
opens a dedicated approval card inline at the bottom of the enhanced response,
at the end of the timeline, or inside the **Workstreams page Queue** so nothing
publishes until you review and approve the exact payload:

1. **Inspect scope and metadata:** Check the action header (**New pull
   request**, **New draft pull request**, **Update pull request #N**, or
   **Review N pull requests**), repository, `head into base` branch routing,
   GitHub **Compare** or `#N` link, diffstat (`filesChanged`, `+additions`,
   `−deletions`), and push status (**Not pushed** flags an unpushed head). Open
   **Commits & files** to verify every commit and changed file, or click
   **Expand** for a full-height dialog.
2. **Inspect diffs on updates:** When updating an existing PR, the card opens on
   a **Changes** diff view comparing the agent's proposed title, draft flag, and
   Markdown description against what is currently live on GitHub.
3. **Edit inline before publishing:** Click the title to edit it directly,
   switch the body between **Preview**, **Edit**, and **Your edits** (diffing
   your changes against the agent's proposal), or toggle between **Ready** and
   **Draft**. Click **Reset edits** to restore the agent's draft.
4. **Step through stacked PRs:** For `2–8` stacked pull requests, a base-to-tip
   stack rail tracks how many PRs you have inspected (`1 of 3 reviewed`), flags
   broken base/head chains, and steps you through each PR with **Next: PR K of
   N** (or **Approve all N** on desktop).
5. **Approve or request revisions:** Click **Approve PR** (`Cmd/Ctrl+Enter`) to
   hand your exact final title, body, and draft flag back to the agent for
   immediate publication. Click **Request changes** to send revision notes (with
   pasted images, file attachments, or a **PR K** / **Whole stack** scope
   toggle) back without publishing. Click **Dismiss** to hide the card
   temporarily (**Show PR approval** brings it back).

After approval, the card collapses into a read-only timeline record showing the
outcome (**Approved**, **Approved with edits**, **Changes requested**,
**Dismissed**, or **Superseded**) and a **Show edits** toggle whenever you
edited the draft.

## Reviewing colleagues' PRs (`AddPullRequestReviewFinding` & `RequestPullRequestReviewApproval`)

When an agent finishes reviewing an open colleague PR, it streams findings one
by one with `AddPullRequestReviewFinding` (ordered **blocking**, then
**non-blocking**, then **questions**) and finalizes with
`RequestPullRequestReviewApproval`. Workstreams validates the live PR head SHA
and every line/range target against the checkout diff before showing a finding,
trimming minor hunk-edge spills automatically and rejecting stale heads or
out-of-diff anchors so the agent corrects them first.

### Walking through findings in the review modal

A collapsed review summary card appears at the bottom of the enhanced response
showing the PR link, reviewed commit SHA (or a moved-head notice), disposition
counts, and progress dots. Click **Review findings** (or any progress dot) to
open the wide review modal:

- **Two-column reading layout:** On screens `44rem` and wider, the left column
  holds sticky code and diffs (plus any existing GitHub review comments on that
  file so you avoid posting duplicates), while the right column shows the
  finding's **orientation**, **numbered trace steps**, **assessment**
  (disposition, origin, independent verification outcome, and suggested fix),
  and editable **draft GitHub comment**.
- **Interactive trace highlighting:** Hovering or focusing any numbered trace
  step highlights its line in the **File** viewer and loads cross-file
  references on demand.
- **Full comment editing:** Edit the draft in **Preview** or **Markdown**,
  compare **Your edits** or **Show changes**, switch the target between
  **Line**, **File**, and **Review body**, shift anchor lines across commentable
  diff lines with `[` and `]` (add `Shift` for ranges), or insert a GitHub
  `suggestion` block rendered live as a diff with **Suggest change**.
- **Discuss without losing progress:** Press `D` (or click **Discuss**) on a
  finding to ask a question or request a rewrite (for one finding or all
  undecided findings). When you send notes, Workstreams keeps every decision you
  already recorded on other findings; the agent investigates, answers inside
  each finding's reply block (or withdraws disproved findings), and reopens the
  exact same session.
- **Submitting safely:** On the **Submit review** step, choose **Comment**,
  **Request changes**, **Approve**, or **Save as pending**, refine the opening
  summary, and inspect every included comment. Workstreams enables **Request
  changes** only after an independent verifier checks every approved blocking
  finding (`confirmed` or `partly_confirmed`, never `refuted`). If you already
  have a pending GitHub review on the PR, Workstreams shows its existing draft
  comments, deduplicates matching comments automatically, and warns if a skipped
  finding already sits in that pending review.
- **Five-second Undo toast:** Clicking submit closes the review modal right away
  and shows a five-second countdown toast with an **Undo** button before
  Workstreams sends a compact summary of your decisions to the agent (clicking
  **Undo** cancels submission and reopens the modal while the thread is open).
  Right before posting, the agent runs `bb workstreams pr review-check --plan`
  to confirm the PR head has not moved and your pending review has not changed
  on GitHub, and to export the exact approved GitHub API plan to a temporary
  file.

## Triaging incoming PR comments and audit findings (`RequestReviewTriage`)

When colleagues or bots leave review comments on your pull request, or when a
local audit raises multiple issues to sort through, an agent calls
`RequestReviewTriage` instead of packing everything into a generic question
card. Workstreams opens a collapsed triage card inline below the enhanced
response (or in the **Workstreams page Queue**) showing the item count,
recommendation summary, and progress dots.

Click **Review comments** (or **Triage items**) to open the two-column modal:

- **Code alongside the comment:** For items with a file path, the left column
  displays the diff and full file from the PR commits or live workspace
  checkout. The right column displays the reviewer's original comment (with
  thread links and prior replies), the agent's assessment and rationale, and any
  commit that already fixed the item.
- **Per-item decisions:** Step through items with `J` and `K` and choose **Fix**
  (`F`), **Post reply** (`R`, when attached to a pull request), **Defer** (`L`),
  **Skip** (`S`), or **Discuss** (`D`), or press `A` to accept the agent's
  recommendation.
- **Inline reply editing and thread resolution:** Edit drafted GitHub replies in
  **Preview**, **Markdown**, or **Your edits**, and toggle **Resolve review
  thread after posting** per thread when a GitHub thread ID is present.
- **Multi-round discussion without losing progress:** When you send **Discuss**
  notes, Workstreams pauses GitHub posts and code changes while keeping your
  decisions on every other item. The agent answers inside each item's discussion
  block and reopens the same session with only the revised items.
- **Confirm with an Undo toast for GitHub writes:** The final **Confirm
  decisions** step groups replies to post (with resolution status), code fixes,
  deferred follow-ups, and skipped items. When you confirm GitHub replies, the
  modal closes right away and Workstreams shows a five-second countdown toast
  with an **Undo** button before sending your confirmation to the agent. The
  agent exports the approved `gh api` operations with
  `bb workstreams pr triage-plan`. When no GitHub replies are included,
  Workstreams sends your decisions right away.

## Hands-off PR monitoring (`WatchPullRequest`)

Instead of waking an agent on a timer every few minutes to ask "did CI finish
yet?", **WatchPullRequest** lets Workstreams watch GitHub on the server and wake
the agent whenever a watched event occurs.

With **Settings → Workstreams → GitHub → Watch opened and reviewed pull
requests** enabled (default), agents automatically subscribe to:

- **Created or contributed PRs:** `checks_failed`, `checks_settled`,
  `merge_conflicts`, `review_submitted`, `new_comments`, and `state_changed`.
- **Reviewed PRs (`COMMENT` / `REQUEST_CHANGES`):** `re_review_needed` and
  `state_changed`, monitoring until the PR merges or closes.
- **Approved PRs (`APPROVE`):** `re_review_needed` only, with
  `archiveOnClose: true` and `archiveOnTimeout: true` (skipping `state_changed`
  so merging, closing, or a 7-day timeout archives the idle thread once no
  active watch remains, instead of waking it).

### How watches behave in practice

- **Persistent per PR, multi-PR friendly:** Watching multiple PRs creates an
  independent watch for each. When a watched event matches on an open PR,
  Workstreams wakes the thread with the matched event details and watch note,
  advances the watch's baseline, and keeps the watch running until cancelled,
  expired, or the PR merges or closes.
- **Replaces noisy countdowns:** When active watches cover everything a
  **Waiting** recap waits on, the Waiting card replaces its **Next check in
  M:SS** bar with the watched PR rows, showing the watched events, note, **Check
  now** (forces an immediate refresh), and **Cancel**.
- **Respects your steering and spend caps:** Sending your own message to the
  thread cancels any queued watch wake that has not yet delivered so the agent
  never acts on stale PR activity, while active watches keep running until
  cancelled, expired, or the PR ends. Archiving the thread or dismissing the
  Waiting recap cancels watches automatically. If a usage pause threshold is
  active when a watch matches, Workstreams holds the wake until the pause lifts
  and delivers the original match once.
- **Manage watches from the CLI:** Inspect or control any thread's watches with
  `bb workstreams pr watch <url> --on <events>`,
  `bb workstreams pr watches [--check-now <watch-id>]`, and
  `bb workstreams pr unwatch <watch-id|all>`.

See the
**[Pull request watches reference](../reference.md#pull-request-watches-watchpullrequest)**
for the complete table of all `13` watch events and edge-case rules.

---

Previous:
**[Chapter 3: Answering Questions, Enhanced Responses & Waiting Agents](collaborating-with-agents.md)**
| Next: **[Chapter 5: Organizing at Scale](organizing-at-scale.md)**
