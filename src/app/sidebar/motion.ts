/**
 * Unified critically-damped spring motion for the sidebar and phone Home.
 *
 * One shared `SpringScheduler` drives every animation in a single
 * `requestAnimationFrame` loop:
 * - `useSpringList` (and its Up Next alias `useSlotList`) animates slot
 *   heights, reorder travel, cross-over clip paths, and content fades.
 * - `useSpringCollapse` (and its fold alias `useFold`) animates collapsible
 *   folds, bands, and presence blocks from live content height, closing any
 *   associated flex gap in lockstep and re-targeting live if inner contents
 *   change size mid-flight.
 * - `useSpringMarginTop` animates a workstream group's own `margin-top` gap
 *   when the group above folds or unfolds, without mutating sibling DOM.
 * - `useSpringFlip` glides top-level sections when focus changes reorder them.
 * - `ScrollSpring` glides `scrollTop` to bring an opened thread row into view.
 *
 * Every spring preserves position and velocity on mid-flight interrupts and
 * clears its inline styles on settle so CSS owns layout at rest. Motion is
 * skipped cleanly under `prefers-reduced-motion` and where Web Animations are
 * unavailable (jsdom/tests).
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

/** Nominal settle window for a fold or presence transition, in milliseconds. */
export const ENTER_MS = 260;

/**
 * Up Next's motion parameters (see `useSpringList` / `useSlotList`). Every
 * slot height and travel runs on one critically damped spring at mass 1:
 * stiffness (2π/response)² and damping coefficient 4π·damping/response.
 * Travel time therefore does not depend on distance, and a change that lands
 * mid-flight keeps each value's velocity. Contents fade on {@link easeOut}.
 */
export const UP_NEXT_MOTION = {
  responseMs: 340,
  damping: 1,
  /** An entering row's contents fade in over this, starting after the delay. */
  enterMs: 180,
  enterDelayMs: 70,
  /** A leaving row's contents fade out over this while its slot closes. */
  leaveMs: 120,
  /** A burst of row changes redraws once, this long after its last change. */
  burstMs: 120,
  /**
   * After the open thread changes, a rearrangement that only removes or
   * reorders rows waits this long without a further change, so rows do not
   * move as the user switches threads. Rows arriving are not delayed.
   */
  settleMs: 1500,
  /** How long after a selection change `settleMs` applies. */
  settleWindowMs: 2000,
  /** Rearrangement waits until the pointer has been still this long. */
  pointerIdleMs: 500,
} as const;

/** Critically-damped spring presets for folds, gaps, focus glides, and reveals. */
export const SIDEBAR_SPRING = {
  collapseResponseMs: 240,
  collapseEnterFadeMs: 180,
  collapseLeaveFadeMs: 140,
  flipResponseMs: 280,
  flipFadeDelayMs: 90,
  flipFadeMs: 200,
  scrollResponseMs: 240,
  damping: 1,
} as const;

/** Whether motion runs here and now: it needs Web Animations and is off under reduced motion. */
function canAnimate(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof Element === "undefined" || !("animate" in Element.prototype))
    return false;
  return !(
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** A CSS cubic Bézier timing function, solved for x by bisection. */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const bx = (u: number) =>
    3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3;
  const by = (u: number) =>
    3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let u = t;
    for (let i = 0; i < 40; i++) {
      u = (lo + hi) / 2;
      if (bx(u) < t) lo = u;
      else hi = u;
    }
    return by(u);
  };
}
const easeOut = cubicBezier(0.23, 1, 0.32, 1);

/** One sprung number, in pixels. */
export type Spring = { value: number; velocity: number; target: number };

const springMoving = (spring: Spring) =>
  spring.value !== spring.target || spring.velocity !== 0;

/**
 * Advances `spring` by `ms` in 1ms steps of semi-implicit Euler, snapping it
 * to its target once it is within `epsilon` pixels and nearly still. Returns
 * whether it is still moving.
 */
export function stepSpring(
  spring: Spring,
  ms: number,
  epsilon: number,
  responseMs: number = UP_NEXT_MOTION.responseMs,
  damping: number = UP_NEXT_MOTION.damping,
) {
  const responseS = responseMs / 1000;
  const stiffness = ((2 * Math.PI) / responseS) ** 2;
  const dampingCoeff = (4 * Math.PI * damping) / responseS;
  for (let left = ms; left > 0 && springMoving(spring); left -= 1) {
    const h = Math.min(1, left) / 1000;
    spring.velocity +=
      (-stiffness * (spring.value - spring.target) -
        dampingCoeff * spring.velocity) *
      h;
    spring.value += spring.velocity * h;
    if (
      Math.abs(spring.value - spring.target) < epsilon &&
      Math.abs(spring.velocity) < epsilon * 20
    ) {
      spring.value = spring.target;
      spring.velocity = 0;
    }
  }
  return springMoving(spring);
}

/** One active animated task driven by {@link SpringScheduler}. */
export type SpringTask = {
  /** Advances and draws at `now`. Returns true while still animating. */
  step(now: number): boolean;
};

/**
 * One shared `requestAnimationFrame` driver for every sidebar spring so folds,
 * list slots, margin gaps, and focus glides advance on the same frame clock
 * and stop immediately when everything is at rest.
 */
export class SpringScheduler {
  private readonly tasks = new Set<SpringTask>();
  private frame: number | null = null;
  /** The `requestAnimationFrame` function that owns `this.frame`. */
  private scheduledWith: typeof requestAnimationFrame | null = null;

  /** Registers `task` and ensures the shared frame loop is running. */
  add(task: SpringTask) {
    this.tasks.add(task);
    this.schedule();
  }

  /** Stops driving `task` and cancels the loop when no tasks remain. */
  remove(task: SpringTask) {
    this.tasks.delete(task);
    if (this.tasks.size === 0 && this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
      this.scheduledWith = null;
    }
  }

  /** Number of currently active tasks (used by tests and diagnostics). */
  get activeCount() {
    return this.tasks.size;
  }

