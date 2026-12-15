import { useBbContext } from "@get-bb/plugin-sdk/app";
import { createPortal, flushSync } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useMediaQuery,
  usePrefersReducedMotion,
} from "@/components/ui/hooks/use-media-query";
import { useGoalContext } from "./goalContext.ts";
import { workstreamColorStyle } from "../domain/workstreamColor.ts";
import { usePrefs } from "./prefs.ts";
import {
  FADE_COMPACT_RISE,
  PAD_TOP,
  PHONE_QUERY,
  anchoredEdge,
  ANCHORED_FEATHER,
  ANCHORED_PAD,
  SUBTITLE_SIZE,
  SUBTITLE_LINE,
  TITLE_BAR_TITLE_SIZE,
  TITLE_LINE,
  TITLE_SIZE,
  compactBlock,
  eyebrowMetrics,
  headingBackdropOpacity,
  headingFade,
  headingHeight,
  headingScroll,
  headingScrollLimit,
  anchoredHeight,
  anchoredStep,
  anchoredTitleScale,
  titleBarSlot,
  titleExitDistance,
} from "./goalHeading.ts";
import { WorkstreamIcon } from "./WorkstreamIcon.tsx";
import { ChoreographedHeading } from "./ChoreographedHeading.tsx";
import { MentionText } from "./sidebar/MentionText.tsx";
import { choreographyOf, handoffFor } from "./headingChoreography.ts";
import { useHandoff } from "./useHandoff.ts";
import {
  changedSubtreesMatch,
  mutationTargetElement,
} from "./mutationRecords.ts";
import { isProgrammaticEnhancedResponseScroll } from "./postTurn/enhancedResponseScroll.ts";

const SCROLLER = "[data-thread-window] .thread-scrollbar";
const CONTEXT_CARD = ":scope > [data-thread-context-card]";
/** BB's composer shell, which holds the recap and question cards. */
const COMPOSER = "[data-app-composer]";
/**
 * BB's sliding app surface. On a phone it translates aside to reveal the
 * sidebar and the right panel, so whatever is drawn over the thread has to
 * live inside it to travel with the pane.
 */
const INSET = '[data-sidebar="inset"]';

// BB marks the message column while attached to the newest message. When
// detached, skip its hidden scroll sentinel and the separate sticky footer.
function messageColumn(scroller: HTMLElement): HTMLElement | null {
  const wrapper = scroller.firstElementChild;
  const column =
    wrapper?.querySelector(":scope > [data-scroll-attached]") ??
    (wrapper &&
      [...wrapper.children].find(
        (child) =>
          child.getAttribute("aria-hidden") !== "true" &&
          !child.hasAttribute("data-scroll-footer"),
      ));
  return column instanceof HTMLElement ? column : null;
}

/** Below this scroller width the title may wrap to a second line. */
const NARROW_PX = 560;
/**
 * Below this scroller height (a phone on its side, or a soft keyboard up) the
 * expanded heading would take too much of the timeline, so it stays compact.
 */
const SHORT_PX = 400;

type Mount = {
  scroller: HTMLElement;
  /** Parent of the heading: the column that holds the timeline messages. */
  column: HTMLElement;
  /** Body font size of the timeline, so the heading scales with the text. */
  baseFontSize: number;
  /** Zero-height sticky anchor at the top of the column. */
  root: HTMLElement;
  /** Zero-size layer over the thread pane that draws the heading text. */
  overlay: HTMLElement;
  threadId: string;
  previousScrollPaddingTop: string;
  previousScrollPaddingPriority: string;
};

function detach(mount: Mount | null): void {
  if (!mount) return;
  mount.root.remove();
  mount.overlay.remove();
  if (mount.previousScrollPaddingTop) {
    mount.scroller.style.setProperty(
      "scroll-padding-top",
      mount.previousScrollPaddingTop,
      mount.previousScrollPaddingPriority,
    );
  } else {
    mount.scroller.style.removeProperty("scroll-padding-top");
  }
}

/**
 * Own the heading's gap for the native message column's lifetime.
 * Route selection hides a stale heading immediately; the outgoing gap stays
 * until BB saves its reading position and replaces the column.
 */
export function useMessageScroller(threadId: string | null): Mount | null {
  const attached = useAttachedScroller(threadId);
  return attached?.threadId === threadId ? attached : null;
}

/**
 * The message column the heading is attached to, which during a thread switch
 * still belongs to the outgoing thread until BB replaces the column.
 */
