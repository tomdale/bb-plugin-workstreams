/**
 * Opens the next thread when the thread in view leaves the sidebar: when it is
 * snoozed, and when it is archived by anything (the recap card, the sidebar,
 * the header, BB's shortcut, another plugin), since BB archives and then
 * leaves the user on the composer. Putting a thread away is a decision about
 * what to do next, so the next thing to look at comes with it, and it is the
 * thread the next Up Next command would have opened (see
 * `domain/upNextNavigation.ts`).
 *
 * Up Next's order is read while the thread is still listed: once it has left,
 * its place in the order is gone with it.
 *
 * BB's own archive flow (`ThreadActionsProvider`) removes the thread from the
 * sidebar optimistically in `onMutate` before the server request completes,
 * and only navigates to the composer (`/`) and posts its "Thread archived"
 * toast once the request resolves. Navigating away before BB finishes races
 * BB's own navigation back to the composer and posts a duplicate toast. For
 * sidebar removals, this observer therefore records a pending departure and
 * waits for BB to settle:
 * - When BB moves the route to the composer (`threadId` becomes `null` on
 *   `/`), BB has finished archiving and posted its own toast, so Workstreams
 *   opens the next thread immediately without a second toast.
 * - When the route moves to another thread (a surviving split pane or manual
 *   navigation) or a non-composer route, or the thread returns to the sidebar
 *   (rollback), the pending departure is cancelled.
 * - When the recap card archives through the plugin server, or an external
 *   caller (CLI, another device, another plugin) archives the thread, BB never
 *   navigates or toasts; after the fallback wait, Workstreams opens the next
 *   thread and posts a toast naming what left with Undo (see `moveNotice.ts`).
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  useBbNavigate,
  useBbContext,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { Projection } from "../../domain/project.ts";
import { isSnoozed, type ThreadSnooze } from "../../domain/snooze.ts";
import {
  nextThreadAfterLeaving,
  upNextOrder,
} from "../../domain/upNextNavigation.ts";
import {
  consumeRecapArchive,
  hasPendingArchiveRequest,
  subscribeArchiveRequests,
} from "../archive/actions.ts";
import { useWorkstreams } from "../useWorkstreams.ts";
import { wasSnoozedHere } from "../snooze/actions.ts";
import { announceMove } from "./moveNotice.ts";
import { readSidebarUpNext, subscribeSidebarUpNext } from "./sidebarOrder.ts";

/** Delay before moving on after a snooze or recap-card archive, so a concurrent move lands first. */
export const ADVANCE_DELAY_MS = 50;

/**
 * Settle window after a tracked `requestArchive` promise resolves for BB's
 * queued transition (to `/` or a surviving split pane) to commit before
 * falling back to navigating from `departing`.
 */
export const REQUEST_SETTLE_DELAY_MS = 250;

/**
 * How long to wait for an untracked in-app BB archive (e.g. keyboard shortcut,
 * thread menu, Quick Actions) to finish its server call and navigate to `/`
 * before treating the removal as an external archive.
 */
export const EXTERNAL_ARCHIVE_DELAY_MS = 1_500;

/** What the last render knew, so a thread that left can still be placed. */
type Seen = {
  /** The thread that was in view. */
  readonly viewed: string | null;
  /** The projection while that thread was still in it. */
  readonly projection: Projection<PluginSidebarThread>;
  /** Up Next's order then, derived only when a thread leaves. */
  readonly order: () => readonly string[];
  /** The threads the sidebar listed. */
  readonly listed: ReadonlySet<string>;
  /** Whether `snoozes` holds what the server stored, not the empty default. */
  readonly snoozesLoaded: boolean;
  readonly snoozes: Record<string, ThreadSnooze>;
};

/** An observed sidebar removal waiting for BB's archive flow to settle or time out. */
type PendingArchive = {
  readonly departing: string;
  readonly target: string;
  readonly leftTitle: string;
  readonly openedTitle: string;
  readonly leaving: ReadonlySet<string>;
  readonly fromRequest: boolean;
  /** True while a Workstreams-initiated `requestArchive` covering `leaving` is still pending. */
  waitingOnRequest: boolean;
};

type AdvanceTarget = {
  readonly departing: string;
  readonly target: string;
  readonly leftTitle: string;
  readonly openedTitle: string;
  readonly reason: "archived" | "snoozed";
  readonly latestAttentionAt?: number;
};

const isComposerRoute = () =>
  typeof window === "undefined" || window.location.pathname === "/";

