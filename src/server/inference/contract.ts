import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { usageSchema } from "../../domain/trace.ts";
import { PRESENTATION_LIMITS } from "../../domain/postTurn/limits.ts";
import { THREAD_EMBEDDING_BATCH_SIZE } from "../../domain/threadEmbeddings.ts";
import {
  GITHUB_CONTEXT_MAX_URLS,
  githubContextLookupSchema,
} from "../../domain/githubContext.ts";
import {
  PULL_REQUEST_BATCH_SIZE,
  pullRequestLookupSchema,
} from "../../domain/pullRequests.ts";
import {
  existingPendingReviewSchema,
  prReviewCodeSchema,
  prReviewTargetSchema,
} from "../prReview/contracts.ts";
import { prApprovalCodeEvidenceSchema } from "../prApproval/contracts.ts";
import {
  COMMIT_SHA_PATTERN,
  commitMetadataSchema,
} from "../../domain/commit.ts";
import {
  documentWorkstreamSchema,
  presentationInteractiveFormSchema,
  presentationPriorEnhancedResponseSchema,
  presentationPullRequestSchema,
  presentationRecapSchema,
} from "../../domain/postTurn/message.ts";

/** RPC between the plugin server and its `bb.host` entry on the machine. */
export const hostContract = defineRpcContract({
  complete: {
    input: z
      .object({
        prompt: z.string().max(320_000),
        reasoningLevel: z.string().min(1).max(50).optional(),
        outputSchema: z.record(z.string(), z.unknown()).optional(),
        serviceTier: z.string().min(1).max(50).optional(),
        maxTokens: z.number().int().min(1024).max(32768).optional(),
        model: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+$/)
          .max(100),
      })
      .strict(),
    output: z.object({
      text: z.string().max(200_000),
      usage: usageSchema,
      // Optional so a host bundle built before reasoning capture still answers.
      reasoning: z.string().max(200_000).nullable().optional(),
      stopReason: z.string().max(100).nullable().optional(),
    }),
  },
  /**
   * Evaluates independent boolean predicates over shared JSON state via AI
   * Gateway's System One decision endpoint, using Pi's AI Gateway key on this
   * machine.
   */
  classifySystemOne: {
    input: z
      .object({
        model: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+$/)
          .max(100),
        state: z.record(z.string(), z.unknown()),
        questions: z.record(
          z.string(),
          z
            .object({
              type: z.literal("noul"),
              instructions: z.string().min(1).max(2_000),
              criteria: z
                .object({
                  true: z.string().min(1).max(2_000),
                  false: z.string().min(1).max(2_000),
                })
                .strict(),
            })
            .strict(),
        ),
      })
      .strict(),
    output: z.object({
      probabilities: z.record(z.string(), z.number().finite().min(0).max(1)),
      usage: usageSchema,
      refused: z.array(z.string()).optional(),
      parseError: z.string().max(4_000).optional(),
    }),
  },
  /**
   * Computes dense text embeddings via AI Gateway using Pi's AI Gateway key
   * on this machine.
   */
  embed: {
    input: z
      .object({
        model: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+$/)
          .max(100),
        inputs: z
          .array(z.string().min(1).max(8_000))
          .min(1)
          .max(THREAD_EMBEDDING_BATCH_SIZE),
        dimensions: z.number().int().min(64).max(4096).optional(),
      })
      .strict(),
    output: z.object({
      vectors: z.array(z.array(z.number().finite()).min(1)),
      usage: usageSchema,
    }),
  },
  /**
   * Reads pull requests from GitHub with this machine's `gh` login: one
   * lookup per URL, in order, each a pull request or a failure that names its
   * cause. Nothing is written to GitHub.
   */
  readPullRequests: {
    input: z
      .object({
        hostname: z.string().min(3).max(255),
        urls: z.array(z.string().max(2048)).min(1).max(PULL_REQUEST_BATCH_SIZE),
      })
      .strict(),
    output: z.object({
      results: z.array(pullRequestLookupSchema).max(PULL_REQUEST_BATCH_SIZE),
    }),
  },
  /**
   * Reads lightweight pull request and issue metadata from GitHub with this
   * machine's `gh` login, to give new-thread classification context about URLs
   * in a prompt. Nothing is written to GitHub.
   */
  readGitHubContext: {
    input: z
      .object({
        hostname: z.string().min(3).max(255),
        urls: z.array(z.string().max(2048)).min(1).max(GITHUB_CONTEXT_MAX_URLS),
      })
      .strict(),
    output: z.object({
      results: z.array(githubContextLookupSchema).max(GITHUB_CONTEXT_MAX_URLS),
    }),
  },
  readPrReviewCode: {
    input: z.strictObject({
      workspacePath: z.string().min(1).max(2000),
      path: z.string().min(1).max(500),
      line: z.number().int().positive().optional(),
      side: z.enum(["LEFT", "RIGHT"]).optional(),
      ...prReviewTargetSchema.pick({
        headSha: true,
        baseSha: true,
        number: true,
      }).shape,
      currentHeadSha: z.string().max(40).nullable().optional(),
    }),
    output: prReviewCodeSchema,
  },
  readReviewTriageCode: {
    input: z.strictObject({
      workspacePath: z.string().min(1).max(2000),
      path: z.string().min(1).max(500),
      line: z.number().int().positive().optional(),
      side: z.enum(["LEFT", "RIGHT"]).optional(),
      headSha: z.string().min(7).max(40).optional(),
      baseSha: z.string().min(7).max(40).optional(),
      number: z.number().int().nonnegative().optional(),
    }),
    output: prReviewCodeSchema,
  },
  readReviewContext: {
    input: prReviewTargetSchema.pick({
      repository: true,
      number: true,
      url: true,
    }),
    output: z.object({
      currentHeadSha: z.string(),
      existingPendingReview: existingPendingReviewSchema.nullable(),
      /**
       * The reviewer's latest submitted review; absent from a machine running
       * an older reader, where a retry then refuses.
       */
      reviewer: z.object({ id: z.string(), login: z.string() }).optional(),
      latestSubmittedReview: z
        .object({
          id: z.string(),
          submittedAt: z.string(),
          url: z.string(),
          state: z.string().optional(),
          commitOid: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
  },
  /** Reads commits, diffstat, changed files, and push status in the checkout. */
  readBranchEvidence: {
    input: z
      .object({
        workspacePath: z.string().min(1).max(2000),
        base: z.string().min(1).max(300),
        head: z.string().min(1).max(300),
      })
      .strict(),
    output: z.object({
      evidence: prApprovalCodeEvidenceSchema.nullable(),
    }),
  },
  /**
   * Reads read-only git commit metadata (full SHA, subject, body, author,
   * date, parents, and GitHub commit URL from `origin`) in a local checkout.
   */
  readCommitMetadata: {
    input: z
      .object({
        workspacePath: z.string().min(1).max(2000),
        sha: z.string().regex(COMMIT_SHA_PATTERN),
      })
      .strict(),
    output: z.object({
      commit: commitMetadataSchema.nullable(),
    }),
  },
  /**
   * Reads commit metadata, diffstat, and bounded file patches from GitHub via
   * the machine's `gh` CLI when a commit link is not in the local checkout.
   */
  readGitHubCommit: {
    input: z
      .object({
        hostname: z.string().min(1).max(255),
        url: z.string().url().max(2048),
      })
      .strict(),
    output: z.object({
      commit: commitMetadataSchema.nullable(),
    }),
  },
  /**
   * Composes one enhanced response document on this machine via structured
   * output. The server validates the returned document again before storing it.
   */
  present: {
    input: z
      .object({
        model: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+$/)
          .max(100),
        response: z.string().min(1).max(PRESENTATION_LIMITS.responseChars),
        title: z.string().max(PRESENTATION_LIMITS.titleChars),
        goal: z
          .string()
          .max(PRESENTATION_LIMITS.goalChars)
          .nullable()
          .optional(),
        digest: z
          .string()
          .max(PRESENTATION_LIMITS.digestChars)
          .nullable()
          .optional(),
        recentRequests: z
          .array(z.string().max(PRESENTATION_LIMITS.recentRequestChars))
          .max(PRESENTATION_LIMITS.recentRequests)
          .optional(),
        priorEnhancedResponses: z
          .array(presentationPriorEnhancedResponseSchema)
          .max(PRESENTATION_LIMITS.priorEnhancedResponses)
          .optional(),
        pullRequests: z
          .array(presentationPullRequestSchema)
          .max(PRESENTATION_LIMITS.pullRequests)
          .optional(),
        workstream: documentWorkstreamSchema.nullable(),
        workspaceRoot: z.string().max(1_024).nullable().optional(),
        userPrompt: z
          .string()
          .max(PRESENTATION_LIMITS.userPromptChars)
          .nullable()
          .optional(),
        isFirstTurn: z.boolean().optional(),
        hasSlackTrigger: z.boolean().optional(),
        hasPullRequestTrigger: z.boolean().optional(),
        interactiveForm: presentationInteractiveFormSchema
          .nullable()
          .optional(),
        recap: presentationRecapSchema.nullable().optional(),
      })
      .strict(),
    output: z.object({
      kind: z.enum(["document", "none", "failed"]),
      document: z.unknown().optional(),
      reason: z.string().max(2_000).nullable(),
      /** A `failed` composition whose model answered with nothing usable. */
      invalid: z.boolean().optional(),
      modelCalls: z.number().int().min(0),
      usage: usageSchema,
      /** Per-call trace details (Call 1 output, validation issues, retries). */
      attempts: z
        .array(
          z.object({
            call: z.number().int().min(1),
            durationMs: z.number().min(0),
            stopReason: z.string().max(100).nullable(),
            usage: usageSchema,
            response: z.string().max(40_000),
            issue: z.string().max(2_000).nullable(),
            validationIssues: z
              .array(
                z.object({
                  path: z.string().max(500),
                  message: z.string().max(1_000),
                }),
              )
              .max(50)
              .optional(),
          }),
        )
        .max(10)
        .optional(),
    }),
  },
});
