// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Profiler, type ProfilerOnRenderCallback } from "react";
import {
  PAD_TOP,
  ANCHORED_FEATHER,
  ANCHORED_PAD,
  SUBTITLE_LINE,
  SUBTITLE_SIZE,
  headingBackdropOpacity,
  headingHeight,
  headingScroll,
  anchoredHeight,
  anchoredTitleScale,
  titleExitDistance,
} from "../../src/app/goalHeading.ts";
import {
  StickyGoalHeader,
  useAttachedScroller,
} from "../../src/app/StickyGoalHeader.tsx";
import { REDUCED_MOTION_QUERY } from "@/components/ui/hooks/use-media-query";
import { parsePrefs, type Prefs } from "../../src/domain/prefs.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

/**
 * BB's thread pane reduced to what the heading attaches to: the sliding app
 * surface, the pane with its title bar, the message scroller with its column,
 * and the composer, whose recap card scrolls its own text with the same class.
 */
function paneFixture({ recap }: { recap: boolean }) {
  document.body.innerHTML = `
    <main data-sidebar="inset">
      <div data-split-pane-id="main">
        <header>
          <div class="flex-1"><span class="bb-thread-title">Thread</span></div>
          <div>actions</div>
        </header>
        <div data-thread-window>
          <div class="thread-scrollbar" data-test="messages">
            <div>
              <div data-test="sentinel" aria-hidden="true" class="invisible w-px"></div>
              <div data-test="column" data-scroll-attached><div>First message</div></div>
            </div>
          </div>
          <div data-app-composer>
            ${
              recap
                ? '<div role="region" aria-label="Latest recap"><div class="thread-scrollbar"></div></div>'
                : ""
            }
          </div>
        </div>
      </div>
    </main>`;
}

async function mountHeading(
  headingTransition: Prefs["threads"]["headingTransition"] = "scroll",
  goal: string | null = null,
  onRender?: ProfilerOnRenderCallback,
  threads: Partial<Prefs["threads"]> = {},
) {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
  stubResizeObserver();
  const heading = {
    component: onRender
      ? () => (
          <Profiler id="heading" onRender={onRender}>
            <StickyGoalHeader />
          </Profiler>
        )
      : StickyGoalHeader,
  };
  return renderSlot(
    heading,
    {},
    {
      context: { threadId: "t1", projectId: "proj_1" },
      sidebarThreads: {
        sections: [],
        threads: [sidebarThread("t1", { title: "Ship the mobile polish" })],
      },
      rpc: {
        state: () => ({
          ...emptyState(),
          analysis: goal
            ? {
                t1: {
                  recap: "Working",
                  state: "needs-input",
                  ask: null,
                  title: null,
                  goal: goal,
                  revision: 1,
                  at: 1,
                  model: "test",
                },
              }
            : {},
        }),
        prefs: () => ({
          prefs: parsePrefs({ threads: { headingTransition, ...threads } }),
        }),
      },
    },
  );
}

const root = () => document.querySelector("[data-workstreams-sticky-goal]");
const overlay = () => document.querySelector("[data-workstreams-goal-overlay]");

function ScrollerProbe({ threadId }: { threadId: string | null }) {
  const attached = useAttachedScroller(threadId);
  const mount = attached?.threadId === threadId ? attached : null;
  return <output data-testid="mounted-thread">{mount?.threadId ?? ""}</output>;
}

function readingScroller(scrollTop = 200) {
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  const writes = vi.fn((value: number) => {
    scrollTop = value;
  });
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: writes,
    },
  });
  return { scroller, writes };
}

const nextFrame = () =>
  act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );

it("leaves detached-reader scroll compensation to BB on attachment", async () => {
  paneFixture({ recap: false });
  const { scroller, writes } = readingScroller();
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  expect(scroller.scrollTop).toBe(200);
  expect(writes).not.toHaveBeenCalled();
  slot.unmount();
});

it("keeps following the newest message when attaching at the bottom", async () => {
  paneFixture({ recap: false });
  const { scroller, writes } = readingScroller(600);
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    get: () =>
      1000 +
      Number.parseFloat((root() as HTMLElement)?.style.marginBottom || "0"),
  });
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  expect(writes).toHaveBeenCalledWith(scroller.scrollHeight);
  slot.unmount();
});

it("preserves the outgoing gap through the host snapshot and binds the new heading to the replacement column", async () => {
  paneFixture({ recap: false });
  const { scroller, writes } = readingScroller();
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  const outgoing = root() as HTMLElement;
  const outgoingOverlay = overlay()!;
  const gap = outgoing.style.marginBottom;
  slot.rerender(<ScrollerProbe threadId="t2" />);
  expect(slot.getByTestId("mounted-thread").textContent).toBe("");
  await nextFrame();
  expect(root()).toBe(outgoing);
  expect(outgoing.style.marginBottom).toBe(gap);
  expect(outgoing.parentElement).toBe(column);
  expect(writes).not.toHaveBeenCalled();

  await act(async () => {
    column.append(document.createTextNode("Finishing the outgoing render"));
  });
  await nextFrame();
  expect(root()).toBe(outgoing);
  expect(slot.getByTestId("mounted-thread").textContent).toBe("");

  const replacement = column.cloneNode(false) as HTMLElement;
  column.replaceWith(replacement);
  await waitFor(() =>
    expect(slot.getByTestId("mounted-thread").textContent).toBe("t2"),
  );
  expect(root()?.parentElement).toBe(replacement);
  expect(
    document.querySelectorAll("[data-workstreams-sticky-goal]"),
  ).toHaveLength(1);
  expect(outgoing.parentElement).toBeNull();
  expect(outgoingOverlay.isConnected).toBe(false);
  expect(scroller.scrollTop).toBe(200);
  expect(writes).not.toHaveBeenCalled();
  slot.unmount();
});

it("reuses the outgoing gap when selection reverses before the pane changes", async () => {
  paneFixture({ recap: false });
  const { writes } = readingScroller();
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  const original = root();
  for (const threadId of ["t2", "t1", "t2", "t1"]) {
    slot.rerender(<ScrollerProbe threadId={threadId} />);
    await nextFrame();
    expect(root()).toBe(original);
    expect(slot.getByTestId("mounted-thread").textContent).toBe(
      threadId === "t1" ? "t1" : "",
    );
  }
  expect(writes).not.toHaveBeenCalled();
  slot.unmount();
});

it("keeps the outgoing gap when returning Home until the native pane is removed", async () => {
  paneFixture({ recap: false });
  readingScroller();
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  const outgoing = root()!;
  slot.rerender(<ScrollerProbe threadId={null} />);
  await nextFrame();
  expect(root()).toBe(outgoing);
  expect(slot.getByTestId("mounted-thread").textContent).toBe("");
  document.querySelector("[data-thread-window]")!.remove();
  await waitFor(() => expect(overlay()).toBeNull());
  expect(outgoing.parentElement).toBeNull();
  slot.unmount();
});

it("restores native scroll padding and removes the gap and overlay on disposal", async () => {
  paneFixture({ recap: false });
  const { scroller } = readingScroller();
  scroller.style.setProperty("scroll-padding-top", "19px", "important");
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  expect(scroller.style.scrollPaddingTop).not.toBe("19px");
  slot.unmount();
  expect(root()).toBeNull();
  expect(overlay()).toBeNull();
  expect(scroller.style.scrollPaddingTop).toBe("19px");
  expect(scroller.style.getPropertyPriority("scroll-padding-top")).toBe(
    "important",
  );
});

it("keeps a detached reader near the bottom detached during overlay recovery", async () => {
  paneFixture({ recap: false });
  const { scroller, writes } = readingScroller();
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    get: () =>
      1000 +
      Number.parseFloat((root() as HTMLElement)?.style.marginBottom || "0"),
  });
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  const position = scroller.scrollHeight - scroller.clientHeight - 80;
  scroller.scrollTop = position;
  writes.mockClear();
  const original = overlay()!;
  original.remove();
  await waitFor(() => expect(overlay()).not.toBeNull());
  expect(overlay()).not.toBe(original);
  expect(scroller.scrollTop).toBe(position);
  expect(writes).not.toHaveBeenCalled();
  slot.unmount();
});

