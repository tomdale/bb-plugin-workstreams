/**
 * Minimal Workstreams thread context card items:
 *
 * - `ThreadWorkstreamCardRow`: shows the thread's assigned or classified
 *   workstream in the card's top row block (clicking opens the workstream's
 *   Overview; hovering reveals the Move to picker on non-fork threads).
 * - `ThreadSimilarThreadsCardSection`: foldable "Similar threads" section
 *   listing top-level threads linked by summary-embedding similarity, shared
 *   pull requests, or bidirectional `@thread:` references, capped with BB's
 *   `InfoList` expand toggle. Omitted on child threads.
 *
 * Both items follow `prefs.threads.showContextCard` (Settings -> Threads).
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import {
  ThreadTitle,
  experimental_InfoList as InfoList,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { relativeAge, slotMarkFor } from "../../domain/presentation.ts";
import {
  SIMILAR_THREADS_LIMIT,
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
import { WORKSTREAM_ICON } from "../workstream-icon.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { deriveThreadChipInfo } from "./ThreadChip.tsx";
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
  item,
  thread,
}: {
  item: SimilarThreadItem;
  thread: PluginSidebarThread | undefined;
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
      };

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
      className="size-3.5 text-muted-foreground"
    />
  );

  return (
    <li className="list-none">
      <ThreadPopover
        threadId={item.threadId}
        thread={effectiveThread}
        unlisted={unlisted}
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
                  {leading}
                </span>
              }
              label={
                effectiveThread ? (
                  <ThreadTitle threadId={item.threadId} />
                ) : (
                  <span className="truncate">{item.title}</span>
                )
              }
              trailing={
                age ? <span className="tabular-nums">{age}</span> : undefined
              }
              onClick={() => {
                trigger.close();
                navigate.toThread(item.threadId);
              }}
            />
          </div>
        )}
      </ThreadPopover>
    </li>
  );
});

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

  if (items.length === 0) return null;

  return (
    <InfoSection label="Similar threads" count={items.length}>
      <InfoList
        key={threadId}
        items={items}
        getKey={(item) => item.threadId}
        limit={SIMILAR_THREADS_LIMIT}
        renderItem={(item) => (
          <SimilarThreadCardRow
            item={item}
            thread={activeById.get(item.threadId)}
          />
        )}
      />
    </InfoSection>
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
