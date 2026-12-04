import { expect, it, vi } from "vitest";
import { readReviewContext } from "../../../src/server/prReview/pending-review.ts";
it("offers only the signed-in user’s pending review and reads its 64-bit database ID", async () => {
  const row = {
    id: "review",
    databaseId: "3000000000",
    url: "https://github.com/example/widgets/pull/7",
    comments: { totalCount: 4 },
  };
  const run = vi.fn(async () => ({
    code: 0,
    stderr: "",
    stdout: JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            headRefOid: "abcdef123",
            reviews: {
              nodes: [
                { ...row, viewerDidAuthor: false, id: "other" },
                { ...row, viewerDidAuthor: true },
              ],
            },
          },
        },
      },
    }),
  }));
  expect(
    await readReviewContext(
      { repository: "example/widgets", number: 7 },
      undefined,
      run,
    ),
  ).toEqual({
    currentHeadSha: "abcdef123",
    existingPendingReview: {
      id: 3000000000,
      nodeId: "review",
      url: row.url,
      commentCount: 4,
    },
  });
  expect(run).toHaveBeenCalledWith(
    ["api", "--hostname", "github.com", "graphql", "--input", "-"],
    expect.stringContaining("fullDatabaseId"),
    undefined,
  );
});
