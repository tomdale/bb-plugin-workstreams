import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import { PullRequestCardRow } from "../../src/app/pullRequests/ThreadPullRequests";
import { ThreadChip } from "../../src/app/thread/ThreadChip";
import { WorkstreamButton } from "../../src/app/thread/ThreadWorkstream";
import type { ThreadStatus } from "../../src/domain/presentation";
import {
  GalleryActivity,
  Section,
  Stage,
  Variant,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import {
  GALLERY_FIXED_NOW,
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
          align="center"
          label="Thread workstream controls"
          sources={["src/app/thread/ThreadWorkstream.tsx"]}
          source={threadContextSource}
        >
          <Variants minWidth="13rem">
            <Variant label="Automatic">
              <WorkstreamButton
                label="Core Storage › Caching"
                isAutomatic
                onClick={() => record("Opened workstream picker (Automatic)")}
              />
            </Variant>
            <Variant label="Moved manually">
              <WorkstreamButton
                label="Workstreams: Gallery"
                isAutomatic={false}
                provenance="manual"
                onClick={() => record("Opened workstream picker (Manual)")}
              />
            </Variant>
            <Variant label="Inherited">
              <WorkstreamButton
                label="Release Tools"
                isAutomatic
                provenance="inherited"
                onClick={() => record("Opened workstream picker (Inherited)")}
              />
            </Variant>
            <Variant label="Fork (read-only)">
              <WorkstreamButton
                label="Core Storage › Caching"
                isAutomatic
                isFork
                disabled
              />
            </Variant>
            <Variant label="Classifying">
              <WorkstreamButton label={null} isAutomatic isClassifying />
            </Variant>
            <Variant label="No workstream">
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
        <Stage sources={["src/app/thread/ThreadChip.tsx"]}>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {threadChipStates.map((item) => (
              <ThreadChip
                key={item.id}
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
            ))}
          </div>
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
    </FixedClock.Provider>
  );
}

export const threadContextExample: GalleryExample = {
  id: "thread-context",
  title: "Thread context",
  group: "Components",
  description:
    "Thread workstream buttons, inline thread reference chips, and context card pull request rows.",
  render: () => <ThreadContextExample />,
};
