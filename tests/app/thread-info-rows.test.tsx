// @vitest-environment jsdom
import type { ExperimentalDetailRowProps } from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  WorkstreamAssignment,
  WorkstreamState,
} from "../../src/domain/workstreams.ts";
import {
  ThreadGoalRow,
  ThreadPullRequestsRow,
  ThreadWorkstreamRow,
} from "../../src/app/thread/ThreadInfoRows.tsx";
import { pullRequestSubPath } from "../../src/app/pullRequests/model.ts";
import {
  PULL_REQUEST_ICON,
  WORKSTREAM_ICON,
} from "../../src/app/workstream-icon.ts";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import { emptyState } from "./fixtures.ts";
import { link, trackedPullRequest } from "./pull-request-fixtures.ts";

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

describe("the Pull requests row", () => {
  const harbor = trackedPullRequest({
    number: 46,
    title: "Serve the dial",
    status: "ready",
    links: [link("t1", { position: 0 })],
  });
  const quay = trackedPullRequest({
    number: 47,
    title: "Retire the old dial",
    status: "merged",
    links: [link("t1", { position: 1 }), link("t2")],
  });
  const mountRow = (
    threadId: string,
    items: TrackedPullRequest[],
    options: { openTab?: () => boolean; track?: () => unknown } = {},
  ) =>
    renderSlot({ component: ThreadPullRequestsRow }, props(threadId), {
      experimental_panel: { openTab: options.openTab ?? (() => true) },
      rpc: {
        pullRequests: () => ({ items }),
        pullRequestTrack: options.track ?? (() => undefined),
      } as never,
    });

  it("lists the thread's pull requests in link order, each opening in the side panel", async () => {
    const slot = mountRow("t1", [quay, harbor]);
    const list = await slot.findByRole("list", {
      name: "Linked pull requests",
    });
    expect(slot.getByText("Pull requests").parentElement?.dataset.icon).toBe(
      PULL_REQUEST_ICON.open,
    );
    const buttons = within(list).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "#46Serve the dial",
      "#47Retire the old dial",
    ]);
    expect(buttons.map((button) => button.dataset.tone)).toEqual([
      "ready",
      "merged",
    ]);
    fireEvent.click(buttons[1]!);
    expect(slot.inspection.experimental_panelCalls).toEqual([
      {
        method: "openTab",
        options: {
          tab: {
            id: "pull-request",
            context: { kind: "thread" },
            availability: "action",
          },
          params: { id: quay.id },
          title: "#47",
        },
      },
    ]);
  });

  it("names one pull request in the singular", async () => {
    const slot = mountRow("t2", [quay, harbor]);
    await slot.findByRole("list", { name: "Linked pull requests" });
    expect(slot.getByText("Pull request")).toBeTruthy();
  });

  it("opens the Workstreams page's view without a side panel", async () => {
    const slot = mountRow("t1", [harbor], { openTab: () => false });
    fireEvent.click(
      await slot.findByRole("button", { name: /Serve the dial/ }),
    );
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "home",
      options: { subPath: pullRequestSubPath(harbor.id) },
    });
  });

  it("links another pull request from the row", async () => {
    const track = vi.fn(() => ({
      outcome: "linked",
      item: quay,
      readError: null,
    }));
    const slot = mountRow("t1", [harbor], { track });
    fireEvent.click(
      await slot.findByRole("button", { name: "Link pull request" }),
    );
    const form = slot.getByRole("form", { name: "Link pull request" });
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: quay.url },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith({ url: quay.url, threadId: "t1" }),
    );
    await waitFor(() =>
      expect(
        slot.queryByRole("form", { name: "Link pull request" }),
      ).toBeNull(),
    );
  });

  it("shows no row for a thread that links none", async () => {
    const slot = mountRow("t3", [harbor, quay]);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls.map(({ method }) => method)).toContain(
        "pullRequests",
      ),
    );
    expect(slot.container.innerHTML).toBe("");
  });
});
