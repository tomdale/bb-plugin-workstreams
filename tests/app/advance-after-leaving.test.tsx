// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
const routeState = vi.hoisted(() => ({ threadId: null as string | null }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@get-bb/plugin-sdk/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-bb/plugin-sdk/app")>()),
  useBbContext: () => ({ projectId: null, threadId: routeState.threadId }),
}));

import {
  experimental_useSidebarThreads,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import {
  clearRecapArchive,
  markRecapArchive,
  requestArchive,
} from "../../src/app/archive/actions.ts";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { snoozeThreads } from "../../src/app/snooze/actions.ts";
import {
  ADVANCE_DELAY_MS,
  AdvanceAfterLeaving,
  EXTERNAL_ARCHIVE_DELAY_MS,
  REQUEST_SETTLE_DELAY_MS,
} from "../../src/app/upNext/AdvanceAfterLeaving.tsx";
import { publishSidebarUpNext } from "../../src/app/upNext/sidebarOrder.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";
import type { ThreadSnooze } from "../../src/domain/snooze.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  toast.mockClear();
  routeState.threadId = null;
  window.history.replaceState(null, "", "/");
  publishSidebarUpNext(null);
  clearRecapArchive("beta");
  clearRecapArchive("ask");
  clearRecapArchive("other");
  vi.useRealTimers();
});

const blocked = (latestAttentionAt: number) => ({
  sectionId: "sec_a",
  hasPendingInteraction: true,
  indicator: "waiting-for-input" as const,
  latestAttentionAt,
});

/** Three threads blocked on the user, so Up Next ranks ask, beta, other. */
const threading = () => [
  sidebarThread("ask", blocked(300)),
  sidebarThread("beta", blocked(200)),
  sidebarThread("other", blocked(100)),
];

type Listing = {
  status: "ready";
  threads: PluginSidebarThread[];
  sections: ReturnType<typeof section>[];
  projects: never[];
  experimental_archived: null;
};

const listing = (threads: PluginSidebarThread[]): Listing => ({
  status: "ready",
  threads,
  sections: [section("sec_a", "Alpha")],
  projects: [],
  experimental_archived: null,
});

type Snoozes = Record<string, ThreadSnooze>;

/** What the sidebar lists, replaceable the way archiving replaces it. */
type Sidebar = { threads: PluginSidebarThread[] };

/**
 * The bridge with the state feed it reads, as BB mounts them. BB hands the
 * sidebar a new list; the harness's snapshot is mutated the same way, which is
 * how `sidebar-fixture.tsx` publishes thread changes too.
 */
function App({ sidebar }: { sidebar: Sidebar }) {
  experimental_useSidebarThreads().threads = sidebar.threads;
  return (
    <>
      <ServerStateRealtime />
      <AdvanceAfterLeaving />
    </>
  );
}

function mount(viewed: string, sidebarThreads: Listing, snoozes: Snoozes) {
  routeState.threadId = viewed;
  const sidebar: Sidebar = { threads: sidebarThreads.threads };
  const slot = renderSlot({ component: App }, { sidebar }, {
    context: { threadId: viewed, projectId: null },
    sidebarThreads,
    settings: {},
    rpc: {
      prefs: () => ({ prefs: parsePrefs({}) }),
      threadUnarchive: () => ({ ok: true }),
      unsnooze: () => ({ ok: true }),
      state: () => ({
        ...emptyState(),
        analysis: {},
        recaps: {},
        order: { workstreams: [], threads: {}, focused: [] },
        snoozes,
        snoozePrefs: {},
      }),
    },
  } as never);
  return { ...slot, sidebar };
}

/**
 * Mounts with the plugin's state already read, as the app has it by the time a
 * thread is snoozed.
 */
async function mountLoaded(
  viewed: string,
  sidebarThreads: Listing,
  snoozes: Snoozes,
) {
  const slot = await mount(viewed, sidebarThreads, snoozes);
  await act(async () => {
    await slot.emitRealtime("changed", {});
  });
  return slot;
}

