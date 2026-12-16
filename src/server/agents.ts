/** Question and recap tools and their per-session instructions. */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isWorkstreamsWorker } from "../domain/worker.ts";
import type { AgentRecaps } from "./recap.ts";
import { questionConfig } from "./questions/tool.ts";
import {
  PR_REVIEW_APPROVAL_TOOL_NAME,
  PR_REVIEW_ADD_FINDING_TOOL_NAME,
} from "./prReview/contracts.ts";
import { REVIEW_TRIAGE_TOOL_NAME } from "./reviewTriage/contracts.ts";
import { PR_APPROVAL_TOOL_NAME } from "./prApproval/contracts.ts";
import {
  registerWatchPullRequest,
  WATCH_PULL_REQUEST,
  WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS,
} from "./prWatch/tool.ts";
import type { PrWatchService } from "./prWatch/service.ts";
import {
  THREAD_RESPONSE_SKILL,
  THREAD_RESPONSE_INSTRUCTIONS,
  type ThreadAgentResponses,
} from "./postTurn/threadAgent.ts";
import type { responseMode } from "../domain/postTurn/prefs.ts";
import { RESPONSE_INSTRUCTIONS } from "../domain/postTurn/instructions.ts";
import {
  WORKSTREAMS_TODO_TOOL_NAME,
  registerWorkstreamsTodoTool,
} from "./todos/tool.ts";
import type { TodoStore } from "./todos/store.ts";
import type { WorkstreamStore } from "./workstreams.ts";

/**
 * Internal inference workers receive no tools or instructions. Side chats
 * receive question support; other threads also receive recap configuration. A
 * top-level thread with Enhanced responses enabled receives the plain Markdown
 * response contract.
 */
export function registerAgentInstructions(
  bb: BbPluginApi,
  recaps: AgentRecaps,
  presentation: {
    mode: () => ReturnType<typeof responseMode>;
    thread: ThreadAgentResponses;
  },
  watches: PrWatchService,
  watchPrByDefault: () => boolean = () => true,
  todos?: {
    store: TodoStore;
    workstreams: WorkstreamStore;
    enabled?: () => boolean;
  },
): void {
  registerWatchPullRequest(bb, watches);
  if (todos) registerWorkstreamsTodoTool(bb, todos);
  bb.agents.configure((context) => {
    if (isWorkstreamsWorker(context.pluginMetadata))
      return { tools: [], skills: [] };
    const sideChat =
      context.origin.kind === "fork" && context.origin.pluginId === "side-chat";
    const author =
      !sideChat && context.thread.parentThreadId === null
        ? presentation.mode()
        : "off";
    presentation.thread.configure(context.thread.id, author === "thread");
    const mode = recaps.configure(context.thread.id, !sideChat);
    const watchByDefault = !sideChat && watchPrByDefault();
    const todosEnabled =
      !sideChat && Boolean(todos && (todos.enabled?.() ?? true));
    const questions = questionConfig(
      context.provider.capabilities.supportsNativeUserQuestion,
    );
    return {
      tools: [
        ...questions.tools,
        ...(!sideChat
          ? [
              PR_APPROVAL_TOOL_NAME,
              PR_REVIEW_ADD_FINDING_TOOL_NAME,
              PR_REVIEW_APPROVAL_TOOL_NAME,
              REVIEW_TRIAGE_TOOL_NAME,
              WATCH_PULL_REQUEST,
              ...(todosEnabled ? [WORKSTREAMS_TODO_TOOL_NAME] : []),
            ]
          : []),
        ...mode.tools,
      ],
      skills: author === "thread" ? [THREAD_RESPONSE_SKILL] : [],
      instructions: [
        questions.instructions,
        !sideChat
          ? "Always track PRs you open or work on while open: bb workstreams pr track <url> [--role author|review|related]. This links the PR to this thread (several threads can link one PR); GitHub reads use the last machine that successfully read it. Inspect: bb workstreams pr list --json. Unlink from this thread: bb workstreams pr unlink <url>."
          : null,
        watchByDefault ? WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS : null,
        author !== "off" ? RESPONSE_INSTRUCTIONS : null,
        author === "thread" ? THREAD_RESPONSE_INSTRUCTIONS : null,
      ]
        .filter((text): text is string => text !== null)
        .join("\n\n"),
    };
  });
}
