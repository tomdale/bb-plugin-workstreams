/**
 * Scrolls a newly opened thread viewport to the top of its most recent Turn
 * Brief instead of leaving the reader at the bottom of a tall brief.
 *
 * BB's thread scroller (`PositionKeeper`) starts attached to the bottom
 * (`data-scroll-attached`) and rejects unexplained programmatic `scrollTop`
 * writes while attached. Positioning therefore runs inside a synthetic wheel
 * input session so BB detaches and anchors onto the brief row, keeping the
 * brief's top fixed across subsequent layout changes above or below it.
 *
 * Each thread switch gets one bounded session per `(scroller, threadId)` that
 * yields immediately to any user scroll input, skips explicit `#msg=` / search
 * jumps, skips threads whose latest row has moved past the brief, and stays
 * attached to the bottom when the brief's top is already visible below any
 * sticky goal heading.
 */

const MIN_TOP_PADDING = 16;
/** Matches BB's PositionKeeper `bottomThresholdPx` so we never detach near bottom. */
export const BOTTOM_THRESHOLD_PX = 4;
/** Bounded window to re-align if StickyGoalHeader or unread divider mounts on the next frame. */
const SETTLE_MAX_MS = 400;
const STABLE_FRAMES_REQUIRED = 2;

const SCROLL_KEYS = new Set([
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "ArrowUp",
  "ArrowDown",
  " ",
]);

/**
 * Scrollers currently receiving Workstreams' own synthetic `wheel` detach
 * event, so `StickyGoalHeader` and this coordinator ignore it as user input.
 */
const programmaticScrollers = new WeakSet<HTMLElement>();

