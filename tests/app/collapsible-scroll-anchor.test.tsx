// @vitest-environment jsdom
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachCollapsibleScrollAnchor,
  holdCollapsibleExpansion,
  resolveCollapsibleInteraction,
} from "../../src/app/collapsibleScrollAnchor.ts";
import { isProgrammaticEnhancedResponseScroll } from "../../src/app/postTurn/enhancedResponseScroll.ts";
import { createEnhancedResponseMotion } from "../../src/app/postTurn/enhancedResponseMotion.ts";
import { PrApprovalHistoryCard } from "../../src/app/prApproval/PrApprovalHistory.tsx";
import { PrReviewHistoryCard } from "../../src/app/prReview/PrReviewHistory.tsx";
import { ReviewTriageHistoryCard } from "../../src/app/reviewTriage/ReviewTriageHistory.tsx";
import type { PrApprovalHistory } from "../../src/server/prApproval/history.ts";
import type { PrReviewHistory } from "../../src/server/prReview/history.ts";
import type { ReviewTriageHistory } from "../../src/server/reviewTriage/history.ts";

installTestPluginRuntime();

/**
 * Miniature faithful `ResizeObserver` whose instances run strictly in
 * registration order when `flushResizeObservers()` is called, matching Chromium
 * firing BB's `PositionKeeper` observer before our collapsible anchor observer.
 */
class OrderedResizeObserver {
  static instances: OrderedResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;
  readonly targets = new Set<Element>();
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    OrderedResizeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
}

function flushResizeObservers(target: Element) {
  for (const instance of [...OrderedResizeObserver.instances]) {
    if (instance.disconnected || !instance.targets.has(target)) continue;
    instance.callback(
      [{ target } as ResizeObserverEntry],
      instance as unknown as ResizeObserver,
    );
  }
}

const originalResizeObserver = globalThis.ResizeObserver;

