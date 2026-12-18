import { describe, expect, it } from "vitest";
import {
  SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE,
  partitionSimilarThreads,
  rankSimilarThreads,
  shouldPromoteArchivedSimilarThread,
  similarThreadRelationNote,
  type SimilarThreadCandidate,
  type SimilarThreadItem,
} from "../../src/domain/similarThreads.ts";
import {
  HARD_LINK_SCORE_FLOOR,
  normalizeVector,
} from "../../src/domain/threadEmbeddings.ts";

const candidate = (
  threadId: string,
  overrides: Partial<SimilarThreadCandidate> = {},
): SimilarThreadCandidate => ({
  threadId,
  parentThreadId: null,
  isArchived: false,
  updatedAt: 1000,
  ...overrides,
});

describe("rankSimilarThreads", () => {
  it("links top-level threads by semantic similarity, shared PRs, and bidirectional mentions only", () => {
    const centered = new Map<string, Float32Array>([
      ["t_src", normalizeVector([1, 0, 0, 0])],
      ["t_sem", normalizeVector([0.9, 0.43, 0, 0])],
      ["t_below", normalizeVector([0.2, 0.98, 0, 0])],
      ["t_shared_pr", normalizeVector([-0.1, 0, 0.99, 0])],
      ["t_outgoing", normalizeVector([-0.2, 0, 0, 0.98])],
      ["t_incoming", normalizeVector([-0.3, 0, 0, 0.95])],
    ]);

    const ranked = rankSimilarThreads({
      source: candidate("t_src", {
        pullRequestUrls: ["https://github.com/acme/repo/pull/42"],
        mentions: ["t_outgoing"],
      }),
      sourceVector: centered.get("t_src")!,
      centeredVectors: centered,
      candidates: [
        candidate("t_sem", { updatedAt: 2000 }),
        candidate("t_below", { updatedAt: 5000 }),
        candidate("t_shared_pr", {
          pullRequestUrls: ["https://GITHUB.COM/acme/repo/pull/42"],
          updatedAt: 3000,
        }),
        candidate("t_outgoing", { updatedAt: 2500 }),
        candidate("t_incoming", { mentions: ["t_src"], updatedAt: 4000 }),
      ],
      minSemanticScore: SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
    });

    const byId = new Map(ranked.map((item) => [item.threadId, item]));
    expect(byId.has("t_below")).toBe(false);
    expect(byId.get("t_sem")?.reasons).toEqual(["semantic"]);
    expect(byId.get("t_shared_pr")?.reasons).toEqual(["shared-pr"]);
    expect(byId.get("t_shared_pr")?.score).toBeGreaterThanOrEqual(
      HARD_LINK_SCORE_FLOOR,
    );
    expect(byId.get("t_outgoing")?.reasons).toEqual(["mention"]);
    expect(byId.get("t_outgoing")?.score).toBeGreaterThanOrEqual(
      HARD_LINK_SCORE_FLOOR,
    );
    expect(byId.get("t_incoming")?.reasons).toEqual(["mention"]);
    expect(byId.get("t_incoming")?.score).toBeGreaterThanOrEqual(
      HARD_LINK_SCORE_FLOOR,
    );
  });

  it("limits both source and candidates to top-level threads", () => {
    const centered = new Map<string, Float32Array>([
      ["t_parent", normalizeVector([1, 0])],
      ["t_child", normalizeVector([1, 0])],
      ["t_peer", normalizeVector([0.95, 0.31])],
      ["t_peer_child", normalizeVector([0.99, 0.1])],
    ]);

    // Child source -> always returns empty.
    expect(
      rankSimilarThreads({
        source: candidate("t_child", { parentThreadId: "t_parent" }),
        sourceVector: centered.get("t_child")!,
        centeredVectors: centered,
        candidates: [candidate("t_peer"), candidate("t_parent")],
      }),
    ).toEqual([]);

    // Top-level source -> skips child candidates even with high similarity or mentions.
    const ranked = rankSimilarThreads({
      source: candidate("t_parent", { mentions: ["t_peer_child"] }),
      sourceVector: centered.get("t_parent")!,
      centeredVectors: centered,
      candidates: [
        candidate("t_peer"),
        candidate("t_child", { parentThreadId: "t_parent" }),
        candidate("t_peer_child", { parentThreadId: "t_peer" }),
      ],
    });
    expect(ranked.map((item) => item.threadId)).toEqual(["t_peer"]);
  });

  it("excludes snoozed active threads while keeping shared-PR/mention matches when source has no vector yet", () => {
    const ranked = rankSimilarThreads({
      source: candidate("t_new", {
        pullRequestUrls: ["https://github.com/acme/repo/pull/7"],
      }),
      sourceVector: null,
      centeredVectors: new Map(),
      candidates: [
        candidate("t_snoozed", {
          pullRequestUrls: ["https://github.com/acme/repo/pull/7"],
        }),
        candidate("t_open", {
          pullRequestUrls: ["https://github.com/acme/repo/pull/7"],
        }),
        candidate("t_archived", {
          isArchived: true,
          pullRequestUrls: ["https://github.com/acme/repo/pull/7"],
        }),
      ],
      snoozedIds: new Set(["t_snoozed"]),
    });

    expect(ranked.map((item) => item.threadId)).toEqual([
      "t_open",
      "t_archived",
    ]);
  });

  it("produces permutation-invariant rankings across near-tie scores", () => {
    // Vectors whose dot products with [1, 0] are 0.5000, 0.5008, and 0.5016 —
    // within ACTIVE_TIE_EPSILON pairwise, which previously broke sort transitivity.
    const vec = (cos: number) =>
      normalizeVector([cos, Math.sqrt(Math.max(0, 1 - cos * cos))]);
    const centered = new Map<string, Float32Array>([
      ["t_src", normalizeVector([1, 0])],
      ["a", vec(0.5)],
      ["b", vec(0.5008)],
      ["c", vec(0.5016)],
    ]);
    const items = [
      candidate("a", { updatedAt: 3 }),
      candidate("b", { updatedAt: 2 }),
      candidate("c", { updatedAt: 1 }),
    ];
    const perms = [
      [items[0]!, items[1]!, items[2]!],
      [items[0]!, items[2]!, items[1]!],
      [items[1]!, items[0]!, items[2]!],
      [items[1]!, items[2]!, items[0]!],
      [items[2]!, items[0]!, items[1]!],
      [items[2]!, items[1]!, items[0]!],
    ];
    const orders = perms.map((candidates) =>
      rankSimilarThreads({
        source: candidate("t_src"),
        sourceVector: centered.get("t_src")!,
        centeredVectors: centered,
        candidates,
      }).map((r) => r.threadId),
    );
    for (const order of orders) {
      expect(order).toEqual(orders[0]);
    }
  });
});