it("recovers an overlay removed while the message column remains mounted", async () => {
  paneFixture({ recap: false });
  readingScroller();
  const slot = render(<ScrollerProbe threadId="t1" />);
  await waitFor(() => expect(root()).not.toBeNull());
  const original = overlay()!;
  original.remove();
  await waitFor(() => expect(overlay()).not.toBeNull());
  expect(overlay()).not.toBe(original);
  expect(
    document.querySelectorAll("[data-workstreams-sticky-goal]"),
  ).toHaveLength(1);
  slot.unmount();
});

it.each([0, 1, 2, 3, 7])(
  "reserves space for the goal's visible lines, capped at three (%i)",
  async (lines) => {
    paneFixture({ recap: false });
    const base = 14;
    const line = base * SUBTITLE_SIZE * SUBTITLE_LINE;
    const size = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("ws-sticky-goal__subtitle")
          ? Math.round(line * lines)
          : 0;
      });
    const slot = await mountHeading(
      "fade",
      lines
        ? "Make review findings clear without losing useful context."
        : null,
    );
    try {
      const height = headingHeight(base, false, 1, Math.min(3, lines));
      await waitFor(() =>
        expect((root() as HTMLElement)?.style.marginBottom).toBe(`${height}px`),
      );
      await waitFor(() =>
        expect(
          overlay()?.querySelector<HTMLElement>('[data-ws-heading="expanded"]')
            ?.style.height,
        ).toBe(`${height}px`),
      );
      expect(
        overlay()!.querySelector<HTMLElement>(".ws-sticky-goal")!.style.height,
      ).toBe(`${height}px`);
    } finally {
      slot.lifecycle.unmount();
      size.mockRestore();
    }
  },
);

it("remeasures wrapped goals when the pane width changes", async () => {
  paneFixture({ recap: false });
  const line = 14 * SUBTITLE_SIZE * SUBTITLE_LINE;
  let lines = 3;
  let width = 600;
  const size = vi
    .spyOn(HTMLElement.prototype, "clientHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("ws-sticky-goal__subtitle")
        ? Math.round(line * lines)
        : 0;
    });
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  const rect = vi
    .spyOn(column, "getBoundingClientRect")
    .mockImplementation(() => new DOMRect(0, 0, width, 1000));
  const slot = await mountHeading(
    "fade",
    "Make review findings clear without losing useful context.",
  );
  try {
    await waitFor(() =>
      expect((root() as HTMLElement)?.style.marginBottom).toBe(
        `${headingHeight(14, false, 1, 3)}px`,
      ),
    );
    lines = 1;
    width = 1000;
    window.dispatchEvent(new Event("resize"));
    await waitFor(() =>
      expect((root() as HTMLElement)?.style.marginBottom).toBe(
        `${headingHeight(14, false, 1, 1)}px`,
      ),
    );
  } finally {
    slot.lifecycle.unmount();
    size.mockRestore();
    rect.mockRestore();
  }
});

it("remeasures for the column's height only until the text inset is known", async () => {
  paneFixture({ recap: false });
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  let width = 800;
  vi.spyOn(column, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, 1000),
  );
  const slot = await mountHeading();
  type Observer = {
    callback: ResizeObserverCallback;
    targets: Element[];
  };
  const observers: Observer[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      targets: Element[] = [];
      constructor(public callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const searches = vi.spyOn(Element.prototype, "querySelectorAll");
  const insetSearches = () =>
    searches.mock.calls.filter(
      ([selector]) => selector === "[data-message-column]",
    ).length;
  const paneX = () =>
    overlay()!.querySelector<HTMLElement>('[data-ws-heading="expanded"]')!.style
      .transform;
  try {
    await waitFor(() =>
      expect(overlay()?.textContent).toContain("Ship the mobile polish"),
    );
    const placement = observers.find((observer) =>
      observer.targets.includes(column),
    )!;
    const resizeColumn = async (height: number) => {
      await act(async () =>
        placement.callback(
          [
            {
              target: column,
              contentRect: new DOMRect(0, 0, width, height),
            } as unknown as ResizeObserverEntry,
          ],
          placement as unknown as ResizeObserver,
        ),
      );
      await nextFrame();
    };
    await resizeColumn(100);
    const unresolved = insetSearches();
    expect(unresolved).toBeGreaterThan(0);
    // Until a prose message renders, a taller column may hold the first one.
    const message = document.createElement("div");
    message.dataset.messageColumn = "";
    message.style.padding = "0 24px";
    vi.spyOn(message, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 0, 780, 50),
    );
    column.append(message);
    await resizeColumn(200);
    expect(insetSearches()).toBe(unresolved + 1);
    expect(paneX()).toMatch(/^translate\(34px,/);
    // Streamed lines only make the column taller, which moves nothing.
    for (const height of [300, 400, 500]) await resizeColumn(height);
    expect(insetSearches()).toBe(unresolved + 1);
    expect(paneX()).toMatch(/^translate\(34px,/);
    width = 700;
    await resizeColumn(500);
    expect(insetSearches()).toBe(unresolved + 2);
  } finally {
    searches.mockRestore();
    slot.lifecycle.unmount();
  }
});

it("attaches to the message scroller although a recap card scrolls its own text", async () => {
  paneFixture({ recap: true });
  const slot = await mountHeading();
  await waitFor(() => expect(root()).not.toBeNull());
  expect(document.querySelector('[data-test="column"]')!.contains(root())).toBe(
    true,
  );
  slot.lifecycle.unmount();
});

it("ignores the scroll sentinel when BB removes the column's attachment marker", async () => {
  paneFixture({ recap: false });
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  column.removeAttribute("data-scroll-attached");
  const slot = await mountHeading();
  await waitFor(() => expect(root()?.parentElement).toBe(column));
  const replacement = column.cloneNode(false) as HTMLElement;
  column.replaceWith(replacement);
  await waitFor(() => expect(root()?.parentElement).toBe(replacement));
  expect(
    document.querySelector('[data-test="sentinel"]')!.contains(root()),
  ).toBe(false);
  slot.lifecycle.unmount();
});

it("falls back to the first column when BB does not mark it", async () => {
  paneFixture({ recap: false });
  document.querySelector('[data-test="sentinel"]')!.remove();
  document
    .querySelector('[data-test="column"]')!
    .removeAttribute("data-scroll-attached");
  const slot = await mountHeading();
  await waitFor(() => expect(root()).not.toBeNull());
  expect(document.querySelector('[data-test="column"]')!.contains(root())).toBe(
    true,
  );
  slot.lifecycle.unmount();
});

it("centers the minimized title's slot without centering its text", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: 600 },
  });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 48, 900, 672),
  );
  const header = document.querySelector("header")!;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 48),
  );
  vi.spyOn(
    header.querySelector(".bb-thread-title")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 0, 80, 48));
  vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 48),
  );
  const slot = await mountHeading("fade", null, undefined, {
    headingAlign: "center",
  });
  const groups = () => ({
    expanded: overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="expanded"] .ws-goal-overlay__group',
    ),
    compact: overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="compact"] .ws-goal-overlay__group',
    ),
  });
  await waitFor(() => expect(groups().compact).not.toBeNull());
  // The expanded heading stays with the messages; only the minimized copy's
  // slot moves to the bar's middle.
  expect(groups().expanded!.hasAttribute("data-ws-align")).toBe(false);
  expect(groups().compact!.hasAttribute("data-ws-align")).toBe(false);
  expect(
    getComputedStyle(
      groups().compact!.querySelector<HTMLElement>(".ws-sticky-goal__title")!,
    ).textAlign,
  ).not.toBe("center");
  expect(groups().compact!.style.width).toBe("468px");
  expect(
    overlay()!.querySelector<HTMLElement>('[data-ws-heading="compact"]')!.style
      .transform,
  ).toContain("translate(216px");
  slot.lifecycle.unmount();
});

