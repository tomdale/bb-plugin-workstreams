/**
 * Opens the next Up Next thread after the user starts a new thread, sends a
 * message, clicks a recap next action, or submits a question, approval, review,
 * or plan card while `upNext.advanceOnSend` is enabled.
 *
 * Uses the same Up Next order and next-thread rule as the next-Up-Next command
 * (`nextUpNextThread`), staying put when Up Next has no other thread to open.
 * Unlike archiving or snoozing, the thread stays open and running, so this
 * observer never falls back to threads outside Up Next.
 */
import { useEffect, useRef } from "react";
import {
  useBbContext,
  useBbNavigate,
  useSidebarThreadDraft,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { Projection } from "../../domain/project.ts";
import { formatArrivalText } from "../../domain/arrival.ts";
import { isArrivalEnabled } from "../../domain/prefs.ts";
import { isRunning } from "../../domain/upNext.ts";
import { nextUpNextThread } from "../../domain/upNextNavigation.ts";
import { markArrivalSkipped } from "../arrival/state.ts";
import { openNextUpThread } from "./NextUpCommand.tsx";
import { usePrefsRealtime, usePrefsSelector, useSavePrefs } from "../prefs.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { useUpNextReader, type UpNextReading } from "../useWorkstreams.ts";
import {
  hasThreadComposerDraft,
  hasWorkstreamsInteraction,
  registerAdvanceOnSendToggler,
  subscribeThreadSubmitted,
  trackAltModifier,
  wasWorkstreamsInteractionDismissed,
} from "./advanceOnSend.ts";
import { announceSendAdvance } from "./moveNotice.ts";

/**
 * Brief delay before navigating after a send or submission so click/key events
 * and local composer cleanup finish before the thread view unmounts.
 */
export const ADVANCE_ON_SEND_DELAY_MS = 50;

/**
 * Cooldown window in which a thread we just submitted to is skipped as a target,
 * preventing rapid back-to-back sends from bouncing back before BB's sidebar
 * thread cache updates its status to running.
 */
export const RECENT_SUBMIT_COOLDOWN_MS = 2_000;

/**
 * Running statuses that indicate a native pending interaction resumed a turn
 * (excluding `"stopping"`, `"idle"`, and `"error"` so cancelled turns stay put).
 */
const ACTIVE_RUNNING_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "starting",
  "active",
]);

type PendingAdvance =
  | {
      readonly kind: "thread";
      readonly fromThreadId: string;
      readonly fromTitle: string;
      readonly target: string;
      readonly preserveComposerDraft: boolean;
    }
  | {
      readonly kind: "new-thread";
      /**
       * Thread ids present before the new thread was created, so BB's own
       * post-create navigation to the new thread is distinguished from manual
       * navigation to an existing thread during the advance delay.
       */
      readonly knownThreadIds: ReadonlySet<string>;
      /** Pathname at submit time, so navigating to Settings or Home cancels. */
      readonly startPath: string | null;
      /** Populated when BB opens the newly created thread before the delay settles. */
      createdThreadId: string | null;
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

export function AdvanceOnSend() {
  usePrefsRealtime();
  const save = useSavePrefs();
  const showToggle = usePrefsSelector((prefs) =>
    prefs ? prefs.upNext.showAdvanceToggle : null,
  );
  const active = usePrefsSelector((prefs) =>
    prefs ? prefs.upNext.advanceOnSend : null,
  );
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  });

  useEffect(() => {
    if (!showToggle) return;
    return registerAdvanceOnSendToggler(() => {
      const current = activeRef.current;
      if (current === null) return;
      void save({ upNext: { advanceOnSend: !current } }).catch(() => {});
    });
  }, [save, showToggle]);

  return showToggle && active !== null ? (
    <AdvanceOnSendActive active={active} />
  ) : null;
}

