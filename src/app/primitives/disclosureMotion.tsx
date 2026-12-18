/**
 * Shared disclosure and state-transition motion primitives for Workstreams.
 *
 * Uses Workstreams' established motion curve (`DISCLOSURE_EASE_IN_OUT` for
 * layout travel, `DISCLOSURE_EASE_OUT` for content resolve) with
 * height-proportional durations, live mid-flight retargeting on rapid clicks,
 * and linear opacity-only fallbacks under `prefers-reduced-motion: reduce`.
 * When WAAPI is unavailable (for example in jsdom tests or background tabs),
 * transitions settle synchronously.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";

/** Fast start with a long gentle settle, used for content fade-in. */
const DISCLOSURE_EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** Balanced ease-in-out curve for disclosure height travel. */
export const DISCLOSURE_EASE_IN_OUT = "cubic-bezier(0.32, 0.72, 0, 1)";

const REDUCED_MS = 120;

const clamp = (min: number, value: number, max: number) =>
  Math.max(min, Math.min(value, max));

export function disclosureOpenMs(deltaPx: number): number {
  return clamp(180, Math.round(150 + 0.35 * Math.abs(deltaPx)), 320);
}

export function disclosureCloseMs(deltaPx: number): number {
  return clamp(160, Math.round(130 + 0.3 * Math.abs(deltaPx)), 280);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function canAnimateDisclosures(): boolean {
  return (
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    typeof Element !== "undefined" &&
    typeof Element.prototype.animate === "function"
  );
}

/**
 * Fades in a collapsed summary preview as a disclosure closes or settles,
 * using a gentle `ease` ramp so text and badges never pop in abruptly.
 */
export function fadeInDisclosurePreview(
  element: HTMLElement | null,
  { delay = 0 }: { delay?: number } = {},
): Animation | null {
  if (!element || !canAnimateDisclosures()) return null;
  const calm = prefersReducedMotion();
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: calm ? REDUCED_MS : 190,
    delay: calm ? 0 : delay,
    easing: calm ? "linear" : "ease",
    fill: !calm && delay > 0 ? "backwards" : "none",
  });
}

function px(value: number): string {
  return `${value}px`;
}

function pixels(value: string): number {
  return Number.parseFloat(value) || 0;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref && typeof ref === "object") {
    (ref as RefObject<T | null>).current = value;
  }
}

function isNestedInteractiveClick(
  target: EventTarget | null,
  summary: HTMLElement,
): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(
    'summary, button, [role="button"], a[href], input, select, textarea',
  );
  return hit !== null && hit !== summary && summary.contains(hit);
}

function measureClosedDetailsHeight(
  details: HTMLDetailsElement,
  summary: HTMLElement,
): number {
  const detailsStyle = getComputedStyle(details);
  const summaryStyle = getComputedStyle(summary);
  return (
    summary.getBoundingClientRect().height +
    pixels(summaryStyle.marginTop) +
    pixels(summaryStyle.marginBottom) +
    pixels(detailsStyle.borderTopWidth) +
    pixels(detailsStyle.borderBottomWidth) +
    pixels(detailsStyle.paddingTop) +
    pixels(detailsStyle.paddingBottom)
  );
}

function detailsBodyChildren(
  details: HTMLDetailsElement,
  summary: HTMLElement,
): HTMLElement[] {
  const body: HTMLElement[] = [];
  for (const child of details.children) {
    if (child !== summary && child instanceof HTMLElement) {
      body.push(child);
    }
  }
  return body;
}

type AnimatedDetailsProps = Omit<
  ComponentPropsWithoutRef<"details">,
  "open"
> & {
  /** Initial open state for an uncontrolled `<details>`. */
  defaultOpen?: boolean;
  /** Controlled open state; pair with `onOpenChange`. */
  open?: boolean;
  /** Called when the user clicks `<summary>` on a controlled `<AnimatedDetails>`. */
  onOpenChange?: (open: boolean) => void;
};

