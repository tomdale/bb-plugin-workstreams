import { describe, expect, it } from "vitest";
import {
  HARD_LINK_SCORE_FLOOR,
  buildThreadEmbeddingText,
  computeCenteredVectors,
  dotProduct,
  extractThreadMentions,
  normalizeRepoRelativePath,
  normalizeVector,
  rankRelatedThreads,
  rankSearchThreads,
} from "../../src/domain/threadEmbeddings.ts";

describe("buildThreadEmbeddingText", () => {
  it("builds DocA summary text with title, goal, digest, and linked PRs", () => {
    const text = buildThreadEmbeddingText({
      title: "Fixing stacked response rules",
      goal: "Show one clean divider below enhanced response headers.",
      digest: "Suppressed duplicate border hairlines in DocumentView.",
      recap: "Found 5 active and 4 recently archived related threads",
      pullRequests: [
        {
          url: "https://github.com/acme/repo/pull/42",
          ref: "acme/repo#42",
          title: "Deduplicate section borders",
          headBranch: "fix/borders",
        },
      ],
    });
    expect(text).toContain("Fixing stacked response rules");
    expect(text).toContain(
      "Goal: Show one clean divider below enhanced response headers.",
    );
    expect(text).toContain(
      "Suppressed duplicate border hairlines in DocumentView.",
    );
    expect(text).toContain(
      "PRs: acme/repo#42 — Deduplicate section borders (fix/borders)",
    );
    // Recap is excluded when digest is present so meta-turn recaps do not pollute the vector.
    expect(text).not.toContain("Found 5 active");
  });

  it("falls back to recap when digest is absent (older ws_analysis rows)", () => {
    const text = buildThreadEmbeddingText({
      title: "",
      goal: null,
      digest: null,
      recap: "Identified 14 open PRs and proposed a stack for review order.",
    });
    expect(text).toBe(
      "Identified 14 open PRs and proposed a stack for review order.",
    );
  });

  it("returns null when there is no substantive text", () => {
    expect(
      buildThreadEmbeddingText({
        title: "Untitled thread",
        goal: "   ",
        digest: null,
        recap: "",
      }),
    ).toBeNull();
  });
});

describe("structural signal extractors", () => {
  it("normalizes worktree paths to repo-relative tails and skips scratch paths", () => {
    expect(
      normalizeRepoRelativePath(
        "/Users/dev/Code/Repos/app/main/src/app/postTurn/DocumentView.tsx",
      ),
    ).toBe("src/app/postTurn/DocumentView.tsx");
    expect(normalizeRepoRelativePath("src/app/styles.css")).toBe(
      "src/app/styles.css",
    );
    expect(normalizeRepoRelativePath("/tmp/probe.mjs")).toBeNull();
    expect(normalizeRepoRelativePath("/repo/.agent/scratch.md")).toBeNull();
  });

  it("extracts distinct non-self thread mentions and drops bulk audit lists", () => {
    expect(
      extractThreadMentions(
        [
          "Reported from @thread:thr_source01 and related to @thread:thr_self0001",
          "Also see thr_peer0002 and thr_source01",
        ],
        "thr_self0001",
      ),
    ).toEqual(["thr_peer0002", "thr_source01"]);

    const bulk = Array.from(
      { length: 20 },
      (_, i) => `@thread:thr_bulk${String(i).padStart(4, "0")}`,
    ).join(" ");
    expect(extractThreadMentions([bulk], "thr_self0001")).toEqual([]);
  });
});

describe("vector math and centering", () => {
  it("normalizes vectors to unit length and computes cosine via dot product", () => {
    const a = normalizeVector([3, 4, 0]);
    const b = normalizeVector([6, 8, 0]);
    expect(dotProduct(a, b)).toBeCloseTo(1, 5);
  });

  it("keeps raw normalized vectors for tiny corpora (< 3) and removes shared bias at >= 3", () => {
    const small = new Map([
      ["t1", normalizeVector([1, 0])],
      ["t2", normalizeVector([0.9, 0.1])],
    ]);
    const centeredSmall = computeCenteredVectors(small, 2);
    expect(
      dotProduct(centeredSmall.get("t1")!, centeredSmall.get("t2")!),
    ).toBeGreaterThan(0.9);

    // Three vectors sharing a strong common boilerplate component along axis 0:
    const biased = new Map([
      ["t1", normalizeVector([0.95, 0.3, 0, 0])],
      ["t2", normalizeVector([0.95, 0.25, 0.05, 0])],
      ["t3", normalizeVector([0.95, 0, 0.3, 0])],
      ["t4", normalizeVector([0.95, 0, 0, 0.3])],
    ]);
    const centered = computeCenteredVectors(biased, 4);
    const sameTopic = dotProduct(centered.get("t1")!, centered.get("t2")!);
    const otherTopic = dotProduct(centered.get("t1")!, centered.get("t4")!);
    expect(sameTopic).toBeGreaterThan(0.7);
    expect(otherTopic).toBeLessThan(0.1);
  });
});

