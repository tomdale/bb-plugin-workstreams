# BB Workstreams for Stream Deck

A Stream Deck plugin that puts the [Workstreams](../README.md) **Up Next**
queue, workstream filtering and Focus, **Auto-advance**, snooze and archive
triage, and snoozed threads on Stream Deck keys and Stream Deck + dials.
Workstreams works the same without it.

The plugin requires Stream Deck 7.1 or later on macOS, plus BB with the
Workstreams plugin running on that Mac or on a server its `bb` CLI can reach.

## Install

From this directory:

```sh
npm ci
npm run build
npx streamdeck dev     # once: lets Stream Deck load plugins from a folder
npm run link           # links com.tomdale.bb-workstreams.sdPlugin into Stream Deck
npm run restart
```

Stream Deck runs the linked plugin directly from this folder, so rebuild after
pulling changes. To install a standalone copy, run `npm run pack` to write
`dist/com.tomdale.bb-workstreams.streamDeckPlugin` and open it in Stream Deck.

Then drag actions from the **BB Workstreams** category onto the deck.

## Key actions

- **Up Next thread**: shows one Up Next thread by position, displaying its
  sidebar mark, colored workstream name, and title. Unread threads show a solid
  dot and a bold title, while read threads show a ring and regular text. Keys at
  positions past **Threads shown** draw from the **Show N more** list. Press the
  key to open the thread in BB. Newly placed keys pick the lowest free position
  so a row of keys lists Up Next in order, and you can override that under
  **Position** in the key settings.
- **Next Up Next thread**: shows how many Up Next threads are unread or wait on
  you (Needs input, Blocked, or Ready for review), colored red when one is
  blocked and amber when one waits on you. Pressing the key runs **Workstreams:
  next Up Next thread** in each connected BB app, opening the Up Next thread
  after the one that app currently shows and wrapping to the top.
- **Auto-advance**: shows an amber ON or muted OFF toggle matching the sidebar's
  **Auto** switch. Pressing the key toggles Auto-advance after sending across
  all connected BB apps without changing macOS window focus.

## Stream Deck + dials and touch strip

Modular Encoder actions share a coordinated per-device state across the Stream
Deck + touch strip. Each dial works on its own in any slot; when placed together
on the same device, the **Workstream** dial filters **Up Next** by workstream,
scrubbing a thread on **Up Next** or **Snoozed** targets it on **Thread Triage**
for 20 seconds, and **Thread Triage** touch-hold undoes the latest snooze or
archive made within the past 15 seconds.

- **Workstream** (suggested dial 1): lists **All workstreams** followed by each
  workstream with Up Next threads (or Focus enabled) in sidebar order, showing
  the workstream color, status pill (`ALL`, `FILTER`, or `FOCUSED`), and Up Next
  thread count.
  - **Rotate**: scrubs workstreams and filters **Up Next** on the same deck to
    the selected workstream.
  - **Push + rotate**: cycles the urgency sub-filter (`All`, `On You`, or
    `Unread`).
  - **Short push** or **tap top row**: toggles **Focus** on that workstream in
    BB's sidebar (on **All workstreams**, clears active Focus or opens Next Up
    Next when no workstream is focused).
  - **Long push** or **tap body**: opens the top Up Next thread in the selected
    workstream in BB.
  - **Touch hold**: resets the deck back to **All workstreams**.
- **Up Next** (suggested dial 2): shows one thread with a workstream color
  stripe, urgency mark, title, and urgency-colored position dots. Left alone for
  20 seconds, it returns to the top of the list.
  - **Rotate**: moves through the filtered Up Next list and targets the shown
    thread on **Thread Triage**.
  - **Push + rotate** or **tap top-right badge**: cycles `All`, `On You`, and
    `Unread`.
  - **Short push** or **tap center**: opens the shown thread in BB.
  - **Tap left or right edge**: steps to the previous or next thread.
  - **Long push** or **touch hold**: quick-snoozes the shown thread using your
    default Workstreams snooze preset.
