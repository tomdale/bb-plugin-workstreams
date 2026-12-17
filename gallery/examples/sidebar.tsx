import { useState } from "react";
import { FixedClock } from "../../src/app/clock";
import { Row, type RowSnoozeAction } from "../../src/app/sidebar/Row";
import { RowPullRequestBadge } from "../../src/app/sidebar/RowPullRequestBadge";
import { StatusMark } from "../../src/app/sidebar/StatusMark";
import { FocusIcon } from "../../src/app/sidebar/FocusIcon";
import {
  SnoozeMenuItems,
  plainMenuKit,
} from "../../src/app/snooze/SnoozeMenuItems";
import {
  pullRequestShape,
  pullRequestTone,
  threadPullRequestBadge,
} from "../../src/app/pullRequests/model";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze";
import type { SlotMark } from "../../src/domain/presentation";
import type { WorkView } from "../../src/domain/status";
import {
  GalleryActivity,
  Section,
  Segmented,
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
  makeSidebarThread,
  samplePrApproved,
  samplePrChangesRequested,
  samplePrDraft,
  samplePrFailing,
  samplePrMerged,
  workViewOf,
} from "./fixtures";

type SidebarBand = "group" | "up-next" | "recent" | "snoozed";

const bandOptions = [
  { value: "group", label: "Workstreams" },
  { value: "up-next", label: "Up Next" },
  { value: "recent", label: "Recents" },
  { value: "snoozed", label: "Snoozed" },
] as const satisfies readonly { value: SidebarBand; label: string }[];

const slotMarks: readonly {
  label: string;
  mark: SlotMark;
  unread?: boolean;
}[] = [
  { label: "Working", mark: { kind: "working", label: "Working" } },
  { label: "Waiting", mark: { kind: "waiting", label: "Waiting" } },
  {
    label: "Needs input (unread)",
    mark: { kind: "needs-input", label: "Needs input" },
    unread: true,
  },
  {
    label: "Needs input (read)",
    mark: { kind: "needs-input", label: "Needs input" },
    unread: false,
  },
  { label: "Blocked", mark: { kind: "blocked", label: "Blocked" } },
  {
    label: "Complete (unread)",
    mark: { kind: "complete", label: "Complete" },
    unread: true,
  },
  {
    label: "Complete (read)",
    mark: { kind: "complete", label: "Complete" },
    unread: false,
  },
  { label: "Failed", mark: { kind: "failed", label: "Failed" } },
];

const prBadges = [
  { label: "Approved", prs: [samplePrApproved] },
  { label: "Failing checks", prs: [samplePrFailing] },
  { label: "Changes requested", prs: [samplePrChangesRequested] },
  { label: "Draft", prs: [samplePrDraft] },
  { label: "Merged", prs: [samplePrMerged] },
  {
    label: "Multiple linked (+2)",
    prs: [samplePrFailing, samplePrApproved, samplePrDraft],
  },
] as const;

const sidebarSource = `import { Row } from "../src/app/sidebar/Row";
import { StatusMark } from "../src/app/sidebar/StatusMark";
import { RowPullRequestBadge } from "../src/app/sidebar/RowPullRequestBadge";

<Row
  thread={thread}
  depth={0}
  active={false}
  placement="up-next"
  work={{ kind: "needs-input" }}
  subtitle="Asked whether to ship the cache invalidation PR today"
  workstream={{ name: "Core Storage", color: { hue: 47, level: 0 } }}
  onNavigate={() => {}}
/>`;

