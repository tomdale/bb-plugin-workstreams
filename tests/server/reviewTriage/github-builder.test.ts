import { describe, expect, it } from "vitest";
import { buildReviewTriageGithubPlan } from "../../../src/server/reviewTriage/github-builder.ts";
import type {
  ReviewTriagePullRequest,
  ReviewTriageResultItem,
  ReviewTriageStoredItem,
} from "../../../src/server/reviewTriage/contracts.ts";

const PR: ReviewTriagePullRequest = {
  repository: "kestrel-dev/flag-router",
  number: 42,
  headSha: "3f9c2e1a",
  url: "https://github.com/kestrel-dev/flag-router/pull/42",
};

function stored(
  id: string,
  overrides: Partial<ReviewTriageStoredItem> = {},
): ReviewTriageStoredItem {
  return {
    id,
    title: `Item ${id}`,
    severity: "non_blocking",
    assessment: { summary: "Context" },
    recommendedAction: "reply",
    addedAt: 1,
    revision: 1,
    ...overrides,
  };
}

describe("buildReviewTriageGithubPlan", () => {
  it("returns undefined without pullRequest or without reply items", () => {
    const fixOnly: ReviewTriageResultItem[] = [
      { id: "a", decision: "fix", edited: false },
      { id: "b", decision: "defer", edited: false },
      { id: "c", decision: "skip", edited: false },
    ];
    expect(
      buildReviewTriageGithubPlan({
        pullRequest: undefined,
        storedItems: [stored("a")],
        resultItems: [
          {
            id: "a",
            decision: "reply",
            edited: false,
            reply: { body: "Done", resolveThread: false },
          },
        ],
      }),
    ).toBeUndefined();
    expect(
      buildReviewTriageGithubPlan({
        pullRequest: PR,
        storedItems: [stored("a"), stored("b"), stored("c")],
        resultItems: fixOnly,
      }),
    ).toBeUndefined();
  });

  it("emits reply before resolve for GraphQL review threads", () => {
    const items = [
      stored("fixed", {
        source: {
          author: "sam",
          body: "Rename flag",
          threadId: "PRRT_thread1",
        },
      }),
      stored("followup", {
        source: {
          author: "sam",
          body: "Add backoff",
          threadId: "PRRT_thread2",
        },
      }),
    ];
    const results: ReviewTriageResultItem[] = [
      {
        id: "fixed",
        decision: "reply",
        edited: false,
        threadId: "PRRT_thread1",
        reply: { body: "Renamed in 3f9c2e1a.", resolveThread: true },
      },
      {
        id: "followup",
        decision: "reply",
        edited: false,
        threadId: "PRRT_thread2",
        reply: { body: "Tracking in a follow-up PR.", resolveThread: false },
      },
    ];
    const plan = buildReviewTriageGithubPlan({
      pullRequest: PR,
      storedItems: items,
      resultItems: results,
    });
    expect(plan).toBeDefined();
    expect(plan!.hostname).toBe("github.com");
    expect(plan!.operations.map((op) => `${op.itemId}:${op.action}`)).toEqual([
      "fixed:reply_thread",
      "fixed:resolve_thread",
      "followup:reply_thread",
    ]);
    expect(plan!.operations[0]).toMatchObject({
      kind: "graphql",
      variables: {
        input: {
          pullRequestReviewThreadId: "PRRT_thread1",
          body: "Renamed in 3f9c2e1a.",
        },
      },
    });
    expect(plan!.operations[1]).toMatchObject({
      kind: "graphql",
      variables: { input: { threadId: "PRRT_thread1" } },
    });
  });

  it("falls back to REST comment reply or issue comment and preserves Enterprise hostname", () => {
    const enterprisePr: ReviewTriagePullRequest = {
      repository: "acme/core",
      number: 99,
      url: "https://git.corp.example/acme/core/pull/99",
    };
    const items = [
      stored("rest-comment", {
        source: { author: "alex", body: "Check null", commentId: 777 },
      }),
      stored("top-level", {
        source: { author: "alex", body: "Overall note" },
      }),
    ];
    const plan = buildReviewTriageGithubPlan({
      pullRequest: enterprisePr,
      storedItems: items,
      resultItems: [
        {
          id: "rest-comment",
          decision: "reply",
          edited: false,
          commentId: 777,
          reply: { body: "Handled null.", resolveThread: false },
        },
        {
          id: "top-level",
          decision: "reply",
          edited: false,
          reply: { body: "Thanks for the review!", resolveThread: false },
        },
      ],
    });
    expect(plan).toEqual({
      hostname: "git.corp.example",
      operations: [
        {
          kind: "rest",
          itemId: "rest-comment",
          action: "reply_comment",
          method: "POST",
          endpoint: "/repos/acme/core/pulls/99/comments/777/replies",
          body: { body: "Handled null." },
        },
        {
          kind: "rest",
          itemId: "top-level",
          action: "issue_comment",
          method: "POST",
          endpoint: "/repos/acme/core/issues/99/comments",
          body: { body: "Thanks for the review!" },
        },
      ],
    });
  });
});
