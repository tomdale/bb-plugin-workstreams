/**
 * Minimal Workstreams thread context card items:
 *
 * - `ThreadWorkstreamCardRow`: shows the thread's assigned or classified
 *   workstream in the card's top row block (clicking opens the workstream's
 *   Overview; hovering reveals the Move to picker on non-fork threads), with
 *   its goal (up to 3 lines, expanding on click when truncated) and compact
 *   Created and Updated relative timestamps directly below it.
 * - `ThreadSimilarThreadsCardSection`: foldable "Similar threads" section
 *   listing top-level threads linked by summary-embedding similarity, shared
 *   pull requests, or bidirectional `@thread:` references. Active peers and
 *   high-relevance or hard-linked archived matches appear in the primary list;
 *   remaining archived matches stay behind a collapsible toggle. Omitted on
 *   child threads.
 *
 * Both items follow `prefs.threads.showContextCard` (Settings -> Threads).
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ThreadTitle,
  experimental_InfoList as InfoList,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  experimental_useThread,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { DisclosureChevron } from "../Disclosure.tsx";
import { Hint, TimeHint } from "../primitives/index.ts";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  relativeAge,
  relativeAgeLabel,
  slotMarkFor,
} from "../../domain/presentation.ts";
import {
  SIMILAR_THREADS_LIMIT,
  partitionSimilarThreads,
  similarThreadRelationNote,
  type SimilarThreadItem,
} from "../../domain/similarThreads.ts";
import { isSnoozed } from "../../domain/snooze.ts";
import { workView } from "../../domain/status.ts";
import { workstreamPath } from "../../domain/workstream-path.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { overviewSubPath } from "../page/overview/route.ts";
import { EASE_IN_OUT } from "../composer/recapMotion.ts";
import { hostProvides } from "../hostRuntime.ts";
import {
  canAnimateDisclosures,
  disclosureCloseMs,
  disclosureOpenMs,
} from "../postTurn/disclosureMotion.tsx";
import { usePrefsRealtime, usePrefsSelector } from "../prefs.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { useReconnected } from "../useChanged.ts";
import {
  useSidebarThread,
  useSidebarThreadsSelector,
} from "../useStableSidebarThreads.ts";
import {
  MENTION_ICON,
  PULL_REQUEST_ICON,
  WORKSTREAM_ICON,
} from "../workstream-icon.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { deriveThreadChipInfo } from "./ThreadChip.tsx";
import { ThreadMentionText } from "./ThreadMentionMarkdown.tsx";
import { ThreadPopover } from "./ThreadPopover.tsx";
import { ThreadWorkstream } from "./ThreadWorkstream.tsx";
import type { UnlistedThread } from "./unlistedThreads.ts";

function useShowContextCard(): boolean {
  usePrefsRealtime();
  // Hidden until preferences load, so a turned-off card never flashes.
  return usePrefsSelector((prefs) => Boolean(prefs?.threads.showContextCard));
}

function useResolvedAssignment(threadId: string) {
  const ownAssignment = useThreadRecordSelector(
    threadId,
    (record) => record.assignment,
  );
  const parentId = ownAssignment?.inheritedFrom ?? null;
  const parentAssignment = useThreadRecordSelector(
    parentId,
    (record) => record.assignment,
  );
  const assignment = parentId ? parentAssignment : ownAssignment;
  return { assignment, parentId };
}

function validTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function formatRelativePhrase(at: number, now: number): string {
  const age = relativeAge(at, now);
  return age === "now" ? "just now" : `${age} ago`;
}

/**
 * Resolves creation and last-turn timestamps for both active sidebar threads
 * and archived/unlisted threads (via `experimental_useThread`). Uses
 * `latestAttentionAt` and `experimental_statusChangedAt` rather than
 * `updatedAt`, which changes on reads, renames, and section moves.
 */
function useThreadTimestamps(threadId: string): {
  createdAt: number;
  updatedAt: number;
} | null {
  const sidebarThread = useSidebarThread(threadId);
  const fetchedState = hostProvides("experimental_useThread")
    ? // workstreams-allow-conditional-hook (session-constant host capability)
      experimental_useThread(sidebarThread ? "" : threadId)
    : null;
  const thread =
    sidebarThread ??
    (fetchedState?.status === "ready" ? fetchedState.thread : undefined);
  if (!thread) return null;
  const createdAt = validTimestamp(thread.createdAt);
  if (createdAt === null) return null;
  const statusChangedAt =
    "experimental_statusChangedAt" in thread
      ? (validTimestamp(thread.experimental_statusChangedAt) ?? 0)
      : 0;
  const attentionAt = validTimestamp(thread.latestAttentionAt) ?? 0;
  const lastTurnAt = Math.max(attentionAt, statusChangedAt);
  return {
    createdAt,
    updatedAt: lastTurnAt > 0 ? lastTurnAt : createdAt,
  };
}

