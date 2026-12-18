/**
 * Measures the visible content viewport of BB's enclosing thread scroller so
 * inline workflow cards stay within it (below any persistent sticky heading
 * and above the sticky composer footer) instead of pushing their options or
 * footer behind the composer.
 */
import { useLayoutEffect, useState, type RefObject } from "react";

/** Vertical breathing room above and below the card inside the visible band. */
const CARD_VIEWPORT_BREATHING_PX = 40;
/** Floor for the inner card height so a very short pane stays usable. */
const MIN_INLINE_CARD_INNER_HEIGHT_PX = 160;
/** CSS custom property set on inline card shells to cap their inner form height. */
export const INLINE_CARD_MAX_HEIGHT_VAR = "--ws-inline-card-max-h";

function findEnclosingThreadScroller(element: HTMLElement): HTMLElement | null {
  return (
    element.closest<HTMLElement>("[data-thread-window] .thread-scrollbar") ??
    element.closest<HTMLElement>(".thread-scrollbar")
  );
}

function findScrollFooter(scroller: HTMLElement): HTMLElement | null {
  const content = scroller.firstElementChild;
  if (content instanceof HTMLElement) {
    for (const child of content.children) {
      if (
        child instanceof HTMLElement &&
        child.hasAttribute("data-scroll-footer")
      ) {
        return child;
      }
    }
  }
  return scroller.querySelector<HTMLElement>("[data-scroll-footer]");
}

/**
 * Top clearance over the thread scroller at the resting bottom position where
 * inline cards sit: `StickyGoalHeader` stays expanded at the bottom of a thread,
 * so use its expanded clearance when mounted (falling back to
 * `scroll-padding-top`). Keeping the expanded clearance also avoids resizing
 * the card while the reader scrolls up and collapses the heading.
 */
function measureTopInset(scroller: HTMLElement): number {
  const goalRoot = scroller.querySelector<HTMLElement>(
    "[data-workstreams-sticky-goal]",
  );
  if (goalRoot) {
    const expanded = Number(goalRoot.dataset.wsExpandedClearance);
    if (Number.isFinite(expanded) && expanded >= 0) return expanded;
  }
  const inlinePadding = Number.parseFloat(
    scroller.style.getPropertyValue("scroll-padding-top"),
  );
  if (Number.isFinite(inlinePadding) && inlinePadding > 0) {
    return inlinePadding;
  }
  const computed = Number.parseFloat(
    getComputedStyle(scroller).scrollPaddingTop,
  );
  return Number.isFinite(computed) && computed > 0 ? computed : 0;
}

function measureVerticalChrome(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return (
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0) +
    (Number.parseFloat(style.borderTopWidth) || 0) +
    (Number.parseFloat(style.borderBottomWidth) || 0)
  );
}

/**
 * Computes the maximum inner height (in pixels) for an inline card inside BB's
 * thread scroller so its outer border box fits within the visible content
 * viewport. Returns `null` when no sized thread scroller surrounds `container`.
 */
function measureContentViewportCardCap(container: HTMLElement): number | null {
  const scroller = findEnclosingThreadScroller(container);
  if (!scroller) return null;
  const scrollerHeight =
    scroller.clientHeight || scroller.getBoundingClientRect().height;
  if (!Number.isFinite(scrollerHeight) || scrollerHeight <= 0) return null;
  const topInset = measureTopInset(scroller);
  const footer = findScrollFooter(scroller);
  const footerHeight = footer ? footer.getBoundingClientRect().height : 0;
  const visibleBand = scrollerHeight - topInset - footerHeight;
  if (!Number.isFinite(visibleBand)) return null;
  const chrome = measureVerticalChrome(container);
  const outerCap = Math.floor(visibleBand - CARD_VIEWPORT_BREATHING_PX);
  return Math.max(
    MIN_INLINE_CARD_INNER_HEIGHT_PX,
    Math.floor(outerCap - chrome),
  );
}

/**
 * Tracks the enclosing thread content viewport's maximum inner card height
 * across pane resizes, sticky composer footer changes, and sticky heading
 * clearance updates.
 */
export function useContentViewportCap(
  containerRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): number | null {
  const [maxHeightPx, setMaxHeightPx] = useState<number | null>(null);

  if (!enabled && maxHeightPx !== null) {
    setMaxHeightPx(null);
  }

  useLayoutEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    if (!container) return;
    const scroller = findEnclosingThreadScroller(container);
    if (!scroller) {
      setMaxHeightPx((prev) => (prev === null ? prev : null));
      return;
    }

    let observedFooter: HTMLElement | null = null;
    let observedGoalRoot: HTMLElement | null = null;
    let goalObserver: MutationObserver | null = null;

    const update = () => {
      const next = measureContentViewportCardCap(container);
      setMaxHeightPx((prev) => (prev === next ? prev : next));
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    resizeObserver?.observe(scroller);

    const syncAuxiliaryObservers = () => {
      const nextFooter = findScrollFooter(scroller);
      if (nextFooter !== observedFooter) {
        if (observedFooter) resizeObserver?.unobserve(observedFooter);
        observedFooter = nextFooter;
        if (observedFooter) resizeObserver?.observe(observedFooter);
      }
      const nextGoalRoot = scroller.querySelector<HTMLElement>(
        "[data-workstreams-sticky-goal]",
      );
      if (nextGoalRoot !== observedGoalRoot) {
        goalObserver?.disconnect();
        goalObserver = null;
        observedGoalRoot = nextGoalRoot;
        if (observedGoalRoot && typeof MutationObserver !== "undefined") {
          goalObserver = new MutationObserver(update);
          goalObserver.observe(observedGoalRoot, {
            attributes: true,
            attributeFilter: ["data-ws-expanded-clearance"],
          });
        }
      }
    };

    syncAuxiliaryObservers();
    update();

    // Catch a sibling StickyGoalHeader mounting in the same commit or a footer
    // swap on the direct scroll-content wrapper without observing message rows.
    const content = scroller.firstElementChild;
    const contentObserver =
      content instanceof HTMLElement && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            syncAuxiliaryObservers();
            update();
          })
        : null;
    if (content instanceof HTMLElement) {
      contentObserver?.observe(content, { childList: true });
    }

    const frame =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(() => {
            syncAuxiliaryObservers();
            update();
          })
        : 0;

    if (!resizeObserver && typeof window !== "undefined") {
      window.addEventListener("resize", update, { passive: true });
    }

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      goalObserver?.disconnect();
      contentObserver?.disconnect();
      if (!resizeObserver && typeof window !== "undefined") {
        window.removeEventListener("resize", update);
      }
    };
  }, [containerRef, enabled]);

  return enabled ? maxHeightPx : null;
}
