import { describe, expect, it } from "vitest";
import { mootEdit, refusal, type TreeState } from "../../src/domain/tidy.ts";

const state: TreeState = {
  workstreams: [
    { id: "bb", name: "bb", parentId: null },
    { id: "todo", name: "Todo", parentId: "bb" },
    { id: "cli", name: "Cli", parentId: null },
  ],
  held: { todo: 1 },
  threadWorkstream: { t1: "todo" },
};

describe("mootEdit", () => {
  it("names edits that would change nothing: gone or already done", () => {
    expect(
      mootEdit({ op: "move-thread", thread: "gone", workstream: "cli" }, state),
    ).toBe("That thread is gone.");
    expect(
      mootEdit({ op: "move-thread", thread: "t1", workstream: "todo" }, state),
    ).toBe("The thread is already there.");
    expect(
      mootEdit(
        { op: "move-workstream", workstream: "todo", parent: "bb" },
        state,
      ),
    ).toBe("The workstream is already there.");
    expect(
      mootEdit({ op: "rename", workstream: "cli", name: "Cli" }, state),
    ).toBe("It already has that name.");
    expect(mootEdit({ op: "merge", from: "gone", into: "cli" }, state)).toBe(
      "A workstream it names is gone.",
    );
    const create = { op: "group" as const, name: "X", description: "" };
    expect(
      mootEdit({ ...create, parent: null, children: ["gone"] }, state),
    ).toBe("The workstreams it would hold are gone.");
    // One child left still makes a group worth creating.
    expect(
      mootEdit({ ...create, parent: null, children: ["gone", "cli"] }, state),
    ).toBeNull();
    expect(
      refusal({ ...create, parent: null, children: ["gone", "cli"] }, state),
    ).toBe("A workstream it names is gone.");
  });

  it("marks move-thread moot once its thread leaves visibleThreads", () => {
    const edit = {
      op: "move-thread" as const,
      thread: "t1",
      workstream: "cli",
    };
    expect(
      mootEdit(edit, { ...state, visibleThreads: new Set(["t1"]) }),
    ).toBeNull();
    expect(mootEdit(edit, { ...state, visibleThreads: new Set() })).toBe(
      "That thread is no longer open.",
    );
    expect(refusal(edit, { ...state, visibleThreads: new Set() })).toBe(
      "That thread is no longer open.",
    );
    // Workstream-level edits still apply when threads are archived.
    expect(
      mootEdit(
        { op: "rename", workstream: "cli", name: "CLI" },
        { ...state, visibleThreads: new Set() },
      ),
    ).toBeNull();
  });

  it("leaves rule breaks, which may pass later, to refusal", () => {
    const edit = {
      op: "move-workstream" as const,
      workstream: "cli",
      parent: "todo",
    };
    expect(mootEdit(edit, state)).toBeNull();
    expect(refusal(edit, state)).toBe(
      "Workstreams go at most two levels deep.",
    );
  });
});
