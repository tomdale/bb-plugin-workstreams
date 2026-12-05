/**
 * Reads read-only git commit metadata (full SHA, subject, body, author, date,
 * parents, diffstat, changed files, and GitHub commit URL) either from a local
 * checkout via `git` or as a fallback from GitHub via the machine's `gh` CLI.
 * Runs `git` / `gh` directly without a shell and never mutates the repository
 * or writes to GitHub.
 */
import { existsSync } from "node:fs";
import {
  COMMIT_SHA_PATTERN,
  gitHubCommitUrl,
  type CommitDiffstat,
  type CommitFileChange,
  type CommitMetadata,
} from "../domain/commit.ts";
import { parseGitHubCommitUrl } from "../domain/commitHash.ts";
import { runGit, type GitRunner } from "./prApproval/gitEvidence.ts";
import { ghMayContact, runGh, type GhRunner } from "./pullRequests/github.ts";

const FIELD_SEP = "\x1f";
const MAX_SUBJECT_CHARS = 500;
const MAX_BODY_CHARS = 20_000;
const MAX_AUTHOR_CHARS = 200;
const MAX_PATH_CHARS = 1_000;
const MAX_COMMIT_FILES = 50;
const MAX_GITHUB_PATCH_FILES = 25;
const MAX_GITHUB_PATCH_CHARS = 16_000;
const MAX_GITHUB_TOTAL_PATCH_CHARS = 120_000;
const GITHUB_COMMIT_TIMEOUT_MS = 8_000;

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

function mapGitStatusCode(code: string): CommitFileChange["changeKind"] {
  const ch = code.charAt(0).toUpperCase();
  if (ch === "A") return "added";
  if (ch === "D") return "deleted";
  if (ch === "R") return "renamed";
  if (ch === "C") return "copied";
  if (ch === "T") return "type_changed";
  return "modified";
}

function mapGitHubFileStatus(status: string): CommitFileChange["changeKind"] {
  switch (status.toLowerCase()) {
    case "added":
      return "added";
    case "removed":
      return "deleted";
    case "renamed":
      return "renamed";
    case "copied":
      return "copied";
    default:
      return "modified";
  }
}

/**
 * Combines `git diff-tree --numstat -r --root -M --first-parent -z` and
 * `git diff-tree --name-status -r --root -M --first-parent -z` outputs into
 * aggregate diffstat totals and a bounded per-file list.
 */