it("leaves the minimized title in the bar's gap by default", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: 600 },
  });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 48, 900, 672),
  );
  const header = document.querySelector("header")!;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 48),
  );
  vi.spyOn(
    header.querySelector(".bb-thread-title")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 0, 80, 48));
  vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 48),
  );
  const slot = await mountHeading("fade");
  const compact = () =>
    overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="compact"] .ws-goal-overlay__group',
    );
  await waitFor(() => expect(compact()).not.toBeNull());
  expect(compact()!.hasAttribute("data-ws-align")).toBe(false);
  // Between the thread's controls and the actions, as before.
  expect(compact()!.style.width).toBe("588px");
  slot.lifecycle.unmount();
  // A choreographed transition fills the same span.
  document.body.querySelector("[data-workstreams-goal-overlay]")?.remove();
  const choreographed = await mountHeading("rack");
  await waitFor(() =>
    expect(
      overlay()!.querySelector<HTMLElement>('[data-ws-heading="compact"]'),
    ).not.toBeNull(),
  );
  expect(
    overlay()!.querySelector<HTMLElement>('[data-ws-heading="compact"]')!.style
      .width,
  ).toBe(`${588 + 32 * 2}px`);
  choreographed.lifecycle.unmount();
});

it.each(["fade", "scroll"] as const)(
  "keeps the large heading floating over the timeline in %s mode",
  async (mode) => {
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 900, 672),
    );
    const header = document.querySelector("header")!;
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 900, 48),
    );
    vi.spyOn(
      header.querySelector(".bb-thread-title")!,
      "getBoundingClientRect",
    ).mockReturnValue(new DOMRect(0, 0, 80, 48));
    vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
      new DOMRect(700, 0, 100, 48),
    );
    const slot = await mountHeading(mode, null, undefined, {
      headingScroll: "float",
    });
    await waitFor(() => expect(overlay()).not.toBeNull());
    await act(() => vi.advanceTimersByTimeAsync(550));
    // Far from the newest message, where minimizing would have swapped in the
    // compact copy.
    scroller.scrollTop = 300;
    scroller.dispatchEvent(new Event("scroll"));
    const expanded = () =>
      overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="expanded"] .ws-goal-overlay__group',
      )!;
    const compact = () =>
      overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="compact"] .ws-goal-overlay__group',
      )!;
    await waitFor(() => expect(expanded().style.opacity).toBe("1"));
    expect(compact().style.opacity).toBe("0");
    expect(expanded().style.transform).toBe("translateY(11.9px) scale(1)");
    // The timeline keeps its reserved room, and the heading still shadows it.
    expect(scroller.style.scrollPaddingTop).toBe(
      `${headingHeight(14, false, 1, 0)}px`,
    );
    const background = overlay()!.querySelector<HTMLElement>(
      ".ws-goal-background",
    )!;
    expect(background.style.getPropertyValue("--ws-fade-below-plate")).toBe(
      "1",
    );
    expect(background.style.getPropertyValue("--ws-fade-below-bar")).toBe("0");
    expect(
      background.querySelector<HTMLElement>(".ws-sticky-goal__plate")!.style
        .transform,
    ).toBe("scaleY(1)");
    slot.lifecycle.unmount();
  },
);

it("draws the heading text inside the app's sliding surface so it travels with the pane", async () => {
  paneFixture({ recap: false });
  const slot = await mountHeading();
  await waitFor(() => expect(overlay()).not.toBeNull());
  expect(
    document.querySelector('[data-sidebar="inset"]')!.contains(overlay()),
  ).toBe(true);
  await waitFor(() =>
    expect(overlay()!.textContent).toContain("Ship the mobile polish"),
  );
  const background = overlay()!.querySelector(".ws-goal-background");
  expect(background?.querySelector(".ws-sticky-goal__plate")).not.toBeNull();
  expect(root()!.contains(background)).toBe(false);
  slot.lifecycle.unmount();
});

/** BB's pane with a title bar roomy enough for the minimized heading, scrolled `scrollTop` from the top. */
function barFixture(scrollTop: number) {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: scrollTop },
  });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 48, 900, 672),
  );
  const header = document.querySelector("header")!;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 48),
  );
  vi.spyOn(
    header.querySelector(".bb-thread-title")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 0, 80, 48));
  vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 48),
  );
  return scroller;
}

it.each([
  { transition: "fade", headingScroll: "float", choreographed: false },
  { transition: "rack", headingScroll: "minimize", choreographed: true },
] as const)(
  "keeps the $transition background out of the visible inline context card",
  async ({ transition, headingScroll, choreographed }) => {
    const scroller = barFixture(600);
    const scrollOverlay = document.createElement("div");
    scrollOverlay.dataset.scrollOverlay = "";
    scroller.after(scrollOverlay);
    const card = document.createElement("div");
    card.dataset.threadContextCard = "";
    card.hidden = true;
    const cardBounds = vi
      .spyOn(card, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(600, 60, 288, 300));
    const popover = card.cloneNode() as HTMLElement;
    popover.hidden = false;
    document.body.append(popover);
    const slot = await mountHeading(transition, "Ship it", undefined, {
      headingScroll,
    });
    const background = () =>
      overlay()?.querySelector<HTMLElement>(".ws-goal-background");
    await waitFor(() => expect(background()?.style.width).toBe("900px"));
    await act(() => vi.advanceTimersByTimeAsync(550));
    expect(background()?.hasAttribute("data-ws-choreographed")).toBe(
      choreographed,
    );
    await act(async () => {
      scrollOverlay.append(card);
    });
    await nextFrame();
    expect(background()?.style.width).toBe("900px");
    expect(cardBounds).not.toHaveBeenCalled();

    await act(async () => {
      card.hidden = false;
    });
    await waitFor(() => expect(background()?.style.width).toBe("600px"));
    expect(
      overlay()?.querySelector('[data-ws-heading="compact"]'),
    ).not.toBeNull();
    cardBounds.mockClear();
    scroller.scrollTop = 500;
    scroller.dispatchEvent(new Event("scroll"));
    await nextFrame();
    expect(cardBounds).not.toHaveBeenCalled();
    expect(background()?.style.width).toBe("600px");

    await act(async () => {
      card.hidden = true;
    });
    await waitFor(() => expect(background()?.style.width).toBe("900px"));
    await act(async () => {
      card.hidden = false;
    });
    await waitFor(() => expect(background()?.style.width).toBe("600px"));
    await act(async () => {
      card.remove();
    });
    await waitFor(() => expect(background()?.style.width).toBe("900px"));
    slot.lifecycle.unmount();
  },
);

it("draws a choreographed transition from the scroll position", async () => {
  const scroller = barFixture(600);
  const slot = await mountHeading("rack", "Ship it", undefined, {
    headingHandoff: "direct",
  });
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(overlay()!.querySelectorAll(".ws-goal-overlay__clip")).toHaveLength(
      2,
    ),
  );
  await act(() => vi.advanceTimersByTimeAsync(550));
  const background = () =>
    overlay()!.querySelector<HTMLElement>(".ws-goal-background")!;
  const title = (which: "expanded" | "compact") =>
    overlay()!.querySelector<HTMLElement>(
      `[data-ws-heading="${which}"] .ws-sticky-goal__title:not(.ws-sticky-goal__probe)`,
    )!;
  // Its own shadows, not the plate the other transitions share.
  expect(background().hasAttribute("data-ws-choreographed")).toBe(true);
  expect(background().querySelectorAll(".ws-goal-shadow")).toHaveLength(3);
  expect(background().querySelector(".ws-sticky-goal__plate")).toBeNull();
  // At the newest message only the expanded heading is drawn.
  expect(title("expanded").style.opacity).toBe("1");
  expect(title("compact").style.opacity).toBe("0");

  // Part-way through, the lines are in different poses: the large title blurs
  // out as the minimized one sharpens in.
  scroller.scrollTop = 450;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(Number(title("expanded").style.opacity)).toBeLessThan(1),
  );
  expect(Number(title("expanded").style.opacity)).toBeGreaterThan(0);
  expect(title("expanded").style.filter).toContain("blur(");
  expect(Number(title("compact").style.opacity)).toBeGreaterThan(0);
  expect(title("compact").style.filter).toContain("blur(");

  // Past the runway the minimized title stands alone and the shadows are gone.
  scroller.scrollTop = 100;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(title("expanded").style.opacity).toBe("0"));
  expect(title("compact").style.opacity).toBe("1");
  expect(title("compact").style.filter).toBe("");
  for (const shadow of background().querySelectorAll<HTMLElement>(
    ".ws-goal-shadow",
  ))
    expect(shadow.style.opacity).toBe("0");
  expect((root() as HTMLElement).dataset.collapsed).toBe("true");
  slot.lifecycle.unmount();
});

