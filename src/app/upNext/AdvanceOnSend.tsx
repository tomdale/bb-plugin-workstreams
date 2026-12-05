/**
 * Opens the next Up Next thread after the user sends a message, clicks a recap
 * next action, or submits a question, approval, review, or plan card in the
 * thread currently in view, while `upNext.advanceOnSend` is enabled.
 *
 * Uses the same Up Next order and next-thread rule as the next-Up-Next command
 * (`nextUpNextThread`), staying on the current thread when Up Next has no other
 * thread to open. Unlike archiving or snoozing, the thread stays open and
 * running, so this observer never falls back to threads outside Up Next.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  useBbContext,
  useBbNavigate,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { Projection } from "../../domain/project.ts";
import { isRunning } from "../../domain/upNext.ts";
import { nextUpNextThread } from "../../domain/upNextNavigation.ts";
import { usePrefsRealtime, usePrefsSelector } from "../prefs.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { useUpNextReader, type UpNextReading } from "../useWorkstreams.ts";
import {
  hasWorkstreamsInteraction,
  isAdvanceOnSendPaused,
  setAdvanceOnSendPaused,
  subscribeAdvanceOnSendPaused,
  subscribeThreadSubmitted,
  wasWorkstreamsInteractionDismissed,
} from "./advanceOnSend.ts";
import { announceSendAdvance } from "./moveNotice.ts";

/**
 * Brief delay before navigating after a send or submission so click/key events
 * and local composer cleanup finish before the thread view unmounts.
 */
export const ADVANCE_ON_SEND_DELAY_MS = 50;

/**
 * Grace window in which a thread we just submitted to is skipped as a target,
 * preventing rapid back-to-back sends from bouncing back before BB's sidebar
 * thread cache updates its status to running.
 */
export const RECENT_SUBMIT_GRACE_MS = 2_000;

/**
 * Running statuses that indicate a native pending interaction resumed a turn
 * (excluding `"stopping"`, `"idle"`, and `"error"` so cancelled turns stay put).
 */
const ACTIVE_RUNNING_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "starting",
  "active",
]);

type PendingAdvance = {
  readonly fromThreadId: string;
  readonly fromTitle: string;
  readonly target: string;
};

type ObservedPending = {
  readonly threadId: string;
  readonly hasPendingInteraction: boolean;
  readonly workstreamsOwned: boolean;
  readonly reading: UpNextReading | null;
};

type RecentSubmission = {
  readonly at: number;
  readonly hadPendingInteraction: boolean;
};

/** Subscribes to the session-wide temporary pause toggle for Advance after sending. */
export function useAdvanceOnSendPaused(): boolean {
  return useSyncExternalStore(
    subscribeAdvanceOnSendPaused,
    isAdvanceOnSendPaused,
    () => false,
  );
}

export function AdvanceOnSend() {
  usePrefsRealtime();
  const setting = usePrefsSelector((prefs) =>
    prefs ? prefs.upNext.advanceOnSend : null,
  );
  // Turning Advance after sending off in Settings clears any temporary
  // composer pause so re-enabling the setting starts active.
  useEffect(() => {
    if (setting === false) setAdvanceOnSendPaused(false);
  }, [setting]);
  return setting ? <AdvanceOnSendActive /> : null;
}

