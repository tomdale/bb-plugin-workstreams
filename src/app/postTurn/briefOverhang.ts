import { useLayoutEffect, type RefObject } from "react";
import { findThreadScroller } from "./briefScroll.ts";

/**
 * Minimum space from the thread scroller's left edge to the Turn Brief's prose
 * column: 9rem (`--ws-brief-axis` = 8rem margin + 1rem gap) plus 1rem clearance
 * so overhanging margin headings never touch the sidebar border.
 */
const OVERHANG_MIN_LEFT_REM = 10;
/** Matches `@container doc (max-width: 24rem)` where margin headings stack. */
const NARROW_MAX_REM = 24;

export function canBriefOverhang(host: HTMLElement): boolean {
  const scroller = findThreadScroller(host);
  if (!scroller) return false;
  const hostRect = host.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();
  if (hostRect.width <= 0 || scrollerRect.width <= 0) return false;
  const rootFontSize =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;
  if (hostRect.width <= NARROW_MAX_REM * rootFontSize) return false;
  const padLeft = Number.parseFloat(getComputedStyle(host).paddingLeft) || 0;
  const availableLeft = hostRect.left + padLeft - scrollerRect.left;
  return availableLeft >= OVERHANG_MIN_LEFT_REM * rootFontSize;
}

/**
 * Toggles `data-ws-brief-overhang` on a `[data-ws-post-turn]` host whenever
 * the thread scroller leaves enough space to the left of the centered message
 * column for the Turn Brief's 9rem margin gutter to overhang outside it.
 *
 * Observing the scroller, its first child (`.@container/page`, whose
 * content-box shrinks when a right rail adds `padding-right`), and the host
 * keeps the attribute current across sidebar, rail, and window resizes without
 * React re-renders or layout oscillation (overhang shifts only `[data-ws-brief]`
 * inside the host, leaving `host` stationary).
 */
export function useBriefOverhang(
  hostRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
): void {
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!enabled) {
      host.removeAttribute("data-ws-brief-overhang");
      return;
    }
    const update = () => {
      host.toggleAttribute("data-ws-brief-overhang", canBriefOverhang(host));
    };
    update();
    const scroller = findThreadScroller(host);
    if (!scroller) return;
    const observers: ResizeObserver[] = [];
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(scroller);
      if (scroller.firstElementChild instanceof HTMLElement) {
        ro.observe(scroller.firstElementChild);
      }
      ro.observe(host);
      observers.push(ro);
    }
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      for (const ro of observers) ro.disconnect();
      host.removeAttribute("data-ws-brief-overhang");
    };
  }, [hostRef, enabled]);
}
