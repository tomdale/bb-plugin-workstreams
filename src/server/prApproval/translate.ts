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
    ? "Track each opened PR with `bb workstreams pr track <url> --role author` and watch it by default with WatchPullRequest."
    : "Track each opened PR with `bb workstreams pr track <url> --role author`.";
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
