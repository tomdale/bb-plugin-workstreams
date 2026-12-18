# Chapter 3: Answering Questions, Enhanced Responses & Waiting Agents

Long agent turns used to mean reading walls of Markdown, copying snippets into
the composer to answer three questions at once, and periodically checking
whether background workers finished. Workstreams turns those interactions into
structured, non-blocking cards while leaving BB's composer unlocked whenever you
want to steer freely.

![Stepping through a multi-tab AskUserQuestion card with a verbatim artifact](../media/structured-questions.webp)

## Answering structured questions (`AskUserQuestion`)

When an agent needs a blocking decision, missing user-supplied context, or
verbatim approval (for non-PR artifacts such as an issue body, commit message,
or config snippet), it calls `AskUserQuestion`.

Nothing interrupts you mid-turn. Once the turn finishes, the question card
appears inline at the bottom of the enhanced response (or at the bottom of the
timeline when Enhanced responses are off or skipped) and inside the
**Workstreams page Queue**:

- **Multi-tab questions:** A single card can ask `1–4` focused questions in
  tabs, each supporting single-select or multi-select options with number-key
  shortcuts (`1`–`4`) and optional live Markdown previews when comparing layouts
  or snippets.
- **Verbatim artifacts:** When an agent asks you to approve exact text, code, or
  a patch, the card displays up to `4` artifacts directly between the question
  and its options (rendered as Markdown, syntax-highlighted code, BB's diff
  viewer, or plain text). Switch to **Edit** (or click the preview text) to
  tweak Markdown, code, or plain-text artifacts inline, review **Your edits** as
  a diff, or click **Reset** to restore the original; Workstreams sends your
  edited text verbatim alongside your answer. Use the arrows beside the artifact
  title (or `←`/`→`) to step between multiple artifacts.
- **Freeform notes and attachments:** Every question includes an **Other…**
  freeform input that accepts pasted images and project file attachments. Press
  `Enter` to advance to the next tab or submit the final answer (`Shift+Enter`
  inserts a newline; on touch devices `Enter` inserts a newline).
- **Mention chips inside options:** Workstreams renders `@thread:<id>` mentions
  (with optional `#msg=<seq>` anchors) and bare `thr_<id>` thread IDs inside
  prompts, details, Markdown artifacts, or options as clickable status-tinted
  thread chips. Clicking a chip inside an option opens that thread without
  selecting the option.
- **Draft safety and non-blocking dismissal:** Workstreams auto-saves draft
  answers to `sessionStorage` (`250 ms` debounce) so switching tabs, navigating
  between the thread and the Workstreams page, or reloading BB never wipes your
  typing. Click **Dismiss** to hide the card while keeping the question open
  (**Show question** restores it), or type directly in BB's composer to
  supersede the card with your own message.
- **Compact history:** After you submit, the form collapses into a read-only
  summary card showing each question and answer. Click to expand it later
  whenever you need to re-read the original options, artifacts, or attachments.

## Reading enhanced responses and Plans (Enhanced responses)

**Enhanced responses** is an opt-in experiment (**Settings → Workstreams →
Recaps → Enhanced responses**). Turn it on and choose who writes the response:

- **Thread agent** lets the primary agent interleave Workstreams inline
  components (`ws-checks`, `ws-findings`, `ws-rows`, `ws-comparison`,
  `ws-decisions`, `ws-excerpt`, `ws-caveat`, `ws-review`, `ws-discussion`,
  `ws-list`, `ws-links`, and `ws-plan` JSON fences) directly inside its Markdown
  stream, backed by the `workstreams-response` skill and recap tool feedback,
  with no second model call. You can read the recap while BB streams the reply.
- **Presenter** (the default) turns the finished reply into a scannable
  **enhanced response** or an interactive **Plan** using the model you choose.
  You can still read the original Markdown underneath.

### What Presenter mode gives you

Instead of hunting through paragraphs for the verdict, test results, and changed
files, an enhanced response lays out the turn's answer in structured modules
tinted to the thread's workstream accent:

- **Top-ruled verdict header:** An optional short result label (such as **Ready
  for review**, **Draft ready**, or **Root cause**), a live relative timestamp
  at the right edge (switching to a calendar date after four weeks, with the
  exact local time on hover), a declarative headline, and a full-contrast
  summary. Opening a thread with a stored enhanced response scrolls you straight
  to the top of that response below the thread heading.
