import {
  deliveredCardHeader,
  markdownFence,
} from "../../domain/deliveredCard.ts";
import {
  MAX_INTERACTION_PAYLOAD_BYTES,
  PreviewTooLargeError,
} from "../questions/translate.ts";
import type {
  PrApprovalDraft,
  PrApprovalPayload,
  PrApprovalResponse,
  PrApprovalResultItem,
  PrApprovalToolInput,
  PrApprovalToolResult,
  PrEditedField,
} from "./contracts.ts";

function prDraftId(index: number): string {
  return `pr${index}`;
}

export function buildPrApprovalPayload(
  input: PrApprovalToolInput,
): PrApprovalPayload {
  return {
    kind: "pull-request-approval",
    ...(input.summary !== undefined ? { summary: input.summary.trim() } : {}),
    pullRequests: input.pullRequests.map((item, index): PrApprovalDraft => {
      const action = item.action;
      const draft = action === "create" ? (item.draft ?? false) : item.draft;
      return {
        id: prDraftId(index),
        action,
        repository: item.repository.trim(),
        head: item.head.trim(),
        base: item.base.trim(),
        title: item.title.trim(),
        body: item.body,
        ...(draft !== undefined ? { draft } : {}),
        ...(item.number !== undefined ? { number: item.number } : {}),
        ...(item.url !== undefined ? { url: item.url.trim() } : {}),
        ...(item.commits?.length
          ? {
              commits: item.commits.map((commit) => ({
                sha: commit.sha.trim(),
                subject: commit.subject.trim(),
              })),
            }
          : {}),
        ...(item.stats !== undefined ? { stats: item.stats } : {}),
        ...(item.files?.length
          ? {
              files: item.files.map((file) => ({
                path: file.path.trim(),
                ...(file.additions !== undefined
                  ? { additions: file.additions }
                  : {}),
                ...(file.deletions !== undefined
                  ? { deletions: file.deletions }
                  : {}),
                ...(file.status !== undefined ? { status: file.status } : {}),
              })),
            }
          : {}),
        ...(item.pushed !== undefined ? { pushed: item.pushed } : {}),
      };
    }),
  };
}

export function assertPrApprovalPayloadFits(payload: PrApprovalPayload): void {
  const byteLength = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (byteLength > MAX_INTERACTION_PAYLOAD_BYTES) {
    throw new PreviewTooLargeError(byteLength);
  }
}

export function buildPrApprovalInteractionTitle(
  payload: PrApprovalPayload,
): string {
  if (payload.pullRequests.length > 1) {
    return `Review ${payload.pullRequests.length} pull requests`;
  }
  const [first] = payload.pullRequests;
  if (!first) return "Pull request review";
  if (first.action === "update") {
    return first.number !== undefined
      ? `Review PR #${first.number} update`
      : "Review PR update";
  }
  return first.draft ? "Review draft PR" : "Review PR";
}

function buildInstruction(
  decision: PrApprovalResponse["decision"],
  edited: boolean,
  watchByDefault: boolean,
): string {
  if (decision === "changes_requested") {
    return "Changes requested. Do not publish yet. Revise the pull request(s) based on the user's feedback (and any edits included in pullRequests) and call RequestPullRequestApproval again.";
  }
  const followUp = watchByDefault
    ? "Track each PR with `bb workstreams pr track <url> --role author` and arm WatchPullRequest (checks_failed, checks_settled, merge_conflicts, review_submitted, new_comments, state_changed)."
    : "Track each PR with `bb workstreams pr track <url> --role author`.";
  if (edited) {
    return `Approved with user edits. Publish directly using the exact updated title, body, draft setting, repository, and branches returned in pullRequests — do not ask for approval again unless you change them further. ${followUp}`;
  }
  return `Approved as shown. Publish using the exact title, body, draft setting, repository, and branches returned in pullRequests. ${followUp}`;
}

