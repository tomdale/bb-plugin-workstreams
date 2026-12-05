// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { WorkstreamState } from "../../src/domain/workstreams.ts";
import { workstreamIndex } from "../../src/domain/workstream-path.ts";
import {
  AUTOMATIC_WORKSTREAM_CHOICE,
  debugFeedbackThreadAction,
  inspectModelCallsThreadAction,
  moveToWorkstreamThreadAction,
  openParentThreadAction,
  registerWorkstreamsThreadActions,
  type WorkstreamActionData,
} from "../../src/app/thread/threadActions.ts";
import { sidebarThread } from "./fixtures.ts";

const tree: WorkstreamState = {
  workstreams: [
    {
      id: "area",
      name: "Area",
      description: "",
      parentId: null,
      aliases: [],
    },
    {
      id: "shipping",
      name: "Shipping",
      description: "",
      parentId: "area",
      aliases: [],
    },
    {
      id: "loose",
      name: "Loose ends",
      description: "",
      parentId: null,
      aliases: [],
    },
  ],
  groups: { sec_a: "shipping", sec_b: "loose" },
  assignments: {
    t1: {
      threadId: "t1",
      workstreamId: "shipping",
      status: "assigned",
      provenance: "manual",
      label: "Shipping",
      ancestorIds: ["area"],
      evidence: null,
      inheritedFrom: null,
    },
    auto1: {
      threadId: "auto1",
      workstreamId: "shipping",
      status: "assigned",
      provenance: "automatic",
      label: "Shipping",
      ancestorIds: ["area"],
      evidence: null,
      inheritedFrom: null,
    },
    kid: {
      threadId: "kid",
      workstreamId: "shipping",
      status: "assigned",
      provenance: "inherited",
      label: "Shipping",
      ancestorIds: ["area"],
      evidence: null,
      inheritedFrom: "t1",
    },
  },
  revision: 1,
};

function workstreamData(
  overrides: Partial<WorkstreamActionData> = {},
): WorkstreamActionData {
  const activeTree = "tree" in overrides ? overrides.tree : tree;
  return {
    tree: activeTree,
    index: workstreamIndex(activeTree?.workstreams ?? []),
    move: vi.fn(async () => undefined),
    automatic: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("Workstreams thread actions", () => {
  it("offers Open parent only for child threads and navigates to the parent", () => {
    const open = vi.fn();
    expect(openParentThreadAction({ parentThreadId: null }, open)).toBeNull();
    const action = openParentThreadAction({ parentThreadId: "parent_1" }, open);
    expect(action?.label).toBe("Open parent");
    action?.run({ requestRename: () => undefined });
    expect(open).toHaveBeenCalledWith("parent_1");
  });

  it("offers Automatic and only leaf workstreams in Move to workstream", () => {
    const data = workstreamData();
    const action = moveToWorkstreamThreadAction(
      { id: "t1", sectionId: "sec_a", isHidden: false },
      data,
    )!;
    expect(action.label).toBe("Move to workstream");
    expect(action.detail).toBe("Area › Shipping");
    expect(action.choices?.items).toEqual([
      {
        id: AUTOMATIC_WORKSTREAM_CHOICE,
        label: "Automatic",
        selected: false,
        disabled: false,
      },
      {
        id: "shipping",
        label: "Area › Shipping",
        selected: true,
        disabled: true,
      },
      {
        id: "loose",
        label: "Loose ends",
        selected: false,
        disabled: false,
      },
    ]);
    action.run({ value: "loose", requestRename: () => undefined });
    expect(data.move).toHaveBeenCalledWith("t1", "loose");
    action.run({
      value: AUTOMATIC_WORKSTREAM_CHOICE,
      requestRename: () => undefined,
    });
    expect(data.automatic).toHaveBeenCalledWith("t1");
  });

  it("marks Automatic selected for automatic threads and explains inherited child threads", () => {
    const data = workstreamData();
    const auto = moveToWorkstreamThreadAction(
      { id: "auto1", sectionId: "sec_a", isHidden: false },
      data,
    )!;
    expect(auto.detail).toBe("Automatic (Area › Shipping)");
    expect(auto.choices?.items[0]).toMatchObject({
      id: AUTOMATIC_WORKSTREAM_CHOICE,
      selected: true,
      disabled: true,
    });

    const fork = moveToWorkstreamThreadAction(
      { id: "kid", sectionId: "sec_a", isHidden: false },
      data,
    )!;
    expect(fork.choices?.items).toEqual([
      {
        id: "__follows_parent__",
        label: "Area › Shipping (follows its parent thread)",
        disabled: true,
      },
    ]);
  });

  it("hides Move to workstream for hidden threads or before the tree loads", () => {
    expect(
      moveToWorkstreamThreadAction(
        { id: "t1", sectionId: "sec_a", isHidden: true },
        workstreamData(),
      ),
    ).toBeNull();
    expect(
      moveToWorkstreamThreadAction(
        { id: "t1", sectionId: "sec_a", isHidden: false },
        workstreamData({ tree: undefined }),
      ),
    ).toBeNull();
  });

  it("offers Inspect model traces… only while the debug UI is enabled", () => {
    const open = vi.fn();
    const listed = new Map([["t1", sidebarThread("t1", { title: "Task" })]]);
    expect(
      inspectModelCallsThreadAction(
        { id: "t1" },
        { debug: false, listed },
        open,
      ),
    ).toBeNull();
    const action = inspectModelCallsThreadAction(
      { id: "t1" },
      { debug: true, listed },
      open,
    )!;
    expect(action.label).toBe("Inspect model traces…");
    expect(action.icon).toBe("workstreams/trace");
    action.run({ requestRename: () => undefined });
    expect(open).toHaveBeenCalledWith("t1", "Task");
  });

  it("offers Feedback in the header only while Debug UI and Feedback composer are enabled", () => {
    const open = vi.fn();
    expect(
      debugFeedbackThreadAction({ id: "t1" }, { debug: false }, open),
    ).toBeNull();
    const action = debugFeedbackThreadAction(
      { id: "t1" },
      { debug: true },
      open,
    )!;
    expect(action.label).toBe("Feedback");
    expect(action.icon).toBe("Bug");
    expect(action.detail).toMatch(/Workstreams feedback/);
    action.run({ requestRename: () => undefined });
    expect(open).toHaveBeenCalledWith("t1");
  });

  it("registers all four actions on hosts that support thread actions", () => {
    const experimental_threadAction = vi.fn();
    registerWorkstreamsThreadActions({
      slots: { experimental_threadAction },
    });
    expect(
      experimental_threadAction.mock.calls.map(([reg]) => [
        reg.id,
        reg.group,
        reg.placement ?? "menu",
      ]),
    ).toEqual([
      ["open-parent", "1_open", "menu"],
      ["move-to-workstream", "2_organize", "menu"],
      ["dismiss-up-next-protection", "2_organize", "menu"],
      ["inspect-model-calls", "3_settings", "menu"],
      ["debug-feedback", "3_settings", "header"],
    ]);
    expect(() => registerWorkstreamsThreadActions({ slots: {} })).not.toThrow();
  });
});