it("follows the scroll to the latch point, then springs the rest of the way on its own", async () => {
  const scroller = barFixture(600);
  const slot = await mountHeading("morph", "Ship it");
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(overlay()!.querySelector("[data-ws-choreographed]")).not.toBeNull(),
  );
  await act(() => vi.advanceTimersByTimeAsync(550));
  const title = () =>
    overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="expanded"] .ws-sticky-goal__title:not(.ws-sticky-goal__probe)',
    )!;
  const scale = () =>
    Number(/scale\(([\d.]+)\)/.exec(title().style.transform)?.[1] ?? 1);
  expect(scale()).toBe(1);
  // Before the latch point the heading tracks the scroll and stops where the scroll does.
  scroller.scrollTop = 600 - 30;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(scale()).toBeLessThan(1));
  const held = scale();
  for (let frame = 0; frame < 30; frame++) await nextFrame();
  expect(scale()).toBe(held);
  expect((root() as HTMLElement).dataset.collapsed).toBe("false");
  // Past it the spring finishes the handoff with no further scrolling.
  scroller.scrollTop = 600 - 60;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(
    () => expect((root() as HTMLElement).dataset.collapsed).toBe("true"),
    { timeout: 4000 },
  );
  expect(scale()).toBeCloseTo(0.95 / 1.5);
  // Scrolling back below the release point springs it back to the scroll's value.
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(
    () => expect((root() as HTMLElement).dataset.collapsed).toBe("false"),
    { timeout: 4000 },
  );
  await waitFor(() => expect(scale()).toBe(1), { timeout: 4000 });
  slot.lifecycle.unmount();
});

it("follows the scroll position all the way when the scroll style is direct", async () => {
  const scroller = barFixture(600);
  const slot = await mountHeading("morph", "Ship it", undefined, {
    headingHandoff: "direct",
  });
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(overlay()!.querySelector("[data-ws-choreographed]")).not.toBeNull(),
  );
  await act(() => vi.advanceTimersByTimeAsync(550));
  const scale = () => {
    const title = overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="expanded"] .ws-sticky-goal__title:not(.ws-sticky-goal__probe)',
    )!;
    return Number(/scale\(([\d.]+)\)/.exec(title.style.transform)?.[1] ?? 1);
  };
  // Past where a latch would have caught, direct has not finished: it moves
  // with the scroll and stops when the scroll does.
  scroller.scrollTop = 600 - 120;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(scale()).toBeLessThan(1));
  const held = scale();
  for (let frame = 0; frame < 40; frame++) await nextFrame();
  expect(scale()).toBe(held);
  expect(held).toBeGreaterThan(0.95 / 1.5);
  expect((root() as HTMLElement).dataset.collapsed).toBe("false");
  scroller.scrollTop = 600 - 400;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect((root() as HTMLElement).dataset.collapsed).toBe("true"),
  );
  slot.lifecycle.unmount();
});

it("stays after BB's window frame, which draws at the same level, so the heading is drawn over its edge", async () => {
  barFixture(600);
  const slot = await mountHeading("morph", "Ship it");
  await waitFor(() => expect(overlay()).not.toBeNull());
  const inset = document.querySelector("[data-sidebar=inset]")!;
  expect(inset.lastElementChild).toBe(overlay());
  // BB adds the frame (a z-50 edge on the title bar's bottom border) after the overlay.
  const frame = document.createElement("span");
  frame.dataset.sidebar = "inset-edge";
  inset.append(frame);
  expect(inset.lastElementChild).toBe(frame);
  await slot.behavior.emitRealtime("prefs", {
    prefs: parsePrefs({ threads: { headingTransition: "rack" } }),
  });
  await waitFor(() => expect(inset.lastElementChild).toBe(overlay()));
  slot.lifecycle.unmount();
});

it("keeps the heading's height above the first message until it has gone into the bar", async () => {
  const scroller = barFixture(600);
  const slot = await mountHeading("rack", "Ship it", undefined, {
    headingHandoff: "direct",
  });
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(overlay()!.querySelector("[data-ws-choreographed]")).not.toBeNull(),
  );
  await act(() => vi.advanceTimersByTimeAsync(550));
  const gap = () =>
    Number.parseFloat((root() as HTMLElement).style.marginBottom);
  const expandedGap = gap();
  expect(expandedGap).toBeGreaterThan(21);
  scroller.scrollTop = 100;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(gap()).toBeCloseTo(14 * 1.5));
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(gap()).toBeCloseTo(expandedGap));
  slot.lifecycle.unmount();
});

it("shows each choreographed title as separate letters in Cascade", async () => {
  barFixture(600);
  const slot = await mountHeading("cascade");
  await waitFor(() =>
    expect(
      overlay()!.querySelectorAll(".ws-sticky-goal__letter").length,
    ).toBeGreaterThan(0),
  );
  const letters = (which: "expanded" | "compact") =>
    overlay()!.querySelectorAll(
      `[data-ws-heading="${which}"] .ws-sticky-goal__letter:not(.ws-sticky-goal__probe *)`,
    );
  expect(letters("expanded").length).toBe(letters("compact").length);
  expect(
    [...letters("expanded")].map((letter) => letter.textContent).join(""),
  ).toBe("Ship the mobile polish".replaceAll(" ", ""));
  slot.lifecycle.unmount();
});

it("keeps the shared plate for a choreographed transition while floating", async () => {
  barFixture(600);
  const slot = await mountHeading("rack", null, undefined, {
    headingScroll: "float",
  });
  await waitFor(() =>
    expect(overlay()!.querySelector(".ws-sticky-goal__plate")).not.toBeNull(),
  );
  expect(overlay()!.querySelector("[data-ws-choreographed]")).toBeNull();
  slot.lifecycle.unmount();
});

it.each(["scroll", "rack"] as const)(
  "crosses the %s transition's lines in place under reduced motion",
  async (mode) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === REDUCED_MOTION_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const scroller = barFixture(600);
    const slot = await mountHeading(mode, "Ship it");
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event("scroll"));
    const title = (which: "expanded" | "compact") =>
      overlay()!.querySelector<HTMLElement>(
        `[data-ws-heading="${which}"] .ws-sticky-goal__title:not(.ws-sticky-goal__probe)`,
      )!;
    await waitFor(() =>
      expect(
        overlay()!.querySelector("[data-ws-choreographed]"),
      ).not.toBeNull(),
    );
    await act(() => vi.advanceTimersByTimeAsync(550));
    const rest = {
      expanded: title("expanded").style.transform,
      compact: title("compact").style.transform,
    };
    // Mid-handoff the lines have not moved or blurred, only their opacity changed.
    scroller.scrollTop = 560;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(Number(title("expanded").style.opacity)).toBeLessThan(1),
    );
    for (let frame = 0; frame < 60; frame++) await nextFrame();
    expect(title("expanded").style.transform).toBe(rest.expanded);
    expect(title("compact").style.transform).toBe(rest.compact);
    expect(title("expanded").style.filter).toBe("");
    expect(Number(title("compact").style.opacity)).toBeGreaterThan(0);
    // Its shadows still fade with it.
    expect(overlay()!.querySelectorAll(".ws-goal-shadow").length).toBe(3);
    slot.lifecycle.unmount();
  },
);

