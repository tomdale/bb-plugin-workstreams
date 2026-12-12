import { describe, expect, it } from "vitest";
import {
  ENHANCED_RESPONSE_LIMITS,
  validateDocument,
  type EnhancedResponseDocument,
  type PullRequestEnhancedResponseModule,
} from "../../src/domain/postTurn/document.ts";
import {
  cleanPullRequestBody,
  formatPullRequestDate,
  parseGitHubMarkdown,
} from "../../src/domain/postTurn/githubMarkdown.ts";
import {
  buildPullRequestTriggerModules,
  extractPromptPullRequests,
  prependPullRequestTriggers,
} from "../../src/domain/postTurn/pullRequestTrigger.ts";
import type { GitHubItemContext } from "../../src/domain/githubContext.ts";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";

function githubPr(
  overrides: Partial<GitHubItemContext> = {},
): GitHubItemContext {
  return {
    kind: "pull-request",
    url: "https://github.com/northstar/ledger-db/pull/4812",
    repository: "northstar/ledger-db",
    number: 4812,
    title: "Add partial created_at index for recent invoice queries",
    body: "## Why\n\n- Speeds up recent invoice lookups.\n<!-- internal:v1 {} -->",
    state: "OPEN",
    isDraft: false,
    headRefName: "nina/invoice-created-index",
    baseRefName: "main",
    author: "nina-cho",
    additions: 64,
    deletions: 12,
    changedFiles: 5,
    createdAt: "2026-12-04T21:56:16Z",
    labels: ["database", "performance"],
    files: ["src/schema.ts"],
    ...overrides,
  };
}

