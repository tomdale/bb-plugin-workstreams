import { describe, expect, it } from "vitest";
import { DAY_MS, projectWorkstreams } from "../../src/domain/project.ts";
import { keepOrder, planFeed } from "../../src/domain/feed.ts";
import type { UpNextKind } from "../../src/domain/status.ts";
import { thread, type TestThread } from "./fixtures.ts";

const now = 100 * DAY_MS;
const sections = [
  { id: "sec_a", name: "Alpha" },
  { id: "sec_b", name: "Beta" },
];
const ids = (rows: readonly { thread: { id: string } }[]) =>
  rows.map((row) => row.thread.id);
const kindOf = (t: { id: string }): UpNextKind =>
  t.id.startsWith("b")
    ? "blocked"
    : t.id.startsWith("q")
      ? "needs-input"
      : "other";

function plan(threads: TestThread[], snoozed: string[] = []) {
  const projection = projectWorkstreams(threads, sections, {
    now,
    snoozedUntil: (t) => (snoozed.includes(t.id) ? now + DAY_MS : undefined),
  });
  return planFeed(projection, {
    kindOf,
    now,
    focused: new Set(),
    groupSort: "alphabetical",
  });
}

describe("planFeed", () => {
  it("ranks Up Next with the user's Up Next settings, as the sidebar does", () => {
    const projection = projectWorkstreams(
      [
        thread("seen", { latestAttentionAt: now - 1 }),
        thread("new", { isUnread: true, latestAttentionAt: now - 2 }),
      ],
      [],
      { now },
    );
    const feed = planFeed(projection, {
      kindOf,
      now,
      focused: new Set(),
      groupSort: "alphabetical",
      fill: false,
    });
    expect(ids(feed.upNext)).toEqual(["new"]);
    expect(ids(feed.earlier)).toEqual(["seen"]);
  });

  it("lists Up Next with the trimmed threads, then every other open thread newest first", () => {
    // Seven read threads not blocked on the user: Up Next keeps five, and
    // the rest are read and not blocked, so they fall to Earlier.
    const threads = Array.from({ length: 7 }, (_, i) =>
      thread(`o${i}`, {
        sectionId: "sec_a",
        latestAttentionAt: now - (i + 1) * 60_000,
      }),
    );
    const feed = plan(threads);
    expect(ids(feed.upNext)).toEqual(["o0", "o1", "o2", "o3", "o4"]);
    expect(ids(feed.earlier)).toEqual(["o5", "o6"]);
  });

  it("appends the threads behind Show more to Up Next in rank order", () => {
    const threads = Array.from({ length: 12 }, (_, i) =>
      thread(`q${String(i).padStart(2, "0")}`, {
        sectionId: "sec_a",
        isUnread: true,
        latestAttentionAt: now - (i + 1) * 60_000,
      }),
    );
    const feed = plan(threads);
    expect(feed.upNext).toHaveLength(12);
    expect(feed.earlier).toHaveLength(0);
  });

  it("queues a waiting thread after the ones that need you", () => {
    const kindOfIds = (t: { id: string }): UpNextKind =>
      t.id.startsWith("w") ? "waiting" : kindOf(t);
    const projection = projectWorkstreams(
      [
        thread("w1", { sectionId: "sec_a", latestAttentionAt: now }),
        thread("q1", {
          sectionId: "sec_a",
          latestAttentionAt: now - 60_000,
        }),
      ],
      sections,
      { now },
    );
    const feed = planFeed(projection, {
      kindOf: kindOfIds,
      now,
      focused: new Set(),
      groupSort: "alphabetical",
    });
    // Up Next leaves it out; the page keeps it, last, for its status check.
    expect(ids(feed.upNext)).toEqual(["q1", "w1"]);
    expect(ids(feed.earlier)).toEqual([]);
  });

  it("leaves running and snoozed threads out of the queue", () => {
    const feed = plan(
      [
        thread("run", { sectionId: "sec_a", status: "active" }),
        thread("nap", { sectionId: "sec_b" }),
        thread("idle", { sectionId: "sec_b" }),
      ],
      ["nap"],
    );
    expect([...ids(feed.upNext), ...ids(feed.earlier)]).toEqual(["idle"]);
  });

  it("never queues a child thread on its own", () => {
    const feed = plan([
      thread("parent", { sectionId: "sec_a" }),
      thread("kid1", { parentThreadId: "parent" }),
      thread("kid2", { parentThreadId: "parent" }),
    ]);
    expect(ids(feed.upNext)).toEqual(["parent"]);
    expect(ids(feed.earlier)).toEqual([]);
  });

  it("lists each thread under its workstream", () => {
    const threads = [
      thread("qa", { sectionId: "sec_a", isUnread: true }),
      thread("qb1", { sectionId: "sec_b", isUnread: true }),
      thread("qb2", { sectionId: "sec_b", isUnread: true }),
      thread("loose"),
    ];
    const feed = plan(threads);
    expect(feed.place.get("qa")).toEqual({ topId: "sec_a", path: ["Alpha"] });
    expect(feed.place.get("loose")).toEqual({
      topId: "other",
      path: ["Other"],
    });
    expect(feed.place.get("qb1")).toEqual({ topId: "sec_b", path: ["Beta"] });
  });
});

describe("keepOrder", () => {
  it("keeps shown ids in place, drops gone ones, and appends new ones", () => {
    expect(keepOrder(["a", "b", "c"], ["c", "d", "a"])).toEqual([
      "a",
      "c",
      "d",
    ]);
  });
});
