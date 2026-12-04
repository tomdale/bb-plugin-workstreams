import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  addPrReviewFindingToolInputSchema,
  addPrReviewFindingToolResultSchema,
  prReviewApprovalToolInputSchema,
  prReviewResponseSchema,
  PR_REVIEW_ADD_FINDING_TOOL_NAME,
  PR_REVIEW_APPROVAL_TOOL_NAME,
  PR_REVIEW_RENDERER_ID,
  type PrReviewSession,
  type PrReviewTarget,
  type PrReviewPayload,
} from "./contracts.ts";
import {
  PR_REVIEW_ADD_FINDING_INSTRUCTIONS,
  PR_REVIEW_ADD_FINDING_TOOL_DESCRIPTION,
  PR_REVIEW_APPROVAL_INSTRUCTIONS,
  PR_REVIEW_APPROVAL_TOOL_DESCRIPTION,
} from "./tool-definition.ts";
import {
  buildPrReviewInteractionTitle,
  buildPrReviewPayload,
  buildPrReviewToolResult,
  describePrReviewSubmission,
} from "./translate.ts";
import type { PrReviewSessionStore } from "./session-store.ts";
import type { QuestionStore } from "../questions/store.ts";

export function parseReviewAnswer(
  sessionStore: PrReviewSessionStore,
  threadId: string,
  payload: PrReviewPayload,
  value: unknown,
) {
  const session = sessionStore.require(threadId, payload.session);
  if (session.status !== "awaiting_review")
    throw new Error("This review is no longer awaiting approval");
  const response = prReviewResponseSchema.parse(value);
  const result = buildPrReviewToolResult(session, response);
  return { session, response, result };
}
const content = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
const failure = (e: unknown) => ({
  isError: true,
  content: [
    {
      type: "text" as const,
      text: `${e instanceof Error ? e.message : String(e)}. Do not post without approval.`,
    },
  ],
});
export function registerPrReviewTools({
  bb,
  store,
  sessionStore,
  lookupContext,
}: {
  bb: BbPluginApi;
  store: QuestionStore;
  sessionStore: PrReviewSessionStore;
  lookupContext?: (
    pr: PrReviewTarget,
    threadId: string,
    signal?: AbortSignal,
  ) => Promise<
    Pick<PrReviewSession, "existingPendingReview" | "currentHeadSha">
  >;
}) {
  bb.agents.registerTool({
    name: PR_REVIEW_ADD_FINDING_TOOL_NAME,
    parameters: addPrReviewFindingToolInputSchema,
    description: PR_REVIEW_ADD_FINDING_TOOL_DESCRIPTION,
    instructions: PR_REVIEW_ADD_FINDING_INSTRUCTIONS,
    async execute(input, { threadId }) {
      try {
        if (input.session) {
          const pending = store.pending(threadId)?.payload;
          if (
            pending &&
            "kind" in pending &&
            pending.kind === "pull-request-review" &&
            pending.session === input.session
          )
            throw new Error(
              "Wait for the current review before revising its findings",
            );
        }
        return content(
          addPrReviewFindingToolResultSchema.parse({
            kind: "pull-request-review-finding-added",
            ...sessionStore.addFinding({ ...input, threadId }),
            instruction:
              "Use this session ID for subsequent findings and final approval.",
          }),
        );
      } catch (e) {
        return failure(e);
      }
    },
  });
  bb.agents.registerTool({
    name: PR_REVIEW_APPROVAL_TOOL_NAME,
    parameters: prReviewApprovalToolInputSchema,
    description: PR_REVIEW_APPROVAL_TOOL_DESCRIPTION,
    instructions: PR_REVIEW_APPROVAL_INSTRUCTIONS,
    async execute(input, { threadId, signal }) {
      let id: string | undefined;
      let session: PrReviewSession | undefined;
      try {
        const [context, turn] = await Promise.all([
          lookupContext?.(input.pullRequest, threadId, signal).catch(
            () => undefined,
          ),
          store.latestTurn(threadId, signal),
        ]);
        if (signal?.aborted) throw new Error("Review cancelled");
        session = sessionStore.prepareForApproval({
          ...input,
          ...context,
          threadId,
        });
        const payload = buildPrReviewPayload(session);
        id = store.open(threadId, payload, turn);
        const wait = await bb.ui.requestInput(
          {
            threadId,
            rendererId: PR_REVIEW_RENDERER_ID,
            title: buildPrReviewInteractionTitle(
              input.pullRequest,
              payload.findingCount,
            ),
            payload: { ...payload, durableId: id },
            timeoutMs: 3600000,
            describeSubmission: (value) => {
              try {
                const { session, response } = parseReviewAnswer(
                  sessionStore,
                  threadId,
                  payload,
                  value,
                );
                return describePrReviewSubmission(session, response);
              } catch {
                return {};
              }
            },
          },
          { signal },
        );
        if (wait.outcome === "cancelled") {
          const superseded = store.takeSuperseded(id);
          const released = store.takeRelease(id);
          const dismissed = !superseded && (released || wait.reason === "user");
          if (!superseded) store.interrupted(id);
          return content(
            buildPrReviewToolResult(
              session,
              dismissed ? "dismissed" : "cancelled",
            ),
          );
        }
        if (store.pending(threadId)?.id !== id)
          throw new Error("Review was superseded");
        const { response, result } = parseReviewAnswer(
          sessionStore,
          threadId,
          payload,
          wait.value,
        );
        store.finishReview(id, threadId, { result, response });
        return content(result);
      } catch (e) {
        if (id) store.interrupted(id);
        if (session && id && store.pending(threadId)?.id === id)
          return failure(
            `${e instanceof Error ? e.message : String(e)}. The card remains open; retry with session ${session.session} to keep the user's decisions`,
          );
        return failure(e);
      }
    },
  });
}
