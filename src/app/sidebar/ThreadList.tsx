/**
 * The Workstreams sidebar thread list: the Up Next and Pinned bands, then the
 * Recents and Workstreams sections (Recents below the workstreams while any
 * is focused). Workstreams holds the focused workstreams, then one group per
 * remaining workstream (BB section, in the user's drag-and-drop order, else
 * BB's) that holds a visible thread, Other, and a Dormant fold; Snoozed and
 * Archived sections follow. Every section folds from its heading. Up Next,
 * Pinned, and Recents are overlays: every visible thread appears in exactly
 * one group, or in Snoozed. Recents orders the top-level threads by activity
 * alone, so a thread Up Next lists appears in both bands.
 *
 * Groups nest by workstream (see `nestGroups`): a group lists its own
 * threads, then the threads of workstreams too small for headers, each
 * labeled with its workstream, then its other workstreams. Each group's contents
 * sit one step (`childIndent`) in. A header folds from the chevron beside its
 * name, and only from there: the row itself drags the workstream.
 * Top-level workstreams always keep their own headers (see `arrangeGroups`).
 *
 * Up Next's rows come from `selectUpNext`, including its focus on the
 * focused workstreams; while any workstream is focused, the rest hide behind
 * a toggle below the focused ones. Focused workstreams are stored as
 * `focused`. Up Next never moves the open thread's row out from under
 * the user. Its rows open and close their slots on a spring, and a re-ranked
 * row travels to its new slot (see `useSlotList`); other overlay rows open
 * and close their height over a fixed duration (see `motion.ts`).
 *
 * Pinned lists the threads the user pinned, in BB's pin order, directly under
 * Up Next. The two bands share one sticky plate at the top of the list, so both
 * stay in reach while the workstreams scroll beneath them.
 *
 * This file arranges the list and owns its state. The pieces it draws live
 * beside it: `Bands.tsx` (band headers, menus, the lower toggle),
 * `GroupedBand.tsx` (a band's rows, grouped by workstream or not),
 * `ListedWorkstream.tsx` (a workstream as the list holds it, sortable and
 * memoized), `WorkstreamGroup.tsx` (its header and fold), `GroupBody.tsx` (a
 * group's trees, categories, and nested groups), `SidebarThreadRow.tsx` (a
 * thread row and what its location offers), and `Row.tsx` (the row itself).
 * `rows.ts` holds the location table and row planning, `useGroupCollapse.ts`
 * every group fold, and `useSidebarSnooze.tsx` the snoozing.
 */
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  useBbNavigate,
  type PluginSidebarThread,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

import { arrangeGroups, focusedSections } from "../../domain/groups.ts";
import {
  agedKind,
  selectRecentWindow,
  waitsOnUser,
} from "../../domain/upNext.ts";
import { computeUpNextPriority } from "../../domain/upNextPriority.ts";
import { selectUpNextWithTodos } from "../../domain/upNextTodos.ts";
import type { Todo, TodoUpNextPriority } from "../../domain/todos.ts";
import { initialUpNextState, planSidebarUpNext } from "./upNextState.ts";
import { publishSidebarUpNext } from "../upNext/sidebarOrder.ts";
import { UpNextAdvanceSwitch } from "../upNext/UpNextAdvanceSwitch.tsx";
import { KeyChip } from "../primitives/index.ts";
import { QuickAddTodo } from "../todos/QuickAddTodo.tsx";
import { snoozeTodoWithToast } from "../todos/actions.ts";
import { SidebarTodoRow } from "./SidebarTodoRow.tsx";
import { useWorkstreams } from "../useWorkstreams.ts";
import { shareArrangement } from "../shareNodes.ts";
import { useStableSidebarThreads } from "../useStableSidebarThreads.ts";
import { useLatest, useStableCallback } from "../useLatest.ts";
import { useSidebarSnooze } from "./useSidebarSnooze.tsx";
import {
  useRevealActiveThread,
  workstreamPathForThread,
} from "./revealActive.ts";
import { useStickyPlateBudget } from "./stickyPlate.ts";
import { useGroupCollapse, type ExpandTarget } from "./useGroupCollapse.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";
import { workstreamGap } from "./workstreamGap.ts";
import { BAND_LABELS, useBandOptions, type BandId } from "./useBandOptions.ts";
import { GroupedBand } from "./GroupedBand.tsx";
import { SuggestionsChip } from "./SuggestionsChip.tsx";
import { headerCounts } from "./presentation.ts";
import {
  FULL_SLOT_PX,
  bandTitleInset,
  categoryHeadingInset,
  childIndent,
  groupSlotWidth,
  slotWidthOf as slotWidthOfRows,
} from "./statusSlot.ts";
import { useSpinner } from "../spinner.ts";
import {
  descendantsOf,
  rowsById,
  foldKey,
  foldDefault,
  visibleEntries,
  paginateBandRows,
  planBandRows,
  planArchived,
  type BandGroupPlan,
  type RowLocation,
} from "./rows.ts";
import { type RowMenuHandlers } from "./RowMenu.tsx";
import { useSidebarDnd, type Drop, groupKey } from "./dnd.tsx";
import { acceptsThreadDrop, planDrop } from "./drop.ts";
import { setComposerPreset } from "../composer/preset.ts";
import { overviewSubPath } from "../page/overview/route.ts";
import { wakeThreads } from "../snooze/actions.ts";
import { CustomSnoozeDialog } from "../snooze/CustomSnoozeDialog.tsx";

import {
  presenceProps,
  useSpringFlip,
  usePointerHold,
  useSpringList,
} from "./motion.ts";
import { FocusIcon } from "./FocusIcon.tsx";
import { SpringCollapse } from "./Fold.tsx";
import { colorForWorkstream } from "../../domain/workstreamColor.ts";
import { PATH_SEPARATOR } from "../../domain/workstream-path.ts";
import { splitWorkstreamName } from "../WorkstreamName.tsx";
import { Hint } from "../Hint.tsx";
import { usePrefs } from "../prefs.ts";
import {
  openThreadSearch,
  searchShortcutLabel,
} from "../search/searchStore.ts";
import type { RenderRow, ThreadNode, ThreadRow } from "./types.ts";
import { ActiveThreadProvider } from "./activeThread.tsx";
import { type RowWorkstream } from "./Row.tsx";
import { SidebarThreadRow } from "./SidebarThreadRow.tsx";
import {
  Band,
  BandOptionsMenu,
  Section,
  SectionHeading,
  SidebarViewOptionsMenu,
  LowerToggle,
} from "./Bands.tsx";
import {
  ListedWorkstream,
  collapseScopeOf,
  type GroupList,
} from "./ListedWorkstream.tsx";
/** The Dormant band folds with the lower workstreams, closed until opened. */
const DORMANT_BAND = { id: "__dormant" };
const DORMANT_SCOPE = { byDefault: true, lower: true };
export function WorkstreamsThreadList(props: PluginThreadListProps) {
  return (
    <ActiveThreadProvider id={props.activeThreadId}>
      <ThreadList {...props} />
    </ActiveThreadProvider>
  );
}

