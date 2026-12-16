// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  revealThreadRow,
  workstreamPathForThread,
} from "../../../src/app/sidebar/revealActive.ts";
import type { WorkstreamNode } from "../../../src/domain/groups.ts";
import type { WorkstreamThread } from "../../../src/domain/project.ts";
import type { RowLocation } from "../../../src/app/sidebar/rows.ts";
import { section, sidebarThread } from "../fixtures.ts";
import { mount } from "../sidebar-fixture.tsx";

/** The scroll region's height, from the top of the viewport. */
const VIEW_HEIGHT = 200;
const ROW_HEIGHT = 28;

/**
 * Gives jsdom a layout: `scroller` shows `VIEW_HEIGHT` pixels and tracks
 * `scrollTop`, and each element `place` names sits at a fixed offset in the
 * scrolled content (or, with `sticky`, at a fixed place in the view).
 */
function layOut(scroller: HTMLElement) {
  let scrollTop = 0;
  scroller.style.overflowY = "auto";
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: VIEW_HEIGHT },
    clientTop: { configurable: true, value: 0 },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    },
  });
  scroller.getBoundingClientRect = () => rect(0, VIEW_HEIGHT);
  const place = (
    element: Element,
    top: number,
    height = ROW_HEIGHT,
    sticky = false,
  ) => {
    element.getBoundingClientRect = () =>
      rect(sticky ? top : top - scrollTop, height);
    element.getClientRects = () =>
      [element.getBoundingClientRect()] as unknown as DOMRectList;
  };
  return { place, scrollTop: () => scrollTop };
}

const rect = (top: number, height: number) =>
  ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 200,
    width: 200,
    x: 0,
    y: top,
  }) as DOMRect;

/** A drawn row for `id` at `location`, as `Row` marks it. */
function row(
  id: string,
  parent: Element,
  location: RowLocation = "group",
): HTMLElement {
  const element = document.createElement("div");
  element.className = "ws-row";
  element.dataset.rowLocation = location;
  const anchor = document.createElement("a");
  anchor.dataset.sidebarThreadId = id;
  element.append(anchor);
  parent.append(element);
  return element;
}

describe("revealThreadRow", () => {
  let list: HTMLElement;
  let layout: ReturnType<typeof layOut>;
  beforeEach(() => {
    const scroller = document.createElement("div");
    list = document.createElement("div");
    scroller.append(list);
    document.body.append(scroller);
    layout = layOut(scroller);
  });
  afterEach(() => document.body.replaceChildren());

  it("leaves a row already in view where it is", () => {
    layout.place(row("a", list), 100);
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(0);
  });

  it("scrolls just far enough to bring a row below the view into it", () => {
    layout.place(row("a", list), 400);
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(400 + ROW_HEIGHT - VIEW_HEIGHT + 8);
  });

  it("counts a row under the sticky plate as hidden and scrolls it below", () => {
    const plate = document.createElement("div");
    plate.className = "ws-up-next-sticky";
    list.append(plate);
    layout.place(plate, 0, 60, true);
    layout.place(row("a", list), 330);
    list.parentElement!.scrollTop = 300;
    revealThreadRow(list, "a");
    // The row sat at 30, under the plate's 60px; it now sits 8px below it.
    expect(layout.scrollTop()).toBe(300 - (60 - 30) - 8);
  });

  it("counts a row in the fade below the plate as under it", () => {
    const plate = document.createElement("div");
    plate.className = "ws-up-next-sticky";
    plate.style.setProperty("--ws-up-next-heading-gap", "8px");
    list.append(plate);
    layout.place(plate, 0, 60, true);
    layout.place(row("a", list), 362);
    list.parentElement!.scrollTop = 300;
    revealThreadRow(list, "a");
    // The row sat at 62, inside the fade that ends at 68.
    expect(layout.scrollTop()).toBe(300 - (68 - 62) - 8);
  });

  it("reveals the workstream row even while an overlay copy is in view", () => {
    const plate = document.createElement("div");
    plate.className = "ws-up-next-sticky";
    list.append(plate);
    layout.place(plate, 0, 60, true);
    layout.place(row("a", plate, "up-next"), 20, ROW_HEIGHT, true);
    layout.place(row("a", list, "recent"), 80);
    layout.place(row("a", list), 600);
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(600 + ROW_HEIGHT - VIEW_HEIGHT + 8);
  });

  it("leaves the list alone for a thread drawn only in overlays", () => {
    layout.place(row("a", list, "pinned"), 600);
    layout.place(row("a", list, "recent"), 900);
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(0);
  });

  it("scrolls to whichever of the thread's rows is nearest", () => {
    layout.place(row("a", list), 900);
    layout.place(row("a", list, "snoozed"), 300);
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(300 + ROW_HEIGHT - VIEW_HEIGHT + 8);
  });

  it("ignores rows in a closing fold and rows not drawn", () => {
    const closing = document.createElement("div");
    closing.dataset.presence = "leave";
    list.append(closing);
    layout.place(row("a", closing), 500);
    row("a", list); // Not laid out: no client rects, as for `display: none`.
    revealThreadRow(list, "a");
    expect(layout.scrollTop()).toBe(0);
  });

  it("ignores the plate when sticky mode is disabled on a short viewport", () => {
    const plate = document.createElement("div");
    plate.className = "ws-up-next-sticky";
    list.setAttribute("data-sticky-plate-disabled", "");
    list.append(plate);
    layout.place(plate, 0, 120, true);
    layout.place(row("a", list), 330);
    list.parentElement!.scrollTop = 300;
    revealThreadRow(list, "a");
    // Row sits at 30px from top, already in view because the plate is not sticky.
    expect(layout.scrollTop()).toBe(300);
  });

  it("uses the host scroll element without calling getComputedStyle up the ancestors", () => {
    const scroller = list.parentElement!;
    layout.place(row("a", list), 400);
    const computed = vi.spyOn(window, "getComputedStyle");
    revealThreadRow(list, "a", scroller);
    expect(layout.scrollTop()).toBe(400 + ROW_HEIGHT - VIEW_HEIGHT + 8);
    expect(computed).not.toHaveBeenCalled();
  });
});

