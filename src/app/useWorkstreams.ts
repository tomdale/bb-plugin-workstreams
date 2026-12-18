/**
 * The single client-side model for the sidebar and the page: BB's
 * live sidebar threads plus the plugin's own state, run through the shared
 * domain projection (see `sharedProjection.ts`).
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useSdk, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import {
  useSidebarThreadsReader,
  useStableSidebarThreads,
} from "./useStableSidebarThreads.ts";
import type { Projection } from "../domain/project.ts";
import type { Recap } from "../domain/recap.ts";
import { workView } from "../domain/status.ts";
import { upNextOrder } from "../domain/upNextNavigation.ts";
import type { ManualOrder } from "../domain/order.ts";
import {
  ARCHIVED_LIMIT,
  RECENT_LIMIT,
  SNOOZED_LIMIT,
} from "../domain/prefs.ts";
import type { PrWatchSummary } from "../server/contract.ts";
import type { StoredAnalysis } from "../server/analyzer.ts";
import type { WorkstreamState } from "../domain/workstreams.ts";
import type { WorkstreamTree } from "../domain/groups.ts";
import {
  isSnoozed,
  type SnoozePrefs,
  type ThreadSnooze,
} from "../domain/snooze.ts";
import type {
  PendingQuestionKind,
  StoredUpNextSignals,
} from "../domain/upNextSignals.ts";
import { endedReviewThreadIds } from "../domain/pullRequests.ts";
import type { Todo } from "../domain/todos.ts";
import type { ThreadArrival } from "../domain/arrival.ts";
import { useServerStateReader, useSharedServerState } from "./serverState.ts";
import { usePrefsRealtime, usePrefs, usePrefsSelector } from "./prefs.ts";
import {
  usePullRequestSelector,
  usePullRequestsReader,
} from "./pullRequests/store.ts";
import { projectionStoreFor } from "./sharedProjection.ts";
import { readSidebarUpNext } from "./upNext/sidebarOrder.ts";

const EMPTY_IDS: readonly string[] = Object.freeze([]);
const EMPTY_TODOS: readonly Todo[] = Object.freeze([]);

function reviewCardThreadIds(
  pendingQuestionKinds:
    Readonly<Record<string, PendingQuestionKind>> | undefined,
): readonly string[] {
  if (!pendingQuestionKinds) return EMPTY_IDS;
  const ids = Object.entries(pendingQuestionKinds)
    .filter(([, kind]) => kind === "pull-request-review")
    .map(([id]) => id)
    .sort();
  return ids.length > 0 ? ids : EMPTY_IDS;
}

export type ServerState = {
  /**
   * The first read of plugin state has finished, whether or not it succeeded.
   * Until then every other field is its empty default, which is not what the
   * server holds; surfaces that would draw a wrong first frame wait for it.
   */
  ready?: boolean;
  /**
   * A read of plugin state has succeeded, so the fields hold what the server
   * stored rather than empty defaults. Editors that save whole values, such
   * as the snooze preset list, wait for it so a default can't replace them.
   */
  loaded?: boolean;
  analysis: Record<string, StoredAnalysis>;
  /** System 1 drop-sensitivity signals per thread, keyed to latestAttentionAt. */
  lastViewedAt?: Record<string, number>;
  /** Active arrival crowns for unseen, unsnoozed, and resurfaced stale threads. */
  arrivals?: Record<string, ThreadArrival>;
  upNextSignals?: Record<string, StoredUpNextSignals>;
  /** Agent recaps for each thread's latest turn. */
  recaps: Record<string, Recap>;
  pullRequestWatches?: PrWatchSummary[];
  /** Ids of the recaps above whose docked card is dismissed. */
  dismissedRecaps?: string[];
  /** Ids of the recaps above whose turn has a stored enhanced response. */
  enhancedResponseRecaps?: string[];
  /** Thread ids with an open durable question or PR approval card. */
  pendingQuestions?: string[];
  /** Card kind for each thread with an open durable card. */
  pendingQuestionKinds?: Record<string, PendingQuestionKind>;
  /** Concise prompt text for each thread with an open durable card. */
  pendingQuestionPrompts?: Record<string, string>;
  order: ManualOrder;
  snoozes: Record<string, ThreadSnooze>;
  snoozePrefs: SnoozePrefs;
  tree?: WorkstreamState;
  /** Organizing suggestions waiting for your decision. */
  pendingSuggestions?: number;
  /** Workstreams todos feeding into Up Next (open + recent history). */
  todos?: Todo[];
};