function useAttachedScroller(threadId: string | null): Mount | null {
  const [mount, setMount] = useState<Mount | null>(null);
  const activeThread = useRef(threadId);
  const refresh = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    activeThread.current = threadId;
    refresh.current?.();
  }, [threadId]);

  useEffect(() => {
    let current: Mount | null = null;
    let frame = 0;
    const attach = (syncCommit: boolean) => {
      const commit = (next: Mount | null) => {
        if (syncCommit) flushSync(() => setMount(next));
        else setMount(next);
      };
      // The composer's banners (the recap card, question cards) scroll their
      // own text with the same class; they are never the message scroller.
      const scrollers = [
        ...document.querySelectorAll<HTMLElement>(SCROLLER),
      ].filter((element) => !element.closest(COMPOSER));
      // Until the SDK exposes a pane-scoped mount point, avoid placing this
      // focused-thread heading in an ambiguous multi-pane layout. During a
      // layout-effect refresh, defer to the frame coalescer so a transient
      // two-scroller overlap during pane replacement does not drop the
      // outgoing gap early.
      if (scrollers.length !== 1) {
        if (!syncCommit) {
          scheduleAttach();
          return;
        }
        if (!current) return;
        detach(current);
        current = null;
        commit(null);
        return;
      }
      const scroller = scrollers[0]!;
      const column = messageColumn(scroller);
      if (
        column &&
        current?.column === column &&
        current.root.parentElement === column &&
        current.overlay.isConnected
      ) {
        return;
      }
      const threadId = activeThread.current;
      const wasAtBottom =
        column !== null &&
        threadId !== null &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 24;
      const hadCurrent = current !== null;
      detach(current);
      current = null;
      if (!column || !threadId) {
        if (hadCurrent) commit(null);
        return;
      }
      const root = document.createElement("div");
      root.dataset.workstreamsStickyGoal = "";
      root.className = "ws-sticky-goal-root";
      const columnStyle = getComputedStyle(column);
      const baseFontSize = Number.parseFloat(columnStyle.fontSize) || 14;
      // The root cancels the column's top padding so it sits exactly at the
      // scroller's top edge, and takes no height of its own: the heading is
      // drawn over the timeline from a fixed reserved gap, so collapsing and
      // expanding never reflow the messages (which would shift scroll
      // position mid-animation).
      const columnPadTop = Number.parseFloat(columnStyle.paddingTop) || 0;
      const initialHeight = headingHeight(baseFontSize, true, 1, 1);
      root.style.marginTop = `${-columnPadTop}px`;
      root.style.marginBottom = `${initialHeight}px`;
      const overlay = document.createElement("div");
      overlay.dataset.workstreamsGoalOverlay = "";
      overlay.className = "ws-goal-overlay";
      // Inside the sliding surface rather than the body, so the heading moves
      // with the pane. BB translates that surface to open the mobile sidebar
      // and right panel, frame by frame while a swipe is in progress, with no
      // resize or scroll event a fixed layer could follow.
      (scroller.closest<HTMLElement>(INSET) ?? document.body).append(overlay);
      const previousScrollPaddingTop =
        scroller.style.getPropertyValue("scroll-padding-top");
      const previousScrollPaddingPriority =
        scroller.style.getPropertyPriority("scroll-padding-top");
      column.prepend(root);
      // BB's position keeper compensates for insertion while reading older
      // messages. A manual scroll write would interfere with its restoration.
      if (wasAtBottom) scroller.scrollTop = scroller.scrollHeight;
      current = {
        scroller,
        column,
        baseFontSize,
        root,
        overlay,
        threadId,
        previousScrollPaddingTop,
        previousScrollPaddingPriority,
      };
      scroller.style.scrollPaddingTop = `${initialHeight}px`;
      commit(current);
    };

    // The host replaces the pane in several commits on initial mount or cold
    // loads. Coalesce mutation-driven attachment into a frame so mutation
    // delivery does not force layout between those commits, and flush only
    // when the mount actually changes. Warm thread switches that replace the
    // column in the same commit attach directly in the [threadId] layout
    // effect without waiting for a frame or calling flushSync.
    const scheduleAttach = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        attach(true);
      });
    };
    refresh.current = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      attach(false);
    };
    scheduleAttach();
    // Most mutations are message text streaming inside the scroller, typing
    // in the composer, or this heading's own overlay redrawing. None of them
    // can add or remove a message scroller, so only changes outside all three
    // search their subtrees for one.
    const changesScroller = (record: MutationRecord): boolean => {
      const target = mutationTargetElement(record);
      if (!target?.isConnected) return false;
      const scroller = target.closest<HTMLElement>(SCROLLER);
      if (scroller)
        return target === scroller || target === scroller.firstElementChild;
      if (target.closest(`${COMPOSER}, [data-workstreams-goal-overlay]`))
        return false;
      return changedSubtreesMatch(record, ".thread-scrollbar");
    };
    const observer = new MutationObserver((records) => {
      // An attachment already scheduled reads the whole pane anyway.
      if (frame) return;
      const detached =
        current !== null &&
        (!current.scroller.isConnected ||
          !current.column.isConnected ||
          !current.root.isConnected ||
          !current.overlay.isConnected);
      if (detached || records.some(changesScroller)) scheduleAttach();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      refresh.current = null;
      observer.disconnect();
      cancelAnimationFrame(frame);
      detach(current);
      current = null;
      setMount(null);
    };
  }, []);

  return mount;
}

/**
 * How long an attached column may stay empty before the heading is drawn
 * anyway, so a thread whose transcript never fills still shows its title.
 */
const EMPTY_COLUMN_MS = 1500;

function hasText(element: HTMLElement): boolean {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.trim()) return true;
  }
  return false;
}

/**
 * BB mounts a thread's message column before its transcript, and that empty
 * column has no scroll range yet. Measured then, a long thread would read as
 * one too short to scroll and draw its minimized heading until the transcript
 * arrives, so the heading waits for the column's first text.
 */