  private schedule() {
    if (this.tasks.size === 0) return;
    if (this.frame !== null && this.scheduledWith === requestAnimationFrame)
      return;
    this.scheduledWith = requestAnimationFrame;
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (time: number) => {
    // Ignore stale callbacks from a prior clock (e.g. after swapping to fake rAF).
    if (this.scheduledWith !== requestAnimationFrame) return;
    this.frame = null;
    this.scheduledWith = null;
    // Snapshot so a task settling and adding/removing tasks is safe.
    for (const task of [...this.tasks]) {
      if (!this.tasks.has(task)) continue;
      if (!task.step(time)) this.tasks.delete(task);
    }
    this.schedule();
  };
}

/** Shared sidebar spring scheduler instance. */
export const springScheduler = new SpringScheduler();

/** An opacity fade on {@link easeOut}, in document time. */
type Fade = {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly duration: number;
};

function fadeAt(fade: Fade, now: number): number {
  const progress = (now - fade.start) / fade.duration;
  if (progress <= 0) return fade.from;
  if (progress >= 1) return fade.to;
  return fade.from + (fade.to - fade.from) * easeOut(progress);
}

function fadeActive(fade: Fade | null, now: number): boolean {
  return fade !== null && now < fade.start + fade.duration;
}

/** Measures an element's intrinsic vertical content height without forcing a flash. */
function measureCollapseNatural(el: HTMLElement): number {
  const child = el.firstElementChild as HTMLElement | null;
  if (child) {
    const rectHeight = child.getBoundingClientRect().height;
    if (rectHeight > 0) {
      const style =
        typeof getComputedStyle === "function" ? getComputedStyle(child) : null;
      const mt = style ? Number.parseFloat(style.marginTop) || 0 : 0;
      const mb = style ? Number.parseFloat(style.marginBottom) || 0 : 0;
      return rectHeight + mt + mb;
    }
  }
  const prevHeight = el.style.height;
  el.style.height = "";
  const rect = el.getBoundingClientRect().height;
  const natural = rect > 0 ? rect : el.scrollHeight;
  el.style.height = prevHeight;
  return natural;
}

// ============================================================================
// SpringList / SlotSprings (Up Next, Pinned rows, Recents rows, Home Up Next)
// ============================================================================

type Slot = {
  /** The contents' own height, measured without the slot's inline height. */
  natural: number;
  /** The space the slot takes in layout. */
  height: Spring;
  /** Travel from the slot's layout position to where the row is drawn. */
  offset: Spring;
  /** The contents' fade; none means fully shown. */
  fade: Fade | null;
  leaving: boolean;
  /** A leaving slot that has closed, reported once and waiting to unmount. */
  closed: boolean;
  /** Whether the slot's element carries inline motion styles. */
  styled: boolean;
};

/** One commit's decisions about a slot list (see `SlotSprings.commit`). */
type SlotCommit = {
  readonly entries: readonly { key: string; leaving: boolean }[];
  /** The first commit: everything appears at rest. */
  readonly first: boolean;
  /** Entering rows that open without fading, rising from under Show more. */
  readonly rise: ReadonlySet<string>;
  /** Leaving rows that close without fading, sinking under Show more. */
  readonly sink: ReadonlySet<string>;
};

/**
 * The z-index a slot draws at: a row moving up passes over the rows moving
 * down, and both pass over the rows at rest. Slots at the same level draw in
 * list order.
 */
function stackLevel(offset: number) {
  return Math.abs(offset) <= 0.05 ? 1 : offset > 0 ? 3 : 2;
}

/**
 * A `clip-path` that shows a slot of `height` pixels except the `covered`
 * bands, each a pair of pixel offsets from the slot's top. The bands still
 * showing are one polygon whose seams run along the left edge, where they
 * enclose nothing.
 */
export function clipPathShowing(
  height: number,
  covered: readonly (readonly [number, number])[],
): string {
  const shown: string[] = [];
  let at = 0;
  for (const [from, to] of [
    ...[...covered].sort((a, b) => a[0] - b[0]),
    [height, height],
  ] as const) {
    if (from > at)
      shown.push(`0 ${at}px, 100% ${at}px, 100% ${from}px, 0 ${from}px`);
    at = Math.max(at, to);
  }
  return shown.length > 0 ? `polygon(${shown.join(", ")})` : "inset(100%)";
}

const SLOT_STYLES = [
  "height",
  "overflow",
  "opacity",
  "transform",
  "position",
  "zIndex",
  "clipPath",
] as const;

/**
 * Drives one list of slots on {@link springScheduler}: stacked siblings, each
 * a box around its whole contents, with no margin between them (a slot pads
 * its own row). A slot's height, travel offset, opacity, and clip are written
 * as inline styles while it moves and cleared once it rests, so a resting slot
 * is laid out by CSS alone. Positions come from the slots' heights in order;
 * nothing is measured per frame.
 */
class SlotSprings implements SpringTask {
  private readonly slots = new Map<string, Slot>();
  private readonly elements = new Map<string, HTMLElement>();
  private order: string[] = [];
  private readonly contents =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => this.resized())
      : null;
  /** A contents size change seen while slots moved, measured at rest. */
  private resizedWhileMoving = false;
  private active = false;
  private last = 0;
  /** A contents height change waiting for its burst to end (see `remeasure`). */
  private resize: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly closed: (keys: string[]) => void,
    private readonly config: {
      readonly responseMs: number;
      readonly burstMs: number;
      readonly enterDelayMs: number;
      readonly enterMs: number;
      readonly leaveMs: number;
      readonly scheduler: SpringScheduler;
    },
  ) {}

  attach(key: string, element: HTMLElement | null) {
    const previous = this.elements.get(key);
    if (previous === element) return;
    if (previous)
      for (const child of previous.children) this.contents?.unobserve(child);
    if (element) {
      this.elements.set(key, element);
      for (const child of element.children) this.contents?.observe(child);
    } else this.elements.delete(key);
  }

  private resized() {
    if (this.active) {
      this.resizedWhileMoving = true;
      return;
    }
    this.remeasure(performance.now());
  }

  /** Whether the slot exists and is still open or opening. */
  holds(key: string) {
    const slot = this.slots.get(key);
    return slot !== undefined && !slot.leaving;
  }

  /**
   * Applies a new arrangement at `now`. Every slot keeps its velocity: an
   * entering one opens from nothing, a leaving one closes, one whose height
   * changed retargets, and one that moved starts where it was drawn and
   * travels to its new place.
   */
  commit(change: SlotCommit, now: number) {
    this.advance(now);
    if (this.resize !== null) clearTimeout(this.resize);
    this.resize = null;
    const drawn = new Map<string, number>();
    for (const [key, { top }] of this.layout())
      drawn.set(key, top + this.slots.get(key)!.offset.value);
    const naturals = this.measure(
      change.entries.filter((entry) => !entry.leaving).map(({ key }) => key),
    );
    const placed = new Set<string>();
    const arriving = new Set<string>();
    for (const { key, leaving } of change.entries) {
      let slot = this.slots.get(key);
      const opacity = slot ? this.opacityOf(slot, now) : 0;
      if (leaving) {
        if (!slot) continue;
        placed.add(key);
        if (!slot.leaving) {
          slot.leaving = true;
          slot.closed = false;
          slot.height.target = 0;
          slot.fade = change.sink.has(key)
            ? null
            : {
                from: opacity,
                to: 0,
                start: now,
                duration: this.config.leaveMs,
              };
        }
        continue;
      }
      placed.add(key);
      const natural = naturals.get(key) ?? slot?.natural ?? 0;
      const enter = (from: number): Fade | null =>
        change.rise.has(key)
          ? null
          : {
              from,
              to: 1,
              start: now + this.config.enterDelayMs,
              duration: this.config.enterMs,
            };
      if (!slot) {
        const opening = !change.first;
        slot = {
          natural,
          height: {
            value: opening ? 0 : natural,
            velocity: 0,
            target: natural,
          },
          offset: { value: 0, velocity: 0, target: 0 },
          fade: opening ? enter(0) : null,
          leaving: false,
          closed: false,
          styled: false,
        };
        this.slots.set(key, slot);
        arriving.add(key);
        continue;
      }
      if (slot.leaving) {
        slot.leaving = false;
        slot.closed = false;
        slot.fade = enter(opacity);
        arriving.add(key);
      }
      slot.natural = natural;
      slot.height.target = natural;
    }
    for (const key of this.slots.keys())
      if (!placed.has(key)) this.slots.delete(key);
    this.order = change.entries
      .map(({ key }) => key)
      .filter((key) => this.slots.has(key));

    for (const [key, { top }] of this.layout()) {
      const slot = this.slots.get(key)!;
      if (slot.leaving) continue;
      const from = drawn.get(key);
      if (arriving.has(key) || from === undefined) {
        slot.offset = { value: 0, velocity: 0, target: 0 };
        continue;
      }
      const travel = from - top;
      if (Math.abs(travel) < 0.01 && !springMoving(slot.offset)) continue;
      slot.offset.value = travel;
      slot.offset.target = 0;
    }
    this.draw(now);
    this.schedule();
  }

  /**
   * Picks up a change in a slot's contents height, such as a row gaining a
   * second line or wrapping, without a change in arrangement. When `burstMs`
   * is positive, the new height waits until changes have been quiet so a row
   * losing its subtitle as it leaves keeps its slot until it closes.
   */
  private remeasure(now: number) {
    const keys = this.order.filter((key) => !this.slots.get(key)!.leaving);
    const naturals = this.measure(keys);
    let changed = false;
    this.advance(now);
    for (const key of keys) {
      const slot = this.slots.get(key)!;
      const natural = naturals.get(key);
      if (natural === undefined || Math.abs(natural - slot.natural) < 0.5)
        continue;
      changed = true;
      slot.natural = natural;
    }
    if (!changed) return;
    if (this.resize !== null) clearTimeout(this.resize);
    const apply = () => {
      this.resize = null;
      const at = performance.now();
      this.advance(at);
      for (const slot of this.slots.values())
        if (!slot.leaving) slot.height.target = slot.natural;
      this.draw(at);
      this.schedule();
    };
    if (this.config.burstMs <= 0) {
      apply();
      return;
    }
    this.resize = setTimeout(apply, this.config.burstMs);
    // Hold the slot at its height until then.
    this.draw(now);
  }

  destroy() {
    this.contents?.disconnect();
    this.active = false;
    this.config.scheduler.remove(this);
    if (this.resize !== null) clearTimeout(this.resize);
    this.resize = null;
  }

  /**
   * Each slot's contents height, read with every inline height lifted at
   * once so the reads share one layout.
   */
  private measure(keys: readonly string[]) {
    const lifted: [HTMLElement, string][] = [];
    for (const key of keys) {
      const element = this.elements.get(key);
      if (element?.style.height) {
        lifted.push([element, element.style.height]);
        element.style.height = "";
      }
    }
    const naturals = new Map<string, number>();
    for (const key of keys) {
      const element = this.elements.get(key);
      if (element) naturals.set(key, element.getBoundingClientRect().height);
    }
    for (const [element, height] of lifted) element.style.height = height;
    return naturals;
  }

  /** Each slot's layout top, without its travel. */
  private layout() {
    const out = new Map<string, { top: number }>();
    let y = 0;
    for (const key of this.order) {
      out.set(key, { top: y });
      y += this.slots.get(key)!.height.value;
    }
    return out;
  }

  private opacityOf(slot: Slot, now: number) {
    if (!slot.fade) return 1;
    const opacity = fadeAt(slot.fade, now);
    if (opacity >= 1 && now >= slot.fade.start + slot.fade.duration)
      slot.fade = null;
    return opacity;
  }

  /** Steps every spring to `now`; a long gap, such as a hidden tab, ends the motion. */
  private advance(now: number) {
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    for (const slot of this.slots.values()) {
      for (const [spring, epsilon] of [
        [slot.height, 0.01],
        [slot.offset, 0.02],
      ] as const) {
        if (ms > 250) {
          spring.value = spring.target;
          spring.velocity = 0;
        } else stepSpring(spring, ms, epsilon, this.config.responseMs);
      }
    }
  }

  /**
   * Where a row crossing others hides them. Rows paint in `stackLevel`
   * order, and each is clipped to the part no solid row above it covers, so
   * two titles never show in the same pixels and the row on top draws on the
   * card itself, shimmer included, with no surface of its own.
   */
  private clips(now: number) {
    const boxes = [...this.layout()].map(([key, laid], index) => {
      const slot = this.slots.get(key)!;
      const top = laid.top + slot.offset.value;
      return {
        key,
        top,
        height: Math.max(0, slot.height.value),
        order: stackLevel(slot.offset.value) * this.order.length + index,
        solid: !slot.leaving && this.opacityOf(slot, now) >= 1,
      };
    });
    const clips = new Map<string, string>();
    for (const box of boxes) {
      const covered: [number, number][] = [];
      for (const above of boxes) {
        if (!above.solid || above.order <= box.order) continue;
        const from = Math.max(above.top, box.top) - box.top;
        const to =
          Math.min(above.top + above.height, box.top + box.height) - box.top;
        if (to - from > 0.05) covered.push([from, to]);
      }
      if (covered.length > 0)
        clips.set(box.key, clipPathShowing(box.height, covered));
    }
    return clips;
  }

  private draw(now: number) {
    const closed: string[] = [];
    const clips = this.clips(now);
    for (const [key, slot] of this.slots) {
      const opacity = this.opacityOf(slot, now);
      const fading = fadeActive(slot.fade, now);
      const moving =
        springMoving(slot.height) ||
        springMoving(slot.offset) ||
        slot.fade !== null ||
        clips.has(key);
      if (
        slot.leaving &&
        !springMoving(slot.height) &&
        !fading &&
        !slot.closed
      ) {
        slot.closed = true;
        closed.push(key);
      }
      const element = this.elements.get(key);
      if (!element) continue;
      if (!moving && !slot.leaving && slot.height.value === slot.natural) {
        if (slot.styled)
          for (const name of SLOT_STYLES) element.style[name] = "";
        slot.styled = false;
        continue;
      }
      slot.styled = true;
      const offset = slot.offset.value;
      const style = element.style;
      style.height = `${Math.max(0, slot.height.value)}px`;
      style.overflow = "hidden";
      style.opacity = opacity < 1 ? String(opacity) : "";
      style.transform =
        Math.abs(offset) >= 0.01 ? `translateY(${offset}px)` : "";
      style.position = "relative";
      style.zIndex = String(stackLevel(offset));
      style.clipPath = clips.get(key) ?? "";
    }
    if (closed.length > 0) this.closed(closed);
  }

  private busy(now: number) {
    for (const slot of this.slots.values()) {
      if (springMoving(slot.height) || springMoving(slot.offset)) return true;
      if (fadeActive(slot.fade, now)) return true;
    }
    return false;
  }

  private schedule() {
    if (this.active) return;
    this.active = true;
    this.config.scheduler.add(this);
  }

  step(time: number): boolean {
    this.advance(time);
    this.draw(time);
    if (this.busy(time)) return true;
    this.active = false;
    if (this.resizedWhileMoving) {
      this.resizedWhileMoving = false;
      this.remeasure(time);
    }
    return this.active;
  }
}

