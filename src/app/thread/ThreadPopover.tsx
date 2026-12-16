/**
 * Shared hover / focus popover for thread reference chips and sidebar thread
 * rows across enhanced responses, Recap cards, Activity, model call details,
 * and the Workstreams sidebar.
 *
 * Leads with the thread's status, age, full title, and current state prose
 * (summary, open prompt, blocker + numbered unblock steps, or snooze schedule)
 * without a header divider, lists linked pull requests one per row with titles
 * and status cues, appends the Up Next ranking explanation on top-level Up
 * Next rows, and anchors organizational context (workstream in its sidebar
 * identity color + project) in a quiet footer rail.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * element navigates directly to the thread without toggling the popover. The
 * body mounts only while open so closed triggers do not subscribe to the
 * shared clock, thread records, Up Next priority state, or pull request store.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { ThreadTitle, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  relativeAgeLabel,
  STATUS_LABEL,
  type ThreadStatus,
} from "../../domain/presentation.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { itemParts, plainText, type Recap } from "../../domain/recap.ts";
import { isSnoozed, wakeSentence } from "../../domain/snooze.ts";
import { upNextKind, workView } from "../../domain/status.ts";
import { agedKind, UP_NEXT_FRESH_WINDOWS } from "../../domain/upNext.ts";
import {
  computeUpNextPriority,
  summarizeUpNextPriority,
  type UpNextFactorStrength,
} from "../../domain/upNextPriority.ts";
import { workstreamPath } from "../../domain/workstream-path.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import { DisclosureChevron } from "../Disclosure.tsx";
import { FixedClock, useClock } from "../clock.ts";
import { useDebugUi } from "../debug/debug.ts";
import { useGoalContext } from "../goalContext.ts";
import { usePrefsSelector } from "../prefs.ts";
import {
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { knownRowDetail } from "../sidebar/presentation.ts";
import { MentionText } from "../sidebar/MentionText.tsx";
import { useSidebarThreadsSelector } from "../useStableSidebarThreads.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { PULL_REQUEST_ICON, WORKSTREAM_ICON } from "../workstream-icon.ts";
import type { UnlistedThread } from "./unlistedThreads.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;
const MAX_LINKED_PRS = 3;
const MAX_UNBLOCK_STEPS = 3;

const isMouse = (event: { pointerType: string }) =>
  event.pointerType === "mouse";

const STATUS_VALUES = new Set<string>(Object.values(STATUS_LABEL));

export type ThreadChipTone = ThreadStatus | "muted";

export type ThreadPopoverTrigger = {
  readonly open: boolean;
  readonly close: () => void;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export function ThreadPopover({
  threadId,
  thread,
  unlisted,
  title,
  tone,
  statusLabel,
  side = "top",
  align = "start",
  children,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  children: (trigger: ThreadPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const [open, setOpen] = useState(false);
  const [hoverTimer] = useState(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    return {
      cancel: () => clearTimeout(id),
      schedule: (fn: () => void, delay: number) => {
        clearTimeout(id);
        id = setTimeout(fn, delay);
      },
    };
  });
  const cancel = hoverTimer.cancel;
  const schedule = (next: boolean, delay: number) =>
    hoverTimer.schedule(() => setOpen(next), delay);
  useEffect(() => cancel, [cancel]);
  const close = () => {
    cancel();
    setOpen(false);
  };

  const trigger: ThreadPopoverTrigger = {
    open,
    close,
    onPointerEnter: (event) => {
      if (isMouse(event)) schedule(true, open ? 0 : OPEN_DELAY_MS);
    },
    onPointerLeave: (event) => {
      if (isMouse(event)) schedule(false, CLOSE_DELAY_MS);
    },
    onFocus: () => {
      cancel();
      setOpen(true);
    },
    onBlur: () => {
      close();
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    },
  };

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? null : close())}>
      <Popover.Anchor asChild>{children(trigger)}</Popover.Anchor>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            {...portalScope}
            role="tooltip"
            side={side}
            align={align}
            sideOffset={6}
            collisionPadding={10}
            className="ws-pr-popover"
            onPointerEnter={cancel}
            onPointerLeave={(event) => {
              if (isMouse(event)) schedule(false, CLOSE_DELAY_MS);
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <ThreadPopoverBody
              threadId={threadId}
              thread={thread}
              unlisted={unlisted}
              title={title}
              tone={tone}
              statusLabel={statusLabel}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

function cleanDistinct(
  raw: string | null | undefined,
  ...exclude: (string | null | undefined)[]
): string | null {
  if (!raw) return null;
  const cleaned = plainText(raw).trim();
  if (!cleaned || STATUS_VALUES.has(cleaned)) return null;
  for (const item of exclude) {
    if (item && cleaned === item.trim()) return null;
  }
  return cleaned;
}

function summarizeThread(
  thread: PluginSidebarThread | undefined,
  analysis: StoredAnalysis | undefined,
  recap: Recap | null | undefined,
  pendingPrompt: string | undefined,
  title: string,
  hasUnblockSteps: boolean,
): string | null {
  const candidates: (string | null | undefined)[] = [];
  if (thread && !thread.isArchived) {
    const work = workView(thread, analysis, recap ?? undefined);
    candidates.push(knownRowDetail(thread, work, pendingPrompt));
  }
  if (recap) {
    candidates.push(recap.headline);
    if (recap.latest.length > 0)
      candidates.push(itemParts(recap.latest[0]!).text);
    if (!hasUnblockSteps && recap.unblock && recap.unblock.length > 0)
      candidates.push(itemParts(recap.unblock[0]!).text);
    if (recap.review.length > 0)
      candidates.push(itemParts(recap.review[0]!).text);
  }
  candidates.push(analysis?.recap, analysis?.goal, analysis?.digest);

  for (const candidate of candidates) {
    const cleaned = cleanDistinct(candidate, title);
    if (cleaned) return cleaned;
  }
  return null;
}

/** Short status cue for a linked PR row inside the thread popover. */
function threadPopoverPrCue(pr: TrackedPullRequest): string | null {
  const cue = pullRequestCue(pr);
  if (cue) return cue;
  if (pr.status === "draft") return "Draft";
  if (pr.status === "waiting") return "Waiting";
  return null;
}