/** True while Workstreams is synchronously detaching `scroller` to show a brief. */
export function isProgrammaticEnhancedResponseScroll(
  scroller: HTMLElement,
): boolean {
  return programmaticScrollers.has(scroller);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

/** Runs `fn` while marking `scroller` so Workstreams ignores its synthetic wheel event. */
export function runProgrammaticScroll<T>(
  scroller: HTMLElement,
  fn: () => T,
): T {
  programmaticScrollers.add(scroller);
  try {
    return fn();
  } finally {
    programmaticScrollers.delete(scroller);
  }
}

export function findThreadScroller(element: HTMLElement): HTMLElement | null {
  return (
    element.closest<HTMLElement>("[data-thread-window] .thread-scrollbar") ??
    element.closest<HTMLElement>(".thread-scrollbar")
  );
}

export function findMessageColumn(scroller: HTMLElement): HTMLElement | null {
  const wrapper = scroller.firstElementChild;
  if (!wrapper) return null;
  const attached = wrapper.querySelector<HTMLElement>(
    ":scope > [data-scroll-attached]",
  );
  if (attached) return attached;
  for (const child of wrapper.children) {
    if (
      child instanceof HTMLElement &&
      child.getAttribute("aria-hidden") !== "true" &&
      !child.hasAttribute("data-scroll-footer")
    ) {
      return child;
    }
  }
  return null;
}

function topLevelTimelineRows(scroller: HTMLElement): HTMLElement[] {
  const list = scroller.querySelector<HTMLElement>(
    '[data-timeline-row-list="top-level"]',
  );
  if (list) {
    return [
      ...list.querySelectorAll<HTMLElement>(
        ":scope > [data-timeline-row-id], :scope > [data-timeline-items] > [data-timeline-row-id]",
      ),
    ];
  }
  return [
    ...scroller.querySelectorAll<HTMLElement>("[data-timeline-row-id]"),
  ].filter(
    (row) => row.parentElement?.closest("[data-timeline-row-id]") === null,
  );
}

function isUnreadDivider(element: Element | null): element is HTMLElement {
  if (
    !(element instanceof HTMLElement) ||
    element.hasAttribute("data-timeline-row-id")
  )
    return false;
  return (
    element.getAttribute("data-scroll-landmark-id") ===
      "thread-unread-divider" ||
    element.getAttribute("data-timeline-window-key") ===
      "divider:thread-unread-divider" ||
    element.querySelector(':scope > [data-testid="thread-unread-divider"]') !==
      null
  );
}

function enhancedResponseVisualTopElement(
  enhancedResponseRow: HTMLElement,
): HTMLElement {
  // When BB's unread NEW divider sits immediately above an enhanced response, CSS
  // suppresses the brief's own top rule so the divider acts as its top edge.
  if (isUnreadDivider(enhancedResponseRow.previousElementSibling)) {
    return enhancedResponseRow.previousElementSibling;
  }
  return activeEnhancedResponse(enhancedResponseRow) ?? enhancedResponseRow;
}

function activeEnhancedResponse(row: HTMLElement) {
  return [
    ...row.querySelectorAll<HTMLElement>(
      '[data-ws-post-turn-anchor]:not([data-ws-swap="pending"]) [data-ws-enhanced-response]',
    ),
  ].find((brief) => brief.closest("[data-timeline-row-id]") === row);
}

function hasActiveEnhancedResponse(row: HTMLElement): boolean {
  return Boolean(activeEnhancedResponse(row));
}

function receivesPageScrollKeys(scroller: HTMLElement): boolean {
  const hidden = '[hidden], [inert], [aria-hidden="true"], .invisible';
  if (scroller.closest(hidden)) return false;
  const pane = scroller.closest("[data-split-pane-id]");
  if (pane?.hasAttribute("data-focused"))
    return pane.getAttribute("data-focused") === "true";
  const focused = document.activeElement?.closest(
    "[data-thread-window], .thread-scrollbar",
  );
  if (focused) return focused === scroller || focused.contains(scroller);
  return ![...document.querySelectorAll(".thread-scrollbar")].some(
    (other) => other !== scroller && !other.closest(hidden),
  );
}

function urlThreadId() {
  return /\/threads\/([^/]+)(?:\/|$)/.exec(window.location.pathname)?.[1];
}

function isHistoricalRow(row: HTMLElement): boolean {
  return [...row.querySelectorAll("[data-ws-historical-response]")].some(
    (panel) => panel.closest("[data-timeline-row-id]") === row,
  );
}

export function hasMessageJumpTarget(
  scroller: HTMLElement,
  threadId: string,
): boolean {
  if (typeof window !== "undefined") {
    const urlThread = urlThreadId();
    if (
      (!urlThread || urlThread === threadId) &&
      /^#msg=(?:0|[1-9]\d*)/.test(window.location.hash)
    )
      return true;
    const state = window.history?.state as {
      searchMessageSeq?: unknown;
      searchThreadId?: unknown;
    } | null;
    if (
      state &&
      typeof state === "object" &&
      typeof state.searchMessageSeq === "number" &&
      (state.searchThreadId == null || state.searchThreadId === threadId)
    ) {
      return true;
    }
  }
  const list = scroller.querySelector<HTMLElement>(
    '[data-timeline-row-list="top-level"]',
  );
  if (
    list &&
    (list.getAttribute("aria-busy") === "true" ||
      list.style.visibility === "hidden")
  ) {
    return true;
  }
  return false;
}

type HeadingClearance = {
  expanded: number;
  collapsed: number;
  collapseDistance: number;
  ready: boolean;
};

function readHeadingClearance(scroller: HTMLElement): HeadingClearance {
  const root = scroller.querySelector<HTMLElement>(
    "[data-workstreams-sticky-goal]",
  );
  if (root) {
    const expanded = Number(root.dataset.wsExpandedClearance);
    const collapsed = Number(root.dataset.wsCollapsedClearance);
    const collapseDistance = Number(root.dataset.wsCollapseDistance);
    if (
      Number.isFinite(expanded) &&
      Number.isFinite(collapsed) &&
      !Number.isNaN(collapseDistance)
    ) {
      return {
        expanded: Math.max(0, expanded),
        collapsed: Math.max(0, collapsed),
        collapseDistance,
        ready: true,
      };
    }
  }
  const inlinePadding = Number.parseFloat(
    scroller.style.getPropertyValue("scroll-padding-top"),
  );
  const computedPadding =
    Number.isFinite(inlinePadding) && inlinePadding >= 0
      ? inlinePadding
      : Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop);
  const fallback =
    Number.isFinite(computedPadding) && computedPadding >= 0
      ? computedPadding
      : MIN_TOP_PADDING;
  return {
    expanded: fallback,
    collapsed: root ? 0 : fallback,
    collapseDistance: root ? Infinity : 0,
    ready: !root,
  };
}

