// @vitest-environment jsdom
import { useState } from "react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrReviewSurface } from "../../../src/app/prReview/PrReviewCard.tsx";
import { registerLiveReview } from "../../../src/app/prReview/active.ts";
import { findTimelineMount } from "../../../src/app/prReview/timelineHost.ts";
import type { PrReviewSession } from "../../../src/server/prReview/contracts.ts";
import { CODE, finding, session } from "./fixtures.ts";

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  observed: Element[] = [];
  constructor(
    public callback: IntersectionObserverCallback,
    public options?: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.instances.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  unobserve(el: Element) {
    this.observed = this.observed.filter((item) => item !== el);
  }
  disconnect() {
    this.observed = [];
  }
  trigger(isIntersecting: boolean) {
    const target = this.observed[0];
    if (!target) return;
    this.callback(
      [
        {
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
          target,
        } as IntersectionObserverEntry,
      ],
      this as unknown as IntersectionObserver,
    );
  }
}

const originalIO = globalThis.IntersectionObserver;

beforeEach(() => {
  sessionStorage.clear();
  FakeIntersectionObserver.instances = [];
  globalThis.IntersectionObserver =
    FakeIntersectionObserver as unknown as typeof IntersectionObserver;
});

afterEach(() => {
  cleanup();
  globalThis.IntersectionObserver = originalIO;
});

