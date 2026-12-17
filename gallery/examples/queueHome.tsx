import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import { HomeRow } from "../../src/app/home/HomeRow";
import "../../src/app/home/home.css";
import {
  Answers,
  Heading,
  ThreadActions,
  ThreadCard,
  threadFrame,
} from "../../src/app/page/queue/QueueItem";
import type { QueueCard } from "../../src/app/page/queue/card";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze";
import { cn } from "@/lib/utils";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  Variant,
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

type QueuePreset = "review" | "blocked" | "needs";

const queuePresets = [
  { value: "review", label: "Ready for review" },
  { value: "blocked", label: "Blocked" },
  { value: "needs", label: "Needs input" },
] as const satisfies readonly { value: QueuePreset; label: string }[];

const cardsByPreset: Record<
  QueuePreset,
  {
    path: string;
    hue: number;
    title: string;
    card: QueueCard;
    answers: readonly string[];
  }
> = {
  review: {
    path: "Core Storage › Caching",
    hue: 47,
    title: "Migrate session cache invalidation to commit hook",
    card: {
      kind: "recap",
      recap: {
        id: "q-recap-review",
        turnId: "t1",
        at: GALLERY_FIXED_NOW - 12 * MINUTE_MS,
        state: "complete",
        headline:
          "Moved cache eviction into the post-commit hook with overlapping write/read regression coverage",
        latest: [
          "Added stress test covering concurrent reads during commit",
          "Zero stale reads across 5,000 simulated transaction pairs",
        ],
        review: [
          "Inspect post-commit hook registration in src/session/store.ts",
          "Approve PR #512 before merging to main",
        ],
        links: [],
        next: [],
      },
    },
    answers: [
      "Ship PR #512 to main and monitor staging latency",
      "Add a follow-up benchmark comparing p99 write latency",
    ],
  },
  blocked: {
    path: "Release Tools › Publishing",
    hue: 215,
    title: "Publish release 2.4 artifacts to npm",
    card: {
      kind: "recap",
      recap: {
        id: "q-recap-blocked",
        turnId: "t2",
        at: GALLERY_FIXED_NOW - 18 * MINUTE_MS,
        state: "blocked",
        headline: "Stopped at npm registry login without RELEASE_TOKEN",
        latest: ["Built and verified all three workspace packages"],
        review: [],
        unblock: [
          "Add RELEASE_TOKEN to the release environment secrets",
          "Reply here once the token is set to resume publishing",
        ],
        links: [],
        next: [],
      },
    },
    answers: ["Token is set — resume the release script"],
  },
  needs: {
    path: "Flag Router",
    hue: 295,
    title: "Choose rollout strategy for flag hash buckets",
    card: {
      kind: "needs",
      tone: "needs-input",
      label: "Needs input",
      line: "Should existing flag rules migrate to deterministic FNV-1a buckets in one deploy or dual-hash for one release?",
    },
    answers: [
      "Dual-hash for one release so rollout percentages stay steady",
      "Switch directly to FNV-1a buckets and note it in the changelog",
    ],
  },
};

const queueHomeSource = `import { Heading, ThreadCard, Answers, ThreadActions, threadFrame } from "../src/app/page/queue/QueueItem";
import { HomeRow } from "../src/app/home/HomeRow";

<Heading heading={{ path: "Core Storage › Caching", color: { hue: 47, level: 0 }, title }} />
<div className={cn("rounded-[11.5px] border", threadFrame(card))}>
  <ThreadCard card={card} threadId={threadId} files={null} age="12m" />
</div>
<Answers answers={answers} editable shift={false} onAnswer={onAnswer} />`;

