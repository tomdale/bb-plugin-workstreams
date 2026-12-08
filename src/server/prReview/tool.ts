import { retryRefusal, type ReviewContext } from "./pending-snapshot.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  headsMatch,
  resolveCommentTarget,
} from "../../domain/prReviewAnchor.ts";
import {
  addPrReviewFindingToolInputSchema,
  addPrReviewFindingToolResultSchema,
  prReviewApprovalToolInputSchema,
  prReviewResponseSchema,
  PR_REVIEW_ADD_FINDING_TOOL_NAME,
  PR_REVIEW_APPROVAL_TOOL_NAME,
  PR_REVIEW_RENDERER_ID,
  type PrReviewCode,
  type PrReviewFindingInput,
  type PrReviewSession,
  type PrReviewStoredFinding,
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
import {
  AWAITING_USER_RESULT_TEXT,
  type QuestionStore,
} from "../questions/store.ts";

export function parseReviewAnswer(
  sessionStore: PrReviewSessionStore,
  threadId: string,
  payload: PrReviewPayload,
  value: unknown,
  watchByDefault = true,
) {
  const session = sessionStore.require(threadId, payload.session);
  if (session.status !== "awaiting_review")
    throw new Error("This review is no longer awaiting approval");
  const response = prReviewResponseSchema.parse(value);
  const result = buildPrReviewToolResult(session, response, watchByDefault);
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

function movedHeadConflict(
  pr: PrReviewTarget,
  context: ReviewContext | undefined,
  hasSession: boolean,
): string | null {
  if (context?.headSource !== "github" || !context.currentHeadSha) return null;
  if (headsMatch(pr.headSha, context.currentHeadSha)) return null;
  return `Pull request ${pr.repository}#${pr.number} head moved from ${pr.headSha} to ${context.currentHeadSha} on GitHub. Fetch the latest head, recheck your findings against ${context.currentHeadSha}, and open a new review session for ${context.currentHeadSha}${hasSession ? " without the old session ID" : ""}`;
}

function toFindingInput(stored: PrReviewStoredFinding): PrReviewFindingInput {
  const {
    previousBody: _previousBody,
    lastUserNote: _lastUserNote,
    addedAt: _addedAt,
    revision: _revision,
    ...input
  } = stored;
  return input;
}

type CodeLookup = (
  pr: PrReviewTarget,
  threadId: string,
  path: string,
  signal?: AbortSignal,
) => Promise<PrReviewCode | null>;

async function validateFindingsAgainstDiff({
  pr,
  threadId,
  incoming,
  existingSession,
  lookupCode,
  signal,
}: {
  pr: PrReviewTarget;
  threadId: string;
  incoming: readonly PrReviewFindingInput[];
  existingSession: PrReviewSession | null;
  lookupCode?: CodeLookup;
  signal?: AbortSignal;
}): Promise<{
  incoming: PrReviewFindingInput[];
  existingUpdates: PrReviewFindingInput[];
  adjustments: string[];
  conflicts: string[];
}> {
  if (!lookupCode) {
    return {
      incoming: [...incoming],
      existingUpdates: [],
      adjustments: [],
      conflicts: [],
    };
  }
  const incomingIds = new Set(incoming.map((f) => f.id));
  const existingToCheck = (existingSession?.findings ?? []).filter((f) => {
    if (incomingIds.has(f.id) || f.withdrawn) return false;
    const decision = existingSession?.decisions[f.id];
    if (decision?.decision === "skip" || decision?.comment) return false;
    return f.comment.target.kind !== "review_body";
  });
  const paths = new Set<string>();
  for (const f of incoming) {
    if (!f.withdrawn && f.comment.target.kind !== "review_body")
      paths.add(f.comment.target.path);
  }
  for (const f of existingToCheck) {
    if (f.comment.target.kind !== "review_body")
      paths.add(f.comment.target.path);
  }
  if (paths.size === 0) {
    return {
      incoming: [...incoming],
      existingUpdates: [],
      adjustments: [],
      conflicts: [],
    };
  }
  const codeByPath = new Map<string, PrReviewCode | null>();
  await Promise.all(
    [...paths].map(async (path) => {
      const code = await lookupCode(pr, threadId, path, signal).catch(
        () => null,
      );
      codeByPath.set(path, code);
    }),
  );
  if (signal?.aborted) throw new Error("Review cancelled");

  const adjustments: string[] = [];
  const conflicts: string[] = [];
  const resolvedIncoming = incoming.map((f) => {
    if (f.withdrawn || f.comment.target.kind === "review_body") return f;
    const code = codeByPath.get(f.comment.target.path);
    if (!code) return f;
    const resolved = resolveCommentTarget(f.comment, code);
    if (resolved.status === "adjusted") {
      adjustments.push(`${f.id}: ${resolved.reason}`);
      return { ...f, comment: { ...f.comment, target: resolved.target } };
    }
    if (resolved.status === "conflict") {
      conflicts.push(`Finding "${f.id}": ${resolved.reason}`);
    }
    return f;
  });

  const existingUpdates: PrReviewFindingInput[] = [];
  for (const f of existingToCheck) {
    if (f.comment.target.kind === "review_body") continue;
    const code = codeByPath.get(f.comment.target.path);
    if (!code) continue;
    const resolved = resolveCommentTarget(f.comment, code);
    if (resolved.status === "adjusted") {
      adjustments.push(`${f.id}: ${resolved.reason}`);
      existingUpdates.push({
        ...toFindingInput(f),
        comment: { ...f.comment, target: resolved.target },
      });
    } else if (resolved.status === "conflict") {
      conflicts.push(`Finding "${f.id}": ${resolved.reason}`);
    }
  }

  return {
    incoming: resolvedIncoming,
    existingUpdates,
    adjustments,
    conflicts,
  };
}

export function registerPrReviewTools({
  bb,
  store,
  sessionStore,
  lookupContext,
  lookupCode,
  watchByDefault,
}: {
  bb: BbPluginApi;
  store: QuestionStore;
  sessionStore: PrReviewSessionStore;
  lookupContext?: (
    pr: PrReviewTarget,
    threadId: string,
    signal?: AbortSignal,
  ) => Promise<ReviewContext>;
  lookupCode?: CodeLookup;
  watchByDefault?: () => boolean;
}) {
  bb.agents.registerTool({
    name: PR_REVIEW_ADD_FINDING_TOOL_NAME,
    parameters: addPrReviewFindingToolInputSchema,
    description: PR_REVIEW_ADD_FINDING_TOOL_DESCRIPTION,
    instructions: PR_REVIEW_ADD_FINDING_INSTRUCTIONS,
    async execute(input, { threadId, signal }) {
      try {
        if (input.session) {
          sessionStore.require(threadId, input.session);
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
        const [context, checked] = await Promise.all([
          !input.session
            ? lookupContext?.(input.pullRequest, threadId, signal).catch(
                () => undefined,
              )
            : Promise.resolve(undefined),
          validateFindingsAgainstDiff({
            pr: input.pullRequest,
            threadId,
            incoming: [input.finding],
            existingSession: null,
            lookupCode,
            signal,
          }),
        ]);
        if (signal?.aborted) throw new Error("Review cancelled");
        const headConflict = movedHeadConflict(
          input.pullRequest,
          context,
          false,
        );
        if (headConflict) throw new Error(headConflict);
        if (checked.conflicts.length > 0)
          throw new Error(checked.conflicts[0]!);
        const finding = checked.incoming[0]!;
        const adjusted = checked.adjustments[0];
        return content(
          addPrReviewFindingToolResultSchema.parse({
            kind: "pull-request-review-finding-added",
            ...sessionStore.addFinding({ ...input, finding, threadId }),
            ...(adjusted ? { adjusted } : {}),
            instruction: adjusted
              ? `${adjusted} Use this session ID for subsequent findings and final approval.`
              : "Use this session ID for subsequent findings and final approval.",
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
      let session: PrReviewSession | undefined;
      try {
        if (!input.session && !input.findings)
          throw new Error("Provide a session or findings");
        const existingSession = input.session
          ? sessionStore.require(threadId, input.session)
          : null;
        const [context, turn, checked] = await Promise.all([
          lookupContext?.(input.pullRequest, threadId, signal).catch(
            () => undefined,
          ),
          store.latestTurn(threadId, signal),
          validateFindingsAgainstDiff({
            pr: input.pullRequest,
            threadId,
            incoming: input.findings ?? [],
            existingSession,
            lookupCode,
            signal,
          }),
        ]);
        if (signal?.aborted) throw new Error("Review cancelled");
        if (input.submissionError) {
          if (!input.session)
            throw new Error(
              "A failed submit is retried with the session of the card the user approved; pass session",
            );
          const refusal = retryRefusal(context, existingSession!);
          if (refusal) throw new Error(refusal);
        }
        const headConflict = movedHeadConflict(
          input.pullRequest,
          context,
          Boolean(input.session),
        );
        if (headConflict) throw new Error(headConflict);
        if (checked.conflicts.length > 0) {
          throw new Error(
            `Cannot open review card because ${checked.conflicts.length === 1 ? "1 finding has an invalid comment target" : `${checked.conflicts.length} findings have invalid comment targets`}:\n${checked.conflicts.map((c) => `- ${c}`).join("\n")}`,
          );
        }
        const mergedFindings =
          checked.incoming.length > 0 || checked.existingUpdates.length > 0
            ? [...checked.incoming, ...checked.existingUpdates]
            : input.findings;
        session = sessionStore.prepareForApproval({
          ...input,
          ...(mergedFindings !== undefined ? { findings: mergedFindings } : {}),
          ...context,
          threadId,
        });
        const payload = buildPrReviewPayload(session);
        await store.openInteraction({
          threadId,
          rendererId: PR_REVIEW_RENDERER_ID,
          title: buildPrReviewInteractionTitle(
            input.pullRequest,
            payload.findingCount,
          ),
          payload,
          turnId: turn,
          timeoutMs: 3600000,
          keepOnOpenError: true,
          describeSubmission: (value) => {
            try {
              const watch = watchByDefault?.() ?? true;
              const { session, response } = parseReviewAnswer(
                sessionStore,
                threadId,
                payload,
                value,
                watch,
              );
              return describePrReviewSubmission(session, response, watch);
            } catch {
              return {};
            }
          },
        });
        const text =
          checked.adjustments.length > 0
            ? `${AWAITING_USER_RESULT_TEXT}\n\nAdjusted comment targets to match the PR diff:\n${checked.adjustments.map((item) => `- ${item}`).join("\n")}`
            : AWAITING_USER_RESULT_TEXT;
        return {
          content: [{ type: "text" as const, text }],
        };
      } catch (e) {
        const pending = store.pending(threadId);
        if (
          session &&
          pending &&
          "kind" in pending.payload &&
          pending.payload.kind === "pull-request-review" &&
          pending.payload.session === session.session
        )
          return failure(
            `${e instanceof Error ? e.message : String(e)}. The card remains open; retry with session ${session.session} to keep the user's decisions`,
          );
        return failure(e);
      }
    },
  });
}
