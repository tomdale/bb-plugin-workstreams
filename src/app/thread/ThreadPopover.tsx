/**
 * Shared hover / focus popover for thread reference chips and sidebar thread
 * rows across enhanced responses, Recap cards, Activity, model call details,
 * and the Workstreams sidebar.
 *
 * Leads with the thread's workstream (in its sidebar identity color with the
 * Workstreams wave icon) and relative age on line one, followed by the full
 * title and current state prose (summary, open prompt, blocker + numbered
 * unblock steps, or snooze schedule) without a header divider, lists linked
 * pull requests one per row with titles and status cues, appends the Up Next
 * ranking explanation on top-level Up Next rows, and anchors the thread's
 * status and project in a quiet footer rail.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * element navigates directly to the thread without toggling the popover. The
 * body mounts only while open so closed triggers do not subscribe to the
 * shared clock, thread records, Up Next priority state, or pull request store.
 */
import {
  useCallback,
  useContext,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ThreadTitle, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  relativeAgeLabel,
  STATUS_LABEL,
  type ThreadStatus,
} from "../../domain/presentation.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { itemParts, plainText, type Recap } from "../../domain/recap.ts";
import {
  isSnoozed,
  wakeSentence,
  type ThreadSnooze,
} from "../../domain/snooze.ts";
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
  HoverPopover,
  HoverPopoverBody,
  HoverPopoverSection,
  type HoverPopoverTrigger,
} from "../primitives/index.ts";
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

const MAX_LINKED_PRS = 3;
const MAX_UNBLOCK_STEPS = 3;

const STATUS_VALUES = new Set<string>(Object.values(STATUS_LABEL));

export type ThreadChipTone = ThreadStatus | "muted";

export type ThreadPopoverTrigger = HoverPopoverTrigger;

export type ThreadPopoverFallbackAnalysis = {
  readonly goal?: string | null;
  readonly digest?: string | null;
  readonly recap?: string | null;
};

export type ThreadPopoverPreview = {
  readonly analysis?: StoredAnalysis;
  readonly recap?: Recap;
  readonly pendingPrompt?: string;
  readonly snooze?: ThreadSnooze;
  readonly linkedPrs?: readonly TrackedPullRequest[];
  readonly workstreamColor?: WorkstreamColor | null;
  readonly prefixColor?: WorkstreamColor;
  readonly projectName?: string | null;
  readonly categoryName?: string | null;
  readonly age?: string | null;
  readonly relationNote?: string | null;
};