export function AdvanceAfterLeaving(): null {
  const ws = useWorkstreams();
  const navigate = useBbNavigate();
  const { threadId } = useBbContext();
  const focused = ws.server.order.focused;
  // Renders when the sidebar draws a new order, so the order a departure
  // reads is the one the user last saw.
  const sidebarOrder = useSyncExternalStore(
    subscribeSidebarUpNext,
    readSidebarUpNext,
  );
  const { projection, upNextOptions, workstreams, rpc, setSnoozes } = ws;
  const order = useMemo(() => {
    if (sidebarOrder) return () => sidebarOrder;
    let ranked: readonly string[] | undefined;
    return () =>
      (ranked ??= upNextOrder(projection, upNextOptions, {
        focused,
        workstreams,
      }));
  }, [sidebarOrder, projection, upNextOptions, focused, workstreams]);
  const listed = useMemo(
    () => new Set(ws.threads.map((thread) => thread.id)),
    [ws.threads],
  );
  const snoozes = ws.server.snoozes;
  const snoozesLoaded = ws.server.loaded === true;
  const seen = useRef<Seen | undefined>(undefined);
  const route = useRef(threadId);
  /** What the sidebar lists now, for a move still waiting out its delay. */
  const currentList = useRef(listed);
  const pending = useRef<PendingArchive | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const actionsRef = useRef({ navigate, rpc, setSnoozes });

  const clearTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const cancelPending = () => {
    pending.current = null;
    clearTimer();
  };

  const advance = (
    entry: AdvanceTarget,
    { announce }: { announce: boolean },
  ) => {
    const {
      navigate: nav,
      rpc: currentRpc,
      setSnoozes: updateSnoozes,
    } = actionsRef.current;
    nav.toThread(entry.target);
    if (!announce) return;
    announceMove({
      reason: entry.reason,
      leftTitle: entry.leftTitle,
      openedTitle: entry.openedTitle,
      undo: async () => {
        if (entry.reason === "snoozed")
          await updateSnoozes(
            [
              {
                id: entry.departing,
                latestAttentionAt: entry.latestAttentionAt,
              },
            ],
            "wake",
          );
        else
          await currentRpc.call("threadUnarchive", {
            threadId: entry.departing,
          });
        actionsRef.current.navigate.toThread(entry.departing);
      },
    });
  };

  const armArchiveFallback = (entry: PendingArchive, delayMs: number) => {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      if (pending.current !== entry) return;
      pending.current = null;
      const at = route.current;
      // A thread that returned (rollback) or a target that left is no move to
      // make, and a route the user chose is theirs.
      if (currentList.current.has(entry.departing)) return;
      if (!currentList.current.has(entry.target)) return;
      if (at !== null && at !== entry.departing) return;
      if (at === null && !isComposerRoute()) return;
      const bbHandled = at === null || entry.fromRequest;
      advance(
        {
          departing: entry.departing,
          target: entry.target,
          leftTitle: entry.leftTitle,
          openedTitle: entry.openedTitle,
          reason: "archived",
        },
        { announce: !bbHandled },
      );
    }, delayMs);
  };

  const armArchiveFallbackRef = useRef(armArchiveFallback);
  useEffect(() => {
    route.current = threadId;
    currentList.current = listed;
    actionsRef.current = { navigate, rpc, setSnoozes };
    armArchiveFallbackRef.current = armArchiveFallback;
  });

  useEffect(() => {
    const unsubscribe = subscribeArchiveRequests(() => {
      const current = pending.current;
      if (!current?.waitingOnRequest) return;
      if (hasPendingArchiveRequest(current.leaving)) return;
      current.waitingOnRequest = false;
      // Once `requestArchive` settles, BB has already queued navigation to `/`
      // or a surviving split pane; wait briefly for that transition to commit
      // before falling back.
      armArchiveFallbackRef.current(current, REQUEST_SETTLE_DELAY_MS);
    });
    return () => {
      unsubscribe();
      cancelPending();
    };
  }, []);

  useEffect(() => {
    // A list still loading isn't a thread that left.
    if (ws.status !== "ready") return;
    const previous = seen.current;
    seen.current = {
      viewed: threadId,
      projection,
      order,
      listed,
      snoozesLoaded,
      snoozes,
    };

    // Resolve an in-flight archive departure before checking for a new one.
    const active = pending.current;
    if (active) {
      if (listed.has(active.departing)) {
        // Optimistic archive rolled back or the thread was unarchived.
        cancelPending();
      } else if (threadId === null) {
        // BB navigated off the archived thread (to `/` after `archiveAll`
        // resolved and BB posted its "Thread archived" toast), or the user
        // navigated to a non-thread page like Workstreams Home or Settings.
        cancelPending();
        if (isComposerRoute() && listed.has(active.target)) {
          advance(
            {
              departing: active.departing,
              target: active.target,
              leftTitle: active.leftTitle,
              openedTitle: active.openedTitle,
              reason: "archived",
            },
            { announce: false },
          );
        }
        return;
      } else if (threadId !== active.departing) {
        // BB focused a surviving split pane or the user opened another thread.
        cancelPending();
      } else if (
        active.waitingOnRequest &&
        !hasPendingArchiveRequest(active.leaving)
      ) {
        active.waitingOnRequest = false;
        armArchiveFallback(active, REQUEST_SETTLE_DELAY_MS);
      }
    }

    if (!previous || previous.viewed === null) return;
    const departing = previous.viewed;
    const now = Date.now();
    // Snoozes read before the server's state arrived would look like every
    // snoozed thread waking up and going back to sleep.
    const snoozed =
      snoozesLoaded &&
      previous.snoozesLoaded &&
      !isSnoozed(previous.snoozes[departing], now) &&
      isSnoozed(snoozes[departing], now);
    const leftSidebar =
      previous.listed.has(departing) && !listed.has(departing);
    if (!snoozed && !leftSidebar) return;

    // Whatever the last departure asked for, this one decides again.
    cancelPending();
    // The app has already taken the user to another thread; leave them there.
    if (threadId !== null && threadId !== departing) return;
    // The user moved to a non-composer page (Workstreams Home, Settings, etc.).
    if (threadId === null && !isComposerRoute()) return;

    // Nothing that is going away in this same change can be where to go next:
    // a snoozed workstream, or an archive that took threads with it.
    const leaving = new Set<string>([departing]);
    for (const id of previous.listed) if (!listed.has(id)) leaving.add(id);
    if (snoozed)
      for (const [id, snooze] of Object.entries(snoozes))
        if (!isSnoozed(previous.snoozes[id], now) && isSnoozed(snooze, now))
          leaving.add(id);

    const target = nextThreadAfterLeaving(
      previous.projection,
      previous.order(),
      departing,
      leaving,
    );
    if (!target) return;

    const leftTitle = titleOf(previous.projection, departing);
    const openedTitle = titleOf(previous.projection, target);

    if (leftSidebar) {
      // BB already moved to `/` in this same render, so BB's archive flow has
      // already settled and posted its own toast.
      if (threadId === null) {
        if (listed.has(target)) {
          advance(
            { departing, target, leftTitle, openedTitle, reason: "archived" },
            { announce: false },
          );
        }
        return;
      }
      const fromRecap = consumeRecapArchive(departing);
      const fromRequest = !fromRecap && hasPendingArchiveRequest(leaving);
      const entry: PendingArchive = {
        departing,
        target,
        leftTitle,
        openedTitle,
        leaving,
        fromRequest,
        waitingOnRequest: fromRequest,
      };
      pending.current = entry;
      if (!fromRequest) {
        armArchiveFallback(
          entry,
          fromRecap ? ADVANCE_DELAY_MS : EXTERNAL_ARCHIVE_DELAY_MS,
        );
      }
      return;
    }

    const latestAttentionAt =
      previous.projection.rowOf.get(departing)?.thread.latestAttentionAt;
    timer.current = setTimeout(() => {
      timer.current = null;
      const at = route.current;
      // A thread that left before the delay was up is no place to go, and a
      // route the user chose is theirs.
      if (!currentList.current.has(target)) return;
      if (at !== null && at !== departing) return;
      if (at === null && !isComposerRoute()) return;
      advance(
        {
          departing,
          target,
          leftTitle,
          openedTitle,
          reason: "snoozed",
          latestAttentionAt,
        },
        { announce: !wasSnoozedHere(departing) },
      );
    }, ADVANCE_DELAY_MS);
  }, [
    ws.status,
    threadId,
    projection,
    order,
    listed,
    snoozesLoaded,
    snoozes,
    navigate,
    rpc,
    setSnoozes,
  ]);

  return null;
}

const titleOf = (projection: Projection<PluginSidebarThread>, id: string) =>
  projection.rowOf.get(id)?.thread.displayTitle ?? "Untitled thread";