/** A slot in a {@link useSpringList} list, and the ref its element takes. */
export type SlotEntry<T> = {
  readonly key: string;
  readonly item: T;
  /** Closing; the element is inert and hidden from assistive technology. */
  readonly leaving: boolean;
  readonly ref: (element: HTMLElement | null) => void;
};

type ShownSlots<T> = {
  readonly keys: readonly string[];
  /** Each item as it was when this arrangement was taken. */
  readonly items: ReadonlyMap<string, T>;
  readonly signature: string;
  readonly trimmed: ReadonlySet<string>;
};

const EMPTY_TRIMMED: ReadonlySet<string> = new Set();

export type SpringListOptions<T> = {
  readonly trimmed?: ReadonlySet<string>;
  readonly edge?: string;
  readonly immediate?: string;
  readonly arranged?: (item: T) => boolean;
  /**
   * Changes when the user switches threads; a removal or reorder within
   * `settleWindowMs` of that waits `settleMs` (see {@link UP_NEXT_MOTION}).
   */
  readonly settleKey?: string | null;
  /**
   * The time, on the `performance.now` clock, before which a rearrangement
   * must wait: the pointer moving over the list holds it (see
   * {@link usePointerHold}). Read when the wait ends.
   */
  readonly holdUntil?: () => number;
  /**
   * Debounce before committing list changes. Defaults to
   * `UP_NEXT_MOTION.burstMs` (120ms); pass `0` for immediate list springs
   * (such as Pinned and Recents rows).
   */
  readonly burstMs?: number;
  /** Spring response time in ms; defaults to `UP_NEXT_MOTION.responseMs`. */
  readonly responseMs?: number;
  /** Enter fade delay in ms; defaults to `UP_NEXT_MOTION.enterDelayMs`. */
  readonly enterDelayMs?: number;
};