- **Thread Triage** (suggested dial 3): acts on the thread selected on **Up
  Next** or **Snoozed** during browsing, falling back to the thread currently
  open in BB (or the top Up Next thread when no thread is open).
  - **Rotate**: steps through your Workstreams snooze presets (plus **Unsnooze**
    when targeting a snoozed thread) and **Archive**.
  - **Push + rotate** or **tap the `+Events` pill**: toggles wake-on-events for
    timed snooze presets.
  - **Short push** or **tap strip**: snoozes with the shown preset, unsnoozes a
    snoozed thread, or arms **Archive** for 3 seconds (push a second time to
    archive; active running threads cannot be archived from a dial).
  - **Long push**: runs **Snooze & Next** (snoozes and opens the next Up Next
    thread), **Unsnooze & Open**, or archives immediately without the second
    confirmation push.
  - **Tap top header**: switches target between the open BB thread and the
    dialed thread when both exist, or opens the target thread in BB.
  - **Touch hold**: undoes the most recent snooze or archive made within 15
    seconds.
- **Snoozed** (suggested dial 4): lists snoozed threads ordered by soonest wake
  time (`On update` last), showing the wake time badge, workstream, title, and
  reason.
  - **Rotate**: moves through snoozed threads and targets them on **Thread
    Triage**.
  - **Push + rotate**: jumps to the first or last snoozed thread.
  - **Short push** or **touch hold**: wakes the shown thread back into Up Next.
  - **Long push**: wakes the shown thread and opens it in BB.
  - **Tap strip**: opens the snoozed thread in BB without waking it.

Keys and the **Up Next** dial omit the thread currently open in BB so each
button moves to a different thread; **Thread Triage** receives that open thread
separately so you can snooze or archive it from the deck. Opening a thread or
running Next brings the BB desktop app forward, while toggling Auto-advance or
Focus, snoozing, unsnoozing, archiving, and undoing run without changing macOS
window focus. If the plugin loses its connection, keys and dials hold the last
snapshot for 10 seconds while reconnecting before showing an offline notice.

## Connection

The plugin reads BB's server URL from `~/.bb/config.json` (or `$BB_DATA_DIR`)
and fetches Workstreams' token from `~/.bb/bin/bb plugin token workstreams`.
After `bb plugin token workstreams --rotate`, the plugin asks the CLI for the
new token once automatically. Every action exposes global **BB server** and
**Token** settings for connecting to a server the local CLI does not point at;
leave both empty to use automatic discovery.

Workstreams serves these routes under
`/api/v1/plugins/workstreams/http/stream-deck/`, each authenticated with the
token in the `x-bb-plugin-token` header:

| Route               | Purpose                                                                             |
| ------------------- | ----------------------------------------------------------------------------------- |
| `GET up-next`       | Returns the current snapshot (Up Next, open thread, workstreams, snoozes, presets). |
| `WS live`           | Workstreams sends the current snapshot on connect, then pushes each change.         |
| `POST open`         | `{ "threadId": … }` opens that thread in connected BB apps.                         |
| `POST next`         | Has each connected BB app open the next Up Next thread after its open thread.       |
| `POST snooze`       | `{ "threadId": …, "presetId"?: …, "events"?: … }` snoozes with a preset.            |
| `POST unsnooze`     | `{ "threadId": … }` wakes a snoozed thread immediately.                             |
| `POST archive`      | `{ "threadId": … }` archives an idle open thread (returns 409 while active).        |
| `POST unarchive`    | `{ "threadId": … }` restores an archived thread.                                    |
| `POST auto-advance` | `{ "enabled"?: … }` toggles or sets Auto-advance after sending.                     |
| `POST focus`        | `{ "workstreamId": … \| null }` toggles Focus on a workstream, or clears all Focus. |

[`src/domain/streamDeck.ts`](../src/domain/streamDeck.ts) defines the snapshot
wire format, and this plugin bundles that file.

## Development

```sh
npm run typecheck
npm test
npm run build
npm run validate   # checks the manifest and assets with Stream Deck's CLI
npm run watch      # rebuilds on change and restarts the linked plugin
```

The plugin writes logs to `com.tomdale.bb-workstreams.sdPlugin/logs/`. Because
Stream Deck rasterizes SVG without browser text layout, `src/render.ts` measures
text with Helvetica Neue glyph widths and wraps lines directly.
