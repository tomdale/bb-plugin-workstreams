import { isDeepStrictEqual } from "node:util";
import type {
  ReviewTriageCounts,
  ReviewTriagePayload,
  ReviewTriageResponse,
  ReviewTriageResultItem,
  ReviewTriageSession,
  ReviewTriageToolResult,
} from "./contracts.ts";
import { buildReviewTriageGithubPlan } from "./github-builder.ts";
import { reviewTriageResultRecord } from "./history.ts";

export function buildReviewTriagePayload(
  session: ReviewTriageSession,
): ReviewTriagePayload {
  return {
    kind: "review-triage",
    session: session.session,
    title: session.title,
    ...(session.pullRequest ? { pullRequest: session.pullRequest } : {}),
    itemCount: session.items.length,
  };
}

export function buildReviewTriageInteractionTitle(
  session: Pick<ReviewTriageSession, "title" | "pullRequest">,
): string {
  if (session.pullRequest) {
    return `${session.title} (${session.pullRequest.repository}#${session.pullRequest.number})`;
  }
  return session.title;
}

function emptyCounts(): ReviewTriageCounts {
  return { fix: 0, reply: 0, resolve: 0, defer: 0, skip: 0, discuss: 0 };
}

function buildConfirmInstruction(
  session: ReviewTriageSession,
  counts: ReviewTriageCounts,
  hasGithub: boolean,
  hostname?: string,
): string {
  const parts: string[] = [];
  if (hasGithub && hostname) {
    parts.push(
      `Execute only the approved GitHub operations in github.operations in order using gh api --hostname ${hostname}. A call fails if GitHub returns an error or null data; if any call fails, stop and reopen RequestReviewTriage with session ${session.session} and submissionError naming which items already succeeded.`,
    );
  }
  if (counts.fix > 0) {
    parts.push(
      `Implement code changes for the ${counts.fix === 1 ? "item" : `${counts.fix} items`} marked "fix".${session.pullRequest ? ` After pushing your fixes, you may reopen RequestReviewTriage with session ${session.session} to approve replies and thread resolutions for those fixed items.` : ""}`,
    );
  }
  if (counts.defer > 0) {
    parts.push(
      `Leave the ${counts.defer === 1 ? "item" : `${counts.defer} items`} marked "defer" out of this change and track follow-ups as requested.`,
    );
  }
  if (counts.skip > 0) {
    parts.push(
      `Take no action on the ${counts.skip === 1 ? "item" : `${counts.skip} items`} marked "skip".`,
    );
  }
  if (parts.length === 0) {
    return "No changes or GitHub calls were approved. Take no action.";
  }
  return parts.join(" ");
}

export function buildReviewTriageToolResult(
  session: ReviewTriageSession,
  response: ReviewTriageResponse | "dismissed" | "cancelled",
): ReviewTriageToolResult {
  const outcome = typeof response === "string" ? response : response.outcome;
  const counts = emptyCounts();

  if (typeof response === "string") {
    return {
      kind: "review-triage",
      session: session.session,
      outcome,
      title: session.title,
      ...(session.pullRequest ? { pullRequest: session.pullRequest } : {}),
      items: [],
      counts,
      instruction:
        outcome === "dismissed"
          ? "The user dismissed the triage card without confirming. Do not post replies or apply fixes yet. The card remains open for a later answer."
          : "The triage session was cancelled without confirmation. Do not post replies or apply fixes.",
    };
  }

  if (response.session !== session.session) {
    throw new Error("Triage session mismatch");
  }

  const seen = new Set<string>();
  const items: ReviewTriageResultItem[] = response.items.map((entry) => {
    const stored = session.items.find((item) => item.id === entry.id);
    if (!stored || seen.has(entry.id)) {
      throw new Error("Unknown or duplicate triage item");
    }
    seen.add(entry.id);
    if (outcome === "confirm" && entry.decision === "discuss") {
      throw new Error("Resolve Discuss notes before confirming");
    }
    if (entry.decision === "reply" && !session.pullRequest) {
      throw new Error(
        `Item "${entry.id}" cannot post a reply without pullRequest context`,
      );
    }

    const rawReply =
      entry.reply ?? session.decisions[entry.id]?.reply ?? stored.reply;
    const normalizedReply =
      entry.decision === "reply" && rawReply
        ? {
            body: rawReply.body,
            resolveThread: Boolean(
              rawReply.resolveThread && stored.source?.threadId,
            ),
          }
        : undefined;

    if (
      outcome === "confirm" &&
      entry.decision === "reply" &&
      (!normalizedReply ||
        (normalizedReply.body.trim().length === 0 &&
          !normalizedReply.resolveThread))
    ) {
      throw new Error(
        `Item "${entry.id}" needs a reply message or a thread to resolve`,
      );
    }

    const originalNormalized = stored.reply
      ? {
          body: stored.reply.body,
          resolveThread: Boolean(
            stored.reply.resolveThread && stored.source?.threadId,
          ),
        }
      : undefined;
    const edited =
      normalizedReply !== undefined &&
      !isDeepStrictEqual(normalizedReply, originalNormalized);

    if (entry.decision === "fix") counts.fix += 1;
    else if (entry.decision === "reply") {
      counts.reply += 1;
      if (normalizedReply?.resolveThread) counts.resolve += 1;
    } else if (entry.decision === "defer") counts.defer += 1;
    else if (entry.decision === "skip") counts.skip += 1;
    else if (entry.decision === "discuss") counts.discuss += 1;

    return {
      id: entry.id,
      decision: entry.decision,
      edited,
      ...(normalizedReply ? { reply: normalizedReply } : {}),
      ...(edited && originalNormalized
        ? { originalReply: originalNormalized }
        : {}),
      ...(entry.feedback ? { feedback: entry.feedback } : {}),
      ...(entry.feedbackScope ? { feedbackScope: entry.feedbackScope } : {}),
      ...(stored.source?.threadId ? { threadId: stored.source.threadId } : {}),
      ...(stored.source?.commentId !== undefined
        ? { commentId: stored.source.commentId }
        : {}),
    };
  });

  if (outcome === "confirm" && seen.size !== session.items.length) {
    throw new Error("Decide every item before confirming");
  }

  const github =
    outcome === "confirm"
      ? buildReviewTriageGithubPlan({
          pullRequest: session.pullRequest,
          storedItems: session.items,
          resultItems: items,
        })
      : undefined;

  return {
    kind: "review-triage",
    session: session.session,
    outcome,
    title: session.title,
    ...(session.pullRequest ? { pullRequest: session.pullRequest } : {}),
    items,
    counts,
    ...(github ? { github } : {}),
    instruction:
      outcome === "discuss"
        ? `Do not post replies or edit code yet. Address each Discuss note in that item's discussionReply field (and update reply, assessment, recommendedAction, or withdrawn as needed), then call RequestReviewTriage again with session ${session.session} and only the changed items.`
        : buildConfirmInstruction(
            session,
            counts,
            Boolean(github),
            github?.hostname,
          ),
  };
}

export function describeReviewTriageSubmission(
  session: ReviewTriageSession,
  response: ReviewTriageResponse,
) {
  const result = buildReviewTriageToolResult(session, response);
  return {
    title:
      result.outcome === "confirm"
        ? "Confirmed triage"
        : result.outcome === "discuss"
          ? "Requested discussion"
          : "Triage not confirmed",
    detail: buildReviewTriageInteractionTitle(session),
    payload: reviewTriageResultRecord(result, session),
  };
}
