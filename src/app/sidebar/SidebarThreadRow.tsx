import { memo, useCallback, useEffect, useMemo, useReducer } from "react";
import { useIsActiveThread } from "./activeThread.tsx";
import { type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { type ServerState } from "../useWorkstreams.ts";
import { formatArrivalSidebarCue } from "../../domain/arrival.ts";
import { isArrivalEnabled } from "../../domain/prefs.ts";
import { workView } from "../../domain/status.ts";
import { deriveProtectionTier } from "../../domain/upNextSignals.ts";
import { useClock } from "../clock.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { usePrefsSelector } from "../prefs.ts";
import { useSidebarThreadsById } from "../useStableSidebarThreads.ts";
import { rowDetail } from "./presentation.ts";
import { Row, type RowSnoozeAction, type RowWorkstream } from "./Row.tsx";
import {
  foldKey,
  foldDefault,
  LOCATION_TRAITS,
  type RowLocation,
} from "./rows.ts";
import { RowMenu, type RowMenuHandlers } from "./RowMenu.tsx";
import { type DragHandle } from "./dnd.tsx";
import { presenceProps } from "./motion.ts";
import {
  isSnoozed,
  shortWake,
  type ThreadSnooze,
} from "../../domain/snooze.ts";
import {
  CurrentSnoozeMenuItems,
  plainMenuKit,
} from "../snooze/SnoozeMenuItems.tsx";

export type SidebarThreadRowProps = {
  handleRef?: DragHandle["ref"];
  handleListeners?: DragHandle["listeners"];
  slotRef?: (element: HTMLElement | null) => void;
  leaving?: boolean;
  thread: PluginSidebarThread;
  depth: number;
  context?: string;
  workstream?: RowWorkstream;
  placement: RowLocation;
  slotWidth?: number;
  snoozePrefs: ServerState["snoozePrefs"];
  handlers: RowMenuHandlers;
  disclosureExpanded?: boolean;
  onNavigate: () => void;
  toggleDisclosure: (id: string, byDefault?: boolean) => void;
};

/**
 * The thread's snooze while it holds. A timed snooze is re-checked when it
 * ends, so the row drops it then without waiting for anything else to change.
 */
function useHeldSnooze(threadId: string): ThreadSnooze | undefined {
  const stored = useSharedServerStateSelector(
    (server) => server.snoozes[threadId],
  );
  const [, recheck] = useReducer((count: number) => count + 1, 0);
  const held = isSnoozed(stored, Date.now());
  const until = stored?.until ?? null;
  useEffect(() => {
    if (!held || until === null) return;
    const timer = setTimeout(recheck, until - Date.now());
    return () => clearTimeout(timer);
  }, [held, until]);
  return held ? stored : undefined;
}

/**
 * A list row with stable action identities. Its memo compares every prop, so
 * an unrelated thread update skips the SDK hooks and presentation work in
 * `Row`: a thread whose data is unchanged arrives as the same snapshot object
 * (see `useStableSidebarThreads`), and its row keeps that thread.
 *
 * The row selects its own analysis, recap, and snooze from the shared server
 * state, so a server change renders only the rows whose entries changed and
 * the list's renderer keeps one identity across them.
 */
export const SidebarThreadRow = memo(function SidebarThreadRow({
  thread,
  depth,
  context,
  workstream,
  placement,
  slotWidth,
  snoozePrefs,
  handlers,
  disclosureExpanded,
  onNavigate,
  toggleDisclosure,
  handleRef,
  handleListeners,
  slotRef,
  leaving = false,
}: SidebarThreadRowProps) {
  // `workView` returns one object per thread, analysis, and recap, so the
  // selection is unchanged until one of the three is.
  const work = useSharedServerStateSelector((server) =>
    workView(thread, server.analysis[thread.id], server.recaps[thread.id]),
  );
  const pendingPrompt = useSharedServerStateSelector(
    (server) => server.pendingQuestionPrompts?.[thread.id],
  );
  const upNextSignals = useSharedServerStateSelector(
    (server) => server.upNextSignals?.[thread.id],
  );
  const rawArrival = useSharedServerStateSelector(
    (server) => server.arrivals?.[thread.id],
  );
  const arrivalEnabled = usePrefsSelector((prefs) =>
    rawArrival
      ? prefs
        ? isArrivalEnabled(prefs, rawArrival.kind)
        : true
      : false,
  );
  const arrival = arrivalEnabled ? rawArrival : undefined;
  const linkedArrivalThreadId =
    arrival?.kind === "unseen" &&
    (arrival.origin.kind === "thread" || arrival.origin.kind === "fork")
      ? arrival.origin.threadId
      : arrival?.kind === "stale-active"
        ? (arrival.actorThreadId ?? null)
        : null;
  const linkedArrivalIds = useMemo(
    () => (linkedArrivalThreadId ? [linkedArrivalThreadId] : []),
    [linkedArrivalThreadId],
  );
  const threadsById = useSidebarThreadsById(linkedArrivalIds);
  const resolveThreadTitle = useCallback(
    (id: string) => threadsById.get(id)?.displayTitle ?? null,
    [threadsById],
  );
  const arrivalCue = useClock((now) =>
    arrival
      ? formatArrivalSidebarCue(arrival, {
          now,
          threadTitle: thread.displayTitle,
          resolveThreadTitle,
        })
      : null,
  );
  const protectWaiting = usePrefsSelector(
    (prefs) => prefs?.upNext.protectWaiting ?? true,
  );
  const protection =
    placement === "up-next" && protectWaiting
      ? deriveProtectionTier(upNextSignals, thread, Date.now())
      : undefined;
  const active = useIsActiveThread(thread.id);
  const snooze = useHeldSnooze(thread.id);
  // A snoozed row's wake time follows the clock, so the row reads it itself.
  const wakeTime = useClock((now) =>
    snooze ? shortWake(snooze.until, now) : undefined,
  );
  const traits = LOCATION_TRAITS[placement];
  const full = usePrefsSelector((prefs) => prefs?.sidebar.rows === "full");
  const showSubtitle =
    traits.subtitle === "always" || (traits.subtitle === "full" && full);
  let snoozeAction: RowSnoozeAction | undefined;
  // The button reads the clock itself for the wake time it names, so a
  // minute passing does not render the row.
  if (traits.snooze) {
    const menu = (
      <CurrentSnoozeMenuItems
        kit={plainMenuKit}
        prefs={snoozePrefs}
        snooze={snooze}
        onSnooze={(when) => handlers.snooze(thread, when)}
        onWake={() => handlers.wake(thread)}
        onCustom={() => handlers.customSnooze(thread)}
      />
    );
    if (traits.snooze === "wake") {
      if (snooze)
        snoozeAction = {
          kind: "wake",
          snooze,
          onWake: () => handlers.wake(thread),
          menu,
        };
    } else {
      snoozeAction = {
        kind: "snooze",
        action: "Snooze",
        prefs: snoozePrefs,
        onSnooze: (when) => handlers.snooze(thread, when),
        menu,
      };
    }
  }
  const itemRef = handleRef ?? slotRef;
  return (
    <RowMenu thread={thread}>
      <li
        ref={itemRef}
        {...handleListeners}
        {...presenceProps(leaving ? "leave" : "idle")}
        className="list-none"
      >
        <Row
          thread={thread}
          depth={depth}
          active={active}
          context={placement === "snoozed" ? wakeTime : context}
          workstream={workstream}
          placement={placement}
          work={work}
          slotWidth={slotWidth}
          multiline={showSubtitle}
          arrivalCue={arrivalCue}
          subtitle={
            showSubtitle
              ? placement === "up-next" && arrivalCue
                ? arrivalCue
                : rowDetail(thread, work, pendingPrompt, protection)
              : null
          }
          snoozeAction={snoozeAction}
          disclosure={
            disclosureExpanded === undefined
              ? undefined
              : {
                  expanded: disclosureExpanded,
                  toggle: () =>
                    toggleDisclosure(
                      foldKey(placement, thread.id),
                      foldDefault(placement),
                    ),
                }
          }
          onNavigate={onNavigate}
        />
      </li>
    </RowMenu>
  );
});
