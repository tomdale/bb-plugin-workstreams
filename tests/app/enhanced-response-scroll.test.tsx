// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { PostTurnDocuments } from "../../src/app/postTurn/PostTurnDocuments.tsx";
import {
  computeEnhancedResponseScrollTarget,
  hasMessageJumpTarget,
  createEnhancedResponseScrollCoordinator,
} from "../../src/app/postTurn/enhancedResponseScroll.ts";
import { StickyGoalHeader } from "../../src/app/StickyGoalHeader.tsx";
import { resetActiveEnhancedResponsesForTest } from "../../src/app/postTurn/activeEnhancedResponses.ts";
import { assistantMessageId } from "../../src/domain/postTurn/message.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";

const NATIVE_GET_BCR = Element.prototype.getBoundingClientRect;
const rectOverrides = new WeakMap<Element, () => DOMRect>();

function installRectMock() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const override = rectOverrides.get(this);
      if (override) return override();
      if (
        this instanceof HTMLElement &&
        this.hasAttribute("data-ws-enhanced-response")
      ) {
        const row = this.closest<HTMLElement>("[data-timeline-row-id]");
        const rowOverride = row ? rectOverrides.get(row) : undefined;
        if (rowOverride) return rowOverride();
      }
      return NATIVE_GET_BCR.call(this);
    },
  );
}

function setRect(element: Element, read: () => DOMRect) {
  rectOverrides.set(element, read);
}