function useColumnFilled(mount: Mount | null): boolean {
  const [filled, setFilled] = useState<Mount | null>(null);
  useLayoutEffect(() => {
    if (!mount) return;
    if (hasText(mount.column)) {
      // Synchronous layout check before paint prevents a flash of the minimized heading.
      // eslint-disable-next-line react/set-state-in-effect
      setFilled(mount);
      return;
    }
    const fill = () => {
      observer.disconnect();
      clearTimeout(timer);
      // Mutation delivery precedes paint; committing here draws the heading
      // in the frame that first shows the transcript.
      flushSync(() => setFilled(mount));
    };
    const observer = new MutationObserver(() => {
      if (hasText(mount.column)) fill();
    });
    observer.observe(mount.column, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    const timer = setTimeout(fill, EMPTY_COLUMN_MS);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [mount]);
  return mount !== null && filled === mount;
}

type ScrollMeasurement = {
  fromBottom: number;
  range: number | null;
  fade: boolean;
};

/**
 * What a scroll measurement shows under the current limit and step: two
 * measurements with the same key draw the same heading.
 */
function scrollKey(
  { fromBottom, range, fade }: ScrollMeasurement,
  scrollLimit: number,
  step: number | null,
): string {
  const limit = range === null ? scrollLimit : Math.min(scrollLimit, range);
  const shown = Math.min(fromBottom, limit);
  if (range === null) return "unmeasured";
  return step === null
    ? `${shown}:${limit}:${fade}`
    : `${shown >= step}:${fade}`;
}

/**
 * The scroller's position, as far as the heading draws it. `step` is null
 * while the heading tracks the scroll continuously; otherwise the heading
 * only steps at that distance from the bottom (Infinity: never moves), so
 * positions on the same side of it render nothing new.
 */
function useScrollState(
  scroller: HTMLElement | null,
  scrollLimit: number,
  step: number | null,
): {
  fromBottom: number;
  /** The handoff ends at the oldest reachable message, even on short threads. */
  limit: number;
  // BB's own overflow fades appear only once content has scrolled out of view,
  // so the fade beneath the heading is on exactly when the timeline is
  // detached from its top.
  fade: boolean;
  /** The scroller has been read since it was last replaced. */
  measured: boolean;
  /** Read the scroller synchronously so callers can batch a settle with it. */
  readNow: () => void;
} {
  // The raw position lets a preference change apply its new limit in the same
  // render. Only changes visible under the current limit and step commit a
  // render, so scrolling beyond a collapsed heading, or a streaming reply
  // growing the timeline under a reader at its bottom, stays idle.
  const emptyMeasurement: ScrollMeasurement = {
    fromBottom: 0,
    range: null,
    fade: false,
  };
  const [shown, setRendered] = useState<ScrollMeasurement>(emptyMeasurement);
  const [prevScroller, setPrevScroller] = useState(scroller);
  if (prevScroller !== scroller) {
    setPrevScroller(scroller);
    // A new scroller (another thread) starts expanded until it is measured.
    setRendered(emptyMeasurement);
  }
  /** The measurement the committed heading was drawn from. */
  const rendered = useRef(emptyMeasurement);
  useLayoutEffect(() => {
    rendered.current = shown;
  });
  const readScroller = (scroller: HTMLElement): ScrollMeasurement => {
    const range = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const fromBottom = Math.min(range, Math.max(0, range - scroller.scrollTop));
    return { fromBottom, range, fade: scroller.scrollTop > 1 };
  };
  const readNow = () => {
    if (!scroller) return;
    const next = readScroller(scroller);
    rendered.current = next;
    setRendered(next);
  };
  /** The scroller whose first measurement has been taken. */
  const measuredScroller = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!scroller) {
      measuredScroller.current = null;
      return;
    }
    let frame = 0;
    const read = () => readScroller(scroller);
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = read();
        if (
          scrollKey(rendered.current, scrollLimit, step) ===
          scrollKey(next, scrollLimit, step)
        )
          return;
        rendered.current = next;
        // Commit in this frame: a scroll-tracked heading that waits for the
        // scheduler to render lags the timeline by a frame and judders.
        flushSync(() => setRendered(next));
      });
    };
    if (measuredScroller.current === scroller) {
      update();
    } else {
      // The first reading commits before paint, so a heading never paints a
      // frame after the transcript it belongs to.
      measuredScroller.current = scroller;
      const next = read();
      rendered.current = next;
      setRendered(next);
    }
    scroller.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [scroller, scrollLimit, step]);
  const { range } = shown;
  const limit = range === null ? scrollLimit : Math.min(scrollLimit, range);
  return {
    fromBottom: Math.min(shown.fromBottom, limit),
    limit,
    fade: shown.fade,
    measured: range !== null,
    readNow,
  };
}

/**
 * Where the heading text sits in each of its two places, in px from the
 * overlay's origin.
 */
type HeadingPlacement = {
  /** In the timeline, at the scroller's top edge. */
  pane: { x: number; y: number; width: number };
  /** The scroller's width and the part the heading may paint. */
  background: { x: number; y: number; width: number; paintWidth: number };
  /** The timeline is phone-width: the title may wrap and the bar is cramped. */
  narrow: boolean;
  /** The timeline is too short to spare room for the expanded heading. */
  short: boolean;
  /** In the title bar, after the thread title; null when there is no room. */
  bar: {
    x: number;
    centerY: number;
    width: number;
    /** The title bar's own box. */
    top: number;
    height: number;
  } | null;
};

/**
 * The message text's inset from the column's edges, read from a rendered prose
 * message, for the column width it was read at. Null until one renders.
 */
type TextInset = { width: number; left: number; right: number } | null;

function isClippingOverflow(value: string): boolean {
  return (
    value === "hidden" ||
    value === "clip" ||
    value === "scroll" ||
    value === "auto"
  );
}

function isHiddenElement(
  element: HTMLElement,
  style: CSSStyleDeclaration,
): boolean {
  return (
    element.hasAttribute("inert") ||
    element.hidden ||
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.visibility === "collapse" ||
    Number.parseFloat(style.opacity) === 0
  );
}

type VisibleBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  clipped: boolean;
};

/**
 * The scroller's rect intersected with every clipping ancestor between it and
 * the overlay's parent, or null when the pane is hidden, inert, or clipped to
 * zero size. The overlay portals to `[data-sidebar="inset"]` so the minimized
 * title can cross BB's window frame edge, placing it outside the timeline
 * panel's own `overflow: clip` and `opacity: 0` when a sibling pane (such as a
 * full-screen browser tab) collapses the timeline.
 */
function visibleScrollerBox(
  scroller: HTMLElement,
  boundary: HTMLElement | null,
): VisibleBox | null {
  if (isHiddenElement(scroller, getComputedStyle(scroller))) return null;
  const rect = scroller.getBoundingClientRect();
  let { left, right, top, bottom } = rect;
  let clipped = false;
  for (
    let el = scroller.parentElement;
    el && el !== boundary;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el);
    if (isHiddenElement(el, style)) return null;
    const clipsAll = isClippingOverflow(style.overflow);
    const clipsX = clipsAll || isClippingOverflow(style.overflowX);
    const clipsY = clipsAll || isClippingOverflow(style.overflowY);
    if (!clipsX && !clipsY) continue;
    clipped = true;
    const box = el.getBoundingClientRect();
    if (clipsX) {
      left = Math.max(left, box.left);
      right = Math.min(right, box.right);
      if (right <= left) return null;
    }
    if (clipsY) {
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
      if (bottom <= top) return null;
    }
  }
  return {
    left,
    right,
    top,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
    clipped,
  };
}

