import { describe, expect, it } from "vitest";
import {
  GITHUB_CONTEXT_MAX_URLS,
  extractGitHubUrls,
  formatGitHubContextItem,
  parseGitHubUrl,
  previewPullRequestsFromContext,
} from "../../src/domain/githubContext.ts";

describe("parseGitHubUrl", () => {
  it("canonicalizes pull request and issue URLs", () => {
    for (const input of [
      "https://github.com/acme/monorepo/pull/42",
      "https://www.github.com/acme/monorepo/pull/42/",
      "https://GitHub.com/acme/monorepo/pull/42/files?w=1#diff-abc",
      "https://github.com/acme/monorepo/pull/42/changes",
      "https://github.com/acme/monorepo/pull/42/commits/deadbeef1234",
      "https://github.com/acme/monorepo/pull/42#issuecomment-7",
    ]) {
      expect(parseGitHubUrl(input)).toEqual({
        ok: true,
        target: {
          url: "https://github.com/acme/monorepo/pull/42",
          hostname: "github.com",
          repository: "acme/monorepo",
          kind: "pull-request",
          number: 42,
        },
      });
    }

    for (const input of [
      "https://github.com/acme/monorepo/issues/99",
      "https://www.github.com/acme/monorepo/issues/99/#issuecomment-10",
    ]) {
      expect(parseGitHubUrl(input)).toEqual({
        ok: true,
        target: {
          url: "https://github.com/acme/monorepo/issues/99",
          hostname: "github.com",
          repository: "acme/monorepo",
          kind: "issue",
          number: 99,
        },
      });
    }
  });

  it("accepts GitHub Enterprise hostnames", () => {
    expect(
      parseGitHubUrl("https://git.example.test/acme/shelves/issues/7"),
    ).toEqual({
      ok: true,
      target: {
        url: "https://git.example.test/acme/shelves/issues/7",
        hostname: "git.example.test",
        repository: "acme/shelves",
        kind: "issue",
        number: 7,
      },
    });
  });

  it.each([
    ["http scheme", "http://github.com/acme/monorepo/pull/1"],
    ["credentials", "https://user:pw@github.com/acme/monorepo/pull/1"],
    ["port", "https://github.com:8443/acme/monorepo/pull/1"],
    ["repository root", "https://github.com/acme/monorepo"],
    ["blob path", "https://github.com/acme/monorepo/blob/main/README.md"],
    ["new issue form", "https://github.com/acme/monorepo/issues/new"],
    ["issue sub-path", "https://github.com/acme/monorepo/issues/1/files"],
    ["zero number", "https://github.com/acme/monorepo/pull/0"],
    ["leading zero", "https://github.com/acme/monorepo/pull/01"],
    ["unknown PR tab", "https://github.com/acme/monorepo/pull/1/edit"],
    ["bad commit sha", "https://github.com/acme/monorepo/pull/1/commits/xyz"],
    [
      "extra path after files",
      "https://github.com/acme/monorepo/pull/1/files/a",
    ],
    ["IP host", "https://127.0.0.1/acme/monorepo/pull/1"],
    ["single-label host", "https://localhost/acme/monorepo/pull/1"],
    ["dot-dot owner", "https://github.com/../monorepo/pull/1"],
    ["shell metachars", "https://github.com/acme/monorepo/pull/1;rm"],
  ])("rejects %s", (_name, input) => {
    expect(parseGitHubUrl(input)).toEqual({ ok: false });
  });
});

describe("extractGitHubUrls", () => {
  it("extracts PR and issue URLs from freeform text, Markdown, and punctuation", () => {
    const prompt = [
      "Review [this PR](https://github.com/acme/monorepo/pull/42/files).",
      "Also compare with (https://github.com/acme/monorepo/issues/17),",
      "<https://github.com/acme/monorepo/pull/42>,",
      "and ignore https://github.com/acme/monorepo/blob/main/index.ts.",
    ].join(" ");
    expect(extractGitHubUrls(prompt)).toEqual([
      {
        url: "https://github.com/acme/monorepo/pull/42",
        hostname: "github.com",
        repository: "acme/monorepo",
        kind: "pull-request",
        number: 42,
      },
      {
        url: "https://github.com/acme/monorepo/issues/17",
        hostname: "github.com",
        repository: "acme/monorepo",
        kind: "issue",
        number: 17,
      },
    ]);
  });

  it("caps extracted URLs at GITHUB_CONTEXT_MAX_URLS", () => {
    const prompt = Array.from(
      { length: GITHUB_CONTEXT_MAX_URLS + 3 },
      (_, i) => `https://github.com/acme/monorepo/pull/${i + 1}`,
    ).join(" ");
    const targets = extractGitHubUrls(prompt);
    expect(targets).toHaveLength(GITHUB_CONTEXT_MAX_URLS);
    expect(targets.map((t) => t.number)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("formatGitHubContextItem", () => {
  it("formats PR fields, redacts secrets, and omits empty sections", () => {
    const text = formatGitHubContextItem({
      kind: "pull-request",
      url: "https://github.com/acme/monorepo/pull/42",
      repository: "acme/monorepo",
      number: 42,
      title: "Fix invoice retries",
      body: "Uses key sk-ant-api03-secretsecretsecretsecretsecret for local test.",
      state: "OPEN",
      isDraft: true,
      headRefName: "fix/billing-retries",
      baseRefName: "main",
      labels: ["billing", "urgent"],
      files: ["packages/billing/retry.ts", "packages/billing/retry.test.ts"],
    });
    expect(text).toContain("Pull request: acme/monorepo#42 (open, draft)");
    expect(text).toContain("Title: Fix invoice retries");
    expect(text).toContain("Branch: fix/billing-retries -> main");
    expect(text).toContain("Labels: billing, urgent");
    expect(text).toContain(
      "Changed files: packages/billing/retry.ts, packages/billing/retry.test.ts",
    );
    expect(text).not.toContain("sk-ant-api03-secret");
  });

  it("formats an issue without PR-only lines", () => {
    const text = formatGitHubContextItem({
      kind: "issue",
      url: "https://github.com/acme/monorepo/issues/17",
      repository: "acme/monorepo",
      number: 17,
      title: "Billing webhook drops retries",
      body: "",
      state: "OPEN",
      labels: [],
    });
    expect(text).toBe(
      [
        "Issue: acme/monorepo#17 (open)",
        "URL: https://github.com/acme/monorepo/issues/17",
        "Title: Billing webhook drops retries",
      ].join("\n"),
    );
  });
});

describe("previewPullRequestsFromContext", () => {
  it("returns summary entries for pull requests only", () => {
    expect(
      previewPullRequestsFromContext([
        {
          kind: "pull-request",
          url: "https://github.com/acme/monorepo/pull/42",
          repository: "acme/monorepo",
          number: 42,
          title: "Fix invoice retries",
          body: "Details",
          state: "OPEN",
          isDraft: true,
          labels: [],
        },
        {
          kind: "issue",
          url: "https://github.com/acme/monorepo/issues/17",
          repository: "acme/monorepo",
          number: 17,
          title: "Billing webhook drops retries",
          body: "",
          state: "OPEN",
          labels: [],
        },
      ]),
    ).toEqual([
      {
        url: "https://github.com/acme/monorepo/pull/42",
        repository: "acme/monorepo",
        number: 42,
        title: "Fix invoice retries",
        state: "OPEN",
        isDraft: true,
      },
    ]);
  });
});