/**
 * Animates a list of sibling slots on the shared {@link springScheduler}:
 * entering rows open smoothly from 0, leaving rows close and fade before
 * unmounting, and reordered rows travel on critically-damped springs with
 * overlap clip-paths.
 *
 * Under reduced motion, and without Web Animations (tests), every change
 * applies at once: nothing waits, moves, or fades.
 */
function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const key of a) if (!b.has(key)) return false;
  return true;
}

function samePresence<T>(
  a: readonly PresenceEntry<T>[] | null,
  b: readonly PresenceEntry<T>[],
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.key !== b[i]!.key || a[i]!.phase !== b[i]!.phase) return false;
  }
  return true;
}

export function useSpringList<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  options: SpringListOptions<T> = {},
): SlotEntry<T>[] {
  const animate = canAnimate();
  const trimmed = options.trimmed ?? EMPTY_TRIMMED;
  const burstMs = options.burstMs ?? UP_NEXT_MOTION.burstMs;
  const responseMs = options.responseMs ?? UP_NEXT_MOTION.responseMs;
  const enterDelayMs = options.enterDelayMs ?? UP_NEXT_MOTION.enterDelayMs;
  const keys = items.map(keyOf);
  const signature = keys.join("\n");
  const [shown, setShown] = useState<ShownSlots<T> | null>(null);
  const latest = useRef<ShownSlots<T> | null>(null);
  const [prevImmediate, setPrevImmediate] = useState(options.immediate);

  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  const live: ShownSlots<T> = {
    keys,
    items: byKey,
    signature,
    trimmed,
  };
  let display = shown;
  if (
    display === null ||
    !animate ||
    burstMs <= 0 ||
    options.immediate !== prevImmediate
  )
    display = live;
  if (prevImmediate !== options.immediate) setPrevImmediate(options.immediate);
  if (
    display !== shown &&
    (shown === null ||
      display.signature !== shown.signature ||
      !sameSet(display.trimmed, shown.trimmed))
  ) {
    setShown(display);
  }
  const displayItems = display.keys.flatMap((key) => {
    const held = display.items.get(key);
    const item =
      held !== undefined && options.arranged?.(held)
        ? held
        : (byKey.get(key) ?? held);
    return item === undefined ? [] : [item];
  });

  const [committed, setCommitted] = useState<PresenceEntry<T>[] | null>(null);
  const presence = mergePresence(
    committed ?? [],
    displayItems,
    keyOf,
    animate && committed !== null,
  );
  if (!samePresence(committed, presence)) {
    setCommitted(presence);
  }

  const [engine] = useState(
    () =>
      new SlotSprings(
        (closedKeys) => {
          const gone = new Set(closedKeys);
          setCommitted((prev) =>
            (prev ?? []).filter(
              (entry) => entry.phase !== "leave" || !gone.has(entry.key),
            ),
          );
        },
        {
          responseMs,
          burstMs,
          enterDelayMs,
          enterMs: UP_NEXT_MOTION.enterMs,
          leaveMs: UP_NEXT_MOTION.leaveMs,
          scheduler: springScheduler,
        },
      ),
  );
  const [refMap] = useState(
    () => new Map<string, (element: HTMLElement | null) => void>(),
  );
  const refFor = (key: string) => {
    let ref = refMap.get(key);
    if (!ref) {
      ref = (element) => engine.attach(key, element);
      refMap.set(key, ref);
    }
    return ref;
  };

  const arranged = useRef<{
    signature: string;
    trimmed: ReadonlySet<string>;
    /** Rows shown, not counting leaving ones. */
    present: number;
  } | null>(null);
  useLayoutEffect(() => {
    latest.current = live;
    for (const key of refMap.keys())
      if (!byKey.has(key) && !presence.some((entry) => entry.key === key))
        refMap.delete(key);
    if (!animate) {
      arranged.current = null;
      return;
    }
    const entries = presence.map((entry) => ({
      key: entry.key,
      leaving: entry.phase === "leave",
    }));
    const arrangement = entries
      .map(({ key, leaving }) => `${leaving ? "-" : ""}${key}`)
      .join("\n");
    const now = performance.now();
    const previous = arranged.current;
    if (previous?.signature === arrangement) return;
    const rise = new Set<string>();
    const order = display.keys.filter((key) => key !== options.edge);
    for (let i = order.length - 1; i >= 0; i--) {
      const key = order[i]!;
      if (engine.holds(key) || !previous?.trimmed.has(key)) break;
      rise.add(key);
    }
    const sink = new Set(
      entries
        .filter(({ key, leaving }) => leaving && display.trimmed.has(key))
        .map(({ key }) => key),
    );
    engine.commit(
      {
        entries,
        first: previous === null || previous.present === 0,
        rise,
        sink,
      },
      now,
    );
    arranged.current = {
      signature: arrangement,
      trimmed: display.trimmed,
      present: entries.filter((entry) => !entry.leaving).length,
    };
  });

  const timer = useRef<{
    signature: string;
    id: ReturnType<typeof setTimeout>;
  } | null>(null);
  const settledAt = useRef<number>(Number.NEGATIVE_INFINITY);
  const settleKey = useRef(options.settleKey);
  const holdUntil = useRef(options.holdUntil);
  useLayoutEffect(() => {
    if (settleKey.current !== options.settleKey) {
      settleKey.current = options.settleKey;
      settledAt.current = performance.now();
    }
    holdUntil.current = options.holdUntil;
  });
  useEffect(() => {
    if (display.signature === signature) {
      if (timer.current) clearTimeout(timer.current.id);
      timer.current = null;
      return;
    }
    if (timer.current?.signature === signature) return;
    if (timer.current) clearTimeout(timer.current.id);
    const arrival = keys.some((key) => !display.keys.includes(key));
    const settling =
      !arrival &&
      performance.now() - settledAt.current < UP_NEXT_MOTION.settleWindowMs;
    const apply = () => {
      const held = (holdUntil.current?.() ?? 0) - performance.now();
      if (held > 0) {
        timer.current = { signature, id: setTimeout(apply, held) };
        return;
      }
      timer.current = null;
      setShown(latest.current);
    };
    timer.current = {
      signature,
      id: setTimeout(apply, settling ? UP_NEXT_MOTION.settleMs : burstMs),
    };
  });
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current.id);
      timer.current = null;
      engine.destroy();
    },
    [engine],
  );

  return presence.map((entry) => ({
    key: entry.key,
    item: entry.item,
    leaving: entry.phase === "leave",
    ref: refFor(entry.key),
  }));
}