export function ThreadPopover({
  threadId,
  thread,
  unlisted,
  title,
  tone,
  statusLabel,
  workstreamName,
  fallbackAnalysis,
  fallbackWorkstreamId,
  fallbackWorkstreamName,
  relationNote,
  hasDraft,
  preview,
  side = "top",
  children,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  workstreamName?: string | null;
  /** Stored summary fields for archived/unlisted threads outside `server.analysis`. */
  fallbackAnalysis?: ThreadPopoverFallbackAnalysis | null;
  /** Workstream ID used to resolve path and color when live state is absent. */
  fallbackWorkstreamId?: string | null;
  /** Last-resort workstream label when the workstream is no longer in the tree. */
  fallbackWorkstreamName?: string | null;
  /** Plain-English explanation of an explicit link (e.g. shared PR or mention). */
  relationNote?: string | null;
  hasDraft?: boolean;
  preview?: ThreadPopoverPreview;
  side?: "top" | "bottom" | "left" | "right";
  children: (trigger: ThreadPopoverTrigger) => ReactNode;
}) {
  return (
    <HoverPopover
      side={side}
      align="start"
      allowPen={false}
      describeAnchor={false}
      contentClassName="ws-thread-popover"
      content={() => (
        <ThreadPopoverBody
          threadId={threadId}
          thread={thread}
          unlisted={unlisted}
          title={title}
          tone={tone}
          statusLabel={statusLabel}
          workstreamName={workstreamName}
          fallbackAnalysis={fallbackAnalysis}
          fallbackWorkstreamId={fallbackWorkstreamId}
          fallbackWorkstreamName={fallbackWorkstreamName}
          relationNote={relationNote}
          hasDraft={hasDraft}
          preview={preview}
        />
      )}
    >
      {children}
    </HoverPopover>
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
  analysis: StoredAnalysis | ThreadPopoverFallbackAnalysis | undefined,
  recap: Recap | null | undefined,
  pendingPrompt: string | undefined,
  title: string,
  hasUnblockSteps: boolean,
): string | null {
  const candidates: (string | null | undefined)[] = [];
  if (thread && !thread.isArchived) {
    const work = workView(
      thread,
      analysis && "state" in analysis ? analysis : undefined,
      recap ?? undefined,
    );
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
  candidates.push(analysis?.recap, analysis?.digest, analysis?.goal);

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

function WorkstreamHeaderLabel({
  name,
  category,
  color,
  prefixColor,
}: {
  name: string;
  category?: string | null;
  color: WorkstreamColor | null;
  prefixColor?: WorkstreamColor;
}) {
  return (
    <div
      className="flex min-w-0 flex-col gap-0.5"
      style={color ? (workstreamColorStyle(color) as CSSProperties) : undefined}
    >
      <span className="flex min-w-0 items-center gap-1">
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
      {category ? (
        <span
          className={cn(
            "min-w-0 truncate text-[12px] font-normal leading-4",
            color ? "ws-thread-pop-category" : "text-muted-foreground",
          )}
        >
          {category}
        </span>
      ) : null}
    </div>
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
  fallbackAnalysis,
  fallbackWorkstreamId,
  fallbackWorkstreamName,
  relationNote,
  hasDraft = false,
  showUpNextReason = false,
  preview,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted?: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  /** Optional pre-resolved workstream path (e.g., from a sidebar overlay row). */
  workstreamName?: string | null;
  /** Stored summary fields for archived/unlisted threads outside `server.analysis`. */
  fallbackAnalysis?: ThreadPopoverFallbackAnalysis | null;
  /** Workstream ID used to resolve path and color when live state is absent. */
  fallbackWorkstreamId?: string | null;
  /** Last-resort workstream label when the workstream is no longer in the tree. */
  fallbackWorkstreamName?: string | null;
  /** Plain-English explanation of an explicit link (e.g. shared PR or mention). */
  relationNote?: string | null;
  /** Whether the thread currently has an unsent composer draft. */
  hasDraft?: boolean;
  /** Include the Up Next ranking explanation section (for Up Next rows). */
  showUpNextReason?: boolean;
  /** Sample state overrides for rendering live popovers outside a real thread. */
  preview?: ThreadPopoverPreview;
}) {
  const isArchived = Boolean(thread?.isArchived || unlisted?.isArchived);
  const goalContext = useGoalContext(
    !preview && thread && !thread.isArchived ? threadId : null,
  );
  const outsideRecord = useThreadRecordSelector(
    !preview && (!thread || thread.isArchived) ? threadId : null,
    (record) => record,
  );
  const storedAnalysis = useSharedServerStateSelector(
    (server) => server.analysis[threadId],
  );
  const snapshotRecap = useSharedServerStateSelector(
    (server) => server.recaps[threadId],
  );
  const storedPendingPrompt = useSharedServerStateSelector(
    (server) => server.pendingQuestionPrompts?.[threadId],
  );
  const storedSnooze = useSharedServerStateSelector(
    (server) => server.snoozes[threadId],
  );
  const tree = useSharedServerStateSelector((server) => server.tree);
  const analysis = preview
    ? preview.analysis
    : (storedAnalysis ?? fallbackAnalysis ?? undefined);
  const pendingPrompt = preview ? preview.pendingPrompt : storedPendingPrompt;
  const snooze = preview ? preview.snooze : storedSnooze;
  const recap = preview
    ? preview.recap
    : thread && !thread.isArchived
      ? snapshotRecap
      : outsideRecord?.recap;
  const projectId = thread?.projectId ?? unlisted?.projectId ?? null;
  const liveProjectName = useSidebarThreadsSelector(
    useCallback(
      ({ projects }) =>
        projectId && projectId !== "proj_personal"
          ? (projects.find((p) => p.id === projectId)?.name ?? null)
          : null,
      [projectId],
    ),
  );
  const projectName =
    preview && "projectName" in preview
      ? (preview.projectName ?? null)
      : liveProjectName;
  const sectionId = goalContext
    ? goalContext.sectionId
    : (thread?.sectionId ?? null);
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
    fallbackWorkstreamId ??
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
    fallbackWorkstreamName ??
    null;
  const colorKey = sectionId ?? workstreamId;
  const workstreamColor: WorkstreamColor | null =
    preview && "workstreamColor" in preview
      ? (preview.workstreamColor ?? null)
      : workstreamName && colorKey && tree
        ? colorForWorkstream(colorKey, tree, workstreamNode?.id ?? workstreamId)
        : workstreamName
          ? (goalContext?.workstream?.color ?? null)
          : null;
  const prefixColor: WorkstreamColor | undefined =
    preview && "prefixColor" in preview
      ? preview.prefixColor
      : workstreamNode?.parentId && tree
        ? colorForWorkstream(
            workstreamNode.parentId,
            tree,
            workstreamNode.parentId,
          )
        : undefined;

  const categoryName =
    preview && "categoryName" in preview
      ? (preview.categoryName ?? null)
      : workstreamId && tree?.categories?.[workstreamId]
        ? (tree.categories[workstreamId].categories.find(({ threadIds }) =>
            threadIds.includes(threadId),
          )?.name ?? null)
        : null;

  const ageTimestamp = isArchived
    ? (thread?.archivedAt ??
      unlisted?.archivedAt ??
      thread?.latestAttentionAt ??
      unlisted?.updatedAt ??
      null)
    : (thread?.latestAttentionAt ?? unlisted?.updatedAt ?? null);
  const liveAge = useClock((now) =>
    ageTimestamp ? relativeAgeLabel(ageTimestamp, now) : null,
  );
  const age = preview && "age" in preview ? (preview.age ?? null) : liveAge;
  const snoozeWake = useClock((now) =>
    !isArchived && snooze && isSnoozed(snooze, now)
      ? wakeSentence(snooze.until, now, Boolean(snooze.events))
      : null,
  );
  const liveLinkedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );
  const linkedPrs = preview?.linkedPrs ?? liveLinkedPrs;

  const effectiveTone: ThreadChipTone = snoozeWake ? "muted" : tone;
  const effectiveStatusLabel = snoozeWake ? "Snoozed" : statusLabel;
  const effectiveRelationNote =
    preview && "relationNote" in preview
      ? (preview.relationNote ?? null)
      : (relationNote ?? null);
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

  const visiblePrs = linkedPrs.slice(0, MAX_LINKED_PRS);
  const extraPrs = linkedPrs.length - visiblePrs.length;

  const topFallbackLabel =
    projectName ?? (!thread && threadId ? threadId : null);
  const hasTopLine = Boolean(workstreamName || topFallbackLabel || age);
  const footerProject = workstreamName ? projectName : null;
  const showFooter = Boolean(effectiveStatusLabel || footerProject);

  return (
    <div className="ws-thread-toned" data-tone={effectiveTone}>
      <HoverPopoverBody gap="none">
        <div className="px-3.5 py-3">
          {hasTopLine ? (
            <div
              className="flex items-start justify-between gap-3"
              data-ws-thread-popover-header=""
            >
              {workstreamName ? (
                <WorkstreamHeaderLabel
                  name={workstreamName}
                  category={categoryName}
                  color={workstreamColor}
                  prefixColor={prefixColor}
                />
              ) : (
                <span className="min-w-0 truncate text-muted-foreground">
                  {topFallbackLabel ?? "Thread"}
                </span>
              )}
              {age ? (
                <span className="shrink-0 leading-4 tabular-nums text-muted-foreground">
                  {age}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="ws-thread-pop-flow">
            <p
              className={cn(
                "ws-pr-popover-title m-0 line-clamp-3 font-semibold text-foreground [overflow-wrap:anywhere] [text-wrap:balance]",
                hasTopLine &&
                  (workstreamName && categoryName ? "mt-1.5" : "mt-1"),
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
                <p className="m-0 mt-2 font-medium text-foreground">
                  Needs you to
                </p>
                <ol className="ws-thread-pop-steps" data-ws-unblock-steps="">
                  {unblockSteps.map((step, index) => (
                    <li key={index}>
                      <span
                        className="ws-thread-pop-step-num"
                        aria-hidden="true"
                      >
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

            {hasDraft ? (
              <div className="mt-2 flex items-center gap-1.5 text-muted-foreground">
                <Icon name="Edit" aria-hidden className="size-3 shrink-0" />
                <span>Unsent draft</span>
              </div>
            ) : null}
          </div>
        </div>

        {visiblePrs.length > 0 ? (
          <HoverPopoverSection className="ws-thread-pop-prs ws-thread-pop-flow px-3.5 py-2">
            <div data-ws-linked-prs="" className="contents">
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
                  +{extraPrs} more pull{" "}
                  {extraPrs === 1 ? "request" : "requests"}
                </span>
              ) : null}
            </div>
          </HoverPopoverSection>
        ) : null}

        {effectiveRelationNote ? (
          <HoverPopoverSection className="ws-thread-pop-flow px-3.5 py-2">
            <p
              data-ws-thread-popover-relation=""
              className="m-0 text-muted-foreground"
            >
              {effectiveRelationNote}
            </p>
          </HoverPopoverSection>
        ) : null}

        {showUpNextReason && thread ? (
          <ThreadUpNextReasonSection thread={thread} />
        ) : null}

        {showFooter ? (
          <HoverPopoverSection className="ws-thread-pop-flow px-3.5 py-2">
            <div
              className="flex items-center justify-between gap-3"
              data-ws-thread-popover-footer=""
            >
              {effectiveStatusLabel ? (
                <span className="ws-thread-pop-status shrink-0 font-medium">
                  {effectiveStatusLabel}
                </span>
              ) : (
                <span className="min-w-0 truncate text-muted-foreground">
                  {footerProject}
                </span>
              )}
              {effectiveStatusLabel && footerProject ? (
                <span className="max-w-[55%] shrink-0 truncate text-muted-foreground">
                  {footerProject}
                </span>
              ) : null}
            </div>
          </HoverPopoverSection>
        ) : null}
      </HoverPopoverBody>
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
}: {
  thread: PluginSidebarThread;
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
  ]);

  return (
    <div
      className="ws-pr-popover-section ws-thread-pop-flow flex flex-col gap-1 px-3.5 py-2.5"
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
