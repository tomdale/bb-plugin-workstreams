import type {
  PrApprovalDraft,
  PrApprovalResponse,
  PrEditedField,
} from "../../server/prApproval/contracts.ts";
import type { QuestionAttachment } from "../question/question-form-state.ts";

export interface PrDraftEditState {
  title: string;
  body: string;
  draft: boolean | undefined;
  mode: "preview" | "edit";
}

export interface PrApprovalFormState {
  drafts: Record<string, PrDraftEditState>;
  requestingChanges: boolean;
  feedback: string;
  attachments: QuestionAttachment[];
}

export function createInitialPrApprovalState(
  pullRequests: readonly PrApprovalDraft[],
): PrApprovalFormState {
  const drafts: Record<string, PrDraftEditState> = {};
  for (const pr of pullRequests) {
    drafts[pr.id] = {
      title: pr.title,
      body: pr.body,
      draft: pr.draft,
      mode: "preview",
    };
  }
  return {
    drafts,
    requestingChanges: false,
    feedback: "",
    attachments: [],
  };
}

export function draftStateFor(
  state: PrApprovalFormState,
  pr: PrApprovalDraft,
): PrDraftEditState {
  return (
    state.drafts[pr.id] ?? {
      title: pr.title,
      body: pr.body,
      draft: pr.draft,
      mode: "preview",
    }
  );
}

export function editedFieldsFor(
  original: PrApprovalDraft,
  current: PrDraftEditState,
): PrEditedField[] {
  const edited: PrEditedField[] = [];
  if (current.title.trim() !== original.title) edited.push("title");
  if (current.body !== original.body) edited.push("body");
  if (original.draft !== undefined && current.draft !== original.draft)
    edited.push("draft");
  return edited;
}

export function isPrEdited(
  original: PrApprovalDraft,
  current: PrDraftEditState,
): boolean {
  return editedFieldsFor(original, current).length > 0;
}

export function allPrTitlesValid(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): boolean {
  return (
    pullRequests.length > 0 &&
    pullRequests.every((pr) => draftStateFor(state, pr).title.trim().length > 0)
  );
}

export function canSubmitChanges(state: PrApprovalFormState): boolean {
  return state.feedback.trim().length > 0 || state.attachments.length > 0;
}

export function buildPrApprovalResponse(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
  decision: PrApprovalResponse["decision"],
): PrApprovalResponse {
  const feedback = state.feedback.trim();
  return {
    kind: "pull-request-approval",
    decision,
    pullRequests: pullRequests.map((pr) => {
      const current = draftStateFor(state, pr);
      const title = current.title.trim() || pr.title;
      return {
        id: pr.id,
        title,
        body: current.body,
        ...(pr.draft !== undefined ? { draft: current.draft ?? pr.draft } : {}),
      };
    }),
    ...(decision === "changes_requested" && feedback ? { feedback } : {}),
    ...(decision === "changes_requested" && state.attachments.length > 0
      ? { attachments: state.attachments }
      : {}),
  };
}

export function restorePrApprovalState(
  raw: string | null,
  pullRequests: readonly PrApprovalDraft[],
): PrApprovalFormState {
  const fallback = createInitialPrApprovalState(pullRequests);
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.requestingChanges !== "boolean" ||
      typeof record.feedback !== "string" ||
      !Array.isArray(record.attachments) ||
      !record.drafts ||
      typeof record.drafts !== "object"
    ) {
      return fallback;
    }
    const rawDrafts = record.drafts as Record<string, unknown>;
    const drafts: Record<string, PrDraftEditState> = {};
    for (const pr of pullRequests) {
      const saved = rawDrafts[pr.id];
      if (
        saved &&
        typeof saved === "object" &&
        typeof (saved as { title?: unknown }).title === "string" &&
        typeof (saved as { body?: unknown }).body === "string" &&
        ((saved as { mode?: unknown }).mode === "preview" ||
          (saved as { mode?: unknown }).mode === "edit")
      ) {
        const entry = saved as {
          title: string;
          body: string;
          draft?: unknown;
          mode: "preview" | "edit";
        };
        drafts[pr.id] = {
          title: entry.title,
          body: entry.body,
          draft:
            pr.draft !== undefined && typeof entry.draft === "boolean"
              ? entry.draft
              : pr.draft,
          mode: entry.mode,
        };
      } else {
        drafts[pr.id] = fallback.drafts[pr.id]!;
      }
    }
    return {
      drafts,
      requestingChanges: record.requestingChanges,
      feedback: record.feedback,
      attachments: record.attachments as QuestionAttachment[],
    };
  } catch {
    return fallback;
  }
}

export function approveButtonLabel(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): string {
  const count = pullRequests.length;
  if (count === 1) {
    const pr = pullRequests[0]!;
    const current = draftStateFor(state, pr);
    if (pr.action === "update") return "Approve update";
    return current.draft ? "Approve draft PR" : "Approve PR";
  }
  const allUpdates = pullRequests.every((pr) => pr.action === "update");
  if (allUpdates) return `Approve ${count} updates`;
  const allDrafts = pullRequests.every(
    (pr) => draftStateFor(state, pr).draft === true,
  );
  if (allDrafts) return `Approve ${count} draft PRs`;
  return `Approve ${count} PRs`;
}
