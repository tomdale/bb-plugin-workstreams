import { describe, expect, it } from "vitest";
import {
  miniature,
  miniatureBase,
  TICK_CAP,
  type MiniatureInput,
  type MiniWorkstream,
} from "../../src/app/sidebar/suggestionMiniatures.ts";
import {
  changeDelta,
  newWorkstreamId,
  type ChangeContext,
} from "../../src/domain/suggestion-change.ts";
import type { Split, TidyEdit } from "../../src/domain/tidy.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 400 * DAY;

const workstreams = [
  { id: "billing", name: "Billing", parentId: null },
  { id: "invoices", name: "Invoices", parentId: "billing" },
  { id: "payments", name: "Payments", parentId: "billing" },
  { id: "docs", name: "Docs", parentId: null },
  { id: "infra", name: "Infra", parentId: null },
];
const sectionOf: Record<string, string> = {
  invoices: "sec_invoices",
  payments: "sec_payments",
  docs: "sec_docs",
  infra: "sec_infra",
};
/** Thread id, workstream, title, last activity in days. */
const threads = [
  ["i1", "invoices", "Fix invoice totals", 1],
  ["i2", "invoices", "Add invoice export", 2],
  ["p1", "payments", "Retry failed payments", 3],
  ["d1", "docs", "Write the quick start", 4],
  ["d2", "docs", "Document the API", 5],
  ["d3", "docs", "Review error messages", 6],
  ["f1", "infra", "Cache cold builds", 7],
  ["u1", null, "Loose thread", 8],
] as const;

const input = (extra: Partial<MiniatureInput> = {}): MiniatureInput => ({
  threads: threads.map(([id, workstream, title, ago]) => ({
    id,
    title,
    sectionId: workstream ? sectionOf[workstream]! : null,
    activeAt: NOW - ago * DAY,
  })),
  workstreams,
  placed: Object.fromEntries(
    threads.map(([id, workstream]) => [id, workstream]),
  ),
  colors: {
    groups: Object.fromEntries(
      Object.entries(sectionOf).map(([workstream, section]) => [
        section,
        workstream,
      ]),
    ),
    colors: {
      billing: { hue: 200, level: 0 },
      invoices: { hue: 210, level: 0 },
      payments: { hue: 230, level: 0 },
      docs: { hue: 300, level: 0 },
      infra: { hue: 40, level: 0 },
    },
  },
  sort: "alphabetical",
  sections: Object.values(sectionOf),
  manualOrder: [],
  delta: {
    workstreams: [],
    removed: [],
    assignments: [],
    held: [],
    archived: 0,
    touched: [],
  },
  now: NOW,
  ...extra,
});

const context = (): ChangeContext => ({
  workstreams,
  threadWorkstream: Object.fromEntries(
    threads.map(([id, workstream]) => [id, workstream]),
  ),
  title: (id) => id,
});
const delta = (body: TidyEdit | Split) => changeDelta(body, context())!;

const label = (w: MiniWorkstream) =>
  w.prefix ? `${w.prefix} › ${w.name}` : w.name;
const labels = (list: readonly MiniWorkstream[]) => list.map(label);
const find = (list: readonly MiniWorkstream[], name: string) =>
  list.find((w) => label(w) === name)!;
const flowed = (w: MiniWorkstream) =>
  w.ticks.filter((t) => t.flow !== null).length;