export function parseGitDiffTree(
  numstatStdout: string,
  nameStatusStdout: string,
): {
  stats: CommitDiffstat;
  files: CommitFileChange[];
  filesTruncated: boolean;
} {
  const statusByPath = new Map<
    string,
    { changeKind: CommitFileChange["changeKind"]; previousPath: string | null }
  >();
  const statusTokens = nameStatusStdout.split("\0");
  for (let i = 0; i < statusTokens.length;) {
    const code = statusTokens[i++];
    if (!code) continue;
    const changeKind = mapGitStatusCode(code);
    if (changeKind === "renamed" || changeKind === "copied") {
      const oldPath = statusTokens[i++];
      const newPath = statusTokens[i++];
      if (newPath) {
        statusByPath.set(newPath, {
          changeKind,
          previousPath: oldPath || null,
        });
      }
    } else {
      const path = statusTokens[i++];
      if (path) {
        statusByPath.set(path, { changeKind, previousPath: null });
      }
    }
  }

  const parsed: CommitFileChange[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  const numTokens = numstatStdout.split("\0");
  for (let i = 0; i < numTokens.length;) {
    const token = numTokens[i++];
    if (!token) continue;
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(token);
    if (!match) continue;
    const rawAdd = match[1]!;
    const rawDel = match[2]!;
    const rest = match[3]!;
    const binary = rawAdd === "-" || rawDel === "-";
    const additions = binary ? 0 : Number.parseInt(rawAdd, 10) || 0;
    const deletions = binary ? 0 : Number.parseInt(rawDel, 10) || 0;

    let path: string;
    let previousPath: string | null = null;
    if (rest === "") {
      // With `-z -M`, renamed/copied entries emit `add\tdel\t\0oldPath\0newPath\0`.
      const oldPath = numTokens[i++] ?? "";
      const newPath = numTokens[i++] ?? "";
      path = newPath || oldPath;
      if (oldPath && newPath && oldPath !== newPath) previousPath = oldPath;
    } else {
      path = rest;
    }
    if (!path) continue;

    totalAdditions += additions;
    totalDeletions += deletions;

    const status = statusByPath.get(path);
    parsed.push({
      path: clip(path, MAX_PATH_CHARS),
      ...(status?.previousPath || previousPath
        ? {
            previousPath: clip(
              status?.previousPath ?? previousPath!,
              MAX_PATH_CHARS,
            ),
          }
        : {}),
      changeKind: status?.changeKind ?? "modified",
      additions,
      deletions,
      ...(binary ? { binary: true } : {}),
    });
  }

  // Fallback when `--name-status` reported entries that `--numstat` omitted.
  if (parsed.length === 0 && statusByPath.size > 0) {
    for (const [path, info] of statusByPath) {
      parsed.push({
        path: clip(path, MAX_PATH_CHARS),
        ...(info.previousPath
          ? { previousPath: clip(info.previousPath, MAX_PATH_CHARS) }
          : {}),
        changeKind: info.changeKind,
        additions: 0,
        deletions: 0,
      });
    }
  }

  return {
    stats: {
      filesChanged: parsed.length,
      additions: totalAdditions,
      deletions: totalDeletions,
    },
    files: parsed.slice(0, MAX_COMMIT_FILES),
    filesTruncated: parsed.length > MAX_COMMIT_FILES,
  };
}

export async function readCommitMetadata(
  run: GitRunner,
  request: { workspacePath: string; sha: string },
  signal?: AbortSignal,
): Promise<CommitMetadata | null> {
  const sha = request.sha.trim();
  if (!COMMIT_SHA_PATTERN.test(sha)) return null;
  if (run === runGit && !existsSync(request.workspacePath)) return null;

  try {
    const [showRes, remoteRes, numstatRes, statusRes] = await Promise.all([
      run(
        request.workspacePath,
        [
          "show",
          "--no-patch",
          `--format=%H${FIELD_SEP}%an${FIELD_SEP}%aI${FIELD_SEP}%P${FIELD_SEP}%s${FIELD_SEP}%b`,
          `${sha}^{commit}`,
          "--",
        ],
        signal,
      ),
      run(request.workspacePath, ["remote", "get-url", "origin"], signal).catch(
        () => ({ code: 1, stdout: "", stderr: "" }),
      ),
      run(
        request.workspacePath,
        [
          "diff-tree",
          "--no-commit-id",
          "--numstat",
          "-r",
          "--root",
          "-M",
          "--first-parent",
          "-z",
          `${sha}^{commit}`,
        ],
        signal,
      ).catch(() => ({ code: 1, stdout: "", stderr: "" })),
      run(
        request.workspacePath,
        [
          "diff-tree",
          "--no-commit-id",
          "--name-status",
          "-r",
          "--root",
          "-M",
          "--first-parent",
          "-z",
          `${sha}^{commit}`,
        ],
        signal,
      ).catch(() => ({ code: 1, stdout: "", stderr: "" })),
    ]);

    const remoteUrl = remoteRes.code === 0 ? remoteRes.stdout.trim() : "";

    if (showRes.code !== 0) {
      // Distinguish "not a git repo" from "commit not found in this repo".
      if (/not a git repository/i.test(showRes.stderr)) return null;
      return {
        found: false,
        sha,
        subject: null,
        body: null,
        authorName: null,
        authorDate: null,
        parents: [],
        githubUrl: remoteUrl ? gitHubCommitUrl(remoteUrl, sha) : null,
        source: "local",
      };
    }

    const raw = showRes.stdout;
    const fields: string[] = [];
    let start = 0;
    for (let i = 0; i < 5; i++) {
      const idx = raw.indexOf(FIELD_SEP, start);
      if (idx === -1) return null;
      fields.push(raw.slice(start, idx));
      start = idx + 1;
    }
    const body = raw.slice(start).trim();
    const [fullSha, authorName, authorDate, parentsRaw, subject] = fields;
    if (!fullSha || !COMMIT_SHA_PATTERN.test(fullSha.trim())) return null;

    const cleanSha = fullSha.trim();
    const parents = (parentsRaw ?? "")
      .trim()
      .split(/\s+/)
      .filter((entry) => COMMIT_SHA_PATTERN.test(entry))
      .slice(0, 16);

    const diffTree =
      numstatRes.code === 0 || statusRes.code === 0
        ? parseGitDiffTree(
            numstatRes.code === 0 ? numstatRes.stdout : "",
            statusRes.code === 0 ? statusRes.stdout : "",
          )
        : null;

    return {
      found: true,
      sha: cleanSha,
      subject: clip((subject ?? "").trim(), MAX_SUBJECT_CHARS),
      body: body ? clip(body, MAX_BODY_CHARS) : "",
      authorName: clip((authorName ?? "").trim(), MAX_AUTHOR_CHARS),
      authorDate: (authorDate ?? "").trim() || null,
      parents,
      githubUrl: remoteUrl ? gitHubCommitUrl(remoteUrl, cleanSha) : null,
      source: "local",
      ...(diffTree
        ? {
            stats: diffTree.stats,
            files: diffTree.files,
            ...(diffTree.filesTruncated ? { filesTruncated: true } : {}),
          }
        : {}),
    };
  } catch {
    return null;
  }
}

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;
const str = (object: Json | null, key: string): string | null => {
  const value = object?.[key];
  return typeof value === "string" ? value : null;
};
const num = (object: Json | null, key: string): number | null => {
  const value = object?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const defaultGhRunner: GhRunner = (args, stdin, signal) =>
  runGh(args, stdin, signal, GITHUB_COMMIT_TIMEOUT_MS);

/**
 * Reads commit metadata, diffstat, and bounded file patches from GitHub (or an
 * authenticated GitHub Enterprise host) via `gh api` as a fallback when a
 * commit link is not present in the local workspace.
 */
export async function readGitHubCommitMetadata(
  request: { hostname: string; url: string },
  signal?: AbortSignal,
  run: GhRunner = defaultGhRunner,
): Promise<CommitMetadata | null> {
  const parsed = parseGitHubCommitUrl(request.url);
  if (!parsed) return null;
  let parsedHostname: string;
  try {
    parsedHostname = new URL(parsed.url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const hostname = request.hostname.trim().toLowerCase();
  if (!hostname || parsedHostname !== hostname) return null;

  try {
    if (!(await ghMayContact(run, hostname, signal))) return null;
    const res = await run(
      [
        "api",
        "--hostname",
        hostname,
        `repos/${parsed.repository}/commits/${parsed.sha}`,
      ],
      "",
      signal,
    );
    if (res.code !== 0) return null;

    const root = asObject(JSON.parse(res.stdout));
    if (!root) return null;
    const rawSha = str(root, "sha")?.trim();
    if (!rawSha || !COMMIT_SHA_PATTERN.test(rawSha)) return null;

    const commitObj = asObject(root.commit);
    const fullMessage = (str(commitObj, "message") ?? "").replace(
      /\r\n/g,
      "\n",
    );
    const newline = fullMessage.indexOf("\n");
    const rawSubject =
      newline === -1 ? fullMessage : fullMessage.slice(0, newline);
    const rawBody = newline === -1 ? "" : fullMessage.slice(newline + 1).trim();

    const commitAuthor = asObject(commitObj?.author);
    const commitCommitter = asObject(commitObj?.committer);
    const ghAuthor = asObject(root.author);
    const authorName =
      str(commitAuthor, "name")?.trim() ||
      str(ghAuthor, "login")?.trim() ||
      str(commitCommitter, "name")?.trim() ||
      null;
    const authorDate =
      str(commitAuthor, "date")?.trim() ||
      str(commitCommitter, "date")?.trim() ||
      null;

    const parentsRaw = Array.isArray(root.parents) ? root.parents : [];
    const parents: string[] = [];
    for (const entry of parentsRaw) {
      const parentSha = str(asObject(entry), "sha")?.trim();
      if (parentSha && COMMIT_SHA_PATTERN.test(parentSha)) {
        parents.push(parentSha);
        if (parents.length >= 16) break;
      }
    }

    const htmlUrl = str(root, "html_url")?.trim();
    const githubUrl =
      htmlUrl && /^https:\/\//i.test(htmlUrl)
        ? clip(htmlUrl, 2048)
        : `https://${hostname}/${parsed.repository}/commit/${rawSha}`;

    const rawFiles = Array.isArray(root.files) ? root.files : [];
    const files: CommitFileChange[] = [];
    let sumAdd = 0;
    let sumDel = 0;
    let patchBudget = MAX_GITHUB_TOTAL_PATCH_CHARS;

    for (let i = 0; i < rawFiles.length; i++) {
      const entry = asObject(rawFiles[i]);
      const filename = str(entry, "filename")?.trim();
      if (!filename) continue;
      const additions = Math.max(0, Math.trunc(num(entry, "additions") ?? 0));
      const deletions = Math.max(0, Math.trunc(num(entry, "deletions") ?? 0));
      sumAdd += additions;
      sumDel += deletions;
      if (files.length >= MAX_COMMIT_FILES) continue;

      const previousFilename = str(entry, "previous_filename")?.trim() || null;
      const status = str(entry, "status") ?? "modified";
      const rawPatch = str(entry, "patch");
      let patch: string | null | undefined;
      if (
        rawPatch &&
        files.length < MAX_GITHUB_PATCH_FILES &&
        patchBudget > 0
      ) {
        const clipped = clip(
          rawPatch,
          Math.min(MAX_GITHUB_PATCH_CHARS, patchBudget),
        );
        patch = clipped;
        patchBudget -= clipped.length;
      }
      const binary =
        !rawPatch &&
        additions === 0 &&
        deletions === 0 &&
        status !== "renamed" &&
        status !== "copied";

      files.push({
        path: clip(filename, MAX_PATH_CHARS),
        ...(previousFilename
          ? { previousPath: clip(previousFilename, MAX_PATH_CHARS) }
          : {}),
        changeKind: mapGitHubFileStatus(status),
        additions,
        deletions,
        ...(binary ? { binary: true } : {}),
        ...(patch ? { patch } : {}),
      });
    }

    const statsObj = asObject(root.stats);
    const stats: CommitDiffstat = {
      filesChanged: rawFiles.length,
      additions: Math.max(0, Math.trunc(num(statsObj, "additions") ?? sumAdd)),
      deletions: Math.max(0, Math.trunc(num(statsObj, "deletions") ?? sumDel)),
    };

    return {
      found: true,
      sha: rawSha,
      subject: clip(rawSubject.trim(), MAX_SUBJECT_CHARS),
      body: rawBody ? clip(rawBody, MAX_BODY_CHARS) : "",
      authorName: authorName ? clip(authorName, MAX_AUTHOR_CHARS) : null,
      authorDate,
      parents,
      githubUrl,
      source: "github",
      stats,
      files,
      ...(rawFiles.length > MAX_COMMIT_FILES ? { filesTruncated: true } : {}),
    };
  } catch {
    return null;
  }
}
