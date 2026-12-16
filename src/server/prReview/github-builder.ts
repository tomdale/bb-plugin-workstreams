import { normalizedRange } from "../../domain/prReviewAnchor.ts";
import { reviewTarget } from "./target.ts";
import type {
  ExistingPendingReview,
  PrReviewGithubPlan,
  PrReviewResponse,
  PrReviewResultFinding,
  PrReviewTarget,
} from "./contracts.ts";
import { matchPendingDrafts, pendingReviewBody } from "./pending-snapshot.ts";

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

/** The review text GitHub ends with: the joined pending review's summary is kept. */
export function submittedReviewBody(
  summary: string,
  findings: PrReviewResultFinding[],
  existingPendingReview: ExistingPendingReview | null | undefined,
) {
  const body = githubReviewBody(summary, findings);
  return existingPendingReview
    ? pendingReviewBody(existingPendingReview, body)
    : body;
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
  const { hostname } = reviewTarget(pullRequest);
  const pendingId = existingPendingReview
    ? existingPendingReview.nodeId || "$pendingReview.node_id"
    : null;
  const posted = findings.map(({ decision, comment }) =>
    decision === "post" && comment && comment.target.kind !== "review_body"
      ? comment
      : null,
  );
  const landed = matchPendingDrafts(existingPendingReview, posted);
  const inline: Record<string, unknown>[] = [];
  const threads: NonNullable<PrReviewGithubPlan["addThreads"]> = [];
  posted.forEach((comment, i) => {
    if (!comment || landed[i] !== null) return;
    const { target, body } = comment;
    if (target.kind === "review_body") return;
    if (!pendingId && target.kind === "line") {
      const { line, side, startLine, startSide } = normalizedRange(target);
      inline.push({
        body,
        path: target.path,
        line,
        side,
        ...(startLine !== undefined
          ? { start_line: startLine, start_side: startSide }
          : {}),
      });
      return;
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
            : normalizedRange(target)),
        },
      },
    });
  });
  const body = submittedReviewBody(
    review.body,
    findings,
    existingPendingReview,
  );
  const plan: PrReviewGithubPlan = { hostname };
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
  else if (
    review.event === "PENDING" &&
    pendingId &&
    body &&
    body !== existingPendingReview?.body
  )
    plan.addThreads = [
      ...threads,
      {
        query: updateReview,
        variables: { input: { pullRequestReviewId: pendingId, body } },
      },
    ];
  return plan;
}
