import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { relative, resolve, win32 } from "node:path";
import { promisify } from "node:util";
import { experimental_sanitizeInheritedChildProcessEnv as sanitizeEnv } from "@get-bb/plugin-sdk/host";
import type { PrReviewCode, PrReviewSide } from "../prReview/contracts.ts";
import {
  parseCommentableLines,
  readPrReviewCodeOnHost,
} from "../prReview/code.ts";

const exec = promisify(execFile);
const CODE_READ_TIMEOUT_MS = 10_000;
const MAX_FILE_BYTES = 256 * 1024;
const HEX_SHA = /^[a-f\d]{7,40}$/i;

export type ReviewTriageCodeRequest = {
  workspacePath: string;
  path: string;
  line?: number;
  side?: PrReviewSide;
  headSha?: string;
  baseSha?: string;
  number?: number;
};

function isSafeRelativePath(path: string): boolean {
  if (!path) return false;
  if (win32.isAbsolute(path) || path.startsWith("/")) return false;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)) return false;
  if (path.includes("\0")) return false;
  return !path
    .split("/")
    .some((segment) => !segment || segment === "." || segment === "..");
}

function emptyCode(path: string, error?: string): PrReviewCode {
  return {
    path,
    patch: null,
    files: { old: null, new: null },
    threads: [],
    commentable: { LEFT: [], RIGHT: [] },
    anchor: error
      ? { status: "unavailable", message: error }
      : { status: "current" },
    ...(error ? { error } : {}),
  };
}

/**
 * Reads diff and file contents for a triage item. Uses PR commit comparison
 * when `headSha` is available, and falls back to the live workspace checkout
 * (working-tree diff against HEAD or branch diff against the default branch)
 * for local audits and uncommitted edits.
 */
export async function readReviewTriageCodeOnHost(
  request: ReviewTriageCodeRequest,
  signal?: AbortSignal,
): Promise<PrReviewCode> {
  const { workspacePath, path, line, side, headSha, baseSha, number } = request;
  if (!isSafeRelativePath(path)) {
    return emptyCode(path, "Expected a repository-relative file path.");
  }

  if (headSha && HEX_SHA.test(headSha)) {
    const prCode = await readPrReviewCodeOnHost(
      {
        workspacePath,
        headSha,
        ...(baseSha && HEX_SHA.test(baseSha) ? { baseSha } : {}),
        number: number ?? 0,
        path,
        ...(line !== undefined ? { line, side: side ?? "RIGHT" } : {}),
      },
      signal,
    );
    if (
      !prCode.error ||
      prCode.files.old !== null ||
      prCode.files.new !== null ||
      prCode.patch
    ) {
      return prCode;
    }
  }

  const stop = AbortSignal.any([
    AbortSignal.timeout(CODE_READ_TIMEOUT_MS),
    ...(signal ? [signal] : []),
  ]);

  const runGit = async (args: string[], maxBuffer = 2 * 1024 * 1024) =>
    (
      await exec(
        "git",
        [
          "--no-replace-objects",
          "-c",
          "diff.external=",
          "-c",
          "core.fsmonitor=false",
          ...args,
        ],
        {
          cwd: workspacePath,
          signal: stop,
          killSignal: "SIGKILL",
          maxBuffer,
          encoding: "buffer",
          env: {
            ...sanitizeEnv({
              env: process.env,
              shellPath: process.env.PATH ?? "",
            }),
            GIT_NO_LAZY_FETCH: "1",
            GIT_LITERAL_PATHSPECS: "0",
            GIT_TERMINAL_PROMPT: "0",
          },
        },
      )
    ).stdout;

  const readBlob = async (ref: string): Promise<string | null> => {
    try {
      const bytes = await runGit(
        ["cat-file", "blob", `${ref}:${path}`],
        MAX_FILE_BYTES,
      );
      return bytes.includes(0) ? null : bytes.toString("utf8");
    } catch {
      return null;
    }
  };

  let nextText: string | null = null;
  try {
    const rootReal = await realpath(workspacePath);
    const fullPath = resolve(rootReal, path);
    const rel = relative(rootReal, fullPath);
    if (!rel.startsWith("..") && !win32.isAbsolute(rel)) {
      const targetReal = await realpath(fullPath);
      const targetRel = relative(rootReal, targetReal);
      if (!targetRel.startsWith("..") && !win32.isAbsolute(targetRel)) {
        const info = await stat(targetReal);
        if (info.isFile() && info.size <= MAX_FILE_BYTES) {
          const bytes = await readFile(targetReal);
          if (!bytes.includes(0)) nextText = bytes.toString("utf8");
        }
      }
    }
  } catch {
    /* File may have been deleted or not exist yet in the working tree. */
  }

  let patch = "";
  let oldText: string | null = null;
  try {
    patch = (
      await runGit([
        "-c",
        "diff.suppressBlankEmpty=false",
        "-c",
        "diff.interHunkContext=0",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--full-index",
        "-U3",
        "HEAD",
        "--",
        `:(top,literal)${path}`,
      ])
    ).toString("utf8");
    if (patch.trim().length > 0) {
      oldText = await readBlob("HEAD");
    } else {
      const defaultRef = (
        await runGit([
          "symbolic-ref",
          "--quiet",
          "refs/remotes/origin/HEAD",
        ]).catch(() => Buffer.alloc(0))
      )
        .toString("utf8")
        .trim();
      for (const ref of [defaultRef, "origin/main", "origin/master"]) {
        if (!ref) continue;
        const base = (
          await runGit(["merge-base", ref, "HEAD"]).catch(() => Buffer.alloc(0))
        )
          .toString("utf8")
          .trim();
        if (!HEX_SHA.test(base)) continue;
        const branchPatch = (
          await runGit([
            "-c",
            "diff.suppressBlankEmpty=false",
            "-c",
            "diff.interHunkContext=0",
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--full-index",
            "-U3",
            `${base}..HEAD`,
            "--",
            `:(top,literal)${path}`,
          ]).catch(() => Buffer.alloc(0))
        ).toString("utf8");
        if (branchPatch.trim().length > 0) {
          patch = branchPatch;
          oldText = await readBlob(base);
        }
        break;
      }
    }
  } catch {
    if (stop.aborted && !signal?.aborted) {
      return emptyCode(
        path,
        "Timed out reading the checkout from git. Try again.",
      );
    }
  }

  if (oldText === null && nextText === null) {
    return emptyCode(
      path,
      `Cannot display ${path}. Check the path and file size in the checkout.`,
    );
  }

  return {
    path,
    patch: patch || null,
    files: { old: oldText, new: nextText },
    threads: [],
    commentable: patch ? parseCommentableLines(patch) : { LEFT: [], RIGHT: [] },
    anchor: { status: "current" },
  };
}
