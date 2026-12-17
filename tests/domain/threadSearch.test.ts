import { describe, expect, it } from "vitest";
import {
  expandWorkstreamFilter,
  findHighlightRanges,
  mergeHybridResults,
  pickSearchExcerpt,
  rankLocalThreads,
  scoreLexicalMatch,
  selectRecentSearchThreads,
  type LocalThreadSearchCandidate,
  type ThreadSearchHit,
} from "../../src/domain/threadSearch.ts";

function makeCandidate(
  id: string,
  overrides: Partial<LocalThreadSearchCandidate> = {},
): LocalThreadSearchCandidate {
  return {
    threadId: id,
    title: `Thread ${id}`,
    status: "idle",
    workstreamId: null,
    workstream: null,
    projectId: "proj_1",
    branchName: null,
    parentThreadId: null,
    updatedAt: 1_000,
    goal: null,
    digest: null,
    recap: null,
    state: null,
    pullRequests: [],
    ...overrides,
  };
}

function makeHit(
  id: string,
  overrides: Partial<ThreadSearchHit> = {},
): ThreadSearchHit {
  return {
    threadId: id,
    title: `Thread ${id}`,
    score: 0.5,
    semanticScore: 0.5,
    signals: ["semantic"],
    matchKind: "semantic",
    status: "idle",
    workstreamId: null,
    workstream: null,
    projectId: "proj_1",
    branchName: null,
    parentThreadId: null,
    updatedAt: 1_000,
    archivedAt: null,
    goal: null,
    digest: null,
    recap: null,
    state: null,
    pullRequests: [],
    ...overrides,
  };
}

describe("scoreLexicalMatch", () => {
  it("ranks exact title > word-prefix title > title substring > body-only", () => {
    const exact = scoreLexicalMatch("sticky plate", { title: "Sticky plate" });
    const prefix = scoreLexicalMatch("sticky", {
      title: "Fix sticky plate budget",
    });
    const substring = scoreLexicalMatch("tick", {
      title: "Fix sticky plate budget",
    });
    const bodyOnly = scoreLexicalMatch("sticky", {
      title: "Sidebar scroll refactor",
      goal: "Fix sticky plate budget overflow",
    });

    expect(exact.score).toBeGreaterThan(prefix.score);
    expect(prefix.score).toBeGreaterThan(substring.score);
    expect(substring.score).toBeGreaterThan(bodyOnly.score);
    expect(bodyOnly.score).toBeGreaterThan(0);
    expect(exact.exactTitlePrefix).toBe(true);
    expect(prefix.exactTitlePrefix).toBe(true);
    expect(substring.exactTitlePrefix).toBe(false);
    expect(bodyOnly.exactTitlePrefix).toBe(false);
  });

  it("matches across title, goal, workstream, and linked PR metadata", () => {
    const hit = scoreLexicalMatch("workstreams #412", {
      title: "Add hybrid search",
      workstream: "Workstreams",
      pullRequests: [
        {
          url: "https://github.com/tomdale/bb-plugin-workstreams/pull/412",
          ref: "tomdale/bb-plugin-workstreams#412",
          title: "Hybrid thread search",
          state: "open",
        },
      ],
    });
    expect(hit.score).toBeGreaterThan(0);
  });

  it("rejects multi-word queries when one token is missing everywhere", () => {
    const miss = scoreLexicalMatch("sticky zebra", {
      title: "Sticky plate budget",
      goal: "Bound sticky height",
    });
    expect(miss.score).toBe(0);
  });
});

describe("findHighlightRanges", () => {
  it("highlights an exact phrase when present", () => {
    expect(findHighlightRanges("Fix sticky plate bug", "sticky plate")).toEqual(
      [{ start: 4, end: 16 }],
    );
  });

  it("highlights and merges multi-token matches", () => {
    expect(
      findHighlightRanges("Semantic thread search dialog", "dialog semantic"),
    ).toEqual([
      { start: 0, end: 8 },
      { start: 23, end: 29 },
    ]);
  });
});

describe("pickSearchExcerpt", () => {
  it("prefers the field containing a query match over an unrelated goal", () => {
    const excerpt = pickSearchExcerpt(
      {
        title: "Usage settings",
        goal: "Polish usage page layout",
        digest: "Enforces SpendCapError pauses on embedding calls",
        recap: "Updated tests",
      },
      "spendcaperror",
    );
    expect(excerpt).toBe("Enforces SpendCapError pauses on embedding calls");
  });

  it("falls back to goal, skips text identical to title", () => {
    expect(
      pickSearchExcerpt(
        {
          title: "Polish usage page",
          goal: "Polish usage page",
          digest: "Improved table spacing",
          recap: null,
        },
        "unrelated",
      ),
    ).toBe("Improved table spacing");
  });
});