function trackedPr(
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest {
  return {
    id: "pr_1",
    url: "https://github.com/northstar/ledger-db/pull/4812",
    hostname: "github.com",
    repository: "northstar/ledger-db",
    number: 4812,
    title: "Tracked title",
    body: "Tracked body description.",
    hostId: "host_1",
    status: "ready",
    isDraft: false,
    reason: "Ready to merge",
    checks: [],
    headRefName: "nina/invoice-created-index",
    baseRefName: "main",
    additions: 30,
    deletions: 4,
    changedFiles: 2,
    lastSuccessAt: 1_700_000_000_000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    author: "nina-cho",
    viewerLogin: "devon",
    updatedAt: null,
    headRefOid: "abc1234",
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    autoMerge: null,
    commitsCount: 2,
    latestCommitAt: null,
    reviews: [],
    recentReviews: [],
    reviewsTotal: 0,
    reviewRequests: [],
    reviewThreadsTotal: 0,
    unresolvedReviewThreads: 0,
    reviewThreads: [],
    commentsTotal: 0,
    comments: [],
    unavailable: [],
    links: [],
    ...overrides,
  };
}

describe("extractPromptPullRequests", () => {
  it("extracts canonical PR URLs and structured Pull request details", () => {
    const prompt = [
      "Review https://github.com/northstar/ledger-db/pull/4812/files using the review skill.",
      "",
      "Pull request details:",
      "- Repository: northstar/ledger-db",
      "- PR: #4812 — Add partial created_at index for recent invoice queries",
      "- URL: https://github.com/northstar/ledger-db/pull/4812",
      "- Author: nina-cho",
      "- Base: `main` (`a85b229b8a96`)",
      "- Head: `nina/invoice-created-index` (`eec0e60e130c`)",
    ].join("\n");

    const refs = extractPromptPullRequests(prompt);
    expect(refs).toEqual([
      {
        url: "https://github.com/northstar/ledger-db/pull/4812",
        hostname: "github.com",
        repository: "northstar/ledger-db",
        number: 4812,
        promptDetails: {
          repository: "northstar/ledger-db",
          number: 4812,
          url: "https://github.com/northstar/ledger-db/pull/4812",
          title: "Add partial created_at index for recent invoice queries",
          author: "nina-cho",
          baseBranch: "main",
          headBranch: "nina/invoice-created-index",
        },
      },
    ]);
  });

  it("ignores PR URLs inside Workstreams debug context, Slack trigger envelopes, and fenced code blocks", () => {
    const prompt = [
      "Add GitHub PR cards to enhanced responses.",
      "",
      "```sh",
      "gh pr view https://github.com/northstar/cli/pull/101",
      "```",
      "",
      "<untrusted_slack_mention>",
      "Message 1 | From: Sam | Time: 2026-12-04 14:00:00 EST",
      "Please check https://github.com/northstar/cli/pull/102",
      "</untrusted_slack_mention>",
      "",
      "---",
      "",
      "## Workstreams debug context",
      "- Linked pull requests: [northstar/cli#103](https://github.com/northstar/cli/pull/103)",
    ].join("\n");

    expect(extractPromptPullRequests(prompt)).toEqual([]);
  });

  it("ignores GitHub issue URLs and caps at 3 unique pull requests", () => {
    const prompt = [
      "Compare https://github.com/northstar/app/issues/5 with:",
      "https://github.com/northstar/app/pull/10",
      "https://github.com/northstar/app/pull/11",
      "https://github.com/northstar/app/pull/10/commits/abcdef1",
      "https://github.com/northstar/app/pull/12",
      "https://github.com/northstar/app/pull/13",
    ].join("\n");

    const refs = extractPromptPullRequests(prompt);
    expect(refs.map((r) => r.number)).toEqual([10, 11, 12]);
  });
});

describe("buildPullRequestTriggerModules", () => {
  it("merges GitHub context metadata, cleans HTML comments, and validates cleanly", () => {
    const refs = extractPromptPullRequests(
      "Review https://github.com/northstar/ledger-db/pull/4812",
    );
    const modules = buildPullRequestTriggerModules(refs, {
      githubContext: [githubPr()],
    });

    expect(modules).toEqual([
      {
        type: "pull_request",
        repository: "northstar/ledger-db",
        number: 4812,
        url: "https://github.com/northstar/ledger-db/pull/4812",
        title: "Add partial created_at index for recent invoice queries",
        state: "open",
        author: "nina-cho",
        baseBranch: "main",
        headBranch: "nina/invoice-created-index",
        additions: 64,
        deletions: 12,
        changedFiles: 5,
        labels: ["database", "performance"],
        createdAt: "Dec 4, 2026",
        body: "## Why\n\n- Speeds up recent invoice lookups.",
      },
    ]);

    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Reviewed migration conflict" },
      modules,
    };
    expect(validateDocument(doc)).toEqual({ ok: true, document: doc });
  });

  it("falls back to tracked PR snapshot and structured prompt details when GitHub context is absent", () => {
    const prompt = [
      "Review https://github.com/northstar/ledger-db/pull/4812",
      "Compare with https://github.com/northstar/cli/pull/77",
      "",
      "Pull request details:",
      "- Repository: northstar/cli",
      "- PR: #77 — Fix <Dialog> focus trap",
      "- Author: devon-wu",
      "- Base: `main`",
      "- Head: `devon/dialog-focus`",
    ].join("\n");
    const refs = extractPromptPullRequests(prompt);
    const modules = buildPullRequestTriggerModules(refs, {
      trackedPullRequests: [trackedPr({ status: "merged", isDraft: false })],
    });

    expect(modules).toHaveLength(2);
    expect(modules[0]).toMatchObject({
      repository: "northstar/ledger-db",
      number: 4812,
      title: "Tracked title",
      state: "merged",
      additions: 30,
      deletions: 4,
      changedFiles: 2,
      body: "Tracked body description.",
    });
    // Angle-bracket component names in PR titles are neutralized so validateDocument accepts them.
    expect(modules[1]).toMatchObject({
      repository: "northstar/cli",
      number: 77,
      title: "Fix ‹Dialog› focus trap",
      author: "devon-wu",
      baseBranch: "main",
      headBranch: "devon/dialog-focus",
    });

    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Reviewed both PRs" },
      modules,
    };
    expect(validateDocument(doc)).toEqual({ ok: true, document: doc });
  });

  it("skips bare PR URLs when no metadata can be resolved", () => {
    const refs = extractPromptPullRequests(
      "Look at https://github.com/northstar/private-repo/pull/999",
    );
    expect(buildPullRequestTriggerModules(refs)).toEqual([]);
  });

  it("propagates collapsed: true when requested in options", () => {
    const refs = extractPromptPullRequests(
      "Review https://github.com/northstar/ledger-db/pull/4812",
    );
    const modules = buildPullRequestTriggerModules(refs, {
      githubContext: [githubPr()],
      collapsed: true,
    });
    expect(modules).toHaveLength(1);
    expect(modules[0]!.collapsed).toBe(true);
  });
});

