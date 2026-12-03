/**
 * Reads read-only git commit metadata (full SHA, subject, body, author, date,
 * parents, and GitHub commit URL from `origin`) for one commit in a workspace.
 * Runs `git` directly without a shell and never mutates the repository or
 * contacts remotes.
 */
import { existsSync } from "node:fs";
import {
  COMMIT_SHA_PATTERN,
  gitHubCommitUrl,
  type CommitMetadata,
} from "../domain/commit.ts";
import { runGit, type GitRunner } from "./prApproval/gitEvidence.ts";

const FIELD_SEP = "\x1f";
const MAX_SUBJECT_CHARS = 500;
const MAX_BODY_CHARS = 20_000;
const MAX_AUTHOR_CHARS = 200;

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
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
    const [showRes, remoteRes] = await Promise.all([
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

    return {
      found: true,
      sha: cleanSha,
      subject: clip((subject ?? "").trim(), MAX_SUBJECT_CHARS),
      body: body ? clip(body, MAX_BODY_CHARS) : "",
      authorName: clip((authorName ?? "").trim(), MAX_AUTHOR_CHARS),
      authorDate: (authorDate ?? "").trim() || null,
      parents,
      githubUrl: remoteUrl ? gitHubCommitUrl(remoteUrl, cleanSha) : null,
    };
  } catch {
    return null;
  }
}
