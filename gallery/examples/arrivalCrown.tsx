import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { ArrivalCrownView } from "../../src/app/arrival/ArrivalCrownView";
import { FixedClock } from "../../src/app/clock";
import { IconButton } from "../../src/app/primitives";
import { Row } from "../../src/app/sidebar/Row";
import { ArrivalMark, StatusMark } from "../../src/app/sidebar/StatusMark";
import {
  formatArrivalSidebarCue,
  type ThreadArrival,
} from "../../src/domain/arrival";
import type { WorkView } from "../../src/domain/status";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  ToolbarButton,
  ToolbarRow,
  Variant,
  VariantTable,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import {
  GALLERY_FIXED_NOW,
  HOUR_MS,
  MINUTE_MS,
  makeSidebarThread,
  workViewOf,
} from "./fixtures";

const DAY_MS = 24 * HOUR_MS;
const NOW = GALLERY_FIXED_NOW;

/** Current titles of the threads a crown links to, keyed by thread id. */
const LINKED_TITLES: Readonly<Record<string, string>> = {
  thr_release_plan: "Plan the 2.4 release rollout",
  thr_flag_keys: "Shorten flag cache keys",
  thr_ci_monitor: "Monitor CI checks for flag normalization",
};

const resolveThreadTitle = (threadId: string) =>
  LINKED_TITLES[threadId] ?? null;

type ArrivalFixture = {
  id: string;
  label: string;
  threadTitle: string;
  arrival: ThreadArrival;
  isRunning?: boolean;
  note: string;
};

const unseenFixtures: readonly ArrivalFixture[] = [
  {
    id: "thr_arrival_background",
    label: "Background",
    threadTitle: "Audit stale feature flags",
    arrival: {
      kind: "unseen",
      at: NOW - 14 * MINUTE_MS,
      origin: { kind: "background" },
    },
    note: "Created outside the composer with no more specific origin",
  },
  {
    id: "thr_arrival_automation",
    label: "Named automation",
    threadTitle: "Bump lockfile for open security advisories",
    arrival: {
      kind: "unseen",
      at: NOW - 3 * HOUR_MS,
      origin: { kind: "automation", name: "Nightly dependency audit" },
    },
    note: "Names the automation when it differs from the thread title",
  },
  {
    id: "thr_arrival_automation_same",
    label: "Unnamed automation",
    threadTitle: "Weekly flag cleanup",
    arrival: {
      kind: "unseen",
      at: NOW - 40 * MINUTE_MS,
      origin: { kind: "automation", name: "Weekly flag cleanup" },
    },
    note: "Automation name matches the thread title, so the crown omits it",
  },
  {
    id: "thr_arrival_spawned",
    label: "Spawned from a thread",
    threadTitle: "Draft the 2.4 migration guide",
    arrival: {
      kind: "unseen",
      at: NOW - 25 * MINUTE_MS,
      origin: {
        kind: "thread",
        threadId: "thr_release_plan",
        title: "Plan the 2.4 release rollout",
      },
    },
    note: "The spawning thread is a link",
  },
  {
    id: "thr_arrival_fork",
    label: "Split off",
    threadTitle: "Benchmark the shorter cache keys",
    arrival: {
      kind: "unseen",
      at: NOW - 2 * HOUR_MS,
      origin: {
        kind: "fork",
        threadId: "thr_flag_keys",
        title: "Shorten flag cache keys",
      },
    },
    note: "Forked threads link back to their source",
  },
  {
    id: "thr_arrival_workflow",
    label: "Workflow",
    threadTitle: "Review the session cache changes",
    arrival: {
      kind: "unseen",
      at: NOW - 52 * MINUTE_MS,
      origin: { kind: "workflow" },
    },
    note: "Started by a workflow run",
  },
  {
    id: "thr_arrival_subagent",
    label: "Detached agent",
    threadTitle: "Check the narrow sidebar layout",
    arrival: {
      kind: "unseen",
      at: NOW - 8 * MINUTE_MS,
      origin: { kind: "subagent" },
    },
    note: "A background agent the user detached into its own thread",
  },
  {
    id: "thr_arrival_old_start",
    label: "Old start, recent update",
    threadTitle: "Track flaky checkout tests",
    arrival: {
      kind: "unseen",
      at: NOW - 2 * DAY_MS,
      updatedAt: NOW - 20 * MINUTE_MS,
      origin: { kind: "background" },
    },
    note: "Adds the latest update when the thread started long before it",
  },
  {
    id: "thr_arrival_running",
    label: "Still running",
    threadTitle: "Draft release notes for 2.4",
    isRunning: true,
    arrival: {
      kind: "unseen",
      at: NOW - 6 * MINUTE_MS,
      origin: { kind: "automation", name: "Release notes drafter" },
    },
    note: "Ends with “and still running” while a turn is in flight",
  },
];