it("eases fixed headings through a gentle handoff and switches modes", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: 600 },
  });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 48, 900, 672),
  );
  const header = document.querySelector("header")!;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 48),
  );
  vi.spyOn(
    header.querySelector(".bb-thread-title")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 0, 80, 48));
  vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 48),
  );
  const slot = await mountHeading("fade");
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  const groups = () => [
    ...overlay()!.querySelectorAll<HTMLElement>(".ws-goal-overlay__group"),
  ];
  await waitFor(() => expect(groups()).toHaveLength(2));
  await act(() => vi.advanceTimersByTimeAsync(550));
  const readMotion = () =>
    groups().map((group) => {
      const match = group.style.transform.match(
        /translateY\(([-\d.]+)px\) scale\(([-\d.]+)\)/,
      )!;
      return {
        y: Number(match[1]),
        scale: Number(match[2]),
        opacity: Number(group.style.opacity),
      };
    });
  expect(readMotion()).toEqual([
    { y: 11.9, scale: 1, opacity: 1 },
    { y: 4, scale: 0.99, opacity: 0 },
  ]);
  let previousDistance = 0;
  let previous = readMotion();
  let first50: ReturnType<typeof readMotion> | null = null;
  for (const fromBottom of [20, 50, 80, 50]) {
    scroller.scrollTop = 600 - fromBottom;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(Number(groups()[1]!.style.opacity)).not.toBe(previous[1]!.opacity),
    );
    const current = readMotion();
    const direction = Math.sign(fromBottom - previousDistance);
    expect(current[0]!.opacity + current[1]!.opacity).toBeCloseTo(1);
    expect(
      (current[0]!.opacity - previous[0]!.opacity) * direction,
    ).toBeLessThan(0);
    expect((current[0]!.y - previous[0]!.y) * direction).toBeLessThan(0);
    expect((current[0]!.scale - previous[0]!.scale) * direction).toBeLessThan(
      0,
    );
    expect(
      (current[1]!.opacity - previous[1]!.opacity) * direction,
    ).toBeGreaterThan(0);
    expect((current[1]!.y - previous[1]!.y) * direction).toBeLessThan(0);
    expect(
      (current[1]!.scale - previous[1]!.scale) * direction,
    ).toBeGreaterThan(0);
    if (fromBottom === 50 && first50) expect(current).toEqual(first50);
    if (fromBottom === 50) first50 = current;
    previous = current;
    previousDistance = fromBottom;
  }
  const fadeAt50 = groups().map((group) => group.style.transform);
  const plate = overlay()!.querySelector<HTMLElement>(
    ".ws-sticky-goal__plate",
  )!;
  expect(Number(plate.style.opacity)).toBeCloseTo(
    headingBackdropOpacity(
      headingScroll(50, titleExitDistance(14, null, 1)).progress,
    ),
  );
  expect(Number(plate.style.opacity)).toBeGreaterThan(0.95);
  const plateBox = overlay()!.querySelector<HTMLElement>(
    '[data-ws-heading="expanded"]',
  )!;
  const height = Number.parseFloat(plateBox.style.height);
  expect(plate.style.transform).toBe(`scaleY(${(height - 21) / height})`);
  expect(
    overlay()!
      .querySelector<HTMLElement>(".ws-goal-background")!
      .style.getPropertyValue("--ws-plate-height"),
  ).toBe(`${height - 21}px`);
  // Another transition replaces the shared plate with its own shadows.
  await slot.behavior.emitRealtime("prefs", {
    prefs: parsePrefs({ threads: { headingTransition: "scroll" } }),
  });
  await waitFor(() =>
    expect(overlay()!.querySelector("[data-ws-choreographed]")).not.toBeNull(),
  );
  expect(overlay()!.querySelector(".ws-sticky-goal__plate")).toBeNull();
  await slot.behavior.emitRealtime("prefs", {
    prefs: parsePrefs({ threads: { headingTransition: "fade" } }),
  });
  // A choreographed heading moves the scroll position as it changes its gap
  // above the first message, so return to where the fade was measured.
  scroller.scrollTop = 550;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() =>
    expect(groups().map((group) => group.style.transform)).toEqual(fadeAt50),
  );
  const fadePlate = () =>
    overlay()!.querySelector<HTMLElement>(".ws-sticky-goal__plate")!;
  scroller.scrollTop = 450;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(Number(groups()[1]!.style.opacity)).toBe(1));
  expect(Number(fadePlate().style.opacity)).toBe(0);
  expect(scroller.style.scrollPaddingTop).toBe("0px");
  expect(
    overlay()!
      .querySelector<HTMLElement>(".ws-goal-background")!
      .style.getPropertyValue("--ws-fade-below-bar"),
  ).toBe("1");
  slot.lifecycle.unmount();
});

it.each(["fade", "scroll"] as const)(
  "steps one anchored title in place in %s mode",
  async (mode) => {
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 500 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 100 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 900, 672),
    );
    const slot = await mountHeading(mode);
    const groups = () => [
      ...overlay()!.querySelectorAll<HTMLElement>(".ws-goal-overlay__group"),
    ];
    const title = () =>
      overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="expanded"] .ws-sticky-goal__title',
      )!;
    // An anchored band hands over to its feather through a mask the stylesheet
    // builds from these two lengths.
    const band = () =>
      overlay()!.querySelector<HTMLElement>(".ws-sticky-goal")!;
    const drawnPlate = () =>
      Number(
        band().style.getPropertyValue("--ws-plate-draw").replace("px", ""),
      );
    const fadeScale = () =>
      Number(
        overlay()!
          .querySelector<HTMLElement>(".ws-goal-background")!
          .style.getPropertyValue("--ws-plate-fade-scale"),
      );
    const exitDistance = titleExitDistance(14, null, 1);
    await waitFor(() => expect(groups()).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(550));
    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(title().style.transform).toBe("translateY(0px) scale(1)"),
    );
    // The step is animated by the stylesheet, which keys off this marker.
    expect(
      overlay()!
        .querySelector<HTMLElement>('[data-ws-heading="expanded"]')!
        .hasAttribute("data-ws-anchored"),
    ).toBe(true);
    expect(groups().map((group) => Number(group.style.opacity))).toEqual([
      1, 0,
    ]);
    expect(band().hasAttribute("data-ws-edge")).toBe(true);
    expect(drawnPlate()).toBe(headingHeight(14, false, 1, 0));
    expect(fadeScale()).toBe(ANCHORED_FEATHER);

    // Just inside the threshold the heading is still whole: the scroll
    // position picks the state rather than driving the scale.
    scroller.scrollTop = 100 - (exitDistance - 1);
    scroller.dispatchEvent(new Event("scroll"));
    await nextFrame();
    await nextFrame();
    expect(title().style.transform).toBe("translateY(0px) scale(1)");
    expect(fadeScale()).toBe(ANCHORED_FEATHER);

    // Past it, the whole move happens at once.
    scroller.scrollTop = 100 - exitDistance;
    scroller.dispatchEvent(new Event("scroll"));
    const finalY = 14 * (ANCHORED_PAD - PAD_TOP);
    await waitFor(() => {
      const match = title().style.transform.match(
        /translateY\(([-\d.]+)px\) scale\(([-\d.]+)\)/,
      )!;
      expect(Number(match[1])).toBeCloseTo(finalY);
      expect(Number(match[2])).toBeCloseTo(anchoredTitleScale(1));
    });
    // The dissolve ends where the compact plate does in both states.
    expect(drawnPlate()).toBe(anchoredHeight(14, null));
    expect(groups().map((group) => Number(group.style.opacity))).toEqual([
      1, 0,
    ]);

    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(title().style.transform).toBe("translateY(0px) scale(1)"),
    );
    slot.lifecycle.unmount();
  },
);