describe("workstreamPathForThread", () => {
  const node = (
    id: string,
    options: {
      rowIds?: string[];
      inline?: boolean;
      workstreams?: WorkstreamNode<WorkstreamThread>[];
    } = {},
  ): WorkstreamNode<WorkstreamThread> => ({
    id,
    name: id,
    label: id,
    workstreamId: id,
    parentWorkstreamId: null,
    hasSection: true,
    focused: false,
    total: options.rowIds?.length ?? 0,
    needsYou: 0,
    lastActiveAt: 0,
    sectionIds: [id],
    inline: options.inline,
    rows: (options.rowIds ?? []).map((threadId) => ({
      thread: sidebarThread(threadId, { sectionId: id }),
      depth: 0,
      hasChildren: false,
      workstreamId: id,
      needsYou: false,
    })),
    workstreams: options.workstreams ?? [],
  });

  it("skips inline workstreams and returns only collapsible headers along the path", () => {
    const inlineLeaf = node("app", { rowIds: ["t-inline"], inline: true });
    const nestedLeaf = node("cli", { rowIds: ["t-nested"] });
    const root = node("studio", { workstreams: [inlineLeaf, nestedLeaf] });

    expect(workstreamPathForThread(root, "t-inline")?.map((n) => n.id)).toEqual(
      ["studio"],
    );
    expect(workstreamPathForThread(root, "t-nested")?.map((n) => n.id)).toEqual(
      ["studio", "cli"],
    );
    expect(workstreamPathForThread(root, "missing")).toBeNull();
  });
});

