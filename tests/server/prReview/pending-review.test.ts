import { expect, it, vi } from "vitest";
import {
  hunkSide,
  readReviewContext,
} from "../../../src/server/prReview/pending-review.ts";

const ok = (data: unknown) => ({
  code: 0,
  stderr: "",
  stdout: JSON.stringify({ data }),
});
/** A gh fake that answers the viewer query and then the pull request query. */
const github = (
  pending: Record<string, unknown>[],
  submitted: Record<string, unknown>[] = [],
  readerId = "U_reviewer",
) =>
  vi.fn(async (args: readonly string[], stdin?: string) => {
    if (args[0] === "auth") return { code: 0, stdout: "", stderr: "" };
    const { query } = JSON.parse(stdin!) as { query: string };
    if (query === "query{viewer{id login}}")
      return ok({ viewer: { id: "U_reviewer", login: "reviewer" } });
    return ok({
      viewer: { id: readerId },
      repository: {
        pullRequest: {
          headRefOid: "abcdef123",
          pending: { nodes: pending },
          submitted: { nodes: submitted },
        },
      },
    });
  });
const review = {
  id: "review",
  databaseId: "3000000000",
  url: "https://github.com/example/widgets/pull/7#pullrequestreview-3",
  body: "My draft notes",
  comments: {
    totalCount: 3,
    nodes: [
      {
        id: "c1",
        path: "src/a.ts",
        body: "First",
        subjectType: "LINE",
        line: 4,
        startLine: 2,
        diffHunk: "@@ -1,3 +1,4 @@\n a\n+b\n+c\n",
      },
      {
        id: "c2",
        path: "src/a.ts",
        body: "Removed",
        subjectType: "LINE",
        line: 9,
        startLine: null,
        diffHunk: "@@ -8,2 +8,1 @@\n x\n-y",
      },
      {
        id: "c3",
        path: "src/b.ts",
        body: "Second",
        subjectType: "FILE",
        line: null,
        startLine: null,
        diffHunk: "",
      },
    ],
  },
};
const target = { repository: "example/widgets", number: 7 };

it("reads the signed-in user's pending review with its summary, drafts and 64-bit database ID", async () => {
  const run = github(
    [review],
    [
      {
        id: "PRR_mine",
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-12-04T12:00:00Z",
        url: "u1",
        commit: { oid: "abc0001" },
      },
    ],
  );
  expect(await readReviewContext(target, undefined, run)).toEqual({
    currentHeadSha: "abcdef123",
    existingPendingReview: {
      id: 3000000000,
      nodeId: "review",
      url: review.url,
      commentCount: 3,
      body: "My draft notes",
      comments: [
        {
          id: "c1",
          path: "src/a.ts",
          body: "First",
          subjectType: "LINE",
          line: 4,
          startLine: 2,
          side: "RIGHT",
        },
        {
          id: "c2",
          path: "src/a.ts",
          body: "Removed",
          subjectType: "LINE",
          line: 9,
          startLine: null,
          side: "LEFT",
        },
        {
          id: "c3",
          path: "src/b.ts",
          body: "Second",
          subjectType: "FILE",
          line: null,
          startLine: null,
          side: null,
        },
      ],
    },
    latestSubmittedReview: {
      id: "PRR_mine",
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-04T12:00:00Z",
      url: "u1",
      commitOid: "abc0001",
    },
    reviewer: { id: "U_reviewer", login: "reviewer" },
  });
  const calls = run.mock.calls as unknown as [string[], string][];
  expect(calls.map(([args]) => args)).toEqual([
    ["api", "--hostname", "github.com", "graphql", "--input", "-"],
    ["api", "--hostname", "github.com", "graphql", "--input", "-"],
  ]);
  const { query, variables } = JSON.parse(calls[1]![1]) as {
    query: string;
    variables: Record<string, unknown>;
  };
  expect(variables).toMatchObject({ login: "reviewer", number: 7 });
  for (const field of [
    "viewer{id} repository(",
    "pending:reviews(author:$login,states:[PENDING],first:1)",
    "fullDatabaseId url body comments(first:100){totalCount nodes{id path body subjectType line startLine diffHunk}}",
    // By author, not latestReviews, which can omit a submitted review.
    "submitted:reviews(author:$login,states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED],last:1){nodes{id state submittedAt url commit{oid}}}",
  ])
    expect(query).toContain(field);
});

it("fails a read whose gh account changed between its two calls", async () => {
  await expect(
    readReviewContext(target, undefined, github([], [], "U_other")),
  ).rejects.toThrow("The gh account changed");
});

it("reports no submitted review when the user has none", async () => {
  expect(await readReviewContext(target, undefined, github([]))).toMatchObject({
    existingPendingReview: null,
    latestSubmittedReview: null,
  });
});

it("fails a read that lacks the pending review's summary or drafts instead of reporting them empty", async () => {
  const { body: _, ...withoutBody } = review;
  await expect(
    readReviewContext(target, undefined, github([withoutBody])),
  ).rejects.toThrow();
});

it("names the side of a draft's line from its hunk", () => {
  expect(hunkSide("@@ -1,2 +1,3 @@\n a\n+b", 2)).toBe("RIGHT");
  expect(hunkSide("@@ -8,2 +8,1 @@\n x\n-y", 9)).toBe("LEFT");
  // An unchanged line numbered alike on both sides: either side names it.
  expect(hunkSide("@@ -4,2 +4,2 @@\n a\n b", 5)).toBe("BOTH");
  // A hunk that does not end at the draft's line, or none: unknown.
  expect(hunkSide("@@ -4,2 +4,2 @@\n a\n b", 9)).toBeNull();
  expect(hunkSide("not a hunk", 5)).toBeNull();
  // After an insertion, unchanged LEFT 9 is RIGHT 10.
  const shifted = "@@ -8,2 +8,3 @@\n a\n+new\n b";
  expect(hunkSide(shifted, 10)).toBe("RIGHT");
  expect(hunkSide(shifted, 9)).toBe("LEFT");
  expect(hunkSide("", 3)).toBeNull();
});

it("contacts a host other than github.com only after gh reports a login for it", async () => {
  const signedOut = vi.fn(async (_args: readonly string[]) => ({
    code: 1,
    stdout: "",
    stderr: "not logged in",
  }));
  await expect(
    readReviewContext(
      { ...target, url: "https://evil.example/example/widgets/pull/7" },
      undefined,
      signedOut,
    ),
  ).rejects.toThrow("gh is not signed in to evil.example");
  expect(signedOut.mock.calls.map(([args]) => args)).toEqual([
    ["auth", "status", "--hostname", "evil.example"],
  ]);

  const signedIn = github([]);
  await readReviewContext(
    { ...target, url: "https://ghe.corp/example/widgets/pull/7" },
    undefined,
    signedIn,
  );
  expect(signedIn.mock.calls.map(([args]) => args)).toEqual([
    ["auth", "status", "--hostname", "ghe.corp"],
    ["api", "--hostname", "ghe.corp", "graphql", "--input", "-"],
    ["api", "--hostname", "ghe.corp", "graphql", "--input", "-"],
  ]);
});
