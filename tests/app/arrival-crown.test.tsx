// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArrivalCrown } from "../../src/app/arrival/ArrivalCrown.tsx";
import { ArrivalTrackerCore } from "../../src/app/arrival/ArrivalTracker.tsx";
import { markArrivalSkipped } from "../../src/app/arrival/state.ts";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { notifyThreadSubmitted } from "../../src/app/upNext/advanceOnSend.ts";
import { STATE_SLICES, type ChangeStamp } from "../../src/domain/changes.ts";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze.ts";
import type { ThreadArrival } from "../../src/domain/arrival.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function makeStamp(): ChangeStamp {
  return {
    epoch: "e1",
    revisions: Object.fromEntries(
      STATE_SLICES.map((s) => [s, 0]),
    ) as ChangeStamp["revisions"],
  };
}

function makeState(arrivals: Record<string, ThreadArrival>) {
  return {
    changes: makeStamp(),
    analysis: {},
    lastViewedAt: {},
    arrivals,
    upNextSignals: {},
    recaps: {},
    pullRequestWatches: [],
    dismissedRecaps: [],
    enhancedResponseRecaps: [],
    pendingQuestions: [],
    pendingQuestionKinds: {},
    pendingQuestionPrompts: {},
    pendingSuggestions: 0,
    order: { workstreams: [], threads: {}, focused: [] },
    snoozes: {},
    snoozePrefs: DEFAULT_SNOOZE_PREFS,
    tree: { workstreams: [], groups: {}, assignments: {}, revision: 1 },
    todos: [],
  };
}

function CrownHost() {
  return (
    <>
      <ServerStateRealtime />
      <ArrivalCrown />
    </>
  );
}

function TrackerHost({ activeId }: { activeId: string | null }) {
  return (
    <>
      <ServerStateRealtime />
      <ArrivalTrackerCore threadId={activeId} />
    </>
  );
}

