import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import { WaitingPullRequestWatchList } from "../../src/app/composer/WaitingPullRequestWatches";
import { ThreadPullRequestBarChip } from "../../src/app/pullRequests/ThreadPullRequests";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { TAG_ICON } from "../../src/app/workstream-icon";
import { CHIP_CLASS, ChipLabel } from "../../src/app/composer/picker-options";
import "../../src/app/composer/route-picker.css";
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
  samplePrApproved,
  samplePrChangesRequested,
  samplePrDraft,
  samplePrFailing,
  sampleWatchActive,
  sampleWatchError,
  sampleWatchSpendCap,
} from "./fixtures";

type PickerMode = "auto" | "suggested" | "manual" | "none";

const pickerModes = [
  { value: "auto", label: "Automatic" },
  { value: "suggested", label: "Suggested" },
  { value: "manual", label: "Picked" },
  { value: "none", label: "No workstream" },
] as const satisfies readonly { value: PickerMode; label: string }[];

const pickerDisplay: Record<PickerMode, { label: string; auto: boolean }> = {
  auto: { label: "Automatic", auto: true },
  suggested: { label: "Core Storage", auto: true },
  manual: { label: "Workstreams: Gallery", auto: false },
  none: { label: "No workstream", auto: false },
};

const composerBannersSource = `import { ThreadPullRequestBarChip } from "../src/app/pullRequests/ThreadPullRequests";
import { WaitingPullRequestWatchList } from "../src/app/composer/WaitingPullRequestWatches";

<div className="flex flex-wrap items-center gap-1.5">
  <ThreadPullRequestBarChip pr={pr} watch={watch} />
</div>
<WaitingPullRequestWatchList watches={watches} />`;

function ComposerBannersExample() {
  const [pickerMode, setPickerMode] = useState<PickerMode>("suggested");
  const [watches, setWatches] = useState([
    sampleWatchActive,
    sampleWatchSpendCap,
    sampleWatchError,
  ]);
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));

  const display = pickerDisplay[pickerMode];

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Thread pull request composer strip"
          sources={["src/app/pullRequests/ThreadPullRequests.tsx"]}
          source={composerBannersSource}
        >
          <div className="flex w-full max-w-2xl flex-wrap items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2">
            {[
              { pr: samplePrFailing, watch: sampleWatchActive },
              { pr: samplePrApproved, watch: sampleWatchSpendCap },
              { pr: samplePrChangesRequested, watch: null },
              { pr: samplePrDraft, watch: null },
            ].map(({ pr, watch }) => (
              <ThreadPullRequestBarChip
                key={pr.id}
                pr={pr}
                watch={watch}
                onOpen={(url) => record(`Opened PR chip: ${url}`)}
              />
            ))}
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Watched pull requests"
        description="Shown in Waiting recaps when the thread watches GitHub pull request events. Check now and Cancel act locally."
      >
        <Stage sources={["src/app/composer/WaitingPullRequestWatches.tsx"]}>
          <div className="w-full max-w-xl rounded-lg border border-(--ws-waiting-border) bg-(--ws-waiting-surface) px-4 py-3">
            {watches.length ? (
              <WaitingPullRequestWatchList
                watches={watches}
                onCheck={(watch) => {
                  record(`Checked watch on ${watch.url}`);
                  return "Still watching";
                }}
                onCancel={(watch) => {
                  setWatches((current) =>
                    current.filter((item) => item.id !== watch.id),
                  );
                  record(`Cancelled watch ${watch.id}`);
                }}
              />
            ) : (
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>All sample watches cancelled.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setWatches([
                      sampleWatchActive,
                      sampleWatchSpendCap,
                      sampleWatchError,
                    ])
                  }
                >
                  Restore watches
                </Button>
              </div>
            )}
          </div>
        </Stage>
      </Section>

      <Section
        title="New thread workstream picker"
        description="The Workstream chip inserted beside BB's project and environment pickers on New thread."
      >
        <Stage
          align="center"
          sources={[
            "src/app/composer/WorkstreamPicker.tsx",
            "src/app/composer/picker-options.tsx",
          ]}
          controls={
            <Segmented<PickerMode>
              showLabel
              label="State"
              value={pickerMode}
              onChange={setPickerMode}
              options={pickerModes}
            />
          }
        >
          <Variants minWidth="12rem">
            <Variant label={display.label}>
              <div
                className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background px-1.5 py-1"
                data-ws-composer-controls=""
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Workstream: ${display.label}`}
                  data-ws-identity-control=""
                  data-ws-auto={display.auto || undefined}
                  className={CHIP_CLASS}
                  onClick={() =>
                    record(`Clicked workstream picker (${display.label})`)
                  }
                >
                  <span className="contents">
                    {display.auto ? (
                      <span className="ws-spark" aria-hidden>
                        ✦
                      </span>
                    ) : (
                      <Icon
                        name={TAG_ICON}
                        className="size-3.5 shrink-0"
                        aria-hidden
                      />
                    )}
                    <ChipLabel>{display.label}</ChipLabel>
                  </span>
                  <Icon
                    name="ChevronDown"
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </Button>
              </div>
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const composerBannersExample: GalleryExample = {
  id: "composer-banners",
  title: "Composer banners",
  group: "Components",
  description:
    "Pull request chips above the composer, watched pull request rows, and the New thread workstream picker.",
  render: () => <ComposerBannersExample />,
};