describe("selectRecentSearchThreads & rankLocalThreads", () => {
  it("excludes child threads from recent results and respects workstream filter", () => {
    const candidates = [
      makeCandidate("t1", {
        title: "Older root",
        workstreamId: "ws_a",
        updatedAt: 100,
      }),
      makeCandidate("t2", {
        title: "Newer root",
        workstreamId: "ws_b",
        updatedAt: 300,
      }),
      makeCandidate("t3", {
        title: "Child thread",
        workstreamId: "ws_a",
        parentThreadId: "t1",
        updatedAt: 500,
      }),
    ];

    expect(
      selectRecentSearchThreads(candidates).map((hit) => hit.threadId),
    ).toEqual(["t2", "t1"]);
    expect(
      selectRecentSearchThreads(candidates, {
        workstreamIds: new Set(["ws_a"]),
      }).map((hit) => hit.threadId),
    ).toEqual(["t1"]);
  });

  it("hoists exact word-prefix title hits ahead of body-only matches", () => {
    const ranked = rankLocalThreads("embed", [
      makeCandidate("t_body", {
        title: "Usage telemetry update",
        goal: "Track embed costs in ledger",
        updatedAt: 500,
      }),
      makeCandidate("t_title", {
        title: "Embeddings backfill queue",
        updatedAt: 100,
      }),
    ]);
    expect(ranked.map((hit) => hit.threadId)).toEqual(["t_title", "t_body"]);
  });
});

describe("mergeHybridResults", () => {
  it("deduplicates local keyword + server semantic hits into matchKind='both' and keeps semantic-only hits", () => {
    const localActive = [
      makeHit("t_both", {
        title: "Spend cap enforcement",
        score: 1.2,
        semanticScore: 0,
        signals: ["lexical"],
        matchKind: "keyword",
        workstreamId: "ws_usage",
      }),
      makeHit("t_local_only", {
        title: "Spend cap UI tweak",
        score: 1.1,
        semanticScore: 0,
        signals: ["lexical"],
        matchKind: "keyword",
        workstreamId: "ws_usage",
      }),
    ];
    const serverActive = [
      makeHit("t_both", {
        title: "Spend cap enforcement",
        score: 0.72,
        semanticScore: 0.64,
        signals: ["semantic", "lexical"],
        matchKind: "both",
        goal: "Pause provider calls past daily budget",
        workstreamId: "ws_usage",
      }),
      makeHit("t_semantic_only", {
        title: "Monthly quota pause banner",
        score: 0.68,
        semanticScore: 0.68,
        signals: ["semantic"],
        matchKind: "semantic",
        goal: "Show budget limit status in sidebar",
        workstreamId: "ws_usage",
      }),
    ];
    const serverArchived = [
      makeHit("t_arch", {
        title: "Initial budget guard design",
        score: 0.61,
        semanticScore: 0.61,
        archivedAt: 900,
        workstreamId: "ws_usage",
      }),
    ];

    const merged = mergeHybridResults({
      query: "spend cap",
      localActive,
      serverActive,
      serverArchived,
      scope: "all",
    });

    expect(merged.active.map((h) => h.threadId)).toEqual([
      "t_both",
      "t_local_only",
      "t_semantic_only",
    ]);
    expect(merged.active[0]?.matchKind).toBe("both");
    expect(merged.active[0]?.goal).toBe(
      "Pause provider calls past daily budget",
    );
    expect(merged.active[2]?.matchKind).toBe("semantic");
    expect(merged.archived.map((h) => h.threadId)).toEqual(["t_arch"]);

    const activeOnly = mergeHybridResults({
      query: "spend cap",
      localActive,
      serverActive,
      serverArchived,
      scope: "active",
    });
    expect(activeOnly.archived).toEqual([]);

    const archivedOnly = mergeHybridResults({
      query: "spend cap",
      localActive,
      serverActive,
      serverArchived,
      scope: "archived",
    });
    expect(archivedOnly.active).toEqual([]);
    expect(archivedOnly.archived).toHaveLength(1);
  });
});

describe("expandWorkstreamFilter", () => {
  it("expands a group workstream to include all descendants", () => {
    const expanded = expandWorkstreamFilter("grp_1", [
      { id: "grp_1", parentId: null },
      { id: "child_a", parentId: "grp_1" },
      { id: "child_b", parentId: "grp_1" },
      { id: "other", parentId: null },
    ]);
    expect([...(expanded ?? [])].sort()).toEqual([
      "child_a",
      "child_b",
      "grp_1",
    ]);
    expect(expandWorkstreamFilter(null, [])).toBeNull();
  });
});
