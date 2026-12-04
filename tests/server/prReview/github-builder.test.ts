import { expect, it } from "vitest";
import { buildPrReviewGithubPlan as build } from "../../../src/server/prReview/github-builder.ts";
import type {
  PrReviewResultFinding,
  PrReviewCommentTarget,
} from "../../../src/server/prReview/contracts.ts";
import { pullRequest } from "./fixtures.ts";
const targets: PrReviewCommentTarget[] = [
  {
    kind: "line",
    path: "f",
    line: 4,
    side: "RIGHT",
    startLine: 2,
    startSide: "LEFT",
  },
  { kind: "file", path: "g" },
  { kind: "review_body" },
  { kind: "review_body" },
];
const findings: PrReviewResultFinding[] = targets.map((target, i) => ({
  id: String(i),
  decision: i === 3 ? "skip" : "post",
  edited: false,
  comment: { target, body: `c${i}` },
}));
const existingPendingReview = { id: 1, nodeId: "pending", commentCount: 1 };
it("builds a pinned REST review with inline ranges, file subjects and body comments", () => {
  expect(
    build({
      pullRequest,
      findings,
      review: { event: "REQUEST_CHANGES", body: "Summary" },
    }),
  ).toEqual({
    addThreads: [
      {
        query: expect.stringContaining("addPullRequestReviewThread"),
        variables: {
          input: {
            pullRequestReviewId: "$createReview.node_id",
            path: "g",
            subjectType: "FILE",
            body: "c1",
          },
        },
      },
    ],
    submit: {
      query: expect.stringContaining("submitPullRequestReview"),
      variables: {
        input: {
          pullRequestReviewId: "$createReview.node_id",
          event: "REQUEST_CHANGES",
          body: "Summary\n\nc2",
        },
      },
    },
    createReview: {
      method: "POST",
      endpoint: "/repos/example/widgets/pulls/7/reviews",
      body: {
        commit_id: "abcdef1",
        body: "Summary\n\nc2",
        comments: [
          {
            line: 4,
            path: "f",
            side: "RIGHT",
            start_line: 2,
            start_side: "LEFT",
            body: "c0",
          },
        ],
      },
    },
  });
  expect(
    build({ pullRequest, findings, review: { event: "PENDING", body: "" } })
      .createReview?.body,
  ).not.toHaveProperty("event");
});
it.each([undefined, "separate", "append"] as const)(
  "adds threads to the existing review even with strategy %s",
  (pendingReviewStrategy) => {
    const plan = build({
      pullRequest,
      findings,
      existingPendingReview,
      review: { event: "APPROVE", pendingReviewStrategy, body: "" },
    });
    expect(plan.createReview).toBeUndefined();
    expect(plan.addThreads?.map((t) => t.variables.input)).toEqual([
      {
        pullRequestReviewId: "pending",
        body: "c0",
        path: "f",
        line: 4,
        side: "RIGHT",
        startLine: 2,
        startSide: "LEFT",
      },
      {
        pullRequestReviewId: "pending",
        body: "c1",
        path: "g",
        subjectType: "FILE",
      },
    ]);
    expect(plan.submit?.variables.input).toEqual({
      pullRequestReviewId: "pending",
      event: "APPROVE",
      body: "c2",
    });
  },
);
it.each([3, 5])(
  "normalizes line ranges starting at %d in REST and GraphQL",
  (startLine) => {
    const findings: PrReviewResultFinding[] = [
      {
        id: "a",
        decision: "post",
        edited: false,
        comment: {
          body: "fix",
          target: {
            kind: "line",
            path: "f",
            line: 3,
            side: "RIGHT",
            startLine,
            startSide: "LEFT",
          },
        },
      },
    ];
    const input = {
      pullRequest,
      findings,
      review: { event: "COMMENT" as const, body: "" },
    };
    const rest = build(input).createReview?.body.comments;
    const graphql = build({ ...input, existingPendingReview }).addThreads?.[0]
      ?.variables.input;
    const line =
      startLine === 3 ? { line: 3, side: "RIGHT" } : { line: 5, side: "LEFT" };
    expect(rest).toEqual([
      {
        path: "f",
        body: "fix",
        ...line,
        ...(startLine === 5 ? { start_line: 3, start_side: "RIGHT" } : {}),
      },
    ]);
    expect(graphql).toEqual({
      pullRequestReviewId: "pending",
      path: "f",
      body: "fix",
      ...line,
      ...(startLine === 5 ? { startLine: 3, startSide: "RIGHT" } : {}),
    });
  },
);
it("does not submit a pending review when saving its body", () => {
  const plan = build({
    pullRequest,
    findings,
    existingPendingReview,
    review: {
      event: "PENDING",
      pendingReviewStrategy: "append",
      body: "Summary",
    },
  });
  expect(plan.addThreads?.at(-1)?.query).toContain("updatePullRequestReview");
  expect(plan.submit).toBeUndefined();
});