describe("ArrivalCrown and ArrivalTracker", () => {
  it("renders the single-line arrival sentence without preamble and dismisses via RPC", async () => {
    const clearCalls: string[] = [];
    const now = Date.now();
    const state = makeState({
      thr_bg: {
        kind: "unseen",
        at: now - 14 * 60_000,
        origin: { kind: "background" },
      },
    });

    const view = renderSlot(
      { component: CrownHost },
      {},
      {
        context: { threadId: "thr_bg", projectId: null },
        composer: {
          text: "",
          scope: {
            kind: "thread",
            threadId: "thr_bg",
            projectId: "proj_1",
            environmentId: null,
          },
        },
        rpc: {
          state: async () => state,
          clearArrival: async (input: unknown) => {
            const { threadId } = input as { threadId: string };
            clearCalls.push(threadId);
            delete state.arrivals[threadId];
            return { ok: true as const };
          },
        },
      },
    );

    const crown = await waitFor(() =>
      view.getByText("Started in the background 14 minutes ago."),
    );
    expect(crown).toBeTruthy();
    expect(view.queryByText(/have not viewed/i)).toBeNull();
    const mark = view.container.querySelector(".ws-mark");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.getAttribute("role")).toBeNull();

    fireEvent.click(
      view.getByRole("button", { name: "Dismiss arrival notice" }),
    );
    await waitFor(() => {
      expect(clearCalls).toEqual(["thr_bg"]);
    });
  });

  it("mirrors the sibling promptbox background onto --ws-crown-bg", async () => {
    const now = Date.now();
    const state = makeState({
      thr_bg: {
        kind: "unsnoozed",
        at: now - 60_000,
        snoozedAt: now - 3 * 24 * 60 * 60_000,
        trigger: "event",
      },
    });

    function FramedCrownHost() {
      return (
        <div data-app-composer="">
          <CrownHost />
          <div data-follow-up-composer-anchor="">
            <div
              data-promptbox=""
              style={{ backgroundColor: "rgb(17, 17, 17)" }}
            />
          </div>
        </div>
      );
    }

    const view = renderSlot(
      { component: FramedCrownHost },
      {},
      {
        context: { threadId: "thr_bg", projectId: null },
        composer: {
          text: "",
          scope: {
            kind: "thread",
            threadId: "thr_bg",
            projectId: "proj_1",
            environmentId: null,
          },
        },
        rpc: {
          state: async () => state,
        },
      },
    );

    const slot = await waitFor(() => {
      const el = view.container.querySelector<HTMLElement>(
        '[data-ws-arrival-thread="thr_bg"]',
      );
      expect(el).toBeTruthy();
      return el!;
    });
    expect(slot.style.getPropertyValue("--ws-crown-bg")).toBe(
      "rgb(17, 17, 17)",
    );
  });

  it("navigates to the spawning thread when clicking a linked thread in the crown", async () => {
    const now = Date.now();
    const state = makeState({
      thr_child: {
        kind: "unseen",
        at: now - 2 * 60 * 60_000,
        origin: {
          kind: "thread",
          threadId: "thr_parent",
          title: "Nightly health monitor",
        },
      },
    });

    const view = renderSlot(
      { component: CrownHost },
      {},
      {
        context: { threadId: "thr_child", projectId: null },
        composer: {
          text: "",
          scope: {
            kind: "thread",
            threadId: "thr_child",
            projectId: "proj_1",
            environmentId: null,
          },
        },
        rpc: {
          state: async () => state,
        },
      },
    );

    const link = await waitFor(() =>
      view.getByRole("button", { name: "Nightly health monitor" }),
    );
    fireEvent.click(link);
    expect(view.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "thr_parent",
    });
  });

  it("clears arrival on interaction or leaving after >=5s, but not on quick leave or Skip", async () => {
    vi.useFakeTimers();
    const clearCalls: string[] = [];
    const now = Date.now();
    const state = makeState({
      thr_short: {
        kind: "unseen",
        at: now - 5 * 60_000,
        origin: { kind: "background" },
      },
      thr_long: {
        kind: "unsnoozed",
        at: now - 2 * 60_000,
        snoozedAt: now - 2 * 24 * 60 * 60_000,
        reason: "Wait until after release",
        trigger: "timer",
      },
      thr_skip: {
        kind: "stale-active",
        at: now - 8 * 60_000,
        lastViewedAt: now - 5 * 24 * 60 * 60_000,
        summary: "new review submitted",
      },
      thr_interact: {
        kind: "unseen",
        at: now - 10 * 60_000,
        origin: { kind: "workflow" },
      },
    });

    const rpc = {
      state: async () => state,
      clearArrival: async (input: unknown) => {
        const { threadId } = input as { threadId: string };
        clearCalls.push(threadId);
        delete state.arrivals[threadId];
        return { ok: true as const };
      },
    };

    const view = renderSlot(
      { component: TrackerHost },
      { activeId: "thr_short" },
      {
        context: { threadId: "thr_short", projectId: null },
        rpc,
      },
    );

    // Let initial state RPC resolve.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Leave thr_short after only 2 seconds -> must NOT clear.
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    view.rerender(<TrackerHost activeId="thr_long" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(clearCalls).toEqual([]);

    // Leave thr_long after 5.5 seconds -> MUST clear.
    await act(async () => {
      vi.advanceTimersByTime(5_500);
    });
    view.rerender(<TrackerHost activeId="thr_skip" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(clearCalls).toEqual(["thr_long"]);

    // Dwell 6s on thr_skip, then mark skipped before leaving -> must NOT clear.
    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });
    markArrivalSkipped("thr_skip");
    view.rerender(<TrackerHost activeId="thr_interact" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(clearCalls).toEqual(["thr_long"]);

    // Interacting immediately clears thr_interact without waiting 5s.
    await act(async () => {
      vi.advanceTimersByTime(500);
      notifyThreadSubmitted("thr_interact");
      await Promise.resolve();
    });
    expect(clearCalls).toEqual(["thr_long", "thr_interact"]);
  });
});
