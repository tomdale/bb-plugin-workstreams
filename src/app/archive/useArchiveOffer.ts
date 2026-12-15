import { useEffect, useRef, useState } from "react";
import {
  useRealtime,
  useRealtimeConnectionState,
} from "@get-bb/plugin-sdk/app";
import {
  ARCHIVE_REFRESH_CHANNEL,
  archiveChannel,
} from "../../domain/changes.ts";
import type { Recap } from "../../domain/recap.ts";
import { useSharedServerActions } from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { clearRecapArchive, markRecapArchive } from "./actions.ts";

/**
 * Recaps whose Archive the user passed up by continuing the thread. Clearing
 * the draft doesn't bring the button back; the next recap can offer it again.
 */
const declined = new Set<string>();

/** Backoff delays (ms) when `archiveStatus` fails transiently (e.g. plugin reload). */
const RETRY_DELAYS_MS = [500, 1_500, 4_000] as const;

/**
 * Archive on the recap card: offered once the server confirms the thread has
 * no outstanding work, and hidden while the user continues the thread or a
 * turn is running. Only user continuation (drafting or submitting) after the
 * thread is idle and settled on this recap declines the recap for the session;
 * an active turn finishing or stale composer state during a thread transition
 * never declines the recap.
 */
export function useArchiveOffer(
  threadId: string | null,
  recap: Pick<Recap, "id"> | null,
  continuing = false,
  running = false,
) {
  const { rpc, refresh } = useSharedServerActions();
  // The threads the projection lists: hidden and archived ones are not.
  const listed = useSidebarThread(threadId);
  const thread =
    listed && !listed.isHidden && !listed.isArchived ? listed : undefined;
  const recapId = recap?.id ?? null;
  const [eligible, setEligible] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeWork =
    thread !== undefined &&
    (thread.status !== "idle" ||
      thread.runtimeStatus !== "idle" ||
      thread.queuedWork !== "none" ||
      thread.hasPendingInteraction ||
      Object.values(thread.activity).some((count) => count > 0));
  // Track which (threadId, recapId) has settled into an idle, non-continuing
  // state so only deliberate continuation on that recap declines Archive.
  // Drafting while a turn is running (mid-turn recap) or transient stale
  // composer state across a thread switch does not permanently decline it.
  const armedRef = useRef<{ threadId: string; recapId: string } | null>(null);
  useEffect(() => {
    if (!threadId || !recapId) {
      armedRef.current = null;
      return;
    }
    if (running || activeWork || busy) return;
    if (!continuing) {
      armedRef.current = { threadId, recapId };
      return;
    }
    if (
      armedRef.current?.threadId === threadId &&
      armedRef.current?.recapId === recapId
    ) {
      declined.add(recapId);
    }
  }, [threadId, recapId, continuing, running, activeWork, busy]);

  const offered =
    threadId !== null &&
    recapId !== null &&
    !declined.has(recapId) &&
    !continuing &&
    !running &&
    !activeWork;

  // Re-check when the server signals this thread's eligibility may have
  // changed (for example, a child or lifecycle dependent settled), when the
  // plugin server restarts, or when the realtime link reconnects.
  const offeredRef = useRef(offered);
  useEffect(() => {
    offeredRef.current = offered;
  });
  useRealtime(archiveChannel(threadId ?? ""), () => {
    if (threadId && offeredRef.current) setRevision((n) => n + 1);
  });
  useRealtime(ARCHIVE_REFRESH_CHANNEL, () => {
    if (threadId && offeredRef.current) setRevision((n) => n + 1);
  });
  const connection = useRealtimeConnectionState();
  const prevConnection = useRef(connection);
  useEffect(() => {
    const was = prevConnection.current;
    prevConnection.current = connection;
    if (
      threadId &&
      connection === "connected" &&
      was !== "connected" &&
      offeredRef.current
    )
      setRevision((n) => n + 1);
  }, [connection, threadId]);

  const offerKey = `${offered}:${threadId}:${recapId ?? ""}`;
  const [prevOfferKey, setPrevOfferKey] = useState(offerKey);
  if (prevOfferKey !== offerKey) {
    setPrevOfferKey(offerKey);
    setEligible(null);
  }

  useEffect(() => {
    let canceled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (!offered) return;
    const check = (attempt: number) => {
      void rpc
        .call("archiveStatus", { threadId })
        .then((status) => {
          if (!canceled) setEligible(status.recapId);
        })
        .catch(() => {
          if (canceled) return;
          const delay = RETRY_DELAYS_MS[attempt];
          if (delay !== undefined) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (!canceled) check(attempt + 1);
            }, delay);
          }
        });
    };
    check(0);
    return () => {
      canceled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [
    offered,
    threadId,
    recapId,
    rpc,
    thread?.latestAttentionAt,
    thread?.isArchived,
    revision,
  ]);
  const [prevRecapId, setPrevRecapId] = useState(recapId);
  if (prevRecapId !== recapId) {
    setPrevRecapId(recapId);
    setError(null);
  }

  const visible = offered && eligible === recapId;
  const archive = async () => {
    if (!visible || !threadId || !recapId || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Where the user goes next is `AdvanceAfterLeaving`'s, as it is for an
      // archive from anywhere else.
      markRecapArchive(threadId);
      await rpc.call("archive", { threadId, recapId });
      await refresh();
    } catch (cause) {
      clearRecapArchive(threadId);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return { visible, busy, error, archive };
}
