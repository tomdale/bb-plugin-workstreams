/**
 * Single-line arrival crown fused above RecapCard (when shown) or directly
 * above BB's follow-up composer. Explains why an out-of-working-set thread is
 * in front of the user (unseen background thread, unsnoozed thread, or stale
 * thread with new activity) without any redundant preamble.
 */
import { Fragment, useCallback, useMemo, useSyncExternalStore } from "react";
import { useBbNavigate, useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import { formatArrivalParts, formatArrivalText } from "../../domain/arrival.ts";
import { isRunning } from "../../domain/upNext.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import {
  useSidebarThread,
  useSidebarThreadsById,
} from "../useStableSidebarThreads.ts";
import { openNextUpThread } from "../upNext/NextUpCommand.tsx";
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

function referencedThreadId(
  arrival: ReturnType<
    typeof useSharedServerStateSelector<
      import("../../domain/arrival.ts").ThreadArrival | undefined
    >
  >,
): string | null {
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

  const arrival = useSharedServerStateSelector((server) =>
    threadId ? server.arrivals?.[threadId] : undefined,
  );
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

  if (!threadId || !arrival || isArrivalClearing(threadId)) return null;

  const formatOpts = {
    now,
    threadTitle: thread?.displayTitle ?? null,
    isRunning: thread ? isRunning(thread) : false,
    resolveThreadTitle,
  };
  const parts = formatArrivalParts(arrival, formatOpts);
  const ariaLabel = formatArrivalText(arrival, formatOpts);

  return (
    <div
      className="flow-root"
      style={ARRIVAL_CROWN_ORDER}
      data-ws-arrival-thread={threadId}
    >
      <div
        role="region"
        aria-label={ariaLabel}
        data-ws-arrival-crown={arrival.kind}
        className="ws-arrival-crown ws-composer-crown relative flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-xl border border-b-0 px-3 py-2 text-[13px] leading-[1.4]"
      >
        <p className="m-0 min-w-0 flex-1 text-[color:var(--ws-arrival-text)]">
          {parts.map((segment, index) =>
            segment.kind === "text" ? (
              <Fragment key={index}>{segment.text}</Fragment>
            ) : (
              <button
                key={`${segment.threadId}-${index}`}
                type="button"
                onClick={() => navigate.toThread(segment.threadId)}
                className="inline cursor-pointer border-0 bg-transparent p-0 font-semibold text-[color:var(--ws-arrival-text)] underline underline-offset-2 hover:opacity-85"
              >
                {segment.label}
              </button>
            ),
          )}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onSkip}
            className="ws-arrival-action inline-flex h-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2 text-xs font-medium text-[color:var(--ws-arrival-text)] transition-colors"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss arrival notice"
            className="ws-arrival-action inline-flex h-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2 text-xs font-medium text-[color:var(--ws-arrival-text)] transition-colors"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