export type EnhancedResponseScrollPlan = {
  target: number;
  maxScrollTop: number;
  headingReady: boolean;
  attachBottom: boolean;
};

/**
 * Computes the `scrollTop` that places the top of `enhancedResponseRow` cleanly below any
 * active header clearance, or `null` when the thread already sits at the bottom
 * with the top of the brief visible.
 */
export function computeEnhancedResponseScrollTarget(
  scroller: HTMLElement,
  enhancedResponseRow: HTMLElement,
): EnhancedResponseScrollPlan | null {
  const maxScrollTop = Math.max(
    0,
    scroller.scrollHeight - scroller.clientHeight,
  );
  if (maxScrollTop <= 0) return null;
  const topEl = enhancedResponseVisualTopElement(enhancedResponseRow);
  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = topEl.getBoundingClientRect();
  const enhancedResponseDocY =
    scroller.scrollTop + (targetRect.top - scrollerRect.top);
  const clearance = readHeadingClearance(scroller);
  const clamp = (value: number) => Math.max(0, Math.min(maxScrollTop, value));

  const collapsedInset = Math.max(MIN_TOP_PADDING, clearance.collapsed);
  const expandedInset = Math.max(MIN_TOP_PADDING, clearance.expanded);
  const collapsedTarget = clamp(enhancedResponseDocY - collapsedInset);
  const expandedTarget = clamp(enhancedResponseDocY - expandedInset);

  let target: number;
  if (
    Number.isFinite(clearance.collapseDistance) &&
    maxScrollTop - collapsedTarget >= clearance.collapseDistance
  ) {
    target = collapsedTarget;
  } else if (
    Number.isFinite(clearance.collapseDistance) &&
    clearance.collapsed < clearance.expanded &&
    maxScrollTop - expandedTarget >= clearance.collapseDistance
  ) {
    target = clamp(
      Math.max(expandedTarget, maxScrollTop - clearance.collapseDistance),
    );
  } else {
    target = expandedTarget;
  }

  if (maxScrollTop - target <= BOTTOM_THRESHOLD_PX) {
    if (maxScrollTop - scroller.scrollTop <= BOTTOM_THRESHOLD_PX) {
      return null;
    }
    return {
      target: maxScrollTop,
      maxScrollTop,
      headingReady: clearance.ready,
      attachBottom: true,
    };
  }
  return {
    target,
    maxScrollTop,
    headingReady: clearance.ready,
    attachBottom: false,
  };
}

export function dispatchSyntheticWheel(scroller: HTMLElement): void {
  const event =
    typeof WheelEvent === "function"
      ? new WheelEvent("wheel", { deltaY: -1 })
      : new Event("wheel");
  scroller.dispatchEvent(event);
}

/**
 * Scrolls `scroller` to `plan.target` inside a synthetic wheel input session so
 * BB's `PositionKeeper` detaches from `"bottom"` and anchors onto the brief row
 * (or re-attaches to `"bottom"` when `plan.attachBottom` is true).
 */
export function applyEnhancedResponseScroll(
  scroller: HTMLElement,
  plan: EnhancedResponseScrollPlan,
): boolean {
  const column = findMessageColumn(scroller);
  const isAttached = column?.hasAttribute("data-scroll-attached") ?? false;
  if (
    !plan.attachBottom &&
    !isAttached &&
    Math.abs(scroller.scrollTop - plan.target) < 0.5
  ) {
    return false;
  }
  if (
    plan.attachBottom &&
    isAttached &&
    plan.maxScrollTop - scroller.scrollTop <= BOTTOM_THRESHOLD_PX
  ) {
    return false;
  }
  programmaticScrollers.add(scroller);
  try {
    if (!plan.attachBottom && isAttached) {
      // BB's PositionKeeper detaches from `"bottom"` only when `scrollTop` moves
      // strictly upward (`t < ownScrollTop`) during an active input session.
      const seed = Math.min(plan.maxScrollTop, plan.target + 5);
      if (scroller.scrollTop < seed) {
        dispatchSyntheticWheel(scroller);
        scroller.scrollTop = seed;
        scroller.dispatchEvent(new Event("scroll"));
      }
    }
    dispatchSyntheticWheel(scroller);
    scroller.scrollTop = plan.target;
    scroller.dispatchEvent(new Event("scroll"));
  } finally {
    programmaticScrollers.delete(scroller);
  }
  return true;
}