function AdvanceOnSendActive({ active }: { active: boolean }): null {
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const readUpNext = useUpNextReader();
  const activeThread = useSidebarThread(threadId);
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(threadId ?? "");
  const hasDurableQuestion = useSharedServerStateSelector(
    (server) =>
      threadId !== null && (server.pendingQuestions ?? []).includes(threadId),
  );

  const activeRef = useRef(active);
  const routeRef = useRef(threadId);
  const hasSidebarDraftRef = useRef(hasUnsubmittedDraft);
  const hasUnsentDraft = (targetThreadId: string): boolean =>
    (routeRef.current === targetThreadId && hasSidebarDraftRef.current) ||
    hasThreadComposerDraft(targetThreadId);
  const readUpNextRef = useRef(readUpNext);
  const navigateRef = useRef(navigate);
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
    fromThreadId: string | null,
    now: number,
  ): Set<string> => {
    const leaving = new Set<string>(
      fromThreadId === null ? [] : [fromThreadId],
    );
    for (const [id, submitted] of recentlySubmittedRef.current) {
      if (now - submitted.at >= RECENT_SUBMIT_COOLDOWN_MS) {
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

  const resolveTarget = (
    current: UpNextReading,
    preferredTarget: string,
    fromThreadId: string | null,
  ): { id: string; title: string } | null => {
    const row = current.projection.rowOf.get(preferredTarget);
    if (row && !isRunning(row.thread) && preferredTarget !== fromThreadId) {
      return { id: preferredTarget, title: row.thread.displayTitle };
    }
    // Target left or started running during the brief delay; try the next one.
    const fallbackLeaving = collectLeaving(
      current.projection,
      current.order,
      fromThreadId,
      Date.now(),
    );
    fallbackLeaving.add(preferredTarget);
    const fallback = nextUpNextThread(
      current.projection,
      current.order,
      fromThreadId,
      fallbackLeaving,
    );
    if (!fallback) return null;
    return { id: fallback, title: titleOf(current.projection, fallback) };
  };

  const arrivals = useSharedServerStateSelector((server) => server.arrivals);
  const arrivalsPrefs = usePrefsSelector((prefs) => prefs?.arrivals ?? null);
  const arrivalsRef = useRef(arrivals);
  const arrivalsPrefsRef = useRef(arrivalsPrefs);
  useEffect(() => {
    arrivalsRef.current = arrivals;
    arrivalsPrefsRef.current = arrivalsPrefs;
  });

  const openTarget = ({
    fromTitle,
    target,
    openedTitle,
    goBack,
  }: {
    fromTitle: string | null;
    target: string;
    openedTitle: string;
    goBack: () => void;
  }) => {
    navigateRef.current.toThread(target);
    const rawArrival = arrivalsRef.current?.[target];
    const pref = arrivalsPrefsRef.current;
    const arrival =
      rawArrival &&
      (!pref || isArrivalEnabled({ arrivals: pref }, rawArrival.kind))
        ? rawArrival
        : undefined;
    const arrivalText = arrival
      ? formatArrivalText(arrival, {
          now: Date.now(),
          threadTitle: openedTitle,
          resolveThreadTitle: (id) =>
            readUpNextRef.current().projection.rowOf.get(id)?.thread
              .displayTitle ?? null,
        })
      : null;
    announceSendAdvance({
      fromTitle,
      openedTitle,
      goBack,
      arrivalText,
      onSkip: arrival
        ? () => {
            markArrivalSkipped(target);
            openNextUpThread(target);
          }
        : undefined,
    });
  };

  const scheduleAdvance = (
    fromThreadId: string | null,
    options?: {
      priorReading?: UpNextReading | null;
      preserveComposerDraft?: boolean;
    },
  ) => {
    const preserveComposerDraft = options?.preserveComposerDraft === true;
    if (routeRef.current !== fromThreadId) return;
    if (
      fromThreadId !== null &&
      preserveComposerDraft &&
      hasUnsentDraft(fromThreadId)
    ) {
      return;
    }
    if (
      fromThreadId === null
        ? pendingRef.current?.kind === "new-thread"
        : pendingRef.current?.kind === "thread" &&
          pendingRef.current.fromThreadId === fromThreadId
    ) {
      return;
    }
    clearPending();
    const { projection, order } =
      options?.priorReading ?? readUpNextRef.current();
    const now = Date.now();
    if (fromThreadId !== null) {
      const fromRow = projection.rowOf.get(fromThreadId);
      recentlySubmittedRef.current.set(fromThreadId, {
        at: now,
        hadPendingInteraction: fromRow?.thread.hasPendingInteraction === true,
      });
    }
    const leaving = collectLeaving(projection, order, fromThreadId, now);
    const target = nextUpNextThread(projection, order, fromThreadId, leaving);
    if (!target) return;
    const entry: PendingAdvance =
      fromThreadId !== null
        ? {
            kind: "thread",
            fromThreadId,
            fromTitle: titleOf(projection, fromThreadId),
            target,
            preserveComposerDraft,
          }
        : {
            kind: "new-thread",
            knownThreadIds: new Set(projection.rowOf.keys()),
            startPath: currentPathname(),
            createdThreadId: null,
            target,
          };
    pendingRef.current = entry;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pendingRef.current !== entry) return;
      pendingRef.current = null;
      const current = readUpNextRef.current();
      if (entry.kind === "thread") {
        if (routeRef.current !== entry.fromThreadId) return;
        if (entry.preserveComposerDraft && hasUnsentDraft(entry.fromThreadId)) {
          return;
        }
        const fromTitle =
          current.projection.rowOf.get(entry.fromThreadId)?.thread
            .displayTitle ?? entry.fromTitle;
        const chosen = resolveTarget(current, entry.target, entry.fromThreadId);
        if (!chosen) return;
        openTarget({
          fromTitle,
          target: chosen.id,
          openedTitle: chosen.title,
          goBack: () => navigateRef.current.toThread(entry.fromThreadId),
        });
        return;
      }

      if (routeRef.current === null) {
        if (entry.startPath !== null && currentPathname() !== entry.startPath) {
          return;
        }
      } else if (
        entry.createdThreadId === null ||
        routeRef.current !== entry.createdThreadId
      ) {
        return;
      }

      const createdId =
        entry.createdThreadId ??
        findSingleCreatedThread(current.projection, entry.knownThreadIds);
      if (createdId !== null) {
        recentlySubmittedRef.current.set(createdId, {
          at: Date.now(),
          hadPendingInteraction: false,
        });
      }
      const chosen = resolveTarget(current, entry.target, createdId);
      if (!chosen) return;
      const createdRow =
        createdId !== null
          ? current.projection.rowOf.get(createdId)
          : undefined;
      openTarget({
        fromTitle: createdRow?.thread.displayTitle ?? null,
        target: chosen.id,
        openedTitle: chosen.title,
        goBack: () => {
          if (createdId !== null) navigateRef.current.toThread(createdId);
          else navigateRef.current.toCompose();
        },
      });
    }, ADVANCE_ON_SEND_DELAY_MS);
  };

  const scheduleAdvanceRef = useRef(scheduleAdvance);
  useEffect(() => {
    activeRef.current = active;
    routeRef.current = threadId;
    hasSidebarDraftRef.current = hasUnsubmittedDraft;
    readUpNextRef.current = readUpNext;
    navigateRef.current = navigate;
    scheduleAdvanceRef.current = scheduleAdvance;
  });

  // Turning Auto off (or flipping it) mid-delay cancels any pending advance.
  useEffect(() => {
    clearPending();
  }, [active]);

  useEffect(() => trackAltModifier(), []);

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    if (pending.kind === "thread") {
      if (pending.fromThreadId !== threadId) clearPending();
      return;
    }
    if (threadId === null) {
      if (pending.createdThreadId !== null) clearPending();
      return;
    }
    if (
      pending.createdThreadId === null &&
      !pending.knownThreadIds.has(threadId)
    ) {
      pending.createdThreadId = threadId;
      recentlySubmittedRef.current.set(threadId, {
        at: Date.now(),
        hadPendingInteraction: false,
      });
      return;
    }
    if (pending.createdThreadId !== threadId) {
      clearPending();
    }
  }, [threadId]);

  useEffect(() => {
    const unsubscribe = subscribeThreadSubmitted(
      (submittedThreadId, options) => {
        const invertAdvance = options?.invertAdvance === true;
        const shouldAdvance = invertAdvance
          ? !activeRef.current
          : activeRef.current;
        if (!shouldAdvance) {
          if (submittedThreadId === routeRef.current) clearPending();
          return;
        }
        scheduleAdvanceRef.current(submittedThreadId, {
          preserveComposerDraft: options?.preserveComposerDraft,
        });
      },
    );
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
    if (!active) {
      previousRef.current = null;
      return;
    }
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
    scheduleAdvanceRef.current(threadId, {
      priorReading: previous.reading,
      preserveComposerDraft: true,
    });
  }, [active, threadId, activeThread, hasDurableQuestion]);

  return null;
}

const titleOf = (projection: Projection<PluginSidebarThread>, id: string) =>
  projection.rowOf.get(id)?.thread.displayTitle ?? "Untitled thread";

const currentPathname = () =>
  typeof window === "undefined" ? null : window.location.pathname;

function findSingleCreatedThread(
  projection: Projection<PluginSidebarThread>,
  knownThreadIds: ReadonlySet<string>,
): string | null {
  let created: string | null = null;
  for (const [id, row] of projection.rowOf) {
    if (knownThreadIds.has(id) || row.thread.parentThreadId) continue;
    if (created !== null) return null;
    created = id;
  }
  return created;
}