function measurePlacement(
  mount: Mount,
  base: number,
  centered: boolean,
  inset: { current: TextInset },
  card: HTMLElement | null,
): HeadingPlacement | null {
  const scrollerRect = visibleScrollerBox(
    mount.scroller,
    mount.overlay.parentElement,
  );
  if (!scrollerRect) return null;
  // Everything is relative to the overlay's own origin. The overlay sits in
  // the same sliding surface as the pane, so these coordinates do not change
  // while the surface moves.
  const origin = mount.overlay.getBoundingClientRect();
  const columnRect = mount.column.getBoundingClientRect();
  // Line the heading up with the message text. BB insets that text from the
  // column by a width that varies with the viewport, so read it from a rendered
  // prose message (they alone carry the inset); fall back to the desktop inset.
  // The inset follows the column's width, so one reading serves every frame
  // until the width changes.
  if (
    !inset.current ||
    Math.abs(inset.current.width - columnRect.width) >= 0.5
  ) {
    inset.current = null;
    for (const message of mount.column.querySelectorAll<HTMLElement>(
      "[data-message-column]",
    )) {
      const rect = message.getBoundingClientRect();
      const style = getComputedStyle(message);
      const padLeft = Number.parseFloat(style.paddingLeft) || 0;
      const padRight = Number.parseFloat(style.paddingRight) || 0;
      if (rect.width > 0 && padLeft > 0) {
        inset.current = {
          width: columnRect.width,
          left: rect.left + padLeft - columnRect.left,
          right: columnRect.right - (rect.right - padRight),
        };
        break;
      }
    }
  }
  const rawTextLeft = columnRect.left + (inset.current?.left ?? 32);
  const rawTextRight = columnRect.right - (inset.current?.right ?? 32);
  const textLeft = scrollerRect.clipped
    ? Math.max(scrollerRect.left, rawTextLeft)
    : rawTextLeft;
  const textRight = scrollerRect.clipped
    ? Math.min(scrollerRect.right, rawTextRight)
    : rawTextRight;
  const pane = {
    x: textLeft - origin.left,
    y: scrollerRect.top + base * PAD_TOP - origin.top,
    width: Math.max(0, textRight - textLeft),
  };

  // The title bar is the header above the thread window in the same pane. Its
  // title cluster is on the left and its actions are the next sibling of the
  // flexible region that holds the cluster.
  let bar: HeadingPlacement["bar"] = null;
  const header = mount.scroller
    .closest("[data-split-pane-id]")
    ?.querySelector<HTMLElement>(":scope > header");
  const title = header?.querySelector<HTMLElement>(".bb-thread-title");
  if (header && title) {
    let cluster: HTMLElement = title;
    while (
      cluster.parentElement &&
      !cluster.parentElement.classList.contains("flex-1")
    ) {
      cluster = cluster.parentElement;
    }
    const actions = cluster.parentElement?.nextElementSibling;
    if (actions && cluster.parentElement) {
      const headerRect = header.getBoundingClientRect();
      const slot = titleBarSlot(
        headerRect,
        cluster.getBoundingClientRect().right,
        actions.getBoundingClientRect().left,
        centered,
      );
      if (slot) {
        const barLeft = headerRect.left + slot.x;
        const barRight = barLeft + slot.width;
        const visibleBarLeft = scrollerRect.clipped
          ? Math.max(scrollerRect.left, barLeft)
          : barLeft;
        const visibleBarRight = scrollerRect.clipped
          ? Math.min(scrollerRect.right, barRight)
          : barRight;
        if (visibleBarRight > visibleBarLeft) {
          bar = {
            x: visibleBarLeft - origin.left,
            centerY: (headerRect.top + headerRect.bottom) / 2 - origin.top,
            width: visibleBarRight - visibleBarLeft,
            top: headerRect.top - origin.top,
            height: headerRect.height,
          };
        }
      }
    }
  }
  // The card's z-30 grid item is inside the thread window; the goal portal
  // sits outside it at z-50 so the minimized title can cross the frame border.
  // End the plate and feather at the card's left edge without moving the text.
  const cardRect = card && !card.hidden ? card.getBoundingClientRect() : null;
  const paintWidth =
    cardRect && cardRect.width > 0
      ? Math.max(
          0,
          Math.min(scrollerRect.width, cardRect.left - scrollerRect.left),
        )
      : scrollerRect.width;
  return {
    pane,
    background: {
      x: scrollerRect.left - origin.left,
      y: scrollerRect.top - origin.top,
      width: scrollerRect.width,
      paintWidth,
    },
    bar,
    narrow: scrollerRect.width < NARROW_PX,
    short: scrollerRect.height < SHORT_PX,
  };
}

const samePlacement = (
  a: HeadingPlacement | null,
  b: HeadingPlacement | null,
): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    Math.abs(a.pane.x - b.pane.x) < 0.5 &&
    Math.abs(a.pane.y - b.pane.y) < 0.5 &&
    Math.abs(a.pane.width - b.pane.width) < 0.5 &&
    Math.abs(a.background.x - b.background.x) < 0.5 &&
    Math.abs(a.background.y - b.background.y) < 0.5 &&
    Math.abs(a.background.width - b.background.width) < 0.5 &&
    Math.abs(a.background.paintWidth - b.background.paintWidth) < 0.5 &&
    a.narrow === b.narrow &&
    a.short === b.short &&
    (a.bar === null) === (b.bar === null) &&
    (a.bar === null ||
      b.bar === null ||
      (Math.abs(a.bar.x - b.bar.x) < 0.5 &&
        Math.abs(a.bar.centerY - b.bar.centerY) < 0.5 &&
        Math.abs(a.bar.top - b.bar.top) < 0.5 &&
        Math.abs(a.bar.height - b.bar.height) < 0.5 &&
        Math.abs(a.bar.width - b.bar.width) < 0.5)));

/**
 * Keeps the heading's two resting places current as the layout moves.
 * `filled` reports that the column holds its transcript, whose messages give
 * the text inset the heading lines up with.
 */