/**
 * Detaches an attached `scroller` from the bottom where it stands, so content
 * the caller then grows below the fold leaves the view in place instead of
 * being followed down. Returns a function to call once that content has its
 * space, which scrolls to the starting offset plus `shift`; `null` when the
 * scroller is not attached. BB leaves the bottom only for an input scroll that
 * moves up past its threshold, so the detach is a short lift the returned
 * function undoes before the next paint.
 */
export function detachInPlace(
  scroller: HTMLElement,
): ((shift?: number) => void) | null {
  const column = findMessageColumn(scroller);
  if (!column?.hasAttribute("data-scroll-attached")) return null;
  const top = scroller.scrollTop;
  const input = (value: number) => {
    runProgrammaticScroll(scroller, () => {
      dispatchSyntheticWheel(scroller);
      scroller.scrollTop = value;
      scroller.dispatchEvent(new Event("scroll"));
    });
  };
  if (top >= BOTTOM_THRESHOLD_PX + 1) {
    input(top - BOTTOM_THRESHOLD_PX - 1);
  }
  return (shift = 0) => {
    const target = Math.max(0, top + shift);
    if (column.hasAttribute("data-scroll-attached")) {
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (max - target <= BOTTOM_THRESHOLD_PX) return;
      runProgrammaticScroll(scroller, () => {
        if (target < BOTTOM_THRESHOLD_PX + 1) {
          scroller.scrollTop = max;
          scroller.dispatchEvent(new Event("scroll"));
        }
        dispatchSyntheticWheel(scroller);
        const seed = Math.max(0, target - (BOTTOM_THRESHOLD_PX + 1));
        if (Math.abs(scroller.scrollTop - seed) >= 0.5) {
          scroller.scrollTop = seed;
          scroller.dispatchEvent(new Event("scroll"));
        }
        if (Math.abs(scroller.scrollTop - target) >= 0.5) {
          scroller.scrollTop = target;
          scroller.dispatchEvent(new Event("scroll"));
        }
      });
      return;
    }
    input(target);
  };
}

type SessionState = "pending" | "settling" | "done";

type Session = {
  scroller: HTMLElement;
  threadId: string;
  state: SessionState;
  frame: number;
  settleTimer: ReturnType<typeof setTimeout> | null;
  stableFrames: number;
  cleanupListeners: () => void;
};

/** Distance from bottom within which a freshly arrived brief aligns from the bottom. */
const NEAR_BOTTOM_PX = 80;

export interface EnhancedResponseScrollCoordinator {
  /** Registers a timeline row's scroller early (before RPC finishes) so user scrolls cancel auto-scroll. */
  observeRow(row: HTMLElement, threadId: string): void;
  /** Runs synchronously after `<DocumentPanel>` portals commit to align any pending scroller to its latest brief. */
  syncTargets(
    rows: readonly HTMLElement[],
    loadedEnhancedResponseIdsByThread: ReadonlyMap<string, ReadonlySet<string>>,
    composingThreads?: ReadonlySet<string>,
  ): void;
  /** Finalizes pending scrollers for threads whose initial presentations load confirmed no brief on the latest row. */
  settleLoaded(
    loadedEnhancedResponseIdsByThread: ReadonlyMap<string, ReadonlySet<string>>,
    composingThreads?: ReadonlySet<string>,
  ): void;
  /**
   * Aligns the viewport to the top of a newly revealed enhanced response on the
   * latest row (for example, when a brief + inline form finishes composing
   * while the reader is waiting at the bottom of the thread). Does nothing if
   * the reader has scrolled up to earlier messages.
   */
  alignFreshEnhancedResponse(row: HTMLElement, threadId: string): void;
  arrivalAlignment(
    row: HTMLElement,
    threadId: string,
    freshForm: boolean,
  ): (() => void) | null;
  /** Cancels all active timers, frames, and listeners on unmount. */
  dispose(): void;
}