/** Snoozes land through the plugin's state, as they do in the app. */
async function snooze(
  slot: Awaited<ReturnType<typeof mount>>,
  snoozes: Snoozes,
  threadId: string,
) {
  await act(async () => {
    snoozes[threadId] = {
      until: Date.now() + 3_600_000,
      events: false,
      attentionAt: 0,
      at: 0,
    } as ThreadSnooze;
    await slot.emitRealtime("changed", {});
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ADVANCE_DELAY_MS + 50);
  });
}

/** Drops threads from the sidebar without moving the route. */
async function dropFromSidebar(
  slot: Awaited<ReturnType<typeof mount>>,
  ...ids: string[]
) {
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.filter(
      (thread) => !ids.includes(thread.id),
    );
    slot.rerender(<App sidebar={slot.sidebar} />);
  });
}

/** Moves the active route and rerenders. */
async function navigateRoute(
  slot: Awaited<ReturnType<typeof mount>>,
  threadId: string | null,
  pathname = threadId === null ? "/" : `/projects/p/threads/${threadId}`,
) {
  await act(async () => {
    window.history.replaceState(null, "", pathname);
    routeState.threadId = threadId;
    slot.rerender(<App sidebar={slot.sidebar} />);
  });
}

/**
 * Takes threads out of the sidebar without BB changing the route, as an
 * external archive (CLI, another device, another plugin) does.
 */
async function archiveExternally(
  slot: Awaited<ReturnType<typeof mount>>,
  ...ids: string[]
) {
  await dropFromSidebar(slot, ...ids);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS + 50);
  });
}

it("opens the next Up Next thread once the thread in view is snoozed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("beta", listing(threading()), snoozes);
  await snooze(slot, snoozes, "beta");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("leaves the user where they are when another thread is snoozed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("beta", listing(threading()), snoozes);
  await snooze(slot, snoozes, "ask");
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("opens the next Up Next thread when the thread in view is archived externally", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await archiveExternally(slot, "beta");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("skips the threads an archive took with it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await archiveExternally(slot, "beta", "other");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
});

it("stays where it is when Up Next has nowhere else to go", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("ask", listing([threading()[0]!]), snoozes);
  await snooze(slot, snoozes, "ask");
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("follows the order the sidebar draws", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  // The sidebar holds the open thread where the user found it.
  await act(async () => publishSidebarUpNext(["beta", "ask", "other"]));
  await archiveExternally(slot, "beta");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
});

it("doesn't open a thread that left before the move was made", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("beta", listing(threading()), snoozes);
  // Snoozing waits out the delay before it moves; the thread it chose is
  // archived in the meantime.
  await act(async () => {
    snoozes.beta = {
      until: Date.now() + 3_600_000,
      events: false,
      attentionAt: 0,
      at: 0,
    } as ThreadSnooze;
    await slot.emitRealtime("changed", {});
  });
  await dropFromSidebar(slot, "other");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ADVANCE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("says what left and offers Undo on external archive, which unarchives and reopens it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await archiveExternally(slot, "beta");
  expect(toast).toHaveBeenCalledOnce();
  const [title, options] = toast.mock.calls[0]!;
  expect(title).toBe("“Title beta” was archived");
  expect(options.description).toBe("Opened “Title other”");
  expect(options.action.label).toBe("Undo");
  await act(async () => options.action.onClick());
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "threadUnarchive"),
  ).toEqual([expect.objectContaining({ input: { threadId: "beta" } })]);
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
    { method: "toThread", threadId: "beta" },
  ]);
});

it("wakes a snoozed thread on Undo and reopens it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("beta", listing(threading()), snoozes);
  await snooze(slot, snoozes, "beta");
  const [, options] = toast.mock.calls[0]!;
  await act(async () => options.action.onClick());
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "unsnooze"),
  ).toEqual([
    expect.objectContaining({
      input: expect.objectContaining({ threadIds: ["beta"] }),
    }),
  ]);
  expect(slot.inspection.navigateCalls.at(-1)).toEqual({
    method: "toThread",
    threadId: "beta",
  });
});