const unsnoozedFixtures: readonly ArrivalFixture[] = [
  {
    id: "thr_arrival_timer_reason",
    label: "Timer, with reason",
    threadTitle: "Watch the canary error rate",
    arrival: {
      kind: "unsnoozed",
      at: NOW - 10 * MINUTE_MS,
      snoozedAt: NOW - 2 * DAY_MS,
      reason: "Check whether the canary error rate settled",
      trigger: "timer",
    },
    note: "Repeats the reason the user gave when snoozing",
  },
  {
    id: "thr_arrival_timer",
    label: "Timer, no reason",
    threadTitle: "Revisit the flag rollout schedule",
    arrival: {
      kind: "unsnoozed",
      at: NOW - 12 * MINUTE_MS,
      snoozedAt: NOW - 4 * HOUR_MS - 12 * MINUTE_MS,
      trigger: "timer",
    },
    note: "Gives the snooze length and how long ago it ended",
  },
  {
    id: "thr_arrival_event_reason",
    label: "Early wake, with reason",
    threadTitle: "Shorten flag cache keys",
    arrival: {
      kind: "unsnoozed",
      at: NOW - 3 * MINUTE_MS,
      snoozedAt: NOW - 5 * HOUR_MS,
      reason: "CI finished on #214",
      trigger: "event",
    },
    note: "A watched event ended the snooze early",
  },
  {
    id: "thr_arrival_event",
    label: "Early wake, no reason",
    threadTitle: "Publish release 2.4 artifacts",
    arrival: {
      kind: "unsnoozed",
      at: NOW - 3 * HOUR_MS,
      snoozedAt: NOW - DAY_MS - 3 * HOUR_MS,
      trigger: "event",
    },
    note: "Falls back to the snooze length",
  },
];

const staleFixtures: readonly ArrivalFixture[] = [
  {
    id: "thr_arrival_stale_pr",
    label: "Pull request watch",
    threadTitle: "Migrate session cache invalidation",
    arrival: {
      kind: "stale-active",
      at: NOW - 30 * MINUTE_MS,
      lastViewedAt: NOW - 5 * DAY_MS,
      summary: "PR #512 was approved and checks passed",
    },
    note: "Quotes the pull request watch summary that woke the thread",
  },
  {
    id: "thr_arrival_stale_actor",
    label: "Updated by another thread",
    threadTitle: "Normalize flag names",
    arrival: {
      kind: "stale-active",
      at: NOW - HOUR_MS,
      lastViewedAt: NOW - 3 * DAY_MS,
      actorThreadId: "thr_ci_monitor",
      actorTitle: "Monitor CI checks for flag normalization",
    },
    note: "The thread that sent the update is a link",
  },
  {
    id: "thr_arrival_stale",
    label: "New activity",
    threadTitle: "Document the cache eviction rules",
    arrival: {
      kind: "stale-active",
      at: NOW - 45 * MINUTE_MS,
      lastViewedAt: NOW - 2 * DAY_MS,
    },
    note: "Generic resurfacing after a day or more unviewed",
  },
];

const allFixtures = [...unseenFixtures, ...unsnoozedFixtures, ...staleFixtures];

function fixtureById(id: string): ArrivalFixture {
  return allFixtures.find((fixture) => fixture.id === id)!;
}

type LivePreset = "spawned" | "unsnoozed" | "resurfaced";
type LiveStack = "composer" | "recap";

const livePresets: Record<LivePreset, ArrivalFixture> = {
  spawned: fixtureById("thr_arrival_spawned"),
  unsnoozed: fixtureById("thr_arrival_timer_reason"),
  resurfaced: fixtureById("thr_arrival_stale_actor"),
};

const presetOptions = [
  { value: "spawned", label: "Unseen" },
  { value: "unsnoozed", label: "Unsnoozed" },
  { value: "resurfaced", label: "Resurfaced" },
] as const satisfies readonly { value: LivePreset; label: string }[];

const stackOptions = [
  { value: "composer", label: "Composer" },
  { value: "recap", label: "Recap and composer" },
] as const satisfies readonly { value: LiveStack; label: string }[];