describe("miniature", () => {
  it("draws every workstream with a visible thread, Other last", () => {
    const m = miniature(input())!;
    expect(labels(m.now)).toEqual([
      "Billing › Invoices",
      "Billing › Payments",
      "Docs",
      "Infra",
      "Other",
    ]);
    expect(find(m.now, "Docs").ticks).toHaveLength(3);
    expect(m.flows).toEqual([]);
    expect(m.now.every((w) => !w.hot)).toBe(true);
  });

  it("draws dormant workstreams, which the sidebar hides", () => {
    const base = input();
    const old = miniature(
      input({
        threads: base.threads.map((t) => ({ ...t, activeAt: 1 })),
      }),
    )!;
    expect(labels(old.now)).toContain("Docs");
  });

  it("draws a move as one thread moving between two marked workstreams", () => {
    const m = miniature(
      input({
        delta: delta({ op: "move-thread", thread: "d1", workstream: "infra" }),
      }),
    )!;
    expect(m.flows).toHaveLength(1);
    expect(m.flows[0]).toMatchObject({
      to: { prefix: null, name: "Infra" },
      threads: [{ id: "d1", title: "Write the quick start" }],
    });
    expect(m.flows[0]!.color).toEqual({ hue: 40, level: 0 });
    const hot = (list: readonly MiniWorkstream[]) =>
      list.filter((w) => w.hot).map(label);
    expect(hot(m.now)).toEqual(["Docs", "Infra"]);
    expect(hot(m.after)).toEqual(["Docs", "Infra"]);
    expect(find(m.now, "Docs").ticks).toHaveLength(3);
    expect(find(m.after, "Docs").ticks).toHaveLength(2);
    // The moved thread is the last tick of its new workstream.
    expect(find(m.after, "Infra").ticks.map((t) => t.flow)).toEqual([null, 0]);
    expect(find(m.now, "Docs").ticks.map((t) => t.flow)).toEqual([
      null,
      null,
      0,
    ]);
  });

  it("draws a split as new workstreams each taking a share of the threads", () => {
    const m = miniature(
      input({
        delta: delta({
          op: "split",
          workstream: "docs",
          workstreams: [
            { name: "Guides", description: "", threadIds: ["d1", "d2"] },
            { name: "Reference", description: "", threadIds: ["d3"] },
          ],
        }),
      }),
    )!;
    expect(labels(m.after)).toEqual([
      "Billing › Invoices",
      "Billing › Payments",
      "Docs › Guides",
      "Docs › Reference",
      "Infra",
      "Other",
    ]);
    expect(m.flows.map((f) => f.threads.length)).toEqual([2, 1]);
    expect(find(m.after, "Docs › Guides").prefix).toBe("Docs");
    expect(flowed(find(m.now, "Docs"))).toBe(3);
    // Each new workstream gets a color of its own, from its parent's.
    const [guides, reference] = m.flows;
    expect(guides!.color).not.toEqual(reference!.color);
  });

  it("draws a merge: the merged workstream leaves, its threads arrive", () => {
    const m = miniature(
      input({
        delta: delta({ op: "merge", from: "payments", into: "invoices" }),
      }),
    )!;
    expect(labels(m.after)).not.toContain("Billing › Payments");
    expect(find(m.after, "Billing › Invoices").ticks).toHaveLength(3);
    expect(m.flows[0]).toMatchObject({
      to: { prefix: "Billing", name: "Invoices" },
    });
    expect(find(m.now, "Billing › Payments").hot).toBe(true);
  });

  it("draws a rename as the same threads under a new name", () => {
    const m = miniature(
      input({
        delta: delta({ op: "rename", workstream: "docs", name: "Guides" }),
      }),
    )!;
    expect(m.flows).toHaveLength(1);
    expect(m.flows[0]).toMatchObject({
      to: { name: "Guides" },
      threads: [{ id: "d1" }, { id: "d2" }, { id: "d3" }],
    });
    expect(find(m.after, "Guides").hot).toBe(true);
    expect(find(m.after, "Infra").hot).toBe(false);
  });

  it("draws a move under a new parent as the prefix of its name", () => {
    const m = miniature(
      input({
        delta: delta({
          op: "move-workstream",
          workstream: "docs",
          parent: "billing",
        }),
      }),
    )!;
    expect(find(m.after, "Billing › Docs").prefix).toBe("Billing");
    expect(m.flows[0]!.to).toEqual({ prefix: "Billing", name: "Docs" });
  });

  it("draws a change that moves no thread with no flows, and a workstream it creates as a name", () => {
    const m = miniature(
      input({
        delta: delta({
          op: "group",
          name: "Ops",
          description: "",
          parent: null,
          children: [],
        }),
      }),
    )!;
    expect(m.flows).toEqual([]);
    expect(labels(m.now)).not.toContain("Ops");
    expect(find(m.after, "Ops")).toMatchObject({ hot: true, ticks: [] });
    expect(labels(m.after).filter((l) => l !== "Ops")).toEqual(labels(m.now));
  });

  it("applies the user's sort to both sides", () => {
    const base = input({
      delta: delta({ op: "move-thread", thread: "f1", workstream: "docs" }),
    });
    const alphabetical = miniature(base)!;
    expect(labels(alphabetical.now)).toEqual([
      "Billing › Invoices",
      "Billing › Payments",
      "Docs",
      "Infra",
      "Other",
    ]);
    const activity = miniature({ ...base, sort: "activity" })!;
    // Most recent first: invoices (1 day), payments, docs, infra.
    expect(labels(activity.now)).toEqual([
      "Billing › Invoices",
      "Billing › Payments",
      "Docs",
      "Infra",
      "Other",
    ]);
    const manual = miniature({
      ...base,
      sort: "manual",
      manualOrder: ["sec_infra", "sec_docs", "sec_payments", "sec_invoices"],
    })!;
    expect(labels(manual.now)).toEqual([
      "Infra",
      "Docs",
      "Billing › Payments",
      "Billing › Invoices",
      "Other",
    ]);
  });

  it("puts a new workstream beside its parent under manual order, in the after state only", () => {
    const base = input({
      sort: "manual",
      manualOrder: ["sec_docs", "sec_infra", "sec_invoices", "sec_payments"],
      delta: delta({
        op: "split",
        workstream: "docs",
        workstreams: [
          { name: "Guides", description: "", threadIds: ["d1", "d2"] },
          { name: "Reference", description: "", threadIds: ["d3"] },
        ],
      }),
    });
    const m = miniature(base)!;
    expect(labels(m.now)).toEqual([
      "Docs",
      "Infra",
      "Billing › Invoices",
      "Billing › Payments",
      "Other",
    ]);
    expect(labels(m.after)).toEqual([
      "Docs › Guides",
      "Docs › Reference",
      "Infra",
      "Billing › Invoices",
      "Billing › Payments",
      "Other",
    ]);
  });

  it("caps a large workstream's ticks and keeps each flow's real share", () => {
    const many = Array.from({ length: 300 }, (_, i) => `m${i}`);
    const big = input();
    const withMany = input({
      threads: [
        ...big.threads,
        ...many.map((id, i) => ({
          id,
          title: `Thread ${i}`,
          sectionId: "sec_docs",
          activeAt: NOW - i,
        })),
      ],
      placed: {
        ...big.placed,
        ...Object.fromEntries(many.map((id) => [id, "docs"])),
      },
    });
    const ctx = {
      ...context(),
      threadWorkstream: { ...context().threadWorkstream, ...withMany.placed },
    };
    const m = miniature({
      ...withMany,
      delta: changeDelta(
        {
          op: "split",
          workstream: "docs",
          workstreams: [
            {
              name: "Small",
              description: "",
              threadIds: many.slice(0, 30),
            },
            {
              name: "Large",
              description: "",
              threadIds: [...many.slice(30), "d1", "d2", "d3"],
            },
          ],
        },
        ctx,
      )!,
    })!;
    const docs = find(m.now, "Docs");
    expect(docs.ticks.length).toBeLessThanOrEqual(TICK_CAP + 1);
    expect(docs.ticks.reduce((n, t) => n + t.threads, 0)).toBe(303);
    const share = (flow: number) =>
      docs.ticks
        .filter((t) => t.flow === flow)
        .reduce((n, t) => n + t.threads, 0);
    // Flows run in the order of their destinations: Large, then Small.
    expect(share(0)).toBe(273);
    expect(share(1)).toBe(30);
    // Thickness follows the share: far more ticks to the large flow.
    expect(docs.ticks.filter((t) => t.flow === 0).length).toBeGreaterThan(
      docs.ticks.filter((t) => t.flow === 1).length * 5,
    );
    // Exact counts are only in the flows' thread lists.
    expect(m.flows.map((f) => f.threads.length)).toEqual([273, 30]);
  });

  it("is null when the changed sidebar cannot be laid out", () => {
    expect(
      miniature(
        input({
          delta: {
            workstreams: [
              {
                id: newWorkstreamId("docs", "Sub"),
                name: "Sub",
                parentId: "docs",
              },
            ],
            removed: [],
            assignments: [],
            held: [],
            archived: 0,
            touched: [],
          },
        }),
      ),
    ).toBeNull();
  });
});