it("left aligns an anchored title and its goal when title alignment is centered", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: 600 },
  });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 48, 900, 672),
  );
  const slot = await mountHeading("scroll", "Finish the release", undefined, {
    headingAlign: "center",
  });
  const expanded = () =>
    overlay()!.querySelector<HTMLElement>(
      '[data-ws-heading="expanded"] .ws-goal-overlay__group',
    )!;
  const title = () =>
    expanded().querySelector<HTMLElement>(".ws-sticky-goal__title")!;
  const goal = () =>
    expanded().querySelector<HTMLElement>(".ws-sticky-goal__subtitle")!;
  await waitFor(() => expect(title().style.transform).toContain("scale(1)"));
  await act(() => vi.advanceTimersByTimeAsync(550));
  scroller.scrollTop = 580;
  scroller.dispatchEvent(new Event("scroll"));
  await nextFrame();
  await nextFrame();
  expect(expanded().getAttribute("data-ws-align")).toBeNull();
  expect(expanded().style.opacity).toBe("1");
  expect(title().style.transformOrigin).toBe("0 0");
  expect(goal().style.opacity).toBe("1");

  scroller.scrollTop = 450;
  scroller.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(goal().style.opacity).toBe("0"));
  expect(title().style.transformOrigin).toBe("0 0");
  slot.lifecycle.unmount();
});

it.each([false, true])(
  "keeps a two-line anchored title through the step with reduced motion %s",
  async (reduced) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: reduced && query === REDUCED_MOTION_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const probeHeight = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("ws-sticky-goal__probe") ? 56 : 0;
      });
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 500 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 100 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 500, 672),
    );
    const slot = await mountHeading("fade");
    const title = () =>
      overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="expanded"] .ws-sticky-goal__title',
      )!;
    try {
      await waitFor(() => expect(title().style.webkitLineClamp).toBe("2"));
      await act(() => vi.advanceTimersByTimeAsync(550));
      // Two lines move the threshold: an exit distance measured through both
      // of them.
      const exit = titleExitDistance(14, null, 2);
      scroller.scrollTop = 100 - exit + 1;
      scroller.dispatchEvent(new Event("scroll"));
      await nextFrame();
      await nextFrame();
      expect(title().style.transform).toBe("translateY(0px) scale(1)");
      expect(title().style.webkitLineClamp).toBe("2");

      scroller.scrollTop = 100 - exit;
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(() =>
        expect(root()!.getAttribute("data-collapsed")).toBe("true"),
      );
      // Reduced motion removes the animation, not the stepped endpoints.
      const stepped = title().style.transform.match(/scale\(([-\d.]+)\)/)!;
      expect(Number(stepped[1])).toBeCloseTo(anchoredTitleScale(1));
      expect(title().style.webkitLineClamp).toBe("2");
      const height = headingHeight(14, false, 2, 0);
      expect(
        overlay()!.querySelector<HTMLElement>(".ws-sticky-goal__plate")!.style
          .transform,
      ).toBe(`scaleY(${anchoredHeight(14, null, 2) / height})`);
    } finally {
      probeHeight.mockRestore();
      slot.lifecycle.unmount();
    }
  },
);

it.each(["fade"] as const)(
  "keeps titles and backdrop stationary under reduced motion in %s mode",
  async (mode) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === REDUCED_MOTION_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 900, 672),
    );
    const header = document.querySelector("header")!;
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 900, 48),
    );
    vi.spyOn(
      header.querySelector(".bb-thread-title")!,
      "getBoundingClientRect",
    ).mockReturnValue(new DOMRect(0, 0, 80, 48));
    vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
      new DOMRect(700, 0, 100, 48),
    );
    const slot = await mountHeading(mode);
    const groups = () => [
      ...overlay()!.querySelectorAll<HTMLElement>(".ws-goal-overlay__group"),
    ];
    await waitFor(() => expect(groups()).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(550));
    const transforms = groups().map((group) => group.style.transform);
    const plate = overlay()!.querySelector<HTMLElement>(
      ".ws-sticky-goal__plate",
    )!;
    const plateTransform = plate.style.transform;
    expect(transforms).toEqual([
      "translateY(11.9px) scale(1)",
      "translateY(0px) scale(1)",
    ]);
    scroller.scrollTop = 550;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() => {
      const opacity = Number(groups()[1]!.style.opacity);
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThan(1);
    });
    expect(groups().map((group) => group.style.transform)).toEqual(transforms);
    expect(plate.style.transform).toBe(plateTransform);
    expect(
      overlay()!
        .querySelector<HTMLElement>(".ws-goal-background")!
        .style.getPropertyValue("--ws-plate-fade-scale"),
    ).toBe("1");
    slot.lifecycle.unmount();
  },
);

it.each([false, true])(
  "steps an anchored backdrop at the scroll threshold (reduced motion %s)",
  async (reduced) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: reduced && query === REDUCED_MOTION_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 900, 672),
    );
    const slot = await mountHeading("scroll");
    const groups = () => [
      ...overlay()!.querySelectorAll<HTMLElement>(".ws-goal-overlay__group"),
    ];
    const plate = () =>
      overlay()!.querySelector<HTMLElement>(".ws-sticky-goal__plate")!;
    const title = () =>
      overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="expanded"] .ws-sticky-goal__title',
      )!;
    const band = () =>
      overlay()!.querySelector<HTMLElement>(".ws-sticky-goal")!;
    const drawnPlate = () =>
      Number(
        band().style.getPropertyValue("--ws-plate-draw").replace("px", ""),
      );
    const fadeScale = () =>
      Number(
        overlay()!
          .querySelector<HTMLElement>(".ws-goal-background")!
          .style.getPropertyValue("--ws-plate-fade-scale"),
      );
    const exit = titleExitDistance(14, null, 1);
    await waitFor(() => expect(groups()).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(550));
    const expandedHeight = headingHeight(14, false, 1, 0);
    expect(plate().style.transform).toBe("scaleY(1)");
    expect(scroller.style.scrollPaddingTop).toBe(`${expandedHeight}px`);

    // Inside the threshold the header is untouched by the scroll position.
    scroller.scrollTop = 600 - (exit - 1);
    scroller.dispatchEvent(new Event("scroll"));
    await nextFrame();
    await nextFrame();
    expect(title().style.transform).toBe("translateY(0px) scale(1)");
    expect(groups().map((group) => Number(group.style.opacity))).toEqual([
      1, 0,
    ]);
    expect(plate().style.transform).toBe("scaleY(1)");
    expect(scroller.style.scrollPaddingTop).toBe(`${expandedHeight}px`);
    expect(band().hasAttribute("data-ws-edge")).toBe(true);
    expect(drawnPlate()).toBe(expandedHeight);
    expect(fadeScale()).toBe(ANCHORED_FEATHER);

    scroller.scrollTop = 600 - exit - 1;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(root()!.getAttribute("data-collapsed")).toBe("true"),
    );
    const finalY = 14 * (ANCHORED_PAD - PAD_TOP);
    const finalTransform = title().style.transform.match(
      /translateY\(([-\d.]+)px\) scale\(([-\d.]+)\)/,
    )!;
    expect(Number(finalTransform[1])).toBeCloseTo(finalY);
    expect(Number(finalTransform[2])).toBeCloseTo(anchoredTitleScale(1));
    expect(groups().map((group) => Number(group.style.opacity))).toEqual([
      1, 0,
    ]);
    const compactHeight = anchoredHeight(14, null);
    expect(plate().style.transform).toBe(
      `scaleY(${compactHeight / expandedHeight})`,
    );
    expect(scroller.style.scrollPaddingTop).toBe(`${compactHeight}px`);
    expect(
      Number(
        band().style.getPropertyValue("--ws-plate-draw").replace("px", ""),
      ),
    ).toBe(compactHeight);
    slot.lifecycle.unmount();
  },
);

