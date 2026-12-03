/**
 * The RequestPullRequestApproval tool: a dedicated pull request review and
 * approval card for proposing new PRs, updates, and stacks before publishing
 * them on GitHub. Shares the durable interaction lifecycle with AskUserQuestion.
 */
import type { BbPluginApi, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import {
  PR_APPROVAL_RENDERER_ID,
  PR_APPROVAL_TOOL_NAME,
  prApprovalResponseSchema,
  prApprovalToolInputSchema,
  type PrApprovalDraft,
  type PrApprovalExisting,
  type PrApprovalPayload,
} from "./contracts.ts";
import {
  PR_APPROVAL_INSTRUCTIONS,
  PR_APPROVAL_TOOL_DESCRIPTION,
} from "./tool-definition.ts";
import {
  assertPrApprovalPayloadFits,
  buildPrApprovalInteractionTitle,
  buildPrApprovalPayload,
  buildPrApprovalToolResult,
  describePrApprovalSubmission,
} from "./translate.ts";
import { MAX_INTERACTION_PAYLOAD_BYTES } from "../questions/translate.ts";
import {
  attachmentContentParts,
  copyAttachmentsList,
} from "../questions/attachments.ts";
import type { QuestionStore } from "../questions/store.ts";

const PR_APPROVAL_TIMEOUT_MS = 60 * 60 * 1000;

export type ExistingPrLookup = (
  pr: Pick<PrApprovalDraft, "repository" | "number" | "url">,
  threadId: string,
  signal?: AbortSignal,
) => Promise<PrApprovalExisting | null> | PrApprovalExisting | null;

function errorResult(message: string): PluginAgentToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function enrichWithExisting(
  payload: PrApprovalPayload,
  lookupExisting: ExistingPrLookup | undefined,
  threadId: string,
  signal?: AbortSignal,
): Promise<PrApprovalPayload> {
  if (!lookupExisting) return payload;
  const hasUpdates = payload.pullRequests.some((pr) => pr.action === "update");
  if (!hasUpdates) return payload;

  const enrichedItems = await Promise.all(
    payload.pullRequests.map(async (pr) => {
      if (pr.action !== "update") return pr;
      try {
        const existing = await lookupExisting(pr, threadId, signal);
        if (!existing) return pr;
        return {
          ...pr,
          existing,
          ...(pr.draft === undefined && existing.draft !== undefined
            ? { draft: existing.draft }
            : {}),
        };
      } catch {
        return pr;
      }
    }),
  );

  const candidate: PrApprovalPayload = {
    ...payload,
    pullRequests: enrichedItems,
  };
  // Drop existing baselines if attaching them would push the card over BB's payload cap.
  if (
    new TextEncoder().encode(JSON.stringify(candidate)).length >
    MAX_INTERACTION_PAYLOAD_BYTES
  ) {
    return payload;
  }
  return candidate;
}

export function registerPrApprovalTool(
  bb: BbPluginApi,
  store?: QuestionStore,
  lookupExisting?: ExistingPrLookup,
): void {
  bb.agents.registerTool({
    name: PR_APPROVAL_TOOL_NAME,
    description: PR_APPROVAL_TOOL_DESCRIPTION,
    instructions: PR_APPROVAL_INSTRUCTIONS,
    presentation: {
      label: {
        pending: "Awaiting PR approval",
        completed: "PR review completed",
      },
      icon: { glyph: "workstreams/pr-open" },
      suppress: false,
    },
    parameters: prApprovalToolInputSchema,
    async execute(input, ctx) {
      const basePayload = buildPrApprovalPayload(input);
      try {
        assertPrApprovalPayloadFits(basePayload);
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error),
        );
      }
      const payload = await enrichWithExisting(
        basePayload,
        lookupExisting,
        ctx.threadId,
        ctx.signal,
      );

      let durableId: string | undefined;
      let result;
      try {
        const turnId = store
          ? await store.latestTurn(ctx.threadId, ctx.signal)
          : null;
        durableId = store?.open(ctx.threadId, payload, turnId);
        result = await bb.ui.requestInput(
          {
            threadId: ctx.threadId,
            rendererId: PR_APPROVAL_RENDERER_ID,
            title: buildPrApprovalInteractionTitle(payload),
            payload: { ...payload, ...(durableId ? { durableId } : {}) },
            timeoutMs: PR_APPROVAL_TIMEOUT_MS,
            presentation: {
              label: {
                pending: "Awaiting PR approval",
                completed: "Reviewed",
              },
              icon: { glyph: "workstreams/pr-open" },
            },
            describeSubmission: (value) => {
              const parsed = prApprovalResponseSchema.safeParse(value);
              if (!parsed.success) return {};
              return describePrApprovalSubmission(
                payload,
                buildPrApprovalToolResult(payload, parsed.data),
              );
            },
          },
          { signal: ctx.signal },
        );
      } catch (error) {
        if (durableId) store?.finish(durableId);
        return errorResult(
          `The pull request review card could not be shown (${error instanceof Error ? error.message : String(error)}). Only one prompt can await the user at a time. Do not publish the pull request without approval.`,
        );
      }

      if (result.outcome === "cancelled") {
        if (durableId && store?.takeSuperseded(durableId)) {
          return errorResult(
            "The earlier pull request review was superseded by a newer turn. Do not publish without approval.",
          );
        }
        const dismissedCard = durableId
          ? (store?.takeRelease(durableId) ?? false)
          : false;
        if (durableId) {
          if (result.reason === "user" && !dismissedCard)
            store?.finish(durableId, null, "dismissed");
          else store?.interrupted(durableId);
        }
        return errorResult(
          dismissedCard
            ? "The user dismissed the pull request review card without approving it. Do not publish. The card stays open for them, and an approval or change request would reach you as their next message."
            : `The pull request review was cancelled (${result.reason}) without approval. Do not publish. Continue only independent work and report what remains blocked.`,
        );
      }

      const parsed = prApprovalResponseSchema.safeParse(result.value);
      if (!parsed.success) {
        if (durableId) store?.finish(durableId);
        return errorResult(
          "The pull request review response could not be read. Do not publish. Call RequestPullRequestApproval again.",
        );
      }
      if (
        parsed.data.decision === "changes_requested" &&
        !parsed.data.feedback?.trim() &&
        !parsed.data.attachments?.length
      ) {
        return errorResult(
          "The user requested changes without providing feedback. Do not publish.",
        );
      }

      let response = parsed.data;
      try {
        if (response.attachments?.length) {
          const thread = await bb.sdk.threads.get({ threadId: ctx.threadId });
          const copied = await copyAttachmentsList(
            bb,
            thread.projectId,
            response.attachments,
          );
          response = { ...response, attachments: copied };
        }
      } catch (error) {
        if (durableId) store?.finish(durableId);
        return errorResult(
          `The review's attachments could not be copied into this project (${error instanceof Error ? error.message : String(error)}). Ask the user to attach them again.`,
        );
      }

      const toolResult = buildPrApprovalToolResult(payload, response);
      try {
        const attachmentParts = await attachmentContentParts(
          bb,
          toolResult.attachments ?? [],
        );
        if (durableId) store?.finish(durableId, toolResult, "answered");
        return {
          content: [
            { type: "text", text: JSON.stringify(toolResult) },
            ...attachmentParts,
          ],
        };
      } catch (error) {
        if (durableId) store?.finish(durableId);
        return errorResult(
          `The review's attachments could not be read for the agent (${error instanceof Error ? error.message : String(error)}). Ask the user to attach them again.`,
        );
      }
    },
  });
}