function ThreadList({
  activeThreadId,
  onNavigate,
  experimental_scrollElement,
}: PluginThreadListProps) {
  const ws = useWorkstreams();
  const { prefs, save: savePrefs } = usePrefs();
  const archived = useStableSidebarThreads({
    experimental_lifecycles: ws.showArchived ? ["archived"] : [],
  });
  const navigate = useBbNavigate();
  const { bandOptions, updateBandOptions } = useBandOptions();
  const {
    snoozePrefs,
    applySnooze,
    groupSnoozeOf,
    customSnooze,
    setCustomSnooze,
  } = useSidebarSnooze(ws);
  const [error, setError] = useState<string | null>(null);
  const [choosingWorkstream, setChoosingWorkstream] = useState(false);
  const [customTodoSnooze, setCustomTodoSnooze] = useState<Todo | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [recentPages, setRecentPages] = useState(1);
  const [lastRecentLimit, setLastRecentLimit] = useState(ws.recentLimit);
  const [archivedPages, setArchivedPages] = useState(1);
  const [lastArchivedLimit, setLastArchivedLimit] = useState(ws.archivedLimit);
  const [snoozedPages, setSnoozedPages] = useState(1);
  const [lastSnoozedLimit, setLastSnoozedLimit] = useState(ws.snoozedLimit);
  const [showLower, setShowLower] = useState(false);
  // Other workstreams the user expanded since revealing them. Not
  // persisted: each reveal starts with every one collapsed.
  const [lowerExpanded, setLowerExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const { projection, sections } = ws;
  const nameOf = useMemo(
    () => new Map(sections.map((section) => [section.id, section.name])),
    [sections],
  );
  const focusedIds = ws.server.order.focused;
  const groupSort = prefs?.sidebar.groupSort ?? "alphabetical";
  /**
   * A header drag writes the stored manual order, which the active groups do
   * not show under another sort. Dormant groups are displayed in manual order
   * regardless, but header dragging still follows the selected sort. Thread
   * rows drag under every sort.
   */
  const headersDrag = groupSort === "manual" && !choosingWorkstream;
  // Other, a group only while it has threads, follows the populated
  // workstreams. With any workstream focused, the rest (with Other and
  // Dormant) sit hidden behind a toggle below the focused ones.
  /** The arrangement this one replaces: unchanged groups keep their nodes. */
  const rawArrangement = useMemo(
    () => arrangeGroups(projection, groupSort, ws.workstreams),
    [projection, groupSort, ws.workstreams],
  );
  const [arranged, setArranged] = useState(() => ({
    raw: rawArrangement,
    shared: shareArrangement(undefined, rawArrangement),
  }));
  if (arranged.raw !== rawArrangement) {
    setArranged({
      raw: rawArrangement,
      shared: shareArrangement(arranged.shared, rawArrangement),
    });
  }
  const arrangement = arranged.shared;
  const {
    focused: focusedGroups,
    populated: populatedGroups,
    dormant: dormantGroups,
    tiered,
    hasLower,
    lowerCounts,
    other,
  } = arrangement;
  const {
    isCollapsed,
    toggle,
    toggleAll,
    groupCollapsed,
    toggleGroup,
    expandGroups,
    keyOf,
  } = useGroupCollapse({
    groups: ws.server.tree?.groups,
    tiered,
    lowerExpanded,
    setLowerExpanded,
  });
  const workstreamsCollapsed = isCollapsed(WORKSTREAMS_FOLD, false);
  const { needsYou: lowerNeedsYou, total: lowerTotal } = headerCounts(
    lowerCounts,
    true,
    prefs?.sidebar,
  );
  const focusedGroupItems = useGroupItems(focusedGroups);
  const populatedGroupItems = useGroupItems(populatedGroups);
  const dormantGroupItems = useGroupItems(dormantGroups);
  const focused = useMemo(
    () => focusedSections(arrangement, new Set(focusedIds)),
    [arrangement, focusedIds],
  );

  const [upNextState, setUpNextState] = useState(initialUpNextState);
  const upNext = useMemo(
    () =>
      planSidebarUpNext(
        upNextState,
        projection,
        { ...ws.upNextOptions, focused },
        activeThreadId,
        showMore,
      ),
    [
      upNextState,
      projection,
      ws.upNextOptions,
      focused,
      activeThreadId,
      showMore,
    ],
  );
  if (
    upNext.state.threadId !== upNextState.threadId ||
    upNext.state.index !== upNextState.index ||
    upNext.state.shown.length !== upNextState.shown.length ||
    upNext.state.shown.some((id, i) => id !== upNextState.shown[i])
  ) {
    setUpNextState(upNext.state);
  }
  const focusedWorkstreamIds = useMemo(() => {
    const out = new Set<string>();
    const bindings = ws.server.tree?.groups;
    for (const sectionId of focused) {
      out.add(bindings?.[sectionId] ?? sectionId);
    }
    return out;
  }, [focused, ws.server.tree?.groups]);
  const hasTodos = ws.todosEnabled && ws.todos.length > 0;
  const mixedUpNext = useMemo(
    () =>
      !hasTodos
        ? null
        : selectUpNextWithTodos(upNext.selection, ws.todos, {
            now: ws.now,
            shown: ws.upNextOptions.shown,
            fill: ws.upNextOptions.fill,
            focusedWorkstreamIds,
            threadPriorityOf: (thread) => {
              const kind = agedKind(
                thread,
                ws.upNextOptions.kindOf(thread),
                ws.now,
              );
              const p = computeUpNextPriority({
                thread,
                kind,
                signals: ws.server.upNextSignals?.[thread.id],
                recap: ws.server.recaps[thread.id],
                pendingKind: ws.server.pendingQuestionKinds?.[thread.id],
                protectWaiting: prefs?.upNext.protectWaiting ?? true,
                now: ws.now,
              });
              return {
                raw: p.raw,
                escalated: p.escalated,
                urgentPending:
                  thread.hasPendingInteraction && !p.deferredReviewCard,
                onYou: waitsOnUser(kind) || p.protection !== "normal",
              };
            },
          }),
    [
      hasTodos,
      upNext.selection,
      ws.todos,
      ws.now,
      ws.upNextOptions,
      focusedWorkstreamIds,
      ws.server.upNextSignals,
      ws.server.recaps,
      ws.server.pendingQuestionKinds,
      prefs?.upNext.protectWaiting,
    ],
  );
  const effectiveExpanded = mixedUpNext
    ? showMore && mixedUpNext.more.length > 0
    : upNext.expanded;
  if (showMore !== effectiveExpanded) setShowMore(effectiveExpanded);
  const shownMixedItems = useMemo(
    () =>
      !mixedUpNext
        ? []
        : effectiveExpanded
          ? [...mixedUpNext.items, ...mixedUpNext.more]
          : mixedUpNext.items,
    [effectiveExpanded, mixedUpNext],
  );
  const shownNeedsRows = useMemo(
    () =>
      !mixedUpNext
        ? upNext.rows
        : shownMixedItems
            .filter(
              (
                item,
              ): item is {
                readonly kind: "thread";
                readonly key: string;
                readonly row: ThreadRow;
              } => item.kind === "thread",
            )
            .map((item) => item.row),
    [mixedUpNext, upNext.rows, shownMixedItems],
  );
  const moreCount = !mixedUpNext
    ? upNext.moreCount
    : effectiveExpanded
      ? 0
      : mixedUpNext.more.length;
  const rotatedUpNextThreadId = mixedUpNext
    ? mixedUpNext.rotatedThreadId
    : upNext.rotatedThreadId;
  const trimmedNeeds = !mixedUpNext ? upNext.trimmed : mixedUpNext.trimmedKeys;
  useLayoutEffect(() => {
    publishSidebarUpNext(upNext.state.shown);
  });
  useLayoutEffect(() => () => publishSidebarUpNext(null), []);
  const focus = { active: upNext.focused };
  const effectiveRecentPages =
    lastRecentLimit === ws.recentLimit ? recentPages : 1;
  if (lastRecentLimit !== ws.recentLimit) {
    setLastRecentLimit(ws.recentLimit);
    if (recentPages !== 1) setRecentPages(1);
  }
  const recent = useMemo(
    () => selectRecentWindow(projection, ws.recentLimit, effectiveRecentPages),
    [projection, ws.recentLimit, effectiveRecentPages],
  );
  if (recentPages !== recent.pages && lastRecentLimit === ws.recentLimit)
    setRecentPages(recent.pages);
  const recentRows = recent.rows;
  const recentMoreRef = useRef<HTMLButtonElement>(null);
  const recentLessRef = useRef<HTMLButtonElement>(null);
  const pendingRecentFocus = useRef<"more" | "less" | null>(null);
  const hasMoreRecent = recent.nextCount > 0;
  useLayoutEffect(() => {
    const target = pendingRecentFocus.current;
    if (!target) return;
    pendingRecentFocus.current = null;
    (target === "more" ? recentMoreRef : recentLessRef).current?.focus();
  }, [hasMoreRecent, recent.expanded]);
  const { threads: archivedThreads, rows: archivedRows } = useMemo(
    () => planArchived(archived.threads, sections, ws.showArchived),
    [archived.threads, sections, ws.showArchived],
  );

  const descendants = useMemo(
    () =>
      descendantsOf([
        ...[...projection.groups, projection.other, ...projection.dormant].map(
          (group) => group.rows,
        ),
        projection.snoozed,
      ]),
    [projection],
  );
  const currentRows = useMemo(() => rowsById(projection), [projection]);
  const folded = useCallback(
    (placement: RowLocation, id: string) =>
      isCollapsed(foldKey(placement, id), foldDefault(placement)),
    [isCollapsed],
  );
  /** One tree, top thread first, as `placement` draws it with folds applied. */
  const entriesOf = useCallback(
    (tree: readonly ThreadRow[], placement: RowLocation) =>
      visibleEntries(tree, placement, (id) => folded(placement, id)),
    [folded],
  );

  const listRef = useRef<HTMLDivElement>(null);
  // Rows place only once the server state has loaded, since snoozes and the
  // stored order move them.
  const listedIds = useMemo(
    () =>
      ws.status === "ready" && ws.server.loaded
        ? new Set(
            [...ws.threads, ...archivedThreads].map((thread) => thread.id),
          )
        : null,
    [ws.status, ws.server.loaded, ws.threads, archivedThreads],
  );
  const expandWorkstreamForThread = (threadId: string): boolean => {
    if (workstreamsCollapsed) return false;
    const targetsIn = (
      groups: readonly ThreadNode[],
      list: GroupList,
      prefix: readonly ExpandTarget[] = [],
    ): ExpandTarget[] | null => {
      for (const group of groups) {
        const path = workstreamPathForThread(group, threadId);
        if (!path) continue;
        const [top, ...nested] = path;
        return [
          ...prefix,
          ...(top ? [{ group: top, scope: collapseScopeOf(list) }] : []),
          ...nested.map((sub) => ({ group: sub })),
        ];
      }
      return null;
    };
    const targets =
      targetsIn(focusedGroups, "focused") ??
      (tiered && !showLower
        ? []
        : (targetsIn(populatedGroups, "populated") ??
          (other.total > 0 ? targetsIn([other], "other") : null) ??
          targetsIn(dormantGroups, "dormant", [
            { group: DORMANT_BAND, scope: DORMANT_SCOPE },
          ]) ??
          []));
    return expandGroups(targets);
  };
  useRevealActiveThread(
    listRef,
    activeThreadId,
    (id) => listedIds?.has(id) ?? false,
    experimental_scrollElement,
    expandWorkstreamForThread,
  );
  const captureLayout = useSpringFlip(listRef, [...focused].sort().join(" "));
  /** Focus covers a whole top-level group, so it names every section in it. */
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));

  const toggleFocus = useStableCallback((group: ThreadNode) => {
    setError(null);
    captureLayout(`group:${group.id}`);
    const ids = group.focused
      ? focusedIds.filter((id) => !group.sectionIds.includes(id))
      : [
          ...focusedIds,
          ...group.sectionIds.filter((id) => !focusedIds.includes(id)),
        ];
    ws.reorder({ kind: "focused", ids }).catch(report);
  });
  const onDrop = async (drop: Drop) => {
    setError(null);
    const plan = planDrop(
      drop,
      projection,
      sections,
      ws.server.order,
      ws.workstreams,
    );
    try {
      if (plan.assign) {
        const { within, ...target } = plan.assign;
        if (within && target.workstreamId) {
          setChoosingWorkstream(true);
          await ws.rpc.call("threadMoveToGroup", {
            ...target,
            workstreamId: target.workstreamId,
          });
        } else await ws.rpc.call("threadMove", target);
        await ws.refresh();
      }
      if (plan.reorder) await ws.reorder(plan.reorder);
    } catch (cause) {
      report(cause);
    } finally {
      setChoosingWorkstream(false);
    }
  };
  const { contextProps } = useSidebarDnd({
    containerRef: listRef,
    onDrop: (drop) => {
      void onDrop(drop);
    },
    acceptsThread: (from, to) => acceptsThreadDrop(from, to, ws.workstreams),
  });

  const currentRowActions = useLatest({
    applySnooze,
    setCustomSnooze,
    setSnoozes: ws.setSnoozes,
  });
  const handlers = useMemo<RowMenuHandlers>(
    () => ({
      snooze: (thread, when) =>
        currentRowActions.current.applySnooze({ threads: [thread] }, when),
      customSnooze: (thread) =>
        currentRowActions.current.setCustomSnooze({ threads: [thread] }),
      wake: (thread) =>
        wakeThreads(currentRowActions.current.setSnoozes, [thread]),
    }),
    [currentRowActions],
  );
  /** The status slot width these rows share (see `slotWidthOf`). */
  const { shape: spinnerShape } = useSpinner();
  const slotWidthOf = useCallback(
    (rows: readonly ThreadRow[]) =>
      slotWidthOfRows(rows, ws.work, spinnerShape),
    [ws.work, spinnerShape],
  );
  const needsSlot = useMemo(
    () => slotWidthOf(shownNeedsRows),
    [shownNeedsRows, slotWidthOf],
  );
  const groupSlot = useMemo(() => {
    let width = 0;
    for (const group of [
      ...focusedGroups,
      ...populatedGroups,
      ...dormantGroups,
      other,
    ]) {
      width = Math.max(width, groupSlotWidth(group, ws.work, spinnerShape));
      if (width === FULL_SLOT_PX) break;
    }
    return width;
  }, [
    focusedGroups,
    populatedGroups,
    dormantGroups,
    other,
    ws.work,
    spinnerShape,
  ]);
  const rowKey = (row: ThreadRow) => row.thread.id;
  const showMoreControl = showMore || moreCount > 0;
  const upNextItems = useMemo<UpNextItem[]>(() => {
    if (!ws.showForYou) return [];
    return !mixedUpNext
      ? shownNeedsRows.map((row) => ({ kind: "row" as const, row }))
      : shownMixedItems.map((item) =>
          item.kind === "thread"
            ? { kind: "row" as const, row: item.row }
            : {
                kind: "todo" as const,
                key: item.key,
                todo: item.todo,
                priority: item.priority,
              },
        );
  }, [ws.showForYou, mixedUpNext, shownNeedsRows, shownMixedItems]);
  // Up Next's rows as drawn: a change in which rows show waits out its burst,
  // then every slot moves at once (see `useSpringList`). Show more / Show less
  // lives in the card's pinned footer so it stays reachable when Up Next
  // overflows its viewport budget.
  const upNextPointer = usePointerHold();
  const upNextScrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedCardRef = useRef<HTMLElement | null>(null);
  const upNextSlots = useSpringList(upNextItems, upNextItemKey, {
    trimmed: trimmedNeeds,
    immediate: String(showMore),
    settleKey: activeThreadId,
    holdUntil: upNextPointer.holdUntil,
  });
  const showBand = upNextSlots.some((slot) => !slot.leaving);
  const pinnedRows = projection.pinnedThreads;
  const pinnedSlot = useMemo(
    () => slotWidthOf(pinnedRows),
    [pinnedRows, slotWidthOf],
  );
  const showPinned = pinnedRows.length > 0;
  useStickyPlateBudget({
    listRef,
    scrollElement: experimental_scrollElement,
    pinnedRef: pinnedCardRef,
    ready: ws.status !== "loading" && ws.status !== "error",
    showUpNext: showBand,
    showPinned,
  });
  const pinnedRowSlots = useSpringList(pinnedRows, rowKey, {
    burstMs: 0,
    enterDelayMs: 0,
    responseMs: 240,
  });
  const snoozes = ws.server.snoozes;
  // Colors and inline workstream identities read only the workstream tree's section
  // bindings and stored colors, so moving a thread leaves the renderers alone.
  const treeWorkstreams = ws.server.tree?.workstreams;
  const colorBindings = ws.server.tree?.groups;
  const storedColors = ws.server.tree?.colors;
  const workstreamBySection = useMemo(() => {
    const byId = new Map((treeWorkstreams ?? []).map((w) => [w.id, w]));
    const treeColors = colorBindings
      ? { groups: colorBindings, colors: storedColors }
      : undefined;
    const out = new Map<string, RowWorkstream>();
    for (const section of sections) {
      const workstreamId = colorBindings?.[section.id];
      const color = colorForWorkstream(section.id, treeColors, workstreamId);
      const node = workstreamId ? byId.get(workstreamId) : undefined;
      let name = section.name;
      let prefixColor: ReturnType<typeof colorForWorkstream> | undefined;
      if (node?.parentId) {
        prefixColor = colorForWorkstream(
          node.parentId,
          treeColors,
          node.parentId,
        );
        if (!splitWorkstreamName(name)) {
          const parent = byId.get(node.parentId);
          if (parent) name = `${parent.name}${PATH_SEPARATOR}${name}`;
        }
      }
      out.set(section.id, { name, color, prefixColor });
    }
    return out;
  }, [sections, treeWorkstreams, colorBindings, storedColors]);
  const workstreamById = useMemo(() => {
    const byId = new Map((treeWorkstreams ?? []).map((w) => [w.id, w]));
    const treeColors = colorBindings
      ? { groups: colorBindings, colors: storedColors }
      : undefined;
    const out = new Map<string, RowWorkstream>();
    for (const node of treeWorkstreams ?? []) {
      const color = colorForWorkstream(node.id, treeColors, node.id);
      const parent = node.parentId ? byId.get(node.parentId) : undefined;
      const prefixColor = node.parentId
        ? colorForWorkstream(node.parentId, treeColors, node.parentId)
        : undefined;
      const name =
        parent && !splitWorkstreamName(node.name)
          ? `${parent.name}${PATH_SEPARATOR}${node.name}`
          : node.name;
      out.set(node.id, { name, color, prefixColor });
    }
    return out;
  }, [treeWorkstreams, colorBindings, storedColors]);
  /**
   * Draws one row. Each row selects its own analysis, recap, and snooze (see
   * `SidebarThreadRow`), so a server change leaves this renderer, and every
   * group body memoized on it, as they were.
   */
  const renderRow = useCallback<RenderRow>(
    (
      { row, depth, key, disclosureExpanded },
      { placement, handle, slotWidth, label },
    ) => {
      const groupedBand =
        (placement === "recent" && bandOptions.recent.grouped) ||
        (placement === "snoozed" && bandOptions.snoozed.grouped) ||
        (placement === "archived" && bandOptions.archived.grouped);
      const workstream =
        label === undefined &&
        placement !== "group" &&
        !groupedBand &&
        row.workstreamId
          ? workstreamBySection.get(row.workstreamId)
          : undefined;
      return (
        <SidebarThreadRow
          key={key}
          handleRef={handle?.ref}
          handleListeners={handle?.listeners}
          thread={row.thread}
          depth={depth}
          context={label}
          workstream={workstream}
          placement={placement}
          slotWidth={slotWidth}
          rotatedUpNext={
            placement === "up-next" &&
            depth === 0 &&
            row.thread.id === rotatedUpNextThreadId
          }
          snoozePrefs={snoozePrefs}
          handlers={handlers}
          disclosureExpanded={disclosureExpanded}
          onNavigate={onNavigate}
          toggleDisclosure={toggle}
        />
      );
    },
    [
      bandOptions.archived.grouped,
      bandOptions.recent.grouped,
      bandOptions.snoozed.grouped,
      handlers,
      onNavigate,
      rotatedUpNextThreadId,
      snoozePrefs,
      toggle,
      workstreamBySection,
    ],
  );
  const planningSnoozeOf = useMemo(
    () => (thread: PluginSidebarThread) => snoozes[thread.id],
    [snoozes],
  );
  const recentPlan = useMemo(
    () =>
      planBandRows(
        recentRows,
        "recent",
        bandOptions.recent,
        planningSnoozeOf,
        nameOf,
        descendants,
      ),
    [recentRows, bandOptions.recent, planningSnoozeOf, nameOf, descendants],
  );
  // The Recents section opens and closes, and its rows enter and leave, on
  // the shared spring engine. Grouped by workstream, its rows sit in folded
  // sections instead (see `GroupedBand`).
  const recentSlot = useMemo(
    () => slotWidthOf(recentRows),
    [recentRows, slotWidthOf],
  );
  const sortedRecentRows = useMemo(
    () =>
      bandOptions.recent.grouped
        ? []
        : recentPlan[0]!.trees.map((tree) => tree[0]!),
    [bandOptions.recent.grouped, recentPlan],
  );
  const recentRowSlots = useSpringList(sortedRecentRows, rowKey, {
    burstMs: 0,
    enterDelayMs: 0,
    responseMs: 240,
  });
  const effectiveArchivedPages =
    lastArchivedLimit === ws.archivedLimit ? archivedPages : 1;
  if (lastArchivedLimit !== ws.archivedLimit) {
    setLastArchivedLimit(ws.archivedLimit);
    if (archivedPages !== 1) setArchivedPages(1);
  }
  const effectiveSnoozedPages =
    lastSnoozedLimit === ws.snoozedLimit ? snoozedPages : 1;
  if (lastSnoozedLimit !== ws.snoozedLimit) {
    setLastSnoozedLimit(ws.snoozedLimit);
    if (snoozedPages !== 1) setSnoozedPages(1);
  }
  const snoozedWindow = useMemo(
    () =>
      paginateBandRows(
        projection.snoozed,
        "snoozed",
        bandOptions.snoozed,
        planningSnoozeOf,
        nameOf,
        ws.snoozedLimit,
        effectiveSnoozedPages,
      ),
    [
      projection.snoozed,
      bandOptions.snoozed,
      planningSnoozeOf,
      nameOf,
      ws.snoozedLimit,
      effectiveSnoozedPages,
    ],
  );
  if (
    snoozedPages !== snoozedWindow.pages &&
    lastSnoozedLimit === ws.snoozedLimit
  )
    setSnoozedPages(snoozedWindow.pages);
  const archivedWindow = useMemo(
    () =>
      paginateBandRows(
        archivedRows,
        "archived",
        bandOptions.archived,
        planningSnoozeOf,
        nameOf,
        ws.archivedLimit,
        effectiveArchivedPages,
      ),
    [
      archivedRows,
      bandOptions.archived,
      planningSnoozeOf,
      nameOf,
      ws.archivedLimit,
      effectiveArchivedPages,
    ],
  );
  if (
    archivedPages !== archivedWindow.pages &&
    lastArchivedLimit === ws.archivedLimit
  )
    setArchivedPages(archivedWindow.pages);
  const archivedControlInset = bandOptions.archived.grouped
    ? SIDEBAR_GEOMETRY.sectionHeading.leftInset
    : bandTitleInset(slotWidthOf(archivedWindow.visibleRows));
  const snoozedControlInset = bandOptions.snoozed.grouped
    ? SIDEBAR_GEOMETRY.sectionHeading.leftInset
    : bandTitleInset(slotWidthOf(snoozedWindow.visibleRows));
  /** A band's rows, drawn in one list or grouped by workstream. */
  const bandBody = (
    placement: BandId,
    rows: readonly ThreadRow[],
    planned: readonly BandGroupPlan[],
  ) => (
    <GroupedBand
      placement={placement}
      planned={planned}
      grouped={bandOptions[placement].grouped}
      slotWidth={slotWidthOf(rows)}
      renderRow={renderRow}
      isCollapsed={isCollapsed}
      toggle={toggle}
      toggleAll={toggleAll}
    />
  );
  /** An overlay row followed, when expanded, by its visible descendants. */
  const renderOverlayTree = (
    row: ThreadRow,
    placement: RowLocation,
    slotWidth: number,
  ) =>
    entriesOf([row, ...(descendants.get(row.thread.id) ?? [])], placement).map(
      (entry) => renderRow(entry, { placement, slotWidth }),
    );
  /** The new thread starts in this workstream. */
  const newThreadIn = useCallback(
    (group: ThreadNode) => () => {
      setComposerPreset(
        group.hasSection
          ? { sectionId: group.id }
          : { workstreamId: group.workstreamId! },
        group.label,
      );
      navigate.toCompose({ focusPrompt: true });
    },
    [navigate],
  );
  /** Opens the workstream's Overview on the Workstreams page. */
  const openOverview = useCallback(
    (group: ThreadNode) => () => {
      navigate.toPluginPanel("home", { subPath: overviewSubPath(group.id) });
      onNavigate();
    },
    [navigate, onNavigate],
  );
  const colorOf = useCallback(
    (group: ThreadNode) =>
      colorForWorkstream(
        group.id,
        colorBindings && { groups: colorBindings, colors: storedColors },
        group.workstreamId,
      ),
    [colorBindings, storedColors],
  );

  /**
   * The container above the workstream, in the color the organizer gave that
   * container, so every area of one parent shows the same parent color.
   */
  const prefixColorOf = useCallback(
    (group: ThreadNode) =>
      group.parentWorkstreamId
        ? colorForWorkstream(
            group.parentWorkstreamId,
            colorBindings && { groups: colorBindings, colors: storedColors },
            group.parentWorkstreamId,
          )
        : undefined,
    [colorBindings, storedColors],
  );
  if (!tiered && (showLower || lowerExpanded.size > 0)) {
    setShowLower(false);
    setLowerExpanded(new Set());
  }
  const [prevTiered, setPrevTiered] = useState(tiered);
  const sameTiered = prevTiered === tiered;
  if (!sameTiered) setPrevTiered(tiered);
  const toggleLower = () => {
    if (showLower) setLowerExpanded(new Set());
    setShowLower(!showLower);
  };
  const toggleListedGroup = useStableCallback(
    (
      group: ThreadNode,
      options?: {
        list?: GroupList;
        allSiblings?: boolean;
        siblings?: readonly ThreadNode[];
      },
    ) => {
      const scope = options?.list ? collapseScopeOf(options.list) : undefined;
      if (!options?.allSiblings) return toggleGroup(group, scope);
      const siblings =
        options.siblings ??
        (options.list === "focused"
          ? focusedGroups
          : options.list === "dormant"
            ? dormantGroups
            : other.total > 0
              ? [...populatedGroups, other]
              : populatedGroups);
      toggleGroup(group, scope, siblings);
    },
  );
  const collapsedIn = (group: ThreadNode, list: GroupList) =>
    groupCollapsed(group, collapseScopeOf(list));
  /** One group of a list, spaced from the one above by that one's fold. */
  const listedGroup = (
    group: ThreadNode,
    list: GroupList,
    above: [ThreadNode, GroupList] | null,
  ) => (
    <ListedWorkstream
      key={group.id}
      group={group}
      list={list}
      collapsed={collapsedIn(group, list)}
      marginTop={workstreamGap(
        above?.[0] ?? null,
        group,
        above ? collapsedIn(...above) : false,
      )}
      headersDrag={headersDrag}
      prefixColorOf={prefixColorOf}
      toggleFocus={toggleFocus}
      toggleGroup={toggleListedGroup}
      renderRow={renderRow}
      choosingWorkstream={choosingWorkstream}
      colorOf={colorOf}
      newThreadIn={newThreadIn}
      openOverview={openOverview}
      groupSnoozeOf={groupSnoozeOf}
      groupCollapseKey={keyOf}
    />
  );
  /** A list's groups, each spaced from the one above by its collapse state. */
  const renderGroupList = (
    groups: readonly ThreadNode[],
    list: GroupList,
    /** The last group of the list above, whose fold sets the first gap. */
    above: [ThreadNode, GroupList] | null = null,
  ) =>
    groups.map((group, index) => {
      const listed = listedGroup(
        group,
        list,
        index > 0 ? [groups[index - 1]!, list] : above,
      );
      return list === "dormant" ? (
        <li key={group.id} className="list-none">
          {listed}
        </li>
      ) : (
        listed
      );
    });
  // Left edge matches the row titles in Up Next (see `bandTitleInset`).
  const bandControlClass = (tone: string) =>
    cn(
      "w-full cursor-pointer rounded-md py-0.5 pr-2 text-left text-[12px] transition-[padding] duration-[180ms] ease-out hover:bg-sidebar-accent/60 motion-reduce:transition-none",
      tone,
    );
  const bandControlStyle = { paddingLeft: bandTitleInset(needsSlot) };
  const recentControlClass =
    "min-w-0 flex-1 cursor-pointer rounded-md py-0.5 pr-2 text-left text-[12px] text-muted-foreground transition-[padding] duration-[180ms] ease-out hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring motion-reduce:transition-none";
  const recentControlInset = bandOptions.recent.grouped
    ? SIDEBAR_GEOMETRY.sectionHeading.leftInset
    : bandTitleInset(recentSlot);
  const recentCollapsed = isCollapsed(RECENT_FOLD, false);
  const recentBlock = (
    <SpringCollapse
      key="recent"
      open={ws.showRecent && recentRows.length > 0}
      data-flip-key="recent"
    >
      {() => (
        <Band
          title={BAND_LABELS.recent}
          count={recentRows.length}
          collapsed={recentCollapsed}
          toggle={() => toggle(RECENT_FOLD, false)}
          // Recents sits above the workstreams, or below them when some are
          // focused; the gap separates it from them either way.
          style={
            tiered
              ? { marginTop: SIDEBAR_GEOMETRY.gaps.betweenSections }
              : { marginBottom: SIDEBAR_GEOMETRY.gaps.betweenSections }
          }
          menu={
            <BandOptionsMenu
              section="recent"
              options={bandOptions.recent}
              onChange={(change) => updateBandOptions("recent", change)}
            />
          }
        >
          {bandOptions.recent.grouped
            ? bandBody("recent", recentRows, recentPlan)
            : recentRowSlots.map((slot) => (
                <li
                  key={slot.key}
                  ref={slot.ref}
                  className="list-none rounded-md"
                  {...presenceProps(slot.leaving ? "leave" : "idle")}
                >
                  <ul>
                    {renderOverlayTree(
                      currentRows.get(slot.item.thread.id) ?? slot.item,
                      "recent",
                      recentSlot,
                    )}
                  </ul>
                </li>
              ))}
          {hasMoreRecent || recent.expanded ? (
            <li className="flex list-none items-center gap-1">
              {hasMoreRecent ? (
                <button
                  ref={recentMoreRef}
                  type="button"
                  onClick={() => {
                    if (
                      recent.remaining <= recent.nextCount &&
                      document.activeElement === recentMoreRef.current
                    )
                      pendingRecentFocus.current = "less";
                    setRecentPages((pages) => pages + 1);
                  }}
                  className={recentControlClass}
                  style={{ paddingLeft: recentControlInset }}
                >
                  {`Show ${recent.nextCount} more`}
                </button>
              ) : null}
              {recent.expanded ? (
                <button
                  ref={recentLessRef}
                  type="button"
                  onClick={() => {
                    if (document.activeElement === recentLessRef.current)
                      pendingRecentFocus.current = "more";
                    setRecentPages(1);
                  }}
                  className={
                    hasMoreRecent
                      ? "shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring"
                      : recentControlClass
                  }
                  style={
                    hasMoreRecent
                      ? undefined
                      : { paddingLeft: recentControlInset }
                  }
                >
                  Show less
                </button>
              ) : null}
            </li>
          ) : null}
        </Band>
      )}
    </SpringCollapse>
  );
  const hasWorkstreams =
    focusedGroups.length +
      populatedGroups.length +
      dormantGroups.length +
      projection.other.total >
    0;
  /**
   * The heading over the workstreams, holding the organizing suggestions'
   * count, which opens them, and the workstreams' sort.
   */
  const workstreamsHeading = hasWorkstreams ? (
    <SuggestionsChip
      key="workstreams-heading"
      rpc={ws.rpc}
      sidebar={{
        projection,
        tree: ws.server.tree,
        sort: groupSort,
        manualOrder: ws.server.order.workstreams,
        sections,
        now: ws.now,
      }}
      count={ws.server.pendingSuggestions ?? 0}
      onOpenOrganize={() =>
        navigate.toPluginPanel("home", { subPath: "organize" })
      }
    >
      {(suggestions) => (
        <SectionHeading
          title="Workstreams"
          collapsed={workstreamsCollapsed}
          toggle={() => toggle(WORKSTREAMS_FOLD, false)}
        >
          {suggestions}
          <SidebarViewOptionsMenu
            sort={groupSort}
            onChange={(groupSort) =>
              void savePrefs({ sidebar: { groupSort } }).catch(report)
            }
          />
        </SectionHeading>
      )}
    </SuggestionsChip>
  ) : null;
  /** Everything below the focused workstreams, as one opening block. */
  const lowerBlock = (
    <SpringCollapse
      key="lower"
      open={hasLower && (!tiered || showLower)}
      animate={sameTiered}
      data-flip-key="lower"
    >
      {() => (
        <div className="flex flex-col">
          <SortableContext
            items={populatedGroupItems}
            strategy={verticalListSortingStrategy}
          >
            {renderGroupList(populatedGroups, "populated")}
          </SortableContext>
          {other.total > 0
            ? listedGroup(
                other,
                "other",
                populatedGroups.length > 0
                  ? [populatedGroups.at(-1)!, "populated"]
                  : null,
              )
            : null}
          {dormantGroups.length > 0 ? (
            <Band
              title="Dormant"
              flipKey="dormant"
              count={dormantGroups.length}
              collapsed={groupCollapsed(DORMANT_BAND, DORMANT_SCOPE)}
              toggle={() => toggleGroup(DORMANT_BAND, DORMANT_SCOPE)}
            >
              <SortableContext
                items={dormantGroupItems}
                strategy={verticalListSortingStrategy}
              >
                {renderGroupList(dormantGroups, "dormant")}
              </SortableContext>
            </Band>
          ) : null}
        </div>
      )}
    </SpringCollapse>
  );
  /**
   * The workstreams under their heading, folding with it. Not a region: each
   * workstream inside is one. With no workstream there is no heading, and
   * whatever remains (a block still closing) stands alone.
   */
  const workstreamsSection = (contents: ReactNode[]) =>
    workstreamsHeading ? (
      <Section
        key="workstreams"
        open={!workstreamsCollapsed}
        list={false}
        heading={workstreamsHeading}
      >
        {contents}
      </Section>
    ) : (
      contents
    );
  if (ws.status === "loading")
    return <p className="px-3 py-2 text-xs text-muted-foreground">Loading…</p>;
  if (ws.status === "error")
    return (
      <p className="px-3 py-2 text-xs text-destructive">
        Couldn't load threads.
      </p>
    );

  const showArchivedBand =
    ws.showArchived &&
    archived.experimental_archived?.status !== "error" &&
    (archivedThreads.length > 0 ||
      archived.experimental_archived?.status === "loading" ||
      archived.experimental_archived?.hasNextPage);
  const showSnoozedBand = ws.showSnoozed && projection.snoozed.length > 0;

  return (
    <DndContext {...contextProps}>
      <div
        ref={listRef}
        className="ws-list flex flex-col"
        data-group-slot-collapsed={groupSlot === 0 || undefined}
        style={{
          paddingLeft: SIDEBAR_GEOMETRY.container.paddingX,
          paddingRight: SIDEBAR_GEOMETRY.container.paddingX,
          paddingTop: SIDEBAR_GEOMETRY.container.paddingTop,
          paddingBottom: SIDEBAR_GEOMETRY.container.paddingBottom,
          ["--ws-list-pad-top" as string]: `${SIDEBAR_GEOMETRY.container.paddingTop}px`,
          ["--ws-group-slot-width" as string]: `${groupSlot}px`,
          ["--ws-group-slot-margin" as string]: groupSlot === 0 ? "2px" : "0px",
          ["--ws-group-slot-opacity" as string]: groupSlot === 0 ? "0" : "1",
          ["--ws-group-slot-indent" as string]: `${childIndent(groupSlot)}px`,
          ["--ws-group-slot-title-inset" as string]: `${categoryHeadingInset(groupSlot)}px`,
        }}
      >
        {error ? (
          <p
            role="alert"
            className="mx-2 rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive"
          >
            {error}
          </p>
        ) : null}
        {choosingWorkstream ? (
          <p
            role="status"
            className="mx-2 px-2 py-1 text-xs text-muted-foreground"
          >
            Choosing a workstream in the destination group…
          </p>
        ) : null}
        <button
          type="button"
          data-ws-search-trigger=""
          aria-label="Search threads"
          onClick={() => openThreadSearch({ onNavigate })}
          className="mx-2 mb-2 flex h-7 cursor-pointer items-center gap-2 rounded-md border border-sidebar-border/70 bg-sidebar-accent/35 px-2 text-left text-xs text-muted-foreground transition-[background-color,border-color,color] duration-150 hover:border-sidebar-border hover:bg-sidebar-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring"
        >
          <Icon name="Search" aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Search threads…</span>
          <KeyChip
            variant="quiet"
            className="ml-0 shrink-0 font-normal text-muted-foreground/80"
          >
            {searchShortcutLabel()}
          </KeyChip>
        </button>
        <SpringCollapse
          open={showBand || showPinned}
          data-flip-key="up-next"
          className="ws-up-next-sticky"
        >
          {() => (
            <div className="flex flex-col gap-[10px]">
              <SpringCollapse open={showBand} gap={10}>
                {() => (
                  <div onPointerMove={upNextPointer.onPointerMove}>
                    <Band
                      title={UP_NEXT}
                      box="attention"
                      scrollRef={upNextScrollRef}
                      markless={
                        needsSlot === 0 &&
                        !upNextSlots.some((slot) => slot.item.kind === "todo")
                      }
                      menu={
                        ws.todosEnabled ? (
                          <div className="flex items-center gap-0.5">
                            <QuickAddTodo workstreams={treeWorkstreams ?? []} />
                            <UpNextAdvanceSwitch />
                          </div>
                        ) : (
                          <UpNextAdvanceSwitch />
                        )
                      }
                      badge={
                        focus.active ? (
                          <Hint label="Showing focused workstreams">
                            <span
                              role="img"
                              aria-label="Showing focused workstreams"
                              className="inline-flex"
                            >
                              <FocusIcon className="size-3" />
                            </span>
                          </Hint>
                        ) : null
                      }
                      footer={
                        <SpringCollapse open={showMoreControl}>
                          {() => (
                            <button
                              type="button"
                              aria-expanded={showMore}
                              onClick={() => {
                                setShowMore((more) => {
                                  if (more && upNextScrollRef.current) {
                                    upNextScrollRef.current.scrollTop = 0;
                                  }
                                  return !more;
                                });
                              }}
                              className={bandControlClass(
                                "ws-needs-input-text",
                              )}
                              style={bandControlStyle}
                            >
                              {showMore
                                ? "Show less"
                                : `Show ${Math.max(1, moreCount)} more`}
                            </button>
                          )}
                        </SpringCollapse>
                      }
                    >
                      {upNextSlots.map((slot) => (
                        <li
                          key={slot.key}
                          ref={slot.ref}
                          className="list-none rounded-md"
                          {...presenceProps(slot.leaving ? "leave" : "idle")}
                        >
                          <ul>
                            {slot.item.kind === "row" ? (
                              renderOverlayTree(
                                currentRows.get(slot.item.row.thread.id) ??
                                  slot.item.row,
                                "up-next",
                                needsSlot,
                              )
                            ) : (
                              <SidebarTodoRow
                                todo={slot.item.todo}
                                priority={slot.item.priority}
                                workstream={
                                  slot.item.todo.workstreamId
                                    ? workstreamById.get(
                                        slot.item.todo.workstreamId,
                                      )
                                    : undefined
                                }
                                slotWidth={needsSlot}
                                snoozePrefs={snoozePrefs}
                                onNavigate={onNavigate}
                                onCustomSnooze={setCustomTodoSnooze}
                              />
                            )}
                          </ul>
                        </li>
                      ))}
                    </Band>
                  </div>
                )}
              </SpringCollapse>
              <SpringCollapse open={showPinned} gap={10}>
                {() => (
                  <div>
                    <Band
                      title={PINNED}
                      box="pinned"
                      cardRef={pinnedCardRef}
                      markless={pinnedSlot === 0}
                      badge={
                        <span className="inline-flex items-center">
                          <Icon name="Pin" className="size-3" />
                        </span>
                      }
                    >
                      {pinnedRowSlots.map((slot) => (
                        <li
                          key={slot.key}
                          ref={slot.ref}
                          className="list-none rounded-md"
                          {...presenceProps(slot.leaving ? "leave" : "idle")}
                        >
                          <ul>
                            {renderOverlayTree(
                              currentRows.get(slot.item.thread.id) ?? slot.item,
                              "pinned",
                              pinnedSlot,
                            )}
                          </ul>
                        </li>
                      ))}
                    </Band>
                  </div>
                )}
              </SpringCollapse>
            </div>
          )}
        </SpringCollapse>
        {tiered
          ? [
              workstreamsSection([
                <SortableContext
                  key="focused"
                  items={focusedGroupItems}
                  strategy={verticalListSortingStrategy}
                >
                  {renderGroupList(focusedGroups, "focused")}
                </SortableContext>,
                ...(hasLower
                  ? [
                      <LowerToggle
                        key="lower-toggle"
                        open={showLower}
                        needsYou={lowerNeedsYou ? lowerCounts.needsYou : 0}
                        total={lowerTotal ? lowerCounts.total : 0}
                        onToggle={toggleLower}
                      />,
                    ]
                  : []),
                lowerBlock,
              ]),
              recentBlock,
            ]
          : [recentBlock, workstreamsSection([lowerBlock])]}
        {showArchivedBand ? (
          <Band
            title="Archived"
            flipKey="archived"
            style={{ marginTop: SIDEBAR_GEOMETRY.gaps.betweenSections }}
            count={archivedThreads.length}
            collapsed={isCollapsed("__archived", true)}
            toggle={() => toggle("__archived", true)}
            menu={
              <BandOptionsMenu
                section="archived"
                options={bandOptions.archived}
                onChange={(change) => updateBandOptions("archived", change)}
              />
            }
          >
            {bandBody(
              "archived",
              archivedWindow.visibleRows,
              archivedWindow.planned,
            )}
            {archivedWindow.nextCount > 0 || archivedWindow.expanded ? (
              <li className="flex list-none items-center gap-1">
                {archivedWindow.nextCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setArchivedPages((pages) => pages + 1)}
                    className={recentControlClass}
                    style={{ paddingLeft: archivedControlInset }}
                  >
                    {`Show ${archivedWindow.nextCount} more`}
                  </button>
                ) : null}
                {archivedWindow.expanded ? (
                  <button
                    type="button"
                    onClick={() => setArchivedPages(1)}
                    className={
                      archivedWindow.nextCount > 0
                        ? "shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring"
                        : recentControlClass
                    }
                    style={
                      archivedWindow.nextCount > 0
                        ? undefined
                        : { paddingLeft: archivedControlInset }
                    }
                  >
                    Show less
                  </button>
                ) : null}
              </li>
            ) : null}
            {archived.experimental_archived?.status === "loading" ? (
              <li className="list-none px-2 py-1 text-xs text-muted-foreground">
                Loading archived threads…
              </li>
            ) : null}
            {archived.experimental_archived?.hasNextPage ? (
              <li className="list-none px-2 pt-1">
                <button
                  type="button"
                  disabled={archived.experimental_archived.isFetchingNextPage}
                  onClick={() =>
                    void archived.experimental_archived?.fetchNextPage()
                  }
                  className="w-full rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground disabled:opacity-50"
                >
                  {archived.experimental_archived.isFetchingNextPage
                    ? "Loading…"
                    : "Load more archived threads"}
                </button>
              </li>
            ) : null}
          </Band>
        ) : null}
        {showSnoozedBand ? (
          <Band
            title="Snoozed"
            flipKey="snoozed"
            style={
              showArchivedBand
                ? undefined
                : { marginTop: SIDEBAR_GEOMETRY.gaps.betweenSections }
            }
            count={projection.snoozed.filter((row) => row.depth === 0).length}
            collapsed={isCollapsed("__snoozed", true)}
            toggle={() => toggle("__snoozed", true)}
            menu={
              <BandOptionsMenu
                section="snoozed"
                options={bandOptions.snoozed}
                onChange={(change) => updateBandOptions("snoozed", change)}
              />
            }
          >
            {bandBody(
              "snoozed",
              snoozedWindow.visibleRows,
              snoozedWindow.planned,
            )}
            {snoozedWindow.nextCount > 0 || snoozedWindow.expanded ? (
              <li className="flex list-none items-center gap-1">
                {snoozedWindow.nextCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSnoozedPages((pages) => pages + 1)}
                    className={recentControlClass}
                    style={{ paddingLeft: snoozedControlInset }}
                  >
                    {`Show ${snoozedWindow.nextCount} more`}
                  </button>
                ) : null}
                {snoozedWindow.expanded ? (
                  <button
                    type="button"
                    onClick={() => setSnoozedPages(1)}
                    className={
                      snoozedWindow.nextCount > 0
                        ? "shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring"
                        : recentControlClass
                    }
                    style={
                      snoozedWindow.nextCount > 0
                        ? undefined
                        : { paddingLeft: snoozedControlInset }
                    }
                  >
                    Show less
                  </button>
                ) : null}
              </li>
            ) : null}
          </Band>
        ) : null}
        <CustomSnoozeDialog
          open={customSnooze !== null}
          onClose={() => setCustomSnooze(null)}
          onSubmit={(when) => {
            if (customSnooze) applySnooze(customSnooze, when);
          }}
        />
        <CustomSnoozeDialog
          open={ws.todosEnabled && customTodoSnooze !== null}
          onClose={() => setCustomTodoSnooze(null)}
          onSubmit={(when) => {
            if (!customTodoSnooze) return;
            const until = when.until ?? Date.now() + 24 * 60 * 60 * 1000;
            void snoozeTodoWithToast(ws.rpc, customTodoSnooze, until);
            setCustomTodoSnooze(null);
          }}
        />
      </div>
    </DndContext>
  );
}

/**
 * A list's sortable ids, one array while they are unchanged. dnd-kit renders
 * every sortable in a context whose items change identity, so a group whose
 * rows changed would otherwise render every header beside it.
 */
function useGroupItems(groups: readonly ThreadNode[]): string[] {
  const key = groups.map((group) => groupKey(group.id)).join("\n");
  return useMemo(() => (key ? key.split("\n") : []), [key]);
}

/** The band of threads most worth the user's attention (see `selectUpNext`). */
const UP_NEXT = "Up Next";

/** One of Up Next's slots: a thread row or a todo row. */
type UpNextItem =
  | { readonly kind: "row"; readonly row: ThreadRow }
  | {
      readonly kind: "todo";
      readonly key: string;
      readonly todo: Todo;
      readonly priority: TodoUpNextPriority;
    };
const upNextItemKey = (item: UpNextItem) =>
  item.kind === "row" ? item.row.thread.id : item.key;
const PINNED = "Pinned";
/** The fold keys of the Recents and Workstreams sections, open by default. */
const RECENT_FOLD = "__recent";
const WORKSTREAMS_FOLD = "__workstreams";
