// @vitest-environment jsdom
import { createElement, useRef } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ScrollSpring,
  SpringScheduler,
  foldState,
  mergePresence,
  settleFold,
  useSpringCollapse,
  useSpringMarginTop,
  type FoldState,
  type PresenceEntry,
} from "../../src/app/sidebar/motion.ts";

const id = (s: string) => s;
const view = (entries: PresenceEntry<string>[]) =>
  entries.map((e) => `${e.key}:${e.phase}`);

describe("mergePresence", () => {
  it("keeps a leaving item in its place and enters new ones", () => {
    const first = mergePresence([], ["a", "b", "c"], id, true);
    expect(view(first)).toEqual(["a:enter", "b:enter", "c:enter"]);
    const settled = first.map((e) => ({ ...e, phase: "idle" as const }));
    expect(view(mergePresence(settled, ["n", "a", "c"], id, true))).toEqual([
      "n:enter",
      "a:idle",
      "b:leave",
      "c:idle",
    ]);
  });

  it("puts a leaver first when nothing before it remains", () => {
    const before = ["a", "b"].map((key) => ({
      key,
      item: key,
      phase: "idle" as const,
    }));
    expect(view(mergePresence(before, ["b"], id, true))).toEqual([
      "a:leave",
      "b:idle",
    ]);
  });

  it("re-enters an item that returns while leaving", () => {
    const before = [{ key: "a", item: "a", phase: "leave" as const }];
    expect(view(mergePresence(before, ["a"], id, true))).toEqual(["a:enter"]);
  });

  it("is the list exactly without motion", () => {
    const before = [{ key: "a", item: "a", phase: "idle" as const }];
    expect(view(mergePresence(before, ["b"], id, false))).toEqual(["b:idle"]);
  });
});

const closed: FoldState = { render: false, phase: "idle", open: false };
const open: FoldState = { render: true, phase: "idle", open: true };

/** A state's shape, so phase tests read as what is on screen. */
const shape = (state: FoldState) =>
  `${state.render ? "shown" : "unmounted"}:${state.phase}`;

describe("foldState", () => {
  it("enters when it opens, keeping the contents mounted", () => {
    expect(shape(foldState(closed, true, true))).toBe("shown:enter");
  });

  it("leaves when it closes, so the contents can close their height", () => {
    expect(shape(foldState(open, false, true))).toBe("shown:leave");
  });

  it("keeps a running phase while the fold holds still", () => {
    const leaving: FoldState = { render: true, phase: "leave", open: false };
    expect(foldState(leaving, false, true)).toBe(leaving);
    const entering: FoldState = { render: true, phase: "enter", open: true };
    expect(foldState(entering, true, true)).toBe(entering);
  });

  it("re-enters contents that turn back while leaving", () => {
    const leaving: FoldState = { render: true, phase: "leave", open: false };
    expect(shape(foldState(leaving, true, true))).toBe("shown:enter");
  });

  it("is simply open or closed without motion", () => {
    expect(shape(foldState(open, false, false))).toBe("unmounted:idle");
    expect(shape(foldState(closed, true, false))).toBe("shown:idle");
  });
});

describe("settleFold", () => {
  it("idles an open fold and unmounts a closed one", () => {
    expect(
      shape(settleFold({ render: true, phase: "enter", open: true })),
    ).toBe("shown:idle");
    expect(
      shape(settleFold({ render: true, phase: "leave", open: false })),
    ).toBe("unmounted:idle");
  });
});

