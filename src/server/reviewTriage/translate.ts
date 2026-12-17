import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  deliveredCardHeader,
  markdownFence,
} from "../../domain/deliveredCard.ts";
import type {
  ReviewTriageCounts,
  ReviewTriagePayload,
  ReviewTriageResponse,
  ReviewTriageResultItem,
  ReviewTriageSession,
  ReviewTriageToolResult,
} from "./contracts.ts";
import { buildReviewTriageGithubPlan } from "./github-builder.ts";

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

function emptyCounts(): ReviewTriageCounts {
  return { fix: 0, reply: 0, resolve: 0, defer: 0, skip: 0, discuss: 0 };
}

function buildConfirmInstruction(
  session: ReviewTriageSession,
  counts: ReviewTriageCounts,
  hasGithub: boolean,
  hostname?: string,
  watchByDefault = true,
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
  if (watchByDefault && session.pullRequest && (hasGithub || counts.fix > 0)) {
    parts.push(
      "After pushing fixes or posting replies on the open PR, ensure WatchPullRequest is armed (checks_failed, checks_settled, merge_conflicts, review_submitted, new_comments, state_changed).",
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
  watchByDefault = true,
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
    const includeReply =
      entry.decision === "reply" ||
      (entry.decision === "discuss" &&
        Boolean(session.pullRequest) &&
        entry.reply !== undefined);
    const normalizedReply =
      includeReply && rawReply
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
          resultItems: items,
        })
      : undefined;
  const approval = github ? randomBytes(6).toString("hex") : undefined;

  return {
    kind: "review-triage",
    session: session.session,
    outcome,
    title: session.title,
    ...(session.pullRequest ? { pullRequest: session.pullRequest } : {}),
    items,
    counts,
    ...(github ? { github } : {}),
    ...(approval ? { approval } : {}),
    instruction:
      outcome === "discuss"
        ? `Do not post replies or edit code yet. Address each Discuss note in that item's discussionReply field (and update reply, assessment, recommendedAction, or withdrawn as needed), then call RequestReviewTriage again with session ${session.session} and only the changed items.`
        : buildConfirmInstruction(
            session,
            counts,
            Boolean(github),
            github?.hostname,
            watchByDefault,
          ),
  };
}

function appendTriageIdGroup(
  lines: string[],
  label: string,
  items: ReviewTriageResultItem[],
): void {
  if (items.length === 0) return;
  const hasNotes = items.some((item) => Boolean(item.feedback?.trim()));
  if (!hasNotes) {
    lines.push(`${label}: ${items.map((item) => `\`${item.id}\``).join(", ")}`);
    return;
  }
  lines.push(`${label}:`);
  for (const item of items) {
    const note = item.feedback?.trim();
    lines.push(note ? `- \`${item.id}\`: ${note}` : `- \`${item.id}\``);
  }
}

/**
 * Compact agent-facing Markdown summary of a `RequestReviewTriage` decision.
 * Omits unedited reply bodies, `originalReply`, and inline GraphQL/REST
 * payloads (exported on demand via `bb workstreams pr triage-plan`).
 */
