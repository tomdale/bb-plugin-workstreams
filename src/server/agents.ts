/** Question and recap tools, the reply block, and their per-session instructions. */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isWorkstreamsWorker } from "../domain/worker.ts";
import type { AgentRecaps } from "./recap.ts";
import { questionConfig } from "./questions/tool.ts";
import {
  PR_REVIEW_APPROVAL_TOOL_NAME,
  PR_REVIEW_ADD_FINDING_TOOL_NAME,
} from "./prReview/contracts.ts";
import { PR_APPROVAL_TOOL_NAME } from "./prApproval/contracts.ts";
import {
  registerWatchPullRequest,
  WATCH_PULL_REQUEST,
} from "./prWatch/tool.ts";
import type { PrWatchService } from "./prWatch/service.ts";
import { registerReplyExamples } from "./replyExamples.ts";
import { REPLY_EXAMPLES_TOOL } from "../domain/replyInstructions.ts";
import { RESPONSE_INSTRUCTIONS } from "../domain/postTurn/instructions.ts";

/**
 * Internal inference workers receive no tools or instructions. Side chats
 * receive question support; other threads also receive recap configuration. A
 * top-level thread in the Enhanced responses experiment gets the plain response
 * contract in place of the reply-block one, so its agent never writes a reply
 * block that would be drawn beside the enhanced document.
 */
export function registerAgentInstructions(
  bb: BbPluginApi,
  recaps: AgentRecaps,
  presentation: {
    appliesTo(thread: { parentThreadId: string | null }): boolean;
  },
  watches: PrWatchService,
): void {
  registerWatchPullRequest(bb, watches);
  registerReplyExamples(bb);
  bb.agents.configure((context) => {
    if (isWorkstreamsWorker(context.pluginMetadata))
      return { tools: [], skills: [] };
    const sideChat =
      context.origin.kind === "fork" && context.origin.pluginId === "side-chat";
    const mode = recaps.configure(context.thread.id, !sideChat);
    const presenting = !sideChat && presentation.appliesTo(context.thread);
    const questions = questionConfig(
      context.provider.capabilities.supportsNativeUserQuestion,
    );
    // The recap instructions travel with the recap tool. This text holds the
    // question guidance and, in a session that draws reply blocks, the reply
    // contract last: bb appends it after every tool section, and a rule about
    // where the reply goes is followed when it sits closest to the reply.
    return {
      tools: [
        ...questions.tools,
        ...(!sideChat
          ? [
              PR_APPROVAL_TOOL_NAME,
              PR_REVIEW_ADD_FINDING_TOOL_NAME,
              PR_REVIEW_APPROVAL_TOOL_NAME,
              WATCH_PULL_REQUEST,
            ]
          : []),
        ...mode.tools,
        ...(mode.structuredReplies && !presenting ? [REPLY_EXAMPLES_TOOL] : []),
      ],
      skills: [],
      instructions: [
        questions.instructions,
        !sideChat
          ? "Always track PRs you open or work on while open: bb workstreams pr track <url> [--role author|review|related]. This links the PR to this thread (several threads can link one PR); GitHub reads use the last machine that successfully read it. Inspect: bb workstreams pr list --json. Unlink from this thread: bb workstreams pr unlink <url>."
          : null,
        presenting ? RESPONSE_INSTRUCTIONS : mode.replyInstructions,
      ]
        .filter((text): text is string => text !== null)
        .join("\n\n"),
    };
  });
}