/** Alias preserving compatibility for Up Next callers (`Home` and tests). */
export const useSlotList = useSpringList;

/**
 * Holds a list's rearrangement while the pointer moves over it and for
 * `pointerIdleMs` after it stops, so rows never shift under a pointer that is
 * aiming at one.
 */
export function usePointerHold() {
  const movedAt = useRef(Number.NEGATIVE_INFINITY);
  return useMemo(
    () => ({
      onPointerMove: () => {
        movedAt.current = performance.now();
      },
      holdUntil: () => movedAt.current + UP_NEXT_MOTION.pointerIdleMs,
    }),
    [],
  );
}

// ============================================================================
// Pure Presence & Fold State Transitions
// ============================================================================

export type PresencePhase = "enter" | "idle" | "leave";
export type PresenceEntry<T> = {
  readonly key: string;
  readonly item: T;
  readonly phase: PresencePhase;
};

/**
 * The next rendered list: `items` in order, each new one entering, plus
 * each item that just left, still showing its last value, in its former
 * place after the nearest earlier neighbor that remains. Without `animate`,
 * it is `items` exactly.
 */
export function mergePresence<T>(
  previous: readonly PresenceEntry<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
  animate: boolean,
): PresenceEntry<T>[] {
  const before = new Map(previous.map((entry) => [entry.key, entry]));
  const out: PresenceEntry<T>[] = items.map((item) => {
    const key = keyOf(item);
    const old = before.get(key);
    const phase: PresencePhase = !animate
      ? "idle"
      : !old || old.phase === "leave"
        ? "enter"
        : old.phase;
    return { key, item, phase };
  });
  if (!animate) return out;
  const present = new Set(out.map((entry) => entry.key));
  previous.forEach((entry, index) => {
    if (present.has(entry.key)) return;
    let at = 0;
    for (let i = index - 1; i >= 0; i--) {
      const found = out.findIndex((o) => o.key === previous[i]!.key);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    out.splice(at, 0, { key: entry.key, item: entry.item, phase: "leave" });
    present.add(entry.key);
  });
  return out;
}

/**
 * Props for an element that opens and closes with its phase. A leaving element
 * is inert and hidden from assistive technology, so it can't be clicked or
 * read while it closes.
 */
export function presenceProps(phase: PresencePhase) {
  return {
    "data-presence": phase === "idle" ? undefined : phase,
    "aria-hidden": phase === "leave" ? true : undefined,
    inert: phase === "leave" ? true : undefined,
  } as const;
}

/**
 * A fold's contents, and the phase they are in: `render` stays true through
 * `leave` so the contents can close their height before they unmount, and
 * `open` is the state the phase is moving toward, which is where it settles.
 */
export type FoldState = {
  readonly render: boolean;
  readonly phase: PresencePhase;
  readonly open: boolean;
};

/**
 * The fold's next state when `open` changes: opening contents enter, closing
 * ones leave, and both stay rendered until they have finished moving.
 * Without motion, or before the first render, the fold is simply `open`.
 */
export function foldState(
  state: FoldState,
  open: boolean,
  animate: boolean,
): FoldState {
  if (!animate) return { render: open, phase: "idle", open };
  if (open === state.open) return state;
  return { render: true, phase: open ? "enter" : "leave", open };
}

/** Where a finished phase settles: an open fold idles, a closed one unmounts. */
export function settleFold(state: FoldState): FoldState {
  return { render: state.open, phase: "idle", open: state.open };
}

// ============================================================================
// SpringCollapse (replaces WAAPI useFold and CSS grid-row usePresence)
// ============================================================================

const COLLAPSE_STYLES = [
  "height",
  "overflow",
  "opacity",
  "marginBottom",
] as const;

class CollapseSpring implements SpringTask {
  private element: HTMLElement | null = null;
  private observedChild: Element | null = null;
  private readonly height: Spring = { value: 0, velocity: 0, target: 0 };
  private natural = 0;
  private fade: Fade | null = null;
  private phase: PresencePhase = "idle";
  private active = false;
  private last = 0;
  private gap = 0;
  private readonly responseMs: number;
  private readonly observer =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => this.onContentResize())
      : null;

  constructor(
    private readonly onSettled: () => void,
    responseMs: number,
    private readonly scheduler: SpringScheduler,
  ) {
    this.responseMs = responseMs;
  }

  attach(element: HTMLElement | null) {
    if (this.element === element) return;
    if (this.observedChild) {
      this.observer?.unobserve(this.observedChild);
      this.observedChild = null;
    }
    this.element = element;
    if (element) {
      this.syncObserver();
    } else {
      this.stop();
      this.phase = "idle";
    }
  }

  private syncObserver() {
    const child = this.element?.firstElementChild ?? null;
    if (child === this.observedChild) return;
    if (this.observedChild) this.observer?.unobserve(this.observedChild);
    this.observedChild = child;
    if (child) this.observer?.observe(child);
  }

  private onContentResize() {
    if (!this.active || this.phase !== "enter" || !this.element) return;
    const next = measureCollapseNatural(this.element);
    if (Math.abs(next - this.natural) < 0.5) return;
    this.natural = next;
    this.height.target = next;
  }

  transition(phase: PresencePhase, gap: number, now: number) {
    this.gap = gap;
    if (phase === this.phase) return;
    const el = this.element;
    const was = this.phase;
    this.phase = phase;
    if (!el) return;
    this.syncObserver();

    if (phase === "idle") {
      this.stop();
      this.clearStyles(el);
      return;
    }

    if (this.active) this.advance(now);
    else this.last = now;

    const currentOpacity = this.fade
      ? fadeAt(this.fade, now)
      : was === "leave"
        ? 0
        : was === "enter"
          ? 1
          : phase === "enter"
            ? 0
            : 1;

    const measured = measureCollapseNatural(el);
    this.natural = measured;

    if (phase === "enter") {
      if (was !== "leave") {
        this.height.value = 0;
        this.height.velocity = 0;
      }
      this.height.target = measured;
      this.fade = {
        from: currentOpacity,
        to: 1,
        start: now,
        duration: SIDEBAR_SPRING.collapseEnterFadeMs,
      };
    } else {
      if (was !== "enter") {
        this.height.value = measured;
        this.height.velocity = 0;
      }
      this.height.target = 0;
      this.fade = {
        from: currentOpacity,
        to: 0,
        start: now,
        duration: SIDEBAR_SPRING.collapseLeaveFadeMs,
      };
    }

    this.draw(now);
    this.start();
  }

  private advance(now: number) {
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    if (ms > 250) {
      this.height.value = this.height.target;
      this.height.velocity = 0;
    } else {
      stepSpring(
        this.height,
        ms,
        0.05,
        this.responseMs,
        SIDEBAR_SPRING.damping,
      );
    }
  }

  private draw(now: number) {
    const el = this.element;
    if (!el) return;
    const opacity = this.fade ? fadeAt(this.fade, now) : 1;
    const h = Math.max(0, this.height.value);
    const progress =
      this.natural > 0 ? Math.min(1, Math.max(0, h / this.natural)) : opacity;
    el.style.overflow = "hidden";
    el.style.height = `${h}px`;
    el.style.opacity = opacity < 1 ? String(opacity) : "";
    if (this.gap > 0) {
      const offset = -this.gap * (1 - progress);
      el.style.marginBottom = Math.abs(offset) >= 0.05 ? `${offset}px` : "";
    }
  }

  private clearStyles(el: HTMLElement) {
    for (const name of COLLAPSE_STYLES) el.style[name] = "";
  }

  private start() {
    if (this.active) return;
    this.active = true;
    this.scheduler.add(this);
  }

  private stop() {
    this.active = false;
    this.scheduler.remove(this);
  }

  step(time: number): boolean {
    if (!this.element || this.phase === "idle") {
      this.active = false;
      return false;
    }
    this.advance(time);
    this.draw(time);
    const busy = springMoving(this.height) || fadeActive(this.fade, time);
    if (busy) return true;
    this.active = false;
    if (this.phase === "enter") this.clearStyles(this.element);
    this.fade = null;
    this.phase = "idle";
    this.onSettled();
    return false;
  }

  destroy() {
    this.stop();
    this.observer?.disconnect();
    this.observedChild = null;
    this.element = null;
  }
}

