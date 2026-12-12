/**
 * Reads read-only git code evidence (commits, diffstat, changed files, and
 * pushed status) for a proposed PR's `base..head` / `base...head` range on the
 * thread's machine. Runs `git` directly without a shell and never mutates the
 * repository or contacts remotes.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { experimental_sanitizeInheritedChildProcessEnv as sanitizeEnv } from "@get-bb/plugin-sdk/host";
import {
  MAX_PR_COMMITS,
  MAX_PR_FILES,
  type PrApprovalCodeEvidence,
  type PrApprovalCommit,
  type PrApprovalFile,
  type PrFileStatus,
} from "./contracts.ts";

const GIT_TIMEOUT_MS = 8_000;
const GIT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export type GitResult = { code: number; stdout: string; stderr: string };
export type GitRunner = (
  cwd: string,
  args: readonly string[],
  signal?: AbortSignal,
) => Promise<GitResult>;

/** Rejects refs that could be parsed as git flags or contain control/range tokens. */
export function isSafeGitRef(ref: string): boolean {
  if (!ref || ref.length > 300) return false;
  if (ref.startsWith("-") || ref.startsWith("/")) return false;
  if (/[\s\u0000-\u001f\u007f~^:?*[\\]/.test(ref)) return false;
  if (ref.includes("..") || ref.includes("@{")) return false;
  return true;
}

export const runGit: GitRunner = (cwd, args, signal) =>
  new Promise((resolve, reject) => {
    const stop = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(GIT_TIMEOUT_MS),
    ]);
    const stopped = () =>
      new Error(signal?.aborted ? "The read was canceled." : "git timed out.");
    if (stop.aborted) {
      reject(stopped());
      return;
    }
    const path = process.env.PATH ?? "";
    const extra = ["/opt/homebrew/bin", "/usr/local/bin"].filter(
      (dir) => !path.split(":").includes(dir),
    );
    const child = spawn("git", [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...sanitizeEnv({
          env: process.env,
          shellPath: [path, ...extra].filter(Boolean).join(":"),
        }),
        GIT_TERMINAL_PROMPT: "0",
        NO_COLOR: "1",
      },
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let size = 0;
    let overflow = false;
    const kill = () => child.kill("SIGKILL");
    stop.addEventListener("abort", kill, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > GIT_MAX_OUTPUT_BYTES) {
        overflow = true;
        kill();
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errors.reduce((n, c) => n + c.length, 0) < 16_000) errors.push(chunk);
    });
    child.once("error", (error) => {
      stop.removeEventListener("abort", kill);
      reject(error);
    });
    child.once("close", (code) => {
      stop.removeEventListener("abort", kill);
      if (overflow) {
        reject(new Error("git output exceeded limit."));
        return;
      }
      if (stop.aborted) {
        reject(stopped());
        return;
      }
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(chunks).toString("utf8"),
        stderr: Buffer.concat(errors).toString("utf8"),
      });
    });
  });