const arrivalCrownSource = `import { ArrivalCrownView } from "../src/app/arrival/ArrivalCrownView";

<div data-app-composer="">
  <div className="flow-root">
    <ArrivalCrownView
      arrival={arrival}
      now={now}
      threadTitle={thread.displayTitle}
      isRunning={isRunning(thread)}
      resolveThreadTitle={(id) => titles.get(id) ?? null}
      onNavigateThread={(id) => navigate.toThread(id)}
      onSkip={skip}
      onDismiss={dismiss}
    />
  </div>
  <div data-follow-up-composer-anchor="">
    <form data-promptbox="">…</form>
  </div>
</div>`;

type RecordAction = (message: string) => void;

function titleOf(threadId: string): string {
  return LINKED_TITLES[threadId] ?? threadId;
}

function CrownSpecimen({
  fixture,
  record,
}: {
  fixture: ArrivalFixture;
  record: RecordAction;
}) {
  return (
    <ArrivalCrownView
      arrival={fixture.arrival}
      now={NOW}
      threadTitle={fixture.threadTitle}
      isRunning={fixture.isRunning}
      resolveThreadTitle={resolveThreadTitle}
      onNavigateThread={(id) => record(`Opened linked thread: ${titleOf(id)}`)}
      onSkip={() => record(`Skipped: ${fixture.threadTitle}`)}
      onDismiss={() => record(`Dismissed arrival: ${fixture.threadTitle}`)}
    />
  );
}