function QueueHomeExample() {
  const [preset, setPreset] = useState<QueuePreset>("review");
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));

  const item = cardsByPreset[preset];

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Queue card"
          sources={["src/app/page/queue/QueueItem.tsx"]}
          source={queueHomeSource}
          controls={
            <Segmented<QueuePreset>
              showLabel
              label="Item state"
              value={preset}
              onChange={setPreset}
              options={queuePresets}
            />
          }
        >
          <div className="w-full max-w-[600px]">
            <Heading
              heading={{
                path: item.path,
                color: { hue: item.hue, level: 0 },
                title: item.title,
              }}
              onPath={() => record(`Opened overview: ${item.path}`)}
            />
            <div
              className={cn(
                "mt-2 rounded-[11.5px] border bg-background shadow-sm",
                threadFrame(item.card),
              )}
            >
              <ThreadCard
                card={item.card}
                threadId={`thr_queue_${preset}`}
                files={null}
                age="12m"
              />
            </div>
            <Answers
              answers={item.answers}
              editable
              shift={false}
              onAnswer={(index, edit) =>
                record(
                  `${edit ? "Editing" : "Sent"} reply ${index + 1}: ${item.answers[index]}`,
                )
              }
            />
            <ThreadActions
              archiveLeads={false}
              snoozeOpen={snoozeOpen}
              now={GALLERY_FIXED_NOW}
              snoozePrefs={DEFAULT_SNOOZE_PREFS}
              onSnoozeOpen={setSnoozeOpen}
              onReply={() => record("Opened inline reply composer")}
              onSnooze={() => {
                setSnoozeOpen(false);
                record("Snoozed item");
              }}
              onCustomSnooze={() => {
                setSnoozeOpen(false);
                record("Opened custom snooze picker");
              }}
              onArchive={() => record(`Archived: ${item.title}`)}
              onOpen={() => record(`Opened thread: ${item.title}`)}
            />
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Home phone rows"
        description="Touch-sized rows drawn by Home's Up Next, Pinned, Workstream group, and Snoozed blocks."
      >
        <Stage
          flush
          sources={["src/app/home/HomeRow.tsx", "src/app/home/home.css"]}
        >
          <Variants minWidth="18rem">
            <Variant label="Up Next (attention)">
              <div className="rounded-lg bg-background">
                <ul className="ws-home-list m-0 list-none rounded-lg border border-(--ws-needs-input-border) bg-(--ws-needs-input-surface) p-1">
                  <HomeRow
                    thread={makeSidebarThread("thr_home_1", {
                      displayTitle:
                        "Migrate session cache invalidation to commit hook",
                      isUnread: true,
                      latestAttentionAt: GALLERY_FIXED_NOW - 12 * MINUTE_MS,
                    })}
                    work={workViewOf("complete")}
                    now={GALLERY_FIXED_NOW}
                    variant="attention"
                    showMarkSlot
                    showAge
                    workstream={{
                      name: "Core Storage",
                      color: { hue: 47, level: 0 },
                    }}
                    ask="Approve PR #512 before merging to main"
                    preview={{
                      title:
                        "Migrate session cache invalidation to commit hook",
                      onClick: () => record("Opened Home Up Next row"),
                    }}
                  />
                  <HomeRow
                    thread={makeSidebarThread("thr_home_2", {
                      displayTitle: "Publish release 2.4 artifacts to npm",
                      isUnread: true,
                      latestAttentionAt: GALLERY_FIXED_NOW - 18 * MINUTE_MS,
                    })}
                    work={workViewOf("blocked")}
                    now={GALLERY_FIXED_NOW}
                    variant="attention"
                    showMarkSlot
                    showAge
                    workstream={{
                      name: "Release Tools",
                      color: { hue: 215, level: 0 },
                    }}
                    ask="Needs RELEASE_TOKEN in the release environment"
                    preview={{
                      title: "Publish release 2.4 artifacts to npm",
                      onClick: () => record("Opened Home Blocked row"),
                    }}
                  />
                </ul>
              </div>
            </Variant>
            <Variant label="Group and snoozed rows">
              <ul className="ws-home-list m-0 list-none rounded-lg border border-border bg-background p-1">
                <HomeRow
                  thread={makeSidebarThread("thr_home_3", {
                    displayTitle: "Shorten flag cache keys",
                    isPinned: true,
                    isUnread: true,
                    latestAttentionAt: GALLERY_FIXED_NOW - 26 * MINUTE_MS,
                  })}
                  work={workViewOf("needs-input")}
                  now={GALLERY_FIXED_NOW}
                  variant="group"
                  showMarkSlot
                  showAge
                  preview={{
                    title: "Shorten flag cache keys",
                    hasDraft: true,
                    onClick: () => record("Opened Home Group row"),
                  }}
                />
                <HomeRow
                  thread={makeSidebarThread("thr_home_4", {
                    displayTitle: "Wait for upstream SDK 0.7.0 release",
                    latestAttentionAt: GALLERY_FIXED_NOW - 2 * HOUR_MS,
                  })}
                  work={workViewOf("waiting")}
                  now={GALLERY_FIXED_NOW}
                  variant="snoozed"
                  showMarkSlot
                  showAge={false}
                  trailing="9:00 AM"
                  preview={{
                    title: "Wait for upstream SDK 0.7.0 release",
                    onClick: () => record("Opened Home Snoozed row"),
                  }}
                />
              </ul>
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const queueHomeExample: GalleryExample = {
  id: "queue-home",
  title: "Queue and Home",
  group: "Components",
  description:
    "Queue review cards with keyboard replies and actions, plus Home's phone-sized thread rows.",
  render: () => <QueueHomeExample />,
};
