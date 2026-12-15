/**
 * Minimal Workstreams thread context card items:
 *
 * - `ThreadWorkstreamCardRow`: shows the thread's assigned or classified
 *   workstream in the card's top row block (clicking opens the workstream's
 *   Overview; hovering reveals the Move to picker on non-fork threads).
 * - `ThreadSimilarThreadsCardSection`: foldable "Similar threads" section
 *   listing peer threads from the same sidebar category, other categories when
 *   the current category has no peers, or the workstream when uncategorized,
 *   capped with BB's `InfoList` expand toggle.
 *
 * Both items follow `prefs.threads.showContextCard` (Settings -> Threads).
 */
import { memo, useCallback, useMemo, type CSSProperties } from "react";
import {
  ThreadTitle,
  experimental_InfoList as InfoList,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useBbNavigate,
  type ExperimentalThreadContextCardProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { relativeAge, slotMarkFor } from "../../domain/presentation.ts";
import {
  SIMILAR_THREADS_LIMIT,
  selectSimilarThreads,
} from "../../domain/similarThreads.ts";
import { isSnoozed } from "../../domain/snooze.ts";
import { workView } from "../../domain/status.ts";
import { workstreamPath } from "../../domain/workstream-path.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import { useClock } from "../clock.ts";
import { overviewSubPath } from "../page/overview/route.ts";
import { usePrefsRealtime, usePrefsSelector } from "../prefs.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { useSidebarThreadsSelector } from "../useStableSidebarThreads.ts";
import { WORKSTREAM_ICON } from "../workstream-icon.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { deriveThreadChipInfo } from "./ThreadChip.tsx";
import { ThreadPopover } from "./ThreadPopover.tsx";
import { ThreadWorkstream } from "./ThreadWorkstream.tsx";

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

function ThreadWorkstreamCardRowContent({ threadId }: { threadId: string }) {
  const navigate = useBbNavigate();
  const tree = useSharedServerStateSelector((server) => server.tree);
  const { assignment, parentId } = useResolvedAssignment(threadId);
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

  if (!workstreamId || !label) return null;

  const workstreamStyle = workstreamColorStyle(
    colorForWorkstream(workstreamId, tree, workstreamId),
  ) as CSSProperties;
  const prefixColor = workstream?.parentId
    ? colorForWorkstream(workstream.parentId, tree, workstream.parentId)
    : undefined;

  return (
    <ThreadContextCardRow
      icon={WORKSTREAM_ICON}
      label={
        <span
          className="inline-flex max-w-full min-w-0"
          style={workstreamStyle}
        >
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

const SimilarThreadCardRow = memo(function SimilarThreadCardRow({
  thread,
}: {
  thread: PluginSidebarThread;
}) {
  const navigate = useBbNavigate();
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[thread.id],
  );
  const recap = useSharedServerStateSelector(
    (server) => server.recaps[thread.id],
  );
  const hasPendingQuestion = useSharedServerStateSelector(
    (server) => server.pendingQuestions?.includes(thread.id) ?? false,
  );
  const age = useClock((now) => relativeAge(thread.latestAttentionAt, now));

  const effectiveThread = hasPendingQuestion
    ? { ...thread, hasPendingInteraction: true }
    : thread;
  const work = workView(effectiveThread, analysis, recap);
  const mark = slotMarkFor(effectiveThread, work);
  const info = deriveThreadChipInfo({
    threadId: thread.id,
    thread: effectiveThread,
    unlisted: undefined,
    analysis,
    recap,
  });

  return (
    <li className="list-none">
      <ThreadPopover
        threadId={thread.id}
        thread={effectiveThread}
        unlisted={undefined}
        title={info.title}
        tone={info.tone}
        statusLabel={info.statusLabel}
        side="left"
        align="start"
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
                  {mark ? (
                    <StatusMark mark={mark} isUnread={thread.isUnread} />
                  ) : (
                    <Icon
                      name="UserRound"
                      aria-hidden
                      className="size-3.5 text-muted-foreground"
                    />
                  )}
                </span>
              }
              label={<ThreadTitle threadId={thread.id} />}
              trailing={<span className="tabular-nums">{age}</span>}
              onClick={() => {
                trigger.close();
                navigate.toThread(thread.id);
              }}
            />
          </div>
        )}
      </ThreadPopover>
    </li>
  );
});

function ThreadSimilarThreadsContent({ threadId }: { threadId: string }) {
  const tree = useSharedServerStateSelector((server) => server.tree);
  const snoozes = useSharedServerStateSelector((server) => server.snoozes);
  const threads = useSidebarThreadsSelector(
    useCallback((snapshot) => snapshot.threads, []),
  );
  const { assignment, parentId } = useResolvedAssignment(threadId);
  const workstreamId =
    assignment && assignment.status !== "none" ? assignment.workstreamId : null;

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

  const similar = useMemo(
    () =>
      selectSimilarThreads({
        threadId,
        inheritedFrom: parentId,
        workstreamId,
        threads,
        bindings: tree?.groups,
        assignments: tree?.assignments,
        categories: tree?.categories,
        snoozedIds,
      }),
    [threadId, parentId, workstreamId, threads, tree, snoozedIds],
  );

  if (similar.threads.length === 0) return null;

  return (
    <InfoSection
      label="Similar threads"
      count={similar.threads.length}
      trailing={
        similar.source === "category" && similar.categoryName ? (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">
            {similar.categoryName}
          </span>
        ) : undefined
      }
    >
      <InfoList
        key={threadId}
        items={similar.threads}
        getKey={(thread) => thread.id}
        limit={SIMILAR_THREADS_LIMIT}
        renderItem={(thread) => <SimilarThreadCardRow thread={thread} />}
      />
    </InfoSection>
  );
}

/** Foldable context card section listing similar threads in the same category or workstream. */
export function ThreadSimilarThreadsCardSection({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const show = useShowContextCard();
  if (!show) return null;
  return <ThreadSimilarThreadsContent threadId={threadId} />;
}
