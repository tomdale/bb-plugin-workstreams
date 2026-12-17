import { describe, expect, it } from "vitest";
import { buildReviewTriageGithubPlan } from "../../../src/server/reviewTriage/github-builder.ts";
import type {
  ReviewTriagePullRequest,
  ReviewTriageResultItem,
} from "../../../src/server/reviewTriage/contracts.ts";

const PR: ReviewTriagePullRequest = {
  repository: "kestrel-dev/flag-router",
  number: 42,
  headSha: "3f9c2e1a",
  url: "https://github.com/kestrel-dev/flag-router/pull/42",
};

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
        resultItems: fixOnly,
      }),
    ).toBeUndefined();
  });

  it("emits reply before resolve for GraphQL review threads", () => {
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

  it("emits all replies for a shared threadId before resolving it once", () => {
    const plan = buildReviewTriageGithubPlan({
      pullRequest: PR,
      resultItems: [
        {
          id: "first",
          decision: "reply",
          edited: false,
          threadId: "PRRT_shared",
          reply: { body: "First reply.", resolveThread: true },
        },
        {
          id: "second",
          decision: "reply",
          edited: false,
          threadId: "PRRT_shared",
          reply: { body: "Second reply.", resolveThread: true },
        },
      ],
    });
    expect(plan!.operations.map((op) => `${op.itemId}:${op.action}`)).toEqual([
      "first:reply_thread",
      "second:reply_thread",
      "first:resolve_thread",
    ]);
  });

  it("falls back to REST comment reply or issue comment and preserves Enterprise hostname", () => {
    const enterprisePr: ReviewTriagePullRequest = {
      repository: "acme/core",
      number: 99,
      url: "https://git.corp.example/acme/core/pull/99",
    };
    const plan = buildReviewTriageGithubPlan({
      pullRequest: enterprisePr,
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
