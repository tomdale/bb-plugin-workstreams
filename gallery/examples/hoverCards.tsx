import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import {
  PullRequestPopover,
  PullRequestPopoverBody,
} from "../../src/app/pullRequests/PullRequestPopover";
import {
  pullRequestShape,
  pullRequestTone,
} from "../../src/app/pullRequests/model";
import { ThreadChip } from "../../src/app/thread/ThreadChip";
import {
  ThreadPopoverBody,
  type ThreadChipTone,
  type ThreadPopoverPreview,
} from "../../src/app/thread/ThreadPopover";
import { Icon } from "../../components/ui/icon";
import { PULL_REQUEST_ICON } from "../../src/app/workstream-icon";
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
  samplePrApproved,
  samplePrChangesRequested,
  samplePrDraft,
  samplePrFailing,
  samplePrMerged,
  sampleWatchActive,
  sampleWatchSpendCap,
} from "./fixtures";

const prCards = [
  {
    label: "Failing checks + active watch",
    pr: samplePrFailing,
    watch: sampleWatchActive,
    others: [samplePrApproved],
  },
  {
    label: "Approved + auto-merge",
    pr: samplePrApproved,
    watch: sampleWatchSpendCap,
    others: [],
  },
  {
    label: "Changes requested + conflicts",
    pr: samplePrChangesRequested,
    watch: null,
    others: [],
  },
  {
    label: "Draft (checks running)",
    pr: samplePrDraft,
    watch: null,
    others: [],
  },
  {
    label: "Merged",
    pr: samplePrMerged,
    watch: null,
    others: [],
  },
] as const;

const threadCards: readonly {
  id: string;
  label: string;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  workstreamName: string;
  hasDraft?: boolean;
  preview: ThreadPopoverPreview;
}[] = [
  {
    id: "thr_pop_blocked",
    label: "Blocked with unblock steps",
    title: "Publish release 2.4 artifacts to npm",
    tone: "blocked",
    statusLabel: "Blocked",
    workstreamName: "Release Tools › Publishing",
    preview: {
      workstreamColor: { hue: 215, level: 0 },
      prefixColor: { hue: 210, level: -1 },
      projectName: "flag-router",
      age: "18m ago",
      recap: {
        id: "r-pop-blocked",
        turnId: "t1",
        at: GALLERY_FIXED_NOW,
        state: "blocked",
        headline:
          "Release script stopped at registry login without RELEASE_TOKEN",
        latest: [],
        review: [],
        unblock: [
          "Add RELEASE_TOKEN to the release environment secrets",
          "Re-run the release workflow from the latest commit",
        ],
        links: [],
        next: [],
      },
      linkedPrs: [samplePrFailing],
    },
  },
  {
    id: "thr_pop_review",
    label: "Complete + linked PRs",
    title: "Migrate session cache invalidation to commit hook",
    tone: "complete",
    statusLabel: "Complete",
    workstreamName: "Core Storage",
    hasDraft: true,
    preview: {
      workstreamColor: { hue: 47, level: 0 },
      projectName: "flag-router",
      categoryName: "Caching",
      age: "12m ago",
      recap: {
        id: "r-pop-review",
        turnId: "t2",
        at: GALLERY_FIXED_NOW,
        state: "complete",
        headline:
          "Moved cache eviction into the post-commit hook with overlapping write/read test coverage",
        latest: [],
        review: [
          "Inspect the post-commit callback ordering in src/session/store.ts",
          "Verify stale-read latency under concurrent writes",
        ],
        links: [],
        next: [],
      },
      linkedPrs: [samplePrApproved, samplePrChangesRequested],
    },
  },
  {
    id: "thr_pop_snoozed",
    label: "Snoozed with wake condition",
    title: "Wait for upstream SDK release before bumping engine pin",
    tone: "waiting",
    statusLabel: "Waiting",
    workstreamName: "Workstreams",
    preview: {
      workstreamColor: { hue: 175, level: 0 },
      projectName: "bb-plugin-workstreams",
      age: "2h ago",
      snooze: {
        until: GALLERY_FIXED_NOW + 18 * HOUR_MS,
        reason: "Waiting on @get-bb/plugin-sdk 0.7.0 release",
        events: true,
        attentionAt: GALLERY_FIXED_NOW - 2 * HOUR_MS,
        at: GALLERY_FIXED_NOW - 30 * 60_000,
      },
    },
  },
  {
    id: "thr_pop_input",
    label: "Needs input (pending prompt)",
    title: "Choose rollout strategy for flag hash buckets",
    tone: "needs-input",
    statusLabel: "Needs input",
    workstreamName: "Flag Router",
    preview: {
      workstreamColor: { hue: 295, level: 0 },
      projectName: "flag-router",
      age: "4m ago",
      pendingPrompt:
        "Should we migrate existing flag rules to deterministic FNV-1a buckets in one deploy or dual-hash for a week?",
      linkedPrs: [samplePrDraft],
    },
  },
];