/**
 * Native `<details>` with smooth, interruptible height and opacity transitions
 * on both `<summary>` clicks and controlled `open` changes (such as Expand all
 * / Collapse all). Preserves exact `<details>` DOM structure and synchronous
 * fallback when animations are unavailable.
 */
export const AnimatedDetails = forwardRef<
  HTMLDetailsElement,
  AnimatedDetailsProps
>(function AnimatedDetails(
  { defaultOpen, open, onOpenChange, onClick, onToggle, children, ...rest },
  forwardedRef,
) {
  const isControlled = open !== undefined && onOpenChange !== undefined;
  const innerRef = useRef<HTMLDetailsElement | null>(null);
  const [closingProp, setClosingProp] = useState(false);
  const [prevControlledOpen, setPrevControlledOpen] = useState(open);

  if (isControlled && prevControlledOpen !== open) {
    setPrevControlledOpen(open);
    if (open) {
      setClosingProp(false);
    } else if (prevControlledOpen === true && canAnimateDisclosures()) {
      setClosingProp(true);
    } else {
      setClosingProp(false);
    }
  }

  const runningRef = useRef<{
    kind: "open" | "close";
    animations: Animation[];
    calm?: boolean;
  } | null>(null);

  const cancelRunning = useCallback(() => {
    const running = runningRef.current;
    if (!running) return;
    runningRef.current = null;
    for (const animation of running.animations) {
      animation.onfinish = null;
      animation.cancel();
    }
  }, []);

  const finishClose = useCallback(
    (details: HTMLDetailsElement, calm: boolean) => {
      details.removeAttribute("data-ws-closing");
      cancelRunning();
      const summary = details.querySelector<HTMLElement>(":scope > summary");
      if (!summary) return;
      // Fade summary previews restored on close so they settle gently into
      // the exact space reserved for them.
      for (const preview of summary.querySelectorAll<HTMLElement>(
        ".ws-finding-glance, .ws-finding-flag",
      )) {
        preview.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: calm ? REDUCED_MS : 140,
          easing: calm ? "linear" : DISCLOSURE_EASE_OUT,
        });
      }
    },
    [cancelRunning],
  );

  useEffect(() => cancelRunning, [cancelRunning]);

  const animateOpen = useCallback(
    (
      details: HTMLDetailsElement,
      fromHeight: number,
      bodyStartOpacities?: Map<HTMLElement, number>,
    ) => {
      const summary = details.querySelector<HTMLElement>(":scope > summary");
      if (!summary) return;
      const body = detailsBodyChildren(details, summary);
      const toHeight = details.getBoundingClientRect().height;
      const delta = Math.abs(toHeight - fromHeight);
      const calm = prefersReducedMotion();
      const animations: Animation[] = [];

      if (calm) {
        for (const child of body) {
          const startOpacity = bodyStartOpacities?.get(child) ?? 0;
          animations.push(
            child.animate([{ opacity: startOpacity }, { opacity: 1 }], {
              duration: REDUCED_MS,
              easing: "linear",
            }),
          );
        }
      } else if (delta >= 1) {
        const duration = disclosureOpenMs(delta);
        animations.push(
          details.animate(
            [
              { height: px(fromHeight), overflow: "clip" },
              { height: px(toHeight), overflow: "clip" },
            ],
            { duration, easing: DISCLOSURE_EASE_IN_OUT },
          ),
        );
        for (const child of body) {
          const startOpacity = bodyStartOpacities?.get(child) ?? 0;
          animations.push(
            child.animate([{ opacity: startOpacity }, { opacity: 1 }], {
              duration: Math.min(200, duration),
              delay: startOpacity === 0 ? 35 : 0,
              easing: DISCLOSURE_EASE_OUT,
              fill: startOpacity === 0 ? "backwards" : "none",
            }),
          );
        }
      }

      if (animations.length === 0) return;
      const token = { kind: "open" as const, animations };
      runningRef.current = token;
      animations[0]!.onfinish = () => {
        if (runningRef.current !== token) return;
        runningRef.current = null;
      };
    },
    [],
  );

  const animateClose = useCallback(
    (
      details: HTMLDetailsElement,
      onComplete: () => void,
      { deferCleanup = false }: { deferCleanup?: boolean } = {},
    ) => {
      const summary = details.querySelector<HTMLElement>(":scope > summary");
      if (!summary) {
        onComplete();
        return;
      }
      const body = detailsBodyChildren(details, summary);
      const bodyOpacities = body.map((child) =>
        Number(getComputedStyle(child).opacity || "1"),
      );
      const fromHeight = details.getBoundingClientRect().height;
      cancelRunning();
      // Measure closed height with summary previews (such as `.ws-finding-glance`)
      // temporarily restored, then keep them hidden during the shrink so the open
      // body never shifts downward at t=0.
      details.setAttribute("data-ws-measure-closed", "");
      const toHeight = measureClosedDetailsHeight(details, summary);
      details.removeAttribute("data-ws-measure-closed");
      details.setAttribute("data-ws-closing", "");
      const delta = Math.abs(fromHeight - toHeight);
      const calm = prefersReducedMotion();
      const animations: Animation[] = [];

      if (calm) {
        for (let i = 0; i < body.length; i += 1) {
          animations.push(
            body[i]!.animate([{ opacity: bodyOpacities[i]! }, { opacity: 0 }], {
              duration: REDUCED_MS,
              easing: "linear",
              fill: "forwards",
            }),
          );
        }
      } else if (delta >= 1) {
        const duration = disclosureCloseMs(delta);
        animations.push(
          details.animate(
            [
              { height: px(fromHeight), overflow: "clip" },
              { height: px(toHeight), overflow: "clip" },
            ],
            { duration, easing: DISCLOSURE_EASE_IN_OUT, fill: "forwards" },
          ),
        );
        for (let i = 0; i < body.length; i += 1) {
          animations.push(
            body[i]!.animate([{ opacity: bodyOpacities[i]! }, { opacity: 0 }], {
              duration: Math.max(100, Math.round(duration * 0.7)),
              easing: "linear",
              fill: "forwards",
            }),
          );
        }
      }

      if (animations.length === 0) {
        details.removeAttribute("data-ws-closing");
        onComplete();
        return;
      }

      const token = { kind: "close" as const, animations, calm };
      runningRef.current = token;
      animations[0]!.onfinish = () => {
        if (runningRef.current !== token) return;
        onComplete();
        // When `onComplete` updates React state (controlled mode), defer
        // cancelling the `fill: "forwards"` animations until React commits
        // `open={false}` to the DOM so the full open height never flashes for
        // a paint frame before the attribute is removed.
        if (!deferCleanup) {
          finishClose(details, calm);
        }
      };
    },
    [cancelRunning, finishClose],
  );

  // Animate controlled `open` changes (both summary clicks and Expand/Collapse all).
  const committedOpenRef = useRef(open);
  useLayoutEffect(() => {
    const details = innerRef.current;
    const prev = committedOpenRef.current;
    committedOpenRef.current = open;
    if (!isControlled || !details) return;

    if (!open && !closingProp) {
      if (runningRef.current?.kind === "close") {
        finishClose(details, runningRef.current.calm ?? prefersReducedMotion());
      } else {
        details.removeAttribute("data-ws-closing");
        cancelRunning();
      }
      return;
    }

    if (prev === open || !canAnimateDisclosures()) return;

    const summary = details.querySelector<HTMLElement>(":scope > summary");
    if (!summary) return;

    if (open) {
      const wasClosing =
        runningRef.current?.kind === "close" &&
        runningRef.current.animations[0]?.playState === "running";
      const fromHeight = wasClosing
        ? details.getBoundingClientRect().height
        : measureClosedDetailsHeight(details, summary);
      const bodyStartOpacities = new Map<HTMLElement, number>();
      if (wasClosing) {
        for (const child of detailsBodyChildren(details, summary)) {
          bodyStartOpacities.set(
            child,
            Number(getComputedStyle(child).opacity || "0"),
          );
        }
      }
      details.removeAttribute("data-ws-closing");
      cancelRunning();
      animateOpen(details, fromHeight, bodyStartOpacities);
    } else if (closingProp) {
      animateClose(
        details,
        () => {
          setClosingProp(false);
        },
        { deferCleanup: true },
      );
    }
  }, [
    animateClose,
    animateOpen,
    cancelRunning,
    closingProp,
    finishClose,
    isControlled,
    open,
  ]);

  const handleClick = (event: MouseEvent<HTMLDetailsElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;

    const details = innerRef.current;
    if (!details) return;
    const summary = details.querySelector<HTMLElement>(":scope > summary");
    if (!summary || !summary.contains(event.target as Node)) return;
    if (isNestedInteractiveClick(event.target, summary)) return;

    if (isControlled) {
      event.preventDefault();
      onOpenChange(!open);
      return;
    }

    if (!canAnimateDisclosures()) return;

    event.preventDefault();

    const isMidClose =
      (runningRef.current?.kind === "close" &&
        runningRef.current.animations[0]?.playState === "running") ||
      details.hasAttribute("data-ws-closing");

    if (!details.open || isMidClose) {
      const fromHeight = details.getBoundingClientRect().height;
      const bodyStartOpacities = new Map<HTMLElement, number>();
      if (isMidClose) {
        for (const child of detailsBodyChildren(details, summary)) {
          bodyStartOpacities.set(
            child,
            Number(getComputedStyle(child).opacity || "0"),
          );
        }
      }
      details.removeAttribute("data-ws-closing");
      cancelRunning();
      details.open = true;
      animateOpen(details, fromHeight, bodyStartOpacities);
      return;
    }

    animateClose(details, () => {
      details.open = false;
    });
  };

  const setRefs = useCallback(
    (node: HTMLDetailsElement | null) => {
      innerRef.current = node;
      assignRef(forwardedRef, node);
    },
    [forwardedRef],
  );

  const renderedOpen = isControlled
    ? open || closingProp
    : defaultOpen || undefined;

  return (
    // Intercepts <summary> activation clicks; keyboard Enter/Space synthesizes click on <summary>.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <details
      ref={setRefs}
      open={renderedOpen}
      onClick={handleClick}
      onToggle={onToggle}
      {...rest}
    >
      {children}
    </details>
  );
});

