import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import { PullRequestCardRow } from "../../src/app/pullRequests/ThreadPullRequests";
import { ThreadChip } from "../../src/app/thread/ThreadChip";
import { SimilarThreadsSectionBody } from "../../src/app/thread/ThreadContextCard";
import { WorkstreamButton } from "../../src/app/thread/ThreadWorkstream";
import type { ThreadStatus } from "../../src/domain/presentation";
import type { SimilarThreadItem } from "../../src/domain/similarThreads";
import {
  GalleryActivity,
  Section,
  Stage,
  Variant,
  VariantTable,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import {
  GALLERY_FIXED_NOW,
  HOUR_MS,
  MINUTE_MS,
  samplePrApproved,
  samplePrChangesRequested,
  samplePrDraft,
  samplePrFailing,
  sampleWatchActive,
} from "./fixtures";

const threadChipStates: readonly {
  id: string;
  title: string;
  status: ThreadStatus | null;
  workstream: string;
  hue: number;
}[] = [
  {
    id: "thr_chip_working",
    title: "Virtualize sidebar groups",
    status: "working",
    workstream: "Workstreams",
    hue: 175,
  },
  {
    id: "thr_chip_input",
    title: "Choose rollout strategy for flag buckets",
    status: "needs-input",
    workstream: "Flag Router",
    hue: 295,
  },
  {
    id: "thr_chip_blocked",
    title: "Publish release 2.4 artifacts",
    status: "blocked",
    workstream: "Release Tools",
    hue: 215,
  },
  {
    id: "thr_chip_complete",
    title: "Session cache invalidation on commit",
    status: "complete",
    workstream: "Core Storage",
    hue: 47,
  },
  {
    id: "thr_chip_waiting",
    title: "Monitor CI checks on #42",
    status: "waiting",
    workstream: "Flag Router",
    hue: 295,
  },
  {
    id: "thr_chip_failed",
    title: "Nightly benchmark upload",
    status: "failed",
    workstream: "Release Tools",
    hue: 215,
  },
  {
    id: "thr_chip_muted",
    title: "Archived design notes",
    status: null,
    workstream: "Workstreams",
    hue: 175,
  },
];

const sampleSimilarThreads: readonly SimilarThreadItem[] = [
  {
    threadId: "thr_sim_active_pr",
    projectId: "proj_flag_router",
    title: "Session cache invalidation on commit",
    status: "idle",
    isArchived: false,
    updatedAt: GALLERY_FIXED_NOW - 18 * MINUTE_MS,
    archivedAt: null,
    score: 0.68,
    reasons: ["semantic", "shared-pr"],
    goal: "Invalidate session cache entries atomically on post-commit hooks.",
    digest:
      "Moved cache invalidation into the post-commit hook so readers never see stale snapshots.",
    recap: "Moved invalidation into post-commit hook and added regression test",
    workstreamId: "ws_caching",
    workstreamName: "Core Storage › Caching",
  },
  {
    threadId: "thr_sim_active_sem",
    projectId: "proj_flag_router",
    title: "Rollout strategy for flag buckets",
    status: "idle",
    isArchived: false,
    updatedAt: GALLERY_FIXED_NOW - 2 * HOUR_MS,
    archivedAt: null,
    score: 0.37,
    reasons: ["semantic"],
    goal: "Choose a deterministic hashing scheme for incremental flag rollouts.",
    digest: "Comparing jump consistent hashing against Murmur3 bucket ranges.",
    recap: null,
    workstreamId: "ws_flags",
    workstreamName: "Flag Router",
  },
  {
    threadId: "thr_sim_arch_promoted",
    projectId: "proj_flag_router",
    title: "Benchmarking read-through cache latency",
    status: "idle",
    isArchived: true,
    updatedAt: GALLERY_FIXED_NOW - 48 * HOUR_MS,
    archivedAt: GALLERY_FIXED_NOW - 48 * HOUR_MS,
    score: 0.61,
    reasons: ["semantic", "mention"],
    goal: "Measure p99 latency under burst invalidation traffic.",
    digest:
      "Benchmarked read-through cache invalidation under burst traffic and identified write-lock contention.",
    recap: "Recorded baseline p99 latency and flagged write-lock contention",
    workstreamId: "ws_caching",
    workstreamName: "Core Storage › Caching",
  },
  {
    threadId: "thr_sim_arch_1",
    projectId: "proj_flag_router",
    title: "Auditing stale cache metrics",
    status: "idle",
    isArchived: true,
    updatedAt: GALLERY_FIXED_NOW - 120 * HOUR_MS,
    archivedAt: GALLERY_FIXED_NOW - 120 * HOUR_MS,
    score: 0.44,
    reasons: ["semantic"],
    goal: "Verify cache hit-rate counters match production telemetry.",
    digest: "Reconciled Prometheus counters against Redis keyspace stats.",
    recap: null,
    workstreamId: "ws_caching",
    workstreamName: "Core Storage › Caching",
  },
  {
    threadId: "thr_sim_arch_2",
    projectId: "proj_flag_router",
    title: "Tuning Redis connection pool limits",
    status: "idle",
    isArchived: true,
    updatedAt: GALLERY_FIXED_NOW - 216 * HOUR_MS,
    archivedAt: GALLERY_FIXED_NOW - 216 * HOUR_MS,
    score: 0.36,
    reasons: ["semantic"],
    goal: "Prevent pool exhaustion during deploys.",
    digest: "Raised idle connection timeout and capped per-worker pool size.",
    recap: null,
    workstreamId: "ws_caching",
    workstreamName: "Core Storage › Caching",
  },
];

const emptyActiveById = new Map();

const threadContextSource = `import { WorkstreamButton } from "../src/app/thread/ThreadWorkstream";
import { ThreadChip } from "../src/app/thread/ThreadChip";
import { PullRequestCardRow } from "../src/app/pullRequests/ThreadPullRequests";

<WorkstreamButton label="Core Storage › Caching" isAutomatic />
<ThreadChip threadId={threadId} />
<PullRequestCardRow pr={pr} threadId={threadId} />`;

function ThreadContextExample() {
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          flush
          label="Thread workstream controls"
          sources={["src/app/thread/ThreadWorkstream.tsx"]}
          source={threadContextSource}
        >
          <Variants minWidth="13rem">
            <Variant label="Automatic" note="Assigned by organizer" fit>
              <WorkstreamButton
                label="Core Storage › Caching"
                isAutomatic
                onClick={() => record("Opened workstream picker (Automatic)")}
              />
            </Variant>
            <Variant label="Moved manually" note="Pinned by user" fit>
              <WorkstreamButton
                label="Workstreams: Gallery"
                isAutomatic={false}
                provenance="manual"
                onClick={() => record("Opened workstream picker (Manual)")}
              />
            </Variant>
            <Variant label="Inherited" note="Copied from parent thread" fit>
              <WorkstreamButton
                label="Release Tools"
                isAutomatic
                provenance="inherited"
                onClick={() => record("Opened workstream picker (Inherited)")}
              />
            </Variant>
            <Variant label="Fork (read-only)" note="Follows source thread" fit>
              <WorkstreamButton
                label="Core Storage › Caching"
                isAutomatic
                isFork
                disabled
              />
            </Variant>
            <Variant label="Classifying" note="Analysis running" fit>
              <WorkstreamButton label={null} isAutomatic isClassifying />
            </Variant>
            <Variant label="No workstream" note="Unfiled thread" fit>
              <WorkstreamButton
                label={null}
                isAutomatic={false}
                onClick={() =>
                  record("Opened workstream picker (No workstream)")
                }
              />
            </Variant>
          </Variants>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Thread reference chips"
        description="Inline thread chips across all status tones. Hover or focus any chip to inspect its live ThreadPopover."
      >
        <Stage flush sources={["src/app/thread/ThreadChip.tsx"]}>
          <VariantTable
            rows={threadChipStates.map((item) => ({
              label:
                item.status === "working"
                  ? "Working"
                  : item.status === "needs-input"
                    ? "Needs input"
                    : item.status === "blocked"
                      ? "Blocked"
                      : item.status === "complete"
                        ? "Complete"
                        : item.status === "waiting"
                          ? "Waiting"
                          : item.status === "failed"
                            ? "Failed"
                            : "Archived / neutral",
              specimen: (
                <ThreadChip
                  threadId={item.id}
                  inline
                  preview={{
                    title: item.title,
                    status: item.status,
                    workstreamName: item.workstream,
                    popover: {
                      workstreamColor: { hue: item.hue, level: 0 },
                      projectName: "flag-router",
                      age: "14m ago",
                      linkedPrs:
                        item.status === "complete" ? [samplePrApproved] : [],
                    },
                    onClick: () => record(`Opened thread chip: ${item.title}`),
                  }}
                />
              ),
              note: item.workstream,
            }))}
            noteHeader="Workstream"
          />
        </Stage>
      </Section>

      <Section
        title="Context card pull requests"
        description="The Pull requests section inside BB's thread context card, with watch indicators and hover popovers."
      >
        <Stage sources={["src/app/pullRequests/ThreadPullRequests.tsx"]}>
          <ul className="m-0 w-full max-w-sm list-none space-y-1 rounded-lg border border-border bg-background p-2">
            {[
              { pr: samplePrFailing, watch: sampleWatchActive },
              { pr: samplePrApproved, watch: null },
              { pr: samplePrChangesRequested, watch: null },
              { pr: samplePrDraft, watch: null },
            ].map(({ pr, watch }) => (
              <PullRequestCardRow
                key={pr.id}
                pr={pr}
                threadId="thr_gallery_ctx"
                watch={watch}
                onOpen={(url) => record(`Opened PR row: ${url}`)}
              />
            ))}
          </ul>
        </Stage>
      </Section>

      <Section
        title="Context card similar threads"
        description="Active peers and high-relevance or directly linked archived matches appear in the primary list, while remaining archived matches collapse behind a toggle."
      >
        <Stage sources={["src/app/thread/ThreadContextCard.tsx"]}>
          <Variants minWidth="18rem">
            <Variant
              label="Active + promoted archived + toggle"
              note="Archived matches scoring 0.55+ stay visible; remaining archived rows collapse"
            >
              <div className="w-full max-w-[300px] rounded-lg border border-border bg-background p-2">
                <SimilarThreadsSectionBody
                  threadId="thr_gallery_similar_mixed"
                  items={sampleSimilarThreads}
                  activeById={emptyActiveById}
                  onNavigate={(id) => record(`Opened similar thread: ${id}`)}
                  onCopyReference={(ref) => record(`Copied reference: ${ref}`)}
                />
              </div>
            </Variant>
            <Variant
              label="Archived matches only"
              note="Stays compact until expanded"
            >
              <div className="w-full max-w-[300px] rounded-lg border border-border bg-background p-2">
                <SimilarThreadsSectionBody
                  threadId="thr_gallery_similar_archived_only"
                  items={sampleSimilarThreads.slice(3)}
                  activeById={emptyActiveById}
                  onNavigate={(id) => record(`Opened similar thread: ${id}`)}
                  onCopyReference={(ref) => record(`Copied reference: ${ref}`)}
                />
              </div>
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const threadContextExample: GalleryExample = {
  id: "thread-context",
  title: "Thread context",
  group: "Components",
  description:
    "Thread workstream buttons, inline thread reference chips, pull request rows, and similar threads.",
  render: () => <ThreadContextExample />,
};