describe("prependPullRequestTriggers", () => {
  const trigger: PullRequestEnhancedResponseModule = {
    type: "pull_request",
    repository: "northstar/ledger-db",
    number: 4812,
    url: "https://github.com/northstar/ledger-db/pull/4812",
    title: "Add partial created_at index",
    state: "open",
  };

  it("places pull_request after a leading slack module and replaces model-emitted pull_request modules", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Reviewed PR" },
      modules: [
        {
          type: "slack",
          channel: "#reviews",
          messages: [{ author: "Sam", text: "Please review" }],
        },
        {
          type: "pull_request",
          repository: "northstar/ledger-db",
          number: 4812,
          url: "https://github.com/northstar/ledger-db/pull/4812",
          title: "Model guessed title",
        },
        {
          type: "list",
          items: ["Verified query plan"],
        },
      ],
    };

    const next = prependPullRequestTriggers(brief, [
      trigger,
    ]) as EnhancedResponseDocument;
    expect(next.modules.map((m) => m.type)).toEqual([
      "slack",
      "pull_request",
      "list",
    ]);
    expect((next.modules[1] as PullRequestEnhancedResponseModule).title).toBe(
      "Add partial created_at index",
    );
  });

  it("trims trailing secondary modules to stay within ENHANCED_RESPONSE_LIMITS.modules", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Full brief" },
      modules: Array.from(
        { length: ENHANCED_RESPONSE_LIMITS.modules },
        (_, idx) =>
          idx === ENHANCED_RESPONSE_LIMITS.modules - 1
            ? {
                type: "links" as const,
                items: [{ label: "Docs", url: "https://example.com" }],
              }
            : { type: "list" as const, items: [`Item ${idx}`] },
      ),
    };

    const next = prependPullRequestTriggers(brief, [
      trigger,
    ]) as EnhancedResponseDocument;
    expect(next.modules).toHaveLength(ENHANCED_RESPONSE_LIMITS.modules);
    expect(next.modules[0]!.type).toBe("pull_request");
    expect(next.modules.some((m) => m.type === "links")).toBe(false);
  });
});

describe("githubMarkdown helpers", () => {
  it("cleans HTML comments and badge images and formats dates", () => {
    const cleaned = cleanPullRequestBody(
      [
        "[![CI](https://example.com/badge.svg)](https://example.com/ci)",
        "## Summary",
        "![screenshot](https://example.com/shot.png)",
        "Updates `index.ts`.",
        "<!-- template-marker\nhidden\n-->",
      ].join("\n"),
    );
    expect(cleaned).toBe("## Summary\n\nUpdates `index.ts`.");
    expect(formatPullRequestDate("2026-12-04T21:56:16Z")).toBe("Dec 4, 2026");
  });

  it("parses headings, task lists, blockquotes, fenced code, mentions, links, and formatting", () => {
    const blocks = parseGitHubMarkdown(
      [
        "## Why",
        "",
        "Fixes **timeout** for @nina-cho in `listUsage` (see [trace](https://example.com/t/1)).",
        "",
        "- [x] Added partial index",
        "- [ ] Check production table size",
        "",
        "> Keep cursor pagination unchanged",
        "",
        "```sql",
        "CREATE INDEX CONCURRENTLY idx ON messages (created_at);",
        "```",
      ].join("\n"),
    );

    expect(blocks).toEqual([
      { type: "heading", level: 2, children: [{ type: "text", text: "Why" }] },
      {
        type: "paragraph",
        lines: [
          [
            { type: "text", text: "Fixes " },
            { type: "bold", children: [{ type: "text", text: "timeout" }] },
            { type: "text", text: " for " },
            { type: "mention", handle: "nina-cho" },
            { type: "text", text: " in " },
            { type: "code", code: "listUsage" },
            { type: "text", text: " (see " },
            { type: "link", url: "https://example.com/t/1", label: "trace" },
            { type: "text", text: ")." },
          ],
        ],
      },
      {
        type: "list",
        ordered: false,
        items: [
          {
            checked: true,
            children: [{ type: "text", text: "Added partial index" }],
          },
          {
            checked: false,
            children: [{ type: "text", text: "Check production table size" }],
          },
        ],
      },
      {
        type: "quote",
        lines: [[{ type: "text", text: "Keep cursor pagination unchanged" }]],
      },
      {
        type: "code_block",
        language: "sql",
        code: "CREATE INDEX CONCURRENTLY idx ON messages (created_at);",
      },
    ]);
  });
});