describe("the thread list", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /**
   * Thirty rows in Alpha, then Beta's row at the bottom, each row placed
   * by its index among the drawn rows.
   */
  async function mountTall(
    shift = { px: 0 },
    settings: Record<string, boolean> = {},
    activeThreadId: string | null = null,
  ) {
    const threads = [
      ...Array.from({ length: 30 }, (_, index) =>
        sidebarThread(`alpha-${index}`, {
          sectionId: "sec_a",
          title: `Alpha ${index}`,
        }),
      ),
      // The newest, so Recents lists it first.
      sidebarThread("beta", {
        sectionId: "sec_b",
        title: "Beta task",
        latestAttentionAt: Date.now() + 1000,
        updatedAt: Date.now() + 1000,
      }),
    ];
    const layout = layOut(document.body);
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return [this.getBoundingClientRect()] as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (!this.classList.contains("ws-row")) return rect(0, 0);
        const rows = [...document.querySelectorAll(".ws-row")];
        return rect(
          rows.indexOf(this) * ROW_HEIGHT + shift.px - layout.scrollTop(),
          ROW_HEIGHT,
        );
      },
    );
    const slot = await mount(threads, {
      activeThreadId,
      sections: [section("sec_a", "Alpha"), section("sec_b", "Beta")],
      settings,
    });
    await slot.findAllByRole("link", { name: /Beta task/ });
    return { slot, layout };
  }

  it("scrolls a thread opened below the view into it", async () => {
    const { slot, layout } = await mountTall();
    expect(layout.scrollTop()).toBe(0);
    act(() => slot.selectThread("beta"));
    await waitFor(() => expect(layout.scrollTop()).toBeGreaterThan(0));
    const beta = slot
      .getByRole("link", { name: /Beta task/ })
      .closest(".ws-row")!
      .getBoundingClientRect();
    expect(beta.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("scrolls to the workstream row when Recents shows the thread in view", async () => {
    const { slot, layout } = await mountTall(undefined, { showRecent: true });
    const copies = await waitFor(() => {
      const links = slot.getAllByRole("link", { name: /Beta task/ });
      expect(links).toHaveLength(2);
      return links;
    });
    expect(copies[0]!.closest(".ws-row")!.getBoundingClientRect().top).toBe(0);
    act(() => slot.selectThread("beta"));
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const inWorkstream = copies[1]!.closest(".ws-row")!.getBoundingClientRect();
    expect(inWorkstream.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("keeps the row in view while the list settles, until the user scrolls", async () => {
    const resized = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
        }
        observe() {
          resized.add(this.callback);
        }
        unobserve() {}
        disconnect() {
          resized.delete(this.callback);
        }
      },
    );
    const shift = { px: 0 };
    const { slot, layout } = await mountTall(shift);
    act(() => slot.selectThread("beta"));
    const revealed = layout.scrollTop();
    expect(revealed).toBeGreaterThan(0);

    // A band opens above, pushing the row out of view.
    shift.px = 100;
    for (const callback of resized) callback();
    expect(layout.scrollTop()).toBe(revealed + 100);

    fireEvent.wheel(document.body);
    shift.px = 200;
    for (const callback of resized) callback();
    expect(layout.scrollTop()).toBe(revealed + 100);
  });

  it("expands a collapsed workstream before scrolling an opened thread into view", async () => {
    const { slot, layout } = await mountTall();
    fireEvent.click(slot.getByRole("button", { name: "Collapse Beta" }));
    await waitFor(() =>
      expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull(),
    );
    act(() => slot.selectThread("beta"));
    await waitFor(() =>
      expect(slot.getByRole("link", { name: /Beta task/ })).toBeTruthy(),
    );
    expect(
      slot
        .getByRole("button", { name: "Collapse Beta" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const beta = slot
      .getByRole("link", { name: /Beta task/ })
      .closest(".ws-row")!
      .getBoundingClientRect();
    expect(beta.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("expands a collapsed workstream and scrolls to its row even when Recents shows the thread in view", async () => {
    const { slot, layout } = await mountTall(undefined, { showRecent: true });
    await waitFor(() =>
      expect(slot.getAllByRole("link", { name: /Beta task/ })).toHaveLength(2),
    );
    fireEvent.click(slot.getByRole("button", { name: "Collapse Beta" }));
    await waitFor(() =>
      expect(slot.getAllByRole("link", { name: /Beta task/ })).toHaveLength(1),
    );
    act(() => slot.selectThread("beta"));
    const copies = await waitFor(() => {
      const links = slot.getAllByRole("link", { name: /Beta task/ });
      expect(links).toHaveLength(2);
      return links;
    });
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const inWorkstream = copies[1]!.closest(".ws-row")!.getBoundingClientRect();
    expect(inWorkstream.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("keeps the already-open thread's workstream collapsed when the user collapses it", async () => {
    const { slot } = await mountTall();
    act(() => slot.selectThread("beta"));
    await waitFor(() =>
      expect(slot.getByRole("link", { name: /Beta task/ })).toBeTruthy(),
    );
    fireEvent.click(slot.getByRole("button", { name: "Collapse Beta" }));
    await waitFor(() =>
      expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull(),
    );
    expect(
      slot
        .getByRole("button", { name: "Expand Beta" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("expands both a collapsed parent group and nested workstream before scrolling", async () => {
    const workstream = (id: string, name: string, parentId: string | null) => ({
      id,
      name,
      description: "",
      parentId,
      aliases: [],
    });
    const tree = {
      workstreams: [
        workstream("va", "Beacon", null),
        workstream("auto", "Automations", "va"),
        workstream("alerts", "Alert Investigations", "auto"),
        workstream("cli", "CLI", "auto"),
      ],
      groups: {
        sec_alerts: "alerts",
        sec_cli: "cli",
      },
      layout: [
        {
          workstreamId: "auto",
          name: "Automations",
          prefix: ["Beacon"],
          lists: false,
          total: 6,
          children: [
            {
              workstreamId: "alerts",
              name: "Alert Investigations",
              prefix: [],
              lists: true,
              total: 3,
              children: [],
            },
            {
              workstreamId: "cli",
              name: "CLI",
              prefix: [],
              lists: true,
              total: 3,
              children: [],
            },
          ],
        },
      ],
    };
    const threads = [
      ...Array.from({ length: 20 }, (_, index) =>
        sidebarThread(`alpha-${index}`, {
          sectionId: "sec_a",
          title: `Alpha ${index}`,
        }),
      ),
      sidebarThread("alerts-1", {
        sectionId: "sec_alerts",
        title: "Alerts 1",
      }),
      sidebarThread("alerts-2", {
        sectionId: "sec_alerts",
        title: "Alerts 2",
      }),
      sidebarThread("alerts-3", {
        sectionId: "sec_alerts",
        title: "Alerts 3",
      }),
      sidebarThread("cli-1", { sectionId: "sec_cli", title: "CLI 1" }),
      sidebarThread("cli-2", { sectionId: "sec_cli", title: "CLI 2" }),
      sidebarThread("cli-3", { sectionId: "sec_cli", title: "CLI 3" }),
    ];
    const layout = layOut(document.body);
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return [this.getBoundingClientRect()] as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (!this.classList.contains("ws-row")) return rect(0, 0);
        const rows = [...document.querySelectorAll(".ws-row")];
        return rect(
          rows.indexOf(this) * ROW_HEIGHT - layout.scrollTop(),
          ROW_HEIGHT,
        );
      },
    );
    const slot = await mount(threads, {
      activeThreadId: null,
      sections: [
        section("sec_a", "Alpha"),
        section("sec_alerts", "Beacon › Automations › Alert Investigations"),
        section("sec_cli", "Beacon › Automations › CLI"),
      ],
      tree,
      settings: { showRecent: false, showUpNext: false },
    });
    await slot.findByRole("link", { name: /CLI 3/ });

    // Collapse the nested workstream first, then its parent group.
    fireEvent.click(slot.getByRole("button", { name: "Collapse CLI" }));
    await waitFor(() =>
      expect(slot.queryByRole("link", { name: /CLI 3/ })).toBeNull(),
    );
    fireEvent.click(
      slot.getByRole("button", { name: "Collapse Beacon › Automations" }),
    );
    await waitFor(() =>
      expect(slot.queryByRole("button", { name: "Expand CLI" })).toBeNull(),
    );

    act(() => slot.selectThread("cli-3"));
    await waitFor(() =>
      expect(slot.getByRole("link", { name: /CLI 3/ })).toBeTruthy(),
    );
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const cli = slot
      .getByRole("link", { name: /CLI 3/ })
      .closest(".ws-row")!
      .getBoundingClientRect();
    expect(cli.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("expands a collapsed lower-tier workstream when revealed in Focus mode, but keeps hidden lower workstreams closed", async () => {
    const threads = [
      ...Array.from({ length: 20 }, (_, index) =>
        sidebarThread(`zeta-${index}`, {
          sectionId: "sec_z",
          title: `Zeta ${index}`,
        }),
      ),
      sidebarThread("beta", { sectionId: "sec_b", title: "Beta task" }),
    ];
    const layout = layOut(document.body);
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return [this.getBoundingClientRect()] as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (!this.classList.contains("ws-row")) return rect(0, 0);
        const rows = [...document.querySelectorAll(".ws-row")];
        return rect(
          rows.indexOf(this) * ROW_HEIGHT - layout.scrollTop(),
          ROW_HEIGHT,
        );
      },
    );
    const slot = await mount(threads, {
      activeThreadId: null,
      sections: [section("sec_b", "Beta"), section("sec_z", "Zeta")],
      order: { workstreams: [], threads: {}, focused: ["sec_z"] },
      settings: { showRecent: false, showUpNext: false },
    });
    await slot.findByRole("region", { name: "Zeta" });

    // While other workstreams are hidden behind the focus toggle, opening an
    // unfocused thread leaves the toggle closed and the scroll position alone.
    act(() => slot.selectThread("beta"));
    expect(
      slot.getByRole("button", { name: /Show other workstreams/ }),
    ).toBeTruthy();
    expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull();
    expect(layout.scrollTop()).toBe(0);

    // Once other workstreams are revealed (starting collapsed), opening the
    // thread expands its lower workstream and scrolls it into view.
    act(() => slot.selectThread("zeta-0"));
    fireEvent.click(
      slot.getByRole("button", { name: /Show other workstreams/ }),
    );
    await slot.findByRole("button", { name: "Expand Beta" });
    expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull();

    act(() => slot.selectThread("beta"));
    await waitFor(() =>
      expect(slot.getByRole("link", { name: /Beta task/ })).toBeTruthy(),
    );
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const beta = slot
      .getByRole("link", { name: /Beta task/ })
      .closest(".ws-row")!
      .getBoundingClientRect();
    expect(beta.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("expands Dormant and the dormant workstream when a dormant thread is opened", async () => {
    const threads = [
      ...Array.from({ length: 20 }, (_, index) =>
        sidebarThread(`alpha-${index}`, {
          sectionId: "sec_a",
          title: `Alpha ${index}`,
        }),
      ),
      sidebarThread("dormant-1", {
        sectionId: "sec_b",
        title: "Dormant task",
        latestAttentionAt: Date.now() - 60 * 24 * 3_600_000,
      }),
    ];
    const layout = layOut(document.body);
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return [this.getBoundingClientRect()] as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (!this.classList.contains("ws-row")) return rect(0, 0);
        const rows = [...document.querySelectorAll(".ws-row")];
        return rect(
          rows.indexOf(this) * ROW_HEIGHT - layout.scrollTop(),
          ROW_HEIGHT,
        );
      },
    );
    const slot = await mount(threads, {
      activeThreadId: null,
      sections: [section("sec_a", "Alpha"), section("sec_b", "Beta")],
      settings: { showRecent: false, showUpNext: false },
    });
    await slot.findByRole("button", { name: /^Dormant/ });
    expect(slot.queryByRole("link", { name: /Dormant task/ })).toBeNull();

    act(() => slot.selectThread("dormant-1"));
    await waitFor(() =>
      expect(slot.getByRole("link", { name: /Dormant task/ })).toBeTruthy(),
    );
    expect(layout.scrollTop()).toBeGreaterThan(0);
    const rowBox = slot
      .getByRole("link", { name: /Dormant task/ })
      .closest(".ws-row")!
      .getBoundingClientRect();
    expect(rowBox.bottom).toBeLessThanOrEqual(VIEW_HEIGHT);
  });

  it("leaves the list alone when the Workstreams section itself is collapsed", async () => {
    const { slot, layout } = await mountTall();
    fireEvent.click(slot.getByRole("button", { name: "Workstreams" }));
    await waitFor(() =>
      expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull(),
    );
    act(() => slot.selectThread("beta"));
    expect(slot.queryByRole("link", { name: /Beta task/ })).toBeNull();
    expect(layout.scrollTop()).toBe(0);
  });

  it("skips ResizeObserver deliveries whose list height has not changed", async () => {
    const observers = new Set<(entries: ResizeObserverEntry[]) => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: (entries: ResizeObserverEntry[]) => void;
        constructor(callback: (entries: ResizeObserverEntry[]) => void) {
          this.callback = callback;
        }
        observe() {
          observers.add(this.callback);
        }
        unobserve() {}
        disconnect() {
          observers.delete(this.callback);
        }
      },
    );
    const shift = { px: 0 };
    const { slot, layout } = await mountTall(shift);
    act(() => slot.selectThread("beta"));
    const revealed = layout.scrollTop();
    expect(revealed).toBeGreaterThan(0);

    const rects = vi.spyOn(Element.prototype, "getClientRects");
    rects.mockClear();
    const entry = (height: number) =>
      [{ contentRect: { height } as DOMRectReadOnly }] as ResizeObserverEntry[];
    // Initial delivery matches the list's 0px jsdom height: no reveal runs.
    for (const cb of observers) cb(entry(0));
    expect(rects).not.toHaveBeenCalled();

    // Another unchanged-height delivery is also skipped.
    for (const cb of observers) cb(entry(0));
    expect(rects).not.toHaveBeenCalled();

    // Once the list actually grows, the observer reveals the row again.
    shift.px = 100;
    for (const cb of observers) cb(entry(100));
    expect(rects).toHaveBeenCalled();
    expect(layout.scrollTop()).toBe(revealed + 100);
  });

  it("animates scrolling a row into view and stops immediately on user wheel input", async () => {
    const originalAnimate = Element.prototype.animate;
    Element.prototype.animate = () => ({}) as Animation;
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
    try {
      const { slot, layout } = await mountTall(undefined, {
        showUpNext: false,
        showRecent: false,
      });
      expect(layout.scrollTop()).toBe(0);
      act(() => slot.selectThread("beta"));
      // Hasn't jumped straight to the final offset on frame 0.
      expect(layout.scrollTop()).toBe(0);

      // Advances smoothly over early frames without overshooting.
      act(() => vi.advanceTimersByTime(48));
      const mid = layout.scrollTop();
      expect(mid).toBeGreaterThan(0);
      const targetBottom = () =>
        slot.container
          .querySelector<HTMLElement>(
            '.ws-row[data-row-location="group"] a[data-sidebar-thread-id="beta"]',
          )!
          .closest(".ws-row")!
          .getBoundingClientRect().bottom;
      expect(targetBottom()).toBeGreaterThan(VIEW_HEIGHT);

      // Settles cleanly with the row in view.
      act(() => vi.advanceTimersByTime(600));
      const settled = layout.scrollTop();
      expect(settled).toBeGreaterThan(mid);
      expect(targetBottom()).toBeLessThanOrEqual(VIEW_HEIGHT);

      // Opening a thread above starts gliding back up, and wheel input halts it immediately.
      act(() => slot.selectThread("alpha-0"));
      act(() => vi.advanceTimersByTime(48));
      const returning = layout.scrollTop();
      expect(returning).toBeLessThan(settled);
      expect(returning).toBeGreaterThan(0);

      fireEvent.wheel(document.body);
      act(() => vi.advanceTimersByTime(600));
      expect(layout.scrollTop()).toBe(returning);
    } finally {
      vi.useRealTimers();
      if (originalAnimate) Element.prototype.animate = originalAnimate;
      else delete (Element.prototype as { animate?: unknown }).animate;
    }
  });

  it("snaps to the active thread on initial mount and animates subsequent switches", async () => {
    const originalAnimate = Element.prototype.animate;
    Element.prototype.animate = () => ({}) as Animation;
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
    try {
      const { slot, layout } = await mountTall(
        undefined,
        { showUpNext: false, showRecent: false },
        "beta",
      );
      // Initial mount snapped immediately without advancing rAF.
      expect(layout.scrollTop()).toBeGreaterThan(0);
      const betaRow = slot.container
        .querySelector<HTMLElement>(
          '.ws-row[data-row-location="group"] a[data-sidebar-thread-id="beta"]',
        )!
        .closest(".ws-row")!;
      expect(betaRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        VIEW_HEIGHT,
      );

      // Let mount-time fold animations finish, then switch threads: the switch
      // glides smoothly instead of snapping.
      act(() => vi.advanceTimersByTime(600));
      const beforeSwitch = layout.scrollTop();
      act(() => slot.selectThread("alpha-0"));
      expect(layout.scrollTop()).toBe(beforeSwitch);
      act(() => vi.advanceTimersByTime(48));
      const mid = layout.scrollTop();
      expect(mid).toBeLessThan(beforeSwitch);
      const alphaRow = slot.container
        .querySelector<HTMLElement>(
          '.ws-row[data-row-location="group"] a[data-sidebar-thread-id="alpha-0"]',
        )!
        .closest(".ws-row")!;
      expect(alphaRow.getBoundingClientRect().top).toBeLessThan(0);

      act(() => vi.advanceTimersByTime(600));
      expect(layout.scrollTop()).toBeLessThan(mid);
      expect(alphaRow.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      expect(alphaRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        VIEW_HEIGHT,
      );
    } finally {
      vi.useRealTimers();
      if (originalAnimate) Element.prototype.animate = originalAnimate;
      else delete (Element.prototype as { animate?: unknown }).animate;
    }
  });
});
