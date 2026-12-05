import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { experimental_sanitizeInheritedChildProcessEnv as sanitizeEnv } from "@get-bb/plugin-sdk/host";
import type {
  PrReviewCode,
  PrReviewAnchorStatus,
  PrReviewSide,
} from "./contracts.ts";

const exec = promisify(execFile);
const CODE_READ_TIMEOUT_MS = 10_000;
const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
export function parseCommentableLines(
  patch: string,
): PrReviewCode["commentable"] {
  const lines: PrReviewCode["commentable"] = { LEFT: [], RIGHT: [] };
  let left = 0,
    right = 0,
    active = false;
  for (const row of patch.split("\n")) {
    const m = hunk.exec(row);
    if (m) {
      left = Number(m[1]);
      right = Number(m[3]);
      active = true;
      continue;
    }
    if (!active || row.startsWith("\\")) continue;
    switch (row[0]) {
      case " ":
        lines.LEFT.push(left++);
        lines.RIGHT.push(right++);
        break;
      case "-":
        lines.LEFT.push(left++);
        break;
      case "+":
        lines.RIGHT.push(right++);
        break;
      default:
        active = false;
    }
  }
  return lines;
}
function translateLine(
  line: number,
  patch: string,
  sha: string,
): PrReviewAnchorStatus {
  let delta = 0;
  for (const row of patch.split("\n")) {
    const m = hunk.exec(row);
    if (!m) continue;
    const start = Number(m[1]),
      removed = Number(m[2] ?? 1),
      added = Number(m[4] ?? 1);
    if (line < start || (!removed && line === start)) break;
    if (line < start + removed) return { status: "changed", changedIn: sha };
    delta += added - removed;
  }
  return delta
    ? { status: "moved", movedTo: line + delta }
    : { status: "current" };
}
export type PrReviewCodeRequest = {
  workspacePath: string;
  headSha: string;
  baseSha?: string;
  currentHeadSha?: string | null;
  number: number;
  path: string;
  line?: number;
  side?: PrReviewSide;
};
export async function readPrReviewCodeOnHost(
  {
    workspacePath,
    headSha,
    baseSha,
    currentHeadSha,
    number,
    path,
    line,
    side,
  }: PrReviewCodeRequest,
  signal?: AbortSignal,
): Promise<PrReviewCode> {
  const code: PrReviewCode = {
    path,
    patch: null,
    files: { old: null, new: null },
    threads: [],
    commentable: { LEFT: [], RIGHT: [] },
    anchor: { status: "current" },
  };
  const unavailable = (message: string) => ({
    ...code,
    error: message,
    anchor: { status: "unavailable" as const, message },
  });
  const hex = (v: string) => /^[a-f\d]{7,40}$/i.test(v);
  if (
    !path ||
    win32.isAbsolute(path) ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path) ||
    path.includes("\0") ||
    path.split("/").some((p) => p === ".." || p === "." || !p) ||
    ![
      headSha,
      ...(baseSha === undefined ? [] : [baseSha]),
      ...(currentHeadSha == null ? [] : [currentHeadSha]),
    ].every(hex)
  )
    return unavailable(
      "Expected a repository-relative path and hexadecimal commit IDs.",
    );
  const stop = AbortSignal.any([
    AbortSignal.timeout(CODE_READ_TIMEOUT_MS),
    ...(signal ? [signal] : []),
  ]);
  const run = async (args: string[], maxBuffer = 2 * 1024 * 1024) =>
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
  const comparison = async (
    from: string,
    to: string,
    requestedPath: string,
  ) => {
    // A single-file pathspec hides the source of a rename from Git.
    // On blob:none partial clones, rename scoring across unrelated deleted/added
    // files can fail when GIT_NO_LAZY_FETCH=1 blocks fetching their blobs; fall
    // back to the requested path unless the read timed out or was canceled
    // (missing commits still fail the scoped diff below).
    let oldPath = requestedPath,
      newPath = requestedPath;
    try {
      const names = (
        await run([
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--find-renames",
          "--diff-filter=R",
          "--name-status",
          "-z",
          from,
          to,
        ])
      )
        .toString()
        .split("\0");
      for (let i = 0; i + 2 < names.length; i += 3) {
        if (names[i + 1] === requestedPath || names[i + 2] === requestedPath) {
          oldPath = names[i + 1]!;
          newPath = names[i + 2]!;
          break;
        }
      }
    } catch (error) {
      if (stop.aborted) throw error;
    }
    const diff = async (context: number) =>
      (
        await run([
          "-c",
          "diff.suppressBlankEmpty=false",
          "-c",
          "diff.interHunkContext=0",
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          // Full blob OIDs skip find_unique_abbrev, which scans every packfile
          // index and takes seconds on large partial clones with many packs.
          "--full-index",
          "--find-renames",
          `-U${context}`,
          `${from}..${to}`,
          "--",
          ...Array.from(
            new Set([oldPath, newPath]),
            (p) => `:(top,literal)${p}`,
          ),
        ])
      ).toString();
    return { oldPath, newPath, diff };
  };
  const oversized = Symbol("oversized");
  const file = async (sha: string, path: string) => {
    try {
      const bytes = await run(
        ["cat-file", "blob", `${sha}:${path}`],
        256 * 1024,
      );
      return bytes.includes(0) ? null : bytes.toString();
    } catch (e) {
      return (e as NodeJS.ErrnoException).code ===
        "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        ? oversized
        : null;
    }
  };
  try {
    let tip = baseSha;
    if (!tip) {
      const defaultRef = (
        await run([
          "symbolic-ref",
          "--quiet",
          "refs/remotes/origin/HEAD",
        ]).catch(() => "")
      )
        .toString()
        .trim();
      for (const ref of [
        defaultRef,
        "origin/main",
        "origin/master",
        `${headSha}~1`,
      ]) {
        if (!ref) continue;
        const sha = await run([
          "rev-parse",
          "--verify",
          `${ref}^{commit}`,
        ]).catch(() => null);
        if (sha) {
          tip = sha.toString().trim();
          break;
        }
      }
    }
    if (!tip) throw new Error("Missing base");
    const base = (await run(["merge-base", tip, headSha]).catch(() => tip))
      .toString()
      .trim();
    if (!hex(base)) throw new Error("Missing base");
    const reviewedDiff = await comparison(base, headSha, path);
    const [patch, old, next] = await Promise.all([
      reviewedDiff.diff(3),
      file(base, reviewedDiff.oldPath),
      file(headSha, reviewedDiff.newPath),
    ]);
    code.patch = patch;
    if (old !== oversized && next !== oversized)
      code.files = { old, new: next };
    code.commentable = parseCommentableLines(patch);
    if (old === null && next === null)
      return unavailable(
        `Cannot display ${path}. Check the path, file size and local commits, or run git fetch origin pull/${number}/head.`,
      );
    if (line === undefined || side === undefined) {
      code.anchor = {
        status: "unavailable",
        message: "No comment anchor on this path.",
      };
      return code;
    }
    if (currentHeadSha && currentHeadSha !== headSha) {
      try {
        let reviewed = line;
        if (side === "LEFT") {
          const mapped = translateLine(
            line,
            await reviewedDiff.diff(0),
            headSha,
          );
          if (mapped.status === "changed") return code;
          reviewed = mapped.movedTo ?? line;
        }
        code.anchor = translateLine(
          reviewed,
          await (
            await comparison(headSha, currentHeadSha, reviewedDiff.newPath)
          ).diff(0),
          currentHeadSha,
        );
      } catch (error) {
        if (stop.aborted) throw error;
        code.anchor = {
          status: "unavailable",
          message: `Cannot compare against ${currentHeadSha.slice(0, 7)}. Run git fetch origin pull/${number}/head.`,
        };
      }
    }
    if (
      code.anchor.status === "current" &&
      !code.commentable[side].includes(line)
    )
      code.anchor = { status: "not_in_diff" };
    return code;
  } catch (error) {
    if (stop.aborted && !signal?.aborted) {
      return unavailable(
        "Timed out reading the reviewed commits from git. Try again.",
      );
    }
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr ?? "")
        : "";
    if (
      /could not fetch .+ from promisor remote|lazy fetching disabled/i.test(
        stderr,
      )
    ) {
      return unavailable(
        "This partial clone does not have the reviewed file blobs locally. Run git diff in the checkout and retry.",
      );
    }
    return unavailable(
      `Cannot read the reviewed commits. Run git fetch origin pull/${number}/head and fetch the base branch.`,
    );
  }
}
