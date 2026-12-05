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
  type PrApprovalCodeEvidence,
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
  AWAITING_USER_RESULT_TEXT,
  type QuestionStore,
} from "../questions/store.ts";

const PR_APPROVAL_TIMEOUT_MS = 60 * 60 * 1000;

export type ExistingPrLookup = (
  pr: Pick<PrApprovalDraft, "repository" | "number" | "url">,
  threadId: string,
  signal?: AbortSignal,
) => Promise<PrApprovalExisting | null> | PrApprovalExisting | null;

export type BranchEvidenceLookup = (
  pr: Pick<PrApprovalDraft, "base" | "head" | "repository">,
  threadId: string,
  signal?: AbortSignal,
) => Promise<PrApprovalCodeEvidence | null> | PrApprovalCodeEvidence | null;

/**
 * An update draft's pull request: its URL, or the github.com URL its
 * repository and number give.
 */
export function existingPrUrl(
  pr: Pick<PrApprovalDraft, "repository" | "number" | "url">,
): string | null {
  if (pr.url) return pr.url;
  return pr.number !== undefined &&
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(pr.repository)
    ? `https://github.com/${pr.repository}/pull/${pr.number}`
    : null;
}

function payloadByteLength(payload: PrApprovalPayload): number {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}

function errorResult(message: string): PluginAgentToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function enrichPayload(
  payload: PrApprovalPayload,
  lookupExisting: ExistingPrLookup | undefined,
  lookupEvidence: BranchEvidenceLookup | undefined,
  threadId: string,
  signal?: AbortSignal,
): Promise<PrApprovalPayload> {
  if (!lookupExisting && !lookupEvidence) return payload;

  const enrichedItems = await Promise.all(
    payload.pullRequests.map(async (pr) => {
      let next = pr;
      if (lookupExisting && pr.action === "update") {
        try {
          const existing = await lookupExisting(pr, threadId, signal);
          if (existing) {
            next = {
              ...next,
              existing,
              ...(next.draft === undefined && existing.draft !== undefined
                ? { draft: existing.draft }
                : {}),
            };
          }
        } catch {
          /* Best-effort baseline lookup. */
        }
      }
      if (
        lookupEvidence &&
        (next.commits === undefined ||
          next.stats === undefined ||
          next.files === undefined ||
          next.pushed === undefined)
      ) {
        try {
          const evidence = await lookupEvidence(next, threadId, signal);
          if (evidence) {
            next = {
              ...next,
              ...(next.commits === undefined && evidence.commits?.length
                ? { commits: evidence.commits }
                : {}),
              ...(next.stats === undefined && evidence.stats !== undefined
                ? { stats: evidence.stats }
                : {}),
              ...(next.files === undefined && evidence.files?.length
                ? { files: evidence.files }
                : {}),
              ...(next.pushed === undefined && evidence.pushed !== undefined
                ? { pushed: evidence.pushed }
                : {}),
            };
          }
        } catch {
          /* Best-effort local git inspection. */
        }
      }
      return next;
    }),
  );

  const candidate: PrApprovalPayload = {
    ...payload,
    pullRequests: enrichedItems,
  };
  if (payloadByteLength(candidate) <= MAX_INTERACTION_PAYLOAD_BYTES) {
    return candidate;
  }
  // If enriched file/commit lists push the card over BB's payload cap, keep
  // compact stats and update baselines first, then fall back to the base payload.
  const withoutLists: PrApprovalPayload = {
    ...payload,
    pullRequests: enrichedItems.map(
      ({ files: _f, commits: _c, ...rest }) => rest,
    ),
  };
  if (payloadByteLength(withoutLists) <= MAX_INTERACTION_PAYLOAD_BYTES) {
    return withoutLists;
  }
  return payload;
}

/**
 * Told the URLs of the existing pull requests an update card names, so the
 * thread can link them. It must return at once; the card does not wait.
 */
export type UpdatedPrNotice = (threadId: string, urls: string[]) => void;

export function registerPrApprovalTool(
  bb: BbPluginApi,
  store: QuestionStore,
  lookupExisting?: ExistingPrLookup,
  lookupEvidence?: BranchEvidenceLookup,
  onUpdate?: UpdatedPrNotice,
  watchByDefault?: () => boolean,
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
      const updated = basePayload.pullRequests.flatMap((pr) => {
        if (pr.action !== "update") return [];
        const url = existingPrUrl(pr);
        return url ? [url] : [];
      });
      if (updated.length > 0)
        try {
          onUpdate?.(ctx.threadId, updated);
        } catch {
          /* Linking is best effort and never holds the card. */
        }
      const payload = await enrichPayload(
        basePayload,
        lookupExisting,
        lookupEvidence,
        ctx.threadId,
        ctx.signal,
      );
      if (ctx.signal?.aborted) {
        return errorResult(
          "The pull request review was cancelled before it could be shown. Do not publish without approval.",
        );
      }

      const turnId = await store.latestTurn(ctx.threadId, ctx.signal);
      if (ctx.signal?.aborted) {
        return errorResult(
          "The pull request review was cancelled before it could be shown. Do not publish without approval.",
        );
      }

      try {
        await store.openInteraction({
          threadId: ctx.threadId,
          rendererId: PR_APPROVAL_RENDERER_ID,
          title: buildPrApprovalInteractionTitle(payload),
          payload,
          turnId,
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
              buildPrApprovalToolResult(
                payload,
                parsed.data,
                undefined,
                watchByDefault?.() ?? true,
              ),
            );
          },
        });
      } catch (error) {
        return errorResult(
          `The pull request review card could not be shown (${error instanceof Error ? error.message : String(error)}). Only one prompt can await the user at a time. Do not publish the pull request without approval.`,
        );
      }

      return {
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      };
    },
  });
}
