import { describe, expect, it } from "vitest";
import {
  ambiguousShortRepositories,
  exactPullRequestMention,
  extractPullRequestUrls,
  formatPullRequestRef,
  isPullRequestRefLabel,
  mergePullRequestReferences,
  parseExactPullRequestReferenceUrl,
  parsePullRequestReferenceUrl,
  pullRequestDisplayParts,
  resolvePrimaryPullRequestRepository,
  splitPullRequestMentions,
  type PullRequestReference,
} from "../../src/domain/pullRequestMentions.ts";
import { extractDocumentPullRequests } from "../../src/domain/postTurn/documentPullRequests.ts";

const BILLING_PR: PullRequestReference = {
  url: "https://github.com/acme/billing/pull/482",
  repository: "acme/billing",
  number: 482,
  ref: "acme/billing#482",
};

const WEB_PR: PullRequestReference = {
  url: "https://github.com/acme/web/pull/42",
  repository: "acme/web",
  number: 42,
  ref: "acme/web#42",
};

const OTHER_42: PullRequestReference = {
  url: "https://github.com/acme/api/pull/42",
  repository: "acme/api",
  number: 42,
  ref: "acme/api#42",
};

const GHE_PR: PullRequestReference = {
  url: "https://git.corp.example/team/service/pull/7",
  repository: "team/service",
  number: 7,
  ref: "team/service#7",
};

describe("parseExactPullRequestReferenceUrl", () => {
  it("parses clean GitHub and GitHub Enterprise PR URLs", () => {
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482",
      ),
    ).toEqual(BILLING_PR);
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482/",
      ),
    ).toEqual(BILLING_PR);
    expect(
      parseExactPullRequestReferenceUrl(
        "https://git.corp.example/team/service/pull/7",
      ),
    ).toEqual(GHE_PR);
  });

  it("ignores comment fragments, queries, subpath tabs, and issues", () => {
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482#discussion_r123",
      ),
    ).toBeNull();
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482/files",
      ),
    ).toBeNull();
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482?w=1",
      ),
    ).toBeNull();
    expect(
      parseExactPullRequestReferenceUrl(
        "https://github.com/acme/billing/issues/482",
      ),
    ).toBeNull();
  });
});

describe("parsePullRequestReferenceUrl", () => {
  it("normalizes exact, tab, query, and comment PR URLs while rejecting issues", () => {
    expect(
      parsePullRequestReferenceUrl("https://github.com/acme/billing/pull/482"),
    ).toEqual(BILLING_PR);
    expect(
      parsePullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482#discussion_r123",
      ),
    ).toEqual(BILLING_PR);
    expect(
      parsePullRequestReferenceUrl(
        "https://github.com/acme/billing/pull/482/files?w=1",
      ),
    ).toEqual(BILLING_PR);
    expect(
      parsePullRequestReferenceUrl(
        "https://github.com/acme/billing/issues/482",
      ),
    ).toBeNull();
  });
});

describe("extractPullRequestUrls", () => {
  it("extracts and deduplicates PR URLs including tab, fragment, Slack mrkdwn, and Markdown table links", () => {
    const found = extractPullRequestUrls(
      [
        "See https://github.com/acme/billing/pull/482/files,",
        "and https://github.com/acme/billing/pull/482#issuecomment-1.",
        "Slack: <https://github.com/acme/web/pull/42|web#42>.",
        "Table: |https://git.corp.example/team/service/pull/7|!",
        "Issue https://github.com/acme/billing/issues/999 is not a PR.",
      ].join(" "),
    );
    expect(found).toEqual([BILLING_PR, WEB_PR, GHE_PR]);
  });
});

describe("mergePullRequestReferences", () => {
  it("deduplicates by canonical URL case-insensitively while preserving order", () => {
    expect(
      mergePullRequestReferences(
        [BILLING_PR],
        undefined,
        [{ ...BILLING_PR, url: BILLING_PR.url.toUpperCase() }, WEB_PR],
        [WEB_PR, GHE_PR],
      ),
    ).toEqual([BILLING_PR, WEB_PR, GHE_PR]);
  });
});