- **Composable modules:** Depending on what the turn produced, an enhanced
  response combines structured **prose**, compact key/value **rows**,
  **comparison** tables (highlighting a recommended row), collapsible passing
  **checks** (expanded automatically on failure), structured **findings** with
  embedded diffs and verification provenance, numbered **review** or unblock
  steps, interactive **decisions** pickers (drafting a chosen follow-up into
  BB's composer without sending), copyable code **excerpts**, **caveat**
  warnings, and clickable verification **images** (clicking opens a zoomable
  lightbox with `25%–400%` zoom and drag-to-pan).
- **Inline git diffs and commits:** Whenever an enhanced response cites a file
  modified in a referenced commit (or in the working tree on the latest
  response), Workstreams attaches a clickable `+N −N` diffstat chip that expands
  the syntax-highlighted unified patch inline. Cited commits also attach a
  collapsible toggle showing the short SHA, subject, file count, changed files,
  and links to the **Commit** side-panel tab and GitHub.
- **Opening Slack and PR context cards:** When a thread starts from a Slack
  mention/DM or opens with GitHub pull requests as task context, Workstreams
  prepends structured `slack` message cards (with avatars, mentions, and **Open
  in Slack** links) and collapsible `pull_request` context cards (diffstat,
  author, branch flow, labels, and description) to the first enhanced response.
- **Slim composer crown:** While a live enhanced response is on screen (and not
  **Waiting**), the recap card slims down into a single crown fused to the top
  of BB's composer holding **Next actions**, **Archive**, and **`×`**, with
  `recap.links` floating cleanly above it.
- **Always reversible:** Click **Show agent response** under any enhanced
  response to inspect BB's original Markdown alongside it. If BB's **Read
  aloud** plugin is active, click **Read aloud** to listen to a spoken-prose
  version of the response.

### Approving and steering Plans

When a turn proposes an implementation plan and asks for approval before acting,
Enhanced responses displays a **Plan** card (instead of an enhanced response)
with its title, summary, numbered steps and technical details, **Risks**,
**Notes**, an **Approve** button, and up to four full-width suggested replies
for questions or adjustments.

- Click **Approve** to send `Approved.` to the thread immediately.
- Click a suggested reply to steer the plan without typing from scratch.
- Sending your own message in the composer clears the pending plan buttons
  automatically.

Short plain replies (under `450` characters without links, code, lists, or
tables), bare card acknowledgements, failed turns, and child threads skip
enhanced response composition automatically so fast back-and-forth stays
instant.

## Working with Waiting states and background subagents

When an agent launches background subagents, a workflow, or a pull request watch
and reports a **Waiting** recap, you do not have to babysit the thread:

- The **Waiting** recap card lists every **Awaited agent** as a clickable thread
  chip with a live status dot polled every `4 s` (including hidden worker
  threads).
- A draining countdown bar (**Next check in M:SS**) shows when Workstreams will
  prompt the agent once to check status and report back. When active
  **WatchPullRequest** subscriptions cover everything the recap waits on,
  Workstreams pauses the timer and shows the watched PRs with **Check now** and
  **Cancel** buttons instead (covered in [Chapter 4](pull-requests.md)).
- Waiting threads stay out of the sidebar's **Up Next** card so they never
  compete with blocked or ready threads, while remaining inspectable in their
  workstream and in the **Workstreams page Queue**.
- Click **`×`** on the Waiting card (or press `D` in the Queue) to cancel the
  countdown and any active PR watches if you decide to stop waiting.
- **Tool loop guard:** If an active thread makes `5` identical tool calls in a
  row (repeating the same failure, or the same arguments with identical output),
  Workstreams stops the turn automatically so a stuck retry loop does not burn
  tokens.

## Navigating long threads with the Sticky Goal Header

Every thread opens with a sticky header displaying its **Workstream** (in its
deterministic color), **Title**, and one-sentence **Goal** so you always know
what a thread is trying to accomplish even when you return to it hours later.

- As you scroll up through history, the large heading hands off smoothly to a
  minimized title in BB's title bar (choose **Title on scroll → Minimize** or
  **Float**, plus `7` handoff animations and **Direct** vs. **Latch** scroll
  style in **Settings → Workstreams → Threads**).
- Switching away from a thread and returning restores your scroll position; if
  you were following the newest message, BB keeps the viewport scrolled to the
  bottom as the header loads.
- Open the thread's **Info** tab at any time to see its **Workstream** (click to
  jump straight to that workstream's **Overview**, or click the chevron to move
  it or return it to **Automatic**), its **Goal**, and its linked **Pull
  requests**.

---

Previous: **[Chapter 2: Working Your Queue](working-your-queue.md)** | Next:
**[Chapter 4: Shipping and Reviewing Pull Requests](pull-requests.md)**