function usePlacement(
  mount: Mount | null,
  base: number,
  centered: boolean,
  filled: boolean,
): HeadingPlacement | null {
  const [placement, setPlacement] = useState<HeadingPlacement | null>(null);
  const placed = useRef<{ mount: Mount; filled: boolean } | null>(null);
  if (!mount && placement !== null) {
    setPlacement(null);
  }
  useLayoutEffect(() => {
    if (!mount) {
      placed.current = null;
      return;
    }
    let frame = 0;
    const inset: { current: TextInset } = { current: null };
    const header = mount.scroller
      .closest("[data-split-pane-id]")
      ?.querySelector<HTMLElement>(":scope > header");
    const scrollOverlay =
      mount.scroller.parentElement?.querySelector<HTMLElement>(
        ":scope > [data-scroll-overlay]",
      );
    const findCard = () =>
      scrollOverlay?.querySelector<HTMLElement>(CONTEXT_CARD) ?? null;
    let card = findCard();
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = measurePlacement(mount, base, centered, inset, card);
        setPlacement((prev) => (samePlacement(prev, next) ? prev : next));
      });
    };
    if (placed.current?.mount === mount && placed.current.filled === filled) {
      measure();
    } else {
      // A new or newly filled column is placed before paint, like its first
      // scroll reading, so the heading never paints at a stale inset.
      placed.current = { mount, filled };
      const next = measurePlacement(mount, base, centered, inset, card);
      setPlacement((prev) => (samePlacement(prev, next) ? prev : next));
    }
    // The column grows with every streamed line, but the placement depends
    // only on its width. Its height matters only until a prose message has
    // rendered and given the text inset; until then each new message may.
    let columnWidth: number | null = null;
    const resize = new ResizeObserver((entries) => {
      let moved = false;
      for (const entry of entries) {
        if (entry.target !== mount.column) {
          moved = true;
          continue;
        }
        const width = entry.contentRect.width;
        if (width !== columnWidth || !inset.current) moved = true;
        columnWidth = width;
      }
      if (moved) measure();
    });
    const ancestors: HTMLElement[] = [];
    for (
      let el = mount.scroller.parentElement;
      el && el !== mount.overlay.parentElement;
      el = el.parentElement
    ) {
      ancestors.push(el);
    }
    resize.observe(mount.scroller);
    resize.observe(mount.column);
    if (header) resize.observe(header);
    // The scroller is a grid item whose intrinsic minimum width can outlive a
    // collapsed parent panel, so observe every ancestor up to the overlay's
    // parent for size and visibility changes.
    for (const el of ancestors) resize.observe(el);
    const visibilityMutations = new MutationObserver(measure);
    // Avoid watching `style` on the scroller itself: `syncMountLayout` writes
    // `scroll-padding-top` there on collapse, which would re-trigger `measure`.
    visibilityMutations.observe(mount.scroller, {
      attributes: true,
      attributeFilter: ["inert", "hidden", "class"],
    });
    const ancestorVisibility: MutationObserverInit = {
      attributes: true,
      attributeFilter: ["inert", "hidden", "class", "style"],
    };
    for (const el of ancestors) {
      visibilityMutations.observe(el, ancestorVisibility);
    }
    const boundary = mount.overlay.parentElement;
    const onOpacityTransitionEnd = (event: TransitionEvent) => {
      if (
        event.propertyName === "opacity" &&
        (event.target === mount.scroller ||
          ancestors.includes(event.target as HTMLElement))
      ) {
        measure();
      }
    };
    boundary?.addEventListener("transitionend", onOpacityTransitionEnd);
    // Listen to BB mounting, pinning, and sizing the pane's inline card. The
    // popover uses the same marker outside this grid and needs no clipping.
    const cardMutations = new MutationObserver((records) => {
      const next = findCard();
      if (next !== card) {
        if (card) resize.unobserve(card);
        card = next;
        observeCard();
      } else if (!records.some(({ target }) => target === card)) {
        return;
      }
      measure();
    });
    const observeCard = () => {
      cardMutations.disconnect();
      if (scrollOverlay)
        cardMutations.observe(scrollOverlay, { childList: true });
      if (card) {
        resize.observe(card);
        cardMutations.observe(card, { attributeFilter: ["hidden"] });
      }
    };
    observeCard();
    // The thread title's width, and the actions beside it, change as titles
    // load and plugins add or drop header actions.
    const mutations = new MutationObserver(measure);
    if (header) {
      mutations.observe(header, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      visibilityMutations.disconnect();
      cardMutations.disconnect();
      boundary?.removeEventListener("transitionend", onOpacityTransitionEnd);
      window.removeEventListener("resize", measure);
    };
  }, [mount, base, centered, filled]);
  return placement;
}

// BB scrolls a fresh thread to its newest message while its transcript lays
// out, keeping `data-scroll-attached` on the column. Hold the expanded heading
// still while attached so those layout shifts do not flicker it. When BB opens
// a thread restored mid-scroll (saved position or `#msg=` anchor), it removes
// `data-scroll-attached`; settle immediately then so the heading draws compact
// without waiting out `SETTLE_MS`.
const SETTLE_MS = 500;

function isDetached(mount: Mount | null): boolean {
  return mount !== null && !mount.column.hasAttribute("data-scroll-attached");
}

function useSettled(
  mount: Mount | null,
  readScroll: { current: () => void },
): {
  settled: boolean;
  userScrolled: boolean;
} {
  const [state, setState] = useState<{
    mount: Mount | null;
    settled: boolean;
    userScrolled: boolean;
  }>(() => ({
    mount,
    settled: isDetached(mount),
    userScrolled: false,
  }));
  const current =
    state.mount === mount
      ? state
      : { mount, settled: isDetached(mount), userScrolled: false };

  useEffect(() => {
    if (!mount || isDetached(mount)) return;
    let interacted = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      observer.disconnect();
      // Read the scroller in the same batch as settling so a mid-scroll
      // anchor jump snaps from the restored position rather than a stale 0.
      readScroll.current();
      setState({ mount, settled: true, userScrolled: interacted });
    };
    const mark = (event: Event) => {
      if (
        event.type === "wheel" &&
        isProgrammaticEnhancedResponseScroll(scroller)
      )
        return;
      interacted = true;
      scroller.removeEventListener("wheel", mark);
    };
    const scroller = mount.scroller;
    scroller.addEventListener("wheel", mark, { passive: true });
    scroller.addEventListener("touchmove", mark, { passive: true, once: true });
    scroller.addEventListener("pointerdown", mark, {
      passive: true,
      once: true,
    });
    const observer = new MutationObserver(() => {
      if (isDetached(mount)) finish();
    });
    observer.observe(mount.column, {
      attributes: true,
      attributeFilter: ["data-scroll-attached"],
    });
    const timer = setTimeout(finish, SETTLE_MS);
    return () => {
      done = true;
      clearTimeout(timer);
      observer.disconnect();
      scroller.removeEventListener("wheel", mark);
      scroller.removeEventListener("touchmove", mark);
      scroller.removeEventListener("pointerdown", mark);
    };
  }, [mount, readScroll]);
  return current;
}

/**
 * A zero-height anchor in BB's message column reserves space for the heading.
 * Its plate and text share a layer above the pane, so neither can be displaced
 * by the message column's bottom edge as the timeline scrolls.
 */