it.each(["fade", "scroll"] as const)(
  "starts fully compact in %s mode when the timeline is short",
  async (mode) => {
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 900, 300),
    );
    const slot = await mountHeading(mode);
    await waitFor(() => {
      const groups = overlay()!.querySelectorAll<HTMLElement>(
        ".ws-goal-overlay__group",
      );
      expect([...groups].map((group) => Number(group.style.opacity))).toEqual([
        1, 0,
      ]);
    });
    expect(root()!.getAttribute("data-collapsed")).toBe("true");
    expect(
      Number(
        overlay()!.querySelector<HTMLElement>(".ws-sticky-goal__plate")!.style
          .opacity,
      ),
    ).toBe(1);
    slot.lifecycle.unmount();
  },
);

it("falls back to the body when the sliding surface is missing", async () => {
  paneFixture({ recap: false });
  document.querySelector("main")!.removeAttribute("data-sidebar");
  const slot = await mountHeading();
  await waitFor(() => expect(overlay()).not.toBeNull());
  expect(overlay()!.parentElement).toBe(document.body);
  slot.lifecycle.unmount();
});

it("does not scan for a scroller after unrelated DOM updates", async () => {
  paneFixture({ recap: false });
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  const stream = document.createElement("p");
  column.append(stream);
  const slot = await mountHeading();
  await waitFor(() => expect(root()).not.toBeNull());
  const composer = document.querySelector<HTMLElement>("[data-app-composer]")!;
  const composerText = document.createElement("div");
  composer.append(composerText);
  const sidebar = document.createElement("aside");
  document.body.append(sidebar);
  const queries = vi.spyOn(document, "querySelectorAll");
  const scans = () =>
    queries.mock.calls.filter(
      ([selector]) => selector === "[data-thread-window] .thread-scrollbar",
    ).length;
  const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
  await flush();
  queries.mockClear();

  try {
    for (const value of ["H", "He", "Hel"]) {
      composerText.textContent = value;
      await flush();
    }
    const composerScans = scans();
    for (const label of ["One", "Two"]) {
      sidebar.append(document.createTextNode(label));
      await flush();
    }
    const sidebarScans = scans() - composerScans;
    const beforeStreaming = scans();
    for (const chunk of ["Working", " on", " the", " answer"]) {
      stream.append(document.createTextNode(chunk));
      await flush();
    }
    const streamingScans = scans() - beforeStreaming;

    expect({ composerScans, sidebarScans, streamingScans }).toEqual({
      composerScans: 0,
      sidebarScans: 0,
      streamingScans: 0,
    });
  } finally {
    queries.mockRestore();
    slot.lifecycle.unmount();
  }
});

it("does not search streamed message or composer markup for a scroller", async () => {
  paneFixture({ recap: false });
  const column = document.querySelector<HTMLElement>('[data-test="column"]')!;
  const slot = await mountHeading();
  await waitFor(() => expect(root()).not.toBeNull());
  const composer = document.querySelector<HTMLElement>("[data-app-composer]")!;
  const queries = vi.spyOn(Element.prototype, "querySelector");
  const searches = () =>
    queries.mock.calls.filter(([selector]) => selector === ".thread-scrollbar")
      .length;
  const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
  await flush();
  queries.mockClear();
  try {
    for (const words of ["Working", "on the", "answer"]) {
      const paragraph = document.createElement("p");
      paragraph.innerHTML = `<strong>${words}</strong> <code>x</code>`;
      column.append(paragraph);
      const draft = document.createElement("div");
      draft.innerHTML = `<span>${words}</span>`;
      composer.append(draft);
      await flush();
    }
    expect(searches()).toBe(0);
    // A pane added beside the timeline is still searched, and found.
    const pane = document.createElement("div");
    pane.innerHTML =
      "<div data-thread-window><div class='thread-scrollbar'><div><div data-scroll-attached></div></div></div></div>";
    document.querySelector("main")!.append(pane);
    await waitFor(() => expect(root()).toBeNull());
    expect(searches()).toBeGreaterThan(0);
  } finally {
    queries.mockRestore();
    slot.lifecycle.unmount();
  }
});

it("coalesces pane replacements before measuring the message scroller", async () => {
  paneFixture({ recap: false });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const request = vi.fn((callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const queries = vi.spyOn(document, "querySelectorAll");
  const slot = await mountHeading();
  try {
    expect(root()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    const scroller = document.querySelector('[data-test="messages"]')!;
    await act(async () => {
      scroller.innerHTML = "<div><div data-scroll-attached>Loading</div></div>";
      await Promise.resolve();
      scroller.innerHTML =
        "<div><div data-scroll-attached data-test='final-column'>Ready</div></div>";
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      queries.mock.calls.filter(
        ([selector]) => selector === "[data-thread-window] .thread-scrollbar",
      ),
    ).toHaveLength(0);
    await act(async () => {
      const callback = frames.get(1)!;
      frames.delete(1);
      callback(16);
    });
    expect(root()?.parentElement?.dataset.test).toBe("final-column");
    expect(
      queries.mock.calls.filter(
        ([selector]) => selector === "[data-thread-window] .thread-scrollbar",
      ),
    ).toHaveLength(1);
  } finally {
    queries.mockRestore();
    slot.lifecycle.unmount();
  }
});

it("cancels pending heading attachment when its overlay unmounts", async () => {
  paneFixture({ recap: false });
  const request = vi.fn(() => 42);
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const slot = await mountHeading();
  expect(request).toHaveBeenCalledTimes(1);
  expect(root()).toBeNull();
  slot.lifecycle.unmount();
  expect(cancel).toHaveBeenCalledWith(42);
  await act(async () => {
    document.querySelector('[data-test="column"]')!.remove();
    await Promise.resolve();
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(overlay()).toBeNull();
});

it("reattaches after scroller replacement and split-pane changes", async () => {
  paneFixture({ recap: false });
  const slot = await mountHeading();
  await waitFor(() => expect(root()).not.toBeNull());
  const original = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  const replacement = document.createElement("div");
  replacement.className = "thread-scrollbar";
  replacement.dataset.test = "replacement";
  replacement.innerHTML =
    "<div><div data-test='replacement-column' data-scroll-attached></div></div>";
  original.replaceWith(replacement);
  await waitFor(() =>
    expect(root()?.parentElement?.dataset.test).toBe("replacement-column"),
  );

  const secondPane = document.createElement("div");
  secondPane.innerHTML =
    "<div data-thread-window><div class='thread-scrollbar'><div><div data-scroll-attached></div></div></div></div>";
  document.querySelector("main")!.append(secondPane);
  await waitFor(() => expect(root()).toBeNull());
  secondPane.remove();
  await waitFor(() =>
    expect(root()?.parentElement?.dataset.test).toBe("replacement-column"),
  );
  slot.lifecycle.unmount();
});

it.each(["fade", "scroll"] as const)(
  "skips collapsed heading commits and follows reentry in %s mode",
  async (mode) => {
    paneFixture({ recap: false });
    const scroller = document.querySelector<HTMLElement>(
      '[data-test="messages"]',
    )!;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 900, 672),
    );
    const commits = vi.fn();
    const slot = await mountHeading(mode, null, commits);
    try {
      await waitFor(() =>
        expect(overlay()?.textContent).toContain("Ship the mobile polish"),
      );
      await act(() => vi.advanceTimersByTimeAsync(550));
      scroller.scrollTop = 350;
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(() =>
        expect(root()?.getAttribute("data-collapsed")).toBe("true"),
      );
      commits.mockClear();
      for (let step = 0; step < 20; step++) {
        await act(async () => {
          scroller.scrollTop = 340 - step * 5;
          scroller.dispatchEvent(new Event("scroll"));
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      expect(commits).not.toHaveBeenCalled();
      scroller.scrollTop = 590;
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(() =>
        expect(root()?.getAttribute("data-collapsed")).toBe("false"),
      );
      expect(commits.mock.calls.length).toBeGreaterThan(0);
      const expanded = overlay()!.querySelector<HTMLElement>(
        '[data-ws-heading="expanded"] .ws-goal-overlay__group',
      )!;
      expect(Number(expanded.style.opacity)).toBeGreaterThan(0);
    } finally {
      slot.lifecycle.unmount();
    }
  },
);

/** A scroller whose height and position the test moves. */
function movableScroller() {
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  const metrics = { height: 2000, fromBottom: 0 };
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, get: () => metrics.height },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: {
      configurable: true,
      get: () => metrics.height - 400 - metrics.fromBottom,
      set: () => {},
    },
  });
  const move = (next: Partial<typeof metrics>) =>
    act(async () => {
      Object.assign(metrics, next);
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  return { scroller, metrics, move };
}

/** Room for the minimized title in the title bar, between title and actions. */
function titleBarRoom() {
  const header = document.querySelector("header")!;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 48),
  );
  vi.spyOn(
    header.querySelector(".bb-thread-title")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 0, 80, 48));
  vi.spyOn(header.lastElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 48),
  );
}

it.each([
  ["fade", "the title bar"],
  ["scroll", "the title bar"],
  ["fade", "the timeline"],
  ["scroll", "the timeline"],
] as const)(
  "does not commit while a streaming reply grows the timeline under a reader at the bottom (%s, minimizing into %s)",
  async (mode, place) => {
    paneFixture({ recap: false });
    const { scroller, metrics, move } = movableScroller();
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 48, 900, 672),
    );
    if (place === "the title bar") titleBarRoom();
    const commits = vi.fn();
    const slot = await mountHeading(mode, null, commits);
    try {
      await waitFor(() =>
        expect(overlay()?.textContent).toContain("Ship the mobile polish"),
      );
      expect(
        overlay()!
          .querySelector('[data-ws-heading="expanded"]')!
          .hasAttribute("data-ws-anchored"),
      ).toBe(place === "the timeline");
      await act(() => vi.advanceTimersByTimeAsync(550));
      await move({});
      commits.mockClear();
      for (let line = 0; line < 10; line++)
        await move({ height: metrics.height + 40 });
      expect(commits).not.toHaveBeenCalled();
      // Scrolling up still moves the heading frame by frame in the bar, or
      // steps it once in the timeline.
      for (const fromBottom of [30, 60, 90]) await move({ fromBottom });
      expect(commits.mock.calls.length).toBeGreaterThan(0);
    } finally {
      slot.lifecycle.unmount();
    }
  },
);

