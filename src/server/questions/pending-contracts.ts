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
