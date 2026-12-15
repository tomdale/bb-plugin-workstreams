import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  REVIEW_TRIAGE_RENDERER_ID,
  REVIEW_TRIAGE_TOOL_NAME,
  reviewTriageResponseSchema,
  reviewTriageToolInputSchema,
  type ReviewTriagePayload,
  type ReviewTriageSession,
} from "./contracts.ts";
import {
  REVIEW_TRIAGE_INSTRUCTIONS,
  REVIEW_TRIAGE_TOOL_DESCRIPTION,
} from "./tool-definition.ts";
import {
  buildReviewTriageInteractionTitle,
  buildReviewTriagePayload,
  buildReviewTriageToolResult,
  describeReviewTriageSubmission,
} from "./translate.ts";
import type { ReviewTriageSessionStore } from "./session-store.ts";
import {
  AWAITING_USER_RESULT_TEXT,
  type QuestionStore,
} from "../questions/store.ts";

export function parseReviewTriageAnswer(
  sessionStore: ReviewTriageSessionStore,
  threadId: string,
  payload: ReviewTriagePayload,
  value: unknown,
  watchByDefault = true,
) {
  const session = sessionStore.require(threadId, payload.session);
  if (session.status !== "awaiting_review") {
    throw new Error("This triage session is no longer awaiting decisions");
  }
  const response = reviewTriageResponseSchema.parse(value);
  const result = buildReviewTriageToolResult(session, response, watchByDefault);
  return { session, response, result };
}

const failure = (error: unknown) => ({
  isError: true,
  content: [
    {
      type: "text" as const,
      text: `${error instanceof Error ? error.message : String(error)}. Do not post or apply changes without confirmation.`,
    },
  ],
});

export function registerReviewTriageTool({
  bb,
  store,
  sessionStore,
}: {
  bb: BbPluginApi;
  store: QuestionStore;
  sessionStore: ReviewTriageSessionStore;
}) {
  bb.agents.registerTool({
    name: REVIEW_TRIAGE_TOOL_NAME,
    parameters: reviewTriageToolInputSchema,
    description: REVIEW_TRIAGE_TOOL_DESCRIPTION,
    instructions: REVIEW_TRIAGE_INSTRUCTIONS,
    async execute(input, { threadId, signal }) {
      let session: ReviewTriageSession | undefined;
      try {
        const turn = await store.latestTurn(threadId, signal);
        if (signal?.aborted) throw new Error("Review triage cancelled");
        session = sessionStore.prepare({ ...input, threadId });
        const payload = buildReviewTriagePayload(session);
        await store.openInteraction({
          threadId,
          rendererId: REVIEW_TRIAGE_RENDERER_ID,
          title: buildReviewTriageInteractionTitle(session),
          payload,
          turnId: turn,
          timeoutMs: 3_600_000,
          keepOnOpenError: true,
          describeSubmission: (value) => {
            try {
              const { session: current, response } = parseReviewTriageAnswer(
                sessionStore,
                threadId,
                payload,
                value,
              );
              return describeReviewTriageSubmission(current, response);
            } catch {
              return {};
            }
          },
        });
        return {
          content: [{ type: "text" as const, text: AWAITING_USER_RESULT_TEXT }],
        };
      } catch (error) {
        const pending = store.pending(threadId);
        if (
          session &&
          pending &&
          "kind" in pending.payload &&
          pending.payload.kind === "review-triage" &&
          pending.payload.session === session.session
        ) {
          return failure(
            `${error instanceof Error ? error.message : String(error)}. The card remains open; retry with session ${session.session} to keep the user's decisions`,
          );
        }
        return failure(error);
      }
    },
  });
}