/**
 * Spring-driven vertical collapse for folds, bands, and presence blocks.
 * Runs on the shared {@link springScheduler} with live `ResizeObserver`
 * re-targeting, mid-flight velocity preservation, and exact pixel flex-gap
 * closure. Settles when the spring itself finishes—never via a competing
 * `setTimeout`.
 */
export function useSpringCollapse(
  open: boolean,
  options: {
    readonly animate?: boolean;
    /** Flex gap after this element (in px) that closes in lockstep with height. */
    readonly gap?: number;
    readonly responseMs?: number;
  } = {},
): FoldState & { readonly ref: (element: HTMLElement | null) => void } {
  const animate = options.animate ?? true;
  const gap = options.gap ?? 0;
  const responseMs = options.responseMs ?? SIDEBAR_SPRING.collapseResponseMs;
  const [state, setState] = useState<FoldState>(() => ({
    render: open,
    phase: "idle",
    open,
  }));
  const nextState = foldState(state, open, animate && canAnimate());
  if (
    nextState.render !== state.render ||
    nextState.phase !== state.phase ||
    nextState.open !== state.open
  ) {
    setState(nextState);
  }

  const [engine] = useState(
    () =>
      new CollapseSpring(
        () => setState((prev) => settleFold(prev)),
        responseMs,
        springScheduler,
      ),
  );

  useLayoutEffect(() => {
    engine.transition(nextState.phase, gap, performance.now());
  });

  useEffect(() => () => engine.destroy(), [engine]);

  const ref = useCallback(
    (next: HTMLElement | null) => {
      engine.attach(next);
    },
    [engine],
  );

  return { ...nextState, ref };
}