function Harness({
  threadId = "t1",
  withTimeline = true,
  withStickyGoal = false,
}: {
  threadId?: string;
  withTimeline?: boolean;
  withStickyGoal?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const surface = (
    <div ref={setAnchor} className="contents">
      <PrReviewSurface
        threadId={threadId}
        pending={null}
        anchor={anchor}
        expectAnchor
      />
    </div>
  );
  if (!withTimeline) return surface;
  return (
    <div data-thread-window="">
      <div className="thread-scrollbar" data-testid="scroller">
        <div data-testid="content">
          <div aria-hidden="true" data-testid="floor-spacer" />
          <div data-scroll-attached="" data-testid="column">
            {withStickyGoal ? <div data-workstreams-sticky-goal="" /> : null}
            <div data-timeline-row-list="top-level">
              <div data-timeline-row-id="t1:turn1:assistant">
                Agent prose summary
              </div>
            </div>
            <div className="scroll-bottom-anchor" data-testid="sentinel" />
          </div>
          <div data-scroll-footer="" data-testid="footer">
            <div data-app-composer="">{surface}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderHarness(
  reviewSession: PrReviewSession,
  options: { withTimeline?: boolean; withStickyGoal?: boolean } = {},
) {
  let current = reviewSession;
  const saveDraft = vi.fn(async (raw: unknown) => {
    const input = raw as { hidden?: boolean } | null;
    if (input?.hidden !== undefined) {
      current = {
        ...current,
        hidden: input.hidden,
        updatedAt: current.updatedAt + 1,
      };
    }
    return { session: current };
  });
  const slot = renderSlot({ component: Harness }, options, {
    rpc: {
      pr_review_active: async () => current,
      pr_review_session: async () => current,
      pr_review_code: async () => CODE,
      pr_review_save_draft: saveDraft,
    },
  });
  return { slot, saveDraft };
}

describe("PrReviewSurface inline timeline placement", () => {
  it("portals the review inline into the timeline column before the sentinel, not the sticky footer", async () => {
    const active = session([
      finding("a"),
      finding("b", { disposition: "non_blocking" }),
    ]);
    const { slot } = renderHarness(active);

    const column = slot.getByTestId("column");
    const footer = slot.getByTestId("footer");
    const sentinel = slot.getByTestId("sentinel");

    await waitFor(() => {
      expect(
        column.querySelector('[data-ws-pr-review-placement="timeline"]'),
      ).toBeTruthy();
    });

    const host = column.querySelector<HTMLElement>(
      "[data-ws-pr-review-timeline]",
    )!;
    expect(host).toBeTruthy();
    expect(host.hasAttribute("data-bb-plugin-root")).toBe(true);
    expect(host.nextElementSibling).toBe(sentinel);
    // Nothing visible sits inside the sticky footer while the inline card is in view.
    expect(footer.querySelector("[data-ws-pr-review-card]")).toBeNull();
    expect(
      within(footer).queryByRole("button", { name: "Jump to PR review" }),
    ).toBeNull();
  });

  it("skips BB's aria-hidden floor spacer even when the column is detached", () => {
    const scroller = document.createElement("div");
    const content = document.createElement("div");
    const floor = document.createElement("div");
    floor.setAttribute("aria-hidden", "true");
    const column = document.createElement("div");
    const footer = document.createElement("div");
    footer.setAttribute("data-scroll-footer", "");
    const anchor = document.createElement("div");
    footer.append(anchor);
    content.append(floor, column, footer);
    scroller.append(content);

    const mount = findTimelineMount(anchor);
    expect(mount?.column).toBe(column);
    expect(mount?.scroller).toBe(scroller);
  });

  it("shows a zero-height Jump to PR review button only when scrolled out of view", async () => {
    const active = session([finding("a")]);
    const { slot } = renderHarness(active);

    const column = slot.getByTestId("column");
    const footer = slot.getByTestId("footer");
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-timeline]")).toBeTruthy();
    });

    const host = column.querySelector<HTMLElement>(
      "[data-ws-pr-review-timeline]",
    )!;
    const scrollIntoView = vi.fn();
    host.scrollIntoView = scrollIntoView;

    const io = FakeIntersectionObserver.instances.at(-1)!;
    expect(io).toBeTruthy();
    act(() => io.trigger(false));

    const jump = within(footer).getByRole("button", {
      name: "Jump to PR review",
    });
    fireEvent.click(jump);
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" }),
    );

    act(() => io.trigger(true));
    expect(
      within(footer).queryByRole("button", { name: "Jump to PR review" }),
    ).toBeNull();
  });

  it("keeps the review at the end of the column unless focus is inside it", async () => {
    const active = session([finding("a")]);
    const { slot } = renderHarness(active);

    const column = slot.getByTestId("column");
    const sentinel = slot.getByTestId("sentinel");
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-timeline]")).toBeTruthy();
    });
    const host = column.querySelector<HTMLElement>(
      "[data-ws-pr-review-timeline]",
    )!;

    // A new sibling added before the sentinel without focus inside the review
    // causes the review host to stay last (immediately before the sentinel).
    const extra = document.createElement("div");
    extra.textContent = "Streaming status";
    act(() => {
      column.insertBefore(extra, sentinel);
    });
    await waitFor(() => {
      expect(host.nextElementSibling).toBe(sentinel);
    });

    // While focus is inside a comment textarea, do not relocate the host node.
    fireEvent.click(within(host).getByRole("radio", { name: "Markdown" }));
    const textarea = within(host).getByLabelText("Comment markdown");
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    const extraWhileTyping = document.createElement("div");
    act(() => {
      column.insertBefore(extraWhileTyping, sentinel);
    });
    await act(async () => {});
    expect(document.activeElement).toBe(textarea);
  });

  it("removes the timeline host on dismiss and restores it on Show PR review", async () => {
    const active = session([finding("a")]);
    const { slot, saveDraft } = renderHarness(active);

    const column = slot.getByTestId("column");
    const footer = slot.getByTestId("footer");
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-card]")).toBeTruthy();
    });

    fireEvent.click(within(column).getByRole("button", { name: "Dismiss" }));
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ hidden: true }),
    );
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-timeline]")).toBeNull();
    });

    const show = within(footer).getByRole("button", { name: "Show PR review" });
    fireEvent.click(show);
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ hidden: false }),
    );
    await waitFor(() => {
      expect(
        column.querySelector('[data-ws-pr-review-placement="timeline"]'),
      ).toBeTruthy();
    });
  });

  it("preserves the same mounted form node across streaming to live handoff", async () => {
    const active = session([finding("a")], {
      status: "streaming",
      expectedCount: 2,
    });
    const { slot } = renderHarness(active);

    const column = slot.getByTestId("column");
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-form]")).toBeTruthy();
    });
    const formBefore = column.querySelector("[data-ws-pr-review-form]");

    let unregister: (() => void) | undefined;
    act(() => {
      unregister = registerLiveReview("t1", {
        interactionId: "i1",
        session: active.session,
        submit: vi.fn(async () => undefined),
        cancel: vi.fn(async () => undefined),
      });
    });
    expect(column.querySelector("[data-ws-pr-review-form]")).toBe(formBefore);
    unregister?.();
  });

  it("falls back to docked placement when mounted outside a thread timeline", async () => {
    const active = session([finding("a")]);
    const { slot } = renderHarness(active, { withTimeline: false });

    await waitFor(() => {
      expect(
        slot.container.querySelector('[data-ws-pr-review-placement="docked"]'),
      ).toBeTruthy();
    });
  });

  it("reserves sticky clearance when Workstreams' sticky goal header is present", async () => {
    const active = session([finding("a")]);
    const { slot } = renderHarness(active, { withStickyGoal: true });

    const column = slot.getByTestId("column");
    await waitFor(() => {
      expect(column.querySelector("[data-ws-pr-review-timeline]")).toBeTruthy();
    });
    const host = column.querySelector<HTMLElement>(
      "[data-ws-pr-review-timeline]",
    )!;
    expect(host.style.getPropertyValue("--ws-pr-review-sticky-top")).toBe(
      "52px",
    );
  });
});
