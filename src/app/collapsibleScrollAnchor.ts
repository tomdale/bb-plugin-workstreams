/**
 * Keeps content above an expanding collapsible fixed inside BB's thread
 * timeline scroller (`.thread-scrollbar`) so expansion pushes content below it
 * downward instead of lifting the disclosure and everything above it upward.
 *
 * BB's `PositionKeeper` pins layout growth to the bottom while attached
 * (`data-scroll-attached`) and, even when detached, anchors to the next
 * visible top-level row below a tall row whose top sits above the viewport.
 * Both cases cause an expanding collapsible to push its own header upward.
 *
 * On collapsible expansion, this module captures the reference element's
 * viewport `top` before the DOM mutates, detaches from the bottom as soon as
 * scroll extent grows (without jumping through the new bottom when room exists
 * to move up), and watches the scroll content through a bounded settle window
 * with a `ResizeObserver` registered after BB's so synchronous, animated, and
 * asynchronously hydrated growth is compensated before paint. Any user scroll
 * input cancels the hold immediately.
 */
import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";
import {
  BOTTOM_THRESHOLD_PX,
  dispatchSyntheticWheel,
  findMessageColumn,
  findThreadScroller,
  isProgrammaticEnhancedResponseScroll,
  runProgrammaticScroll,
} from "./postTurn/enhancedResponseScroll.ts";

const DEFAULT_SETTLE_MS = 600;
const ASYNC_SETTLE_MS = 1500;
const DETACH_LIFT_PX = BOTTOM_THRESHOLD_PX + 1;

const SCROLL_KEYS = new Set([
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "ArrowUp",
  "ArrowDown",
  " ",
]);

type CollapsibleInteraction =
  | {
      kind: "expand";
      trigger: HTMLElement;
      anchor: HTMLElement;
      settleMs: number;
    }
  | {
      kind: "collapse";
      trigger: HTMLElement;
    };

type ActiveHold = {
  reconcile: (fromSync: boolean) => void;
  stop: () => void;
};

const activeHolds = new WeakMap<HTMLElement, ActiveHold>();

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function isDisabledControl(element: HTMLElement): boolean {
  return (
    ("disabled" in element &&
      Boolean((element as HTMLButtonElement).disabled)) ||
    element.getAttribute("aria-disabled") === "true"
  );
}

function isPopupTrigger(element: HTMLElement): boolean {
  if (element.hasAttribute("aria-haspopup")) return true;
  if (element.getAttribute("role") === "combobox") return true;
  const slot = element.getAttribute("data-slot");
  return slot !== null && /popover|dropdown|menu|select/i.test(slot);
}

function resolveAnchorElement(trigger: HTMLElement): HTMLElement {
  if (trigger.hasAttribute("data-doc-excerpt-toggle")) {
    return trigger.closest<HTMLElement>("[data-doc-excerpt]") ?? trigger;
  }
  if (trigger.hasAttribute("data-ghpr-toggle")) {
    return trigger.closest<HTMLElement>("[data-doc-pull-request]") ?? trigger;
  }
  if (trigger.hasAttribute("data-ws-expand-anchor-toggle")) {
    return trigger.closest<HTMLElement>("[data-ws-expand-anchor]") ?? trigger;
  }
  return trigger;
}

function resolveSettleMs(trigger: HTMLElement): number {
  if (
    trigger.hasAttribute("data-ws-inline-diff-toggle") ||
    trigger.hasAttribute("data-ws-inline-commit-toggle") ||
    trigger.closest("[data-ws-commit-file]") !== null
  ) {
    return ASYNC_SETTLE_MS;
  }
  return DEFAULT_SETTLE_MS;
}

/**
 * Classifies a click inside a Workstreams main-chat container as expanding a
 * collapsible, collapsing one, or unrelated. Returns `null` for links,
 * popovers, menus, disabled buttons, and non-collapsible controls.
 */
export function resolveCollapsibleInteraction(
  target: EventTarget | null,
  boundary: HTMLElement,
): CollapsibleInteraction | null {
  if (!(target instanceof Element)) return null;
  const interactive = target.closest<HTMLElement>(
    'summary, button, [role="button"], a[href], input, select, textarea',
  );
  if (!interactive || !boundary.contains(interactive)) return null;
  if (isDisabledControl(interactive)) return null;

  if (interactive.tagName === "SUMMARY") {
    const details = interactive.parentElement;
    if (!(details instanceof HTMLDetailsElement)) return null;
    if (details.open && !details.hasAttribute("data-ws-closing")) {
      return { kind: "collapse", trigger: interactive };
    }
    return {
      kind: "expand",
      trigger: interactive,
      anchor: details,
      settleMs: DEFAULT_SETTLE_MS,
    };
  }

  const expanded = interactive.getAttribute("aria-expanded");
  if (expanded === null || isPopupTrigger(interactive)) return null;
  if (expanded === "true") return { kind: "collapse", trigger: interactive };
  if (expanded === "false") {
    return {
      kind: "expand",
      trigger: interactive,
      anchor: resolveAnchorElement(interactive),
      settleMs: resolveSettleMs(interactive),
    };
  }
  return null;
}