afterEach(() => {
  cleanup();
  OrderedResizeObserver.instances = [];
  globalThis.ResizeObserver = originalResizeObserver;
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

type RowModel = {
  id: string;
  el: HTMLElement;
  height: number;
};

/**
 * Builds a BB-shaped `.thread-scrollbar` + `PositionKeeper` harness supporting:
 * - Bottom-attached mode (`data-scroll-attached`)
 * - Detached anchor mode (anchored either to the collapsible's row or to a
 *   downstream row below it when the collapsible's row starts above the fold)
 * - Ordered `ResizeObserver` callbacks (BB first, plugin observers second)
 */
function createBbTimelineHarness(options: {
  clientHeight?: number;
  rows: { id: string; height: number }[];
  attached?: boolean;
  initialScrollTop?: number;
  anchorRowId?: string;
}) {
  globalThis.ResizeObserver =
    OrderedResizeObserver as unknown as typeof ResizeObserver;

  const clientHeight = options.clientHeight ?? 500;
  const scrollerTop = 40;
  const threadWindow = document.createElement("div");
  threadWindow.setAttribute("data-thread-window", "");
  const scroller = document.createElement("div");
  scroller.className = "thread-scrollbar";
  const wrapper = document.createElement("div");
  const column = document.createElement("div");
  const list = document.createElement("div");
  list.setAttribute("data-timeline-row-list", "top-level");
  column.append(list);
  wrapper.append(column);
  scroller.append(wrapper);
  threadWindow.append(scroller);
  document.body.append(threadWindow);

  const rows: RowModel[] = options.rows.map((spec) => {
    const el = document.createElement("div");
    el.dataset.timelineRowId = spec.id;
    list.append(el);
    return { id: spec.id, el, height: spec.height };
  });

  const totalHeight = () => rows.reduce((sum, r) => sum + r.height, 0);
  const maxScroll = () => Math.max(0, totalHeight() - clientHeight);
  const docTopOf = (row: RowModel) => {
    let y = 0;
    for (const r of rows) {
      if (r === row) return y;
      y += r.height;
    }
    return y;
  };

  let attached = options.attached ?? true;
  if (attached) column.setAttribute("data-scroll-attached", "");
  let scrollTop = options.initialScrollTop ?? (attached ? maxScroll() : 0);
  let ownScrollTop = scrollTop;
  let cachedMax = maxScroll();
  let inputOpen = false;
  let wheelCount = 0;
  let programmaticWheelCount = 0;
  const scrollHistory: number[] = [];

  for (const row of rows) {
    row.el.getBoundingClientRect = () =>
      new DOMRect(0, scrollerTop + docTopOf(row) - scrollTop, 760, row.height);
  }
  scroller.getBoundingClientRect = () =>
    new DOMRect(0, scrollerTop, 900, clientHeight);

  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, get: () => clientHeight },
    scrollHeight: { configurable: true, get: () => totalHeight() },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(maxScroll(), Number(value) || 0));
        scrollHistory.push(scrollTop);
      },
    },
  });

  type Anchor = { row: RowModel; offset: number };
  const captureAnchor = (): Anchor => {
    // Faithful to BB's capture(): first row intersecting viewport, preferring
    // the next visible row below if the first row starts above the viewport top.
    let firstIdx = rows.findIndex(
      (r) => docTopOf(r) + r.height - scrollTop > 0.5,
    );
    if (firstIdx < 0) firstIdx = rows.length - 1;
    let chosen = rows[firstIdx]!;
    if (docTopOf(chosen) - scrollTop < -0.5) {
      const next = rows[firstIdx + 1];
      if (next && docTopOf(next) - scrollTop < clientHeight) {
        chosen = next;
      }
    }
    return { row: chosen, offset: docTopOf(chosen) - scrollTop };
  };

  let anchor: Anchor | null = attached
    ? null
    : options.anchorRowId
      ? (() => {
          const row = rows.find((r) => r.id === options.anchorRowId)!;
          return { row, offset: docTopOf(row) - scrollTop };
        })()
      : captureAnchor();

  // Register BB's PositionKeeper ResizeObserver BEFORE any plugin observer.
  const bbObserver = new ResizeObserver(() => {
    cachedMax = maxScroll();
    if (attached) {
      scrollTop = cachedMax;
      ownScrollTop = scrollTop;
      return;
    }
    if (anchor) {
      const currentOffset = docTopOf(anchor.row) - scrollTop;
      const target = Math.max(
        0,
        Math.min(cachedMax, scrollTop + (currentOffset - anchor.offset)),
      );
      scrollTop = target;
      ownScrollTop = scrollTop;
    }
  });
  bbObserver.observe(column);

  scroller.addEventListener("wheel", () => {
    wheelCount += 1;
    if (isProgrammaticEnhancedResponseScroll(scroller)) {
      programmaticWheelCount += 1;
    }
    inputOpen = true;
  });

  scroller.addEventListener("scroll", () => {
    const t = scrollTop;
    const prev = ownScrollTop;
    if (Math.abs(t - prev) < 0.5) return;
    if (!inputOpen) {
      const nextMax = maxScroll();
      if (Math.abs(nextMax - cachedMax) >= 1 || attached) {
        cachedMax = nextMax;
        ownScrollTop = t;
        if (attached) {
          scrollTop = cachedMax;
          ownScrollTop = scrollTop;
        }
        return;
      }
    }
    const movingDown = t > prev;
    ownScrollTop = t;
    if (attached) {
      if (!movingDown && cachedMax - t > 4) {
        cachedMax = maxScroll();
        if (cachedMax - t > 4) {
          attached = false;
          column.removeAttribute("data-scroll-attached");
          anchor = captureAnchor();
        }
      }
    } else {
      cachedMax = maxScroll();
      if (anchor) {
        anchor.offset -= t - prev;
      }
      anchor = captureAnchor();
      if (cachedMax - t <= 4) {
        attached = true;
        column.setAttribute("data-scroll-attached", "");
        anchor = null;
      }
    }
    inputOpen = false;
  });

  /** Returns a geometry setter tied to a specific row's live `docTopOf(row)`. */
  const attachBoxInRow = (
    el: HTMLElement,
    row: RowModel,
    offsetInRow: () => number,
    height: () => number,
  ) => {
    el.getBoundingClientRect = () =>
      new DOMRect(
        0,
        scrollerTop + docTopOf(row) + offsetInRow() - scrollTop,
        720,
        height(),
      );
  };

  return {
    scroller,
    column,
    rows,
    attachBoxInRow,
    scrollTop: () => scrollTop,
    attached: () => attached,
    wheelCount: () => wheelCount,
    programmaticWheelCount: () => programmaticWheelCount,
    scrollHistory,
    setRowHeight: (row: RowModel, height: number) => {
      row.height = height;
    },
    flushLayout: () => flushResizeObservers(column),
  };
}