const item = (
  threadId: string,
  overrides: Partial<SimilarThreadItem> = {},
): SimilarThreadItem => ({
  threadId,
  projectId: "proj_1",
  title: threadId,
  status: "idle",
  isArchived: false,
  updatedAt: 1_000,
  archivedAt: null,
  score: 0.4,
  reasons: ["semantic"],
  ...overrides,
});

describe("shouldPromoteArchivedSimilarThread", () => {
  it("applies 0.55 semantic, 0.60 shared-PR, and unconditional direct-mention rules", () => {
    expect(
      shouldPromoteArchivedSimilarThread(
        item("active", { isArchived: false, score: 0.9 }),
      ),
    ).toBe(false);
    // Semantic-only boundary at 0.55.
    expect(
      shouldPromoteArchivedSimilarThread(
        item("sem_ok", {
          isArchived: true,
          score: SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE,
          reasons: ["semantic"],
        }),
      ),
    ).toBe(true);
    expect(
      shouldPromoteArchivedSimilarThread(
        item("sem_low", {
          isArchived: true,
          score: 0.5499,
          reasons: ["semantic"],
        }),
      ),
    ).toBe(false);
    // Shared-PR matches clamped to the 0.55 floor stay out of primary; 0.60+ promotes.
    expect(
      shouldPromoteArchivedSimilarThread(
        item("pr_floor", {
          isArchived: true,
          score: 0.55,
          reasons: ["shared-pr"],
        }),
      ),
    ).toBe(false);
    expect(
      shouldPromoteArchivedSimilarThread(
        item("pr_below", {
          isArchived: true,
          score: 0.59,
          reasons: ["semantic", "shared-pr"],
        }),
      ),
    ).toBe(false);
    expect(
      shouldPromoteArchivedSimilarThread(
        item("pr_ok", {
          isArchived: true,
          score: SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE,
          reasons: ["semantic", "shared-pr"],
        }),
      ),
    ).toBe(true);
    // Direct @thread: mentions always promote, even when also sharing a PR at the floor.
    expect(
      shouldPromoteArchivedSimilarThread(
        item("mention_floor", {
          isArchived: true,
          score: 0.55,
          reasons: ["mention"],
        }),
      ),
    ).toBe(true);
    expect(
      shouldPromoteArchivedSimilarThread(
        item("mention_and_pr", {
          isArchived: true,
          score: 0.55,
          reasons: ["shared-pr", "mention"],
        }),
      ),
    ).toBe(true);
  });
});

describe("partitionSimilarThreads", () => {
  it("puts active threads first, promotes qualifying archived matches up to the cap, and puts overflow and floor-clamped PR links in archived", () => {
    const result = partitionSimilarThreads([
      item("arch_pr_strong", {
        isArchived: true,
        score: 0.74,
        reasons: ["semantic", "shared-pr"],
      }),
      item("arch_sem_high", {
        isArchived: true,
        score: 0.62,
        reasons: ["semantic"],
      }),
      item("arch_mention", {
        isArchived: true,
        score: 0.55,
        reasons: ["mention"],
      }),
      item("arch_overflow", {
        isArchived: true,
        score: 0.58,
        reasons: ["semantic"],
      }),
      item("arch_pr_floor", {
        isArchived: true,
        score: 0.55,
        reasons: ["shared-pr"],
      }),
      item("arch_below", { isArchived: true, score: 0.5499 }),
      item("active_1", { isArchived: false, score: 0.34 }),
      item("active_2", { isArchived: false, score: 0.29 }),
      item("arch_low", { isArchived: true, score: 0.31 }),
    ]);

    expect(SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX).toBe(3);
    expect(result.primary.map((entry) => entry.threadId)).toEqual([
      "active_1",
      "active_2",
      "arch_pr_strong",
      "arch_sem_high",
      "arch_mention",
    ]);
    expect(result.archived.map((entry) => entry.threadId)).toEqual([
      "arch_overflow",
      "arch_pr_floor",
      "arch_below",
      "arch_low",
    ]);
    expect(result.activeCount).toBe(2);
    expect(result.promotedArchivedCount).toBe(3);
  });
});

describe("similarThreadRelationNote", () => {
  it("returns plain-English notes for explicit links and null for semantic-only matches", () => {
    expect(similarThreadRelationNote(["semantic"])).toBeNull();
    expect(similarThreadRelationNote(["semantic", "shared-pr"])).toBe(
      "Shares a linked pull request",
    );
    expect(similarThreadRelationNote(["mention"])).toBe(
      "Direct thread reference",
    );
    expect(similarThreadRelationNote(["shared-pr", "mention"])).toBe(
      "Shares a linked pull request and references this thread",
    );
  });
});
