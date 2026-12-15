/**
 * Keeps the sticky Up Next + Pinned plate bounded to the enclosing sidebar
 * scrollport so expanding Up Next (or pinning many threads) never traps the
 * collapse control off-screen or covers the workstreams underneath.
 *
 * The budget is written directly to CSS custom properties and a data attribute
 * on `.ws-list`, so window resizes and Pinned height changes settle without
 * re-rendering the thread list.
 */
import { useLayoutEffect, type RefObject } from "react";
import { resolveScroller } from "./revealActive.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";

/**
 * Maximum share of the sidebar scrollport the sticky plate (including top list
 * padding and its bottom fade pad) may occupy, leaving at least 35% below for
 * the workstreams list.
 */
export const STICKY_PLATE_MAX_SHARE = 0.65;

/**
 * Maximum share of the shared card budget Pinned may take while Up Next is
 * also visible. When Pinned is shorter than this ceiling, Up Next uses the
 * remaining budget.
 */
export const PINNED_SHARED_MAX_SHARE = 0.35;

/**
 * Below this card budget (in px), the enclosing scrollport is too short to
 * hold a usable sticky plate above the workstreams list, so the plate unsticks
 * and scrolls with the rest of the sidebar.
 */
export const MIN_STICKY_PLATE_BUDGET_PX = 140;

/** Gap between Up Next and Pinned inside the plate, and its bottom fade pad. */
export const STICKY_CARD_GAP_PX = 10;

export type StickyPlateBudget = {
  /** Max height (px) for the Up Next card, or null when uncapped. */
  readonly upNextMaxHeight: number | null;
  /** Max height (px) for the Pinned card, or null when uncapped. */
  readonly pinnedMaxHeight: number | null;
  /** True when the scrollport is too short to keep the plate sticky. */
  readonly unstick: boolean;
};

/**
 * Splits the sticky plate's vertical budget between Up Next and Pinned for a
 * sidebar scrollport of `viewportHeight` px.
 */
export function computeStickyPlateBudget({
  viewportHeight,
  showUpNext,
  showPinned,
  pinnedHeight,
  padTop = SIDEBAR_GEOMETRY.container.paddingTop,
}: {
  viewportHeight: number;
  showUpNext: boolean;
  showPinned: boolean;
  pinnedHeight: number | null;
  padTop?: number;
}): StickyPlateBudget {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return { upNextMaxHeight: null, pinnedMaxHeight: null, unstick: false };
  }
  const plateBudget =
    Math.floor(viewportHeight * STICKY_PLATE_MAX_SHARE) -
    padTop -
    STICKY_CARD_GAP_PX;
  if (plateBudget < MIN_STICKY_PLATE_BUDGET_PX) {
    return { upNextMaxHeight: null, pinnedMaxHeight: null, unstick: true };
  }
  if (showUpNext && !showPinned) {
    return {
      upNextMaxHeight: plateBudget,
      pinnedMaxHeight: null,
      unstick: false,
    };
  }
  if (!showUpNext && showPinned) {
    return {
      upNextMaxHeight: null,
      pinnedMaxHeight: plateBudget,
      unstick: false,
    };
  }
  if (showUpNext && showPinned) {
    const available = Math.max(0, plateBudget - STICKY_CARD_GAP_PX);
    const pinnedMaxHeight = Math.floor(available * PINNED_SHARED_MAX_SHARE);
    const usedByPinned =
      pinnedHeight !== null && pinnedHeight > 0
        ? Math.min(Math.ceil(pinnedHeight), pinnedMaxHeight)
        : pinnedMaxHeight;
    const upNextMaxHeight = Math.max(0, available - usedByPinned);
    return { upNextMaxHeight, pinnedMaxHeight, unstick: false };
  }
  return { upNextMaxHeight: null, pinnedMaxHeight: null, unstick: false };
}

function applyStickyPlateBudget(
  list: HTMLElement,
  budget: StickyPlateBudget,
): void {
  if (budget.upNextMaxHeight !== null) {
    list.style.setProperty(
      "--ws-up-next-max-height",
      `${budget.upNextMaxHeight}px`,
    );
  } else {
    list.style.removeProperty("--ws-up-next-max-height");
  }
  if (budget.pinnedMaxHeight !== null) {
    list.style.setProperty(
      "--ws-pinned-max-height",
      `${budget.pinnedMaxHeight}px`,
    );
  } else {
    list.style.removeProperty("--ws-pinned-max-height");
  }
  list.toggleAttribute("data-sticky-plate-disabled", budget.unstick);
}

/**
 * Observes the sidebar's scroll container (and the Pinned card when both bands
 * are open) and keeps `--ws-up-next-max-height`, `--ws-pinned-max-height`, and
 * `data-sticky-plate-disabled` on `.ws-list` in sync with the viewport height.
 */
export function useStickyPlateBudget({
  listRef,
  scrollElement,
  pinnedRef,
  ready,
  showUpNext,
  showPinned,
}: {
  listRef: RefObject<HTMLElement | null>;
  scrollElement?: HTMLElement | null;
  pinnedRef: RefObject<HTMLElement | null>;
  /** True once `.ws-list` is mounted (not in loading/error state). */
  ready: boolean;
  showUpNext: boolean;
  showPinned: boolean;
}): void {
  useLayoutEffect(() => {
    if (!ready) return;
    const list = listRef.current;
    if (!list) return;
    if (!showUpNext && !showPinned) {
      applyStickyPlateBudget(list, {
        upNextMaxHeight: null,
        pinnedMaxHeight: null,
        unstick: false,
      });
      return;
    }
    const scroller = resolveScroller(list, scrollElement);
    if (!scroller) return;

    const apply = () => {
      const pinnedEl = showPinned ? pinnedRef.current : null;
      const pinnedHeight = pinnedEl
        ? pinnedEl.getBoundingClientRect().height
        : null;
      applyStickyPlateBudget(
        list,
        computeStickyPlateBudget({
          viewportHeight: scroller.clientHeight,
          showUpNext,
          showPinned,
          pinnedHeight,
        }),
      );
    };

    apply();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(scroller);
    if (showPinned && pinnedRef.current) observer.observe(pinnedRef.current);
    return () => observer.disconnect();
  }, [listRef, scrollElement, pinnedRef, ready, showUpNext, showPinned]);
}
