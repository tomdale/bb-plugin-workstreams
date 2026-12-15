import { describe, expect, it } from "vitest";
import type { CategoryGeneration } from "../../src/domain/categories.ts";
import {
  selectSimilarThreads,
  type SimilarThread,
} from "../../src/domain/similarThreads.ts";
import type { WorkstreamAssignment } from "../../src/domain/workstreams.ts";

const thread = (
  id: string,
  overrides: Partial<SimilarThread> = {},
): SimilarThread => ({
  id,
  parentThreadId: null,
  sectionId: "sec_ws1",
  isHidden: false,
  isArchived: false,
  latestAttentionAt: 1_000,
  createdAt: 1_000,
  ...overrides,
});

const assignment = (
  threadId: string,
  workstreamId: string | null,
): WorkstreamAssignment => ({
  threadId,
  workstreamId,
  status: workstreamId ? "assigned" : "none",
  provenance: workstreamId ? "automatic" : null,
  label: workstreamId ? "Workstreams" : null,
  ancestorIds: [],
  evidence: null,
  inheritedFrom: null,
});

const generation = (
  categories: Array<{ id: string; name: string; threadIds: string[] }>,
): CategoryGeneration => ({
  id: "gen_1",
  categories,
});

const BINDINGS = { sec_ws1: "ws1", sec_ws2: "ws2" };

