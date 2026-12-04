import { reviewTarget } from "./target.ts";
import { z } from "zod";
import { runGh, type GhRunner } from "../pullRequests/github.ts";
import type { ExistingPendingReview } from "./contracts.ts";
const response = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        headRefOid: z.string(),
        reviews: z.object({
          nodes: z.array(
            z.object({
              viewerDidAuthor: z.boolean(),
              id: z.string(),
              databaseId: z.coerce.number().int().positive().nullable(),
              url: z.string(),
              comments: z.object({ totalCount: z.number() }),
            }),
          ),
        }),
      }),
    }),
  }),
});
export async function readReviewContext(
  target: { repository: string; number: number; url?: string },
  signal?: AbortSignal,
  run: GhRunner = runGh,
): Promise<{
  currentHeadSha: string;
  existingPendingReview: ExistingPendingReview | null;
}> {
  const { hostname, repository, number } = reviewTarget(target);
  const [owner, name] = repository.split("/");
  const query =
    "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid reviews(states:[PENDING],last:10){nodes{viewerDidAuthor id databaseId:fullDatabaseId url comments(first:1){totalCount}}}}}}";
  const r = await run(
    ["api", "--hostname", hostname, "graphql", "--input", "-"],
    JSON.stringify({ query, variables: { owner, name, number } }),
    signal,
  );
  if (r.code !== 0) throw new Error("Could not read the pending GitHub review");
  const pr = response.parse(JSON.parse(r.stdout)).data.repository.pullRequest;
  const pending = pr.reviews.nodes.find((n) => n.viewerDidAuthor);
  return {
    currentHeadSha: pr.headRefOid,
    existingPendingReview: pending?.databaseId
      ? {
          id: pending.databaseId,
          nodeId: pending.id,
          url: pending.url,
          commentCount: pending.comments.totalCount,
        }
      : null,
  };
}