function isAttachedToBottom(
  scroller: HTMLElement,
  column: HTMLElement | null,
): boolean {
  if (column?.hasAttribute("data-scroll-attached")) return true;
  return (
    scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <=
    BOTTOM_THRESHOLD_PX
  );
}

/** Cancels any active collapsible expansion hold on `scroller`. */
export function cancelCollapsibleExpansion(scroller: HTMLElement): void {
  activeHolds.get(scroller)?.stop();
}

function detachAtTarget(
  scroller: HTMLElement,
  target: number,
  max: number,
): boolean {
  if (max - target <= BOTTOM_THRESHOLD_PX) return false;
  runProgrammaticScroll(scroller, () => {
    // With no room to move upward, BB must first refresh its cached scroll
    // extent so moving down to `target` registers as moving away from bottom.
    // Otherwise avoid visiting `max`, which can unmount virtual timeline rows.
    if (target < DETACH_LIFT_PX) {
      scroller.scrollTop = max;
      scroller.dispatchEvent(new Event("scroll"));
    }
    dispatchSyntheticWheel(scroller);
    const seed = Math.max(0, target - DETACH_LIFT_PX);
    if (Math.abs(scroller.scrollTop - seed) >= 0.5) {
      scroller.scrollTop = seed;
      scroller.dispatchEvent(new Event("scroll"));
    }
    if (Math.abs(scroller.scrollTop - target) >= 0.5) {
      scroller.scrollTop = target;
      scroller.dispatchEvent(new Event("scroll"));
    }
  });
  return true;
}

/**
 * Starts holding `anchor`'s viewport top fixed inside its enclosing thread
 * scroller while content expands below it. Must be called BEFORE the DOM
 * mutates.
 */
