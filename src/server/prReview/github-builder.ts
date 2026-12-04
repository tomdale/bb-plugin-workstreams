import { reviewTarget } from "./target.ts";
import type {
  ExistingPendingReview,
  PrReviewCommentTarget,
  PrReviewGithubPlan,
  PrReviewResponse,
  PrReviewResultFinding,
  PrReviewTarget,
} from "./contracts.ts";

export const CREATED_REVIEW_NODE_ID = "$createReview.node_id";
const addThread =
  "mutation($input: AddPullRequestReviewThreadInput!) { addPullRequestReviewThread(input: $input) { thread { id } } }";
const submitReview =
  "mutation($input: SubmitPullRequestReviewInput!) { submitPullRequestReview(input: $input) { pullRequestReview { id } } }";
const updateReview =
  "mutation($input: UpdatePullRequestReviewInput!) { updatePullRequestReview(input: $input) { pullRequestReview { id } } }";

export function githubReviewBody(
  summary: string,
  findings: PrReviewResultFinding[],
) {
  return [
    summary,
    ...findings.flatMap(({ decision, comment }) =>
      decision === "post" && comment?.target.kind === "review_body"
        ? [comment.body]
        : [],
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function lineRange(target: Extract<PrReviewCommentTarget, { kind: "line" }>) {
  const { line, side, startLine, startSide = side } = target;
  if (startLine === undefined || line === startLine) return { line, side };
  return startLine < line
    ? { line, side, startLine, startSide }
    : { line: startLine, side: startSide, startLine: line, startSide: side };
}

export function buildPrReviewGithubPlan({
  pullRequest,
  review,
  findings,
  existingPendingReview,
}: {
  pullRequest: PrReviewTarget;
  review: NonNullable<PrReviewResponse["review"]>;
  findings: PrReviewResultFinding[];
  existingPendingReview?: ExistingPendingReview | null;
}): PrReviewGithubPlan {
  reviewTarget(pullRequest);
  const pendingId = existingPendingReview
    ? existingPendingReview.nodeId || "$pendingReview.node_id"
    : null;
  const inline: Record<string, unknown>[] = [];
  const threads: NonNullable<PrReviewGithubPlan["addThreads"]> = [];
  for (const { decision, comment } of findings) {
    if (decision !== "post" || !comment) continue;
    const { target, body } = comment;
    if (target.kind === "review_body") continue;
    if (!pendingId && target.kind === "line") {
      const { line, side, startLine, startSide } = lineRange(target);
      inline.push({
        body,
        path: target.path,
        line,
        side,
        ...(startLine !== undefined
          ? { start_line: startLine, start_side: startSide }
          : {}),
      });
      continue;
    }
    threads.push({
      query: addThread,
      variables: {
        input: {
          pullRequestReviewId: pendingId ?? CREATED_REVIEW_NODE_ID,
          path: target.path,
          body,
          ...(target.kind === "file"
            ? { subjectType: "FILE" }
            : lineRange(target)),
        },
      },
    });
  }
  const body = githubReviewBody(review.body, findings);
  const plan: PrReviewGithubPlan = {};
  if (!pendingId)
    plan.createReview = {
      method: "POST",
      endpoint: `/repos/${pullRequest.repository}/pulls/${pullRequest.number}/reviews`,
      body: {
        commit_id: pullRequest.headSha,
        body,
        comments: inline,
        ...(!threads.length && review.event !== "PENDING"
          ? { event: review.event }
          : {}),
      },
    };
  if (threads.length) plan.addThreads = threads;
  if (review.event !== "PENDING" && (pendingId || threads.length))
    plan.submit = {
      query: submitReview,
      variables: {
        input: {
          pullRequestReviewId: pendingId ?? CREATED_REVIEW_NODE_ID,
          event: review.event,
          body,
        },
      },
    };
  else if (review.event === "PENDING" && pendingId && body)
    plan.addThreads = [
      ...threads,
      {
        query: updateReview,
        variables: { input: { pullRequestReviewId: pendingId, body } },
      },
    ];
  return plan;
}
