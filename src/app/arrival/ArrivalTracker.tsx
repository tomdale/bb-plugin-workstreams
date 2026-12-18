/**
 * App-wide arrival lifecycle coordinator.
 *
 * Implements the two graduation rules for arrival crowns:
 * 1. Explicit interaction (sending a message or submitting a Workstreams card)
 *    clears the thread's arrival immediately.
 * 2. Navigating away after at least `ARRIVAL_DWELL_MS` (5 seconds) of visible
 *    viewing clears the thread's arrival on leave, unless the user explicitly
 *    clicked Skip.
 */
import { useEffect, useRef } from "react";
import { useBbContext, useRpc } from "@get-bb/plugin-sdk/app";
import { ARRIVAL_DWELL_MS } from "../../domain/arrival.ts";
import { isArrivalEnabled } from "../../domain/prefs.ts";
import type { RpcContract } from "../../server/contract.ts";
import { usePrefsSelector } from "../prefs.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { subscribeThreadSubmitted } from "../upNext/advanceOnSend.ts";
import {
  consumeArrivalSkipped,
  markArrivalClearing,
  unmarkArrivalClearing,
} from "./state.ts";

type DwellSession = {
  readonly threadId: string;
  accumulatedMs: number;
  visibleSince: number | null;
};

export function ArrivalTracker() {
  const { threadId } = useBbContext();
  return <ArrivalTrackerCore threadId={threadId} />;
}

export function ArrivalTrackerCore({
  threadId,
}: {
  threadId: string | null;
}): null {
  const rpc = useRpc<RpcContract>();
  const arrivals = useSharedServerStateSelector((server) => server.arrivals);
  const arrivalsPrefs = usePrefsSelector((prefs) => prefs?.arrivals ?? null);

  const arrivalsRef = useRef(arrivals);
  useEffect(() => {
    arrivalsRef.current = arrivals;
  });

  const arrivalsPrefsRef = useRef(arrivalsPrefs);
  useEffect(() => {
    arrivalsPrefsRef.current = arrivalsPrefs;
  });

  const isVisibleArrival = (targetId: string) => {
    const arrival = arrivalsRef.current?.[targetId];
    if (!arrival) return false;
    const pref = arrivalsPrefsRef.current;
    return pref ? isArrivalEnabled({ arrivals: pref }, arrival.kind) : true;
  };

  const rpcRef = useRef(rpc);
  useEffect(() => {
    rpcRef.current = rpc;
  });

  const sessionRef = useRef<DwellSession | null>(null);

  const clearOnServer = (targetId: string) => {
    markArrivalClearing(targetId);
    void rpcRef.current
      .call("clearArrival", { threadId: targetId })
      .catch(() => {})
      .finally(() => {
        unmarkArrivalClearing(targetId);
      });
  };

  // Pause and resume dwell accumulation when the window hides or returns.
  useEffect(() => {
    const onVisibility = () => {
      const session = sessionRef.current;
      if (!session) return;
      const now = Date.now();
      if (document.visibilityState === "hidden") {
        if (session.visibleSince !== null) {
          session.accumulatedMs += Math.max(0, now - session.visibleSince);
          session.visibleSince = null;
        }
      } else if (session.visibleSince === null) {
        session.visibleSince = now;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Interaction immediately clears an active arrival crown.
  useEffect(
    () =>
      subscribeThreadSubmitted((submittedId) => {
        if (!submittedId) return;
        if (!isVisibleArrival(submittedId)) return;
        if (sessionRef.current?.threadId === submittedId) {
          sessionRef.current = null;
        }
        clearOnServer(submittedId);
      }),
    [],
  );

  // Track visible dwell on the active thread and settle it on leave.
  const currentArrival = threadId ? arrivals?.[threadId] : undefined;
  const hasActiveArrival = Boolean(
    currentArrival &&
    (arrivalsPrefs
      ? isArrivalEnabled({ arrivals: arrivalsPrefs }, currentArrival.kind)
      : true),
  );
  useEffect(() => {
    const previous = sessionRef.current;
    if (previous && previous.threadId !== threadId) {
      const now = Date.now();
      const totalMs =
        previous.accumulatedMs +
        (previous.visibleSince !== null
          ? Math.max(0, now - previous.visibleSince)
          : 0);
      sessionRef.current = null;
      const skipped = consumeArrivalSkipped(previous.threadId);
      if (
        !skipped &&
        totalMs >= ARRIVAL_DWELL_MS &&
        isVisibleArrival(previous.threadId)
      ) {
        clearOnServer(previous.threadId);
      }
    }

    if (threadId && hasActiveArrival) {
      if (sessionRef.current?.threadId !== threadId) {
        sessionRef.current = {
          threadId,
          accumulatedMs: 0,
          visibleSince:
            document.visibilityState === "visible" ? Date.now() : null,
        };
      }
    } else if (!hasActiveArrival && sessionRef.current?.threadId === threadId) {
      sessionRef.current = null;
    }
  }, [threadId, hasActiveArrival]);

  return null;
}
