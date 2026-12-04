import { describe, expect, it } from "vitest";
import {
  exactPullRequestMention,
  extractPullRequestUrls,
  formatPullRequestRef,
  isPullRequestRefLabel,
  parseExactPullRequestReferenceUrl,
  splitPullRequestMentions,
  type PullRequestReference,
} from "../../src/domain/pullRequestMentions.ts";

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

describe("extractPullRequestUrls", () => {
  it("extracts and deduplicates PR URLs including tab and fragment links", () => {
    const found = extractPullRequestUrls(
      [
        "See https://github.com/acme/billing/pull/482/files,",
        "and https://github.com/acme/billing/pull/482#issuecomment-1.",
        "Also https://git.corp.example/team/service/pull/7!",
        "Issue https://github.com/acme/billing/issues/999 is not a PR.",
      ].join(" "),
    );
    expect(found).toEqual([BILLING_PR, GHE_PR]);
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