export function formatDeliveredReviewTriageMessage(
  id: string,
  session: ReviewTriageSession,
  result: ReviewTriageToolResult,
  watchByDefault = true,
): string {
  const lines: string[] = [deliveredCardHeader("RequestReviewTriage", id), ""];
  const prSuffix = session.pullRequest
    ? ` (${session.pullRequest.repository}#${session.pullRequest.number})`
    : "";

  if (result.outcome === "dismissed" || result.outcome === "cancelled") {
    lines.push(
      `Outcome: ${result.outcome} — ${result.title}${prSuffix} (session \`${result.session}\`).`,
    );
    lines.push(result.instruction);
    return lines.join("\n");
  }

  if (result.outcome === "discuss") {
    lines.push(
      `Outcome: discuss — ${result.title}${prSuffix} (session \`${result.session}\`) — do not post replies or edit code yet.`,
    );
    const discussedIds = new Set(
      result.items.filter((i) => i.decision === "discuss").map((i) => i.id),
    );
    const decidedCounts = {
      fix: result.counts.fix,
      reply: result.counts.reply,
      defer: result.counts.defer,
      skip: result.counts.skip,
    };
    if (
      decidedCounts.fix +
        decidedCounts.reply +
        decidedCounts.defer +
        decidedCounts.skip ===
      0
    ) {
      for (const item of session.items) {
        if (discussedIds.has(item.id)) continue;
        const saved = session.decisions[item.id];
        if (!saved || saved.revision !== item.revision) continue;
        if (saved.decision === "fix") decidedCounts.fix += 1;
        else if (saved.decision === "reply") decidedCounts.reply += 1;
        else if (saved.decision === "defer") decidedCounts.defer += 1;
        else if (saved.decision === "skip") decidedCounts.skip += 1;
      }
    }
    const decided: string[] = [];
    if (decidedCounts.fix > 0) decided.push(`${decidedCounts.fix} fix`);
    if (decidedCounts.reply > 0) decided.push(`${decidedCounts.reply} reply`);
    if (decidedCounts.defer > 0) decided.push(`${decidedCounts.defer} defer`);
    if (decidedCounts.skip > 0) decided.push(`${decidedCounts.skip} skip`);
    if (decided.length > 0) {
      lines.push(`Decided so far: ${decided.join(", ")}.`);
    }
    const discussed = result.items.filter((i) => i.decision === "discuss");
    if (discussed.length > 0) {
      lines.push("");
      lines.push("Discuss notes:");
      for (const item of discussed) {
        const scopeNote =
          item.feedbackScope === "undecided"
            ? " (applies to undecided items)"
            : "";
        const note = item.feedback?.trim() || "(no note provided)";
        if (note.includes("\n")) {
          lines.push(`- \`${item.id}\`${scopeNote}:`);
          for (const noteLine of note.split("\n")) {
            lines.push(`  ${noteLine}`);
          }
        } else {
          lines.push(`- \`${item.id}\`${scopeNote}: ${note}`);
        }
      }
    }
    const editedReplies = result.items.filter((i) => i.edited && i.reply);
    if (editedReplies.length > 0) {
      lines.push("");
      lines.push("Inline reply edits saved in card:");
      for (const item of editedReplies) {
        const resolveNote = item.reply!.resolveThread ? ", resolve thread" : "";
        lines.push(`- \`${item.id}\` (edited${resolveNote}):`);
        if (item.reply!.body.trim()) {
          lines.push(markdownFence(item.reply!.body, "markdown"));
        }
      }
    }
    lines.push("");
    lines.push(
      `Address each Discuss note in that item's \`discussionReply\` field (updating \`reply\`, \`assessment\`, \`recommendedAction\`, or \`withdrawn\` as needed), then call \`RequestReviewTriage\` again with \`session: "${result.session}"\` and only the changed items.`,
    );
    return lines.join("\n");
  }

  // outcome === "confirm"
  lines.push(`Outcome: confirm — ${result.title}${prSuffix}`);
  lines.push(
    `Session: \`${result.session}\`${result.approval ? ` · Approval: \`${result.approval}\`` : ""}`,
  );

  const fixItems = result.items.filter((i) => i.decision === "fix");
  const replyItems = result.items.filter((i) => i.decision === "reply");
  const deferItems = result.items.filter((i) => i.decision === "defer");
  const skipItems = result.items.filter((i) => i.decision === "skip");

  appendTriageIdGroup(lines, "Fix", fixItems);
  if (replyItems.length > 0) {
    const uneditedReplies = replyItems.filter((i) => !i.edited);
    const editedReplies = replyItems.filter((i) => i.edited);
    if (uneditedReplies.length > 0) {
      lines.push(
        `Reply (unchanged): ${uneditedReplies
          .map(
            (i) =>
              `\`${i.id}\`${i.reply?.resolveThread ? " (resolve thread)" : ""}`,
          )
          .join(", ")}`,
      );
    }
    if (editedReplies.length > 0) {
      lines.push("Reply (edited):");
      for (const item of editedReplies) {
        const resolveNote = item.reply?.resolveThread
          ? " (resolve thread)"
          : "";
        lines.push(`- \`${item.id}\`${resolveNote}:`);
        if (item.reply?.body.trim()) {
          lines.push(markdownFence(item.reply.body, "markdown"));
        }
      }
    }
  }
  appendTriageIdGroup(lines, "Defer", deferItems);
  appendTriageIdGroup(lines, "Skip", skipItems);

  const steps: string[] = [];
  if (result.github && result.approval) {
    steps.push(
      `Save the approved GitHub operations to a temp file without printing into context:\n   \`plan=$(mktemp) && bb workstreams pr triage-plan ${result.session} --approval ${result.approval} > "$plan"\``,
    );
    steps.push(
      `Execute \`.operations\` from \`"$plan"\` in order with \`gh api --hostname ${result.github.hostname}\` (\`kind: "graphql"\` via \`gh api graphql --input -\` with \`{query, variables}\`; \`kind: "rest"\` via \`-X POST <endpoint> --input -\` with \`.body\`). Stop on any error or null data and reopen \`RequestReviewTriage\` with \`session: "${result.session}"\` and \`submissionError\` naming which items already succeeded.`,
    );
  }
  if (result.counts.fix > 0) {
    steps.push(
      `Implement code changes for the ${result.counts.fix === 1 ? "item" : `${result.counts.fix} items`} marked \`fix\`.${session.pullRequest ? ` After pushing your fixes, you may reopen \`RequestReviewTriage\` with \`session: "${result.session}"\` to approve replies and thread resolutions.` : ""}`,
    );
  }
  if (result.counts.defer > 0) {
    steps.push(
      `Leave the ${result.counts.defer === 1 ? "item" : `${result.counts.defer} items`} marked \`defer\` out of this change and track follow-ups as requested.`,
    );
  }
  if (result.counts.skip > 0) {
    steps.push(
      `Take no action on the ${result.counts.skip === 1 ? "item" : `${result.counts.skip} items`} marked \`skip\`.`,
    );
  }
  if (
    watchByDefault &&
    session.pullRequest &&
    (Boolean(result.github) || result.counts.fix > 0)
  ) {
    steps.push(
      "After pushing fixes or posting replies on the open PR, ensure `WatchPullRequest` is armed (`checks_failed`, `checks_settled`, `merge_conflicts`, `review_submitted`, `new_comments`, `state_changed`).",
    );
  }

  lines.push("");
  if (steps.length === 0) {
    lines.push("No changes or GitHub calls were approved. Take no action.");
  } else {
    lines.push("Next steps:");
    steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
  }

  return lines.join("\n");
}