export function createEnhancedResponseScrollCoordinator(): EnhancedResponseScrollCoordinator {
  const sessionsByScroller = new WeakMap<HTMLElement, Session>();
  const activeSessions = new Set<Session>();

  const finish = (session: Session) => {
    if (session.state === "done") return;
    session.state = "done";
    if (session.frame) {
      cancelAnimationFrame(session.frame);
      session.frame = 0;
    }
    if (session.settleTimer !== null) {
      clearTimeout(session.settleTimer);
      session.settleTimer = null;
    }
    session.cleanupListeners();
    activeSessions.delete(session);
  };

  const ensureSession = (scroller: HTMLElement, threadId: string): Session => {
    const existing = sessionsByScroller.get(scroller);
    if (existing && existing.threadId === threadId) return existing;
    if (existing) finish(existing);

    const cancelOnInput = (event: Event) => {
      if (
        event.type === "wheel" &&
        isProgrammaticEnhancedResponseScroll(scroller)
      )
        return;
      finish(session);
    };
    const cancelOnKey = (event: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(event.key) || isEditableTarget(event.target)) return;
      const target = event.target;
      if (target === document.body || target === document.documentElement) {
        if (!receivesPageScrollKeys(scroller)) return;
      } else if (target instanceof Node && !scroller.contains(target)) {
        return;
      }
      finish(session);
    };

    scroller.addEventListener("wheel", cancelOnInput, { passive: true });
    scroller.addEventListener("touchstart", cancelOnInput, { passive: true });
    scroller.addEventListener("touchmove", cancelOnInput, { passive: true });
    scroller.addEventListener("pointerdown", cancelOnInput, { passive: true });
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", cancelOnKey, { passive: true });
    }

    const session: Session = {
      scroller,
      threadId,
      state: "pending",
      frame: 0,
      settleTimer: null,
      stableFrames: 0,
      cleanupListeners: () => {
        scroller.removeEventListener("wheel", cancelOnInput);
        scroller.removeEventListener("touchstart", cancelOnInput);
        scroller.removeEventListener("touchmove", cancelOnInput);
        scroller.removeEventListener("pointerdown", cancelOnInput);
        if (typeof window !== "undefined") {
          window.removeEventListener("keydown", cancelOnKey);
        }
      },
    };
    sessionsByScroller.set(scroller, session);
    activeSessions.add(session);
    return session;
  };

  const stepSettle = (session: Session) => {
    if (session.state !== "settling") return;
    const { scroller, threadId } = session;
    if (!scroller.isConnected || hasMessageJumpTarget(scroller, threadId)) {
      finish(session);
      return;
    }
    const rows = topLevelTimelineRows(scroller);
    const lastRow = rows.at(-1);
    if (
      !lastRow ||
      isHistoricalRow(lastRow) ||
      !hasActiveEnhancedResponse(lastRow)
    ) {
      finish(session);
      return;
    }
    const plan = computeEnhancedResponseScrollTarget(scroller, lastRow);
    const moved = plan ? applyEnhancedResponseScroll(scroller, plan) : false;
    const headingReady = plan
      ? plan.headingReady
      : readHeadingClearance(scroller).ready;
    if (!moved && headingReady) {
      session.stableFrames += 1;
      if (session.stableFrames >= STABLE_FRAMES_REQUIRED) {
        finish(session);
        return;
      }
    } else {
      session.stableFrames = 0;
    }
    session.frame = requestAnimationFrame(() => {
      session.frame = 0;
      stepSettle(session);
    });
  };

  const alignToEnhancedResponse = (
    session: Session,
    enhancedResponseRow: HTMLElement,
  ) => {
    if (session.state === "done") return;
    if (
      isHistoricalRow(enhancedResponseRow) ||
      topLevelTimelineRows(session.scroller).at(-1) !== enhancedResponseRow ||
      hasMessageJumpTarget(session.scroller, session.threadId)
    ) {
      finish(session);
      return;
    }
    const plan = computeEnhancedResponseScrollTarget(
      session.scroller,
      enhancedResponseRow,
    );
    if (plan) {
      applyEnhancedResponseScroll(session.scroller, plan);
    }
    session.stableFrames = 0;
    if (session.state !== "settling") {
      session.state = "settling";
      session.settleTimer = setTimeout(() => {
        session.settleTimer = null;
        finish(session);
      }, SETTLE_MAX_MS);
    }
    if (!session.frame && typeof requestAnimationFrame === "function") {
      session.frame = requestAnimationFrame(() => {
        session.frame = 0;
        stepSettle(session);
      });
    }
  };

  const evaluatePending = (
    session: Session,
    loadedEnhancedResponseIdsByThread: ReadonlyMap<string, ReadonlySet<string>>,
    composingThreads?: ReadonlySet<string>,
  ) => {
    if (session.state === "done") return;
    if (!session.scroller.isConnected) {
      finish(session);
      return;
    }
    if (hasMessageJumpTarget(session.scroller, session.threadId)) {
      finish(session);
      return;
    }
    const rows = topLevelTimelineRows(session.scroller);
    const lastRow = rows.at(-1);
    if (!lastRow) return;
    if (hasActiveEnhancedResponse(lastRow)) {
      alignToEnhancedResponse(session, lastRow);
      return;
    }
    const loadedEnhancedResponses = loadedEnhancedResponseIdsByThread.get(
      session.threadId,
    );
    if (!loadedEnhancedResponses) return;
    // Keep the initial switch session open while this thread's latest Turn
    // Brief is still composing (unless the user scrolls first), so the
    // viewport lands cleanly at the top of the brief as soon as it arrives.
    if (composingThreads?.has(session.threadId)) return;
    const lastId = lastRow.dataset.timelineRowId ?? "";
    // If the thread's initial presentations load finished and the latest row is
    // not a live brief (plain reply or running turn), finalize so a brief
    // arriving later while reading never yanks the viewport.
    if (!loadedEnhancedResponses.has(lastId)) {
      finish(session);
    }
  };

  const arrivalAlignment: EnhancedResponseScrollCoordinator["arrivalAlignment"] =
    (row, threadId, freshForm) => {
      const scroller = findThreadScroller(row);
      if (
        !row.isConnected ||
        !scroller ||
        isHistoricalRow(row) ||
        hasMessageJumpTarget(scroller, threadId) ||
        topLevelTimelineRows(scroller).at(-1) !== row
      )
        return null;
      const existing = sessionsByScroller.get(scroller);
      if (
        existing &&
        existing.threadId === threadId &&
        existing.state !== "done"
      )
        return () => alignToEnhancedResponse(existing, row);
      const nearBottom =
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <=
        NEAR_BOTTOM_PX;
      if (
        !freshForm ||
        (!nearBottom &&
          !findMessageColumn(scroller)?.hasAttribute("data-scroll-attached"))
      )
        return null;
      return () => {
        if (existing) finish(existing);
        sessionsByScroller.delete(scroller);
        alignToEnhancedResponse(ensureSession(scroller, threadId), row);
      };
    };
  return {
    arrivalAlignment,
    observeRow(row, threadId) {
      const scroller = findThreadScroller(row);
      if (!scroller) return;
      ensureSession(scroller, threadId);
    },
    syncTargets(rows, loadedEnhancedResponseIdsByThread, composingThreads) {
      const seen = new Set<Session>();
      for (const row of rows) {
        if (!row.isConnected) continue;
        const scroller = findThreadScroller(row);
        if (!scroller) continue;
        const session = sessionsByScroller.get(scroller);
        if (!session || session.state === "done" || seen.has(session)) continue;
        seen.add(session);
        evaluatePending(
          session,
          loadedEnhancedResponseIdsByThread,
          composingThreads,
        );
      }
      for (const session of [...activeSessions]) {
        if (seen.has(session) || session.state === "done") continue;
        evaluatePending(
          session,
          loadedEnhancedResponseIdsByThread,
          composingThreads,
        );
      }
    },
    settleLoaded(loadedEnhancedResponseIdsByThread, composingThreads) {
      for (const session of [...activeSessions]) {
        if (session.state === "done") continue;
        evaluatePending(
          session,
          loadedEnhancedResponseIdsByThread,
          composingThreads,
        );
      }
    },
    alignFreshEnhancedResponse(row, threadId) {
      if (hasActiveEnhancedResponse(row))
        arrivalAlignment(row, threadId, true)?.();
    },
    dispose() {
      for (const session of [...activeSessions]) finish(session);
    },
  };
}