describe("rankRelatedThreads", () => {
  it("combines semantic similarity with hard-link floor, IDF file overlap, and shared-source boosts", () => {
    const centered = new Map<string, Float32Array>([
      ["src", normalizeVector([1, 0, 0, 0])],
      ["sem_close", normalizeVector([0.85, 0.52, 0, 0])],
      // Opposite topic vector (-0.2) but directly mentioned as source thread!
      ["mentioned_source", normalizeVector([-0.2, 0.98, 0, 0])],
      // Low semantic similarity, but shares a rare edited file
      ["same_file", normalizeVector([0.25, 0, 0.96, 0])],
      // Shares only a ubiquitous file (low IDF) and no topic match
      ["common_file_noise", normalizeVector([0.05, 0, 0, 0.99])],
      // Shares the same linked PR URL
      ["shared_pr", normalizeVector([0.1, 0, 0, 0.99])],
    ]);

    const candidates = [
      { threadId: "sem_close", workstreamId: "ws1", files: ["package.json"] },
      { threadId: "mentioned_source", workstreamId: "ws2" },
      {
        threadId: "same_file",
        workstreamId: "ws1",
        files: ["src/app/postTurn/DocumentView.tsx", "package.json"],
      },
      {
        threadId: "common_file_noise",
        workstreamId: "ws3",
        files: ["package.json"],
      },
      {
        threadId: "shared_pr",
        workstreamId: "ws2",
        pullRequestUrls: ["https://github.com/acme/repo/pull/99"],
      },
    ];

    const results = rankRelatedThreads({
      source: {
        threadId: "src",
        workstreamId: "ws1",
        pullRequestUrls: ["https://github.com/acme/repo/pull/99"],
        mentions: ["mentioned_source"],
        files: ["src/app/postTurn/DocumentView.tsx", "package.json"],
      },
      sourceVector: centered.get("src")!,
      centeredVectors: centered,
      candidates,
      minScore: 0.2,
    });

    const byId = new Map(results.map((r) => [r.threadId, r]));
    expect(results[0]!.threadId).toBe("sem_close");
    expect(byId.get("mentioned_source")?.score).toBeGreaterThanOrEqual(
      HARD_LINK_SCORE_FLOOR,
    );
    expect(byId.get("mentioned_source")?.signals).toContain("mention");
    expect(byId.get("shared_pr")?.score).toBeGreaterThanOrEqual(
      HARD_LINK_SCORE_FLOOR,
    );
    expect(byId.get("shared_pr")?.signals).toContain("shared-pr");
    expect(byId.get("same_file")?.signals).toContain("shared-files");
    expect(byId.get("same_file")!.score).toBeGreaterThan(
      byId.get("common_file_noise")?.score ?? 0,
    );
    expect(byId.has("common_file_noise")).toBe(false);
  });
});

describe("rankSearchThreads", () => {
  it("scores uncentered query against centered docs and applies lexical tie-breaker", () => {
    const centered = new Map<string, Float32Array>([
      ["t1", normalizeVector([0.7, 0.7, 0])],
      ["t2", normalizeVector([0.7, 0.7, 0])],
      ["t3", normalizeVector([0, 0, 1])],
    ]);
    const results = rankSearchThreads({
      query: "stacked horizontal rules",
      queryVector: normalizeVector([0.7, 0.7, 0]),
      centeredVectors: centered,
      candidates: [
        { threadId: "t1", searchableText: "Fixing sidebar color tokens" },
        {
          threadId: "t2",
          searchableText: "Fixing stacked horizontal rules in enhanced replies",
        },
        { threadId: "t3", searchableText: "Unrelated auth work" },
      ],
      minScore: 0.15,
    });

    expect(results.map((r) => r.threadId)).toEqual(["t2", "t1"]);
    expect(results[0]!.signals).toContain("lexical");
    expect(results[0]!.score).toBeGreaterThan(results[1]!.score);
  });
});