async function resolveCommitSha(
  run: GitRunner,
  cwd: string,
  ref: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const candidates = [ref, `refs/remotes/origin/${ref}`];
  for (const candidate of candidates) {
    const res = await run(
      cwd,
      ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`],
      signal,
    );
    const sha = res.stdout.trim();
    if (res.code === 0 && /^[0-9a-f]{7,40}$/i.test(sha)) return sha;
  }
  return null;
}

function mapGitStatus(code: string): PrFileStatus {
  if (code.startsWith("A")) return "added";
  if (code.startsWith("D")) return "deleted";
  if (code.startsWith("R") || code.startsWith("C")) return "renamed";
  return "modified";
}

/** Parses `git log --format=%H%x1f%s` output into bounded commit entries. */
export function parseGitCommits(stdout: string): PrApprovalCommit[] {
  const commits: PrApprovalCommit[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const sep = line.indexOf("\u001f");
    if (sep <= 0) continue;
    const sha = line.slice(0, sep).trim();
    const subject = line
      .slice(sep + 1)
      .trim()
      .slice(0, 300);
    if (!/^[0-9a-f]{4,40}$/i.test(sha) || !subject) continue;
    commits.push({ sha, subject });
    if (commits.length >= MAX_PR_COMMITS) break;
  }
  return commits;
}

/**
 * Parses `git diff --numstat -M` and `git diff --name-status -M` outputs into
 * total diffstat and bounded changed file rows.
 */
export function parseGitDiffEvidence(
  numstatStdout: string,
  nameStatusStdout: string,
): {
  stats: { filesChanged: number; additions: number; deletions: number };
  files: PrApprovalFile[];
} {
  const statusByPath = new Map<string, PrFileStatus>();
  for (const line of nameStatusStdout.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const code = parts[0]?.trim() ?? "";
    const status = mapGitStatus(code);
    // For renames (`R100\told\tnew`), track the destination path.
    const path =
      (status === "renamed" && parts.length >= 3
        ? parts[2]
        : parts[1]
      )?.trim() ?? "";
    if (path) statusByPath.set(path, status);
  }

  let filesChanged = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;
  const files: PrApprovalFile[] = [];

  for (const line of numstatStdout.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const rawAdd = parts[0]!.trim();
    const rawDel = parts[1]!.trim();
    const rawPath = parts.slice(2).join("\t").trim();
    if (!rawPath) continue;

    // Normalize `{old => new}` rename notation in numstat so status lookup matches.
    const displayPath = rawPath.slice(0, 500);
    const destPath = rawPath
      .replace(/\{[^{}]*=>\s*([^{}]*)\}/g, "$1")
      .replace(/.*=>\s*/, "");
    const status = statusByPath.get(destPath) ?? statusByPath.get(rawPath);

    const add = /^\d+$/.test(rawAdd) ? Number(rawAdd) : undefined;
    const del = /^\d+$/.test(rawDel) ? Number(rawDel) : undefined;
    filesChanged += 1;
    if (add !== undefined) totalAdditions += add;
    if (del !== undefined) totalDeletions += del;

    if (files.length < MAX_PR_FILES) {
      files.push({
        path: displayPath,
        ...(add !== undefined ? { additions: add } : {}),
        ...(del !== undefined ? { deletions: del } : {}),
        ...(status ? { status } : {}),
      });
    }
  }

  return {
    stats: {
      filesChanged,
      additions: totalAdditions,
      deletions: totalDeletions,
    },
    files,
  };
}

export async function readBranchEvidence(
  run: GitRunner,
  request: { workspacePath: string; base: string; head: string },
  signal?: AbortSignal,
): Promise<PrApprovalCodeEvidence | null> {
  const { workspacePath, base, head } = request;
  if (!isSafeGitRef(base) || !isSafeGitRef(head)) return null;
  if (run === runGit && !existsSync(workspacePath)) return null;

  try {
    const [baseSha, headSha] = await Promise.all([
      resolveCommitSha(run, workspacePath, base, signal),
      resolveCommitSha(run, workspacePath, head, signal),
    ]);
    if (!baseSha || !headSha) return null;

    const range = `${baseSha}..${headSha}`;
    const mergeDiffRange = `${baseSha}...${headSha}`;
    const [countRes, logRes, numstatRes, nameStatusRes, remoteRes] =
      await Promise.all([
        run(
          workspacePath,
          ["rev-list", "--count", "--no-merges", range],
          signal,
        ),
        run(
          workspacePath,
          [
            "log",
            "--no-merges",
            `--max-count=${MAX_PR_COMMITS}`,
            // Full %H avoids find_unique_abbrev scanning every packfile index
            // on large partial clones; callers slice to short SHAs for display.
            "--format=%H%x1f%s",
            range,
          ],
          signal,
        ),
        run(workspacePath, ["diff", "--numstat", "-M", mergeDiffRange], signal),
        run(
          workspacePath,
          ["diff", "--name-status", "-M", mergeDiffRange],
          signal,
        ),
        run(
          workspacePath,
          [
            "rev-parse",
            "--verify",
            "--quiet",
            `refs/remotes/origin/${head}^{commit}`,
          ],
          signal,
        ),
      ]);

    const commits = logRes.code === 0 ? parseGitCommits(logRes.stdout) : [];
    const parsedCount =
      countRes.code === 0 && /^\d+$/.test(countRes.stdout.trim())
        ? Number(countRes.stdout.trim())
        : commits.length;

    const diff =
      numstatRes.code === 0
        ? parseGitDiffEvidence(
            numstatRes.stdout,
            nameStatusRes.code === 0 ? nameStatusRes.stdout : "",
          )
        : null;

    const remoteSha = remoteRes.code === 0 ? remoteRes.stdout.trim() : "";
    const pushed = remoteSha.length > 0 && remoteSha === headSha;

    const evidence: PrApprovalCodeEvidence = {
      ...(commits.length > 0 ? { commits } : {}),
      ...(diff
        ? {
            stats: {
              ...diff.stats,
              ...(parsedCount > 0 ? { totalCommits: parsedCount } : {}),
            },
            ...(diff.files.length > 0 ? { files: diff.files } : {}),
          }
        : parsedCount > 0
          ? {
              stats: {
                filesChanged: 0,
                additions: 0,
                deletions: 0,
                totalCommits: parsedCount,
              },
            }
          : {}),
      pushed,
    };
    return evidence;
  } catch {
    return null;
  }
}