describe("selectSimilarThreads", () => {
  it("returns empty when the thread has no workstream", () => {
    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: null,
      threads: [thread("t1"), thread("t2")],
      bindings: BINDINGS,
    });
    expect(result).toEqual({
      source: "workstream",
      categoryName: null,
      threads: [],
    });
  });

  it("shows other threads in the same category when the thread is in a category with peers", () => {
    const t1 = thread("t1", { latestAttentionAt: 5_000 });
    const t2 = thread("t2", { latestAttentionAt: 2_000 });
    const t3 = thread("t3", { latestAttentionAt: 4_000 });
    const t4 = thread("t4", { latestAttentionAt: 9_000 });
    const otherWs = thread("t5", {
      sectionId: "sec_ws2",
      latestAttentionAt: 10_000,
    });

    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [t1, t2, t3, t4, otherWs],
      bindings: BINDINGS,
      categories: {
        ws1: generation([
          { id: "c1", name: "Context card", threadIds: ["t1", "t2", "t3"] },
          { id: "c2", name: "Sidebar", threadIds: ["t4"] },
        ]),
      },
    });

    expect(result.source).toBe("category");
    expect(result.categoryName).toBe("Context card");
    expect(result.threads.map((t) => t.id)).toEqual(["t3", "t2"]);
  });

  it("falls back to threads from other categories when the current category has no other active threads", () => {
    const t1 = thread("t1", { latestAttentionAt: 5_000 });
    const t2 = thread("t2", { latestAttentionAt: 2_000 });
    const t3 = thread("t3", { latestAttentionAt: 6_000 });
    const t4 = thread("t4", { latestAttentionAt: 4_000 });

    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [t1, t2, t3, t4],
      bindings: BINDINGS,
      categories: {
        ws1: generation([
          { id: "c1", name: "Solo theme", threadIds: ["t1"] },
          { id: "c2", name: "Sidebar", threadIds: ["t2", "t3"] },
          { id: "c3", name: "Recap", threadIds: ["t4"] },
        ]),
      },
    });

    expect(result.source).toBe("other-categories");
    expect(result.categoryName).toBe("Solo theme");
    expect(result.threads.map((t) => t.id)).toEqual(["t3", "t4", "t2"]);
  });

  it("falls back to other categories when the only peer in the same category is snoozed or archived", () => {
    const t1 = thread("t1", { latestAttentionAt: 5_000 });
    const snoozedPeer = thread("t2", { latestAttentionAt: 8_000 });
    const archivedPeer = thread("t3", {
      isArchived: true,
      latestAttentionAt: 7_000,
    });
    const otherCat = thread("t4", { latestAttentionAt: 3_000 });

    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [t1, snoozedPeer, archivedPeer, otherCat],
      bindings: BINDINGS,
      snoozedIds: new Set(["t2"]),
      categories: {
        ws1: generation([
          { id: "c1", name: "Context card", threadIds: ["t1", "t2", "t3"] },
          { id: "c2", name: "Sidebar", threadIds: ["t4"] },
        ]),
      },
    });

    expect(result.source).toBe("other-categories");
    expect(result.categoryName).toBe("Context card");
    expect(result.threads.map((t) => t.id)).toEqual(["t4"]);
  });

  it("shows other threads from the workstream when the workstream is not showing categories", () => {
    const t1 = thread("t1", { latestAttentionAt: 5_000 });
    const t2 = thread("t2", { latestAttentionAt: 3_000 });
    const t3 = thread("t3", { latestAttentionAt: 7_000 });
    const otherWs = thread("t4", {
      sectionId: "sec_ws2",
      latestAttentionAt: 9_000,
    });

    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [t1, t2, t3, otherWs],
      bindings: BINDINGS,
    });

    expect(result.source).toBe("workstream");
    expect(result.categoryName).toBeNull();
    expect(result.threads.map((t) => t.id)).toEqual(["t3", "t2"]);
  });

  it("shows workstream threads when a thread is unplaced in a categorized workstream", () => {
    const unplaced = thread("t_new", { latestAttentionAt: 9_000 });
    const t1 = thread("t1", { latestAttentionAt: 4_000 });
    const t2 = thread("t2", { latestAttentionAt: 6_000 });

    const result = selectSimilarThreads({
      threadId: "t_new",
      workstreamId: "ws1",
      threads: [unplaced, t1, t2],
      bindings: BINDINGS,
      categories: {
        ws1: generation([
          { id: "c1", name: "Sidebar", threadIds: ["t1", "t2"] },
        ]),
      },
    });

    expect(result.source).toBe("workstream");
    expect(result.categoryName).toBeNull();
    expect(result.threads.map((t) => t.id)).toEqual(["t2", "t1"]);
  });

  it("resolves a child thread's category through its top-level ancestor and excludes child threads", () => {
    const parent = thread("t_parent", { latestAttentionAt: 5_000 });
    const child = thread("t_child", {
      parentThreadId: "t_parent",
      latestAttentionAt: 6_000,
    });
    const peer = thread("t_peer", { latestAttentionAt: 4_000 });
    const peerChild = thread("t_peer_child", {
      parentThreadId: "t_peer",
      latestAttentionAt: 8_000,
    });
    const otherCat = thread("t_other", { latestAttentionAt: 9_000 });

    const result = selectSimilarThreads({
      threadId: "t_child",
      inheritedFrom: "t_parent",
      workstreamId: "ws1",
      threads: [parent, child, peer, peerChild, otherCat],
      bindings: BINDINGS,
      categories: {
        ws1: generation([
          { id: "c1", name: "Context card", threadIds: ["t_parent", "t_peer"] },
          { id: "c2", name: "Sidebar", threadIds: ["t_other"] },
        ]),
      },
    });

    expect(result.source).toBe("category");
    expect(result.categoryName).toBe("Context card");
    expect(result.threads.map((t) => t.id)).toEqual(["t_peer"]);
  });

  it("excludes hidden, archived, and snoozed threads and falls back to assignments when bindings are absent", () => {
    const t1 = thread("t1", { sectionId: null, latestAttentionAt: 5_000 });
    const visible = thread("t2", { sectionId: null, latestAttentionAt: 4_000 });
    const hidden = thread("t3", {
      sectionId: null,
      isHidden: true,
      latestAttentionAt: 9_000,
    });
    const archived = thread("t4", {
      sectionId: null,
      isArchived: true,
      latestAttentionAt: 8_000,
    });
    const snoozed = thread("t5", { sectionId: null, latestAttentionAt: 7_000 });

    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [t1, visible, hidden, archived, snoozed],
      assignments: {
        t1: assignment("t1", "ws1"),
        t2: assignment("t2", "ws1"),
        t3: assignment("t3", "ws1"),
        t4: assignment("t4", "ws1"),
        t5: assignment("t5", "ws1"),
      },
      snoozedIds: new Set(["t5"]),
    });

    expect(result.threads.map((t) => t.id)).toEqual(["t2"]);
  });

  it("returns empty threads when the thread is the only active thread in its workstream", () => {
    const result = selectSimilarThreads({
      threadId: "t1",
      workstreamId: "ws1",
      threads: [thread("t1")],
      bindings: BINDINGS,
    });
    expect(result).toEqual({
      source: "workstream",
      categoryName: null,
      threads: [],
    });
  });
});