export type ReorderChange =
  | { kind: "workstreams"; ids: string[] }
  | { kind: "focused"; ids: string[] }
  | { kind: "threads"; groupId: string; ids: string[] };

export type { WorkView } from "../domain/status.ts";

/** Refreshes ages on an interval, or only at a visibility deadline. */
export function useNow(
  intervalMs: number | null = 60_000,
  deadline?: number,
): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let delay = intervalMs;
    if (
      deadline !== undefined &&
      (intervalMs === null || deadline > Date.now())
    )
      delay = Math.max(
        0,
        Math.min(intervalMs ?? Number.POSITIVE_INFINITY, deadline - Date.now()),
      );
    if (delay === null) return;
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [intervalMs, deadline, now]);
  return now;
}

export function useWorkstreams() {
  const { status, threads, sections, projects } = useStableSidebarThreads();
  const { prefs } = usePrefs();
  const { rpc, server, refresh, reorder, setSnoozes } = useSharedServerState();
  const shared = projectionStoreFor(useSdk());
  // Renders when a deadline passes; the read below then takes a new reading.
  useSyncExternalStore(shared.subscribe, shared.clock, shared.clock);

  const {
    analysis,
    upNextSignals,
    lastViewedAt,
    recaps,
    pendingQuestions,
    pendingQuestionKinds,
    order,
    snoozes,
    tree,
    todos,
  } = server;
  const protectWaiting = prefs?.upNext.protectWaiting ?? true;
  const todosEnabled = prefs?.todos.enabled ?? false;
  const effectiveTodos = todosEnabled ? (todos ?? EMPTY_TODOS) : EMPTY_TODOS;
  const { projection, now } = shared.read({
    threads,
    sections,
    analysis,
    upNextSignals,
    lastViewedAt,
    protectWaiting,
    recaps,
    pendingQuestions,
    order,
    snoozes,
    todos: effectiveTodos,
  });
  /** What nests the workstreams (see `nestGroups`). */
  const treeWorkstreams = tree?.workstreams;
  const treeGroups = tree?.groups;
  const treeLayout = tree?.layout;
  const treeCategories = tree?.categories;
  const workstreams: WorkstreamTree | undefined = useMemo(
    () =>
      treeWorkstreams && treeGroups
        ? {
            workstreams: treeWorkstreams,
            bindings: treeGroups,
            layout: treeLayout,
            categories: treeCategories,
          }
        : undefined,
    // Moving a thread changes only threads' workstreams, which nesting never
    // reads.
    [treeWorkstreams, treeGroups, treeLayout, treeCategories],
  );
  const reviewCardIds = useMemo(
    () => reviewCardThreadIds(pendingQuestionKinds),
    [pendingQuestionKinds],
  );
  const reviewCardKey = reviewCardIds.join(",");
  const endedReviewThreads = usePullRequestSelector(
    (state) => endedReviewThreadIds(state.items, reviewCardIds),
    reviewCardKey,
  );
  const upNextOptions = shared.upNextOptions(
    {
      analysis,
      upNextSignals,
      recaps,
      pendingQuestionKinds,
      endedReviewThreads,
    },
    now,
    prefs?.upNext,
  );
  return {
    status,
    projection,
    workstreams,
    threads,
    sections,
    projects,
    server,
    todos: effectiveTodos,
    todosEnabled,
    work: (thread: PluginSidebarThread) =>
      workView(thread, analysis[thread.id], recaps[thread.id]),
    upNextOptions,
    now,
    rpc,
    refresh,
    reorder,
    setSnoozes,
    snoozeOf: (thread: PluginSidebarThread) => {
      const snooze = snoozes[thread.id];
      return isSnoozed(snooze, now) ? snooze : undefined;
    },
    snoozePrefs: server.snoozePrefs,
    showUpNext: prefs?.sidebar.showUpNext ?? true,
    showRecent: prefs?.sidebar.showRecent ?? true,
    recentLimit: prefs?.sidebar.recentLimit ?? RECENT_LIMIT.fallback,
    showSnoozed: prefs?.sidebar.showSnoozed ?? true,
    snoozedLimit: prefs?.sidebar.snoozedLimit ?? SNOOZED_LIMIT.fallback,
    showArchived: prefs?.sidebar.showArchived ?? true,
    archivedLimit: prefs?.sidebar.archivedLimit ?? ARCHIVED_LIMIT.fallback,
  };
}

