import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  deliveredCardHeader,
  markdownFence,
} from "../../domain/deliveredCard.ts";
import type {
  PrReviewCommentTarget,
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
      : "Track the PR with bb workstreams pr track <url> --role review, and arm WatchPullRequest on re_review_needed and state_changed so this thread reacts quickly when the author pushes fixes, replies to threads, or asks follow-up questions (re-arming while open).";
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

function formatCommentTarget(target: PrReviewCommentTarget): string {
  if (target.kind === "review_body") return "review body";
  if (target.kind === "file") return `${target.path} (file)`;
  const range = target.startLine
    ? `${target.startLine}-${target.line}`
    : `${target.line}`;
  const side = target.side ? ` ${target.side}` : "";
  return `${target.path}:${range}${side}`;
}

/**
 * Compact agent-facing Markdown summary of a `RequestPullRequestReviewApproval`
 * decision. Unedited and skipped finding bodies are omitted, and the full
 * GitHub API plan is exported on demand via `bb workstreams pr review-check --plan`
 * so comment text is neither duplicated into context nor re-emitted as output tokens.
 */
export function formatDeliveredPrReviewMessage(
  id: string,
  session: PrReviewSession,
  result: PrReviewToolResult,
  watchByDefault = true,
): string {
  const lines: string[] = [
    deliveredCardHeader("RequestPullRequestReviewApproval", id),
    "",
  ];
  const pr = result.pullRequest;
  const prRef = `${pr.repository}#${pr.number}`;
  const { hostname } = reviewTarget(pr);
  const prUrl =
    pr.url ?? `https://${hostname}/${pr.repository}/pull/${pr.number}`;

  if (result.outcome === "dismissed" || result.outcome === "cancelled") {
    lines.push(
      `Outcome: ${result.outcome} on ${prRef} (session \`${result.session}\`) — do not post.`,
    );
    lines.push(result.instruction);
    return lines.join("\n");
  }

  const storedById = new Map(session.findings.map((f) => [f.id, f]));

  if (result.outcome === "discuss") {
    lines.push(
      `Outcome: discuss on ${prRef} (session \`${result.session}\`) — do not post yet.`,
    );
    const postCount = result.findings.filter(
      (f) => f.decision === "post",
    ).length;
    const skipCount = result.findings.filter(
      (f) => f.decision === "skip",
    ).length;
    const decidedParts: string[] = [];
    if (postCount > 0) decidedParts.push(`${postCount} post`);
    if (skipCount > 0) decidedParts.push(`${skipCount} skip`);
    if (decidedParts.length > 0) {
      lines.push(`Decided so far: ${decidedParts.join(", ")}.`);
    }
    const discussed = result.findings.filter((f) => f.decision === "discuss");
    if (discussed.length > 0) {
      lines.push("");
      lines.push("Discuss notes:");
      for (const entry of discussed) {
        const note = entry.feedback?.trim() || "(no note provided)";
        if (note.includes("\n")) {
          lines.push(`- \`${entry.id}\`:`);
          for (const noteLine of note.split("\n")) {
            lines.push(`  ${noteLine}`);
          }
        } else {
          lines.push(`- \`${entry.id}\`: ${note}`);
        }
      }
    }
    const edited = result.findings.filter((f) => f.edited && f.comment);
    if (edited.length > 0) {
      lines.push("");
      lines.push("Inline comment edits saved in card:");
      for (const entry of edited) {
        const orig = storedById.get(entry.id)?.comment;
        const targetNote =
          orig && !isDeepStrictEqual(entry.comment!.target, orig.target)
            ? ` [${formatCommentTarget(entry.comment!.target)}]`
            : "";
        lines.push(`- \`${entry.id}\`${targetNote}:`);
        lines.push(markdownFence(entry.comment!.body, "markdown"));
      }
    }
    lines.push("");
    lines.push(
      `Investigate each Discuss note, answer in that finding's \`reply\` field (or set \`withdrawn: true\` if disproved), and call \`RequestPullRequestReviewApproval\` again with \`session: "${result.session}"\` and only the changed findings.`,
    );
    return lines.join("\n");
  }

  // outcome === "submit"
  const event = result.review?.event ?? "COMMENT";
  const commitId = result.review?.commitId ?? pr.headSha;
  lines.push(`Outcome: submit (\`${event}\`) on ${prRef} @ \`${commitId}\``);
  lines.push(
    `Session: \`${result.session}\`${result.approval ? ` · Approval: \`${result.approval}\`` : ""}`,
  );

  const finalBody = result.review?.body ?? "";
  const unchangedBody = submittedReviewBody(
    session.summary,
    result.findings,
    session.existingPendingReview,
  );
  if (finalBody === unchangedBody) {
    const mergedNote = session.existingPendingReview?.body
      ? " (merged with existing pending review)"
      : "";
    lines.push(`Summary: ${finalBody ? `unchanged${mergedNote}` : "empty"}`);
  } else {
    lines.push("Summary (edited):");
    lines.push(markdownFence(finalBody, "markdown"));
  }

  if (result.findings.length === 0) {
    lines.push("Findings: none");
  } else {
    const uneditedPost = result.findings.filter(
      (f) => f.decision === "post" && !f.edited,
    );
    const editedPost = result.findings.filter(
      (f) => f.decision === "post" && f.edited && f.comment,
    );
    const skipped = result.findings.filter((f) => f.decision === "skip");
    if (uneditedPost.length > 0) {
      lines.push(
        `Post (unchanged): ${uneditedPost.map((f) => `\`${f.id}\``).join(", ")}`,
      );
    }
    if (editedPost.length > 0) {
      lines.push("Post (edited):");
      for (const entry of editedPost) {
        const orig = storedById.get(entry.id)?.comment;
        const targetNote =
          orig && !isDeepStrictEqual(entry.comment!.target, orig.target)
            ? ` [${formatCommentTarget(entry.comment!.target)}]`
            : "";
        lines.push(`- \`${entry.id}\`${targetNote}:`);
        lines.push(markdownFence(entry.comment!.body, "markdown"));
      }
    }
    if (skipped.length > 0) {
      lines.push(`Skip: ${skipped.map((f) => `\`${f.id}\``).join(", ")}`);
    }
  }

  const plan = result.github;
  lines.push("");
  lines.push("Next steps:");
  const pendingNeedsLookup = Boolean(
    session.existingPendingReview && !session.existingPendingReview.nodeId,
  );
  let step = 1;
  lines.push(
    `${step++}. Verify drift and save the approved GitHub plan to a temp file (do not print it into context):`,
  );
  lines.push(
    `   \`plan=$(mktemp) && bb workstreams pr review-check ${result.session} --approval ${result.approval ?? ""} --plan > "$plan"\``,
  );
  lines.push("   If `review-check` fails, post nothing and follow its output.");

  if (pendingNeedsLookup && session.existingPendingReview) {
    lines.push(
      `${step++}. Look up the node ID of pending review \`${session.existingPendingReview.id}\` and replace \`$pendingReview.node_id\` in \`"$plan"\` before running any call; do not create a second review.`,
    );
  }

  const hasCreate = Boolean(plan?.createReview);
  const hasThreads = Boolean(plan?.addThreads?.length);
  const hasSubmit = Boolean(plan?.submit);

  if (hasCreate && !hasThreads && !hasSubmit && plan?.createReview) {
    lines.push(
      `${step++}. Post \`createReview\` by piping \`.createReview.body\` from \`"$plan"\` into \`gh api --hostname ${hostname} -X POST ${plan.createReview.endpoint} --input -\`. If it fails, reopen \`RequestPullRequestReviewApproval\` with \`session: "${result.session}"\` and \`submissionError\`.`,
    );
  } else {
    const ops: string[] = [];
    if (hasCreate) {
      ops.push(
        "`createReview` (REST POST to `.createReview.endpoint` with `.createReview.body`)",
      );
    }
    if (hasThreads) {
      ops.push(
        `each entry in \`addThreads\` (\`gh api graphql --input -\`${hasCreate ? ", replacing `$createReview.node_id` with `createReview`'s `node_id`" : ""})`,
      );
    }
    if (hasSubmit) {
      ops.push(
        `\`submit\` (\`gh api graphql --input -\`${hasCreate ? ", replacing `$createReview.node_id`" : ""})`,
      );
    }
    const nullThreadNote = hasThreads
      ? " or an `addPullRequestReviewThread` response with a null thread"
      : "";
    lines.push(
      `${step++}. Execute ${ops.join(", then ")} from \`"$plan"\` with \`gh api --hostname ${hostname}\`. A call fails on any GitHub error${nullThreadNote}; if any call fails, stop, leave the pending review in place, and reopen \`RequestPullRequestReviewApproval\` with \`session: "${result.session}"\` and \`submissionError\` naming which calls succeeded.`,
    );
  }

  const watchAfterPost = watchByDefault && event !== "PENDING";
  if (!watchAfterPost) {
    lines.push(
      `${step}. Track with \`bb workstreams pr track ${prUrl} --role review\`.`,
    );
  } else if (event === "APPROVE") {
    lines.push(
      `${step}. Track with \`bb workstreams pr track ${prUrl} --role review\`, and watch with \`WatchPullRequest\` (\`re_review_needed\` only, \`archiveOnClose: true\`, \`archiveOnTimeout: true\`).`,
    );
  } else {
    lines.push(
      `${step}. Track with \`bb workstreams pr track ${prUrl} --role review\`, and arm \`WatchPullRequest\` (\`re_review_needed\`, \`state_changed\`) to wake on author fixes or follow-up questions.`,
    );
  }

  return lines.join("\n");
}
