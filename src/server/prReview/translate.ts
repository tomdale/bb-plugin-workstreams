import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  PrReviewSession,
  PrReviewPayload,
  PrReviewTarget,
  PrReviewResponse,
  PrReviewToolResult,
  PrReviewResultFinding,
} from "./contracts.ts";
import { prReviewResultRecord } from "./history.ts";
import {
  buildPrReviewGithubPlan,
  submittedReviewBody,
} from "./github-builder.ts";
import { isPendingSnapshotComplete } from "./pending-snapshot.ts";
import { reviewTarget } from "./target.ts";

export function buildPrReviewPayload({
  session,
  pullRequest,
  findings,
}: PrReviewSession): PrReviewPayload {
  return {
    kind: "pull-request-review",
    session,
    pullRequest,
    findingCount: findings.length,
  };
}
export function buildPrReviewInteractionTitle(
  pr: PrReviewTarget,
  _findingCount: number,
) {
  return `Review comments for ${pr.repository}#${pr.number}`;
}
/** How the agent runs the approved GitHub plan. */
function submitInstruction(
  s: PrReviewSession,
  approval: string,
  watchByDefault: boolean,
  event?: string,
) {
  const { hostname } = reviewTarget(s.pullRequest);
  const watchAfterPost = watchByDefault && event !== "PENDING";
  const watchInstruction = !watchAfterPost
    ? "Track the PR with bb workstreams pr track <url> --role review."
    : event === "APPROVE"
      ? "Track the PR with bb workstreams pr track <url> --role review, and monitor it with WatchPullRequest on re_review_needed only with archiveOnClose: true and archiveOnTimeout: true (skip state_changed so merging, closing, or timing out archives this thread instead of waking it) so it wakes on follow-up commits, author replies, or dismissed approvals (re-arming while open)."
      : "Track the PR with bb workstreams pr track <url> --role review, and monitor it with WatchPullRequest on re_review_needed and state_changed so this thread wakes on follow-up commits, author replies, or state changes (re-arming while open).";
  return [
    `Right before posting, run bb workstreams pr review-check ${s.session} --approval ${approval}. It confirms this is the user's current approval, the PR head is still commitId, and the user's pending review is as the card showed it; if it fails, post nothing and do what its output says.`,
    `Run every GitHub call with gh api --hostname ${hostname}.`,
    "Execute only the provided operations: createReview, then addThreads in order, then submit. Replace $createReview.node_id in pullRequestReviewId with the node_id returned by createReview.",
    "A call fails when GitHub returns an error or an addPullRequestReviewThread response with a null thread. If any call fails, stop, leave the pending review in place, and reopen this session with submissionError describing which calls succeeded; the reopened card skips comments already in the pending review.",
    watchInstruction,
  ].join(" ");
}

export function buildPrReviewToolResult(
  s: PrReviewSession,
  response: PrReviewResponse | "dismissed" | "cancelled",
  watchByDefault = true,
): PrReviewToolResult {
  const outcome = typeof response === "string" ? response : response.outcome;
  const event =
    typeof response === "string" ? undefined : response.review?.event;
  const approval = randomBytes(6).toString("hex");
  const result: PrReviewToolResult = {
    kind: "pull-request-review",
    session: s.session,
    pullRequest: s.pullRequest,
    outcome,
    findings: [],
    instruction: {
      submit: submitInstruction(s, approval, watchByDefault, event),
      discuss:
        "Do not post. Address the Discuss notes in each finding’s reply and request approval again with this session and only the revised findings.",
      dismissed:
        "The user dismissed the review card without submitting. Do not post. The card remains open for a later answer, which will reach you as their next message.",
      cancelled: "The review was cancelled without approval. Do not post.",
    }[outcome],
  };
  if (typeof response === "string") return result;
  if (response.session !== s.session)
    throw new Error("Review session mismatch");
  const ids = new Set<string>();
  result.findings = response.findings.map((r): PrReviewResultFinding => {
    const f = s.findings.find((f) => f.id === r.id);
    if (!f || ids.has(r.id)) throw new Error("Unknown or duplicate finding");
    ids.add(r.id);
    if (outcome === "submit" && r.decision === "discuss")
      throw new Error("Resolve Discuss notes before submitting");
    const comment = r.comment ?? s.decisions[r.id]?.comment ?? f.comment;
    const edited = !isDeepStrictEqual(comment, f.comment);
    return {
      ...r,
      edited,
      comment,
      ...(edited ? { original: f.comment } : {}),
    };
  });
  if (outcome === "submit") {
    if (!response.review || ids.size !== s.findings.length)
      throw new Error(
        "Confirm the review and decide every finding before submitting",
      );
    const pending = s.existingPendingReview;
    result.review = {
      ...response.review,
      body: submittedReviewBody(response.review.body, result.findings, pending),
      commitId: s.pullRequest.headSha,
    };
    // The card refuses to submit into a pending review it could not read in
    // full; this keeps an answer that bypassed it from posting.
    if (pending && !isPendingSnapshotComplete(pending)) {
      const { review: _, ...withoutReview } = result;
      return {
        ...withoutReview,
        outcome: "cancelled",
        instruction:
          "Do not post. The card could not read the user's whole pending review on GitHub, so it was not approved. Ask the user to submit or discard it on GitHub, then request approval again with this session.",
      };
    }
    if (pending && !pending.nodeId)
      result.instruction = `Look up the node ID of pending review ${pending.id} and replace $pendingReview.node_id before executing any operation. Do not create a second review. ${result.instruction}`;
    result.approval = approval;
    result.github = buildPrReviewGithubPlan({
      pullRequest: s.pullRequest,
      review: response.review,
      findings: result.findings,
      existingPendingReview: s.existingPendingReview,
    });
  }
  return result;
}
export function describePrReviewSubmission(
  s: PrReviewSession,
  response: PrReviewResponse,
  watchByDefault = true,
) {
  const result = buildPrReviewToolResult(s, response, watchByDefault);
  return {
    title:
      result.outcome === "submit"
        ? "Approved review"
        : result.outcome === "discuss"
          ? "Requested discussion"
          : "Review not approved",
    detail: buildPrReviewInteractionTitle(s.pullRequest, s.findings.length),
    payload: prReviewResultRecord(result, s),
  };
}
