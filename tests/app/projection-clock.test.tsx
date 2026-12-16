// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  useWorkstreams,
  type ServerState,
} from "../../src/app/useWorkstreams.ts";
import { useState } from "react";
import {
  nextDormancyDeadline,
  projectWorkstreams,
  DAY_MS,
} from "../../src/domain/project.ts";
import {
  NextUpCommandBridge,
  openNextUpThread,
} from "../../src/app/upNext/NextUpCommand.tsx";
import {
  agedKind,
  selectUpNext,
  UP_NEXT_STALE_AFTER_MS,
} from "../../src/domain/upNext.ts";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze.ts";
import { section, sidebarThread } from "./fixtures.ts";

const harness = vi.hoisted(() => ({
  sidebar: {
    current: {
      status: "ready",
      threads: [] as unknown[],
      sections: [] as unknown[],
      projects: [],
    },
  },
}));

vi.mock("@get-bb/plugin-sdk/app", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@get-bb/plugin-sdk/app")>();
  const { useMemo } = await import("react");
  return {
    ...sdk,
    useRpc: () => {
      const rpc = sdk.useRpc();
      return useMemo(() => ({ call: rpc.call }), [rpc]);
    },
    experimental_useSidebarThreads: () => harness.sidebar.current,
  };
});

vi.mock("../../src/domain/project.ts", async (importOriginal) => {
  const domain =
    await importOriginal<typeof import("../../src/domain/project.ts")>();
  return {
    ...domain,
    projectWorkstreams: vi.fn(domain.projectWorkstreams),
    nextDormancyDeadline: vi.fn(domain.nextDormancyDeadline),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(projectWorkstreams).mockClear();
  vi.mocked(nextDormancyDeadline).mockClear();
});

function state(): ServerState {
  return {
    analysis: {},
    recaps: {},
    dismissedRecaps: [],
    order: { workstreams: [], threads: {}, focused: [] },
    snoozes: {},
    snoozePrefs: DEFAULT_SNOOZE_PREFS,
    tree: { workstreams: [], groups: {}, assignments: {}, revision: 1 },
    pendingSuggestions: 0,
  };
}

function rpc(overrides: Record<string, unknown> = {}) {
  return {
    state: vi.fn(async () => state()),
    prefs: vi.fn(async () => ({ prefs: {} })),
    ...overrides,
  };
}

it("keeps the projection and Up Next options through a minute with no deadline", async () => {
  vi.useFakeTimers();
  const at = 100 * DAY_MS;
  vi.setSystemTime(at);
  harness.sidebar.current = {
    status: "ready",
    threads: [sidebarThread("t1")],
    sections: [],
    projects: [],
  };
  let latest!: ReturnType<typeof useWorkstreams>;
  function Suite() {
    latest = useWorkstreams();
    return <output data-testid="now">{latest.now}</output>;
  }
  const slot = renderSlot({ component: Suite }, {}, { rpc: rpc() });
  await act(async () => {});
  const projection = latest.projection;
  const upNextOptions = latest.upNextOptions;
  const calls = vi.mocked(projectWorkstreams).mock.calls.length;

  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(within(slot.container).getByTestId("now").textContent).toBe(
    String(at),
  );
  expect(latest.now).toBe(at);
  expect(latest.projection).toBe(projection);
  expect(latest.upNextOptions).toBe(upNextOptions);
  expect(vi.mocked(projectWorkstreams).mock.calls.length).toBe(calls);
  slot.lifecycle.unmount();
});

it("rebuilds at the dormancy and Up Next staleness boundaries", async () => {
  vi.useFakeTimers();
  const at = 100 * DAY_MS;
  vi.setSystemTime(at);
  const quietAt = at - 30 * DAY_MS;
  const staleAt = at - 7 * DAY_MS;
  const quiet = sidebarThread("quiet", {
    sectionId: "sec_quiet",
    latestAttentionAt: quietAt,
  });
  const stale = sidebarThread("stale", { latestAttentionAt: staleAt });
  const stored = state();
  stored.analysis.stale = {
    recap: "Need your answer.",
    state: "needs-input",
    ask: "Approve?",
    title: null,
    revision: staleAt,
    at,
    model: "m",
  };
  harness.sidebar.current = {
    status: "ready",
    threads: [quiet, stale],
    sections: [section("sec_quiet", "Quiet")],
    projects: [],
  };
  let latest!: ReturnType<typeof useWorkstreams>;
  function Suite() {
    latest = useWorkstreams();
    return <output>{latest.now}</output>;
  }
  const slot = renderSlot(
    { component: Suite },
    {},
    { rpc: rpc({ state: vi.fn(async () => stored) }) },
  );
  await act(async () => {});
  expect(
    latest.projection.groups.some((group) => group.id === "sec_quiet"),
  ).toBe(true);
  expect(agedKind(stale, latest.upNextOptions.kindOf(stale), latest.now)).toBe(
    "needs-input",
  );

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(latest.now).toBe(at + 1);
  expect(latest.projection.dormant.map((group) => group.id)).toContain(
    "sec_quiet",
  );
  expect(agedKind(stale, latest.upNextOptions.kindOf(stale), latest.now)).toBe(
    "other",
  );
  slot.lifecycle.unmount();
});

it("derives one projection and one set of deadlines for every surface", async () => {
  vi.useFakeTimers();
  const at = 100 * DAY_MS;
  vi.setSystemTime(at);
  const thread = sidebarThread("t1", { latestAttentionAt: at - DAY_MS });
  harness.sidebar.current = {
    status: "ready",
    threads: [thread],
    sections: [],
    projects: [],
  };
  const seen: ReturnType<typeof useWorkstreams>[] = [];
  let rerender!: () => void;
  function Consumer({ index }: { index: number }) {
    seen[index] = useWorkstreams();
    return null;
  }
  function Suite() {
    const [, setCount] = useState(0);
    rerender = () => setCount((count) => count + 1);
    return (
      <>
        <NextUpCommandBridge />
        <Consumer index={0} />
        <Consumer index={1} />
        <Consumer index={2} />
      </>
    );
  }
  const slot = renderSlot({ component: Suite }, {}, { rpc: rpc() });
  await act(async () => {});
  const derive = () => ({
    projections: vi.mocked(projectWorkstreams).mock.calls.length,
    dormancy: vi.mocked(nextDormancyDeadline).mock.calls.length,
  });
  const before = derive();

  // Parent renders reuse the projection without deriving anything.
  act(() => rerender());
  act(() => rerender());
  expect(derive()).toEqual(before);

  // A sidebar change derives once for all three surfaces, which see the
  // same projection, clock reading, and Up Next options.
  harness.sidebar.current = {
    ...harness.sidebar.current,
    threads: [{ ...thread, isUnread: true }],
  };
  act(() => rerender());
  expect(derive()).toEqual({
    projections: before.projections + 1,
    dormancy: before.dormancy + 1,
  });
  expect(seen[1]!.projection).toBe(seen[0]!.projection);
  expect(seen[2]!.projection).toBe(seen[0]!.projection);
  expect(seen[1]!.upNextOptions).toBe(seen[0]!.upNextOptions);
  expect(seen[2]!.now).toBe(seen[0]!.now);
  slot.lifecycle.unmount();
});

it("opens the oldest unviewed thread first even when a recently viewed card has a newer turn", async () => {
  vi.useFakeTimers();
  const at = 100 * DAY_MS;
  vi.setSystemTime(at);
  harness.sidebar.current = {
    status: "ready",
    sections: [],
    projects: [],
    threads: [
      sidebarThread("review", {
        isUnread: true,
        hasPendingInteraction: true,
        latestAttentionAt: at,
        lastReadAt: at - DAY_MS,
      }),
      sidebarThread("finish", {
        isUnread: false,
        latestAttentionAt: at - DAY_MS,
        lastReadAt: at,
      }),
    ],
  };
  const slot = renderSlot(
    { component: NextUpCommandBridge },
    {},
    {
      rpc: rpc({
        state: async () => ({
          ...state(),
          lastViewedAt: { review: at, finish: at - DAY_MS },
        }),
      }),
    },
  );
  await act(async () => {});
  act(() => openNextUpThread(null));
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "finish" },
  ]);
  slot.lifecycle.unmount();
});

