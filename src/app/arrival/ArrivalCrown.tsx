/**
 * Single-line arrival crown fused above RecapCard (when shown) or directly
 * above BB's follow-up composer. Explains why an out-of-working-set thread is
 * in front of the user (unseen background thread, unsnoozed thread, or stale
 * thread with new activity) without any redundant preamble.
 */
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { useBbNavigate, useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import type { ThreadArrival } from "../../domain/arrival.ts";
import { isArrivalEnabled } from "../../domain/prefs.ts";
import { isRunning } from "../../domain/upNext.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { useCrownBackground } from "../composer/useCrownBackground.ts";
import { usePrefsSelector } from "../prefs.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import {
  useSidebarThread,
  useSidebarThreadsById,
} from "../useStableSidebarThreads.ts";
import { openNextUpThread } from "../upNext/NextUpCommand.tsx";
import { ArrivalCrownView } from "./ArrivalCrownView.tsx";
import {
  getArrivalUiVersion,
  isArrivalClearing,
  markArrivalClearing,
  markArrivalSkipped,
  subscribeArrivalUi,
  unmarkArrivalClearing,
} from "./state.ts";

/**
 * Sits directly above RecapCard (`order: 10`) and below ThreadPullRequests
 * (`order: 5`), fusing cleanly with whichever sits beneath it.
 */
const ARRIVAL_CROWN_ORDER = { order: 8 } as const;

const EMPTY_THREAD_IDS: readonly string[] = [];

function referencedThreadId(arrival: ThreadArrival | undefined): string | null {
  if (!arrival) return null;
  if (
    arrival.kind === "unseen" &&
    (arrival.origin.kind === "thread" || arrival.origin.kind === "fork")
  ) {
    return arrival.origin.threadId;
  }
  if (arrival.kind === "stale-active" && arrival.actorThreadId) {
    return arrival.actorThreadId;
  }
  return null;
}

export function ArrivalCrown() {
  const composer = useComposer();
  const threadId =
    composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();

  const rawArrival = useSharedServerStateSelector((server) =>
    threadId ? server.arrivals?.[threadId] : undefined,
  );
  const enabled = usePrefsSelector((prefs) =>
    rawArrival
      ? prefs
        ? isArrivalEnabled(prefs, rawArrival.kind)
        : true
      : false,
  );
  const arrival = enabled ? rawArrival : undefined;

  const thread = useSidebarThread(threadId);
  const linkedId = referencedThreadId(arrival);
  const linkedIds = useMemo(
    () => (linkedId ? [linkedId] : EMPTY_THREAD_IDS),
    [linkedId],
  );
  const threadsById = useSidebarThreadsById(linkedIds);

  useSyncExternalStore(
    subscribeArrivalUi,
    getArrivalUiVersion,
    getArrivalUiVersion,
  );

  // Re-evaluate relative ages once per minute while mounted.
  const now = useClock((tick) => tick);

  const resolveThreadTitle = useCallback(
    (id: string) => threadsById.get(id)?.displayTitle ?? null,
    [threadsById],
  );

  const onNavigateThread = useCallback(
    (targetId: string) => {
      navigate.toThread(targetId);
    },
    [navigate],
  );

  const onSkip = useCallback(() => {
    if (!threadId) return;
    markArrivalSkipped(threadId);
    openNextUpThread(threadId);
  }, [threadId]);

  const onDismiss = useCallback(() => {
    if (!threadId) return;
    markArrivalClearing(threadId);
    void rpc
      .call("clearArrival", { threadId })
      .catch(() => {})
      .finally(() => {
        unmarkArrivalClearing(threadId);
      });
  }, [rpc, threadId]);

  const clearing = Boolean(threadId && isArrivalClearing(threadId));
  const visible = Boolean(threadId && arrival && !clearing);
  const slotRef = useRef<HTMLDivElement>(null);
  useCrownBackground(slotRef, visible);

  if (!visible || !threadId || !arrival) return null;

  return (
    <div
      ref={slotRef}
      className="flow-root"
      style={ARRIVAL_CROWN_ORDER}
      data-ws-arrival-thread={threadId}
    >
      <ArrivalCrownView
        arrival={arrival}
        now={now}
        threadTitle={thread?.displayTitle ?? null}
        isRunning={thread ? isRunning(thread) : false}
        resolveThreadTitle={resolveThreadTitle}
        onNavigateThread={onNavigateThread}
        onSkip={onSkip}
        onDismiss={onDismiss}
      />
    </div>
  );
}