describe("collapsibleScrollAnchor", () => {
  it("keeps content above a native <details> fixed when expanding from a bottom-attached thread", async () => {
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 400 },
        { id: "r2", height: 400 },
      ],
      attached: true, // initial scrollTop = 300
    });
    const row = harness.rows[1]!;
    const host = document.createElement("div");
    host.setAttribute("data-ws-post-turn", "");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Checks";
    details.append(summary);
    host.append(details);
    row.el.append(host);

    harness.attachBoxInRow(
      details,
      row,
      () => 120,
      () => (details.open ? 320 : 40),
    );
    const cleanupAnchor = attachCollapsibleScrollAnchor(host);

    // Clicking <summary> natively flips details.open; mirror the height growth
    // synchronously as the browser layout does when details opens.
    summary.addEventListener("click", () => {
      const willOpen = !details.open;
      harness.setRowHeight(row, willOpen ? 680 : 400);
    });

    const topBefore = details.getBoundingClientRect().top;
    expect(harness.scrollTop()).toBe(300);
    expect(harness.attached()).toBe(true);

    fireEvent.click(summary);
    await Promise.resolve(); // microtask runs before ResizeObserver
    harness.flushLayout();

    expect(details.open).toBe(true);
    expect(harness.scrollTop()).toBe(300);
    expect(harness.attached()).toBe(false);
    expect(details.getBoundingClientRect().top).toBe(topBefore);
    // Avoided jumping to the new bottom (580) by lifting 5px and restoring.
    expect(harness.scrollHistory).toEqual([295, 300]);
    expect(harness.programmaticWheelCount()).toBe(harness.wheelCount());

    cleanupAnchor();
  });

  it("keeps content fixed when a short bottom-attached thread (scrollTop=0) overflows on expand", async () => {
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [{ id: "r1", height: 300 }],
      attached: true, // initial scrollTop = 0, max = 0
    });
    const row = harness.rows[0]!;
    const host = document.createElement("div");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Finding";
    details.append(summary);
    host.append(details);
    row.el.append(host);

    harness.attachBoxInRow(
      details,
      row,
      () => 100,
      () => (details.open ? 420 : 40),
    );
    const cleanupAnchor = attachCollapsibleScrollAnchor(host);

    summary.addEventListener("click", () => {
      const willOpen = !details.open;
      harness.setRowHeight(row, willOpen ? 680 : 300);
    });

    const topBefore = details.getBoundingClientRect().top;
    expect(harness.scrollTop()).toBe(0);

    fireEvent.click(summary);
    await Promise.resolve();
    harness.flushLayout();

    expect(details.open).toBe(true);
    expect(harness.scrollTop()).toBe(0);
    expect(harness.attached()).toBe(false);
    expect(details.getBoundingClientRect().top).toBe(topBefore);

    cleanupAnchor();
  });

  it("keeps content above fixed even when detached and BB anchored to a downstream row below", async () => {
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 700 },
        { id: "r2", height: 300 },
      ],
      attached: false,
      initialScrollTop: 350, // r1 top is -350 (above viewport), r2 top is +350 (in viewport) -> BB anchors to r2
      anchorRowId: "r2",
    });
    const row1 = harness.rows[0]!;
    const host = document.createElement("div");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Discussion";
    details.append(summary);
    host.append(details);
    row1.el.append(host);

    harness.attachBoxInRow(
      details,
      row1,
      () => 500,
      () => (details.open ? 260 : 40),
    );
    const cleanupAnchor = attachCollapsibleScrollAnchor(host);

    summary.addEventListener("click", () => {
      const willOpen = !details.open;
      harness.setRowHeight(row1, willOpen ? 920 : 700);
    });

    const topBefore = details.getBoundingClientRect().top;
    expect(topBefore).toBe(40 + 500 - 350);

    fireEvent.click(summary);
    await Promise.resolve();
    // BB's PositionKeeper shifts scrollTop down by +220 to keep r2 steady; our
    // ResizeObserver immediately restores scrollTop to 350 before paint.
    harness.flushLayout();

    expect(harness.scrollTop()).toBe(350);
    expect(details.getBoundingClientRect().top).toBe(topBefore);

    cleanupAnchor();
  });

  it("anchors bottom-positioned toggles (excerpt peek & PR description) to the top of their container", async () => {
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 400 },
        { id: "r2", height: 400 },
      ],
      attached: true, // initial scrollTop = 300
    });
    const row = harness.rows[1]!;
    const host = document.createElement("div");
    const excerpt = document.createElement("div");
    excerpt.setAttribute("data-doc-excerpt", "");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("data-doc-excerpt-toggle", "");
    excerpt.append(toggle);
    host.append(excerpt);
    row.el.append(host);

    let expanded = false;
    harness.attachBoxInRow(
      excerpt,
      row,
      () => 80,
      () => (expanded ? 400 : 120),
    );
    // The toggle sits at the BOTTOM of the excerpt, so its offset moves down
    // when the code above it grows!
    harness.attachBoxInRow(
      toggle,
      row,
      () => (expanded ? 450 : 170),
      () => 30,
    );
    const cleanupAnchor = attachCollapsibleScrollAnchor(host);

    toggle.addEventListener("click", () => {
      expanded = !expanded;
      toggle.setAttribute("aria-expanded", String(expanded));
      harness.setRowHeight(row, expanded ? 680 : 400);
    });

    const excerptTopBefore = excerpt.getBoundingClientRect().top;
    fireEvent.click(toggle);
    await Promise.resolve();
    harness.flushLayout();

    expect(harness.scrollTop()).toBe(300);
    expect(excerpt.getBoundingClientRect().top).toBe(excerptTopBefore);
    // Toggle itself was pushed DOWN by +280px along with content below.
    expect(toggle.getBoundingClientRect().top).toBe(40 + 400 + 450 - 300);

    cleanupAnchor();
  });

  it("holds reading position through async RPC expansion (inline file diff) and cancels on user scroll", async () => {
    vi.useFakeTimers();
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 700 },
        { id: "r2", height: 300 },
      ],
      attached: false,
      initialScrollTop: 350,
      anchorRowId: "r2",
    });
    const row1 = harness.rows[0]!;
    const host = document.createElement("div");
    const chip = document.createElement("button");
    chip.type = "button";
    chip.setAttribute("aria-expanded", "false");
    chip.setAttribute("data-ws-inline-diff-toggle", "");
    host.append(chip);
    row1.el.append(host);

    harness.attachBoxInRow(
      chip,
      row1,
      () => 480,
      () => 24,
    );
    const cleanupAnchor = attachCollapsibleScrollAnchor(host);

    chip.addEventListener("click", () => {
      chip.setAttribute("aria-expanded", "true");
      // Initial loading skeleton (+36px)
      harness.setRowHeight(row1, 736);
    });

    const chipTopBefore = chip.getBoundingClientRect().top;
    fireEvent.click(chip);
    await Promise.resolve();
    harness.flushLayout();
    expect(harness.scrollTop()).toBe(350);

    // 120ms later, async diff RPC completes and grows panel by another +300px.
    vi.advanceTimersByTime(120);
    harness.setRowHeight(row1, 1036);
    harness.flushLayout();
    expect(harness.scrollTop()).toBe(350);
    expect(chip.getBoundingClientRect().top).toBe(chipTopBefore);

    // Real user wheel input cancels the hold immediately.
    harness.scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 40 }));
    harness.setRowHeight(row1, 1136);
    const wheelsAfterUser = harness.wheelCount();
    harness.flushLayout();
    // Hold did not fight after user scroll.
    expect(harness.wheelCount()).toBe(wheelsAfterUser);

    cleanupAnchor();
  });

  it("ignores popovers, links, disabled buttons, and collapse clicks", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <details open><summary id="open-summary">Open</summary></details>
      <details><summary id="closed-summary"><a id="inner-link" href="https://example.com">Link</a></summary></details>
      <button id="popover" aria-expanded="false" aria-haspopup="dialog">Info</button>
      <button id="disabled" aria-expanded="false" disabled>Disabled</button>
      <button id="toggle-all" aria-expanded="false" data-doc-findings-toggle-all="">Expand all</button>
      <button id="pr-toggle" aria-expanded="false" data-ghpr-toggle="">Show full description</button>
      <div data-ws-expand-anchor="" id="anchor-box"><button id="bottom-btn" aria-expanded="false" data-ws-expand-anchor-toggle="">Show more</button></div>
    `;
    document.body.append(container);

    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#open-summary"),
        container,
      )?.kind,
    ).toBe("collapse");
    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#inner-link"),
        container,
      ),
    ).toBeNull();
    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#popover"),
        container,
      ),
    ).toBeNull();
    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#disabled"),
        container,
      ),
    ).toBeNull();
    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#toggle-all"),
        container,
      ),
    ).toMatchObject({ kind: "expand" });
    expect(
      resolveCollapsibleInteraction(
        container.querySelector("#bottom-btn"),
        container,
      ),
    ).toMatchObject({
      kind: "expand",
      anchor: container.querySelector("#anchor-box"),
    });
  });

  it("keeps Show agent response fixed above when disclosing from a bottom-attached pane", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 400 },
        { id: "r2", height: 400 },
      ],
      attached: true, // initial scrollTop = 300
    });
    const row = harness.rows[1]!;
    const host = document.createElement("div");
    const anchor = document.createElement("div");
    anchor.setAttribute("data-ws-post-turn-anchor", "");
    anchor.innerHTML = `<div data-ws-post-turn><section data-ws-enhanced-response></section><div><button data-ws-toggle-original></button></div></div>`;
    row.el.append(anchor, host);

    const toggle = anchor.querySelector<HTMLElement>(
      "[data-ws-toggle-original]",
    )!;
    harness.attachBoxInRow(
      toggle,
      row,
      () => 360,
      () => 24,
    );
    harness.attachBoxInRow(
      host,
      row,
      () => 392,
      () => 300,
    );

    const motion = createEnhancedResponseMotion({
      row: row.el,
      host,
      anchor,
      absorbed: [],
      threadId: "t1",
      turnId: "m1",
      arrive: false,
      alignment: () => null,
    });
    motion.mount(false, true);
    expect(host.style.display).toBe("none");

    const toggleTopBefore = toggle.getBoundingClientRect().top;
    // Simulate host height growing row when restored.
    harness.setRowHeight(row, 700);
    motion.disclose(true, true);
    harness.flushLayout();

    expect(host.style.display).toBe("");
    expect(harness.scrollTop()).toBe(300);
    expect(harness.attached()).toBe(false);
    expect(toggle.getBoundingClientRect().top).toBe(toggleTopBefore);
    motion.dispose();
  });

  it("keeps PrApprovalHistoryCard, PrReviewHistoryCard, and ReviewTriageHistoryCard fixed on expand", async () => {
    const approvalRecord: PrApprovalHistory = {
      kind: "pull-request-approval",
      id: "pa-1",
      at: 1,
      status: "answered",
      payload: {
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr-1",
            action: "create",
            repository: "acme/web",
            head: "feat",
            base: "main",
            title: "Ship feature",
            body: "Full body description",
            draft: false,
          },
        ],
      },
      result: {
        kind: "pull-request-approval",
        decision: "approved",
        edited: false,
        instruction: "Approved",
        pullRequests: [
          {
            id: "pr-1",
            action: "create",
            repository: "acme/web",
            head: "feat",
            base: "main",
            title: "Ship feature",
            body: "Full body description",
            draft: false,
          },
        ],
      },
    };
    const reviewRecord: PrReviewHistory = {
      kind: "pull-request-review",
      session: "sess-1",
      status: "submitted",
      at: 1,
      pullRequest: {
        repository: "acme/web",
        number: 42,
        title: "Fix bug",
        headSha: "abcdef1234567",
      },
      summary: "Looks good",
      review: {
        event: "COMMENT",
        body: "Looks good",
        commitId: "abcdef1234567",
      },
      findings: [],
    };
    const triageRecord: ReviewTriageHistory = {
      kind: "review-triage",
      session: "tri-1",
      status: "confirmed",
      title: "Triage comments",
      at: 1,
      counts: { fix: 1, reply: 0, resolve: 0, defer: 0, skip: 0, discuss: 0 },
      items: [
        {
          id: "item-1",
          title: "Fix null check",
          severity: "non_blocking",
          decision: "fix",
          edited: false,
        },
      ],
    };

    for (const [label, element] of [
      [
        "PrApprovalHistoryCard",
        <PrApprovalHistoryCard key="a" record={approvalRecord} />,
      ],
      [
        "PrReviewHistoryCard",
        <PrReviewHistoryCard key="r" record={reviewRecord} />,
      ],
      [
        "ReviewTriageHistoryCard",
        <ReviewTriageHistoryCard key="t" record={triageRecord} />,
      ],
    ] as const) {
      cleanup();
      OrderedResizeObserver.instances = [];
      const harness = createBbTimelineHarness({
        clientHeight: 500,
        rows: [
          { id: "r1", height: 400 },
          { id: "r2", height: 300 },
        ],
        attached: true, // initial scrollTop = 200
      });
      const row = harness.rows[1]!;
      const view = renderSlot({ component: () => element }, {});
      row.el.append(view.container);
      const toggle = view.getByRole("button");
      harness.attachBoxInRow(
        toggle,
        row,
        () => 16,
        () => 48,
      );
      toggle.addEventListener("click", () => {
        harness.setRowHeight(row, 620);
      });

      const topBefore = toggle.getBoundingClientRect().top;
      fireEvent.click(toggle);
      await Promise.resolve();
      harness.flushLayout();

      expect(toggle.getAttribute("aria-expanded"), label).toBe("true");
      expect(harness.scrollTop(), label).toBe(200);
      expect(harness.attached(), label).toBe(false);
      expect(toggle.getBoundingClientRect().top, label).toBe(topBefore);
    }
  });

  it("leaves a reader who is already detached and anchored above completely untouched", async () => {
    const harness = createBbTimelineHarness({
      clientHeight: 500,
      rows: [
        { id: "r1", height: 400 },
        { id: "r2", height: 800 },
      ],
      attached: false,
      initialScrollTop: 100, // r1 is visible at top (+300..+700? no, -100..+300), r2 at +300
      anchorRowId: "r1",
    });
    const row2 = harness.rows[1]!;
    const host = document.createElement("div");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    host.append(button);
    row2.el.append(host);
    harness.attachBoxInRow(
      button,
      row2,
      () => 40,
      () => 30,
    );

    const hold = holdCollapsibleExpansion(button);
    harness.setRowHeight(row2, 1100);
    hold?.reconcile(true);
    harness.flushLayout();

    expect(harness.scrollTop()).toBe(100);
    expect(harness.wheelCount()).toBe(0);
    hold?.stop();
  });
});
