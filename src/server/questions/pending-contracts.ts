import { z } from "zod";
import {
  interactionPayloadSchema,
  interactionResponseSchema,
  type InteractionPayload,
  type InteractionResponse,
} from "./contracts.ts";
import { questionHistorySchema, type QuestionHistory } from "./history.ts";
import {
  prApprovalPayloadSchema,
  prApprovalResponseSchema,
  type PrApprovalPayload,
  type PrApprovalResponse,
} from "../prApproval/contracts.ts";
import {
  prApprovalHistorySchema,
  type PrApprovalHistory,
} from "../prApproval/history.ts";
import {
  prReviewPayloadSchema,
  prReviewResponseSchema,
  type PrReviewPayload,
  type PrReviewResponse,
} from "../prReview/contracts.ts";
import {
  prReviewHistorySchema,
  type PrReviewHistory,
} from "../prReview/history.ts";

/**
 * Union of Workstreams' durable user-interaction payloads (standard
 * AskUserQuestion cards, RequestPullRequestApproval cards, and
 * RequestPullRequestReviewApproval cards). Discriminated schemas come first so
 * Zod matches them unambiguously.
 */
export const pendingInteractionPayloadSchema = z.union([
  prReviewPayloadSchema,
  prApprovalPayloadSchema,
  interactionPayloadSchema,
]);
export type PendingInteractionPayload =
  PrReviewPayload | PrApprovalPayload | InteractionPayload;

export const pendingInteractionResponseSchema = z.union([
  prReviewResponseSchema,
  prApprovalResponseSchema,
  interactionResponseSchema,
]);
export type PendingInteractionResponse =
  PrReviewResponse | PrApprovalResponse | InteractionResponse;

export const pendingInteractionHistorySchema = z.union([
  prReviewHistorySchema,
  prApprovalHistorySchema,
  questionHistorySchema,
]);
export type PendingInteractionHistory =
  PrReviewHistory | PrApprovalHistory | QuestionHistory;

export function isPrApprovalPayload(
  payload: PendingInteractionPayload,
): payload is PrApprovalPayload {
  return "kind" in payload && payload.kind === "pull-request-approval";
}

export function isPrApprovalResponse(
  response: PendingInteractionResponse,
): response is PrApprovalResponse {
  return "kind" in response && response.kind === "pull-request-approval";
}

export function isPrApprovalHistory(
  record: PendingInteractionHistory,
): record is PrApprovalHistory {
  return "kind" in record && record.kind === "pull-request-approval";
}

export function isPrReviewPayload(
  payload: PendingInteractionPayload,
): payload is PrReviewPayload {
  return "kind" in payload && payload.kind === "pull-request-review";
}

export function isPrReviewResponse(
  response: PendingInteractionResponse,
): response is PrReviewResponse {
  return "kind" in response && response.kind === "pull-request-review";
}

export function isPrReviewHistory(
  record: PendingInteractionHistory,
): record is PrReviewHistory {
  return "kind" in record && record.kind === "pull-request-review";
}

const compactLine = (text: string | undefined): string =>
  (text ?? "").replace(/\s+/g, " ").trim();

/**
 * Concise summary of what an open durable interaction card asks of the user,
 * for the sidebar, Up Next, and Overview status lines.
 */
export function describePendingInteraction(
  payload: PendingInteractionPayload,
): string | null {
  if (isPrReviewPayload(payload)) {
    const target = `${payload.pullRequest.repository}#${payload.pullRequest.number}`;
    if (payload.findingCount <= 0) return `Approve review on ${target}`;
    return `Review ${payload.findingCount} ${payload.findingCount === 1 ? "finding" : "findings"} on ${target}`;
  }
  if (isPrApprovalPayload(payload)) {
    const count = payload.pullRequests.length;
    if (count > 1) return `Approve ${count} pull requests`;
    const [first] = payload.pullRequests;
    if (!first) return "Approve pull request";
    const title = compactLine(first.title);
    if (first.action === "update") {
      if (first.number !== undefined)
        return `Approve update to PR #${first.number}`;
      return title ? `Approve PR update: ${title}` : "Approve PR update";
    }
    const label = first.draft ? "Approve draft PR" : "Approve PR";
    return title ? `${label}: ${title}` : label;
  }
  const [first] = payload.questions;
  if (!first) return null;
  const prompt = compactLine(first.prompt) || compactLine(first.shortLabel);
  if (!prompt) return null;
  const extra = payload.questions.length - 1;
  return extra > 0 ? `${prompt} (+${extra} more)` : prompt;
}
