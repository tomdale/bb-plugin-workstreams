import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  OTHER_ID,
  projectWorkstreams,
  type Group,
} from "../../src/domain/project.ts";
import { thread, type TestThread } from "./fixtures.ts";

const now = 100 * DAY_MS;
const sections = [
  { id: "sec_a", name: "Alpha" },
  { id: "sec_b", name: "Beta" },
  { id: "sec_empty", name: "Empty" },
];
const rowIds = (g: Group<TestThread>) => g.rows.map((r) => r.thread.id);

describe("projectWorkstreams", () => {
  it("groups whole trees by the parent thread's section, ignoring children's sections", () => {
    const p = projectWorkstreams(
      [
        thread("parent", { sectionId: "sec_a", latestAttentionAt: now }),
        thread("child", {
          parentThreadId: "parent",
          sectionId: "sec_b",
          latestAttentionAt: now,
        }),
        thread("beta", { sectionId: "sec_b", latestAttentionAt: now }),
      ],
      sections,
      { now },
    );
    expect(p.groups.map((g) => [g.id, rowIds(g)])).toEqual([
      ["sec_a", ["parent", "child"]],
      ["sec_b", ["beta"]],
    ]);
    expect(p.rowOf.get("child")?.workstreamId).toBe("sec_a");
    expect(p.rowOf.get("child")?.depth).toBe(1);
  });

  it("lists only workstreams with a visible thread, keeping empty ones for nesting", () => {
    const p = projectWorkstreams(
      [
        thread("b1", { sectionId: "sec_b", latestAttentionAt: now }),
        thread("a1", { sectionId: "sec_a", latestAttentionAt: now - 1 }),
      ],
      sections,
      {
        now,
        order: {
          workstreams: ["sec_empty", "sec_b", "sec_a"],
          threads: {},
          focused: [],
        },
      },
    );
    expect(p.groups.map((g) => g.id)).toEqual(["sec_b", "sec_a"]);
    expect(p.all.map((g) => g.id)).toEqual(["sec_empty", "sec_b", "sec_a"]);
    expect(p.dormant).toEqual([]);
  });

  it("marks workstreams dormant after 30 quiet days unless something needs you", () => {
    const old = now - 31 * DAY_MS;
    const p = projectWorkstreams(
      [
        thread("a1", { sectionId: "sec_a", latestAttentionAt: old }),
        thread("b1", {
          sectionId: "sec_b",
          latestAttentionAt: old,
          hasPendingInteraction: true,
        }),
      ],
      sections,
      { now },
    );
    expect(p.groups.map((g) => g.id)).toEqual(["sec_b"]);
    expect(p.dormant.map((g) => g.id)).toEqual(["sec_a"]);
  });

  it("puts unsectioned and unknown-section threads in Other", () => {
    const p = projectWorkstreams(
      [
        thread("loose", { latestAttentionAt: now }),
        thread("ghost", { sectionId: "sec_deleted", latestAttentionAt: now }),
      ],
      sections,
      { now },
    );
    expect(p.other.id).toBe(OTHER_ID);
    expect(rowIds(p.other).sort()).toEqual(["ghost", "loose"]);
    expect(p.rowOf.get("ghost")?.workstreamId).toBeNull();
  });

  it("drops hidden and archived threads and promotes their children", () => {
    const p = projectWorkstreams(
      [
        thread("hidden", { isHidden: true, sectionId: "sec_a" }),
        thread("kid", {
          parentThreadId: "hidden",
          sectionId: "sec_b",
          latestAttentionAt: now,
        }),
        thread("gone", { isArchived: true, sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    expect([...p.rowOf.keys()]).toEqual(["kid"]);
    expect(p.rowOf.get("kid")?.workstreamId).toBe("sec_b");
  });

  it("orders pinned threads first, then by recent attention; children by creation", () => {
    const p = projectWorkstreams(
      [
        thread("old", { sectionId: "sec_a", latestAttentionAt: now - 5 }),
        thread("new", { sectionId: "sec_a", latestAttentionAt: now }),
        thread("pin", {
          sectionId: "sec_a",
          latestAttentionAt: now - 9,
          isPinned: true,
          pinSortKey: "a",
        }),
        thread("c2", { parentThreadId: "new", createdAt: 20 }),
        thread("c1", { parentThreadId: "new", createdAt: 10 }),
      ],
      sections,
      { now },
    );
    expect(rowIds(p.groups[0]!)).toEqual(["pin", "new", "c1", "c2", "old"]);
  });

  it("lists threads needing you without removing rows from groups", () => {
    const p = projectWorkstreams(
      [
        thread("ask", {
          sectionId: "sec_a",
          hasPendingInteraction: true,
          latestAttentionAt: now,
        }),
        thread("quiet", { sectionId: "sec_b", latestAttentionAt: now - 1 }),
      ],
      sections,
      { now },
    );
    expect(p.needsYou.map((r) => r.thread.id)).toEqual(["ask"]);
    expect(p.groups[0]?.needsYou).toBe(1);
    expect(rowIds(p.groups[0]!)).toContain("ask");
  });

  it("accepts a custom needs-you predicate", () => {
    const p = projectWorkstreams(
      [thread("x", { sectionId: "sec_a", latestAttentionAt: now })],
      sections,
      { now, needsYou: (t) => t.id === "x" },
    );
    expect(p.needsYou.map((r) => r.thread.id)).toEqual(["x"]);
  });
});

/**
 * Exact-once check against a private export of real BB state. Set
 * WORKSTREAMS_SNAPSHOT to a JSON file of { threads, sections } as returned by
 * `bb thread list --json` and `bb thread section list --json`. Real exports
 * contain private titles and never belong in this repository.
 */
const snapshotPath = process.env.WORKSTREAMS_SNAPSHOT;
describe.skipIf(!snapshotPath)("real snapshot", () => {
  it("renders every visible, non-archived thread exactly once", () => {
    const raw = JSON.parse(readFileSync(snapshotPath!, "utf8")) as {
      threads: Array<Record<string, unknown>>;
      sections: Array<{ id: string; name: string }>;
    };
    const threads = raw.threads.map((t) => ({
      id: typeof t.id === "string" ? t.id : "",
      title: typeof t.title === "string" ? t.title : "",
      parentThreadId: (t.parentThreadId as string | null) ?? null,
      sectionId: (t.sectionId as string | null) ?? null,
      isHidden: t.visibility === "hidden",
      isArchived: t.archivedAt != null,
      isPinned: t.pinnedAt != null,
      pinSortKey: null,
      hasPendingInteraction: false,
      latestAttentionAt: Number(t.latestAttentionAt ?? t.updatedAt ?? 0),
      createdAt: Number(t.createdAt ?? 0),
    }));
    const p = projectWorkstreams(threads, raw.sections, { now: Date.now() });
    const rendered = [...p.groups, p.other, ...p.dormant].flatMap((g) =>
      g.rows.map((r) => r.thread.id),
    );
    const expected = threads
      .filter((t) => !t.isHidden && !t.isArchived)
      .map((t) => t.id)
      .sort();
    expect(rendered.length).toBe(expected.length);
    expect([...rendered].sort()).toEqual(expected);
  });
});

describe("needs-you folding", () => {
  const ask = new Set(["parent", "child", "late"]);
  const project = (parentAt: number) =>
    projectWorkstreams(
      [
        thread("parent", { sectionId: "sec_a", latestAttentionAt: parentAt }),
        thread("child", {
          parentThreadId: "parent",
          latestAttentionAt: now - 10,
        }),
        thread("late", {
          parentThreadId: "parent",
          latestAttentionAt: now + 10,
        }),
      ],
      sections,
      { now, needsYou: (t) => ask.has(t.id) },
    );

  it("folds an older child question into its parent's newer one", () => {
    const p = project(now);
    expect(p.needsYou.map((r) => r.thread.id)).toEqual(["late", "parent"]);
    expect(p.needsYouVia.get("parent")?.map((t) => t.id)).toEqual(["child"]);
    expect(p.groups[0]?.needsYou).toBe(2);
    // Folded rows still appear exactly once in their group.
    expect(rowIds(p.groups[0]!)).toEqual(["parent", "child", "late"]);
  });

  it("never folds a pending interaction or a same-time question", () => {
    const p = projectWorkstreams(
      [
        thread("parent", { sectionId: "sec_a", latestAttentionAt: now }),
        thread("approval", {
          parentThreadId: "parent",
          latestAttentionAt: now - 10,
          hasPendingInteraction: true,
        }),
        thread("tie", { parentThreadId: "parent", latestAttentionAt: now }),
      ],
      sections,
      { now, needsYou: () => true },
    );
    expect(p.needsYouVia.size).toBe(0);
    expect(p.needsYou).toHaveLength(3);
  });

  it("keeps a child's question that is newer than the parent's", () => {
    const p = project(now - 20);
    expect(p.needsYou.map((r) => r.thread.id)).toEqual([
      "late",
      "child",
      "parent",
    ]);
    expect(p.needsYouVia.size).toBe(0);
  });
});

describe("pinned threads", () => {
  const pinned = (id: string, overrides = {}) =>
    thread(id, { sectionId: "sec_a", isPinned: true, ...overrides });

  it("lists pinned threads in BB's pin order without leaving their groups", () => {
    const p = projectWorkstreams(
      [
        pinned("newer", { pinnedAt: 300, latestAttentionAt: now - 3 }),
        pinned("keyed", {
          pinnedAt: 100,
          pinSortKey: "0A",
          latestAttentionAt: now - 2,
        }),
        pinned("older", { pinnedAt: 200, latestAttentionAt: now - 1 }),
        thread("plain", { sectionId: "sec_a", latestAttentionAt: now }),
      ],
      sections,
      { now },
    );
    expect(p.pinnedThreads.map((row) => row.thread.id)).toEqual([
      "keyed",
      "newer",
      "older",
    ]);
    expect(p.pinnedThreads.every((row) => row.depth === 0)).toBe(true);
    // Overlay, like Up Next: every pinned row is still a row of its group.
    expect(rowIds(p.groups[0]!)).toEqual(["keyed", "newer", "older", "plain"]);
  });

  it("leaves out a pinned child and a pinned thread that is hidden, archived, or snoozed", () => {
    const p = projectWorkstreams(
      [
        thread("parent", { sectionId: "sec_a" }),
        pinned("child", { parentThreadId: "parent" }),
        pinned("hidden", { isHidden: true }),
        pinned("archived", { isArchived: true }),
        pinned("snoozed", { parentThreadId: "parent" }),
      ],
      sections,
      {
        now,
        snoozedUntil: (candidate) =>
          candidate.id === "snoozed" ? now + DAY_MS : undefined,
      },
    );
    expect(p.pinnedThreads).toEqual([]);
  });
});

describe("snoozed threads", () => {
  const threads = () => [
    thread("parent", { sectionId: "sec_a", latestAttentionAt: now }),
    thread("kid", { parentThreadId: "parent", latestAttentionAt: now }),
    thread("grandkid", { parentThreadId: "kid", latestAttentionAt: now }),
    thread("asks", {
      sectionId: "sec_a",
      latestAttentionAt: now - 5,
      hasPendingInteraction: true,
    }),
    thread("beta", { sectionId: "sec_b", latestAttentionAt: now - 1 }),
    thread("loose", { latestAttentionAt: now - 2 }),
  ];
  const project = (wake: Record<string, number | null>) =>
    projectWorkstreams(threads(), sections, {
      now,
      snoozedUntil: (t) => wake[t.id],
    });
  const ids = (rows: readonly { thread: { id: string } }[]) =>
    rows.map((r) => r.thread.id);

  it("moves a snoozed thread out of its group and Needs you", () => {
    const p = project({ asks: now + 1000, beta: null });
    expect(rowIds(p.groups[0]!)).toEqual(["parent", "kid", "grandkid"]);
    expect(p.groups[0]!.needsYou).toBe(0);
    expect(p.needsYou).toEqual([]);
    expect(p.groups.find((g) => g.id === "sec_b")).toBeUndefined();
    expect(p.all.find((g) => g.id === "sec_b")?.total).toBe(0);
    expect(p.dormant).toEqual([]);
    expect(ids(p.snoozed)).toEqual(["asks", "beta"]);
    expect(p.snoozed[0]!.workstreamId).toBe("sec_a");
  });

  it("takes a snoozed child's subtree along, with depths from the child", () => {
    const p = project({ kid: now + 1000 });
    expect(rowIds(p.groups[0]!)).toEqual(["parent", "asks"]);
    expect(p.snoozed.map((r) => [r.thread.id, r.depth])).toEqual([
      ["kid", 0],
      ["grandkid", 1],
    ]);
    expect(p.rowOf.get("grandkid")?.workstreamId).toBe("sec_a");
  });

  it("lists the soonest to wake first and activity snoozes last", () => {
    const p = project({ loose: null, beta: now + 50, asks: now + 10 });
    expect(ids(p.snoozed)).toEqual(["asks", "beta", "loose"]);
    expect(p.other.total).toBe(0);
  });

  it("still places every thread exactly once", () => {
    const p = project({ kid: now + 1, beta: null });
    const placed = [
      ...p.groups.flatMap((g) => rowIds(g)),
      ...p.dormant.flatMap((g) => rowIds(g)),
      ...rowIds(p.other),
      ...ids(p.snoozed),
    ].sort();
    expect(placed).toEqual(
      threads()
        .map((t) => t.id)
        .sort(),
    );
  });
});

describe("focused workstreams", () => {
  const order = (focused: string[]) => ({
    workstreams: ["sec_a", "sec_b", "sec_empty"],
    threads: {},
    focused,
  });
  const threads = [
    thread("a1", { sectionId: "sec_a", latestAttentionAt: now - 1 }),
    thread("b1", { sectionId: "sec_b", latestAttentionAt: now - 2 }),
    thread("old", { sectionId: "sec_old", latestAttentionAt: 0 }),
  ];
  const all = [...sections, { id: "sec_old", name: "Old" }];

  it("pins focused workstreams first, in manual order, and never dormant", () => {
    const p = projectWorkstreams(threads, all, {
      now,
      order: order(["sec_old", "sec_b", "sec_empty", "other"]),
    });
    expect(p.groups.map((g) => [g.id, g.focused])).toEqual([
      ["sec_b", true],
      ["sec_old", true],
      ["sec_a", false],
    ]);
    expect(p.dormant).toEqual([]);
    expect(p.other.focused).toBe(false);
  });
});
