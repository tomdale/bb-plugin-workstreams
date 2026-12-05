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
    hostname: "github.com",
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

let draftId = 0;
const draft = (
  path: string,
  body: string,
  anchor: Partial<{
    subjectType: "LINE" | "FILE";
    line: number | null;
    startLine: number | null;
    side: "LEFT" | "RIGHT" | "BOTH" | null;
  }> = {},
) => ({
  id: `PRRC_${++draftId}`,
  path,
  body,
  subjectType: "LINE" as const,
  line: null,
  startLine: null,
  side: anchor.subjectType === "FILE" ? null : ("RIGHT" as const),
  ...anchor,
});
const line = (id: string, body: string, at: number, path = "f") => ({
  id,
  decision: "post" as const,
  edited: false,
  comment: {
    body,
    target: { kind: "line" as const, path, line: at, side: "RIGHT" as const },
  },
});
it("keeps the pending review's summary and adds the approved one after it", () => {
  const pending = {
    ...existingPendingReview,
    commentCount: 0,
    body: "My draft notes",
    comments: [],
  };
  const submit = (body: string, event: "COMMENT" | "PENDING" = "COMMENT") =>
    build({
      pullRequest,
      findings: [],
      existingPendingReview: pending,
      review: { event, body },
    });
  expect(submit("Approved summary").submit?.variables.input).toMatchObject({
    body: "My draft notes\n\nApproved summary",
  });
  expect(submit("").submit?.variables.input).toMatchObject({
    body: "My draft notes",
  });
  expect(submit("Approved summary", "PENDING").addThreads).toEqual([
    {
      query: expect.stringContaining("updatePullRequestReview"),
      variables: {
        input: {
          pullRequestReviewId: "pending",
          body: "My draft notes\n\nApproved summary",
        },
      },
    },
  ]);
  expect(submit("", "PENDING").addThreads).toBeUndefined();
});
it("skips approved comments and the summary a failed attempt already left in the pending review", () => {
  // The first attempt's createReview landed with the summary and both line
  // comments; its file thread failed.
  const plan = build({
    pullRequest,
    findings: [
      line("a", "Keep a", 4),
      line("b", "Keep b", 9),
      {
        id: "c",
        decision: "post",
        edited: false,
        comment: { body: "File note", target: { kind: "file", path: "g" } },
      },
    ],
    existingPendingReview: {
      ...existingPendingReview,
      commentCount: 2,
      body: "Summary",
      comments: [
        draft("f", "Keep a\r\n", { line: 4 }),
        draft("f", "Keep b", { line: 9 }),
      ],
    },
    review: { event: "COMMENT", body: "Summary" },
  });
  expect(plan.createReview).toBeUndefined();
  expect(plan.addThreads?.map((t) => t.variables.input)).toEqual([
    {
      pullRequestReviewId: "pending",
      path: "g",
      body: "File note",
      subjectType: "FILE",
    },
  ]);
  expect(plan.submit?.variables.input).toEqual({
    pullRequestReviewId: "pending",
    event: "COMMENT",
    body: "Summary",
  });
});
it("matches a draft only to the comment at its own anchor, and each draft once", () => {
  const added = (
    findings: PrReviewResultFinding[],
    comments: ReturnType<typeof draft>[],
  ) =>
    build({
      pullRequest,
      findings,
      existingPendingReview: {
        ...existingPendingReview,
        commentCount: comments.length,
        body: "",
        comments,
      },
      review: { event: "COMMENT", body: "" },
    }).addThreads?.map((t) => t.variables.input) ?? [];
  // Same words on another line or the other side, a reworded comment, and a
  // file-level draft are different comments.
  expect(
    added(
      [
        line("a", "Check this", 40),
        line("b", "Keep a, revised", 4),
        line("c", "Note", 7, "g"),
        line("d", "Removed too early", 9),
      ],
      [
        draft("f", "Check this", { line: 4 }),
        draft("f", "Keep a", { line: 4 }),
        draft("g", "Note", { subjectType: "FILE" }),
        draft("f", "Removed too early", { line: 9, side: "LEFT" }),
      ],
    ),
  ).toEqual([
    expect.objectContaining({ body: "Check this", line: 40 }),
    expect.objectContaining({ body: "Keep a, revised", line: 4 }),
    expect.objectContaining({ body: "Note", path: "g", line: 7 }),
    expect.objectContaining({ body: "Removed too early", line: 9 }),
  ]);
  // Leading indentation is Markdown: an indented code block is not prose.
  expect(
    added([line("a", "code()", 6)], [draft("f", "    code()", { line: 6 })]),
  ).toEqual([expect.objectContaining({ body: "code()", line: 6 })]);
  // An unchanged line both sides number alike is one line.
  expect(
    added(
      [line("a", "Context", 5)],
      [draft("f", "Context", { line: 5, side: "BOTH" })],
    ),
  ).toEqual([]);
  // A draft whose side GitHub's hunk does not give holds no line comment:
  // posting again beats silently dropping a comment.
  expect(
    added(
      [line("a", "Unknown", 5)],
      [draft("f", "Unknown", { line: 5, side: null })],
    ),
  ).toEqual([expect.objectContaining({ body: "Unknown", line: 5 })]);
  // Two identical approved comments and one draft: one is still added.
  expect(
    added(
      [line("a", "Same", 4), line("b", "Same", 4)],
      [draft("f", "Same", { line: 4 })],
    ),
  ).toEqual([expect.objectContaining({ body: "Same", line: 4 })]);
  // A range matches on both ends.
  expect(
    added(
      [
        {
          ...line("a", "Range", 6),
          comment: {
            body: "Range",
            target: {
              kind: "line",
              path: "f",
              line: 6,
              side: "RIGHT",
              startLine: 3,
            },
          },
        },
      ],
      [draft("f", "Range", { line: 6, startLine: 3 })],
    ),
  ).toEqual([]);
});
it("names the reviewed GitHub host for every call", () => {
  const enterprise = {
    ...pullRequest,
    url: "https://ghe.corp/example/widgets/pull/7",
  };
  const plan = build({
    pullRequest: enterprise,
    findings,
    review: { event: "COMMENT", body: "" },
  });
  expect(plan.hostname).toBe("ghe.corp");
  expect(
    build({ pullRequest, findings, review: { event: "COMMENT", body: "" } })
      .hostname,
  ).toBe("github.com");
});