function syncMountLayout(
  mount: { root: HTMLElement; scroller: HTMLElement },
  collapsed: boolean,
  hasPlacement: boolean,
  height: number,
  collapsedClearance: number,
  collapseDistance: number,
  choreographed: boolean,
  scrollPadding: number,
): void {
  if (mount.root.dataset.collapsed !== String(collapsed))
    mount.root.dataset.collapsed = String(collapsed);
  if (hasPlacement) {
    const expandedValue = String(height);
    const collapsedValue = String(collapsedClearance);
    const distanceValue = String(collapseDistance);
    if (mount.root.dataset.wsExpandedClearance !== expandedValue)
      mount.root.dataset.wsExpandedClearance = expandedValue;
    if (mount.root.dataset.wsCollapsedClearance !== collapsedValue)
      mount.root.dataset.wsCollapsedClearance = collapsedValue;
    if (mount.root.dataset.wsCollapseDistance !== distanceValue)
      mount.root.dataset.wsCollapseDistance = distanceValue;
  }
  // Wrapped text changes the reserved space, but must not detach a reader
  // who is following the newest message. A choreographed heading sets the
  // gap itself, frame by frame.
  const gapChanged =
    !choreographed && mount.root.style.marginBottom !== `${height}px`;
  if (gapChanged) {
    const wasAtBottom =
      mount.scroller.scrollHeight -
        mount.scroller.clientHeight -
        mount.scroller.scrollTop <
      24;
    mount.root.style.marginBottom = `${height}px`;
    if (wasAtBottom) mount.scroller.scrollTop = mount.scroller.scrollHeight;
  }
  if (mount.scroller.style.scrollPaddingTop !== `${scrollPadding}px`)
    mount.scroller.style.scrollPaddingTop = `${scrollPadding}px`;
}

