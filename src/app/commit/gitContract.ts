/**
 * Subset of `bb--git`'s RPC contract used by the Commit side-panel tab to read
 * one commit's changed files, initial patches, and on-demand unified diff.
 */
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COMMIT_SHA_PATTERN } from "../../domain/commit.ts";

const commitTargetSchema = z.object({
  type: z.literal("commit"),
  sha: z.string().regex(COMMIT_SHA_PATTERN),
});

export const gitCommitFileSchema = z.object({
  path: z.string(),
  previousPath: z.string().nullable(),
  changeKind: z.enum([
    "added",
    "modified",
    "deleted",
    "renamed",
    "copied",
    "type_changed",
  ]),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  binary: z.boolean(),
  origin: z.enum(["tracked", "untracked"]),
  loadMode: z.enum(["auto", "on_demand", "too_large"]),
  revision: z.string().min(1),
});
export type GitCommitFile = z.infer<typeof gitCommitFileSchema>;

const initialPatchSchema = z.object({
  path: z.string(),
  patch: z.string(),
  truncated: z.boolean(),
});

const nonGitSchema = z.object({
  outcome: z.literal("not_applicable"),
  reason: z.literal("non_git_environment"),
  message: z.string(),
});

const unavailableSchema = z.object({
  outcome: z.literal("unavailable"),
  failure: z.object({
    code: z.string(),
    workspacePath: z.string(),
    message: z.string(),
  }),
});

export const gitCommitContract = defineRpcContract({
  files: {
    input: z
      .object({
        environmentId: z.string().min(1),
        target: commitTargetSchema,
        ignoreWhitespace: z.boolean(),
      })
      .strict(),
    output: z.union([
      z.object({
        outcome: z.literal("available"),
        files: z.array(gitCommitFileSchema),
        truncated: z.boolean(),
        shortstat: z.string(),
        mergeBaseRef: z.string().nullable(),
        initialPatches: z.array(initialPatchSchema),
      }),
      nonGitSchema,
      unavailableSchema,
    ]),
  },
  diff: {
    input: z
      .object({
        environmentId: z.string().min(1),
        target: commitTargetSchema,
        maxDiffBytes: z.number().int().min(1).max(2_097_152).optional(),
        maxFileListBytes: z.number().int().min(1).max(262_144).optional(),
      })
      .strict(),
    output: z.union([
      z.object({
        outcome: z.literal("available"),
        diff: z.object({
          diff: z.string(),
          truncated: z.boolean(),
          shortstat: z.string(),
          files: z.string(),
        }),
      }),
      nonGitSchema,
      unavailableSchema,
    ]),
  },
});
