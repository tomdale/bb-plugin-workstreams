# Workstreams for BB

Workstreams organizes parallel BB threads into lasting workstreams, keeps every
thread's **title**, **goal**, and **status** current, and ranks what needs your
attention at the top of the sidebar in **Up Next**.

![Triaging Up Next and acting on recap cards with Auto-advance](docs/media/up-next-and-recaps.webp)

When you run several coding agents at once across repositories and pull
requests, a flat chronological list buries blocked turns, open questions, and
ready reviews under background chatter. Workstreams turns your sidebar into
native BB sections grouped by area of work, pairs every finished turn with a
structured recap or interactive card, and lets you move straight through the
threads waiting on you.

## Install and quick start

Requires **BB 0.44+** and a host with **Plugin SDK 0.6.188+** for thread
actions. From a retained local checkout:

```sh
git clone https://github.com/tomdale/bb-plugin-workstreams.git
cd bb-plugin-workstreams
npm ci
npm run build
bb plugin install "$PWD" --yes
```

Path installs load from that directory, so keep the checkout on disk while the
plugin is installed. In Tom's checkout, develop inside a Workforest task and
install only from canonical `main` after integration.

Once installed:

1. Open **Settings → Workstreams → Threads** (or search `model` in the settings
   search bar) and verify the models used to name, route, and update threads.
   The built-in AI Gateway defaults use a connected BB machine with an AI
   Gateway key (`~/.pi/agent/auth.json` or `AI_GATEWAY_API_KEY`); you can also
   choose any BB provider model (see
   [Gateway vs. provider worker models](docs/reference.md#gateway-vs-provider-worker-models)).
2. Switch BB's sidebar thread list to **Workstreams**, and open **Workstreams**
   in the main navigation whenever you want to triage items one card at a time
   or reorganize workstreams and groups.
3. Start a new thread with **Automatic** selected in the composer's
   **Workstream** picker, or choose a workstream manually. After you pause
   typing, Workstreams runs the new-thread model to preview where the thread
   belongs, and reuses that answer when you send.

## Core concepts

Workstreams uses these terms consistently across the UI, CLI, and documentation:

| Term             | Meaning                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thread**       | A BB thread; the unit of work shown across the UI. Workstreams organizes visible, non-archived threads that have no visible active parent.                                                                              |
| **Child thread** | A thread another thread started for separable work. A child thread follows its parent's workstream and nests underneath it.                                                                                             |
| **Workstream**   | A lasting body of work that holds threads (such as `Checkout` or `Billing › Payments`). It appears in the sidebar as a native BB section while it holds open threads.                                                   |
| **Group**        | A top-level container for workstreams that never nests. Its name appears dimmed before its workstreams' names, and workstreams do not have to belong to a group.                                                        |
| **Category**     | An automatic, temporary cluster of threads inside a busy workstream. Categories appear at `6` visible threads, adapt as threads change, and clear at `3` or fewer.                                                      |
| **Other**        | The sidebar block for threads in the **No workstream** state.                                                                                                                                                           |
| **Source**       | Where a thread's workstream came from, in priority order: `manual > inherited > automatic`. Automatic analysis never overwrites manual choices.                                                                         |
| **Title**        | A thread's display name: an `-ing` verb and its subject ("Fixing webhook retry loop") that omits what its workstream and parent already say (`2–5` words, under `34` characters).                                       |
| **Goal**         | One sentence below the thread title describing the desired outcome, kept current across turns independent of the latest recap headline.                                                                                 |
| **Status**       | One per thread, in precedence order: **Working**, **Failed**, **Blocked**, **Needs input**, **Waiting**, **Complete**.                                                                                                  |
| **Agent recap**  | A structured end-of-turn report that an agent submits through `WorkstreamsRecap`, displayed as a card above the composer.                                                                                               |
| **Next actions** | Up to three follow-up messages on a recap card; click one to send it or `Shift+Click` to edit it in the composer.                                                                                                       |
| **Up Next**      | The ranked list of threads (and, when experimental **Todos** is on, high-priority or due todos) most worth your attention, shared across the sidebar, phone Home, the **next Up Next thread** command, and Stream Deck. |
| **Focus**        | Moves one or more workstreams to the top tier of the sidebar and narrows Up Next to their threads while those workstreams have visible threads.                                                                         |
| **Suggestion**   | A proposed change to your workstreams, groups, or thread placements. Suggestions change nothing until you accept them.                                                                                                  |
| **Organize**     | The Workstreams page tab where you edit workstreams and groups, review suggestions, manage project associations, and preview automatic moves.                                                                           |
| **Preview**      | A set of proposed moves or migration changes that you review and apply as a whole. Applied migrations save a backup of the previous state.                                                                              |
| **Activity**     | The log of automatic and outside changes Workstreams recorded; you can click **Undo** when current BB state matches the logged change.                                                                                  |

## User Manual

Read the workflow-focused manual to learn how Workstreams fits into a daily
routine with multiple parallel agents:

- **[Introduction & Getting Started](docs/guide/README.md)**: Mental model,
  first-day setup, and how the surfaces fit together.
- **[Chapter 1: Starting and Routing Work](docs/guide/starting-and-routing.md)**:
  Automatic as-you-type routing, project defaults, workstream source priority,
  child threads, and live titles and goals.
- **[Chapter 2: Working Your Queue](docs/guide/working-your-queue.md)**:
  Triaging Up Next, acting on recap cards, Auto-advance, keyboard-first triage
  in the Workstreams page, experimental Todos, Snooze presets and wake events,
  phone Home, and Stream Deck.
- **[Chapter 3: Answering Questions, Enhanced Responses & Waiting Agents](docs/guide/collaborating-with-agents.md)**:
  Multi-tab `AskUserQuestion` cards with artifacts, Enhanced responses
  (structured responses and Plans), waiting subagents, and sticky thread
  headers.
- **[Chapter 4: Shipping and Reviewing Pull Requests](docs/guide/pull-requests.md)**:
  Tracked PR badges and popovers, pre-publish PR approval cards, multi-finding
  PR review sessions, and hands-off `WatchPullRequest` subscriptions.
- **[Chapter 5: Organizing at Scale](docs/guide/organizing-at-scale.md)**:
  Two-level groups, automatic categories, Focus mode, visual organizing
  suggestions with sidebar ribbons, workstream Overviews, previews, and undoing
  changes in Activity.
- **[Chapter 6: Tuning Models, Controlling Spend & Troubleshooting](docs/guide/tuning-and-costs.md)**:
  Picking models, reading Usage and spend pause thresholds, customizing density
  and colors, and debugging with traces, replays, and the Feedback composer.

## Reference and deep dives

- **[Technical Reference](docs/reference.md)**: Complete rules, UI surface
  details, keyboard shortcuts, snooze tables, full settings reference,
  `bb workstreams` CLI reference, debug tools, and development/testing
  instructions.
- **[Organization Architecture](docs/organization.md)**: How the deterministic
  organizer reconciles BB sections, categories, and two-level groups.
- **[Usage & Spend Controls](docs/usage.md)**: How the usage ledger, spend pause
  thresholds, and anomaly flags work.
- **[Design System](docs/design-system.md)**: Visual foundation, semantic
  colors, and component idioms.
- **[Plugin Overview](PLUGIN_OVERVIEW.md)**: High-level package layout for
  contributors.
- **[Stream Deck Plugin](stream-deck/README.md)**: Optional macOS Stream Deck
  integration for Up Next keys and Stream Deck + dials.
- **[Known Issues](ISSUES.md)**: Current limitations and audit dispositions.