afterEach(() => {
  cleanup();
  resetActiveEnhancedResponsesForTest();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ENHANCED_RESPONSE = (headline: string) => ({
  version: 2,
  kind: "brief",
  verdict: { headline },
  lead: "Summary for the reader.",
  modules: [
    {
      type: "list",
      title: "Changes",
      items: ["Updated scroll positioning on thread switch."],
    },
  ],
});

type RowSpec = {
  id: string;
  docY: number;
  height: number;
  withColumn?: boolean;
  unreadDividerBefore?: { docY: number; height: number };
};

/**
 * Builds a BB-shaped thread pane with a faithful miniature PositionKeeper:
 * - starts attached (`data-scroll-attached`) at `initialScrollTop` (default: bottom)
 * - rejects unexplained `scroll` events while attached (snaps back to bottom)
 * - detaches only when a `wheel` event opens an input session AND `scrollTop`
 *   moves strictly upward below `maxScrollTop - 4`
 */
function createThreadPane(options: {
  rows: RowSpec[];
  clientHeight?: number;
  scrollHeight?: number;
  initialScrollTop?: number;
  initiallyAttached?: boolean;
  stickyGoal?: {
    expanded: number;
    collapsed: number;
    collapseDistance: number;
  };
  listBusy?: boolean;
}) {
  const clientHeight = options.clientHeight ?? 600;
  const scrollHeight = options.scrollHeight ?? 3000;
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  let attached = options.initiallyAttached ?? true;
  let scrollTop = options.initialScrollTop ?? (attached ? maxScrollTop : 0);
  let ownScrollTop = scrollTop;
  let inputSessionOpen = false;
  let wheelCount = 0;

  const threadWindow = document.createElement("div");
  threadWindow.setAttribute("data-thread-window", "");
  const scroller = document.createElement("div");
  scroller.className = "thread-scrollbar";
  scroller.setAttribute("data-page-scroll-viewport", "");
  const wrapper = document.createElement("div");
  const floor = document.createElement("div");
  floor.setAttribute("aria-hidden", "true");
  const column = document.createElement("div");
  if (attached) column.setAttribute("data-scroll-attached", "");
  if (options.stickyGoal) {
    const goalRoot = document.createElement("div");
    goalRoot.dataset.workstreamsStickyGoal = "";
    goalRoot.dataset.wsExpandedClearance = String(options.stickyGoal.expanded);
    goalRoot.dataset.wsCollapsedClearance = String(
      options.stickyGoal.collapsed,
    );
    goalRoot.dataset.wsCollapseDistance = String(
      options.stickyGoal.collapseDistance,
    );
    column.append(goalRoot);
  }
  const list = document.createElement("div");
  list.setAttribute("data-timeline-row-list", "top-level");
  if (options.listBusy) {
    list.setAttribute("aria-busy", "true");
    list.style.visibility = "hidden";
  }

  const scrollerTop = 48;
  setRect(scroller, () => new DOMRect(0, scrollerTop, 900, clientHeight));
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, get: () => clientHeight },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(maxScrollTop, Number(value) || 0));
      },
    },
  });

  scroller.addEventListener("wheel", () => {
    wheelCount += 1;
    inputSessionOpen = true;
  });
  scroller.addEventListener("scroll", () => {
    const t = scrollTop;
    const prev = ownScrollTop;
    if (Math.abs(t - prev) < 0.5) return;
    if (!inputSessionOpen && attached) {
      // Unexplained scroll while attached gets snapped back to bottom by BB.
      scrollTop = maxScrollTop;
      ownScrollTop = maxScrollTop;
      return;
    }
    ownScrollTop = t;
    const movingDown = t > prev;
    if (attached) {
      if (!movingDown && maxScrollTop - t > 4) {
        attached = false;
        column.removeAttribute("data-scroll-attached");
      }
    } else if (maxScrollTop - t <= 4) {
      attached = true;
      column.setAttribute("data-scroll-attached", "");
    }
    inputSessionOpen = false;
  });

  const rowElements = new Map<string, HTMLElement>();
  for (const spec of options.rows) {
    if (spec.unreadDividerBefore) {
      const divider = document.createElement("div");
      divider.setAttribute("data-scroll-landmark-id", "thread-unread-divider");
      divider.setAttribute(
        "data-timeline-window-key",
        "divider:thread-unread-divider",
      );
      const inner = document.createElement("div");
      inner.setAttribute("data-testid", "thread-unread-divider");
      divider.append(inner);
      const { docY, height } = spec.unreadDividerBefore;
      setRect(
        divider,
        () => new DOMRect(0, scrollerTop + docY - scrollTop, 760, height),
      );
      list.append(divider);
    }

    const row = document.createElement("div");
    row.dataset.timelineRowId = spec.id;
    setRect(
      row,
      () =>
        new DOMRect(0, scrollerTop + spec.docY - scrollTop, 760, spec.height),
    );
    if (spec.withColumn !== false) {
      const msg = document.createElement("div");
      msg.setAttribute("data-message-column", "");
      msg.textContent = "Original response";
      row.append(msg);
    }
    list.append(row);
    rowElements.set(spec.id, row);
  }

  column.append(list);
  const footer = document.createElement("div");
  footer.setAttribute("data-scroll-footer", "");
  wrapper.append(floor, column, footer);
  scroller.append(wrapper);
  threadWindow.append(scroller);
  document.body.append(threadWindow);

  return {
    threadWindow,
    scroller,
    column,
    list,
    rowElements,
    getScrollTop: () => scrollTop,
    isAttached: () => attached,
    getWheelCount: () => wheelCount,
  };
}