export function StickyGoalHeader(): React.ReactElement | null {
  const { threadId } = useBbContext();
  const context = useGoalContext(threadId);
  const { prefs } = usePrefs();
  const reduceMotion = usePrefersReducedMotion();
  const transition = prefs?.threads.headingTransition ?? "fade";
  // Floating keeps the large heading over the thread instead of minimizing it.
  const floating = (prefs?.threads.headingScroll ?? "minimize") === "float";
  const centered = (prefs?.threads.headingAlign ?? "left") === "center";
  // Every transition but Fade is choreographed in the title bar. Fade, and the
  // layouts every transition shares (floating, a short pane, a heading
  // anchored in the timeline), use the heading's plate.
  const choreoKind = floating ? null : choreographyOf(transition);
  const scrollStyle = prefs?.threads.headingHandoff ?? "latch";
  const attached = useAttachedScroller(threadId);
  const mount = attached?.threadId === threadId ? attached : null;
  const filled = useColumnFilled(mount);
  // At the same z-index, whatever comes later in the document is drawn on top.
  // BB can add its window frame after the overlay was appended, so keep the
  // overlay the inset's last child.
  useLayoutEffect(() => {
    const overlay = mount?.overlay;
    if (overlay?.nextElementSibling) overlay.parentElement?.append(overlay);
  });
  const readScroll = useRef<() => void>(() => {});
  const { settled, userScrolled } = useSettled(
    filled ? mount : null,
    readScroll,
  );
  const base = mount?.baseFontSize ?? 14;
  const placement = usePlacement(mount, base, centered, filled);
  const hasEyebrow = !!context?.workstream;
  const phone = useMediaQuery(PHONE_QUERY);
  const eyebrow = hasEyebrow ? eyebrowMetrics(base, phone) : null;
  // On a phone the title may take two lines; it is measured once drawn. The
  // drawn elements are state, so measuring follows the commit that adds them.
  const [titleProbe, setTitleProbe] = useState<HTMLHeadingElement | null>(null);
  const [wrappedLines, setWrappedLines] = useState(1);
  const title = context?.title;
  const paneWidth = placement?.pane.width ?? 0;
  const narrow = placement?.narrow ?? false;
  if ((!narrow || !titleProbe) && wrappedLines !== 1) {
    setWrappedLines(1);
  }
  useLayoutEffect(() => {
    const probe = titleProbe;
    if (!narrow || !probe) return;
    const line = base * TITLE_SIZE * TITLE_LINE;
    // Measure rendered title wrap height before paint.
    // eslint-disable-next-line react/set-state-in-effect
    setWrappedLines(
      Math.min(2, Math.max(1, Math.round(probe.scrollHeight / line))),
    );
  }, [narrow, title, paneWidth, base, hasEyebrow, titleProbe]);
  const titleLines = narrow ? wrappedLines : 1;
  const [goalElement, setGoalElement] = useState<HTMLDivElement | null>(null);
  const [goalLines, setGoalLines] = useState(1);
  const goal = context?.goal;
  const placed = placement !== null;
  useLayoutEffect(() => {
    const element = goalElement;
    // Measure the clamped element: its visible height, not all its overflow,
    // is the space the header's plate and reserved gap must cover.
    const measure = () => {
      const line = base * SUBTITLE_SIZE * SUBTITLE_LINE;
      setGoalLines(
        goal
          ? Math.min(
              3,
              Math.max(1, Math.round((element?.clientHeight ?? 0) / line)),
            )
          : 0,
      );
    };
    measure();
    if (!element) return;
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, [goal, paneWidth, base, mount, placed, goalElement]);
  const height = headingHeight(
    base,
    hasEyebrow,
    titleLines,
    goal ? goalLines : 0,
  );
  const exitDistance = titleExitDistance(base, eyebrow, titleLines);
  const anchored = !!placement && placement.bar === null;
  // The choreographed transitions draw in the title bar. Anchored in the
  // timeline, or in a short pane, the heading uses the layouts every
  // transition shares.
  const choreographed =
    choreoKind !== null && !!placement?.bar && !placement.short;
  // Before the heading settles, while it floats, and in a short pane, the
  // scroll position moves nothing; anchored, it moves only at one threshold.
  const step =
    !settled || floating || placement?.short
      ? Infinity
      : anchored
        ? exitDistance
        : null;
  // How the scroll position becomes progress. The scroll measures only as far
  // as that handoff reads it: its runway, or its latch point.
  const handoff = handoffFor(
    choreoKind ?? "current",
    base,
    exitDistance,
    scrollStyle,
  );
  const { fromBottom, limit, fade, measured, readNow } = useScrollState(
    filled ? mount!.scroller : null,
    choreographed
      ? handoff.drive === "direct"
        ? handoff.runway
        : handoff.latchAt
      : headingScrollLimit(exitDistance),
    step,
  );
  useLayoutEffect(() => {
    readScroll.current = readNow;
  });
  const titleBlock = base * TITLE_SIZE * TITLE_LINE * titleLines;
  // A floating heading never makes the move to the compact copy: it stays at
  // rest over the timeline, which scrolls beneath its shadow. A pane too short
  // to spare the room still compacts, so a phone with the keyboard up keeps a
  // readable timeline. A heading anchored in the timeline steps between its two
  // states at a threshold instead of tracking the scroll, and styles.css
  // animates that one move.
  const scrolled = settled ? fromBottom : 0;
  const anchoredAt = anchored ? anchoredStep(scrolled, exitDistance) : 0;
  // A short thread ends its handoff at the oldest reachable message. Once the
  // scroller is measured and settled without user scroll input, restart the
  // handoff from rest at the restored scroll position so a mid-scroll thread
  // draws minimized at once; keep the spring when the reader actually scrolled.
  const handoffReset =
    measured && settled && !userScrolled ? mount?.root : mount;
  const handoffProgress = useHandoff(
    {
      ...handoff,
      runway: Math.min(handoff.runway, limit),
      latchAt: Math.min(handoff.latchAt, limit),
    },
    scrolled,
    handoffReset,
    choreographed,
  );
  const progress = floating
    ? 0
    : choreographed
      ? limit <= 0
        ? 1
        : handoffProgress
      : placement?.short
        ? 1
        : anchored
          ? anchoredAt
          : headingScroll(scrolled, exitDistance, limit).progress;
  const collapsed = progress === 1;
  const scaleAnchored = anchored && !floating;
  const fadeMotion = headingFade(progress, !reduceMotion);
  const opacity = {
    expanded: fadeMotion.expanded.opacity,
    compact: fadeMotion.compact.opacity,
  };
  // A anchored title scales in place instead of handing off between two copies.
  const expandedOpacity = scaleAnchored ? 1 : opacity.expanded;
  const compactOpacity = scaleAnchored
    ? 0
    : anchored
      ? Math.max(0, opacity.compact * 2 - 1)
      : opacity.compact;
  const plateAnchoredHeight = anchoredHeight(
    base,
    eyebrow,
    scaleAnchored ? titleLines : 1,
  );
  // A anchored compact heading needs a solid plate; in the bar the full-size
  // plate can instead fade away without moving under the large heading. The
  // anchored plate changes in one step, which styles.css animates.
  const plateAt = (at: number) =>
    anchored ? height * (1 - at) + plateAnchoredHeight * at : height;
  const plateHeight = plateAt(progress);
  const plateOpacity = anchored ? 1 : headingBackdropOpacity(progress);
  // The padding that scrolling to an element keeps clear of the heading. It
  // follows the heading's resting states, never its in-between frames: the
  // scroller is a container, and a style write to it restyles and lays out the
  // whole message column, so a per-frame write costs tens of milliseconds and
  // drops the heading's frames while the timeline scrolls smoothly.
  const restingProgress = Number(collapsed);
  const scrollPadding = anchored
    ? plateAt(restingProgress)
    : height * (1 - restingProgress);
  const hasPlacement = placement !== null;
  const collapsedClearance = floating
    ? height
    : anchored
      ? plateAnchoredHeight
      : 0;
  const collapseDistance = floating
    ? Infinity
    : placement?.short
      ? 0
      : anchored
        ? exitDistance
        : limit;
  // Fade holds the expanded heading in place. Start the shadow under the goal
  // instead of leaving a separate solid band below it, without changing the
  // reserved heading height, scroll padding, or the other transition modes.
  const plateOverlap =
    !anchored && !floating ? Math.min(base * 1.5, plateHeight) : 0;
  const solidPlateHeight = plateHeight - plateOverlap;
  const fadeAnchor = solidPlateHeight;
  // Room the plate's own edge fades out over, kept inside the block's padding.
  const plateEdge = Math.min(anchoredEdge(base, collapsed), solidPlateHeight);
  useLayoutEffect(() => {
    if (!mount || !hasPlacement) return;
    syncMountLayout(
      mount,
      collapsed,
      hasPlacement,
      height,
      collapsedClearance,
      collapseDistance,
      choreographed,
      scrollPadding,
    );
  }, [
    mount,
    collapsed,
    choreographed,
    height,
    scrollPadding,
    hasPlacement,
    collapsedClearance,
    collapseDistance,
  ]);

  // The heading replaces BB's own thread title in the title bar. The title
  // stays hidden while the heading waits for the incoming thread's column and
  // transcript, so a switch draws the destination's title once, in its final
  // treatment, instead of BB's title and then the heading.
  const replacesTitle = !!(attached && context);
  useLayoutEffect(() => {
    if (!attached || !replacesTitle) return;
    const header = attached.scroller
      .closest("[data-split-pane-id]")
      ?.querySelector<HTMLElement>(":scope > header");
    header?.setAttribute("data-ws-hide-title", "");
    return () => header?.removeAttribute("data-ws-hide-title");
  }, [attached, replacesTitle]);

  if (!mount || !context || !placement || !measured) return null;

  if (choreoKind && choreographed && placement.bar) {
    return createPortal(
      <ChoreographedHeading
        kind={choreoKind}
        title={context.title}
        goal={context.goal}
        workstream={context.workstream}
        placement={{
          pane: { x: placement.pane.x, width: placement.pane.width },
          background: placement.background,
          paneTop: placement.pane.y - base * PAD_TOP,
          bar: placement.bar,
        }}
        base={base}
        eyebrow={eyebrow}
        narrow={narrow}
        titleLines={titleLines}
        goalLines={goal ? goalLines : 0}
        progress={progress}
        scrollDriven={handoff.drive === "direct"}
        reduced={reduceMotion}
        centered={centered}
        mount={mount}
        height={height}
        titleProbe={setTitleProbe}
        goalRef={setGoalElement}
      />,
      mount.overlay,
    );
  }

  const inBar = placement.bar !== null;
  const eyebrowBlock = eyebrow?.expandedBlock ?? 0;
  const barEyebrowBlock = eyebrow?.compactBlock ?? 0;
  const barBlock = compactBlock(base, eyebrow);
  const paneTop = placement.pane.y - base * PAD_TOP;
  const compactSpot = placement.bar
    ? {
        x: placement.bar.x,
        y: placement.bar.centerY - barBlock / 2,
        width: placement.bar.width,
      }
    : {
        x: placement.pane.x,
        y: paneTop + base * ANCHORED_PAD,
        width: placement.pane.width,
      };
  const workstream = (compact: boolean, width: number) => {
    if (!context.workstream || !eyebrow) return null;
    const scale = compact
      ? eyebrow.compactScale
      : scaleAnchored
        ? 1 + (eyebrow.compactScale - 1) * progress
        : 1;
    const y =
      !compact && scaleAnchored
        ? base * (ANCHORED_PAD - PAD_TOP) * progress
        : 0;
    return (
      <div
        className="ws-sticky-goal__workstream"
        style={
          {
            fontSize: eyebrow.size,
            maxWidth: width / scale,
            transform: `translateY(${y}px) scale(${scale})`,
            ...workstreamColorStyle(context.workstream.color),
          } as React.CSSProperties
        }
      >
        <WorkstreamIcon className="size-4 text-current" />
        <span>{context.workstream.name}</span>
      </div>
    );
  };

  // The fade uses a small retreat and rise within the two fixed layouts.
  const text = (
    <>
      <div
        className="ws-goal-overlay__clip"
        data-ws-heading="expanded"
        data-ws-anchored={anchored ? "" : undefined}
        style={{
          transform: `translate(${placement.pane.x}px, ${paneTop}px)`,
          width: placement.pane.width,
          height,
        }}
      >
        <div
          className="ws-goal-overlay__group"
          style={{
            transform: scaleAnchored
              ? `translateY(${base * PAD_TOP}px)`
              : `translateY(${base * PAD_TOP + fadeMotion.expanded.y}px) scale(${fadeMotion.expanded.scale})`,
            opacity: expandedOpacity,
            width: placement.pane.width,
          }}
        >
          {workstream(false, placement.pane.width)}
          <h2
            className="ws-sticky-goal__title"
            style={{
              fontSize: base * TITLE_SIZE,
              transform: scaleAnchored
                ? `translateY(${eyebrowBlock + (base * ANCHORED_PAD + barEyebrowBlock - base * PAD_TOP - eyebrowBlock) * progress}px) scale(${anchoredTitleScale(progress)})`
                : `translateY(${eyebrowBlock}px)`,
              transformOrigin: scaleAnchored ? "0 0" : undefined,
              ...(narrow && titleLines > 1
                ? {
                    display: "-webkit-box",
                    whiteSpace: "normal",
                    WebkitBoxOrient: "vertical",
                    WebkitLineClamp: 2,
                  }
                : null),
            }}
          >
            {context.title}
          </h2>
          {narrow && (
            <h2
              ref={setTitleProbe}
              aria-hidden
              className="ws-sticky-goal__title ws-sticky-goal__probe"
              style={{
                fontSize: base * TITLE_SIZE,
                width: placement.pane.width,
              }}
            >
              {context.title}
            </h2>
          )}
          {context.goal && (
            <div
              ref={setGoalElement}
              className="ws-sticky-goal__subtitle"
              style={{
                fontSize: base * SUBTITLE_SIZE,
                transform: `translateY(${eyebrowBlock + titleBlock}px)`,
                opacity: scaleAnchored ? 1 - progress : 1,
              }}
            >
              <MentionText text={context.goal} />
            </div>
          )}
        </div>
      </div>
      <div
        className="ws-goal-overlay__clip"
        data-ws-heading="compact"
        aria-hidden
        style={{
          transform: `translate(${compactSpot.x}px, ${compactSpot.y}px)`,
          width: compactSpot.width,
          height: Math.max(
            inBar ? Math.max(barBlock, paneTop - compactSpot.y) : barBlock,
            barBlock + FADE_COMPACT_RISE,
          ),
        }}
      >
        <div
          className="ws-goal-overlay__group"
          style={{
            transform: `translateY(${fadeMotion.compact.y}px) scale(${fadeMotion.compact.scale})`,
            opacity: compactOpacity,
            width: compactSpot.width,
          }}
        >
          {workstream(true, compactSpot.width)}
          <div
            className="ws-sticky-goal__title"
            style={{
              fontSize: base * TITLE_BAR_TITLE_SIZE,
              transform: `translateY(${barEyebrowBlock}px)`,
            }}
          >
            {context.title}
          </div>
        </div>
      </div>
    </>
  );

  return createPortal(
    <>
      <div
        className="ws-goal-background"
        data-ws-anchored={anchored ? "" : undefined}
        style={
          {
            transform: `translate(${placement.background.x}px, ${placement.background.y}px)`,
            width: placement.background.paintWidth,
            "--ws-plate-height": `${fadeAnchor}px`,
            "--ws-plate-fade-scale": anchored ? ANCHORED_FEATHER : 1,
            "--ws-fade-below-plate": fade && plateHeight > 0 ? plateOpacity : 0,
            "--ws-fade-below-bar": fade && inBar ? opacity.compact : 0,
          } as React.CSSProperties
        }
      >
        <div
          className="ws-sticky-goal"
          // A anchored band dissolves into the timeline over its own last em
          // instead of ending on a line across the row it covers; the stylesheet
          // builds that mask from these two lengths.
          data-ws-edge={anchored ? "" : undefined}
          style={
            {
              height,
              // Only the anchored mask reads these; elsewhere they would
              // restyle the subtree on every scrolled frame for nothing.
              ...(anchored
                ? {
                    "--ws-plate-draw": `${solidPlateHeight}px`,
                    "--ws-plate-edge": `${plateEdge}px`,
                  }
                : null),
            } as React.CSSProperties
          }
        >
          <div
            className="ws-sticky-goal__plate"
            style={{
              transform: `scaleY(${solidPlateHeight / height})`,
              opacity: plateOpacity,
            }}
          />
        </div>
      </div>
      {text}
    </>,
    mount.overlay,
  );
}
