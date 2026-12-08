import { reviewTarget } from "./target.ts";
import { z } from "zod";
import { ghMayContact, runGh, type GhRunner } from "../pullRequests/github.ts";
import {
  MAX_PENDING_REVIEW_COMMENTS,
  type ExistingPendingReview,
  type PendingReviewDraft,
} from "./contracts.ts";
import type { SubmittedReview } from "./pending-snapshot.ts";

const viewer = z.object({
  data: z.object({ viewer: z.object({ id: z.string(), login: z.string() }) }),
});

// Every field the plan relies on is required, so a query that stops selecting
// one fails the read instead of looking like an empty pending review.
const response = z.object({
  data: z.object({
    viewer: z.object({ id: z.string() }),
    repository: z.object({
      pullRequest: z.object({
        headRefOid: z.string(),
        pending: z.object({
          nodes: z.array(
            z.object({
              id: z.string(),
              databaseId: z.coerce.number().int().positive().nullable(),
              url: z.string(),
              body: z.string(),
              comments: z.object({
                totalCount: z.number().int().nonnegative(),
                nodes: z.array(
                  z.object({
                    id: z.string(),
                    path: z.string(),
                    body: z.string(),
                    subjectType: z.enum(["LINE", "FILE"]).nullable(),
                    line: z.number().int().positive().nullable(),
                    startLine: z.number().int().positive().nullable(),
                    diffHunk: z.string(),
                  }),
                ),
              }),
            }),
          ),
        }),
        submitted: z.object({
          nodes: z.array(
            z.object({
              id: z.string(),
              state: z.string().optional(),
              submittedAt: z.string(),
              url: z.string(),
              commit: z.object({ oid: z.string() }).nullable().optional(),
            }),
          ),
        }),
      }),
    }),
  }),
});

// GitHub's per-reviewer latestReviews can omit a submitted review, so the
// reviewer's own reviews are read by author.
const QUERY = `query($owner:String!,$name:String!,$number:Int!,$login:String!){viewer{id} repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid pending:reviews(author:$login,states:[PENDING],first:1){nodes{id databaseId:fullDatabaseId url body comments(first:${MAX_PENDING_REVIEW_COMMENTS}){totalCount nodes{id path body subjectType line startLine diffHunk}}}} submitted:reviews(author:$login,states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED],last:1){nodes{id state submittedAt url commit{oid}}}}}}`;

/**
 * The diff side of a draft's end line, from the hunk GitHub returns with it,
 * which ends at that line. A removed line is LEFT and an added one RIGHT. On
 * an unchanged line the side is whichever numbering `line` belongs to, BOTH
 * when both sides number it alike. Null when the hunk does not say.
 */
export function hunkSide(
  diffHunk: string,
  line: number | null,
): PendingReviewDraft["side"] {
  const [header, ...rows] = diffHunk.replace(/\n+$/, "").split("\n");
  const start = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(header ?? "");
  if (!start || !rows.length || line === null) return null;
  let left = Number(start[1]);
  let right = Number(start[2]);
  let last = { kind: " ", left, right };
  for (const row of rows) {
    const kind = row[0] ?? " ";
    if (kind === "\\") continue;
    last = { kind, left, right };
    if (kind !== "+") left += 1;
    if (kind !== "-") right += 1;
  }
  if (last.kind === "-") return "LEFT";
  if (last.kind === "+") return "RIGHT";
  if (last.left === last.right) return line === last.left ? "BOTH" : null;
  return line === last.left ? "LEFT" : line === last.right ? "RIGHT" : null;
}

/**
 * Reads the PR's head, the signed-in reviewer's pending review (which the card
 * joins on submit, so its summary and drafts come along), and their latest
 * submitted review, which tells a retry whether a failed attempt published.
 */
export async function readReviewContext(
  target: { repository: string; number: number; url?: string },
  signal?: AbortSignal,
  run: GhRunner = runGh,
): Promise<{
  currentHeadSha: string;
  existingPendingReview: ExistingPendingReview | null;
  latestSubmittedReview: SubmittedReview | null;
  reviewer: { id: string; login: string };
}> {
  const { hostname, repository, number } = reviewTarget(target);
  if (!(await ghMayContact(run, hostname, signal)))
    throw new Error(`gh is not signed in to ${hostname} on this machine`);
  const graphql = async (body: object) => {
    const r = await run(
      ["api", "--hostname", hostname, "graphql", "--input", "-"],
      JSON.stringify(body),
      signal,
    );
    if (r.code !== 0)
      throw new Error("Could not read the pending GitHub review");
    return JSON.parse(r.stdout) as unknown;
  };
  const reviewer = viewer.parse(
    await graphql({ query: "query{viewer{id login}}" }),
  ).data.viewer;
  const { login } = reviewer;
  const [owner, name] = repository.split("/");
  const { data } = response.parse(
    await graphql({ query: QUERY, variables: { owner, name, number, login } }),
  );
  // The author filter picks whose reviews are read, not whose login reads
  // them; a gh account switch between the two calls must not mislabel them.
  if (data.viewer.id !== reviewer.id)
    throw new Error("The gh account changed while reading GitHub");
  const pr = data.repository.pullRequest;
  const pending = pr.pending.nodes[0];
  const latest = pr.submitted.nodes.at(-1);
  return {
    currentHeadSha: pr.headRefOid,
    existingPendingReview: pending?.databaseId
      ? {
          id: pending.databaseId,
          nodeId: pending.id,
          url: pending.url,
          commentCount: pending.comments.totalCount,
          body: pending.body,
          comments: pending.comments.nodes.map(({ diffHunk, ...draft }) => ({
            ...draft,
            side:
              draft.subjectType === "FILE"
                ? null
                : hunkSide(diffHunk, draft.line),
          })),
        }
      : null,
    reviewer: { id: reviewer.id, login: reviewer.login },
    latestSubmittedReview: latest
      ? {
          id: latest.id,
          submittedAt: latest.submittedAt,
          url: latest.url,
          ...(latest.state ? { state: latest.state } : {}),
          ...(latest.commit !== undefined
            ? { commitOid: latest.commit?.oid ?? null }
            : {}),
        }
      : null,
  };
}