describe("work outside the sidebar", () => {
  /** Snoozed holds three threads, none listed; the server names them in `held`. Gone holds two archived. */
  const snoozed = ["s1", "s2", "s3"];
  const archived = ["x1", "x2"];
  const ctx = (): ChangeContext => ({
    workstreams: [
      ...workstreams,
      { id: "snoozed", name: "Snoozed", parentId: null },
      { id: "gone", name: "Gone", parentId: null },
    ],
    threadWorkstream: {
      ...context().threadWorkstream,
      ...Object.fromEntries(snoozed.map((id) => [id, "snoozed"])),
      ...Object.fromEntries(archived.map((id) => [id, "gone"])),
    },
    title: (id) => `Title ${id}`,
    // Archived threads are not in the sidebar's population; snoozed ones are.
    visible: (id) => !archived.includes(id),
  });
  const sidebarWith = (body: TidyEdit | Split) =>
    input({
      workstreams: ctx().workstreams as MiniatureInput["workstreams"],
      delta: changeDelta(body, ctx())!,
    });

  it("draws no workstream for them while nothing touches it", () => {
    const m = miniature(
      sidebarWith({ op: "move-thread", thread: "d1", workstream: "infra" }),
    )!;
    expect(labels(m.now)).not.toContain("Snoozed");
    expect(labels(m.now)).not.toContain("Gone");
  });

  it("draws a split of a workstream whose threads are snoozed, as dashed ticks with titles", () => {
    const m = miniature(
      sidebarWith({
        op: "split",
        workstream: "snoozed",
        workstreams: [
          { name: "Old", description: "", threadIds: ["s1", "s2"] },
          { name: "Older", description: "", threadIds: ["s3"] },
        ],
      }),
    )!;
    const before = find(m.now, "Snoozed");
    expect(before.hot).toBe(true);
    expect(before.ticks).toHaveLength(3);
    expect(before.ticks.every((t) => t.hidden && t.flow !== null)).toBe(true);
    expect(labels(m.after)).toEqual(
      expect.arrayContaining(["Snoozed › Old", "Snoozed › Older"]),
    );
    expect(m.flows.map((f) => f.threads.map((t) => t.title))).toEqual([
      ["Title s1", "Title s2"],
      ["Title s3"],
    ]);
  });

  it("draws a workstream of archived threads as a name alone, and counts them", () => {
    const m = miniature(
      sidebarWith({
        op: "split",
        workstream: "gone",
        workstreams: [
          { name: "Old", description: "", threadIds: ["x1"] },
          { name: "Older", description: "", threadIds: ["x2"] },
        ],
      }),
    )!;
    const before = find(m.now, "Gone");
    expect(before).toMatchObject({ hot: true, ticks: [] });
    expect(labels(m.after)).toEqual(
      expect.arrayContaining(["Gone › Old", "Gone › Older"]),
    );
    expect(find(m.after, "Gone › Old").ticks).toEqual([]);
    expect(m.flows).toEqual([]);
    expect(m.archived).toBe(2);
  });

  it("draws a rename of an archived-only workstream with a label connector", () => {
    const m = miniature(
      sidebarWith({ op: "rename", workstream: "gone", name: "Retired" }),
    )!;
    expect(find(m.now, "Gone").hot).toBe(true);
    expect(find(m.after, "Retired").ticks).toEqual([]);
    expect(m.archived).toBe(0);
    expect(m.flows).toEqual([]);
    expect(m.links).toMatchObject([{ from: "gone", to: "gone" }]);
  });

  it("connects an archived-only merge from source to target when no visible threads flow", () => {
    const m = miniature(
      sidebarWith({ op: "merge", from: "gone", into: "docs" }),
    )!;
    expect(m.flows).toEqual([]);
    expect(m.links).toMatchObject([{ from: "gone", to: "docs" }]);
  });

  it("draws a merge into a workstream with listed threads: snoozed ticks arrive after the others", () => {
    const m = miniature(
      sidebarWith({ op: "merge", from: "snoozed", into: "docs" }),
    )!;
    expect(find(m.after, "Docs").ticks.map((t) => t.hidden)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
    expect(m.flows[0]!.threads).toHaveLength(3);
  });

  it("leaves a thread the sidebar lists to the sidebar's own data", () => {
    const m = miniature(
      sidebarWith({ op: "rename", workstream: "docs", name: "Guides" }),
    )!;
    // Docs' three threads are listed, and `held` names them too.
    expect(find(m.after, "Guides").ticks.some((t) => t.hidden)).toBe(false);
    // Visible threads already draw a flow ribbon, so no label connector is added.
    expect(m.links).toEqual([]);
  });

  it("marks a source workstream as emptied when its last visible thread moves out", () => {
    const moved = miniature(
      sidebarWith({
        op: "move-thread",
        thread: "f1",
        workstream: "docs",
      }),
    )!;
    expect(find(moved.now, "Infra").ticks).toHaveLength(1);
    expect(find(moved.now, "Infra").emptied).toBeUndefined();
    expect(find(moved.after, "Infra").ticks).toHaveLength(0);
    expect(find(moved.after, "Infra").emptied).toBe(true);
    // Archived-only workstreams that already had zero ticks are not marked emptied.
    const archivedRename = miniature(
      sidebarWith({ op: "rename", workstream: "gone", name: "Retired" }),
    )!;
    expect(find(archivedRename.after, "Retired").emptied).toBeUndefined();
  });
});

describe("miniatureBase", () => {
  const row = (id: string, depth: number, title: string | null = id) => ({
    depth,
    thread: { id, title, latestAttentionAt: 5 },
  });
  const sidebar = (tree: Parameters<typeof miniatureBase>[0]["tree"]) => ({
    projection: {
      all: [
        { id: "sec_docs", rows: [row("d1", 0, "Quick start"), row("d2", 1)] },
        { id: "sec_empty", rows: [] },
      ],
      other: { id: "other", rows: [row("u1", 0, null)] },
    },
    tree,
    sort: "activity" as const,
    manualOrder: ["sec_docs"],
    sections: [{ id: "sec_docs" }],
    now: 9,
  });

  it("takes the top-level threads of every group, with each one's workstream", () => {
    const base = miniatureBase(
      sidebar({
        workstreams: workstreams,
        groups: { sec_docs: "docs" },
        assignments: { d1: { workstreamId: "docs" } },
      }),
    )!;
    expect(base.threads).toEqual([
      { id: "d1", title: "Quick start", sectionId: "sec_docs", activeAt: 5 },
      { id: "u1", title: "Untitled thread", sectionId: null, activeAt: 5 },
    ]);
    expect(base.placed).toEqual({ d1: "docs", u1: null });
    expect(base).toMatchObject({
      sort: "activity",
      manualOrder: ["sec_docs"],
      sections: ["sec_docs"],
      now: 9,
    });
  });

  it("is null until the workstreams have been read", () => {
    expect(miniatureBase(sidebar(undefined))).toBeNull();
  });
});