function SidebarExample() {
  const [band, setBand] = useState<SidebarBand>("up-next");
  const [activeId, setActiveId] = useState("thr_gallery_review");
  const [childOpen, setChildOpen] = useState(true);
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 6));

  const snoozeFor = (title: string): RowSnoozeAction => {
    const sampleSnooze = {
      until: GALLERY_FIXED_NOW + 12 * HOUR_MS,
      attentionAt: GALLERY_FIXED_NOW - 10 * MINUTE_MS,
      at: GALLERY_FIXED_NOW - 5 * MINUTE_MS,
      events: true,
    };
    const menu = (
      <SnoozeMenuItems
        kit={plainMenuKit}
        prefs={DEFAULT_SNOOZE_PREFS}
        now={GALLERY_FIXED_NOW}
        snooze={band === "snoozed" ? sampleSnooze : undefined}
        onSnooze={() => record(`Snoozed: ${title}`)}
        onWake={() => record(`Woke: ${title}`)}
        onCustom={() => record(`Custom snooze opened: ${title}`)}
      />
    );
    return band === "snoozed"
      ? {
          kind: "wake",
          snooze: sampleSnooze,
          onWake: () => record(`Woke: ${title}`),
          menu,
        }
      : {
          kind: "snooze",
          action: "Snooze",
          prefs: DEFAULT_SNOOZE_PREFS,
          onSnooze: () => record(`Snoozed: ${title}`),
          menu,
        };
  };

  const rows: readonly {
    id: string;
    title: string;
    work: WorkView;
    isUnread?: boolean;
    isPinned?: boolean;
    status?: "active" | "idle";
    indicator?: "runtime" | "none";
    hasPendingInteraction?: boolean;
    ageMs: number;
    subtitle?: string;
    workstream?: {
      name: string;
      color: { hue: number; level: -1 | 0 | 1 };
    };
    prs?: readonly (typeof samplePrApproved)[];
    hasDraft?: boolean;
    depth?: number;
  }[] = [
    {
      id: "thr_gallery_needs",
      title: "Migrate session cache invalidation to commit hook",
      work: workViewOf("needs-input"),
      isUnread: true,
      hasPendingInteraction: true,
      ageMs: 4 * MINUTE_MS,
      subtitle: "Approve PR #512 title and body before publishing",
      workstream: { name: "Core Storage", color: { hue: 47, level: 0 } },
      prs: [samplePrApproved],
    },
    {
      id: "thr_gallery_blocked",
      title: "Publish release 2.4 artifacts to npm",
      work: workViewOf("blocked"),
      isUnread: true,
      ageMs: 18 * MINUTE_MS,
      subtitle: "Needs RELEASE_TOKEN added to the release environment",
      workstream: { name: "Release Tools", color: { hue: 215, level: 0 } },
    },
    {
      id: "thr_gallery_review",
      title: "Shorten flag cache keys",
      work: workViewOf("complete"),
      isUnread: true,
      isPinned: true,
      ageMs: 26 * MINUTE_MS,
      subtitle: "2 checks failing · 1 blocking review comment",
      workstream: { name: "Flag Router", color: { hue: 295, level: 0 } },
      prs: [samplePrFailing, samplePrChangesRequested],
    },
    {
      id: "thr_gallery_working",
      title: "Virtualize long workstream groups in sidebar",
      work: workViewOf("none"),
      status: "active",
      indicator: "runtime",
      ageMs: 2 * MINUTE_MS,
      subtitle: "Running browser scroll benchmarks",
      workstream: { name: "Workstreams", color: { hue: 175, level: 0 } },
      prs: [samplePrDraft],
    },
    {
      id: "thr_gallery_waiting",
      title: "Monitor CI checks for flag normalization fix",
      work: workViewOf("waiting"),
      ageMs: 42 * MINUTE_MS,
      subtitle: "Waiting for checks_settled on #42",
      workstream: { name: "Flag Router", color: { hue: 295, level: 0 } },
      prs: [samplePrChangesRequested],
    },
    {
      id: "thr_gallery_complete",
      title: "Scoped color token sheets for gallery previews",
      work: workViewOf("complete"),
      isUnread: false,
      hasDraft: true,
      ageMs: 2 * HOUR_MS,
      subtitle: "Merged #498 · unsent follow-up draft",
      workstream: { name: "Workstreams", color: { hue: 175, level: 0 } },
      prs: [samplePrMerged],
    },
  ];

  const isOverlayBand = band !== "group";

  return (
    <FixedClock.Provider value={GALLERY_FIXED_NOW}>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Sidebar thread rows"
          sources={[
            "src/app/sidebar/Row.tsx",
            "src/app/sidebar/StatusMark.tsx",
            "src/app/sidebar/RowPullRequestBadge.tsx",
          ]}
          source={sidebarSource}
          controls={
            <Segmented<SidebarBand>
              showLabel
              label="Band"
              value={band}
              onChange={setBand}
              options={bandOptions}
            />
          }
        >
          <div className="w-full max-w-[300px] rounded-lg border border-border bg-sidebar p-1.5">
            {rows.map((item, index) => {
              const thread = makeSidebarThread(item.id, {
                displayTitle: item.title,
                isUnread: Boolean(item.isUnread),
                isPinned: Boolean(item.isPinned),
                status: item.status ?? "idle",
                indicator: item.indicator ?? "none",
                hasPendingInteraction: Boolean(item.hasPendingInteraction),
                latestAttentionAt: GALLERY_FIXED_NOW - item.ageMs,
              });
              const hasChild = index === 2 && band === "group";
              return (
                <div key={item.id}>
                  <Row
                    thread={thread}
                    depth={0}
                    active={activeId === item.id}
                    placement={band}
                    work={item.work}
                    workstream={isOverlayBand ? item.workstream : undefined}
                    subtitle={band === "up-next" ? item.subtitle : undefined}
                    multiline={band === "up-next"}
                    context={band === "snoozed" ? "9:00 AM" : undefined}
                    snoozeAction={snoozeFor(item.title)}
                    disclosure={
                      hasChild
                        ? {
                            expanded: childOpen,
                            toggle: () => setChildOpen((open) => !open),
                          }
                        : undefined
                    }
                    onNavigate={() => {}}
                    preview={{
                      title: item.title,
                      pullRequests: item.prs,
                      hasDraft: item.hasDraft,
                      onOpen: () => {
                        setActiveId(item.id);
                        record(`Opened: ${item.title}`);
                      },
                      onPin: () =>
                        record(
                          `${item.isPinned ? "Unpinned" : "Pinned"}: ${item.title}`,
                        ),
                      onArchive: () => record(`Archived: ${item.title}`),
                      onOpenPullRequest: (url) => record(`Opened PR: ${url}`),
                    }}
                  />
                  {hasChild && childOpen ? (
                    <Row
                      thread={makeSidebarThread("thr_gallery_child", {
                        parentThreadId: item.id,
                        displayTitle: "Verify tenant isolation regression test",
                        isUnread: true,
                        latestAttentionAt: GALLERY_FIXED_NOW - 7 * MINUTE_MS,
                      })}
                      depth={1}
                      active={activeId === "thr_gallery_child"}
                      placement="group"
                      work={workViewOf("complete")}
                      snoozeAction={snoozeFor(
                        "Verify tenant isolation regression test",
                      )}
                      onNavigate={() => {}}
                      preview={{
                        title: "Verify tenant isolation regression test",
                        onOpen: () => {
                          setActiveId("thr_gallery_child");
                          record(
                            "Opened child thread: Verify tenant isolation regression test",
                          );
                        },
                        onPin: () => record("Pinned child thread"),
                        onArchive: () => record("Archived child thread"),
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="Status marks"
        description="Leading slot glyphs across thread states. Unread dots draw solid; read dots draw as hollow rings."
      >
        <Stage flush sources={["src/app/sidebar/StatusMark.tsx"]}>
          <VariantTable
            rows={[
              ...slotMarks.map((item) => ({
                label: item.label,
                specimen: (
                  <span className="inline-flex size-4 items-center justify-center">
                    <StatusMark mark={item.mark} isUnread={item.unread} />
                  </span>
                ),
                note:
                  item.mark.kind === "working"
                    ? "Spinner while the agent turn runs"
                    : item.mark.kind === "waiting"
                      ? "Pulsing indicator during background checks or watches"
                      : item.mark.kind === "blocked"
                        ? "Requires external or user intervention to continue"
                        : item.mark.kind === "failed"
                          ? "Last turn exited with an error"
                          : item.unread
                            ? "Solid dot for unread updates"
                            : "Hollow ring after the thread has been opened",
              })),
              {
                label: "Focus (off)",
                specimen: (
                  <FocusIcon
                    filled={false}
                    className="size-3.5 text-muted-foreground"
                  />
                ),
                note: "Available on hover to narrow the sidebar to one workstream",
              },
              {
                label: "Focus (on)",
                specimen: (
                  <FocusIcon filled className="size-3.5 text-foreground" />
                ),
                note: "Workstream currently pinned as the active sidebar filter",
              },
            ]}
          />
        </Stage>
      </Section>

      <Section
        title="Row pull request badges"
        description="Hover or focus any badge to open the shared PullRequestPopover; click to open on GitHub."
      >
        <Stage flush sources={["src/app/sidebar/RowPullRequestBadge.tsx"]}>
          <Variants minWidth="12rem">
            {prBadges.map(({ label, prs }) => {
              const badge = threadPullRequestBadge(prs);
              const primary = prs[0]!;
              if (!badge) return null;
              return (
                <Variant key={label} label={label} fit>
                  <div className="inline-flex items-center rounded-md border border-border bg-sidebar px-3 py-2 text-xs">
                    <RowPullRequestBadge
                      primary={primary}
                      badge={{
                        ...badge,
                        shape: pullRequestShape(primary.status),
                        tone: pullRequestTone(primary),
                      }}
                      others={prs.slice(1)}
                      onOpen={(url) => record(`Opened PR badge: ${url}`)}
                    />
                  </div>
                </Variant>
              );
            })}
          </Variants>
        </Stage>
      </Section>
    </FixedClock.Provider>
  );
}

export const sidebarExample: GalleryExample = {
  id: "sidebar-rows",
  title: "Sidebar rows",
  group: "Components",
  description:
    "Live sidebar thread rows, status marks, hover actions, and pull request badges.",
  render: () => <SidebarExample />,
};