/** Alias for fold call sites (`WorkstreamGroup`, `Bands`). */
export function useFold(
  open: boolean,
  animate = true,
): FoldState & { readonly ref: (element: HTMLElement | null) => void } {
  return useSpringCollapse(open, { animate });
}

// ============================================================================
// SpringMarginTop (replaces sibling-mutating useFoldGap)
// ============================================================================

class MarginTopSpring implements SpringTask {
  private element: HTMLElement | null = null;
  private readonly spring: Spring = { value: 0, velocity: 0, target: 0 };
  private initialized = false;
  private active = false;
  private last = 0;

  constructor(private readonly scheduler: SpringScheduler) {}

  sync(element: HTMLElement | null, target: number, animate: boolean) {
    this.element = element;
    if (!element) {
      this.stop();
      return;
    }
    if (!this.initialized || !animate) {
      this.initialized = true;
      this.stop();
      this.spring.value = target;
      this.spring.velocity = 0;
      this.spring.target = target;
      element.style.marginTop = target ? `${target}px` : "";
      return;
    }
    if (this.spring.target === target && !this.active) return;
    const now = performance.now();
    if (this.active) this.advance(now);
    else this.last = now;
    this.spring.target = target;
    if (!springMoving(this.spring)) {
      element.style.marginTop = target ? `${target}px` : "";
      this.stop();
      return;
    }
    this.draw();
    this.start();
  }

  private advance(now: number) {
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    if (ms > 250) {
      this.spring.value = this.spring.target;
      this.spring.velocity = 0;
    } else {
      stepSpring(
        this.spring,
        ms,
        0.05,
        SIDEBAR_SPRING.collapseResponseMs,
        SIDEBAR_SPRING.damping,
      );
    }
  }

  private draw() {
    if (!this.element) return;
    const v = Math.max(0, this.spring.value);
    this.element.style.marginTop = v >= 0.05 ? `${v}px` : "";
  }

  private start() {
    if (this.active) return;
    this.active = true;
    this.scheduler.add(this);
  }

  private stop() {
    this.active = false;
    this.scheduler.remove(this);
  }

  step(time: number): boolean {
    if (!this.element) {
      this.active = false;
      return false;
    }
    this.advance(time);
    this.draw();
    if (springMoving(this.spring)) return true;
    this.active = false;
    const t = this.spring.target;
    this.element.style.marginTop = t ? `${t}px` : "";
    return false;
  }

  destroy() {
    this.stop();
    this.element = null;
  }
}

/**
 * Animates an element's own `margin-top` on the shared {@link springScheduler}
 * when its spacing prop changes (for example, when the workstream above folds
 * or unfolds). Never touches sibling DOM.
 */
export function useSpringMarginTop(
  ref: RefObject<HTMLElement | null>,
  marginTop: number,
): void {
  const [engine] = useState(() => new MarginTopSpring(springScheduler));

  useLayoutEffect(() => {
    engine.sync(ref.current, marginTop, canAnimate());
  });

  useEffect(() => () => engine.destroy(), [engine]);
}

// ============================================================================
// SpringFlip (replaces WAAPI useFlip)
// ============================================================================

type FlipItem = {
  readonly element: HTMLElement;
  readonly offset: Spring;
  readonly fade: Fade | null;
};

class FlipSprings implements SpringTask {
  private items: FlipItem[] = [];
  private last = 0;

  constructor(private readonly scheduler: SpringScheduler) {}

  start(items: FlipItem[], now: number) {
    this.clear();
    if (items.length === 0) return;
    this.items = items;
    this.last = now;
    this.draw(now);
    this.scheduler.add(this);
  }

  private advance(now: number) {
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    for (const item of this.items) {
      if (ms > 250) {
        item.offset.value = item.offset.target;
        item.offset.velocity = 0;
      } else {
        stepSpring(
          item.offset,
          ms,
          0.05,
          SIDEBAR_SPRING.flipResponseMs,
          SIDEBAR_SPRING.damping,
        );
      }
    }
  }

