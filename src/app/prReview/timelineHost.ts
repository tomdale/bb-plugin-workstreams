/**
 * Mounts an active pull request review card inline at the end of BB's thread
 * timeline column rather than inside the sticky composer footer.
 *
 * Starting from the composer banner's anchor inside `[data-scroll-footer]`,
 * this walks up to that pane's own scroll content wrapper and finds the
 * sibling timeline column (skipping BB's `aria-hidden="true"` floor spacer).
 * Because resolution stays scoped to the banner's pane, split views each
 * place their review in their own timeline without ambiguity.
 *
 * A `MutationObserver` keeps the portal host attached at the end of the
 * column (right before any `.scroll-bottom-anchor` sentinel) across column
 * replacements and new sibling additions, without moving the host while
 * focus sits inside it. An `IntersectionObserver` tracks whether the review
 * is currently visible in the thread scroller so the composer footer can
 * offer a zero-height jump button only when the reader has scrolled away.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { attachCollapsibleScrollAnchor } from "../collapsibleScrollAnchor.ts";

const SCROLL_FOOTER = "[data-scroll-footer]";
const STICKY_GOAL = "[data-workstreams-sticky-goal]";
const BOTTOM_ANCHOR = ":scope > .scroll-bottom-anchor";
const HOST_ATTR = "data-ws-pr-review-timeline";

export interface TimelineMount {
  scroller: HTMLElement;
  content: HTMLElement;
  column: HTMLElement;
  footer: HTMLElement;
}

/** Finds BB's message column inside a thread's scroll content wrapper. */
export function findTimelineColumn(
  content: HTMLElement,
  footer: HTMLElement,
): HTMLElement | null {
  const attached = content.querySelector<HTMLElement>(
    ":scope > [data-scroll-attached]",
  );
  if (attached && attached !== footer) return attached;
  for (const child of content.children) {
    if (
      child instanceof HTMLElement &&
      child !== footer &&
      child.getAttribute("aria-hidden") !== "true" &&
      !child.hasAttribute("data-scroll-footer")
    ) {
      return child;
    }
  }
  return null;
}

/** Resolves the enclosing thread pane's timeline scroller and column. */
export function findTimelineMount(
  anchor: HTMLElement | null,
): TimelineMount | null {
  if (!anchor) return null;
  const footer = anchor.closest<HTMLElement>(SCROLL_FOOTER);
  const content = footer?.parentElement ?? null;
  const scroller = content?.parentElement ?? null;
  if (!footer || !content || !scroller) return null;
  const column = findTimelineColumn(content, footer);
  if (!column) return null;
  return { scroller, content, column, footer };
}

/** Places `host` at the end of `column`, immediately before `.scroll-bottom-anchor` if present. */
function placeAtEnd(column: HTMLElement, host: HTMLElement): void {
  const sentinel = column.querySelector<HTMLElement>(BOTTOM_ANCHOR);
  if (sentinel) {
    if (host.parentElement === column && host.nextElementSibling === sentinel)
      return;
    column.insertBefore(host, sentinel);
    return;
  }
  if (host.parentElement === column && column.lastElementChild === host) return;
  column.append(host);
}

/** Measures the top clearance needed for Workstreams' sticky goal header, if mounted. */
function stickyTopClearance(
  column: HTMLElement,
  scroller: HTMLElement,
): number {
  if (!column.querySelector(STICKY_GOAL)) return 12;
  const parsed = Number.parseFloat(
    scroller.style.getPropertyValue("scroll-padding-top"),
  );
  // Keep sticky code comfortably below the compact goal band (~44px).
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 56) : 52;
}

function syncClearance(
  host: HTMLElement,
  column: HTMLElement,
  scroller: HTMLElement,
): void {
  const px = stickyTopClearance(column, scroller);
  host.style.scrollMarginTop = `${px + 8}px`;
  host.style.setProperty("--ws-pr-review-sticky-top", `${px}px`);
}

export interface TimelineReviewHost {
  /** The timeline portal element, or `null` when no thread timeline exists. */
  target: HTMLElement | null;
  /** True once `anchor` has been inspected for a timeline mount. */
  resolved: boolean;
  /** Whether the inline timeline review is currently visible in the scroller. */
  inView: boolean;
  /** Smoothly scrolls the inline review into view and focuses its form. */
  scrollToReview: (behavior?: ScrollBehavior) => void;
  /** Scrolls the review's header back into view only when clipped above the scrollport. */
  revealTopIfClipped: () => void;
}