function ThreadTimestampsMetadata({
  createdAt,
  updatedAt,
}: {
  createdAt: number;
  updatedAt: number;
}) {
  const created = useClock((now) => formatRelativePhrase(createdAt, now));
  const updated = useClock((now) => formatRelativePhrase(updatedAt, now));
  const createdAria = useClock((now) => relativeAgeLabel(createdAt, now));
  const updatedAria = useClock((now) => relativeAgeLabel(updatedAt, now));
  const createdExact = useMemo(
    () => new Date(createdAt).toLocaleString(),
    [createdAt],
  );
  const updatedExact = useMemo(
    () => new Date(updatedAt).toLocaleString(),
    [updatedAt],
  );

  return (
    <div
      data-ws-thread-timestamps=""
      className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pb-1 text-[11px] leading-4 text-muted-foreground"
    >
      <span>
        Created{" "}
        <TimeHint
          at={createdAt}
          text={created}
          label={`Created ${createdExact}`}
          aria-label={createdAria}
        />
      </span>
      <span>
        Updated{" "}
        <TimeHint
          at={updatedAt}
          text={updated}
          label={`Updated ${updatedExact}`}
          aria-label={updatedAria}
        />
      </span>
    </div>
  );
}

const GOAL_REDUCED_MS = 120;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isNestedInteractiveTarget(
  target: EventTarget | null,
  root: HTMLElement,
): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(
    'a, button, input, select, textarea, [role="button"]',
  );
  return hit !== null && hit !== root && root.contains(hit);
}

function hasSelectionInside(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString()) {
    return false;
  }
  return (
    (selection.anchorNode !== null && root.contains(selection.anchorNode)) ||
    (selection.focusNode !== null && root.contains(selection.focusNode))
  );
}