describe("enhancedResponseScroll on thread switch", () => {
  it.each(["nested divider", "message row", "direct child"])(
    "uses only an adjacent unread divider: %s",
    (kind) => {
      installRectMock();
      const pane = createThreadPane({
        rows: [
          {
            id: "last",
            docY: 1800,
            height: 1000,
            unreadDividerBefore: { docY: 1750, height: 50 },
          },
        ],
      });
      const row = pane.rowElements.get("last")!;
      const divider = row.previousElementSibling!;
      divider.removeAttribute("data-scroll-landmark-id");
      divider.removeAttribute("data-timeline-window-key");
      if (kind === "nested divider")
        divider.innerHTML =
          '<div><span data-testid="thread-unread-divider"></span></div>';
      if (kind === "message row")
        divider.setAttribute("data-timeline-row-id", "thr_a:user-seed:4");
      expect(
        computeEnhancedResponseScrollTarget(pane.scroller, row)?.target,
      ).toBe(kind === "direct child" ? 1734 : 1784);
    },
  );

  it("applies a message jump only to its URL thread", () => {
    window.history.replaceState(
      null,
      "",
      "/projects/project/threads/thread-a#msg=42",
    );
    const scroller = document.createElement("div");
    expect(hasMessageJumpTarget(scroller, "thread-a")).toBe(true);
    expect(hasMessageJumpTarget(scroller, "thread-b")).toBe(false);
  });

  it.each(["body", "documentElement"] as const)(
    "cancels only the focused pane on a %s scroll key",
    (target) => {
      installRectMock();
      const coordinator = createEnhancedResponseScrollCoordinator();
      const panes = [true, false].map((focused) => {
        const pane = createThreadPane({
          rows: [{ id: "last", docY: 1800, height: 1000 }],
        });
        pane.threadWindow.dataset.splitPaneId = String(focused);
        pane.threadWindow.dataset.focused = String(focused);
        const row = pane.rowElements.get("last")!;
        row.innerHTML =
          "<div data-ws-post-turn-anchor><div data-ws-enhanced-response></div></div>";
        coordinator.observeRow(row, "thread");
        return pane;
      });
      fireEvent.keyDown(document[target], { key: "PageUp" });
      coordinator.syncTargets(
        panes.map((p) => p.rowElements.get("last")!),
        new Map(),
      );
      expect(panes.map((p) => p.getScrollTop())).toEqual([2400, 1784]);
      coordinator.dispose();
    },
  );

  it("keeps the scroll position when a newer user message is virtualized out", async () => {
    installRectMock();
    const id = assistantMessageId({
      threadId: "thr_virtual",
      turnId: "t1",
      itemId: "reply",
    });
    const pane = createThreadPane({ rows: [{ id, docY: 1800, height: 1000 }] });
    const common = {
      preview: "",
      senderThreadId: null,
      attachmentSummary: null,
    };
    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        conversationOutlines: {
          thr_virtual: {
            assistant: [{ ...common, id, messageSeq: 1, role: "assistant" }],
            user: [{ ...common, id: "later", messageSeq: 2, role: "user" }],
          },
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              { messageId: id, document: ENHANCED_RESPONSE("Old brief") },
            ],
          }),
        } as never,
      },
    );
    await waitFor(() =>
      expect(
        pane.list.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(pane.getWheelCount()).toBe(0);
    expect(pane.getScrollTop()).toBe(2400);
  });
  it("ignores a pending wrapped brief and a nested row until the blank-frame alignment", () => {
    installRectMock();
    const pane = createThreadPane({
      rows: [{ id: "last", docY: 1800, height: 1100 }],
    });
    const row = pane.rowElements.get("last")!;
    row.innerHTML =
      '<div data-timeline-row-id="nested"><div data-ws-post-turn-anchor><div data-ws-enhanced-response></div></div></div><div><div data-ws-post-turn-anchor data-ws-swap="pending"><div data-ws-enhanced-response></div></div></div>';
    const scroll = createEnhancedResponseScrollCoordinator();
    scroll.observeRow(row, "thread");
    scroll.syncTargets([row], new Map([["thread", new Set(["last"])]]));
    expect(pane.getScrollTop()).toBe(2400);
    const align = scroll.arrivalAlignment(row, "thread", false);
    row.querySelector("[data-ws-swap]")!.removeAttribute("data-ws-swap");
    align!();
    expect(pane.getScrollTop()).toBe(1784);
    scroll.dispose();
  });
  it("scrolls to the top of the most recent tall brief and detaches BB's bottom pin", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const t2 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t2",
      itemId: "m2",
    });
    const pane = createThreadPane({
      rows: [
        { id: t1, docY: 400, height: 800 },
        { id: t2, docY: 1800, height: 1100 },
      ],
      clientHeight: 600,
      scrollHeight: 3000, // maxScrollTop = 2400
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Earlier brief"),
          outcome: null,
        },
        {
          messageId: t2,
          workstream: null,
          document: ENHANCED_RESPONSE("Latest brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t2)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    // Top of most recent brief (docY = 1800) minus 16px top breathing room = 1784.
    expect(pane.getScrollTop()).toBe(1784);
    expect(pane.isAttached()).toBe(false);
    expect(pane.column.hasAttribute("data-scroll-attached")).toBe(false);
  });

  it("uses collapsed clearance for desktop minimizing heading when tall brief crosses collapse threshold", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1900, height: 1000 }],
      clientHeight: 600,
      scrollHeight: 3000, // maxScrollTop = 2400
      stickyGoal: { expanded: 104, collapsed: 0, collapseDistance: 210 },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Tall brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    // fromBottom = 2400 - 1884 = 516 >= 210, so heading collapses and only 16px inset is needed.
    expect(pane.getScrollTop()).toBe(1884);
    expect(pane.isAttached()).toBe(false);
  });

  it("clears an expanded heading when a medium brief would otherwise sit underneath it", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1840, height: 520 }],
      clientHeight: 600,
      scrollHeight: 2400, // maxScrollTop = 1800; at bottom, brief top sits at y=40 under 104px heading
      stickyGoal: { expanded: 104, collapsed: 0, collapseDistance: 210 },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Medium brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    // 1840 - 104 = 1736 puts the brief cleanly below the 104px expanded heading.
    expect(pane.getScrollTop()).toBe(1736);
    expect(pane.isAttached()).toBe(false);
  });

  it("clears a floating heading that never collapses", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1900, height: 1000 }],
      clientHeight: 600,
      scrollHeight: 3000,
      stickyGoal: { expanded: 104, collapsed: 104, collapseDistance: Infinity },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Floating brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(1796);
    expect(pane.isAttached()).toBe(false);
  });

  it("clears a compact anchored heading on narrow viewports", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1900, height: 1000 }],
      clientHeight: 600,
      scrollHeight: 3000,
      stickyGoal: { expanded: 104, collapsed: 52, collapseDistance: 60 },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Anchored brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(1848);
    expect(pane.isAttached()).toBe(false);
  });

  it("keeps short briefs attached to the bottom when their top is already visible", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 2050, height: 300 }],
      clientHeight: 600,
      scrollHeight: 2400, // maxScrollTop = 1800; brief top at y=250 below 104px heading
      stickyGoal: { expanded: 104, collapsed: 0, collapseDistance: 210 },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Short brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(1800);
    expect(pane.isAttached()).toBe(true);
    expect(pane.getWheelCount()).toBe(0);
  });

  it("scrolls down to the bottom when a short brief is off-screen below a restored scroll position", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 2050, height: 300 }],
      clientHeight: 600,
      scrollHeight: 2400, // maxScrollTop = 1800
      initiallyAttached: false,
      initialScrollTop: 200, // restored way above the brief
      stickyGoal: { expanded: 104, collapsed: 0, collapseDistance: 210 },
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Short brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(1800);
    expect(pane.isAttached()).toBe(true);
  });

  it("aligns to BB's unread NEW divider when it sits immediately above the brief", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [
        {
          id: t1,
          docY: 1828,
          height: 1100,
          unreadDividerBefore: { docY: 1800, height: 28 },
        },
      ],
      clientHeight: 600,
      scrollHeight: 3000,
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Unread brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    // Unread divider docY (1800) - 16px = 1784 (not 1828 - 16 = 1812).
    expect(pane.getScrollTop()).toBe(1784);
    expect(pane.isAttached()).toBe(false);
  });

  it("does not scroll back up to an older brief when newer activity follows it", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const t2 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t2",
      itemId: "m2",
    });
    const pane = createThreadPane({
      rows: [
        { id: t1, docY: 800, height: 900 },
        { id: "thr_a:user:t2", docY: 1800, height: 60, withColumn: false },
        { id: t2, docY: 1900, height: 120 },
      ],
      clientHeight: 600,
      scrollHeight: 2200, // maxScrollTop = 1600
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Old brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(1600);
    expect(pane.isAttached()).toBe(true);
  });

  it("yields immediately when the user scrolls while presentations are still loading", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
    });

    let resolveRpc!: (value: { enabled: boolean; items: unknown[] }) => void;
    const presentations = vi.fn(
      () =>
        new Promise<{ enabled: boolean; items: unknown[] }>((resolve) => {
          resolveRpc = resolve;
        }),
    );

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));

    // User manually scrolls up while the RPC is still in flight.
    fireEvent.wheel(pane.scroller, { deltaY: -120 });
    pane.scroller.scrollTop = 900;
    fireEvent.scroll(pane.scroller);
    expect(pane.getScrollTop()).toBe(900);

    await act(async () => {
      resolveRpc({
        enabled: true,
        items: [
          {
            messageId: t1,
            workstream: null,
            document: ENHANCED_RESPONSE("Loaded brief"),
            outcome: null,
          },
        ],
      });
    });

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(900);
  });

  it("does not override explicit #msg= URL jumps or busy search jumps", async () => {
    installRectMock();
    window.history.replaceState(null, "", "/threads/thr_a#msg=12");
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
      initiallyAttached: false,
      initialScrollTop: 320,
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(320);
  });

  it("scrolls each newly opened split pane independently and scrolls again on revisiting a cached thread", async () => {
    installRectMock();
    const tA = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const tB = assistantMessageId({
      threadId: "thr_b",
      turnId: "t1",
      itemId: "m1",
    });

    const paneA = createThreadPane({
      rows: [{ id: tA, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
    });

    const presentations = vi.fn(async ({ threadId }: { threadId: string }) => ({
      enabled: true,
      items:
        threadId === "thr_a"
          ? [
              {
                messageId: tA,
                workstream: null,
                document: ENHANCED_RESPONSE("Brief A"),
                outcome: null,
              },
            ]
          : [
              {
                messageId: tB,
                workstream: null,
                document: ENHANCED_RESPONSE("Brief B"),
                outcome: null,
              },
            ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        paneA.rowElements.get(tA)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(paneA.getScrollTop()).toBe(1784);

    // User scrolls pane A down to read the bottom of Brief A.
    fireEvent.wheel(paneA.scroller, { deltaY: 300 });
    paneA.scroller.scrollTop = 2100;
    fireEvent.scroll(paneA.scroller);
    expect(paneA.getScrollTop()).toBe(2100);

    // Open thread B in a second split pane: only pane B scrolls; pane A stays at 2100.
    const paneB = createThreadPane({
      rows: [{ id: tB, docY: 1400, height: 1200 }],
      clientHeight: 600,
      scrollHeight: 2800,
    });

    await waitFor(() =>
      expect(
        paneB.rowElements.get(tB)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(paneB.getScrollTop()).toBe(1384);
    expect(paneA.getScrollTop()).toBe(2100);

    // Switch back to thread A (new scroller element, warm cached presentations): scrolls to top of Brief A again.
    paneA.threadWindow.remove();
    const paneARevisit = createThreadPane({
      rows: [{ id: tA, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
    });
    await waitFor(() =>
      expect(
        paneARevisit.rowElements
          .get(tA)!
          .querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(paneARevisit.getScrollTop()).toBe(1784);
    expect(paneARevisit.isAttached()).toBe(false);
  });

  it("detaches cleanly even when scrollTop starts at 0 while data-scroll-attached is set", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 500, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 1800, // maxScrollTop = 1200
      initiallyAttached: true,
      initialScrollTop: 0, // scrollTop < target (484), so seeding is required to scroll upward
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Seeded brief"),
          outcome: null,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() =>
      expect(
        pane.rowElements.get(t1)!.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    expect(pane.getScrollTop()).toBe(484);
    expect(pane.isAttached()).toBe(false);
  });

  it("does not yank the viewport when a realtime brief arrives on an already-settled thread", async () => {
    installRectMock();
    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    const t2 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t2",
      itemId: "m2",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 400, height: 200 }],
      clientHeight: 600,
      scrollHeight: 1000, // maxScrollTop = 400
    });

    let items: unknown[] = [];
    const presentations = vi.fn(async () => ({ enabled: true, items }));
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));

    // Later, a new turn completes with a tall brief while the user stays on the thread.
    const row2 = document.createElement("div");
    row2.dataset.timelineRowId = t2;
    const msg2 = document.createElement("div");
    msg2.setAttribute("data-message-column", "");
    msg2.textContent = "Second reply";
    row2.append(msg2);
    setRect(
      row2,
      () => new DOMRect(0, 48 + 700 - pane.getScrollTop(), 760, 1200),
    );
    pane.list.append(row2);

    items = [
      {
        messageId: t2,
        workstream: null,
        document: ENHANCED_RESPONSE("Live brief"),
        outcome: null,
      },
    ];
    await slot.emitRealtime("presentations", { threadId: "thr_a" });

    await waitFor(() =>
      expect(row2.querySelector("[data-ws-enhanced-response]")).not.toBeNull(),
    );

    // Thread was already open and settled, so scroll stays at bottom (400).
    expect(pane.getScrollTop()).toBe(400);
    expect(pane.isAttached()).toBe(true);
  });

  it("publishes resting clearance metrics from StickyGoalHeader and ignores programmatic detach wheel events", async () => {
    installRectMock();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    const t1 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t1",
      itemId: "m1",
    });
    document.body.innerHTML = `
      <main data-sidebar="inset">
        <div data-split-pane-id="main">
          <header>
            <div class="flex-1"><span class="bb-thread-title">Thread</span></div>
            <div>actions</div>
          </header>
          <div data-thread-window>
            <div class="thread-scrollbar" data-page-scroll-viewport>
              <div>
                <div aria-hidden="true"></div>
                <div data-scroll-attached>
                  <div data-timeline-row-list="top-level">
                    <div data-timeline-row-id="${t1}">
                      <div data-message-column>Original reply</div>
                    </div>
                  </div>
                </div>
                <div data-scroll-footer></div>
              </div>
            </div>
            <div data-app-composer></div>
          </div>
        </div>
      </main>`;

    const scroller = document.querySelector<HTMLElement>(".thread-scrollbar")!;
    const column = scroller.querySelector<HTMLElement>(
      "[data-scroll-attached]",
    )!;
    const row = scroller.querySelector<HTMLElement>("[data-timeline-row-id]")!;
    const header = document.querySelector<HTMLElement>("header")!;
    const titleCluster = header.firstElementChild as HTMLElement;
    const actions = header.lastElementChild as HTMLElement;

    const clientHeight = 600;
    const scrollHeight = 3000;
    const maxScrollTop = scrollHeight - clientHeight;
    let scrollTop = maxScrollTop;
    let ownScrollTop = scrollTop;
    let inputOpen = false;
    let attached = true;

    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, get: () => clientHeight },
      scrollHeight: { configurable: true, get: () => scrollHeight },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.max(0, Math.min(maxScrollTop, Number(value) || 0));
        },
      },
    });
    setRect(scroller, () => new DOMRect(0, 48, 900, clientHeight));
    setRect(column, () => new DOMRect(0, 48, 900, scrollHeight));
    setRect(header, () => new DOMRect(0, 0, 900, 48));
    setRect(titleCluster, () => new DOMRect(16, 12, 120, 24));
    setRect(actions, () => new DOMRect(760, 12, 120, 24));
    setRect(row, () => new DOMRect(0, 48 + 1800 - scrollTop, 760, 1100));

    scroller.addEventListener("wheel", () => {
      inputOpen = true;
    });
    scroller.addEventListener("scroll", () => {
      if (Math.abs(scrollTop - ownScrollTop) < 0.5) return;
      if (!inputOpen && attached) {
        scrollTop = maxScrollTop;
        ownScrollTop = maxScrollTop;
        return;
      }
      const movingDown = scrollTop > ownScrollTop;
      ownScrollTop = scrollTop;
      if (attached && !movingDown && maxScrollTop - scrollTop > 4) {
        attached = false;
        column.removeAttribute("data-scroll-attached");
      }
      inputOpen = false;
    });

    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: t1,
          workstream: null,
          document: ENHANCED_RESPONSE("Integrated brief"),
          outcome: null,
        },
      ],
    }));

    function Both() {
      return (
        <>
          <StickyGoalHeader />
          <PostTurnDocuments />
        </>
      );
    }

    renderSlot(
      { component: Both },
      {},
      {
        context: { threadId: "thr_a", projectId: "proj_1" },
        sidebarThreads: {
          sections: [],
          threads: [sidebarThread("thr_a", { title: "Fixing thread scroll" })],
        },
        rpc: {
          state: () => emptyState(),
          prefs: () => ({ prefs: parsePrefs({}) }),
          presentations,
        } as never,
      },
    );

    await waitFor(() =>
      expect(row.querySelector("[data-ws-enhanced-response]")).not.toBeNull(),
    );
    await waitFor(() => {
      const root = column.querySelector<HTMLElement>(
        "[data-workstreams-sticky-goal]",
      );
      expect(root?.dataset.wsExpandedClearance).toBeDefined();
      expect(root?.dataset.collapsed).toBe("true");
    });

    expect(scrollTop).toBe(1784);
    expect(attached).toBe(false);
  });

  it("aligns to the top of a freshly arrived brief with an inline form when waiting at the bottom, and skips if scrolled up", async () => {
    installRectMock();
    const { createEnhancedResponseScrollCoordinator } =
      await import("../../src/app/postTurn/enhancedResponseScroll.ts");

    const t1 = assistantMessageId({
      threadId: "thr_fresh",
      turnId: "t1",
      itemId: "final",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
      initiallyAttached: true,
    });
    const row = pane.rowElements.get(t1)!;
    const coordinator = createEnhancedResponseScrollCoordinator();
    // Simulate a thread whose initial session already settled earlier while idle (no brief yet).
    coordinator.observeRow(row, "thr_fresh");
    coordinator.settleLoaded(new Map([["thr_fresh", new Set()]]));
    expect(pane.isAttached()).toBe(true);
    expect(pane.getScrollTop()).toBe(2400);

    // Later, an enhanced response with a waiting inline form swaps in while attached at bottom.
    const anchor = document.createElement("div");
    anchor.setAttribute("data-ws-post-turn-anchor", "");
    const brief = document.createElement("section");
    brief.setAttribute("data-ws-enhanced-response", "");
    anchor.append(brief);
    row.append(anchor);

    // `alignFreshEnhancedResponse` scrolls to the top of the brief (1800 - 16 = 1784).
    coordinator.alignFreshEnhancedResponse(row, "thr_fresh");
    expect(pane.isAttached()).toBe(false);
    expect(pane.getScrollTop()).toBe(1784);

    // If the user has scrolled up reading earlier history, `alignFreshEnhancedResponse` leaves scrollTop untouched.
    pane.scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    pane.scroller.scrollTop = 300;
    pane.scroller.dispatchEvent(new Event("scroll"));
    expect(pane.getScrollTop()).toBe(300);
    coordinator.alignFreshEnhancedResponse(row, "thr_fresh");
    expect(pane.getScrollTop()).toBe(300);

    coordinator.dispose();
  });

  it("keeps the initial thread-switch scroll session open while a brief is composing", async () => {
    installRectMock();
    const { createEnhancedResponseScrollCoordinator } =
      await import("../../src/app/postTurn/enhancedResponseScroll.ts");

    const t1 = assistantMessageId({
      threadId: "thr_comp",
      turnId: "t1",
      itemId: "final",
    });
    const pane = createThreadPane({
      rows: [{ id: t1, docY: 1800, height: 1100 }],
      clientHeight: 600,
      scrollHeight: 3000,
      initiallyAttached: true,
    });
    const row = pane.rowElements.get(t1)!;
    const coordinator = createEnhancedResponseScrollCoordinator();
    coordinator.observeRow(row, "thr_comp");

    // Initial load finishes while composition is still running: must not finalize yet.
    coordinator.settleLoaded(
      new Map([["thr_comp", new Set()]]),
      new Set(["thr_comp"]),
    );
    expect(pane.getScrollTop()).toBe(2400);

    // Brief finishes composing and mounts: syncTargets aligns cleanly to the top of the brief.
    const anchor = document.createElement("div");
    anchor.setAttribute("data-ws-post-turn-anchor", "");
    const brief = document.createElement("section");
    brief.setAttribute("data-ws-enhanced-response", "");
    anchor.append(brief);
    row.append(anchor);
    coordinator.syncTargets(
      [row],
      new Map([["thr_comp", new Set([t1])]]),
      new Set(),
    );
    expect(pane.isAttached()).toBe(false);
    expect(pane.getScrollTop()).toBe(1784);

    coordinator.dispose();
  });
});