export type AnimatedCollapseProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "children"
> & {
  open: boolean;
  children: ReactNode;
  /** Optional target height (px) when closing so sibling UI can settle without a layout jump. */
  getCloseHeight?: () => number;
  /** When true, applies `marginTop: -targetHeight` during close so a taller sibling header can reveal in place without shifting the collapsing body downward. */
  overlapCloseTarget?: boolean;
  /** Optional starting height (px) when opening after sibling UI shrinks. */
  getOpenFromHeight?: () => number;
  /** Called synchronously before paint when a close animation starts. */
  onCloseStart?: (info: {
    duration: number;
    targetHeight: number;
    calm: boolean;
  }) => void;
  /** Called in the same batch as unmounting when a close animation finishes. */
  onCloseComplete?: () => void;
  /** Called whenever presence changes (open or animating closed vs. unmounted). */
  onPresenceChange?: (present: boolean) => void;
};

/**
 * Smoothly expands and collapses a conditionally rendered disclosure panel.
 * Closed panels remain unmounted (preserving lazy RPC queries); when closing
 * in an animation-capable browser, children stay mounted and `inert` until the
 * exit animation finishes.
 */
export function AnimatedCollapse({
  open,
  className,
  children,
  getCloseHeight,
  overlapCloseTarget = false,
  getOpenFromHeight,
  onCloseStart,
  onCloseComplete,
  onPresenceChange,
  ...rest
}: AnimatedCollapseProps) {
  const [present, setPresent] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setPresent(true);
    } else if (!canAnimateDisclosures()) {
      setPresent(false);
    }
  }

  const containerRef = useRef<HTMLDivElement | null>(null);
  const runningRef = useRef<{
    kind: "open" | "close";
    animations: Animation[];
  } | null>(null);
  const committedOpenRef = useRef(open);
  const callbacksRef = useRef({
    getCloseHeight,
    getOpenFromHeight,
    onCloseStart,
    onCloseComplete,
    onPresenceChange,
  });
  useLayoutEffect(() => {
    callbacksRef.current = {
      getCloseHeight,
      getOpenFromHeight,
      onCloseStart,
      onCloseComplete,
      onPresenceChange,
    };
  });

  useLayoutEffect(() => {
    callbacksRef.current.onPresenceChange?.(present);
  }, [present]);

  const cancelRunning = useCallback(() => {
    const running = runningRef.current;
    if (!running) return;
    runningRef.current = null;
    for (const animation of running.animations) {
      animation.onfinish = null;
      animation.cancel();
    }
  }, []);

  useEffect(() => cancelRunning, [cancelRunning]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    const prev = committedOpenRef.current;
    committedOpenRef.current = open;
    if (!present) {
      cancelRunning();
      return;
    }
    if (!el || prev === open || !canAnimateDisclosures()) return;

    const calm = prefersReducedMotion();

    if (open) {
      const wasClosing =
        runningRef.current?.kind === "close" &&
        runningRef.current.animations[0]?.playState === "running";
      const fromHeight = wasClosing
        ? el.getBoundingClientRect().height
        : (callbacksRef.current.getOpenFromHeight?.() ?? 0);
      const fromOpacity = wasClosing
        ? Number(getComputedStyle(el).opacity || "0")
        : 0;
      cancelRunning();
      const toHeight = el.getBoundingClientRect().height;
      const delta = Math.abs(toHeight - fromHeight);
      const animations: Animation[] = [];

      if (calm) {
        animations.push(
          el.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
            duration: REDUCED_MS,
            easing: "linear",
          }),
        );
      } else if (delta >= 1) {
        const duration = disclosureOpenMs(delta);
        animations.push(
          el.animate(
            [
              { height: px(fromHeight), overflow: "clip" },
              { height: px(toHeight), overflow: "clip" },
            ],
            { duration, easing: DISCLOSURE_EASE_IN_OUT },
          ),
        );
        animations.push(
          el.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
            duration: Math.min(180, duration),
            delay: fromOpacity === 0 ? 35 : 0,
            easing: DISCLOSURE_EASE_OUT,
            fill: fromOpacity === 0 ? "backwards" : "none",
          }),
        );
      } else {
        animations.push(
          el.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
            duration: 140,
            easing: DISCLOSURE_EASE_OUT,
          }),
        );
      }

      const token = { kind: "open" as const, animations };
      runningRef.current = token;
      animations[0]!.onfinish = () => {
        if (runningRef.current !== token) return;
        runningRef.current = null;
      };
    } else if (present) {
      const fromHeight = el.getBoundingClientRect().height;
      const fromOpacity = Number(getComputedStyle(el).opacity || "1");
      const toHeight = callbacksRef.current.getCloseHeight?.() ?? 0;
      const delta = Math.abs(fromHeight - toHeight);
      cancelRunning();
      const animations: Animation[] = [];

      let closeDuration: number;
      if (calm || delta < 1) {
        closeDuration = REDUCED_MS;
        animations.push(
          el.animate([{ opacity: fromOpacity }, { opacity: 0 }], {
            duration: REDUCED_MS,
            easing: "linear",
            fill: "forwards",
          }),
        );
      } else {
        closeDuration = disclosureCloseMs(delta);
        const overlapMargin =
          overlapCloseTarget && toHeight > 0
            ? { marginTop: px(-toHeight) }
            : {};
        animations.push(
          el.animate(
            [
              {
                height: px(fromHeight),
                ...overlapMargin,
                overflow: "clip",
              },
              {
                height: px(toHeight),
                ...overlapMargin,
                overflow: "clip",
              },
            ],
            {
              duration: closeDuration,
              easing: DISCLOSURE_EASE_IN_OUT,
              fill: "forwards",
            },
          ),
        );
        animations.push(
          el.animate([{ opacity: fromOpacity }, { opacity: 0 }], {
            duration: Math.max(100, Math.round(closeDuration * 0.7)),
            easing: "linear",
            fill: "forwards",
          }),
        );
      }

      callbacksRef.current.onCloseStart?.({
        duration: closeDuration,
        targetHeight: toHeight,
        calm,
      });

      const token = { kind: "close" as const, animations };
      runningRef.current = token;
      animations[0]!.onfinish = () => {
        if (runningRef.current !== token) return;
        // Keep the `fill: "forwards"` animations holding `height: toHeight` and
        // `opacity: 0` until React commits `present = false` and unmounts the
        // container (or reopens it); cancelling them beforehand restores full
        // height for a paint frame before the unmount lands.
        callbacksRef.current.onCloseComplete?.();
        setPresent(false);
      };
    }
  }, [cancelRunning, open, overlapCloseTarget, present]);

  if (!present) return null;

  const closing = !open;

  return (
    <div
      ref={containerRef}
      inert={closing || undefined}
      aria-hidden={closing || undefined}
      className={cn("flow-root", className)}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * Smoothly animates height transitions for a mounted container whose content
 * changes size across discrete states (for example peek vs. full code,
 * loading vs. loaded diff, or switching between appendix tabs).
 */
export function AnimatedHeight({
  watchKey,
  className,
  children,
}: {
  watchKey: string | number | boolean;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastHeightRef = useRef<number | null>(null);
  const prevKeyRef = useRef(watchKey);
  const animationRef = useRef<Animation | null>(null);

  const cancelRunning = useCallback(() => {
    const running = animationRef.current;
    if (!running) return;
    animationRef.current = null;
    running.onfinish = null;
    running.cancel();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      if (animationRef.current !== null) return;
      lastHeightRef.current = el.getBoundingClientRect().height;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelRunning();
    };
  }, [cancelRunning]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (lastHeightRef.current === null) {
      lastHeightRef.current = el.getBoundingClientRect().height;
      prevKeyRef.current = watchKey;
      return;
    }
    if (prevKeyRef.current === watchKey) return;
    prevKeyRef.current = watchKey;

    if (!canAnimateDisclosures()) {
      lastHeightRef.current = el.getBoundingClientRect().height;
      return;
    }

    const isRunning =
      animationRef.current !== null &&
      animationRef.current.playState === "running";
    const fromHeight = isRunning
      ? el.getBoundingClientRect().height
      : lastHeightRef.current;
    cancelRunning();
    const toHeight = el.getBoundingClientRect().height;
    const delta = Math.abs(toHeight - fromHeight);
    lastHeightRef.current = toHeight;

    if (delta < 1) return;
    if (prefersReducedMotion()) {
      const fade = el.animate([{ opacity: 0.72 }, { opacity: 1 }], {
        duration: REDUCED_MS,
        easing: "linear",
      });
      animationRef.current = fade;
      fade.onfinish = () => {
        if (animationRef.current === fade) animationRef.current = null;
      };
      return;
    }

    const duration =
      toHeight >= fromHeight
        ? disclosureOpenMs(delta)
        : disclosureCloseMs(delta);
    const anim = el.animate(
      [
        { height: px(fromHeight), overflow: "clip" },
        { height: px(toHeight), overflow: "clip" },
      ],
      { duration, easing: DISCLOSURE_EASE_IN_OUT },
    );
    animationRef.current = anim;
    anim.onfinish = () => {
      if (animationRef.current === anim) {
        animationRef.current = null;
        lastHeightRef.current = el.getBoundingClientRect().height;
      }
    };
  }, [cancelRunning, watchKey]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}

/**
 * Smoothly expands and collapses a `line-clamp-*` text block. Keeps the clamp
 * class removed while shrinking so clipped lines slide under the closing edge
 * instead of disappearing on frame 1, then restores the clamp class once the
 * close animation finishes. Supports mid-flight reversal, reduced-motion fade,
 * and synchronous fallback when WAAPI is unavailable.
 */
export function AnimatedClamp({
  expanded,
  clampClassName,
  enabled = true,
  as = "div",
  className,
  contentClassName,
  clipDataAttr,
  contentDataAttr,
  resetKey,
  onOverflowChange,
  children,
}: {
  expanded: boolean;
  /** Tailwind clamp utility applied while collapsed (e.g. `"line-clamp-3"`). */
  clampClassName: string;
  /** When false, never clamps or animates (for example when text fits without clamping). */
  enabled?: boolean;
  /** Render `"span"` when nested inside a `<button>` to keep valid phrasing HTML. */
  as?: "div" | "span";
  className?: string;
  contentClassName?: string;
  /** Optional boolean data attribute stamped on the outer clip element. */
  clipDataAttr?: string;
  /** Optional boolean data attribute stamped on the inner clamped element. */
  contentDataAttr?: string;
  /** Changes when the underlying text changes so collapsed height re-measures cleanly. */
  resetKey?: string | number;
  /** Called with whether the collapsed content overflows (`scrollHeight > clientHeight + 1`). */
  onOverflowChange?: (overflows: boolean) => void;
  children: ReactNode;
}) {
  const [clamped, setClamped] = useState(!expanded);
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);

  const clipRef = useRef<HTMLElement | null>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const collapsedHeightRef = useRef<number | null>(null);
  const prevCommittedExpandedRef = useRef(expanded);
  const animRef = useRef<{
    kind: "open" | "close";
    animation: Animation;
  } | null>(null);
  const onOverflowChangeRef = useRef(onOverflowChange);

  useLayoutEffect(() => {
    onOverflowChangeRef.current = onOverflowChange;
  });

  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setPrevExpanded(expanded);
    setClamped(!expanded);
  } else if (prevExpanded !== expanded) {
    setPrevExpanded(expanded);
    if (expanded) {
      setClamped(false);
    } else if (!enabled || !canAnimateDisclosures() || prefersReducedMotion()) {
      setClamped(true);
    }
  }

  const cancelRunning = useCallback(() => {
    const running = animRef.current;
    if (!running) return;
    animRef.current = null;
    running.animation.onfinish = null;
    running.animation.cancel();
  }, []);

  useEffect(() => cancelRunning, [cancelRunning]);

  useLayoutEffect(() => {
    collapsedHeightRef.current = null;
    cancelRunning();
  }, [cancelRunning, resetKey]);

  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node || !clamped || !enabled) return;
    const measure = () => {
      if (!node.isConnected) return;
      const overflows = node.scrollHeight - node.clientHeight > 1;
      onOverflowChangeRef.current?.(overflows);
      if (overflows || !onOverflowChangeRef.current) {
        const height = node.getBoundingClientRect().height;
        if (height > 0) collapsedHeightRef.current = height;
      }
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [clamped, enabled, resetKey]);

  useLayoutEffect(() => {
    const clipEl = clipRef.current;
    const prev = prevCommittedExpandedRef.current;
    prevCommittedExpandedRef.current = expanded;

    // Once React commits `clamped = true` after a close animation finishes,
    // cancel the `fill: "forwards"` height lock cleanly so height returns to auto.
    if (!expanded && clamped && animRef.current?.kind === "close") {
      cancelRunning();
      return;
    }

    if (!clipEl || !enabled || prev === expanded || !canAnimateDisclosures()) {
      return;
    }

    const calm = prefersReducedMotion();

    if (expanded) {
      const wasClosing = animRef.current?.kind === "close";
      const fromHeight = wasClosing
        ? clipEl.getBoundingClientRect().height
        : (collapsedHeightRef.current ?? clipEl.getBoundingClientRect().height);
      cancelRunning();
      const toHeight = clipEl.getBoundingClientRect().height;
      const delta = Math.abs(toHeight - fromHeight);
      if (delta < 1) return;

      const animation = calm
        ? clipEl.animate([{ opacity: 0.72 }, { opacity: 1 }], {
            duration: REDUCED_MS,
            easing: "linear",
          })
        : clipEl.animate(
            [
              { height: px(fromHeight), overflow: "clip" },
              { height: px(toHeight), overflow: "clip" },
            ],
            {
              duration: disclosureOpenMs(delta),
              easing: DISCLOSURE_EASE_IN_OUT,
            },
          );
      const token = { kind: "open" as const, animation };
      animRef.current = token;
      animation.onfinish = () => {
        if (animRef.current === token) animRef.current = null;
      };
      return;
    }

    if (clamped) {
      cancelRunning();
      if (calm) {
        const animation = clipEl.animate([{ opacity: 0.72 }, { opacity: 1 }], {
          duration: REDUCED_MS,
          easing: "linear",
        });
        const token = { kind: "close" as const, animation };
        animRef.current = token;
        animation.onfinish = () => {
          if (animRef.current === token) animRef.current = null;
        };
      }
      return;
    }

    const fromHeight = clipEl.getBoundingClientRect().height;
    const toHeight = Math.min(
      collapsedHeightRef.current ?? fromHeight,
      fromHeight,
    );
    const delta = Math.abs(fromHeight - toHeight);
    cancelRunning();
    if (delta < 1 || calm) {
      queueMicrotask(() => setClamped(true));
      return;
    }

    const animation = clipEl.animate(
      [
        { height: px(fromHeight), overflow: "clip" },
        { height: px(toHeight), overflow: "clip" },
      ],
      {
        duration: disclosureCloseMs(delta),
        easing: DISCLOSURE_EASE_IN_OUT,
        fill: "forwards",
      },
    );
    const token = { kind: "close" as const, animation };
    animRef.current = token;
    animation.onfinish = () => {
      if (animRef.current !== token) return;
      setClamped(true);
    };
  }, [cancelRunning, clamped, enabled, expanded]);

  const clipAttrs = clipDataAttr ? { [clipDataAttr]: "" } : undefined;
  const contentAttrs = contentDataAttr ? { [contentDataAttr]: "" } : undefined;
  const applyClamp = enabled && clamped;

  if (as === "span") {
    return (
      <span
        ref={(el) => {
          clipRef.current = el;
        }}
        {...clipAttrs}
        className={cn("block", className)}
      >
        <span
          ref={(el) => {
            textRef.current = el;
          }}
          {...contentAttrs}
          className={cn(
            "block",
            contentClassName,
            applyClamp && clampClassName,
          )}
        >
          {children}
        </span>
      </span>
    );
  }

  return (
    <div
      ref={(el) => {
        clipRef.current = el;
      }}
      {...clipAttrs}
      className={cn("min-w-0", className)}
    >
      <div
        ref={(el) => {
          textRef.current = el;
        }}
        {...contentAttrs}
        className={cn(contentClassName, applyClamp && clampClassName)}
      >
        {children}
      </div>
    </div>
  );
}