describe("SpringScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("drives multiple tasks on one shared rAF loop and stops when all settle", () => {
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    const scheduler = new SpringScheduler();
    const seenA: number[] = [];
    const seenB: number[] = [];
    scheduler.add({
      step(now) {
        seenA.push(now);
        return seenA.length < 2;
      },
    });
    scheduler.add({
      step(now) {
        seenB.push(now);
        return seenB.length < 3;
      },
    });
    expect(scheduler.activeCount).toBe(2);
    expect(raf).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(16);
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);
    expect(seenA[0]).toBe(seenB[0]);

    vi.advanceTimersByTime(16);
    expect(scheduler.activeCount).toBe(1);

    vi.advanceTimersByTime(16);
    expect(scheduler.activeCount).toBe(0);

    const callsAtRest = raf.mock.calls.length;
    vi.advanceTimersByTime(100);
    expect(raf.mock.calls.length).toBe(callsAtRest);
  });
});

describe("useSpringCollapse", () => {
  const step = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  beforeEach(() => {
    Element.prototype.animate ??= () => ({}) as Animation;
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function CollapseBox({ open, gap = 0 }: { open: boolean; gap?: number }) {
    const collapse = useSpringCollapse(open, { gap });
    if (!collapse.render) return null;
    return createElement(
      "div",
      {
        ref: collapse.ref,
        "data-testid": "box",
        "data-phase": collapse.phase,
      },
      createElement("div", { "data-testid": "inner" }, "content"),
    );
  }

  it("springs height and gap closed without snap, then unmounts on settle", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const h = this.dataset.testid === "inner" ? 80 : 80;
        return { top: 0, height: h, bottom: h } as DOMRect;
      },
    );
    const view = render(createElement(CollapseBox, { open: true, gap: 10 }));
    const box = () => view.queryByTestId("box");
    expect(box()?.dataset.phase).toBe("idle");
    expect(box()?.style.height).toBe("");

    view.rerender(createElement(CollapseBox, { open: false, gap: 10 }));
    expect(box()?.dataset.phase).toBe("leave");
    expect(box()?.style.height).toBe("80px");

    step(64);
    const midHeight = Number.parseFloat(box()!.style.height);
    const midMargin = Number.parseFloat(box()!.style.marginBottom);
    expect(midHeight).toBeGreaterThan(0);
    expect(midHeight).toBeLessThan(80);
    // Negative margin closes the exact 10px gap proportionally to height.
    expect(midMargin).toBeLessThan(0);
    expect(midMargin).toBeGreaterThan(-10);

    step(1000);
    expect(box()).toBeNull();
  });

  it("preserves height when reversing mid-close and re-targets on live resize", () => {
    let innerHeight = 60;
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          callbacks.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const h = this.dataset.testid === "inner" ? innerHeight : 0;
        return { top: 0, height: h, bottom: h } as DOMRect;
      },
    );

    const view = render(createElement(CollapseBox, { open: true }));
    view.rerender(createElement(CollapseBox, { open: false }));
    step(48);
    const heightAtInterrupt = Number.parseFloat(
      view.getByTestId("box").style.height,
    );
    expect(heightAtInterrupt).toBeGreaterThan(0);
    expect(heightAtInterrupt).toBeLessThan(60);

    // Reverse mid-close: does not snap back to 0.
    view.rerender(createElement(CollapseBox, { open: true }));
    const heightAfterReverse = Number.parseFloat(
      view.getByTestId("box").style.height,
    );
    expect(heightAfterReverse).toBeCloseTo(heightAtInterrupt, 0);

    // Inner content grows mid-open: spring re-targets to 120 without clipping.
    innerHeight = 120;
    act(() => {
      for (const cb of callbacks) cb([], {} as ResizeObserver);
    });
    step(80);
    expect(
      Number.parseFloat(view.getByTestId("box").style.height),
    ).toBeGreaterThan(60);

    step(1000);
    expect(view.getByTestId("box").dataset.phase).toBe("idle");
    expect(view.getByTestId("box").style.height).toBe("");
  });

  it("skips motion cleanly under prefers-reduced-motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"),
    }));
    const view = render(createElement(CollapseBox, { open: true }));
    view.rerender(createElement(CollapseBox, { open: false }));
    expect(view.queryByTestId("box")).toBeNull();
  });
});