export function buildPrApprovalToolResult(
  payload: PrApprovalPayload,
  response: PrApprovalResponse,
  answerProjectId?: string,
  watchByDefault = true,
): PrApprovalToolResult {
  const byId = new Map(response.pullRequests.map((item) => [item.id, item]));
  let anyEdited = false;

  const pullRequests: PrApprovalResultItem[] = payload.pullRequests.map(
    (proposed) => {
      const submitted = byId.get(proposed.id);
      const title = submitted ? submitted.title.trim() : proposed.title;
      const body = submitted ? submitted.body : proposed.body;
      const draft =
        submitted && proposed.draft !== undefined
          ? (submitted.draft ?? proposed.draft)
          : proposed.draft;

      const editedFields: PrEditedField[] = [];
      const original: NonNullable<PrApprovalResultItem["original"]> = {};
      if (title !== proposed.title) {
        editedFields.push("title");
        original.title = proposed.title;
      }
      if (body !== proposed.body) {
        editedFields.push("body");
        original.body = proposed.body;
      }
      if (proposed.draft !== undefined && draft !== proposed.draft) {
        editedFields.push("draft");
        original.draft = proposed.draft;
      }
      if (editedFields.length > 0) anyEdited = true;

      return {
        id: proposed.id,
        action: proposed.action,
        repository: proposed.repository,
        head: proposed.head,
        base: proposed.base,
        ...(proposed.number !== undefined ? { number: proposed.number } : {}),
        ...(proposed.url !== undefined ? { url: proposed.url } : {}),
        title,
        body,
        ...(draft !== undefined ? { draft } : {}),
        ...(editedFields.length > 0 ? { editedFields, original } : {}),
      };
    },
  );

  const attachments = response.attachments?.map((attachment) => ({
    type: attachment.type,
    projectId: answerProjectId ?? attachment.projectId,
    path: attachment.path,
    name: attachment.name ?? attachment.path.split("/").at(-1) ?? "Attachment",
    ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
    ...(attachment.sizeBytes === undefined
      ? {}
      : { sizeBytes: attachment.sizeBytes }),
    ...(attachment.sourceProjectId
      ? { sourceProjectId: attachment.sourceProjectId }
      : {}),
    ...(attachment.sourcePath ? { sourcePath: attachment.sourcePath } : {}),
  }));

  const feedback = response.feedback?.trim();
  const targetItem =
    response.decision === "changes_requested" && response.feedbackPrId
      ? pullRequests.find((pr) => pr.id === response.feedbackPrId)
      : undefined;
  const feedbackTarget = targetItem
    ? {
        id: targetItem.id ?? response.feedbackPrId!,
        repository: targetItem.repository,
        head: targetItem.head,
        title: targetItem.title,
        ...(targetItem.number !== undefined
          ? { number: targetItem.number }
          : {}),
      }
    : undefined;

  return {
    kind: "pull-request-approval",
    decision: response.decision,
    edited: anyEdited,
    ...(payload.summary !== undefined ? { summary: payload.summary } : {}),
    pullRequests,
    ...(feedback ? { feedback } : {}),
    ...(feedbackTarget ? { feedbackTarget } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    instruction: buildInstruction(response.decision, anyEdited, watchByDefault),
    submission: response,
  };
}

export function describePrApprovalSubmission(
  payload: PrApprovalPayload,
  result: PrApprovalToolResult,
): { title: string; detail: string; payload: PrApprovalToolResult } {
  const count = result.pullRequests.length;
  const [first] = result.pullRequests;
  let title: string;
  if (result.decision === "changes_requested") {
    title =
      count === 1 && first
        ? `Requested changes on PR: ${first.title}`
        : `Requested changes on ${count} pull requests`;
  } else if (count === 1 && first) {
    title = result.edited
      ? `Approved PR with edits: ${first.title}`
      : `Approved PR: ${first.title}`;
  } else {
    title = result.edited
      ? `Approved ${count} pull requests with edits`
      : `Approved ${count} pull requests`;
  }
  const detailLines = result.pullRequests.map(
    (pr) =>
      `- ${pr.repository}${pr.number ? ` #${pr.number}` : ""} (${pr.head} into ${pr.base}): ${pr.title}`,
  );
  if (result.feedback) {
    detailLines.push(`Feedback: ${result.feedback}`);
  }
  if (payload.summary) {
    detailLines.unshift(payload.summary);
  }
  return { title, detail: detailLines.join("\n"), payload: result };
}

function formatPrBrief(pr: PrApprovalResultItem): string {
  const num = pr.number !== undefined ? `#${pr.number}` : "";
  const state =
    pr.draft !== undefined ? `, ${pr.draft ? "Draft" : "Ready"}` : "";
  return `${pr.action} ${pr.repository}${num} (\`${pr.head}\` → \`${pr.base}\`)${state}`;
}

function appendPrEdits(lines: string[], pr: PrApprovalResultItem): void {
  const edited = pr.editedFields ?? [];
  if (edited.includes("title")) lines.push(`- Title: ${pr.title}`);
  if (edited.includes("draft") && pr.draft !== undefined) {
    lines.push(`- Draft: ${pr.draft ? "true (Draft)" : "false (Ready)"}`);
  }
  if (edited.includes("body")) {
    lines.push("- Body:");
    lines.push(markdownFence(pr.body, "markdown"));
  }
}

/**
 * Compact agent-facing Markdown summary of a `RequestPullRequestApproval`
 * decision. Avoids echoing unchanged PR titles/bodies, `original` copies, and
 * raw `submission` payloads back into the agent's context.
 */
export function formatDeliveredPrApprovalMessage(
  id: string,
  _payload: PrApprovalPayload,
  result: PrApprovalToolResult,
  watchByDefault = true,
): string {
  const lines: string[] = [
    deliveredCardHeader("RequestPullRequestApproval", id),
    "",
  ];
  const prs = result.pullRequests;
  const followUp = watchByDefault
    ? "Track (`bb workstreams pr track <url> --role author`) and arm WatchPullRequest (including checks_failed)."
    : "Track (`bb workstreams pr track <url> --role author`).";

  if (result.decision === "changes_requested") {
    lines.push("Changes requested — do not publish yet.");
    if (result.feedbackTarget) {
      const t = result.feedbackTarget;
      lines.push(
        `Target: ${t.repository}${t.number !== undefined ? `#${t.number}` : ""} (\`${t.head}\`)`,
      );
    }
    if (result.feedback) {
      lines.push("");
      lines.push("Feedback:");
      lines.push(result.feedback);
    }
    if (result.edited) {
      lines.push("");
      lines.push("Inline edits made in card:");
      for (const pr of prs) {
        if (!pr.editedFields?.length) continue;
        lines.push(
          `${formatPrBrief(pr)} (edited: ${pr.editedFields.join(", ")}):`,
        );
        appendPrEdits(lines, pr);
      }
    }
    if (result.attachments?.length) {
      lines.push("");
      lines.push(
        `Attached: ${result.attachments.map((a) => a.name).join(", ")}`,
      );
    }
    lines.push("");
    lines.push(
      "Revise the pull request(s) based on this feedback and call RequestPullRequestApproval again.",
    );
    return lines.join("\n");
  }

  if (!result.edited) {
    if (prs.length === 1 && prs[0]) {
      lines.push(`Approved as shown: ${formatPrBrief(prs[0])}.`);
    } else {
      lines.push(`Approved as shown (${prs.length} PRs):`);
      prs.forEach((pr, idx) => {
        lines.push(`${idx + 1}. ${formatPrBrief(pr)}`);
      });
    }
    lines.push("");
    lines.push(
      `Publish ${prs.length > 1 ? "in order " : ""}using the exact ${prs.length > 1 ? "titles and bodies" : "title and body"} you proposed. ${followUp}`,
    );
    return lines.join("\n");
  }

  if (prs.length === 1 && prs[0]) {
    lines.push(
      `Approved with edits: ${formatPrBrief(prs[0])} (edited: ${(prs[0].editedFields ?? []).join(", ")}).`,
    );
    appendPrEdits(lines, prs[0]);
  } else {
    lines.push(`Approved with edits (${prs.length} PRs):`);
    prs.forEach((pr, idx) => {
      const edited = pr.editedFields ?? [];
      if (edited.length === 0) {
        lines.push(`${idx + 1}. ${formatPrBrief(pr)} (unchanged)`);
      } else {
        lines.push(
          `${idx + 1}. ${formatPrBrief(pr)} (edited: ${edited.join(", ")})`,
        );
        appendPrEdits(lines, pr);
      }
    });
  }
  lines.push("");
  lines.push(
    `Publish directly using these exact edits and your proposed values for unchanged fields—do not ask for approval again unless you change them further. ${followUp}`,
  );
  return lines.join("\n");
}
