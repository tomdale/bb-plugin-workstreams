import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { WorkstreamNode } from "../../domain/groups.ts";
import type { WorkstreamThread } from "../../domain/project.ts";
import { useLatest } from "../useLatest.ts";
import { ScrollSpring } from "./motion.ts";
import { LOCATION_TRAITS, type RowLocation } from "./rows.ts";

/** Room left between a revealed row and the scroll region's edge. */
const REVEAL_MARGIN_PX = 8;
/**
 * How long after a reveal the list keeps the row in view while its layout
 * settles: bands opening, and data such as pull requests arriving, move rows
 * for a moment after the first draw.
 */
const SETTLE_MS = 2000;
/** Input on the scroller that means the user took over its scrolling. */
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "pointerdown"] as const;

/**
 * Collapsible workstream headers enclosing `threadId` from outermost to
 * innermost, skipping inline workstreams that draw under their parent's header.
 */
export function workstreamPathForThread<T extends WorkstreamThread>(
  node: WorkstreamNode<T>,
  threadId: string,
): WorkstreamNode<T>[] | null {
  if (node.rows.some((row) => row.thread.id === threadId)) {
    return node.inline ? [] : [node];
  }
  for (const sub of node.workstreams) {
    const subPath = workstreamPathForThread(sub, threadId);
    if (subPath) return node.inline ? subPath : [node, ...subPath];
  }
  return null;
}

/**
 * Scrolls the sidebar just enough to show the active thread's row whenever a
 * thread becomes active, including the one open when the list mounts. The
 * initial reveal on mount snaps directly to the row; switching threads glides
 * smoothly on {@link ScrollSpring}.
 *
 * Only the thread's row in its workstream (or in Snoozed or Archived) counts,
 * not its copies in Up Next, Pinned, or Recents (see `revealThreadRow`). When
 * `expandFor` opens a collapsed parent workstream for the thread, the reveal
 * waits for the commit that draws the row before scrolling it into view. A row
 * still hidden inside another collapsed section leaves the scroll position
 * alone, even when an overlay shows it.
 *
 * The reveal waits until `listed(threadId)` says the list holds the thread,
 * so a thread opened before its row arrives (a new one, or before the
 * sidebar loads) is revealed when the row is drawn. For `SETTLE_MS` after
 * that, each change in the list's size reveals the row again, until the user
 * scrolls the sidebar themselves; after that a row that moves out of view
 * stays where it went.
 */
export function useRevealActiveThread(
  listRef: RefObject<HTMLElement | null>,
  activeThreadId: string | null,
  listed: (threadId: string) => boolean,
  scrollElement?: HTMLElement | null,
  expandFor?: (threadId: string) => boolean,
): void {
  const pending = useRef<string | null>(null);
  const expanded = useRef(false);
  const lastThreadId = useRef<string | null | undefined>(undefined);
  const animatePending = useRef(false);
  const stopSettling = useRef<() => void>(() => {});
  const [scrollSpring] = useState(() => new ScrollSpring());
  const hostScroller = useLatest<HTMLElement | null>(scrollElement ?? null);
  useLayoutEffect(() => {
    stopSettling.current();
    scrollSpring.stop();
    animatePending.current =
      lastThreadId.current !== undefined &&
      lastThreadId.current !== activeThreadId;
    lastThreadId.current = activeThreadId;
    pending.current = activeThreadId;
    expanded.current = false;
  }, [activeThreadId, scrollSpring]);
  useEffect(
    () => () => {
      stopSettling.current();
      scrollSpring.stop();
    },
    [scrollSpring],
  );
  // Runs after every commit, so the reveal happens in the first one that
  // draws the thread's row (after `expandFor` opens any collapsed workstream).
  useLayoutEffect(() => {
    const threadId = pending.current;
    const list = listRef.current;
    if (!threadId || !list || !listed(threadId)) return;
    if (!expanded.current) {
      expanded.current = true;
      if (expandFor?.(threadId)) return;
    }
    pending.current = null;
    const scroller = resolveScroller(list, hostScroller.current);
    const applyScroll = animatePending.current
      ? (targetScroller: HTMLElement, target: number) =>
          scrollSpring.scrollTo(targetScroller, target)
      : undefined;
    const height = revealThreadRow(list, threadId, scroller, applyScroll);
    stopSettling.current = keepRevealed(
      list,
      threadId,
      scroller,
      height,
      applyScroll,
      applyScroll ? () => scrollSpring.stop() : undefined,
    );
  });
}

function observedHeight(
  entries?: readonly ResizeObserverEntry[],
): number | null {
  const entry = entries?.at(-1);
  if (!entry) return null;
  const block = entry.borderBoxSize?.[0]?.blockSize;
  return typeof block === "number" ? block : entry.contentRect.height;
}

/**
 * Reveals `threadId`'s row again whenever `list` changes height, for
 * `SETTLE_MS` or until the user scrolls. Returns what stops it early.
 */