it("commits an anchored heading only when scrolling crosses its step", async () => {
  paneFixture({ recap: false });
  const { scroller, move } = movableScroller();
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 900, 672),
  );
  const commits = vi.fn();
  const slot = await mountHeading("scroll", null, commits);
  try {
    await waitFor(() =>
      expect(overlay()?.textContent).toContain("Ship the mobile polish"),
    );
    // The title bar has no room for it, so the heading is anchored.
    expect(
      overlay()!
        .querySelector('[data-ws-heading="expanded"]')!
        .hasAttribute("data-ws-anchored"),
    ).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(550));
    await move({});
    commits.mockClear();
    const exit = titleExitDistance(14, null, 1);
    for (const fromBottom of [5, 10, 20, exit - 1]) await move({ fromBottom });
    expect(commits).not.toHaveBeenCalled();
    await move({ fromBottom: exit + 1 });
    await waitFor(() =>
      expect(root()?.getAttribute("data-collapsed")).toBe("true"),
    );
    expect(commits).toHaveBeenCalled();
  } finally {
    slot.lifecycle.unmount();
  }
});

it("hides the heading overlay when a clipping ancestor collapses the timeline pane despite the scroller's minimum width", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  const threadWindow = document.querySelector<HTMLElement>(
    "[data-thread-window]",
  )!;
  threadWindow.style.overflow = "clip";
  let scrollerWidth = 704;
  let windowWidth = 704;
  vi.spyOn(scroller, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(320, 48, scrollerWidth, 1036),
  );
  vi.spyOn(threadWindow, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(320, 48, windowWidth, 1036),
  );
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
  type Observer = {
    callback: ResizeObserverCallback;
    targets: Element[];
  };
  const observers: Observer[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      targets: Element[] = [];
      constructor(public callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const live = renderSlot(
    { component: StickyGoalHeader },
    {},
    {
      context: { threadId: "t1", projectId: "proj_1" },
      sidebarThreads: {
        sections: [],
        threads: [sidebarThread("t1", { title: "Ship the mobile polish" })],
      },
      rpc: {
        state: () => emptyState(),
        prefs: () => ({
          prefs: parsePrefs({ threads: { headingTransition: "fade" } }),
        }),
      },
    },
  );
  const fireWindowResize = async () => {
    const observer = observers.find((item) =>
      item.targets.includes(threadWindow),
    )!;
    expect(observer).toBeDefined();
    await act(async () =>
      observer.callback(
        [
          {
            target: threadWindow,
            contentRect: new DOMRect(0, 0, windowWidth, 1036),
          } as unknown as ResizeObserverEntry,
        ],
        observer as unknown as ResizeObserver,
      ),
    );
    await nextFrame();
  };
  try {
    await waitFor(() =>
      expect(overlay()?.querySelector(".ws-goal-background")).not.toBeNull(),
    );
    const reservedGap = (root() as HTMLElement).style.marginBottom;
    // Partially clipped narrower than the scroller's 24px grid minimum width:
    // the background clips to the visible window instead of bleeding over it.
    scrollerWidth = 24;
    windowWidth = 12;
    await fireWindowResize();
    expect(
      overlay()!.querySelector<HTMLElement>(".ws-goal-background")!.style.width,
    ).toBe("12px");
    // Fully collapsed to 0px while the scroller stays 24px wide (BB maximizing
    // a browser tab): nothing renders in the overlay, and the column gap stays.
    windowWidth = 0;
    await fireWindowResize();
    expect(overlay()!.children).toHaveLength(0);
    expect((root() as HTMLElement).style.marginBottom).toBe(reservedGap);
    // Restoring the split brings the heading back cleanly.
    scrollerWidth = 704;
    windowWidth = 704;
    await fireWindowResize();
    expect(
      overlay()!.querySelector<HTMLElement>(".ws-goal-background")!.style.width,
    ).toBe("704px");
  } finally {
    live.lifecycle.unmount();
  }
});

it("hides the heading overlay while the split pane is inert or transparent and restores it when visible again", async () => {
  paneFixture({ recap: false });
  const scroller = document.querySelector<HTMLElement>(
    '[data-test="messages"]',
  )!;
  const pane = document.querySelector<HTMLElement>("[data-split-pane-id]")!;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    new DOMRect(320, 48, 704, 1036),
  );
  const slot = await mountHeading("fade");
  try {
    await waitFor(() =>
      expect(overlay()?.querySelector(".ws-goal-background")).not.toBeNull(),
    );
    // BB marks the collapsed split pane inert as soon as Maximize pane starts.
    await act(async () => {
      pane.setAttribute("inert", "");
    });
    await nextFrame();
    expect(overlay()!.children).toHaveLength(0);
    // Removing inert restores the heading.
    await act(async () => {
      pane.removeAttribute("inert");
    });
    await nextFrame();
    expect(overlay()!.querySelector(".ws-goal-background")).not.toBeNull();
    // Fading the pane to opacity 0 also hides the heading.
    await act(async () => {
      pane.style.opacity = "0";
    });
    await nextFrame();
    expect(overlay()!.children).toHaveLength(0);
    await act(async () => {
      pane.style.opacity = "1";
    });
    await nextFrame();
    expect(overlay()!.querySelector(".ws-goal-background")).not.toBeNull();
  } finally {
    slot.lifecycle.unmount();
  }
});