  private draw(now: number) {
    for (const item of this.items) {
      const y = item.offset.value;
      item.element.style.transform =
        Math.abs(y) >= 0.05 ? `translateY(${y}px)` : "";
      if (item.fade) {
        const opacity = fadeAt(item.fade, now);
        item.element.style.opacity = opacity < 1 ? String(opacity) : "";
      }
    }
  }

  private clear() {
    for (const item of this.items) {
      item.element.style.transform = "";
      if (item.fade) item.element.style.opacity = "";
    }
    this.items = [];
    this.scheduler.remove(this);
  }

  step(time: number): boolean {
    this.advance(time);
    this.draw(time);
    const busy = this.items.some(
      (item) => springMoving(item.offset) || fadeActive(item.fade, time),
    );
    if (busy) return true;
    this.clear();
    return false;
  }

  destroy() {
    this.clear();
  }
}

/**
 * Glides the list's top-level `[data-flip-key]` children from where they
 * were at `capture()` to where they are once `token` changes, on the shared
 * {@link springScheduler}. `moved` names the item the change is about: it
 * fades in at its new place once its neighbors have made room.
 */
export function useSpringFlip(
  container: RefObject<HTMLElement | null>,
  token: string,
): (moved?: string) => void {
  const before = useRef<Map<string, number> | null>(null);
  const movedKey = useRef<string | undefined>(undefined);
  const [engine] = useState(() => new FlipSprings(springScheduler));

  useEffect(() => () => engine.destroy(), [engine]);

  const capture = useCallback(
    (moved?: string) => {
      const root = container.current;
      if (!root || !canAnimate()) return;
      movedKey.current = moved;
      const top = root.getBoundingClientRect().top;
      before.current = new Map(
        [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].map((el) => [
          el.dataset.flipKey!,
          el.getBoundingClientRect().top - top,
        ]),
      );
    },
    [container],
  );

  useLayoutEffect(() => {
    const rects = before.current;
    const root = container.current;
    before.current = null;
    if (!rects || !root) return;
    const now = performance.now();
    const top = root.getBoundingClientRect().top;
    const items: FlipItem[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(
      ":scope > [data-flip-key]",
    )) {
      const key = el.dataset.flipKey!;
      const from = rects.get(key);
      if (from === undefined) continue;
      const dy = from - (el.getBoundingClientRect().top - top);
      if (Math.abs(dy) < 1) continue;
      if (key === movedKey.current) {
        items.push({
          element: el,
          offset: { value: Math.sign(dy) * 6, velocity: 0, target: 0 },
          fade: {
            from: 0,
            to: 1,
            start: now + SIDEBAR_SPRING.flipFadeDelayMs,
            duration: SIDEBAR_SPRING.flipFadeMs,
          },
        });
      } else {
        items.push({
          element: el,
          offset: { value: dy, velocity: 0, target: 0 },
          fade: null,
        });
      }
    }
    engine.start(items, now);
  }, [container, token, engine]);

  return capture;
}

/** Alias preserving compatibility for call sites importing `useFlip`. */
export const useFlip = useSpringFlip;

// ============================================================================
// ScrollSpring (subtle active-thread reveal scroll)
// ============================================================================

/**
 * Critically-damped spring for programmatic `scrollTop` reveals on the shared
 * {@link springScheduler}. Preserves position and velocity when re-targeted
 * mid-flight (such as a workstream fold expanding while the row scrolls into
 * view), snaps immediately under reduced motion or without Web Animations, and
 * stops as soon as it is cancelled or external scrolling moves `scrollTop`.
 */
export class ScrollSpring implements SpringTask {
  private scroller: HTMLElement | null = null;
  private readonly spring: Spring = { value: 0, velocity: 0, target: 0 };
  private active = false;
  private last = 0;
  private lastWritten: number | null = null;

  constructor(
    private readonly scheduler: SpringScheduler = springScheduler,
    private readonly responseMs: number = SIDEBAR_SPRING.scrollResponseMs,
  ) {}

  /**
   * Glides `scroller.scrollTop` to `target` (or snaps when motion is off).
   * Calling again mid-flight re-targets with velocity preserved.
   */
  scrollTo(scroller: HTMLElement, target: number) {
    const goal = Math.max(0, target);
    if (!canAnimate()) {
      this.stop();
      scroller.scrollTop = goal;
      return;
    }
    const now = performance.now();
    if (this.active && this.scroller === scroller) {
      if (this.externallyScrolled(scroller)) {
        this.spring.value = scroller.scrollTop;
        this.spring.velocity = 0;
        this.last = now;
      } else {
        this.advance(now);
      }
    } else {
      this.stop();
      this.scroller = scroller;
      this.spring.value = scroller.scrollTop;
      this.spring.velocity = 0;
      this.last = now;
    }
    this.spring.target = goal;
    if (
      Math.abs(this.spring.value - this.spring.target) < 0.5 &&
      Math.abs(this.spring.velocity) < 10
    ) {
      this.spring.value = this.spring.target;
      this.spring.velocity = 0;
      scroller.scrollTop = this.spring.target;
      this.stop();
      return;
    }
    this.lastWritten = scroller.scrollTop;
    this.start();
  }

  /** Stops any in-flight scroll immediately without jumping to the target. */
  stop() {
    this.active = false;
    this.lastWritten = null;
    this.scroller = null;
    this.scheduler.remove(this);
  }

  private externallyScrolled(scroller: HTMLElement): boolean {
    return (
      this.lastWritten !== null &&
      Math.abs(scroller.scrollTop - this.lastWritten) > 1
    );
  }

  private advance(now: number) {
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    if (ms > 250) {
      this.spring.value = this.spring.target;
      this.spring.velocity = 0;
    } else {
      stepSpring(this.spring, ms, 0.5, this.responseMs, SIDEBAR_SPRING.damping);
    }
  }

  private start() {
    if (this.active) return;
    this.active = true;
    this.scheduler.add(this);
  }

  step(time: number): boolean {
    const scroller = this.scroller;
    if (!scroller) {
      this.stop();
      return false;
    }
    if (this.externallyScrolled(scroller)) {
      this.stop();
      return false;
    }
    this.advance(time);
    scroller.scrollTop = this.spring.value;
    this.lastWritten = scroller.scrollTop;
    if (springMoving(this.spring)) return true;
    this.active = false;
    this.lastWritten = null;
    this.scroller = null;
    return false;
  }
}