const hoverCardsSource = `import { PullRequestPopover } from "../src/app/pullRequests/PullRequestPopover";
import { ThreadChip } from "../src/app/thread/ThreadChip";

<PullRequestPopover pr={pr} watch={watch}>
  {(trigger) => <button type="button" {...trigger}>#{pr.number}</button>}
</PullRequestPopover>
<ThreadChip threadId={threadId} />`;

function HoverCardsExample() {
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          flush
          label="Interactive hover triggers"
          sources={[
            "src/app/pullRequests/PullRequestPopover.tsx",
            "src/app/thread/ThreadPopover.tsx",
            "src/app/thread/ThreadChip.tsx",
          ]}
          source={hoverCardsSource}
        >
          <VariantTable
            labelHeader="Trigger"
            noteHeader="Popover content"
            rows={[
              ...prCards.slice(0, 3).map(({ label, pr, watch }) => {
                const shape = pullRequestShape(pr.status);
                const tone = pullRequestTone(pr);
                return {
                  label: `PR · ${label}`,
                  specimen: (
                    <PullRequestPopover
                      pr={pr}
                      watch={watch}
                      shape={shape}
                      tone={tone}
                    >
                      {(trigger) => (
                        <button
                          type="button"
                          data-tone={tone}
                          aria-describedby={trigger["aria-describedby"]}
                          className="ws-enhanced-pr-chip ws-pr-toned cursor-pointer"
                          onClick={() => {
                            trigger.close();
                            record(`Opened PR #${pr.number}`);
                          }}
                          onPointerEnter={trigger.onPointerEnter}
                          onPointerLeave={trigger.onPointerLeave}
                          onFocus={trigger.onFocus}
                          onBlur={trigger.onBlur}
                          onKeyDown={trigger.onKeyDown}
                        >
                          <span
                            className="ws-enhanced-pr-icon"
                            aria-hidden="true"
                          >
                            <Icon
                              name={PULL_REQUEST_ICON[shape]}
                              className="size-3"
                            />
                          </span>
                          <span className="ws-enhanced-pr-repo">
                            flag-router
                          </span>
                          <span className="ws-enhanced-pr-num">
                            #{pr.number}
                          </span>
                        </button>
                      )}
                    </PullRequestPopover>
                  ),
                  note: "Hover or focus to open PullRequestPopover",
                };
              }),
              ...threadCards.slice(0, 3).map((item) => ({
                label: `Thread · ${item.label}`,
                specimen: (
                  <ThreadChip
                    threadId={item.id}
                    preview={{
                      title: item.title,
                      status: item.tone === "muted" ? null : item.tone,
                      tone: item.tone,
                      statusLabel: item.statusLabel,
                      workstreamName: item.workstreamName,
                      hasDraft: item.hasDraft,
                      popover: item.preview,
                      onClick: () => record(`Opened thread: ${item.title}`),
                    }}
                  />
                ),
                note: "Hover or focus to open ThreadPopover",
              })),
            ]}
          />
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Pull request popovers"
        description="The live PullRequestPopoverBody rendered at rest across PR readiness, conflict, draft, merged, and watch states."
      >
        <Stage flush sources={["src/app/pullRequests/PullRequestPopover.tsx"]}>
          <Variants minWidth="20rem">
            {prCards.map(({ label, pr, watch, others }) => (
              <Variant key={label} label={label}>
                <div className="ws-pr-popover max-w-full">
                  <PullRequestPopoverBody
                    pr={pr}
                    watch={watch}
                    shape={pullRequestShape(pr.status)}
                    tone={pullRequestTone(pr)}
                    others={others}
                  />
                </div>
              </Variant>
            ))}
          </Variants>
        </Stage>
      </Section>

      <Section
        title="Thread popovers"
        description="The live ThreadPopoverBody rendered at rest across blocked, ready-for-review, snoozed, and needs-input states."
      >
        <Stage flush sources={["src/app/thread/ThreadPopover.tsx"]}>
          <Variants minWidth="20rem">
            {threadCards.map((item) => (
              <Variant key={item.id} label={item.label}>
                <div className="ws-pr-popover max-w-full">
                  <ThreadPopoverBody
                    threadId={item.id}
                    thread={undefined}
                    title={item.title}
                    tone={item.tone}
                    statusLabel={item.statusLabel}
                    workstreamName={item.workstreamName}
                    hasDraft={item.hasDraft}
                    preview={item.preview}
                  />
                </div>
              </Variant>
            ))}
          </Variants>
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const hoverCardsExample: GalleryExample = {
  id: "hover-cards",
  title: "Hover cards",
  group: "Components",
  description:
    "Shared thread and pull request hover popovers across sidebar rows, chips, and context cards.",
  render: () => <HoverCardsExample />,
};