it("names a snooze made elsewhere, and leaves this app's snoozes to their own toast", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const snoozes: Snoozes = {};
  const slot = await mountLoaded("beta", listing(threading()), snoozes);
  await snooze(slot, snoozes, "beta");
  expect(toast.mock.calls.map(([title]) => title)).toEqual([
    "“Title beta” was snoozed",
  ]);
  toast.mockClear();
  delete snoozes.beta;
  const here = await mountLoaded("other", listing(threading()), snoozes);
  snoozeThreads(async () => {}, [{ id: "other" }], {
    until: Date.now() + 3_600_000,
    events: false,
  });
  await snooze(here, snoozes, "other");
  expect(here.inspection.navigateCalls).toContainEqual({
    method: "toThread",
    threadId: "ask",
  });
  // Only the snooze's own toast, with its Undo.
  expect(toast.mock.calls.map(([title]) => title)).toEqual([
    expect.stringMatching(/^Snoozed /),
  ]);
});

it("waits for BB's archive to navigate to the composer and posts no duplicate toast", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  // BB optimistically removes the thread from the sidebar before archiveAll resolves.
  await dropFromSidebar(slot, "beta");
  // Even past the old 50 ms mark, archiveAll is still in flight — do not race BB.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  // BB's archiveAll settles, navigates to `/`, and posts BB's own "Thread archived" toast.
  await navigateRoute(slot, null, "/");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
  // Letting the fallback window pass never fires a second move or toast.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
});

it("advances immediately without a duplicate toast when BB moves to `/` in the same render", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.filter(
      (thread) => thread.id !== "beta",
    );
    window.history.replaceState(null, "", "/");
    routeState.threadId = null;
    slot.rerender(<App sidebar={slot.sidebar} />);
  });
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
});

it("holds off past EXTERNAL_ARCHIVE_DELAY_MS while a Workstreams requestArchive is in flight", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  let finishRequest!: () => void;
  const pending = requestArchive(
    {
      requestArchive: () =>
        new Promise<void>((resolve) => {
          finishRequest = resolve;
        }),
    },
    ["beta"],
  );
  await dropFromSidebar(slot, "beta");
  // Even a multi-second archiveAll or confirmation dialog never triggers an early move.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS * 2);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  // Request resolves and BB navigates to `/`.
  await act(async () => {
    finishRequest();
    await pending;
  });
  await navigateRoute(slot, null, "/");
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
});

it("falls back without a duplicate toast if a tracked requestArchive settles without changing routes", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  let finishRequest!: () => void;
  const pending = requestArchive(
    {
      requestArchive: () =>
        new Promise<void>((resolve) => {
          finishRequest = resolve;
        }),
    },
    ["beta"],
  );
  await dropFromSidebar(slot, "beta");
  await act(async () => {
    finishRequest();
    await pending;
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(REQUEST_SETTLE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
});

it("cancels the pending move when an optimistic archive rolls back", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const initial = threading();
  const slot = await mountLoaded("beta", listing(initial), {});
  await dropFromSidebar(slot, "beta");
  // Archive failed and BB restored the thread in the sidebar.
  await act(async () => {
    slot.sidebar.threads = initial;
    slot.rerender(<App sidebar={slot.sidebar} />);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("stays put when BB moves to a surviving split pane or the user opens another thread", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await dropFromSidebar(slot, "beta");
  await navigateRoute(slot, "ask");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("stays put when the user navigates to a non-composer route while an archive is in flight", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mountLoaded("beta", listing(threading()), {});
  await dropFromSidebar(slot, "beta");
  await navigateRoute(slot, null, "/plugins/workstreams/home");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXTERNAL_ARCHIVE_DELAY_MS + 50);
  });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("advances promptly with its own toast when archived from the recap card, and consumes the mark", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const initial = threading();
  const slot = await mountLoaded("beta", listing(initial), {});
  markRecapArchive("beta");
  await dropFromSidebar(slot, "beta");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ADVANCE_DELAY_MS + 10);
  });
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).toHaveBeenCalledOnce();
  expect(toast.mock.calls[0]?.[0]).toBe("“Title beta” was archived");

  // Re-opening beta after an unarchive and archiving via BB does not reuse the recap mark.
  toast.mockClear();
  await act(async () => {
    slot.sidebar.threads = initial;
    routeState.threadId = "beta";
    slot.rerender(<App sidebar={slot.sidebar} />);
  });
  await dropFromSidebar(slot, "beta");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ADVANCE_DELAY_MS + 50);
  });
  // Still waiting for BB, not jumping early at 50 ms.
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).not.toHaveBeenCalled();
});