function ThreadGoal({ goal }: { goal: string }) {
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const clipRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const collapsedHeightRef = useRef<number | null>(null);
  const prevExpandedRef = useRef(false);
  const animRef = useRef<{
    kind: "open" | "close";
    animation: Animation;
  } | null>(null);
  const canToggle = truncated || expanded || !clamped;

  const cancelRunning = useCallback(() => {
    const running = animRef.current;
    if (!running) return;
    animRef.current = null;
    running.animation.onfinish = null;
    running.animation.cancel();
  }, []);

  useEffect(() => cancelRunning, [cancelRunning]);

  useLayoutEffect(() => {
    if (!clamped) return;
    const node = textRef.current;
    if (!node) return;
    const measure = () => {
      const next = node.scrollHeight > node.clientHeight + 1;
      setTruncated((prev) => (prev === next ? prev : next));
      if (animRef.current === null) {
        const height = node.getBoundingClientRect().height;
        if (height > 0) collapsedHeightRef.current = height;
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [goal, clamped, canToggle]);

  useLayoutEffect(() => {
    const clipEl = clipRef.current;
    const prevExpanded = prevExpandedRef.current;
    prevExpandedRef.current = expanded;

    // Once React commits `clamped = true` after a close animation finishes,
    // cancel the `fill: "forwards"` height lock cleanly so height returns to auto.
    if (!expanded && clamped && animRef.current?.kind === "close") {
      cancelRunning();
      return;
    }

    if (!clipEl || prevExpanded === expanded || !canAnimateDisclosures()) {
      return;
    }

    const calm = prefersReducedMotion();

    if (expanded) {
      const wasClosing = animRef.current?.kind === "close";
      const fromHeight = wasClosing
        ? clipEl.getBoundingClientRect().height
        : (collapsedHeightRef.current ?? clipEl.getBoundingClientRect().height);
      cancelRunning();
      const toHeight = clipEl.getBoundingClientRect().height;
      const delta = Math.abs(toHeight - fromHeight);
      if (delta < 1) return;

      const animation = calm
        ? clipEl.animate([{ opacity: 0.72 }, { opacity: 1 }], {
            duration: GOAL_REDUCED_MS,
            easing: "linear",
          })
        : clipEl.animate(
            [
              { height: `${fromHeight}px`, overflow: "clip" },
              { height: `${toHeight}px`, overflow: "clip" },
            ],
            { duration: disclosureOpenMs(delta), easing: EASE_IN_OUT },
          );
      const token = { kind: "open" as const, animation };
      animRef.current = token;
      animation.onfinish = () => {
        if (animRef.current === token) animRef.current = null;
      };
      return;
    }

    if (clamped) {
      cancelRunning();
      if (calm) {
        const animation = clipEl.animate([{ opacity: 0.72 }, { opacity: 1 }], {
          duration: GOAL_REDUCED_MS,
          easing: "linear",
        });
        const token = { kind: "close" as const, animation };
        animRef.current = token;
        animation.onfinish = () => {
          if (animRef.current === token) animRef.current = null;
        };
      }
      return;
    }

    const fromHeight = clipEl.getBoundingClientRect().height;
    const toHeight = Math.min(
      collapsedHeightRef.current ?? fromHeight,
      fromHeight,
    );
    const delta = Math.abs(fromHeight - toHeight);
    cancelRunning();
    if (delta < 1 || calm) {
      queueMicrotask(() => setClamped(true));
      return;
    }

    // Keep `line-clamp-3` off while shrinking so lines 4+ clip smoothly under
    // the closing edge instead of vanishing into blank space on frame 1.
    const animation = clipEl.animate(
      [
        { height: `${fromHeight}px`, overflow: "clip" },
        { height: `${toHeight}px`, overflow: "clip" },
      ],
      {
        duration: disclosureCloseMs(delta),
        easing: EASE_IN_OUT,
        fill: "forwards",
      },
    );
    const token = { kind: "close" as const, animation };
    animRef.current = token;
    animation.onfinish = () => {
      if (animRef.current !== token) return;
      setClamped(true);
    };
  }, [cancelRunning, clamped, expanded]);

  const toggle = useCallback(() => {
    if (!expanded) {
      setExpanded(true);
      setClamped(false);
      return;
    }
    const clipEl = clipRef.current;
    const targetHeight = collapsedHeightRef.current;
    const canAnimateClose =
      canAnimateDisclosures() &&
      !prefersReducedMotion() &&
      clipEl !== null &&
      targetHeight !== null &&
      clipEl.getBoundingClientRect().height - targetHeight >= 1;
    setExpanded(false);
    if (!canAnimateClose) {
      setClamped(true);
    }
  }, [expanded]);

  const content = (
    <span ref={clipRef} data-ws-thread-goal-clip="" className="block">
      <span
        ref={textRef}
        data-ws-thread-goal-text=""
        className={cn("block break-words", clamped && "line-clamp-3")}
      >
        <ThreadMentionText text={goal} />
      </span>
    </span>
  );

  if (!canToggle) {
    return (
      <p
        data-ws-thread-goal=""
        className="m-0 px-2 py-1 text-xs leading-4 text-foreground/85"
      >
        {content}
      </p>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      data-ws-thread-goal=""
      className="cursor-pointer rounded-md px-2 py-1 text-xs leading-4 text-foreground/85 transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          hasSelectionInside(event.currentTarget) ||
          isNestedInteractiveTarget(event.target, event.currentTarget)
        ) {
          return;
        }
        toggle();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (isNestedInteractiveTarget(event.target, event.currentTarget)) {
          return;
        }
        event.preventDefault();
        toggle();
      }}
    >
      {content}
    </div>
  );
}

function ThreadWorkstreamCardRowContent({ threadId }: { threadId: string }) {
  const navigate = useBbNavigate();
  const tree = useSharedServerStateSelector((server) => server.tree);
  const rawGoal = useSharedServerStateSelector(
    (server) => server.analysis[threadId]?.goal,
  );
  const { assignment, parentId } = useResolvedAssignment(threadId);
  const timestamps = useThreadTimestamps(threadId);
  const workstreamId =
    assignment && assignment.status !== "none" ? assignment.workstreamId : null;
  const workstream = workstreamId
    ? tree?.workstreams.find(({ id }) => id === workstreamId)
    : undefined;
  const label =
    assignment?.label ||
    (workstreamId && tree
      ? workstreamPath(workstreamId, tree.workstreams)
      : null);
  const goal = rawGoal?.trim() || null;

  const hasWorkstream = Boolean(workstreamId && label);
  if (!hasWorkstream && !goal && !timestamps) return null;

  const workstreamStyle =
    hasWorkstream && workstreamId
      ? (workstreamColorStyle(
          colorForWorkstream(workstreamId, tree, workstreamId),
        ) as CSSProperties)
      : undefined;
  const prefixColor = workstream?.parentId
    ? colorForWorkstream(workstream.parentId, tree, workstream.parentId)
    : undefined;

  return (
    <>
      {hasWorkstream && workstreamId && label ? (
        <ThreadContextCardRow
          label={
            <span
              className="inline-flex max-w-full min-w-0 items-center gap-1"
              style={workstreamStyle}
            >
              <Icon
                name={WORKSTREAM_ICON}
                aria-hidden
                className="ws-workstream-name size-3.5 shrink-0"
              />
              <WorkstreamName
                name={label}
                accent
                prefixColor={prefixColor}
                className="font-medium"
              />
            </span>
          }
          action={
            parentId ? undefined : (
              <ThreadWorkstream
                key={threadId}
                threadId={threadId}
                inlineTrigger="icon"
              />
            )
          }
          onClick={() =>
            navigate.toPluginPanel("home", {
              subPath: overviewSubPath(workstreamId),
            })
          }
        />
      ) : null}
      {goal ? <ThreadGoal key={threadId} goal={goal} /> : null}
      {timestamps ? (
        <ThreadTimestampsMetadata
          createdAt={timestamps.createdAt}
          updatedAt={timestamps.updatedAt}
        />
      ) : null}
    </>
  );
}

/** Top-block row showing the thread's assigned or classified workstream. */
export function ThreadWorkstreamCardRow({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const show = useShowContextCard();
  if (!show) return null;
  return <ThreadWorkstreamCardRowContent threadId={threadId} />;
}

const COPY_RESET_MS = 1_500;

function CopyThreadReferenceButton({
  threadId,
  title,
  onCopy,
}: {
  threadId: string;
  title: string;
  onCopy?: (reference: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = useCallback(async () => {
    const reference = `@thread:${threadId}`;
    try {
      await navigator.clipboard?.writeText(reference);
    } catch {
      // Clipboard may be unavailable in non-secure contexts; still notify caller.
    }
    onCopy?.(reference);
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, COPY_RESET_MS);
  }, [threadId, onCopy]);

  return (
    <Hint
      label={copied ? "Copied reference" : "Copy @thread reference"}
      side="top"
      delay={200}
      disableHoverableContent
    >
      <button
        type="button"
        data-ws-similar-copy=""
        aria-label={
          copied
            ? `Copied reference to ${title}`
            : `Copy @thread reference for ${title}`
        }
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          void handleCopy();
        }}
        className={cn(
          "inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          copied && "text-(--ws-complete-text)",
        )}
      >
        <Icon name={copied ? "Check" : "Copy"} aria-hidden className="size-3" />
      </button>
    </Hint>
  );
}

export const SimilarThreadCardRow = memo(function SimilarThreadCardRow({
  item,
  thread,
  onNavigate,
  onCopyReference,
}: {
  item: SimilarThreadItem;
  thread: PluginSidebarThread | undefined;
  onNavigate?: (threadId: string) => void;
  onCopyReference?: (reference: string) => void;
}) {
  const navigate = useBbNavigate();
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[item.threadId],
  );
  const recap = useSharedServerStateSelector(
    (server) => server.recaps[item.threadId],
  );
  const hasPendingQuestion = useSharedServerStateSelector(
    (server) => server.pendingQuestions?.includes(item.threadId) ?? false,
  );
  const timestamp =
    thread?.latestAttentionAt ?? item.archivedAt ?? item.updatedAt;
  const age = useClock((now) =>
    timestamp !== null ? relativeAge(timestamp, now) : "",
  );

  const effectiveThread =
    thread && hasPendingQuestion
      ? { ...thread, hasPendingInteraction: true }
      : thread;
  const unlisted: UnlistedThread | undefined = effectiveThread
    ? undefined
    : {
        threadId: item.threadId,
        projectId: item.projectId ?? "proj_personal",
        title: item.title,
        status: item.status ?? "idle",
        runtimeStatus: item.status ?? "idle",
        hasPendingInteraction: false,
        isArchived: item.isArchived,
        updatedAt: item.updatedAt,
        archivedAt: item.archivedAt,
      };

  const fallbackAnalysis = useMemo(
    () =>
      item.goal || item.digest || item.recap
        ? {
            goal: item.goal ?? null,
            digest: item.digest ?? null,
            recap: item.recap ?? null,
          }
        : null,
    [item.goal, item.digest, item.recap],
  );
  const relationNote = useMemo(
    () => similarThreadRelationNote(item.reasons),
    [item.reasons],
  );
  const hasSharedPr = item.reasons.includes("shared-pr");
  const hasMention = item.reasons.includes("mention");

  const work = effectiveThread
    ? workView(effectiveThread, analysis, recap)
    : undefined;
  const mark =
    effectiveThread && work ? slotMarkFor(effectiveThread, work) : null;
  const info = deriveThreadChipInfo({
    threadId: item.threadId,
    thread: effectiveThread,
    unlisted,
    analysis,
    recap,
    fallback: item.title,
  });

  const leading = effectiveThread ? (
    mark ? (
      <StatusMark mark={mark} isUnread={effectiveThread.isUnread} />
    ) : (
      <Icon
        name="UserRound"
        aria-hidden
        className="size-3.5 text-muted-foreground"
      />
    )
  ) : (
    <Icon
      name={item.isArchived ? "Archive" : "UserRound"}
      aria-hidden
      className={cn(
        "size-3.5",
        item.isArchived ? "text-muted-foreground/75" : "text-muted-foreground",
      )}
    />
  );

  const trailing =
    hasSharedPr || hasMention || age ? (
      <span className="inline-flex items-center gap-1.5">
        {hasSharedPr ? (
          <Hint
            label="Shares a linked pull request"
            side="top"
            delay={160}
            disableHoverableContent
          >
            <span
              data-ws-similar-reason="shared-pr"
              className="inline-flex items-center text-muted-foreground"
            >
              <Icon
                name={PULL_REQUEST_ICON.open}
                aria-hidden
                className="size-3"
              />
            </span>
          </Hint>
        ) : null}
        {hasMention ? (
          <Hint
            label="Direct thread reference"
            side="top"
            delay={160}
            disableHoverableContent
          >
            <span
              data-ws-similar-reason="mention"
              className="inline-flex items-center text-muted-foreground"
            >
              <Icon name={MENTION_ICON} aria-hidden className="size-3" />
            </span>
          </Hint>
        ) : null}
        {age ? <span className="tabular-nums">{age}</span> : null}
      </span>
    ) : undefined;

  return (
    <li
      className="list-none"
      data-ws-similar-archived={item.isArchived ? "true" : undefined}
    >
      <ThreadPopover
        threadId={item.threadId}
        thread={effectiveThread}
        unlisted={unlisted}
        title={info.title}
        tone={info.tone}
        statusLabel={info.statusLabel}
        fallbackAnalysis={fallbackAnalysis}
        fallbackWorkstreamId={item.workstreamId ?? null}
        fallbackWorkstreamName={item.workstreamName ?? null}
        relationNote={relationNote}
        side="left"
      >
        {(trigger) => (
          <div
            role="presentation"
            className="min-w-0"
            onPointerEnter={trigger.onPointerEnter}
            onPointerLeave={trigger.onPointerLeave}
            onFocus={trigger.onFocus}
            onBlur={trigger.onBlur}
            onKeyDown={trigger.onKeyDown}
          >
            <ThreadContextCardRow
              leading={
                <span
                  aria-hidden
                  className="inline-flex size-3.5 items-center justify-center"
                >
                  {leading}
                </span>
              }
              label={
                effectiveThread ? (
                  <ThreadTitle threadId={item.threadId} />
                ) : (
                  <span
                    className={cn(
                      "truncate",
                      item.isArchived && "font-normal text-muted-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                )
              }
              trailing={trailing}
              action={
                <CopyThreadReferenceButton
                  threadId={item.threadId}
                  title={info.title}
                  onCopy={onCopyReference}
                />
              }
              onClick={() => {
                trigger.close();
                if (onNavigate) onNavigate(item.threadId);
                else navigate.toThread(item.threadId);
              }}
            />
          </div>
        )}
      </ThreadPopover>
    </li>
  );
});

export function SimilarThreadsSectionBody({
  threadId,
  items,
  activeById,
  onNavigate,
  onCopyReference,
}: {
  threadId: string;
  items: readonly SimilarThreadItem[];
  activeById: ReadonlyMap<string, PluginSidebarThread>;
  onNavigate?: (threadId: string) => void;
  onCopyReference?: (reference: string) => void;
}) {
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const showArchived = expandedThreadId === threadId;

  const { primary, archived, promotedArchivedCount } = useMemo(
    () => partitionSimilarThreads(items),
    [items],
  );

  if (items.length === 0) return null;

  const archivedToggleLabel = showArchived
    ? "Hide archived"
    : promotedArchivedCount > 0
      ? `${archived.length} more archived`
      : `${archived.length} archived`;

  const renderRow = (item: SimilarThreadItem) => (
    <SimilarThreadCardRow
      key={item.threadId}
      item={item}
      thread={activeById.get(item.threadId)}
      onNavigate={onNavigate}
      onCopyReference={onCopyReference}
    />
  );

  return (
    <InfoSection label="Similar threads" count={items.length}>
      {primary.length > 0 ? (
        <InfoList
          key={threadId}
          items={primary}
          getKey={(item) => item.threadId}
          limit={SIMILAR_THREADS_LIMIT}
          renderItem={renderRow}
        />
      ) : null}
      {archived.length > 0 ? (
        <div
          className={cn("flex flex-col", primary.length > 0 && "mt-0.5")}
          data-ws-similar-archived-group=""
        >
          <button
            type="button"
            aria-expanded={showArchived}
            data-ws-similar-archived-toggle=""
            onClick={() =>
              setExpandedThreadId((current) =>
                current === threadId ? null : threadId,
              )
            }
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <span
              aria-hidden
              className="inline-flex size-3.5 shrink-0 items-center justify-center"
            >
              <DisclosureChevron open={showArchived} className="size-3" />
            </span>
            <span>{archivedToggleLabel}</span>
          </button>
          {showArchived ? (
            <ul
              data-ws-similar-archived-list=""
              className="m-0 flex list-none flex-col p-0"
            >
              {archived.map(renderRow)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </InfoSection>
  );
}

function ThreadSimilarThreadsContent({ threadId }: { threadId: string }) {
  const rpc = useRpc<RpcContract>();
  const snoozes = useSharedServerStateSelector((server) => server.snoozes);
  const currentThread = useSidebarThread(threadId);
  const { parentId } = useResolvedAssignment(threadId);
  const isChild =
    (currentThread?.parentThreadId ?? null) !== null || parentId !== null;
  const threads = useSidebarThreadsSelector(
    useCallback((snapshot) => snapshot.threads, []),
  );
  const activeById = useMemo(
    () => new Map(threads.map((thread) => [thread.id, thread])),
    [threads],
  );

  const [loaded, setLoaded] = useState<{
    threadId: string;
    items: readonly SimilarThreadItem[];
  } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  useRealtime("similarThreads", triggerRefresh);
  useReconnected(triggerRefresh);

  useEffect(() => {
    if (isChild) return;
    let cancelled = false;
    void rpc.call("similarThreads", { threadId }).then(
      ({ items }) => {
        if (!cancelled) setLoaded({ threadId, items });
      },
      () => {
        if (!cancelled) setLoaded({ threadId, items: [] });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, threadId, isChild, refreshTick]);

  const snoozedKey = useClock((now) => {
    const ids: string[] = [];
    for (const [id, snooze] of Object.entries(snoozes)) {
      if (isSnoozed(snooze, now)) ids.push(id);
    }
    return ids.length === 0 ? "" : ids.sort().join(",");
  });
  const snoozedIds = useMemo(
    () => new Set(snoozedKey ? snoozedKey.split(",") : []),
    [snoozedKey],
  );

  const items = useMemo(() => {
    if (isChild || !loaded || loaded.threadId !== threadId) return [];
    return loaded.items.filter((item) => {
      const live = activeById.get(item.threadId);
      if (live?.parentThreadId) return false;
      if (live && snoozedIds.has(item.threadId)) return false;
      return true;
    });
  }, [isChild, loaded, threadId, activeById, snoozedIds]);

  return (
    <SimilarThreadsSectionBody
      threadId={threadId}
      items={items}
      activeById={activeById}
    />
  );
}

/** Foldable context card section listing top-level similar threads. */
export function ThreadSimilarThreadsCardSection({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const show = useShowContextCard();
  if (!show) return null;
  return <ThreadSimilarThreadsContent threadId={threadId} />;
}