function WorkstreamFooterLabel({
  name,
  color,
  prefixColor,
}: {
  name: string;
  color: WorkstreamColor | null;
  prefixColor?: WorkstreamColor;
}) {
  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      style={color ? (workstreamColorStyle(color) as CSSProperties) : undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center",
          color ? "ws-workstream-name" : "text-muted-foreground",
        )}
      >
        <Icon name={WORKSTREAM_ICON} className="size-3.5" />
      </span>
      <WorkstreamName
        name={name}
        accent={Boolean(color)}
        muted={!color}
        showSeparator
        prefixColor={prefixColor}
        className="min-w-0 text-[12px] font-medium leading-4"
      />
    </span>
  );
}

/** Mounted only while the popover is open so closed triggers stay lightweight. */
export function ThreadPopoverBody({
  threadId,
  thread,
  unlisted,
  title,
  tone,
  statusLabel,
  workstreamName: providedWorkstreamName,
  hasDraft = false,
  showUpNextReason = false,
  rotatedUpNext = false,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted?: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  /** Optional pre-resolved workstream path (e.g., from a sidebar overlay row). */
  workstreamName?: string | null;
  /** Whether the thread currently has an unsent composer draft. */
  hasDraft?: boolean;
  /** Include the Up Next ranking explanation section (for Up Next rows). */
  showUpNextReason?: boolean;
  /** True when Up Next's overlooked-thread rotation placed this thread in the last row. */
  rotatedUpNext?: boolean;
}) {
  const isArchived = Boolean(thread?.isArchived || unlisted?.isArchived);
  const goalContext = useGoalContext(
    thread && !thread.isArchived ? threadId : null,
  );
  const outsideRecord = useThreadRecordSelector(
    !thread || thread.isArchived ? threadId : null,
    (record) => record,
  );
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[threadId],
  );
  const snapshotRecap = useSharedServerStateSelector(
    (server) => server.recaps[threadId],
  );
  const pendingPrompt = useSharedServerStateSelector(
    (server) => server.pendingQuestionPrompts?.[threadId],
  );
  const snooze = useSharedServerStateSelector(
    (server) => server.snoozes[threadId],
  );
  const tree = useSharedServerStateSelector((server) => server.tree);
  const recap =
    thread && !thread.isArchived ? snapshotRecap : outsideRecord?.recap;
  const projectId = thread?.projectId ?? unlisted?.projectId ?? null;
  const projectName = useSidebarThreadsSelector(
    useCallback(
      ({ projects }) =>
        projectId && projectId !== "proj_personal"
          ? (projects.find((p) => p.id === projectId)?.name ?? null)
          : null,
      [projectId],
    ),
  );
  const sectionId = thread?.sectionId ?? null;
  const sectionName = useSidebarThreadsSelector(
    useCallback(
      ({ sections }) =>
        sectionId
          ? (sections.find((s) => s.id === sectionId)?.name ?? null)
          : null,
      [sectionId],
    ),
  );

  // Resolve full workstream path (Parent › Child) and its sidebar identity color.
  const workstreamId =
    (sectionId ? (tree?.groups?.[sectionId] ?? sectionId) : null) ??
    outsideRecord?.assignment.workstreamId ??
    null;
  const workstreamNode =
    workstreamId && tree?.workstreams
      ? tree.workstreams.find((item) => item.id === workstreamId)
      : undefined;
  const treeWorkstreamName =
    workstreamNode && tree?.workstreams
      ? workstreamPath(workstreamNode.id, tree.workstreams)
      : null;
  const workstreamName =
    providedWorkstreamName ??
    treeWorkstreamName ??
    goalContext?.workstream?.name ??
    sectionName ??
    outsideRecord?.assignment.label ??
    null;
  const colorKey = sectionId ?? workstreamId;
  const workstreamColor: WorkstreamColor | null =
    workstreamName && colorKey && tree
      ? colorForWorkstream(colorKey, tree, workstreamNode?.id ?? workstreamId)
      : workstreamName
        ? (goalContext?.workstream?.color ?? null)
        : null;
  const prefixColor: WorkstreamColor | undefined =
    workstreamNode?.parentId && tree
      ? colorForWorkstream(
          workstreamNode.parentId,
          tree,
          workstreamNode.parentId,
        )
      : undefined;

  const categoryName =
    workstreamId && tree?.categories?.[workstreamId]
      ? (tree.categories[workstreamId].categories.find(({ threadIds }) =>
          threadIds.includes(threadId),
        )?.name ?? null)
      : null;

  const ageTimestamp = isArchived
    ? (thread?.archivedAt ?? thread?.latestAttentionAt ?? null)
    : (thread?.latestAttentionAt ?? null);
  const age = useClock((now) =>
    ageTimestamp ? relativeAgeLabel(ageTimestamp, now) : null,
  );
  const snoozeWake = useClock((now) =>
    !isArchived && snooze && isSnoozed(snooze, now)
      ? wakeSentence(snooze.until, now, Boolean(snooze.events))
      : null,
  );
  const linkedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );

  const effectiveTone: ThreadChipTone = snoozeWake ? "muted" : tone;
  const effectiveStatusLabel = snoozeWake ? "Snoozed" : statusLabel;
  const snoozeReason = snoozeWake ? snooze?.reason?.trim() || null : null;

  const rawUnblockSteps =
    effectiveTone === "blocked" && !isArchived && recap?.unblock
      ? recap.unblock
          .map((item) => plainText(itemParts(item).text).trim())
          .filter(Boolean)
          .slice(0, MAX_UNBLOCK_STEPS)
      : [];

  const summary = summarizeThread(
    thread,
    analysis,
    recap,
    pendingPrompt,
    title,
    rawUnblockSteps.length > 0,
  );
  const unblockSteps =
    rawUnblockSteps.length === 1 && rawUnblockSteps[0] === summary
      ? []
      : rawUnblockSteps;
  const distinctGoal = cleanDistinct(analysis?.goal, title, summary);
  const reviewCount = !isArchived && recap ? recap.review.length : 0;

  const hasBodyDetail =
    Boolean(summary) ||
    Boolean(distinctGoal) ||
    unblockSteps.length > 0 ||
    Boolean(snoozeWake) ||
    hasDraft ||
    Boolean(categoryName) ||
    reviewCount > 0;
  const hasLowerBands =
    linkedPrs.length > 0 || Boolean(showUpNextReason && thread);

  // On a sparse thread with no status label or secondary detail, place the
  // workstream context on line 1 beside the age instead of adding a footer.
  const inlineSparseContext =
    !effectiveStatusLabel && !hasBodyDetail && !hasLowerBands;

  const visiblePrs = linkedPrs.slice(0, MAX_LINKED_PRS);
  const extraPrs = linkedPrs.length - visiblePrs.length;

  const footerFallbackId =
    !thread && !workstreamName && !projectName ? threadId : null;
  const showFooter =
    !inlineSparseContext &&
    Boolean(workstreamName || projectName || footerFallbackId);

  const hasTopLine = inlineSparseContext
    ? Boolean(workstreamName || projectName || age)
    : Boolean(effectiveStatusLabel || age);

  return (
    <div className="ws-thread-toned" data-tone={effectiveTone}>
      <div className="px-3.5 py-3">
        {hasTopLine ? (
          <div className="flex items-center justify-between gap-3">
            {inlineSparseContext ? (
              workstreamName ? (
                <WorkstreamFooterLabel
                  name={workstreamName}
                  color={workstreamColor}
                  prefixColor={prefixColor}
                />
              ) : (
                <span className="min-w-0 truncate text-muted-foreground">
                  {projectName ?? "Thread"}
                </span>
              )
            ) : effectiveStatusLabel ? (
              <span className="ws-thread-pop-status shrink-0 font-medium">
                {effectiveStatusLabel}
              </span>
            ) : (
              <span />
            )}
            {age ? (
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {age}
              </span>
            ) : null}
          </div>
        ) : null}

        <p
          className={cn(
            "ws-pr-popover-title m-0 line-clamp-3 font-semibold text-foreground [overflow-wrap:anywhere] [text-wrap:balance]",
            hasTopLine && "mt-1",
          )}
        >
          {thread ? <ThreadTitle threadId={threadId} /> : title}
        </p>

        {snoozeWake ? (
          <p className="ws-pr-popover-wrap m-0 mt-1.5 font-medium text-foreground">
            {snoozeWake}
          </p>
        ) : null}

        {snoozeReason ? (
          <p className="ws-pr-popover-wrap m-0 mt-1 text-muted-foreground">
            {snoozeReason}
          </p>
        ) : null}

        {summary && summary !== snoozeReason ? (
          <p
            className={cn(
              "ws-pr-popover-wrap m-0 mt-1.5 line-clamp-4 [overflow-wrap:anywhere] [text-wrap:pretty]",
              snoozeWake ? "text-muted-foreground" : "text-foreground",
            )}
          >
            <MentionText text={summary} />
          </p>
        ) : null}

        {unblockSteps.length > 0 ? (
          <>
            <p className="m-0 mt-2 font-medium text-foreground">Needs you to</p>
            <ol className="ws-thread-pop-steps" data-ws-unblock-steps="">
              {unblockSteps.map((step, index) => (
                <li key={index}>
                  <span className="ws-thread-pop-step-num" aria-hidden="true">
                    {index + 1}.
                  </span>
                  <span className="min-w-0 text-foreground [overflow-wrap:anywhere]">
                    <MentionText text={step} />
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : null}

        {distinctGoal ? (
          <p className="ws-pr-popover-wrap m-0 mt-1.5 line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">
            <span className="mr-1 font-medium text-foreground">Goal</span>
            <MentionText text={distinctGoal} />
          </p>
        ) : null}

        {categoryName ? (
          <p className="m-0 mt-1.5 truncate text-muted-foreground">
            <span className="mr-1 font-medium text-foreground">Category</span>
            {categoryName}
          </p>
        ) : null}

        {reviewCount > 0 ? (
          <p className="m-0 mt-1.5 tabular-nums text-muted-foreground">
            <span className="mr-1 font-medium text-foreground">Review</span>
            {reviewCount} {reviewCount === 1 ? "step" : "steps"}
          </p>
        ) : null}

        {hasDraft ? (
          <div className="mt-2 flex items-center gap-1.5 text-muted-foreground">
            <Icon name="Edit" aria-hidden className="size-3 shrink-0" />
            <span>Unsent draft</span>
          </div>
        ) : null}
      </div>

      {visiblePrs.length > 0 ? (
        <div
          className="ws-pr-popover-section ws-thread-pop-prs px-3.5 py-2"
          data-ws-linked-prs=""
        >
          {visiblePrs.map((item) => {
            const cue = threadPopoverPrCue(item);
            const prTitle = item.title.trim() || item.repository;
            return (
              <div
                key={item.id}
                data-tone={pullRequestTone(item)}
                className="ws-pr-toned ws-thread-pop-pr"
              >
                <span className="ws-row-pr-icon" aria-hidden="true">
                  <Icon
                    name={PULL_REQUEST_ICON[pullRequestShape(item.status)]}
                    className="size-3.5"
                  />
                </span>
                <span className="font-medium tabular-nums text-foreground">
                  #{item.number}
                </span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {prTitle}
                </span>
                <span className="ws-pr-pop-status justify-self-end pl-1.5 font-medium whitespace-nowrap">
                  {cue ?? ""}
                </span>
              </div>
            );
          })}
          {extraPrs > 0 ? (
            <span className="ws-thread-pop-pr-more">
              +{extraPrs} more pull {extraPrs === 1 ? "request" : "requests"}
            </span>
          ) : null}
        </div>
      ) : null}

      {showUpNextReason && thread ? (
        <ThreadUpNextReasonSection
          thread={thread}
          rotatedUpNext={rotatedUpNext}
        />
      ) : null}

      {showFooter ? (
        <div
          className="ws-pr-popover-section flex items-center justify-between gap-3 px-3.5 py-2"
          data-ws-thread-popover-footer=""
        >
          {workstreamName ? (
            <WorkstreamFooterLabel
              name={workstreamName}
              color={workstreamColor}
              prefixColor={prefixColor}
            />
          ) : (
            <span className="min-w-0 truncate text-muted-foreground">
              {projectName ?? footerFallbackId}
            </span>
          )}
          {workstreamName && projectName ? (
            <span className="max-w-[45%] shrink-0 truncate text-muted-foreground">
              {projectName}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const STRENGTH_LABEL: Readonly<Record<UpNextFactorStrength, string>> = {
  3: "Strong boost",
  2: "Moderate boost",
  1: "Light boost",
};

/**
 * Compact Up Next ranking explanation mounted only when hovering a top-level
 * thread row inside the Up Next band: leads with one plain-English reason and
 * expands the placement rule plus grouped higher/lower signals on demand via
 * a `Why` disclosure. Internal machinery (Protected tier, raw score) renders
 * only when Debug UI is on.
 */
function ThreadUpNextReasonSection({
  thread,
  rotatedUpNext,
}: {
  thread: PluginSidebarThread;
  rotatedUpNext: boolean;
}) {
  const fixedNow = useContext(FixedClock);
  const minuteTick = useClock((t) => Math.floor(t / 60_000));
  const debugUi = useDebugUi();
  const [expanded, setExpanded] = useState(false);
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[thread.id],
  );
  const recap = useSharedServerStateSelector(
    (server) => server.recaps[thread.id],
  );
  const signals = useSharedServerStateSelector(
    (server) => server.upNextSignals?.[thread.id],
  );
  const pendingKind = useSharedServerStateSelector(
    (server) => server.pendingQuestionKinds?.[thread.id],
  );
  const hasPendingQuestion = useSharedServerStateSelector(
    (server) => server.pendingQuestions?.includes(thread.id) ?? false,
  );
  const protectWaiting = usePrefsSelector(
    (prefs) => prefs?.upNext.protectWaiting ?? true,
  );
  const unreadFirst = usePrefsSelector(
    (prefs) => prefs?.upNext.unreadFirst ?? true,
  );
  const freshWindow = usePrefsSelector(
    (prefs) => prefs?.upNext.freshWindow ?? "off",
  );

  const summary = useMemo(() => {
    const now = fixedNow ?? (minuteTick >= 0 ? Date.now() : Date.now());
    const effectiveThread =
      hasPendingQuestion && !thread.hasPendingInteraction
        ? { ...thread, hasPendingInteraction: true }
        : thread;
    const work = workView(effectiveThread, analysis, recap);
    const kind = agedKind(
      effectiveThread,
      upNextKind(effectiveThread, work),
      now,
    );
    const priority = computeUpNextPriority({
      thread: effectiveThread,
      kind,
      signals,
      recap,
      pendingKind,
      protectWaiting,
      now,
    });
    return summarizeUpNextPriority({
      thread: effectiveThread,
      kind,
      priority,
      pendingKind,
      unreadFirst,
      freshWithinMs: UP_NEXT_FRESH_WINDOWS[freshWindow],
      freshWindowLabel: freshWindow === "off" ? null : freshWindow,
      rotatedOverlooked: rotatedUpNext,
      now,
    });
  }, [
    fixedNow,
    minuteTick,
    thread,
    hasPendingQuestion,
    analysis,
    recap,
    signals,
    pendingKind,
    protectWaiting,
    unreadFirst,
    freshWindow,
    rotatedUpNext,
  ]);

  return (
    <div
      className="ws-pr-popover-section flex flex-col gap-1 px-3.5 py-2.5"
      data-ws-up-next-reason=""
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">Up Next</span>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
          <span>Why</span>
        </button>
      </div>

      <p className="ws-pr-popover-wrap m-0 text-foreground">
        {summary.headline}
      </p>

      {expanded ? (
        <div
          className="ws-pr-popover-section mt-1 flex flex-col gap-2.5 pt-2.5"
          data-ws-up-next-details=""
        >
          <p className="ws-pr-popover-wrap m-0 text-muted-foreground">
            {summary.placementNote}
          </p>

          {summary.higher.length > 0 ? (
            <div className="flex flex-col gap-1" data-ws-up-next-higher="">
              <p className="ws-upnext-group-label">Ranked higher by</p>
              <ul
                className="m-0 flex list-none flex-col gap-1.5 p-0"
                data-ws-up-next-factors=""
              >
                {summary.higher.map((factor) => (
                  <li
                    key={factor.id}
                    className="flex min-w-0 items-center justify-between gap-3"
                  >
                    <span className="min-w-0 truncate text-foreground">
                      {factor.label}
                    </span>
                    <span
                      className="ws-upnext-meter"
                      role="img"
                      aria-label={STRENGTH_LABEL[factor.strength]}
                    >
                      <span
                        className="ws-upnext-meter-seg"
                        data-on={factor.strength >= 1 ? "true" : "false"}
                      />
                      <span
                        className="ws-upnext-meter-seg"
                        data-on={factor.strength >= 2 ? "true" : "false"}
                      />
                      <span
                        className="ws-upnext-meter-seg"
                        data-on={factor.strength >= 3 ? "true" : "false"}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {summary.lower.length > 0 ? (
            <div className="flex flex-col gap-1" data-ws-up-next-lower="">
              <p className="ws-upnext-group-label">Ranked lower by</p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {summary.lower.map((factor) => (
                  <li
                    key={factor.id}
                    className="min-w-0 truncate text-muted-foreground"
                  >
                    {factor.label}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {debugUi ? (
            <div className="ws-upnext-debug-row" data-ws-up-next-debug="">
              <span className="min-w-0 truncate">{summary.debug.label}</span>
              <span className="shrink-0 tabular-nums">
                Score {summary.debug.score}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