/** Up Next as an action reads it when it runs. */
export type UpNextReading = {
  readonly projection: Projection<PluginSidebarThread>;
  /**
   * Up Next's thread ids in the order navigation walks: the sidebar's drawn
   * order while a Workstreams sidebar is up, else Up Next ranked under the
   * sidebar's focus (see `domain/upNextNavigation.ts`).
   */
  readonly order: readonly string[];
};

/**
 * Reads Up Next on demand, for an action that needs it only when it runs,
 * such as the next-Up-Next command. The surface keeps the server state and
 * preferences live but does not render for their changes, and derives
 * nothing until it reads; the read shares the projection every rendered
 * surface already derived.
 *
 * The sidebar's default view must be fed by a wide consumer (see
 * `useSidebarThreadsPublisher`) or by a single-thread lookup on the same
 * surface (see `useSidebarThread`).
 */
export function useUpNextReader(): () => UpNextReading {
  const shared = projectionStoreFor(useSdk());
  const readThreads = useSidebarThreadsReader();
  const readServer = useServerStateReader();
  const readPullRequests = usePullRequestsReader();
  usePrefsRealtime();
  const upNextPrefs = usePrefsSelector((prefs) => prefs?.upNext);
  const todosEnabled = usePrefsSelector(
    (prefs) => prefs?.todos.enabled ?? false,
  );
  return useCallback(() => {
    const { threads, sections } = readThreads();
    const {
      analysis,
      upNextSignals,
      lastViewedAt,
      recaps,
      pendingQuestions,
      pendingQuestionKinds,
      order,
      snoozes,
      tree,
      todos,
    } = readServer();
    const effectiveTodos = todosEnabled ? (todos ?? EMPTY_TODOS) : EMPTY_TODOS;
    const { projection, now } = shared.read({
      threads,
      sections,
      analysis,
      upNextSignals,
      lastViewedAt,
      protectWaiting: upNextPrefs?.protectWaiting ?? true,
      recaps,
      pendingQuestions,
      order,
      snoozes,
      todos: effectiveTodos,
    });
    const endedReviewThreads = endedReviewThreadIds(
      readPullRequests().items,
      reviewCardThreadIds(pendingQuestionKinds),
    );
    return {
      projection,
      order:
        readSidebarUpNext() ??
        upNextOrder(
          projection,
          shared.upNextOptions(
            {
              analysis,
              upNextSignals,
              recaps,
              pendingQuestionKinds,
              endedReviewThreads,
            },
            now,
            upNextPrefs,
          ),
          { focused: order.focused, workstreams: workstreamsOf(tree) },
        ),
    };
  }, [
    shared,
    readThreads,
    readServer,
    readPullRequests,
    upNextPrefs,
    todosEnabled,
  ]);
}

/** What nests the workstreams, from the workstream tree (see `nestGroups`). */
function workstreamsOf(tree: ServerState["tree"]): WorkstreamTree | undefined {
  return tree
    ? {
        workstreams: tree.workstreams,
        bindings: tree.groups,
        layout: tree.layout,
        categories: tree.categories,
      }
    : undefined;
}
