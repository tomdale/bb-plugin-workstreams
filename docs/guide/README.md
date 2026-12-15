# Workstreams User Manual

Workstreams helps you run many BB threads in parallel without losing track of
what needs your answer, what finished, or where each piece of work lives. You
work from a ranked queue (**Up Next**) while Workstreams titles each thread,
groups it into a lasting **workstream**, and renders interactive cards for
recaps, questions, and pull requests.

## How this manual is organized

Follow the chapters in order if you are setting up Workstreams for the first
time, or jump straight to the workflow you want to adopt:

1. **[Chapter 1: Starting and Routing Work](starting-and-routing.md)** Start new
   threads with **Automatic** routing, let workstreams learn default BB
   projects, override placement when needed, and understand how titles, goals,
   and child threads behave.
2. **[Chapter 2: Working Your Queue](working-your-queue.md)** Triage your open
   threads with **Up Next**, **Auto-advance**, **Recap cards**, the
   **Workstreams page Queue**, **Todos**, **Snooze**, **Phone Home**, and
   **Stream Deck**.
3. **[Chapter 3: Answering Questions, Enhanced Responses & Waiting Agents](collaborating-with-agents.md)**
   Work through multi-tab **AskUserQuestion** cards with verbatim artifacts,
   turn on **Enhanced responses** for scannable structured responses and Plans,
   and monitor background subagents.
4. **[Chapter 4: Shipping and Reviewing Pull Requests](pull-requests.md)** Track
   PR status across BB, approve single PRs and stacks before publication, step
   through multi-finding colleague reviews, and hand off CI and review
   monitoring to **WatchPullRequest**.
5. **[Chapter 5: Organizing at Scale](organizing-at-scale.md)** Keep dozens of
   open threads manageable using two-level **Groups**, automatic **Categories**,
   **Focus** mode, visual **Organizing suggestions**, workstream **Overview**
   tables, and **Activity** undo.
6. **[Chapter 6: Tuning Models, Controlling Spend & Troubleshooting](tuning-and-costs.md)**
   Choose AI Gateway or provider worker models, monitor spend and safety caps on
   the **Usage** tab, customize sidebar density and colors, and inspect or
   replay model decisions in **Debug UI**.

For an exhaustive table of every setting, CLI subcommand, wake event, and
technical rule, see the **[Technical Reference](../reference.md)**.

## The five-minute mental model

These core rules govern how Workstreams behaves:

- **A thread's workstream decides its sidebar section.** Workstreams creates and
  removes native BB sections automatically so they mirror your workstreams. If
  you drag a thread into a different native BB section outside Workstreams,
  Workstreams logs that outside change in **Activity** and moves the thread back
  to its workstream's section on the next pass. Move a thread by dragging it to
  another workstream, picking **Move to workstream** in its menu, or changing it
  in the thread's **Info** tab.
- **Workstreams are lasting areas; categories are temporary clusters.** A
  **workstream** holds threads (such as `Billing › Payments` or
  `Release Tools`), and a **group** holds workstreams (never threads directly,
  and groups never nest past two levels). When a workstream grows busy (6 or
  more visible threads), Workstreams adds temporary **categories** inside it to
  cluster the current batch without moving any thread out of the workstream.
  When the workstream drops to 3 or fewer threads, the categories clear
  automatically.
- **Your manual choices always win.** Workstream assignment follows the priority
  order `manual > inherited > automatic > composer`. Once you choose a
  workstream for a thread yourself, automatic analysis never moves it unless you
  switch it back to **Automatic** or accept an organizing suggestion. Likewise,
  when you rename a thread manually outside Workstreams, Workstreams stops
  rewriting its title until you clear it.
- **Structured agent tools outrank guesswork.** When an agent submits a
  `WorkstreamsRecap` card or opens an `AskUserQuestion`,
  `RequestPullRequestApproval`, or `RequestPullRequestReviewApproval` card,
  Workstreams uses those structured reports directly for the thread's status,
  headline, and next actions. Turn-end model analysis fills in a fallback status
  only when the agent did not report one.

## Where you spend your time

Workstreams surfaces its workflows across BB so you can use whichever view fits
the moment:

| Surface                                            | Best used for                                                                                                                                                                                                              |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sidebar (`Workstreams` thread list)**            | Scanning **Up Next**, **Pinned**, **Recents**, and your color-coded workstreams while staying inside your active thread.                                                                                                   |
| **Thread view (header, cards & context)**          | Reading the sticky goal header, acting on **Recap**, **Question**, and **PR** cards, inspecting enhanced responses, and checking linked pull requests.                                                                     |
| **Workstreams page (`/plugins/workstreams/home`)** | Keyboard-driven triage in **Queue**, workstream-wide tables in **Overview**, experimental todo management in **Todos** (when enabled), restructuring in **Organize**, cost monitoring in **Usage**, and **Activity** undo. |
| **Phone Home & Stream Deck**                       | Checking **Up Next** away from your desk or jumping to the next urgent thread with a physical button or dial.                                                                                                              |
| **CLI (`bb workstreams`)**                         | Scripting moves, tracking or watching pull requests, managing todos (when enabled), inspecting traces, or checking usage from a terminal or agent session.                                                                 |

## First-day setup checklist

Before diving into Chapter 1, check these defaults in **Settings →
Workstreams**:

1. **Models:** Confirm your **Analysis machine** has an AI Gateway key if you
   keep the built-in Gateway defaults (`openai/gpt-6.2-sol`,
   `anthropic/claude-sonnet-5.5`), or select a connected BB provider model
   instead.
2. **Sidebar:** Switch BB's sidebar thread list to **Workstreams**. Leave **Up
   Next**, **Recents**, **Snoozed**, **Archived**, and **Pull requests** enabled
   until you see how your daily thread volume looks.
3. **Usage limits:** Check **Settings → Workstreams → Usage**. By default,
   Workstreams warns at `$3/hour` (`$10/day`) and pauses model calls at
   `$10/hour` (`$30/day`) or `500` requests/hour so a runaway loop cannot run up
   unexpected spend.

---

Next: **[Chapter 1: Starting and Routing Work](starting-and-routing.md)**