/** The fused RecapCard crown band: Next actions with a dismiss button. */
function RecapBand({ record }: { record: RecordAction }) {
  return (
    <div className="flow-root">
      <div
        className="ws-crown-stack relative w-full min-w-0"
        data-ws-composer-crown="false"
      >
        <div className="@container/crown ws-composer-crown ws-recap-crown relative w-full min-w-0 rounded-t-xl border border-b-0 border-border text-foreground shadow-lift">
          <div className="flex min-w-0 items-center gap-1.5 py-1.5 pl-2.5 pr-2">
            {["Review the migration guide", "Open the PR"].map((label) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="sm"
                className="h-[26px] shrink-0 whitespace-nowrap rounded-md border-border bg-transparent px-2.5 text-[12px] font-medium text-foreground hover:bg-state-hover"
                onClick={() => record(`Sent Next action: ${label}`)}
              >
                {label}
              </Button>
            ))}
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <IconButton
                variant="ghost"
                size="xs"
                label="Dismiss recap"
                onClick={() => record("Dismissed recap")}
              >
                <Icon name="X" aria-hidden className="size-3" />
              </IconButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A stand-in for BB's follow-up composer, with the attributes
 * `composer-crown.css` targets so crowns fuse onto it as they do in a thread.
 */
function ComposerFrame({
  crown,
  recap,
}: {
  crown?: ReactNode;
  recap?: ReactNode;
}) {
  return (
    <div data-app-composer="" className="flex w-full min-w-0 flex-col">
      {crown ? <div className="flow-root">{crown}</div> : null}
      {recap}
      <div data-follow-up-composer-anchor="" className="mt-2">
        <div
          data-promptbox=""
          className="rounded-xl border border-border bg-background px-3 py-2.5 shadow-sm"
        >
          <p className="m-0 min-h-16 text-sm text-muted-foreground">
            Ask for follow-up changes
          </p>
        </div>
      </div>
    </div>
  );
}

type UpNextSample = {
  id: string;
  title: string;
  work: WorkView;
  isUnread?: boolean;
  status?: "active" | "idle";
  indicator?: "runtime" | "none";
  subtitle?: string;
  arrival?: ArrivalFixture;
  ageMs: number;
};

const upNextSamples: readonly UpNextSample[] = [
  {
    id: "thr_upnext_needs",
    title: "Migrate session cache invalidation",
    work: workViewOf("needs-input"),
    isUnread: true,
    subtitle: "Approve PR #512 title and body before publishing",
    ageMs: 4 * MINUTE_MS,
  },
  {
    id: "thr_upnext_spawned",
    title: "Draft the 2.4 migration guide",
    work: workViewOf("complete"),
    isUnread: true,
    arrival: fixtureById("thr_arrival_spawned"),
    ageMs: 25 * MINUTE_MS,
  },
  {
    id: "thr_upnext_unsnoozed",
    title: "Watch the canary error rate",
    work: workViewOf("complete"),
    isUnread: false,
    arrival: fixtureById("thr_arrival_timer_reason"),
    ageMs: 10 * MINUTE_MS,
  },
  {
    id: "thr_upnext_stale",
    title: "Normalize flag names",
    work: workViewOf("complete"),
    isUnread: true,
    arrival: fixtureById("thr_arrival_stale_actor"),
    ageMs: HOUR_MS,
  },
  {
    id: "thr_upnext_running",
    title: "Draft release notes for 2.4",
    work: workViewOf("none"),
    status: "active",
    indicator: "runtime",
    arrival: fixtureById("thr_arrival_running"),
    ageMs: 6 * MINUTE_MS,
  },
  {
    id: "thr_upnext_complete",
    title: "Shorten flag cache keys",
    work: workViewOf("complete"),
    isUnread: false,
    subtitle: "Merged #214",
    ageMs: 2 * HOUR_MS,
  },
];

function cueFor(fixture: ArrivalFixture): string {
  return formatArrivalSidebarCue(fixture.arrival, {
    now: NOW,
    threadTitle: fixture.threadTitle,
    resolveThreadTitle,
  });
}

function ArrivalCrownExample() {
  const [preset, setPreset] = useState<LivePreset>("spawned");
  const [stack, setStack] = useState<LiveStack>("recap");
  const [hidden, setHidden] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const record: RecordAction = (message) =>
    setLog((items) => [message, ...items].slice(0, 6));
  const live = livePresets[preset];

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Arrival crown on the composer"
          sources={[
            "src/app/arrival/ArrivalCrownView.tsx",
            "src/app/arrival/ArrivalCrown.tsx",
            "src/app/composer/composer-crown.css",
            "src/domain/arrival.ts",
          ]}
          source={arrivalCrownSource}
          controls={
            <ToolbarRow
              end={
                <ToolbarButton
                  disabled={!hidden}
                  onClick={() => {
                    setHidden(false);
                    record(`Reset arrival: ${live.threadTitle}`);
                  }}
                >
                  Reset
                </ToolbarButton>
              }
            >
              <Segmented<LivePreset>
                showLabel
                label="Arrival"
                value={preset}
                onChange={(next) => {
                  setPreset(next);
                  setHidden(false);
                }}
                options={presetOptions}
              />
              <Segmented<LiveStack>
                showLabel
                label="Stack"
                value={stack}
                onChange={setStack}
                options={stackOptions}
              />
            </ToolbarRow>
          }
        >
          <div className="w-[40rem] max-w-full">
            <ComposerFrame
              crown={
                hidden ? null : (
                  <ArrivalCrownView
                    arrival={live.arrival}
                    now={NOW}
                    threadTitle={live.threadTitle}
                    isRunning={live.isRunning}
                    resolveThreadTitle={resolveThreadTitle}
                    onNavigateThread={(id) =>
                      record(`Opened linked thread: ${titleOf(id)}`)
                    }
                    onSkip={() => {
                      setHidden(true);
                      record(
                        `Skipped: ${live.threadTitle}, opening the next Up Next thread`,
                      );
                    }}
                    onDismiss={() => {
                      setHidden(true);
                      record(`Dismissed arrival: ${live.threadTitle}`);
                    }}
                  />
                )
              }
              recap={stack === "recap" ? <RecapBand record={record} /> : null}
            />
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Fused compositions"
        description="The crown fuses directly onto the composer, or sits above the recap crown with one dividing line."
      >
        <Stage sources={["src/app/composer/composer-crown.css"]}>
          <Variants minWidth="22rem">
            <Variant label="On the composer">
              <ComposerFrame
                crown={
                  <CrownSpecimen
                    fixture={fixtureById("thr_arrival_fork")}
                    record={record}
                  />
                }
              />
            </Variant>
            <Variant label="Above the recap crown">
              <ComposerFrame
                crown={
                  <CrownSpecimen
                    fixture={fixtureById("thr_arrival_stale_pr")}
                    record={record}
                  />
                }
                recap={<RecapBand record={record} />}
              />
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section
        title="Unseen threads"
        description="Threads created outside the composer that the user has not opened."
      >
        <Stage flush sources={["src/domain/arrival.ts"]}>
          <VariantTable
            rows={unseenFixtures.map((fixture) => ({
              label: fixture.label,
              specimen: <CrownSpecimen fixture={fixture} record={record} />,
              note: fixture.note,
            }))}
          />
        </Stage>
      </Section>

      <Section
        title="Unsnoozed threads"
        description="Threads that woke from a snooze on their timer or on a watched event."
      >
        <Stage flush sources={["src/domain/arrival.ts"]}>
          <VariantTable
            rows={unsnoozedFixtures.map((fixture) => ({
              label: fixture.label,
              specimen: <CrownSpecimen fixture={fixture} record={record} />,
              note: fixture.note,
            }))}
          />
        </Stage>
      </Section>

      <Section
        title="Resurfaced threads"
        description="Threads with new activity after sitting unviewed for a day or more."
      >
        <Stage flush sources={["src/domain/arrival.ts"]}>
          <VariantTable
            rows={staleFixtures.map((fixture) => ({
              label: fixture.label,
              specimen: <CrownSpecimen fixture={fixture} record={record} />,
              note: fixture.note,
            }))}
          />
        </Stage>
      </Section>

      <Section
        title="Up Next rows"
        description="An arrival replaces the row's dot with the arrival mark and its subtitle with a short cue. Spinners and failure marks keep their place."
      >
        <Stage
          align="center"
          sources={[
            "src/app/sidebar/Row.tsx",
            "src/app/sidebar/StatusMark.tsx",
          ]}
        >
          <div className="w-full max-w-[300px] rounded-lg border border-border bg-sidebar p-1.5">
            {upNextSamples.map((item) => {
              const cue = item.arrival ? cueFor(item.arrival) : null;
              return (
                <Row
                  key={item.id}
                  thread={makeSidebarThread(item.id, {
                    displayTitle: item.title,
                    isUnread: Boolean(item.isUnread),
                    status: item.status ?? "idle",
                    indicator: item.indicator ?? "none",
                    latestAttentionAt: NOW - item.ageMs,
                  })}
                  depth={0}
                  active={false}
                  placement="up-next"
                  work={item.work}
                  arrivalCue={cue}
                  subtitle={cue ?? item.subtitle}
                  multiline
                  onNavigate={() => {}}
                  preview={{
                    title: item.title,
                    onOpen: () => record(`Opened: ${item.title}`),
                    onPin: () => record(`Pinned: ${item.title}`),
                    onArchive: () => record(`Archived: ${item.title}`),
                  }}
                />
              );
            })}
          </div>
        </Stage>
      </Section>

      <Section
        title="Status marks"
        description="The arrival mark beside the standard dots and rings."
      >
        <Stage flush sources={["src/app/sidebar/StatusMark.tsx"]}>
          <VariantTable
            labelHeader="Mark"
            rows={[
              {
                label: "Arrival",
                specimen: (
                  <span className="inline-flex size-4 items-center justify-center">
                    <ArrivalMark label="Arrival" />
                  </span>
                ),
                note: "Replaces a dot or ring while the thread has an arrival",
              },
              ...(
                [
                  ["Needs input (unread)", "needs-input", true],
                  ["Needs input (read)", "needs-input", false],
                  ["Complete (unread)", "complete", true],
                  ["Complete (read)", "complete", false],
                ] as const
              ).map(([label, kind, unread]) => ({
                label,
                specimen: (
                  <span className="inline-flex size-4 items-center justify-center">
                    <StatusMark
                      mark={{
                        kind,
                        label:
                          kind === "needs-input" ? "Needs input" : "Complete",
                      }}
                      isUnread={unread}
                    />
                  </span>
                ),
                note: unread ? "Solid dot while unread" : "Ring once read",
              })),
            ]}
          />
        </Stage>
      </Section>

      <Section
        title="Sidebar cues"
        description="The short cue each arrival shows in place of an Up Next row's subtitle."
      >
        <Stage flush sources={["src/domain/arrival.ts"]}>
          <VariantTable
            labelHeader="Arrival"
            specimenHeader="Cue"
            noteHeader="Thread"
            rows={allFixtures.map((fixture) => ({
              label: fixture.label,
              specimen: (
                <span className="inline-flex min-w-0 items-center gap-2 text-[12px] font-medium text-[color:var(--ws-arrival-text)]">
                  <ArrivalMark label={cueFor(fixture)} />
                  {cueFor(fixture)}
                </span>
              ),
              note: fixture.threadTitle,
            }))}
          />
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const arrivalCrownExample: GalleryExample = {
  id: "arrival-crown",
  title: "Arrival crown",
  group: "Components",
  description:
    "The line above the composer that explains why an unseen, unsnoozed, or resurfaced thread is in front of you.",
  render: () => <ArrivalCrownExample />,
};