function keepRevealed(
  list: HTMLElement,
  threadId: string,
  scrollElement?: HTMLElement | null,
  initialHeight: number | null = null,
  scrollTo?: (scroller: HTMLElement, target: number) => void,
  cancelScroll?: () => void,
): () => void {
  const scroller = resolveScroller(list, scrollElement);
  if (!scroller || typeof ResizeObserver === "undefined") return () => {};
  let lastHeight = initialHeight;
  const observer = new ResizeObserver((entries) => {
    const height = observedHeight(entries);
    if (height !== null) {
      if (lastHeight === null) {
        lastHeight = height;
        return;
      }
      if (Math.abs(height - lastHeight) < 0.5) return;
      lastHeight = height;
    }
    revealThreadRow(list, threadId, scroller, scrollTo);
  });
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of USER_SCROLL_EVENTS)
      scroller.removeEventListener(type, onUserScroll);
  };
  const onUserScroll = () => {
    stop();
    cancelScroll?.();
  };
  const timer = setTimeout(stop, SETTLE_MS);
  for (const type of USER_SCROLL_EVENTS)
    scroller.addEventListener(type, onUserScroll, { passive: true });
  observer.observe(list);
  return stop;
}

function threadAnchorSelector(threadId: string): string {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(threadId)
      : threadId.replace(/["\\]/g, "\\$&");
  return `[data-sidebar-thread-id="${escaped}"]`;
}

/**
 * Scrolls `list`'s scrolling ancestor the least distance that brings one of
 * `threadId`'s drawn rows in the workstreams, Snoozed, or Archived fully into
 * view, unless one already is. Overlay rows (Up Next, Pinned, Recents) never
 * count: the reveal shows where the thread sits among its workstreams, which
 * its copy in an overlay doesn't.
 *
 * Rows scrolling under the sticky Up Next and Pinned plate are hidden by it,
 * so the visible region starts below the plate and its fade. Rows in a
 * closing fold are leaving and do not count.
 *
 * Returns `list`'s height when geometry was read so `keepRevealed` can skip
 * ResizeObserver deliveries whose height did not change.
 */
export function revealThreadRow(
  list: HTMLElement,
  threadId: string,
  scrollElement?: HTMLElement | null,
  scrollTo?: (scroller: HTMLElement, target: number) => void,
): number | null {
  const scroller = resolveScroller(list, scrollElement);
  if (!scroller) return null;
  const rows = [
    ...list.querySelectorAll<HTMLElement>(threadAnchorSelector(threadId)),
  ]
    .filter(
      (anchor) =>
        anchor.dataset.sidebarThreadId === threadId &&
        !anchor.closest('[inert], [data-presence="leave"]'),
    )
    .map((anchor) => anchor.closest<HTMLElement>(".ws-row") ?? anchor)
    .filter((row) => !isOverlayRow(row) && row.getClientRects().length > 0);
  if (rows.length === 0) return null;

  const listHeight = list.getBoundingClientRect().height;
  const frame = scroller.getBoundingClientRect();
  const top = frame.top + scroller.clientTop;
  const bottom = top + scroller.clientHeight;
  const plate = list.hasAttribute("data-sticky-plate-disabled")
    ? null
    : list.querySelector<HTMLElement>(".ws-up-next-sticky");
  // The plate's `::after` fades the rows up to `--ws-up-next-heading-gap`
  // below its box (see `.ws-up-next-sticky` in styles.css), so they count as
  // under it too.
  const belowPlate = plate
    ? Math.max(
        top,
        plate.getBoundingClientRect().bottom +
          (parseFloat(
            getComputedStyle(plate).getPropertyValue(
              "--ws-up-next-heading-gap",
            ),
          ) || 0),
      )
    : top;

  let scrollBy: number | null = null;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (box.top >= belowPlate - 0.5 && box.bottom <= bottom + 0.5)
      return listHeight;
    const delta =
      box.top < belowPlate
        ? box.top - belowPlate - REVEAL_MARGIN_PX
        : box.bottom - bottom + REVEAL_MARGIN_PX;
    if (scrollBy === null || Math.abs(delta) < Math.abs(scrollBy))
      scrollBy = delta;
  }
  if (scrollBy !== null) {
    const target = Math.max(0, scroller.scrollTop + scrollBy);
    if (scrollTo) scrollTo(scroller, target);
    else scroller.scrollTop = target;
  }
  return listHeight;
}

/** Whether `row` is a copy in an overlay band (see `LOCATION_TRAITS`). */
function isOverlayRow(row: HTMLElement): boolean {
  const location = row.dataset.rowLocation as RowLocation | undefined;
  return location !== undefined && LOCATION_TRAITS[location].overlay;
}

export function resolveScroller(
  list: HTMLElement,
  scrollElement?: HTMLElement | null,
): HTMLElement | null {
  if (scrollElement && scrollElement.contains(list)) return scrollElement;
  return scrollerOf(list);
}

/**
 * The nearest ancestor that scrolls vertically. `scrollIntoView` isn't used
 * because it also scrolls BB's `overflow-hidden` layout containers.
 */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}
