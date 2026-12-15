/**
 * Workstreams' `bb.host` entry: isolated AI Gateway work on the machine, with
 * the AI Gateway key Pi already has there. `complete` runs one tool-free
 * completion; `present` runs one bounded enhanced-response composition (see
 * `presentation/`). No new credentials are stored, and no fallback model is
 * tried.
 */
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk";
import { hostContract } from "./contract.ts";
import {
  gatewayComplete,
  gatewayEmbed,
  gatewayKey,
  gatewaySystemOne,
} from "./gateway.ts";
import { presentOnHost } from "./presentation/host.ts";
import { readGitHubContextOnHost } from "../githubContext/host.ts";
import { readPullRequestsOnHost } from "../pullRequests/host.ts";
import { readBranchEvidence, runGit } from "../prApproval/gitEvidence.ts";
import { readPrReviewCodeOnHost } from "../prReview/code.ts";
import { readReviewTriageCodeOnHost } from "../reviewTriage/code.ts";
import { readReviewContext } from "../prReview/pending-review.ts";
import {
  readCommitMetadata,
  readGitHubCommitMetadata,
} from "../commitMetadata.ts";

const NO_KEY =
  "Analysis failed: no AI Gateway key on this machine. Sign Pi in to Vercel AI Gateway. No fallback model was used.";
const FAILURE =
  "Analysis failed. Check Pi's AI Gateway authentication on this machine. No fallback model was used.";
const TIMEOUT_MS = 90_000;

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    readPullRequests: async ({ hostname, urls }, ctx) => ({
      results: await readPullRequestsOnHost({ hostname, urls }, ctx.signal),
    }),
    readGitHubContext: async ({ hostname, urls }, ctx) => ({
      results: await readGitHubContextOnHost({ hostname, urls }, ctx.signal),
    }),
    readBranchEvidence: async ({ workspacePath, base, head }, ctx) => ({
      evidence: await readBranchEvidence(
        runGit,
        { workspacePath, base, head },
        ctx.signal,
      ),
    }),
    readPrReviewCode: (input, ctx) => readPrReviewCodeOnHost(input, ctx.signal),
    readReviewTriageCode: (input, ctx) =>
      readReviewTriageCodeOnHost(input, ctx.signal),
    readReviewContext: (input, ctx) => readReviewContext(input, ctx.signal),
    readCommitMetadata: async ({ workspacePath, sha }, ctx) => ({
      commit: await readCommitMetadata(
        runGit,
        { workspacePath, sha },
        ctx.signal,
      ),
    }),
    readGitHubCommit: async ({ hostname, url }, ctx) => ({
      commit: await readGitHubCommitMetadata({ hostname, url }, ctx.signal),
    }),
    present: async (
      {
        model,
        response,
        title,
        goal,
        digest,
        recentRequests,
        priorEnhancedResponses,
        pullRequests,
        workstream,
        workspaceRoot,
        userPrompt,
        isFirstTurn,
        hasSlackTrigger,
        hasPullRequestTrigger,
        interactiveForm,
        recap,
      },
      ctx,
    ) => {
      const outcome = await presentOnHost({
        input: {
          response,
          title,
          goal: goal ?? null,
          digest: digest ?? null,
          ...(recentRequests?.length ? { recentRequests } : {}),
          ...(priorEnhancedResponses?.length ? { priorEnhancedResponses } : {}),
          ...(pullRequests?.length ? { pullRequests } : {}),
          workstream,
          workspaceRoot: workspaceRoot ?? null,
          userPrompt: userPrompt ?? null,
          ...(isFirstTurn ? { isFirstTurn: true } : {}),
          ...(hasSlackTrigger ? { hasSlackTrigger: true } : {}),
          ...(hasPullRequestTrigger ? { hasPullRequestTrigger: true } : {}),
          ...(interactiveForm ? { interactiveForm } : {}),
          recap: recap ?? null,
        },
        model,
        signal: ctx.signal,
      });
      return {
        kind: outcome.kind,
        ...(outcome.kind === "document" ? { document: outcome.document } : {}),
        reason: outcome.kind === "document" ? null : outcome.reason,
        ...(outcome.kind === "failed" && outcome.invalid
          ? { invalid: true }
          : {}),
        modelCalls: outcome.modelCalls,
        usage: outcome.usage,
        attempts: outcome.attempts.map((attempt) => ({
          call: attempt.call,
          durationMs: attempt.durationMs,
          stopReason: attempt.stopReason,
          usage: attempt.usage,
          response:
            attempt.response.length <= 40_000
              ? attempt.response
              : attempt.response.slice(0, 40_000),
          issue: attempt.issue,
          ...(attempt.validationIssues
            ? {
                validationIssues: attempt.validationIssues
                  .slice(0, 50)
                  .map(({ path, message }) => ({ path, message })),
              }
            : {}),
        })),
      };
    },
    embed: async ({ model, inputs, dimensions }, ctx) => {
      const apiKey = await gatewayKey();
      if (!apiKey) throw new Error(NO_KEY);
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]);
      try {
        return await gatewayEmbed({
          model,
          inputs,
          ...(dimensions !== undefined ? { dimensions } : {}),
          apiKey,
          signal,
        });
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        throw new Error(
          signal.aborted
            ? "Embedding request timed out after 30 seconds. No fallback model was used."
            : error instanceof Error
              ? error.message
              : FAILURE,
          { cause: error },
        );
      }
    },
    classifySystemOne: async ({ model, state, questions }, ctx) => {
      const apiKey = await gatewayKey();
      if (!apiKey) throw new Error(NO_KEY);
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(15_000)]);
      try {
        return await gatewaySystemOne({
          model,
          state,
          questions,
          apiKey,
          signal,
        });
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        throw new Error(
          signal.aborted
            ? "System One decision request timed out after 15 seconds. No fallback model was used."
            : error instanceof Error
              ? error.message
              : FAILURE,
          { cause: error },
        );
      }
    },
    complete: async (
      { prompt, model, maxTokens, reasoningLevel, serviceTier, outputSchema },
      ctx,
    ) => {
      const apiKey = await gatewayKey();
      if (!apiKey) throw new Error(NO_KEY);
      // The server aborts a call whose answer no longer matters (the draft
      // changed); that closes the gateway request instead of waiting on it.
      const signal = AbortSignal.any([
        ctx.signal,
        AbortSignal.timeout(TIMEOUT_MS),
      ]);
      try {
        return await gatewayComplete({
          prompt,
          model,
          maxTokens,
          reasoningLevel,
          outputSchema,
          serviceTier,
          apiKey,
          signal,
        });
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        throw new Error(
          signal.aborted
            ? "Model request timed out after 90 seconds. No fallback model was used."
            : error instanceof Error
              ? error.message
              : FAILURE,
          { cause: error },
        );
      }
    },
  },
});
