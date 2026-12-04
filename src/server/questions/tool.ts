/**
 * The AskUserQuestion tool: question cards for required user input. The
 * tool opens a BB interaction (so the thread reads as waiting and recaps
 * stand aside), and the app draws the card above the composer in the recap
 * card's place; see src/app/question/QuestionCard.tsx.
 */
import type { BbPluginApi, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import {
  ASK_USER_QUESTION_RENDERER_ID,
  interactionResponseSchema,
  toolInputSchema,
} from "./contracts.ts";
import { QUESTION_INSTRUCTIONS, TOOL_DESCRIPTION } from "./tool-definition.ts";
import {
  assertInteractionPayloadFits,
  buildInteractionPayload,
  buildInteractionTitle,
  buildToolResult,
  describeAnswers,
  validateToolInput,
} from "./translate.ts";
import { AWAITING_USER_RESULT_TEXT, type QuestionStore } from "./store.ts";

export const TOOL_NAME = "AskUserQuestion";

const QUESTION_TIMEOUT_MS = 60 * 60 * 1000;

function errorResult(message: string): PluginAgentToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export function registerQuestionTool(
  bb: BbPluginApi,
  store: QuestionStore,
): void {
  bb.agents.registerTool({
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    presentation: {
      label: {
        pending: "Awaiting your answer",
        completed: "Received an answer",
      },
      icon: { glyph: "MessageQuestion" },
      suppress: false,
    },
    parameters: toolInputSchema,
    async execute(input, ctx) {
      const invalid = validateToolInput(input);
      if (invalid !== null) return errorResult(invalid);

      const payload = buildInteractionPayload(input);
      try {
        assertInteractionPayloadFits(payload);
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error),
        );
      }
      if (ctx.signal?.aborted) {
        return errorResult(
          "The question was cancelled before it could be shown. Missing input remains unresolved. Continue only independent work and report what remains blocked.",
        );
      }

      const turnId = await store.latestTurn(ctx.threadId, ctx.signal);
      if (ctx.signal?.aborted) {
        return errorResult(
          "The question was cancelled before it could be shown. Missing input remains unresolved. Continue only independent work and report what remains blocked.",
        );
      }

      try {
        await store.openInteraction({
          threadId: ctx.threadId,
          rendererId: ASK_USER_QUESTION_RENDERER_ID,
          title: buildInteractionTitle(payload),
          payload,
          turnId,
          timeoutMs: QUESTION_TIMEOUT_MS,
          presentation: {
            label: { pending: "Awaiting your answer", completed: "Answered" },
            icon: { glyph: "MessageQuestion" },
          },
          describeSubmission: (value) => {
            const parsed = interactionResponseSchema.safeParse(value);
            if (!parsed.success) return {};
            return describeAnswers(
              payload,
              buildToolResult(payload, parsed.data),
            );
          },
        });
      } catch (error) {
        return errorResult(
          `The question could not be shown (${error instanceof Error ? error.message : String(error)}). Only one prompt can await the user at a time; group related questions in one AskUserQuestion call. Missing input remains unresolved. Continue only independent work and report what remains blocked.`,
        );
      }

      return {
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      };
    },
  });
}

/**
 * The session's question tool and instructions. Providers with their own
 * question tool keep it and get only the instructions.
 */
export function questionConfig(nativeQuestions: boolean): {
  tools: string[];
  instructions: string;
} {
  return {
    tools: nativeQuestions ? [] : [TOOL_NAME],
    instructions: QUESTION_INSTRUCTIONS,
  };
}
