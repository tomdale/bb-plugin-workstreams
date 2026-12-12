// @vitest-environment jsdom
import type {
  PluginSidebarThread,
  PluginSidebarThreadsState,
} from "@get-bb/plugin-sdk/app";
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { memo } from "react";
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useGoalContext } from "../../src/app/goalContext.ts";
import { useStableSidebarThreads } from "../../src/app/useStableSidebarThreads.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

const sidebarControl = vi.hoisted(() => {
  let snapshot: PluginSidebarThreadsState;
  const listeners = new Set<() => void>();
  return {
    subscriptions: 0,
    snapshot: () => snapshot,
    set: (next: PluginSidebarThreadsState) => {
      snapshot = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      sidebarControl.subscriptions++;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock("@get-bb/plugin-sdk/app", async (importActual) => {
  const actual = await importActual<typeof import("@get-bb/plugin-sdk/app")>();
  const React = await import("react");
  return {
    ...actual,
    experimental_useSidebarThreads: function useMockSidebarThreads() {
      return React.useSyncExternalStore(
        sidebarControl.subscribe,
        sidebarControl.snapshot,
      );
    },
  };
});

let headingRenders = 0;
afterEach(() => {
  cleanup();
  headingRenders = 0;
  sidebarControl.subscriptions = 0;
});

const HeadingView = memo(function HeadingView({
  context,
}: {
  context: ReturnType<typeof useGoalContext>;
}) {
  headingRenders++;
  if (!context) return <p>no heading</p>;
  return (
    <div>
      <h2>{context.title}</h2>
      <p aria-label="goal">{context.goal ?? "none"}</p>
      <p aria-label="workstream">{context.workstream?.name ?? "other"}</p>
      <p aria-label="workstream color">
        {context.workstream?.color.hue ?? "none"}
      </p>
    </div>
  );
});

/** The heading's data, as the sticky heading receives it. */
function Heading() {
  const { threadId } = useBbContext();
  return <HeadingView context={useGoalContext(threadId)} />;
}

function WideProducer() {
  useStableSidebarThreads();
  return null;
}

function Headings() {
  return (
    <>
      <WideProducer />
      <Heading />
      <Heading />
    </>
  );
}

async function mount(
  thread: PluginSidebarThread,
  server: Record<string, unknown> = {},
  otherThreads: PluginSidebarThread[] = [],
) {
  installTestPluginRuntime();
  const sidebarThreads: PluginSidebarThreadsState = {
    status: "ready",
    threads: [thread, ...otherThreads],
    sections: [section("sec_1", "Lumen"), section("sec_2", "Other")],
    projects: [],
    experimental_archived: null,
  };
  sidebarControl.set(sidebarThreads);
  return renderSlot({ id: "heading", component: Heading } as never, {}, {
    settings: {},
    context: { threadId: thread.id, projectId: "proj_1" },
    rpc: { state: () => ({ ...emptyState(), ...server }) },
    sidebarThreads,
  } as never);
}

const analysis = (title: string) => ({
  recap: "r",
  state: "needs-input",
  ask: null,
  subject: null,
  title,
  drift: null,
  driftSectionId: null,
  revision: 1,
  at: 1,
  model: "m",
});

it("names the thread exactly as BB lists it, whatever the analysis inferred", async () => {
  const slot = await mount(
    sidebarThread("t1", { title: "Fix stale build cache", sectionId: "sec_1" }),
    // An analysis that predates the title, or one the user overrode.
    { analysis: { t1: analysis("Speed up the monorepo build") } },
  );
  expect(await slot.findByRole("heading", { level: 2 })).toHaveProperty(
    "textContent",
    "Fix stale build cache",
  );
  expect(slot.getByLabelText("workstream").textContent).toBe("Lumen");
  slot.lifecycle.unmount();
});

it("uses the parent thread's workstream color for a child thread in a different native section", async () => {
  const child = sidebarThread("child", {
    title: "Child",
    parentThreadId: "parent",
    sectionId: "sec_2",
  });
  const thread = sidebarThread("parent", {
    title: "Parent",
    sectionId: "sec_1",
  });
  const slot = await mount(
    child,
    {
      tree: {
        workstreams: [
          {
            id: "workstream",
            name: "Lumen",
            description: "",
            parentId: null,
            aliases: [],
          },
        ],
        groups: { sec_1: "workstream" },
        colors: { workstream: { hue: 211, level: 1 } },
        assignments: {},
        revision: 1,
      },
    },
    [thread],
  );
  await slot.findByRole("heading", { level: 2 });
  await waitFor(() =>
    expect(slot.getByLabelText("workstream color").textContent).toBe("211"),
  );
  expect(slot.getByLabelText("workstream").textContent).toBe("Lumen");
  slot.lifecycle.unmount();
});

it("shows BB's placeholder for an untitled thread, not a placeholder of its own", async () => {
  const thread = sidebarThread("t1", {
    title: null,
    titleFallback: "fix the cache thing…",
    displayTitle: "fix the cache thing…",
  });
  const slot = await mount(thread, {
    analysis: { t1: analysis("Fix stale build cache") },
  });
  const heading = await slot.findByRole("heading", { level: 2 });
  expect(heading.textContent).toBe("fix the cache thing…");
  expect(slot.queryByText(/Building a clear thread goal/)).toBeNull();
  slot.lifecycle.unmount();
});

it("shows the analyzed outcome even while running, never the latest recap headline", async () => {
  const thread = sidebarThread("t1", {
    title: "Fix stale build cache",
    status: "active",
  });
  const goal = "Keep builds fresh without clearing the cache manually.";
  const slot = await mount(thread, {
    analysis: {
      t1: { ...analysis("Fix stale build cache"), goal: goal },
    },
    recaps: { t1: { headline: "Changed directories", state: "review", at: 2 } },
  });
  await slot.findByRole("heading", { level: 2 });
  expect(slot.getByLabelText("goal").textContent).toBe(goal);
  expect(slot.queryByText("Changed directories")).toBeNull();
  slot.lifecycle.unmount();
});

it("omits an unknown or repeated outcome rather than falling back to recaps", async () => {
  const thread = sidebarThread("t1", { title: "Fix stale build cache" });
  for (const goal of [undefined, null, "Fix stale build cache"]) {
    const slot = await mount(thread, {
      analysis: { t1: { ...analysis("Fix stale build cache"), goal } },
      recaps: {
        t1: { headline: "Changed directories", state: "review", at: 2 },
      },
    });
    await slot.findByRole("heading", { level: 2 });
    expect(slot.getByLabelText("goal").textContent).toBe("none");
    slot.lifecycle.unmount();
  }
});

it("serves narrow goal contexts without rerendering for unrelated threads", async () => {
  installTestPluginRuntime();
  const selected = sidebarThread("t1", {
    title: "Selected thread",
    sectionId: "sec_1",
  });
  const other = sidebarThread("other", { title: "Other thread" });
  const sidebarThreads: PluginSidebarThreadsState = {
    status: "ready",
    threads: [selected, other],
    sections: [section("sec_1", "Lumen")],
    projects: [],
    experimental_archived: null,
  };
  sidebarControl.set(sidebarThreads);
  const slot = renderSlot({ component: Headings }, {}, {
    context: { threadId: "t1", projectId: "proj_1" },
    rpc: { state: () => emptyState() },
    sidebarThreads,
  } as never);
  await slot.findAllByRole("heading", { level: 2 });
  const renders = headingRenders;
  expect(sidebarControl.subscriptions).toBe(1);

  const changed = sidebarThread("other", { title: "Changed elsewhere" });
  await act(async () =>
    sidebarControl.set({ ...sidebarThreads, threads: [selected, changed] }),
  );
  expect(headingRenders).toBe(renders);
  expect(slot.getAllByRole("heading", { level: 2 })[0]!.textContent).toBe(
    "Selected thread",
  );
  expect(sidebarControl.subscriptions).toBe(1);
  slot.lifecycle.unmount();
});

it("renders nothing for a thread BB doesn't list", async () => {
  installTestPluginRuntime();
  const sidebarThreads: PluginSidebarThreadsState = {
    status: "ready",
    threads: [],
    sections: [],
    projects: [],
    experimental_archived: null,
  };
  sidebarControl.set(sidebarThreads);
  const slot = renderSlot({ id: "heading", component: Heading } as never, {}, {
    settings: {},
    context: { threadId: "gone", projectId: "proj_1" },
    rpc: { state: () => emptyState() },
    sidebarThreads,
  } as never);
  expect(slot.getByText("no heading")).toBeTruthy();
  slot.lifecycle.unmount();
});
