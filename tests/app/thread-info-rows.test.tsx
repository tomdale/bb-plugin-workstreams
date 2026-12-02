// @vitest-environment jsdom
import type { ExperimentalDetailRowProps } from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  WorkstreamAssignment,
  WorkstreamState,
} from "../../src/domain/workstreams.ts";
import {
  ThreadGoalRow,
  ThreadWorkstreamRow,
} from "../../src/app/thread/ThreadInfoRows.tsx";
import { WORKSTREAM_ICON } from "../../src/app/workstream-icon.ts";
import { emptyState } from "./fixtures.ts";

vi.mock("@get-bb/plugin-sdk/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-bb/plugin-sdk/app")>()),
  experimental_DetailRow: ({
    label,
    icon,
    align,
    children,
  }: ExperimentalDetailRowProps) => (
    <div data-icon={icon} data-align={align}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  ),
}));

afterEach(cleanup);

function assignment(
  threadId: string,
  overrides: Partial<WorkstreamAssignment> = {},
): WorkstreamAssignment {
  return {
    threadId,
    workstreamId: "web",
    label: "Web",
    status: "assigned",
    provenance: "manual",
    ancestorIds: ["web"],
    evidence: null,
    inheritedFrom: null,
    ...overrides,
  };
}

const tree = (
  assignments: WorkstreamState["assignments"] = {},
): WorkstreamState => ({
  workstreams: [
    { id: "web", name: "Web", description: "", parentId: null, aliases: [] },
    {
      id: "design",
      name: "Design",
      description: "",
      parentId: null,
      aliases: [],
    },
    {
      id: "research",
      name: "Research",
      description: "",
      parentId: "design",
      aliases: [],
    },
  ],
  groups: {},
  assignments,
  revision: 1,
  colors: { web: { hue: 47, level: 0 } },
  categories: {
    web: {
      id: "revision",
      categories: [{ id: "navigation", name: "Navigation", threadIds: ["t1"] }],
    },
  },
});
const props = (threadId: string) => ({
  threadId,
  projectId: "proj_1",
  environment: null,
});

it("links to Overview in the workstream's identity color, shows its category, and moves via the picker", async () => {
  const threadMove = vi.fn(() => ({ assignment: assignment("t1") }));
  const slot = renderSlot({ component: ThreadWorkstreamRow }, props("t1"), {
    context: { threadId: "another-pane", projectId: "proj_1" },
    rpc: {
      state: () => ({ ...emptyState(), tree: tree({ t1: assignment("t1") }) }),
      threadMove,
    },
  });
  const overview = await slot.findByRole("button", { name: "Web" });
  expect(overview.style.getPropertyValue("--ws-hue")).toBe("47");
  expect(slot.getByText("Workstream").parentElement?.dataset.icon).toBe(
    WORKSTREAM_ICON,
  );
  expect(
    slot.getByText("Navigation").classList.contains("text-muted-foreground"),
  ).toBe(true);
  fireEvent.click(overview);
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "overview/web" },
  });
  const moveTo = slot.getByRole("button", { name: "Move to" });
  expect(moveTo.textContent).toBe("");
  expect(moveTo.querySelector('[data-icon="ChevronDown"]')).toBeTruthy();
  fireEvent.click(moveTo);
  expect(screen.queryByRole("button", { name: "Design" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Design › Research" }));
  await waitFor(() =>
    expect(threadMove).toHaveBeenCalledWith({
      threadId: "t1",
      workstreamId: "research",
    }),
  );
  expect(slot.inspection.sdkCalls).toEqual([]);
});

it("can hand a manual workstream back to Automatic through the same picker", async () => {
  const threadAutomatic = vi.fn(() => ({
    assignment: assignment("t1", { provenance: "automatic" }),
  }));
  const slot = renderSlot({ component: ThreadWorkstreamRow }, props("t1"), {
    rpc: {
      state: () => ({ ...emptyState(), tree: tree({ t1: assignment("t1") }) }),
      threadAutomatic,
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Move to" }));
  fireEvent.click(screen.getByRole("button", { name: /^Automatic/ }));
  await waitFor(() =>
    expect(threadAutomatic).toHaveBeenCalledWith({ threadId: "t1" }),
  );
});

it("shows No workstream as an inline picker trigger for an unplaced top-level thread", async () => {
  const threadMove = vi.fn(() => ({ assignment: assignment("t1") }));
  const slot = renderSlot({ component: ThreadWorkstreamRow }, props("t1"), {
    rpc: {
      state: () => ({
        ...emptyState(),
        tree: tree({
          t1: assignment("t1", {
            workstreamId: null,
            label: null,
            status: "none",
          }),
        }),
      }),
      threadMove,
    },
  });
  const trigger = await slot.findByRole("button", { name: "No workstream" });
  expect(trigger.querySelector('[data-icon="ChevronDown"]')).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Move to" })).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "Web" }));
  await waitFor(() =>
    expect(threadMove).toHaveBeenCalledWith({
      threadId: "t1",
      workstreamId: "web",
    }),
  );
});

it("shows an inherited workstream without a picker for a child thread", async () => {
  const slot = renderSlot({ component: ThreadWorkstreamRow }, props("child"), {
    rpc: {
      state: () => ({
        ...emptyState(),
        tree: tree({
          child: assignment("child", {
            inheritedFrom: "parent",
            status: "none",
            workstreamId: null,
            label: null,
          }),
        }),
      }),
      recap_get: () => ({
        recap: null,
        dismissed: false,
        assignment: assignment("parent"),
      }),
    },
  });
  await slot.findByRole("button", { name: "Web" });
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "recap_get",
    input: { threadId: "parent" },
  });
  expect(slot.getByText("(follows parent)")).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Move to" })).toBeNull();
});

it("waits for an archived thread's record before rendering the workstream and picker", async () => {
  const record = {
    recap: null,
    dismissed: false,
    assignment: assignment("archived"),
  };
  let resolve!: (value: typeof record) => void;
  const recap_get = vi.fn(
    () =>
      new Promise<typeof record>((done) => {
        resolve = done;
      }),
  );
  const slot = renderSlot(
    { component: ThreadWorkstreamRow },
    props("archived"),
    {
      sidebarThreads: { threads: [], sections: [] },
      rpc: { state: () => ({ ...emptyState(), tree: tree() }), recap_get },
    },
  );
  await waitFor(() =>
    expect(recap_get).toHaveBeenCalledWith({ threadId: "archived" }),
  );
  expect(slot.container.innerHTML).toBe("");
  await act(async () => resolve(record));
  await slot.findByRole("button", { name: "Web" });
  expect(slot.getByRole("button", { name: "Move to" })).toBeTruthy();
});

it("shows a top-aligned Goal only when the pane's thread has a recorded goal", async () => {
  const state = () => ({
    ...emptyState(),
    analysis: { t1: { goal: "Restore keyboard navigation." } },
  });
  const slot = renderSlot({ component: ThreadGoalRow }, props("t1"), {
    rpc: { state },
  });
  await slot.findByText("Restore keyboard navigation.");
  expect(slot.getByText("Goal").parentElement?.dataset.align).toBe("start");
  const absent = renderSlot({ component: ThreadGoalRow }, props("t2"), {
    rpc: { state },
  });
  await waitFor(() =>
    expect(absent.inspection.rpcCalls.map(({ method }) => method)).toContain(
      "state",
    ),
  );
  expect(absent.container.innerHTML).toBe("");
});