describe("extractDocumentPullRequests", () => {
  it("collects unique PR references across artifacts, findings sources, pull_request modules, and Slack triggers without reading PR bodies", () => {
    const found = extractDocumentPullRequests({
      version: 2,
      kind: "brief",
      verdict: { headline: "Reviewed tunnel proxy guard" },
      lead: "PR #482 is blocked on lint.",
      modules: [
        {
          type: "pull_request",
          repository: "acme/web",
          number: 42,
          url: "https://github.com/acme/web/pull/42",
          title: "Update web proxy",
          body: "Follow-up to https://github.com/acme/other/pull/999.",
        },
        {
          type: "findings",
          sections: [
            {
              title: "Blocking findings",
              items: [
                {
                  kind: "bug",
                  summary: "Proxy reuse leaks preview",
                  sources: [
                    {
                      url: "https://github.com/acme/billing/pull/482#discussion_r101",
                      label: "Security review comment",
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "slack",
          channel: "#reviews",
          messages: [
            {
              author: "alex",
              text: "Please check <https://git.corp.example/team/service/pull/7|service#7>.",
            },
          ],
        },
      ],
      artifacts: [
        {
          label: "acme/billing#482",
          url: "https://github.com/acme/billing/pull/482",
        },
      ],
    });
    expect(found).toEqual([BILLING_PR, WEB_PR, GHE_PR]);
  });

  it("extracts pull requests from plan step blocks", () => {
    const found = extractDocumentPullRequests({
      version: 1,
      plan: {
        title: "Roll out webhook check",
        steps: [
          {
            title: "Merge upstream changes",
            blocks: [
              {
                type: "paragraph",
                text: [
                  "Land ",
                  {
                    label: "acme/billing#482",
                    url: "https://github.com/acme/billing/pull/482",
                  },
                  " first.",
                ],
              },
              {
                type: "list",
                items: [
                  {
                    text: "Follow up on web UI",
                    detail: [
                      "Rebase ",
                      {
                        label: "acme/web#42",
                        url: "https://github.com/acme/web/pull/42",
                      },
                      " after API deploys.",
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(found).toEqual([BILLING_PR, WEB_PR]);
  });
});

describe("isPullRequestRefLabel", () => {
  it("recognizes notation variants and preserves distinct descriptive labels", () => {
    expect(formatPullRequestRef("acme/billing", 482)).toBe("acme/billing#482");
    for (const variant of [
      "acme/billing#482",
      "ACME/BILLING#482",
      "billing#482",
      "#482",
      "PR #482",
      "PR 482",
      "pull request #482",
      "PR acme/billing#482",
      "https://github.com/acme/billing/pull/482",
      "https://github.com/acme/billing/pull/482/",
    ]) {
      expect(isPullRequestRefLabel(variant, BILLING_PR)).toBe(true);
    }
    expect(isPullRequestRefLabel("Webhook retry PR", BILLING_PR)).toBe(false);
    expect(isPullRequestRefLabel("PR #999", BILLING_PR)).toBe(false);
  });
});

describe("splitPullRequestMentions", () => {
  it("resolves shorthand forms against thread-scoped PRs", () => {
    const scope = { scoped: [BILLING_PR] };
    expect(
      splitPullRequestMentions(
        "PR #482 adds webhook signature verification.",
        scope,
      ),
    ).toEqual([{ pr: BILLING_PR }, " adds webhook signature verification."]);

    expect(
      splitPullRequestMentions(
        "Reviewed #482, PR 482, PR#482, billing#482, and acme/billing#482.",
        scope,
      ),
    ).toEqual([
      "Reviewed ",
      { pr: BILLING_PR },
      ", ",
      { pr: BILLING_PR },
      ", ",
      { pr: BILLING_PR },
      ", ",
      { pr: BILLING_PR },
      ", and ",
      { pr: BILLING_PR },
      ".",
    ]);
  });

  it("resolves explicit PR owner/repo#N even without scope, but leaves bare untracked owner/repo#N alone", () => {
    expect(
      splitPullRequestMentions("Merged PR acme/billing#482 today."),
    ).toEqual(["Merged ", { pr: BILLING_PR }, " today."]);

    expect(
      splitPullRequestMentions("Fixes example/widgets#1234 tomorrow."),
    ).toEqual(["Fixes example/widgets#1234 tomorrow."]);

    expect(
      splitPullRequestMentions("See issue acme/billing#482 for context.", {
        scoped: [BILLING_PR],
      }),
    ).toEqual(["See issue acme/billing#482 for context."]);
  });

  it("resolves full owner/repo#N from global tracked PRs while never resolving shorthand against global", () => {
    const scope = { scoped: [BILLING_PR], global: [GHE_PR] };
    expect(
      splitPullRequestMentions(
        "Depends on team/service#7 (not PR #7 or #7).",
        scope,
      ),
    ).toEqual(["Depends on ", { pr: GHE_PR }, " (not PR #7 or #7)."]);
  });

  it("leaves ambiguous shorthand numbers as plain text while disambiguating repo#N and owner/repo#N", () => {
    const scope = { scoped: [WEB_PR, OTHER_42] };
    expect(
      splitPullRequestMentions(
        "Compare PR #42 and #42: web#42 vs acme/api#42.",
        scope,
      ),
    ).toEqual([
      "Compare PR #42 and #42: ",
      { pr: WEB_PR },
      " vs ",
      { pr: OTHER_42 },
      ".",
    ]);
  });

  it("never misclassifies non-PR nouns or path/identifier fragments as bare #N PRs", () => {
    const pr1: PullRequestReference = {
      url: "https://github.com/acme/web/pull/1",
      repository: "acme/web",
      number: 1,
      ref: "acme/web#1",
    };
    const scope = { scoped: [pr1, BILLING_PR] };
    expect(
      splitPullRequestMentions(
        "Finding #1 and Step #1 in Issue #1 (plus #482-fix and foo/acme/billing#482).",
        scope,
      ),
    ).toEqual([
      "Finding #1 and Step #1 in Issue #1 (plus #482-fix and foo/acme/billing#482).",
    ]);
  });
});

describe("exactPullRequestMention", () => {
  it("matches exact URLs and single PR refs wrapped in code spans", () => {
    const scope = { scoped: [BILLING_PR] };
    expect(
      exactPullRequestMention("https://github.com/acme/billing/pull/482"),
    ).toEqual(BILLING_PR);
    expect(exactPullRequestMention("acme/billing#482", scope)).toEqual(
      BILLING_PR,
    );
    expect(exactPullRequestMention("PR #482", scope)).toEqual(BILLING_PR);
    expect(exactPullRequestMention("git diff PR #482", scope)).toBeNull();
  });
});

describe("pullRequestDisplayParts", () => {
  it("shows #N for the thread's primary repository and repo#N across repositories", () => {
    const primary = resolvePrimaryPullRequestRepository([BILLING_PR]);
    expect(primary).toBe("acme/billing");
    expect(
      pullRequestDisplayParts(BILLING_PR, { primaryRepository: primary }),
    ).toEqual({ prefix: null, number: "#482" });
    expect(
      pullRequestDisplayParts(WEB_PR, { primaryRepository: primary }),
    ).toEqual({ prefix: "web", number: "#42" });
    expect(
      pullRequestDisplayParts(GHE_PR, { primaryRepository: primary }),
    ).toEqual({ prefix: "service", number: "#7" });
  });

  it("uses workspace hints when a thread links multiple repositories and disambiguates colliding short names", () => {
    expect(
      resolvePrimaryPullRequestRepository([BILLING_PR, WEB_PR]),
    ).toBeNull();
    expect(
      resolvePrimaryPullRequestRepository(
        [BILLING_PR, WEB_PR],
        ["/work/billing/pr-482"],
      ),
    ).toBe("acme/billing");

    const otherWeb: PullRequestReference = {
      url: "https://github.com/other/web/pull/9",
      repository: "other/web",
      number: 9,
      ref: "other/web#9",
    };
    const ambiguous = ambiguousShortRepositories([WEB_PR, otherWeb]);
    expect(ambiguous.has("web")).toBe(true);
    expect(
      pullRequestDisplayParts(WEB_PR, {
        primaryRepository: "acme/billing",
        ambiguousShortRepos: ambiguous,
      }),
    ).toEqual({ prefix: "acme/web", number: "#42" });
  });
});