describe("useSpringMarginTop", () => {
  const step = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  beforeEach(() => {
    Element.prototype.animate ??= () => ({}) as Animation;
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function Spaced({ marginTop }: { marginTop: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useSpringMarginTop(ref, marginTop);
    return createElement("div", { ref, "data-testid": "spaced" });
  }

  it("springs its own marginTop smoothly without touching siblings", () => {
    const view = render(createElement(Spaced, { marginTop: 22 }));
    const el = view.getByTestId("spaced");
    expect(el.style.marginTop).toBe("22px");

    view.rerender(createElement(Spaced, { marginTop: 4 }));
    step(48);
    const mid = Number.parseFloat(el.style.marginTop);
    expect(mid).toBeLessThan(22);
    expect(mid).toBeGreaterThan(4);

    step(1000);
    expect(el.style.marginTop).toBe("4px");

    view.rerender(createElement(Spaced, { marginTop: 0 }));
    step(1000);
    expect(el.style.marginTop).toBe("");
  });
});

describe("ScrollSpring", () => {
  beforeEach(() => {
    Element.prototype.animate ??= () => ({}) as Animation;
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function makeScroller(initial = 0) {
    let top = initial;
    const el = document.createElement("div");
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    return { el, get: () => top, set: (value: number) => (top = value) };
  }

  it("glides scrollTop smoothly with no overshoot, re-targets mid-flight, and settles cleanly", () => {
    const scheduler = new SpringScheduler();
    const spring = new ScrollSpring(scheduler);
    const scroller = makeScroller(0);

    spring.scrollTo(scroller.el, 300);
    expect(scheduler.activeCount).toBe(1);
    expect(scroller.get()).toBe(0);

    const samples: number[] = [];
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(16);
      samples.push(scroller.get());
    }
    // Monotonically increasing toward 300 without overshooting.
    expect(samples[0]!).toBeGreaterThan(0);
    expect(samples.at(-1)!).toBeLessThan(300);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!).toBeGreaterThanOrEqual(samples[i - 1]!);
    }

    // Re-target mid-flight to 420: continues smoothly without jumping back.
    const mid = scroller.get();
    spring.scrollTo(scroller.el, 420);
    vi.advanceTimersByTime(16);
    expect(scroller.get()).toBeGreaterThan(mid);
    expect(scroller.get()).toBeLessThan(420);

    // Settles cleanly at 420 and unregisters from the scheduler.
    vi.advanceTimersByTime(600);
    expect(scroller.get()).toBe(420);
    expect(scheduler.activeCount).toBe(0);
  });

  it("stops immediately when cancelled or when external scrolling moves scrollTop", () => {
    const scheduler = new SpringScheduler();
    const spring = new ScrollSpring(scheduler);
    const scroller = makeScroller(0);

    spring.scrollTo(scroller.el, 400);
    vi.advanceTimersByTime(48);
    const mid = scroller.get();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(400);

    // User scrolls externally (e.g. keyboard PageDown): spring yields immediately.
    scroller.set(mid + 80);
    vi.advanceTimersByTime(16);
    expect(scheduler.activeCount).toBe(0);
    expect(scroller.get()).toBe(mid + 80);

    // Explicit stop halts without jumping to target.
    spring.scrollTo(scroller.el, 0);
    vi.advanceTimersByTime(32);
    const beforeStop = scroller.get();
    spring.stop();
    expect(scheduler.activeCount).toBe(0);
    vi.advanceTimersByTime(200);
    expect(scroller.get()).toBe(beforeStop);
  });

  it("snaps immediately under prefers-reduced-motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"),
    }));
    const scheduler = new SpringScheduler();
    const spring = new ScrollSpring(scheduler);
    const scroller = makeScroller(0);

    spring.scrollTo(scroller.el, 250);
    expect(scroller.get()).toBe(250);
    expect(scheduler.activeCount).toBe(0);
  });
});