export function useTimelineReviewHost(
  anchor: HTMLElement | null,
  active: boolean,
): TimelineReviewHost {
  const scope = usePortalScopeProps();
  const pluginId = scope["data-bb-plugin"];
  const [state, setState] = useState<{
    target: HTMLElement | null;
    resolved: boolean;
  }>({ target: null, resolved: false });
  const [inView, setInView] = useState(true);
  const mountRef = useRef<TimelineMount | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);

  if (!active && (state.target !== null || !state.resolved)) {
    setState({ target: null, resolved: true });
    if (!inView) setInView(true);
  } else if (active && !anchor && (state.target !== null || state.resolved)) {
    setState({ target: null, resolved: false });
  }

  useLayoutEffect(() => {
    if (!active) {
      mountRef.current = null;
      hostRef.current = null;
      return;
    }
    if (!anchor) return;

    const initial = findTimelineMount(anchor);
    if (!initial) {
      mountRef.current = null;
      hostRef.current = null;
      // Layout-time DOM portal discovery must resolve before paint.
      // eslint-disable-next-line react/set-state-in-effect
      setState({ target: null, resolved: true });
      setInView(true);
      return;
    }

    const host = document.createElement("div");
    host.setAttribute(HOST_ATTR, "");
    host.setAttribute("data-bb-plugin-root", "");
    if (pluginId !== undefined) host.setAttribute("data-bb-plugin", pluginId);
    host.className = "w-full min-w-0";

    let current = initial;
    mountRef.current = current;
    hostRef.current = host;
    const detachCollapsibleAnchor = attachCollapsibleScrollAnchor(host);
    placeAtEnd(current.column, host);
    syncClearance(host, current.column, current.scroller);
    setState({ target: host, resolved: true });
    setInView(true);

    let columnObserver: MutationObserver | null = null;
    const observeColumn = (column: HTMLElement) => {
      columnObserver?.disconnect();
      columnObserver = new MutationObserver(() => {
        if (!host.isConnected) {
          placeAtEnd(column, host);
        } else if (
          host.parentElement === column &&
          !host.contains(document.activeElement)
        ) {
          placeAtEnd(column, host);
        }
        syncClearance(host, column, current.scroller);
      });
      columnObserver.observe(column, { childList: true });
    };
    observeColumn(current.column);

    const contentObserver = new MutationObserver(() => {
      const next = findTimelineMount(anchor);
      if (!next) return;
      if (next.column !== current.column) {
        current = next;
        mountRef.current = next;
        placeAtEnd(next.column, host);
        syncClearance(host, next.column, next.scroller);
        observeColumn(next.column);
      }
    });
    contentObserver.observe(current.content, { childList: true });

    let intersection: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersection = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          setInView(entry.isIntersecting);
        },
        { root: current.scroller, threshold: 0 },
      );
      intersection.observe(host);
    }

    return () => {
      detachCollapsibleAnchor();
      intersection?.disconnect();
      columnObserver?.disconnect();
      contentObserver.disconnect();
      host.remove();
      if (hostRef.current === host) hostRef.current = null;
      if (mountRef.current === current) mountRef.current = null;
    };
  }, [anchor, active, pluginId]);

  const scrollToReview = useCallback((behavior: ScrollBehavior = "smooth") => {
    const host = hostRef.current;
    if (!host) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof host.scrollIntoView === "function") {
      host.scrollIntoView({
        behavior: reduced ? "auto" : behavior,
        block: "start",
      });
    }
    const form = host.querySelector<HTMLElement>("[data-ws-pr-review-form]");
    form?.focus({ preventScroll: true });
  }, []);

  const revealTopIfClipped = useCallback(() => {
    const host = hostRef.current;
    const mount = mountRef.current;
    if (!host || !mount) return;
    const hostRect = host.getBoundingClientRect();
    const scrollerRect = mount.scroller.getBoundingClientRect();
    if (hostRect.height === 0 || scrollerRect.height === 0) return;
    const clearance = stickyTopClearance(mount.column, mount.scroller);
    if (hostRect.top < scrollerRect.top + clearance) {
      if (typeof host.scrollIntoView === "function") {
        host.scrollIntoView({ behavior: "auto", block: "start" });
      }
    }
  }, []);

  return {
    target: state.target,
    resolved: state.resolved,
    inView,
    scrollToReview,
    revealTopIfClipped,
  };
}