it("lets the next-Up-Next command derive only when it runs", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100 * DAY_MS);
  harness.sidebar.current = {
    status: "ready",
    threads: [
      sidebarThread("t1", { isUnread: true }),
      sidebarThread("t2", { isUnread: true }),
    ],
    sections: [],
    projects: [],
  };
  let rerender!: () => void;
  function Suite() {
    const [, setCount] = useState(0);
    rerender = () => setCount((count) => count + 1);
    return <NextUpCommandBridge />;
  }
  const slot = renderSlot({ component: Suite }, {}, { rpc: rpc() });
  await act(async () => {});
  harness.sidebar.current = {
    ...harness.sidebar.current,
    threads: [...harness.sidebar.current.threads],
  };
  act(() => rerender());
  expect(projectWorkstreams).not.toHaveBeenCalled();
  act(() => openNextUpThread(null));
  expect(projectWorkstreams).toHaveBeenCalledOnce();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: expect.any(String) },
  ]);
  slot.lifecycle.unmount();
});

it("keeps a stale read thread with an open durable question in Up Next", async () => {
  vi.useFakeTimers();
  const at = 100 * DAY_MS;
  vi.setSystemTime(at);
  const stale = sidebarThread("stale-q", {
    sectionId: "sec_a",
    isUnread: false,
    hasPendingInteraction: false,
    latestAttentionAt: at - UP_NEXT_STALE_AFTER_MS - 6 * DAY_MS,
  });
  harness.sidebar.current = {
    status: "ready",
    threads: [stale],
    sections: [section("sec_a", "Security")],
    projects: [],
  };
  let latest!: ReturnType<typeof useWorkstreams>;
  function Suite() {
    latest = useWorkstreams();
    return null;
  }
  const slot = renderSlot(
    { component: Suite },
    {},
    {
      rpc: rpc({
        state: vi.fn(async () => ({
          ...state(),
          pendingQuestions: ["stale-q"],
        })),
      }),
    },
  );
  await act(async () => {});
  const row = latest.projection.rowOf.get("stale-q")!;
  expect(row.thread.hasPendingInteraction).toBe(true);
  expect(row.needsYou).toBe(true);
  expect(
    agedKind(row.thread, latest.upNextOptions.kindOf(row.thread), latest.now),
  ).toBe("needs-input");
  const selection = selectUpNext(latest.projection, {
    ...latest.upNextOptions,
    fill: false,
  });
  expect(selection.rows.map((entry) => entry.thread.id)).toEqual(["stale-q"]);
  slot.lifecycle.unmount();
});
