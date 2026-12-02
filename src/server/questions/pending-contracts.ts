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

/**
 * Union of Workstreams' durable user-interaction payloads (standard
 * AskUserQuestion cards and dedicated RequestPullRequestApproval cards).
 * Listed with the discriminated PR schema first so Zod matches it unambiguously.
 */
export const pendingInteractionPayloadSchema = z.union([
  prApprovalPayloadSchema,
  interactionPayloadSchema,
]);
export type PendingInteractionPayload = PrApprovalPayload | InteractionPayload;

export const pendingInteractionResponseSchema = z.union([
  prApprovalResponseSchema,
  interactionResponseSchema,
]);
export type PendingInteractionResponse =
  PrApprovalResponse | InteractionResponse;

export const pendingInteractionHistorySchema = z.union([
  prApprovalHistorySchema,
  questionHistorySchema,
]);
export type PendingInteractionHistory = PrApprovalHistory | QuestionHistory;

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
