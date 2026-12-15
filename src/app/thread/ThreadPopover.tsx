/**
 * Shared hover / focus popover for thread reference chips and sidebar thread
 * rows across enhanced responses, Recap cards, Activity, model call details,
 * and the Workstreams sidebar — mirroring `PullRequestPopover`'s banded
 * hovercard layout.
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
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { ThreadTitle, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  relativeAgeLabel,
  STATUS_LABEL,
  type ThreadStatus,
} from "../../domain/presentation.ts";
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
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import type { UnlistedThread } from "./unlistedThreads.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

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
): string | null {
  const candidates: (string | null | undefined)[] = [];
  if (thread && !thread.isArchived) {
    const work = workView(thread, analysis, recap ?? undefined);
    candidates.push(knownRowDetail(thread, work, pendingPrompt));
  }
  if (recap) {
    candidates.push(recap.headline);
    if (recap.unblock && recap.unblock.length > 0)
      candidates.push(itemParts(recap.unblock[0]!).text);
    if (recap.latest.length > 0)
      candidates.push(itemParts(recap.latest[0]!).text);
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

  // Resolve full workstream path (Parent › Child) when available from the tree.
  const workstreamId =
    (sectionId ? (tree?.groups?.[sectionId] ?? sectionId) : null) ??
    outsideRecord?.assignment.workstreamId ??
    null;
  const treeWorkstreamName =
    workstreamId && tree?.workstreams?.some((item) => item.id === workstreamId)
      ? workstreamPath(workstreamId, tree.workstreams)
      : null;
  const workstreamName =
    providedWorkstreamName ??
    treeWorkstreamName ??
    goalContext?.workstream?.name ??
    sectionName ??
    outsideRecord?.assignment.label ??
    null;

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

  const headerLabel = workstreamName ?? projectName ?? "Thread";
  const secondaryLeft =
    workstreamName && projectName
      ? projectName
      : categoryName
        ? categoryName
        : !thread && !workstreamName && !projectName
          ? threadId
          : null;
  const categoryShownInMeta =
    secondaryLeft !== null && secondaryLeft === categoryName;
  const hasMeta = Boolean(secondaryLeft || age);

  const summary = summarizeThread(
    thread,
    analysis,
    recap,
    pendingPrompt,
    title,
  );
  const distinctGoal = cleanDistinct(analysis?.goal, title, summary);
  const reviewCount = !isArchived && recap ? recap.review.length : 0;

  const detailRows: { label: string; value: string }[] = [];
  if (categoryName && !categoryShownInMeta) {
    detailRows.push({ label: "Category", value: categoryName });
  }
  if (hasDraft) {
    detailRows.push({ label: "Draft", value: "Unsent message" });
  }
  if (reviewCount > 0) {
    detailRows.push({
      label: "Review",
      value: `${reviewCount} ${reviewCount === 1 ? "step" : "steps"}`,
    });
  }

  const hasSecondary =
    Boolean(summary) || Boolean(distinctGoal) || detailRows.length > 0;
  const snoozeReason = snoozeWake ? snooze?.reason?.trim() || null : null;

  return (
    <div className="ws-thread-toned" data-tone={effectiveTone}>
      <div className="px-3.5 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className="ws-thread-chip-icon shrink-0" aria-hidden="true">
              <Icon
                name={isArchived ? "Archive" : "UserRound"}
                className="size-3.5"
              />
            </span>
            <span className="min-w-0 truncate">{headerLabel}</span>
          </div>
          {effectiveStatusLabel ? (
            <span className="ws-thread-pop-status shrink-0 font-medium">
              {effectiveStatusLabel}
            </span>
          ) : null}
        </div>

        <p className="ws-pr-popover-title m-0 mt-1.5 line-clamp-3 font-semibold text-foreground [overflow-wrap:anywhere] [text-wrap:balance]">
          {thread ? <ThreadTitle threadId={threadId} /> : title}
        </p>

        {snoozeWake ? (
          <p className="ws-pr-popover-wrap m-0 mt-1.5 text-muted-foreground">
            {snoozeWake}
          </p>
        ) : null}

        {snoozeReason ? (
          <p className="ws-pr-popover-wrap m-0 mt-1 text-foreground">
            {snoozeReason}
          </p>
        ) : null}

        {hasMeta ? (
          <div className="mt-2 flex items-center justify-between gap-3 text-muted-foreground">
            <span className="min-w-0 truncate">{secondaryLeft ?? ""}</span>
            {age ? <span className="shrink-0 tabular-nums">{age}</span> : null}
          </div>
        ) : null}
      </div>

      {hasSecondary ? (
        <div className="ws-pr-popover-section flex flex-col gap-2 px-3.5 py-2.5">
          {summary ? (
            <p className="ws-pr-popover-wrap m-0 line-clamp-4 text-muted-foreground [overflow-wrap:anywhere]">
              <MentionText text={summary} />
            </p>
          ) : null}

          {distinctGoal ? (
            <div className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">Goal</span>
              <p className="ws-pr-popover-wrap m-0 line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">
                <MentionText text={distinctGoal} />
              </p>
            </div>
          ) : null}

          {detailRows.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {detailRows.map((row) => (
                <li
                  key={row.label}
                  className="flex min-w-0 items-baseline justify-between gap-3"
                >
                  <span className="shrink-0 text-muted-foreground">
                    {row.label}
                  </span>
                  <span className="min-w-0 truncate text-right text-foreground">
                    {row.value}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {linkedPrs.length > 0 ? (
        <div className="ws-pr-popover-section flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3.5 py-2 text-muted-foreground">
          <span>
            {linkedPrs.length === 1 ? "Pull request" : "Pull requests"}
          </span>
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            {linkedPrs.map((item) => {
              const cue = linkedPrs.length === 1 ? pullRequestCue(item) : null;
              return (
                <span
                  key={item.id}
                  data-tone={pullRequestTone(item)}
                  className="ws-pr-toned inline-flex items-center gap-1 tabular-nums"
                >
                  <span className="ws-row-pr-icon" aria-hidden="true">
                    <Icon
                      name={PULL_REQUEST_ICON[pullRequestShape(item.status)]}
                      className="size-3"
                    />
                  </span>
                  <span className="text-foreground">#{item.number}</span>
                  {cue ? (
                    <span className="ws-pr-pop-status font-medium">{cue}</span>
                  ) : null}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {showUpNextReason && thread ? (
        <ThreadUpNextReasonSection thread={thread} />
      ) : null}
    </div>
  );
}

const STRENGTH_LABEL: Readonly<Record<UpNextFactorStrength, string>> = {
  3: "Strong factor",
  2: "Moderate factor",
  1: "Light factor",
};

/**
 * Compact Up Next ranking explanation mounted only when hovering a top-level
 * thread row inside the Up Next band: leads with one plain-English reason and
 * expands qualitative factor strength bars on demand via a `Why` disclosure.
 * Internal machinery (Protected tier, raw score) renders only when Debug UI is on.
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

  const hasDetails =
    summary.factors.length > 0 || Boolean(summary.tierNote) || debugUi;

  return (
    <div
      className="ws-pr-popover-section flex flex-col gap-1.5 px-3.5 py-2.5"
      data-ws-up-next-reason=""
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">Up Next</span>
        {hasDetails ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <DisclosureChevron open={expanded} className="text-current" />
            <span>Why</span>
          </button>
        ) : null}
      </div>

      <p className="ws-pr-popover-wrap m-0 text-foreground">
        {summary.headline}
      </p>

      {expanded && hasDetails ? (
        <div
          className="ws-pr-popover-section mt-0.5 flex flex-col gap-2 pt-2"
          data-ws-up-next-details=""
        >
          {summary.tierNote ? (
            <p className="ws-pr-popover-wrap m-0 text-muted-foreground">
              {summary.tierNote}
            </p>
          ) : null}

          {summary.factors.length > 0 ? (
            <ul
              className="m-0 flex list-none flex-col gap-1.5 p-0"
              data-ws-up-next-factors=""
            >
              {summary.factors.map((factor) => (
                <li
                  key={factor.id}
                  className="flex min-w-0 items-center justify-between gap-3"
                >
                  <span
                    className={
                      factor.direction === "up"
                        ? "min-w-0 truncate text-foreground"
                        : "min-w-0 truncate text-muted-foreground"
                    }
                  >
                    {factor.label}
                  </span>
                  {factor.direction === "up" ? (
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
                  ) : (
                    <span className="ws-upnext-down-cue">{factor.cue}</span>
                  )}
                </li>
              ))}
            </ul>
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