export function holdCollapsibleExpansion(
  anchor: HTMLElement,
  options?: {
    settleMs?: number;
    /** Detach synchronously even when `target < 5` (for `flushSync` callers). */
    forceSyncDetach?: boolean;
  },
): ActiveHold | null {
  const scroller = findThreadScroller(anchor);
  if (!scroller) return null;

  activeHolds.get(scroller)?.stop();

  const initialTop = anchor.getBoundingClientRect().top;
  const initialScrollHeight = scroller.scrollHeight;
  const column = findMessageColumn(scroller);
  const usesScrollAttachedAttr = Boolean(
    column?.hasAttribute("data-scroll-attached"),
  );
  const wasAttached = isAttachedToBottom(scroller, column);
  const settleMs = options?.settleMs ?? DEFAULT_SETTLE_MS;
  const forceSyncDetach = options?.forceSyncDetach ?? false;

  let disposed = false;
  let detachedByUs = false;
  let observer: ResizeObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (disposed) return;
    disposed = true;
    if (activeHolds.get(scroller) === hold) {
      activeHolds.delete(scroller);
    }
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    observer?.disconnect();
    observer = null;
    scroller.removeEventListener("wheel", cancelOnInput);
    scroller.removeEventListener("touchstart", cancelOnInput);
    scroller.removeEventListener("touchmove", cancelOnInput);
    scroller.removeEventListener("pointerdown", cancelOnInput);
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", cancelOnKey);
    }
  };

  const cancelOnInput = (event: Event) => {
    if (
      event.type === "wheel" &&
      isProgrammaticEnhancedResponseScroll(scroller)
    ) {
      return;
    }
    stop();
  };

  const cancelOnKey = (event: KeyboardEvent) => {
    if (!SCROLL_KEYS.has(event.key) || isEditableTarget(event.target)) return;
    if (
      event.key === " " &&
      event.target instanceof Element &&
      event.target.closest('summary, button, [role="button"]') !== null
    ) {
      return;
    }
    const target = event.target;
    if (
      target instanceof Node &&
      target !== document.body &&
      target !== document.documentElement &&
      !scroller.contains(target)
    ) {
      return;
    }
    stop();
  };

  const reconcile = (fromSync: boolean) => {
    if (disposed) return;
    if (!scroller.isConnected || !anchor.isConnected) {
      stop();
      return;
    }
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const currentTop = anchor.getBoundingClientRect().top;
    const drift = currentTop - initialTop;
    const target = Math.max(0, Math.min(max, scroller.scrollTop + drift));
    const attached =
      usesScrollAttachedAttr && column !== null && column.isConnected
        ? column.hasAttribute("data-scroll-attached")
        : wasAttached && !detachedByUs;

    // 1. Anchor drifted (BB scrolled down while bottom-attached, or held a
    // downstream anchor row below this collapsible). Restore `target` inside a
    // synthetic input session so BB detaches / re-captures at `target`.
    if (
      Math.abs(drift) >= 0.5 &&
      Math.abs(scroller.scrollTop - target) >= 0.5
    ) {
      if (attached && max - target <= BOTTOM_THRESHOLD_PX) return;
      if (attached && scroller.scrollTop <= target + 0.5) {
        if (detachAtTarget(scroller, target, max)) detachedByUs = true;
        return;
      }
      runProgrammaticScroll(scroller, () => {
        dispatchSyntheticWheel(scroller);
        scroller.scrollTop = target;
        scroller.dispatchEvent(new Event("scroll"));
      });
      if (attached) detachedByUs = true;
      return;
    }

    // 2. Content grew while BB is still attached to the bottom; detach now
    // before BB's ResizeObserver jumps scrollTop to the new bottom.
    if (
      attached &&
      scroller.scrollHeight > initialScrollHeight + 0.5 &&
      max - target > BOTTOM_THRESHOLD_PX
    ) {
      // When `target < 5` in a real browser with ResizeObserver, let BB's
      // ResizeObserver refresh its cached maxScrollTop naturally (which works
      // even if an input session was already open) and restore `target` in our
      // ResizeObserver immediately after, still before paint.
      if (
        fromSync &&
        target < DETACH_LIFT_PX &&
        !forceSyncDetach &&
        observer !== null
      ) {
        return;
      }
      if (detachAtTarget(scroller, target, max)) detachedByUs = true;
    }
  };

  const hold: ActiveHold = { reconcile, stop };
  activeHolds.set(scroller, hold);

  scroller.addEventListener("wheel", cancelOnInput, { passive: true });
  scroller.addEventListener("touchstart", cancelOnInput, { passive: true });
  scroller.addEventListener("touchmove", cancelOnInput, { passive: true });
  scroller.addEventListener("pointerdown", cancelOnInput, { passive: true });
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", cancelOnKey, { passive: true });
  }

  if (typeof ResizeObserver === "function") {
    observer = new ResizeObserver(() => reconcile(false));
    const observed =
      column ??
      (scroller.firstElementChild instanceof HTMLElement
        ? scroller.firstElementChild
        : null);
    if (observed) {
      observer.observe(observed);
      if (observed.parentElement && observed.parentElement !== scroller) {
        observer.observe(observed.parentElement);
      }
    } else {
      observer.observe(scroller);
    }
  }

  timer = setTimeout(stop, settleMs);
  return hold;
}

/**
 * Runs a synchronous React expansion (`flushSync(expand)`) while holding
 * `anchor` at its current viewport `top`, detaching BB's bottom pin when the
 * card grows past the bottom threshold and keeping the hold active through any
 * follow-up animation.
 */
export function expandAtReadingPosition(
  anchor: HTMLElement,
  expand: () => void,
): void {
  const hold = holdCollapsibleExpansion(anchor, { forceSyncDetach: true });
  flushSync(expand);
  hold?.reconcile(true);
}

/**
 * Installs a capture-phase click listener on a Workstreams main-chat container
 * so any native `<details>` or `aria-expanded` collapsible expanding inside it
 * keeps content above it fixed and pushes content below it downward.
 */
export function attachCollapsibleScrollAnchor(
  container: HTMLElement,
): () => void {
  const onClickCapture = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }
    const interaction = resolveCollapsibleInteraction(event.target, container);
    if (!interaction) return;
    if (interaction.kind === "collapse") {
      const scroller = findThreadScroller(interaction.trigger);
      if (scroller) cancelCollapsibleExpansion(scroller);
      return;
    }
    const hold = holdCollapsibleExpansion(interaction.anchor, {
      settleMs: interaction.settleMs,
    });
    if (!hold) return;
    queueMicrotask(() => hold.reconcile(true));
  };

  container.addEventListener("click", onClickCapture, { capture: true });
  return () => {
    container.removeEventListener("click", onClickCapture, { capture: true });
  };
}

/**
 * React hook attaching `attachCollapsibleScrollAnchor` to a Workstreams
 * main-chat container ref.
 */
export function useCollapsibleScrollAnchor(
  ref: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return attachCollapsibleScrollAnchor(element);
  }, [ref]);
}
