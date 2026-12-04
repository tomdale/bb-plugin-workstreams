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
import { buildPrReviewGithubPlan, githubReviewBody } from "./github-builder.ts";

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
export function buildPrReviewToolResult(
  s: PrReviewSession,
  response: PrReviewResponse | "dismissed" | "cancelled",
): PrReviewToolResult {
  const outcome = typeof response === "string" ? response : response.outcome;
  const result: PrReviewToolResult = {
    kind: "pull-request-review",
    session: s.session,
    pullRequest: s.pullRequest,
    outcome,
    findings: [],
    instruction: {
      submit:
        "Verify the PR head still matches commitId before posting. Execute only the provided operations: createReview, then addThreads in order, then submit. Replace $createReview.node_id in pullRequestReviewId with the node_id returned by createReview. If any call fails, stop and reopen this session with submissionError describing which calls succeeded. Track the PR with bb workstreams pr track <url> --role review.",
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
    result.review = {
      ...response.review,
      body: githubReviewBody(response.review.body, result.findings),
      commitId: s.pullRequest.headSha,
    };
    if (s.existingPendingReview && !s.existingPendingReview.nodeId)
      result.instruction = `Look up the node ID of pending review ${s.existingPendingReview.id} and replace $pendingReview.node_id before executing any operation. Do not create a second review. ${result.instruction}`;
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
) {
  const result = buildPrReviewToolResult(s, response);
  return {
    title:
      response.outcome === "submit"
        ? "Approved review"
        : "Requested discussion",
    detail: buildPrReviewInteractionTitle(s.pullRequest, s.findings.length),
    payload: prReviewResultRecord(result, s),
  };
}
