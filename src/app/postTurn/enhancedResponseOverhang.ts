import { useLayoutEffect, type RefObject } from "react";
import { findThreadScroller } from "./enhancedResponseScroll.ts";

/**
 * Interior enhanced response gutter width (`--ws-enhanced-margin` = 8rem) and maximum
 * overhanging gutter width on wide screens (14rem = 224px at 16px root font,
 * wide enough for typical 3–4 word section headings to sit on one line).
 */
const MIN_OVERHANG_MARGIN_REM = 8;
const MAX_OVERHANG_MARGIN_REM = 14;
/** Gutter gap (`--ws-enhanced-gap` = 1rem) plus minimum 1rem scroller clearance. */
const OVERHANG_OVERHEAD_REM = 2;
/** Matches `@container doc (max-width: 24rem)` where margin headings stack. */
const NARROW_MAX_REM = 24;

/**
 * Returns the overhanging `--ws-enhanced-margin` width in pixels (`8rem..14rem`)
 * when the thread scroller leaves enough space to the left of a wide enhanced response
 * host, or `null` when the brief should keep its interior `8rem` gutter.
 */
export function enhancedResponseOverhangMarginPx(
  host: HTMLElement,
): number | null {
  const scroller = findThreadScroller(host);
  if (!scroller) return null;
  const hostRect = host.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();
  if (hostRect.width <= 0 || scrollerRect.width <= 0) return null;
  const rootFontSize =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;
  if (hostRect.width <= NARROW_MAX_REM * rootFontSize) return null;
  const padLeft = Number.parseFloat(getComputedStyle(host).paddingLeft) || 0;
  const availableLeft = hostRect.left + padLeft - scrollerRect.left;
  const fittingMargin = availableLeft - OVERHANG_OVERHEAD_REM * rootFontSize;
  const minMargin = MIN_OVERHANG_MARGIN_REM * rootFontSize;
  if (fittingMargin < minMargin) return null;
  const maxMargin = Math.round(MAX_OVERHANG_MARGIN_REM * rootFontSize);
  return Math.min(maxMargin, Math.floor(fittingMargin));
}

export function canEnhancedResponseOverhang(host: HTMLElement): boolean {
  return enhancedResponseOverhangMarginPx(host) !== null;
}

/**
 * Toggles `data-ws-enhanced-overhang` and widens `--ws-enhanced-margin` (up to 14rem)
 * on a `[data-ws-post-turn]` host whenever the thread scroller leaves enough
 * space to the left of the centered message column for the enhanced response margin
 * gutter to overhang outside it.
 *
 * Observing the scroller, its first child (`.@container/page`, whose
 * content-box shrinks when a right rail adds `padding-right`), and the host
 * keeps the attribute and width current across sidebar, rail, and window
 * resizes without React re-renders or layout oscillation (overhang shifts only
 * `[data-ws-enhanced-response]` inside the host, leaving `host` stationary).
 */
export function useEnhancedResponseOverhang(
  hostRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
): void {
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const clear = () => {
      host.removeAttribute("data-ws-enhanced-overhang");
      host.style.removeProperty("--ws-enhanced-margin");
    };
    if (!enabled) {
      clear();
      return;
    }
    const update = () => {
      const marginPx = enhancedResponseOverhangMarginPx(host);
      if (marginPx === null) {
        clear();
      } else {
        host.setAttribute("data-ws-enhanced-overhang", "");
        host.style.setProperty("--ws-enhanced-margin", `${marginPx}px`);
      }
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
      clear();
    };
  }, [hostRef, enabled]);
}
