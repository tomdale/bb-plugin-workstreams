import { describe, expect, it } from "vitest";
import {
  arrangeGroups,
  type GroupSort,
  type WorkstreamTree,
} from "../../src/domain/groups.ts";
import { DAY_MS, projectWorkstreams } from "../../src/domain/project.ts";
import type { LayoutNode } from "../../src/domain/layout.ts";
import { pullRequestScopes } from "../../src/app/sidebar/pullRequestGroups.ts";
import { EMPTY_ORDER, thread } from "../domain/fixtures.ts";

const now = 100 * DAY_MS;
const sections = [
  { id: "sec_harbor", name: "Harbor" },
  { id: "sec_quay", name: "Quay" },
  { id: "sec_dock", name: "Dock" },
  { id: "sec_pier", name: "Pier" },
  { id: "sec_slip", name: "Slip" },
];
const tree: WorkstreamTree = {
  workstreams: [
    { id: "ws_harbor", name: "Harbor", parentId: null },
    { id: "ws_quay", name: "Quay", parentId: null },
    { id: "ws_dock", name: "Dock", parentId: null },
    { id: "ws_pier", name: "Pier", parentId: "ws_dock" },
    { id: "ws_slip", name: "Slip", parentId: "ws_dock" },
  ],
  bindings: {
    sec_harbor: "ws_harbor",
    sec_quay: "ws_quay",
    sec_dock: "ws_dock",
    sec_pier: "ws_pier",
    sec_slip: "ws_slip",
  },
  layout: [
    ["ws_harbor", "Harbor"],
    ["ws_quay", "Quay"],
  ]
    .map(([workstreamId, name]) => node(workstreamId!, name!))
    .concat([
      {
        ...node("ws_dock", "Dock"),
        lists: false,
        children: [node("ws_pier", "Pier"), node("ws_slip", "Slip")],
      },
    ]),
};

function node(workstreamId: string, name: string): LayoutNode {
  return {
    workstreamId,
    name,
    prefix: [],
    lists: true,
    total: 0,
    children: [],
  };
}

function arrange(
  threads: ReturnType<typeof thread>[],
  sort: GroupSort = "alphabetical",
) {
  const projection = projectWorkstreams(threads, sections, {
    now,
    order: EMPTY_ORDER,
  });
  return arrangeGroups(projection, sort, tree);
}

const at = (n: number) => ({ latestAttentionAt: now - n });

describe("which threads' pull requests each group draws", () => {
  it("gives each group its own threads, and Other the unfiled ones", () => {
    const arrangement = arrange([
      thread("h1", { sectionId: "sec_harbor", ...at(1) }),
      thread("h2", { sectionId: "sec_harbor", ...at(2) }),
      thread("q1", { sectionId: "sec_quay", ...at(3) }),
      thread("loose", at(4)),
    ]);
    expect(pullRequestScopes(arrangement)).toEqual({
      sec_harbor: ["h1", "h2"],
      sec_quay: ["q1"],
      other: ["loose"],
    });
  });

  it("includes child threads listed under their parent", () => {
    const arrangement = arrange([
      thread("h1", { sectionId: "sec_harbor", ...at(1) }),
      thread("h1-child", { parentThreadId: "h1", ...at(2) }),
    ]);
    expect(pullRequestScopes(arrangement).sec_harbor).toEqual([
      "h1",
      "h1-child",
    ]);
  });

  it("gives a group the threads of the workstreams listed inline under it", () => {
    const arrangement = arrange([
      thread("p1", { sectionId: "sec_pier", ...at(1) }),
      thread("s1", { sectionId: "sec_slip", ...at(2) }),
    ]);
    const dock = arrangement.populated.find((g) => g.name === "Dock")!;
    expect(dock.workstreams.every((sub) => sub.inline)).toBe(true);
    const scopes = pullRequestScopes(arrangement);
    expect([...scopes[dock.id]!].sort()).toEqual(["p1", "s1"]);
    for (const sub of dock.workstreams) expect(scopes[sub.id]).toBeUndefined();
  });

  it("gives a nested workstream with its own header its own threads", () => {
    const pier = ["p1", "p2", "p3"].map((id, i) =>
      thread(id, { sectionId: "sec_pier", ...at(i + 1) }),
    );
    const slip = ["s1", "s2", "s3"].map((id, i) =>
      thread(id, { sectionId: "sec_slip", ...at(i + 10) }),
    );
    const arrangement = arrange([...pier, ...slip]);
    const dock = arrangement.populated.find((g) => g.name === "Dock")!;
    expect(dock.workstreams.some((sub) => sub.inline)).toBe(false);
    const scopes = pullRequestScopes(arrangement);
    expect(scopes[dock.id]).toBeUndefined();
    const byName = Object.fromEntries(
      dock.workstreams.map((sub) => [sub.name, scopes[sub.id]]),
    );
    expect(byName).toEqual({
      Pier: ["p1", "p2", "p3"],
      Slip: ["s1", "s2", "s3"],
    });
  });

  it("draws no header for a workstream without a listed thread", () => {
    const arrangement = arrange([
      thread("h1", { sectionId: "sec_harbor", ...at(1) }),
    ]);
    expect(arrangement.populated.map((g) => g.name)).toEqual(["Harbor"]);
    expect(pullRequestScopes(arrangement)).toEqual({ sec_harbor: ["h1"] });
  });
});