function AdvanceOnSendActive(): null {
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const readUpNext = useUpNextReader();
  const activeThread = useSidebarThread(threadId);
  const paused = useAdvanceOnSendPaused();
  const hasDurableQuestion = useSharedServerStateSelector(
    (server) =>
      threadId !== null && (server.pendingQuestions ?? []).includes(threadId),
  );

  const routeRef = useRef(threadId);
  routeRef.current = threadId;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const readUpNextRef = useRef(readUpNext);
  readUpNextRef.current = readUpNext;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const pendingRef = useRef<PendingAdvance | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentlySubmittedRef = useRef(new Map<string, RecentSubmission>());
  const previousRef = useRef<ObservedPending | null>(null);

  const clearPending = () => {
    pendingRef.current = null;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const collectLeaving = (
    projection: Projection<PluginSidebarThread>,
    order: readonly string[],
    fromThreadId: string,
    now: number,
  ): Set<string> => {
    const leaving = new Set<string>([fromThreadId]);
    for (const [id, submitted] of recentlySubmittedRef.current) {
      if (now - submitted.at >= RECENT_SUBMIT_GRACE_MS) {
        recentlySubmittedRef.current.delete(id);
        continue;
      }
      const row = projection.rowOf.get(id);
      const newPending =
        !submitted.hadPendingInteraction &&
        row?.thread.hasPendingInteraction === true;
      const newAttention =
        row !== undefined && row.thread.latestAttentionAt > submitted.at;
      if (!newPending && !newAttention) leaving.add(id);
    }
    for (const id of order) {
      const row = projection.rowOf.get(id);
      if (!row || isRunning(row.thread)) leaving.add(id);
    }
    return leaving;
  };

  const openTarget = (
    fromThreadId: string,
    fromTitle: string,
    target: string,
    openedTitle: string,
  ) => {
    navigateRef.current.toThread(target);
    announceSendAdvance({
      fromTitle,
      openedTitle,
      goBack: () => navigateRef.current.toThread(fromThreadId),
    });
  };

  const scheduleAdvance = (
    fromThreadId: string,
    priorReading?: UpNextReading | null,
  ) => {
    if (routeRef.current !== fromThreadId) return;
    if (pendingRef.current?.fromThreadId === fromThreadId) return;
    clearPending();
    const { projection, order } = priorReading ?? readUpNextRef.current();
    const now = Date.now();
    const fromRow = projection.rowOf.get(fromThreadId);
    recentlySubmittedRef.current.set(fromThreadId, {
      at: now,
      hadPendingInteraction: fromRow?.thread.hasPendingInteraction === true,
    });
    if (pausedRef.current || isAdvanceOnSendPaused()) return;
    const leaving = collectLeaving(projection, order, fromThreadId, now);
    const target = nextUpNextThread(projection, order, fromThreadId, leaving);
    if (!target) return;
    const entry: PendingAdvance = {
      fromThreadId,
      fromTitle: titleOf(projection, fromThreadId),
      target,
    };
    pendingRef.current = entry;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pendingRef.current !== entry) return;
      pendingRef.current = null;
      if (isAdvanceOnSendPaused()) return;
      if (routeRef.current !== entry.fromThreadId) return;
      const current = readUpNextRef.current();
      const fromTitle =
        current.projection.rowOf.get(entry.fromThreadId)?.thread.displayTitle ??
        entry.fromTitle;
      const row = current.projection.rowOf.get(entry.target);
      if (row && !isRunning(row.thread)) {
        openTarget(
          entry.fromThreadId,
          fromTitle,
          entry.target,
          row.thread.displayTitle,
        );
        return;
      }
      // Target left or started running during the brief delay; try the next one.
      const fallbackLeaving = collectLeaving(
        current.projection,
        current.order,
        entry.fromThreadId,
        Date.now(),
      );
      fallbackLeaving.add(entry.target);
      const fallback = nextUpNextThread(
        current.projection,
        current.order,
        entry.fromThreadId,
        fallbackLeaving,
      );
      if (fallback) {
        openTarget(
          entry.fromThreadId,
          fromTitle,
          fallback,
          titleOf(current.projection, fallback),
        );
      }
    }, ADVANCE_ON_SEND_DELAY_MS);
  };

  const scheduleAdvanceRef = useRef(scheduleAdvance);
  scheduleAdvanceRef.current = scheduleAdvance;

  useEffect(() => {
    if (paused) clearPending();
  }, [paused]);

  useEffect(() => {
    if (pendingRef.current && pendingRef.current.fromThreadId !== threadId) {
      clearPending();
    }
  }, [threadId]);

  useEffect(() => {
    const unsubscribe = subscribeThreadSubmitted((submittedThreadId) => {
      scheduleAdvanceRef.current(submittedThreadId);
    });
    return () => {
      unsubscribe();
      clearPending();
    };
  }, []);

  // Native BB or third-party pending interactions (tool approvals, MCP
  // elicitations, goal confirmations) resolve without mounting a Workstreams
  // card; advance when the active thread clears its pending interaction and
  // continues running.
  useEffect(() => {
    const previous = previousRef.current;
    const workstreamsOwned =
      threadId !== null &&
      (hasDurableQuestion || hasWorkstreamsInteraction(threadId));
    const currentPending = activeThread?.hasPendingInteraction === true;
    previousRef.current =
      threadId !== null && activeThread
        ? {
            threadId,
            hasPendingInteraction: currentPending,
            workstreamsOwned,
            reading: currentPending ? readUpNextRef.current() : null,
          }
        : null;

    if (!previous || !activeThread || threadId === null) return;
    if (previous.threadId !== threadId) return;
    if (!previous.hasPendingInteraction || currentPending) return;
    if (
      previous.workstreamsOwned ||
      workstreamsOwned ||
      wasWorkstreamsInteractionDismissed(threadId)
    )
      return;
    if (!ACTIVE_RUNNING_STATUSES.has(activeThread.status)) return;
    scheduleAdvanceRef.current(threadId, previous.reading);
  }, [threadId, activeThread, hasDurableQuestion]);

  return null;
}

const titleOf = (projection: Projection<PluginSidebarThread>, id: string) =>
  projection.rowOf.get(id)?.thread.displayTitle ?? "Untitled thread";
