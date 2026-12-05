/**
 * Commit metadata, tab parameters, GitHub commit URL derivation, and
 * unified-diff splitting shared between the host entry, server, and Commit tab.
 */
import { z } from "zod";

/** A 4–40 character hexadecimal commit SHA accepted by git and `bb--git`. */
export const COMMIT_SHA_PATTERN = /^[0-9a-f]{4,40}$/i;

export const COMMIT_FILE_CHANGE_KINDS = [
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "type_changed",
] as const;

export const commitFileChangeSchema = z.object({
  path: z.string().min(1).max(1000),
  previousPath: z.string().min(1).max(1000).nullable().optional(),
  changeKind: z.enum(COMMIT_FILE_CHANGE_KINDS),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  binary: z.boolean().optional(),
  /** Optional unified patch (populated by the GitHub commit fallback). */
  patch: z.string().max(40_000).nullable().optional(),
});
export type CommitFileChange = z.infer<typeof commitFileChangeSchema>;

export const commitDiffstatSchema = z.object({
  filesChanged: z.number().int().min(0),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
});
export type CommitDiffstat = z.infer<typeof commitDiffstatSchema>;

export const commitMetadataSchema = z.object({
  /** True when the commit exists in the workspace's git object store or GitHub. */
  found: z.boolean(),
  /** Full 40-char SHA when found, otherwise the requested SHA. */
  sha: z.string().regex(COMMIT_SHA_PATTERN),
  subject: z.string().max(500).nullable(),
  body: z.string().max(20_000).nullable(),
  authorName: z.string().max(200).nullable(),
  authorDate: z.string().max(100).nullable(),
  parents: z.array(z.string().regex(COMMIT_SHA_PATTERN)).max(16),
  /** Canonical GitHub commit page when the checkout's `origin` remote is GitHub or fetched from GitHub. */
  githubUrl: z.string().url().max(2048).nullable(),
  /** Where commit metadata was hydrated from. */
  source: z.enum(["local", "github"]).optional(),
  /** Aggregate diffstat across all changed files in the commit. */
  stats: commitDiffstatSchema.nullable().optional(),
  /** Bounded changed-file list with per-file diffstats (and optional patches for GitHub fallback). */
  files: z.array(commitFileChangeSchema).max(60).optional(),
  /** True when the commit touched more files than included in `files`. */
  filesTruncated: z.boolean().optional(),
});
export type CommitMetadata = z.infer<typeof commitMetadataSchema>;

export const commitTabParamsSchema = z.object({
  sha: z.string().regex(COMMIT_SHA_PATTERN),
  environmentId: z.string().min(1).optional(),
});
export type CommitTabParams = z.infer<typeof commitTabParamsSchema>;

/** Parses persisted side-panel action params for the Commit tab. */
export function parseCommitTabParams(raw: unknown): CommitTabParams | null {
  const parsed = commitTabParamsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const GITHUB_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Derives `https://github.com/<owner>/<repo>/commit/<sha>` from a GitHub
 * remote URL (`https://`, `ssh://`, or SCP `git@github.com:owner/repo.git`).
 * Returns null for non-GitHub remotes or malformed inputs.
 */
export function gitHubCommitUrl(remoteUrl: string, sha: string): string | null {
  const trimmedSha = sha.trim();
  if (!COMMIT_SHA_PATTERN.test(trimmedSha)) return null;
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  let path: string | null = null;
  const scp = /^git@(?:www\.)?github\.com:(.+)$/i.exec(trimmed);
  if (scp) {
    path = scp[1]!;
  } else {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol === "https:" ||
          parsed.protocol === "http:" ||
          parsed.protocol === "ssh:") &&
        (parsed.hostname.toLowerCase() === "github.com" ||
          parsed.hostname.toLowerCase() === "www.github.com")
      ) {
        path = parsed.pathname.replace(/^\/+/, "");
      }
    } catch {
      return null;
    }
  }
  if (!path) return null;

  const cleaned = path.replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = cleaned.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (
    !owner ||
    !repo ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !GITHUB_SEGMENT.test(owner) ||
    !GITHUB_SEGMENT.test(repo)
  ) {
    return null;
  }
  return `https://github.com/${owner}/${repo}/commit/${trimmedSha}`;
}

/**
 * Splits a multi-file unified git diff (`diff --git a/... b/...`) into one
 * patch string per file path, keyed by the new-side path (matching `bb--git`
 * file entries).
 */
export function splitUnifiedDiff(diff: string): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  if (!diff.trim()) return result;

  const chunks = diff.split(/(?=^diff --git )/m);
  for (const chunk of chunks) {
    if (!chunk.startsWith("diff --git ")) continue;
    const firstLineEnd = chunk.indexOf("\n");
    const header = firstLineEnd === -1 ? chunk : chunk.slice(0, firstLineEnd);
    const path = extractDiffHeaderPath(header, chunk);
    if (path) result.set(path, chunk);
  }
  return result;
}

function unquoteGitPath(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw
      .slice(1, -1)
      .replace(/\\([\\"])/g, "$1")
      .replace(/\\t/g, "\t")
      .replace(/\\n/g, "\n");
  }
  return raw;
}

function extractDiffHeaderPath(header: string, chunk: string): string | null {
  // Prefer `+++ b/<path>` or `rename to <path>` when present; fall back to
  // the `diff --git a/<old> b/<new>` header (which covers deleted and binary files).
  const plusMatch = /^\+\+\+ (?:b\/|"b\/)(.+)$/m.exec(chunk);
  if (plusMatch) {
    const raw = plusMatch[0]!.slice(4).trim();
    if (raw !== "/dev/null") {
      const unquoted = unquoteGitPath(raw);
      return unquoted.startsWith("b/") ? unquoted.slice(2) : unquoted;
    }
  }
  const renameTo = /^rename to (.+)$/m.exec(chunk);
  if (renameTo) return unquoteGitPath(renameTo[1]!.trim());

  const minusMatch = /^--- (?:a\/|"a\/)(.+)$/m.exec(chunk);
  if (minusMatch) {
    const raw = minusMatch[0]!.slice(4).trim();
    if (raw !== "/dev/null") {
      const unquoted = unquoteGitPath(raw);
      return unquoted.startsWith("a/") ? unquoted.slice(2) : unquoted;
    }
  }

  // `diff --git a/<path> b/<path>` (also handles quoted paths with spaces).
  const rest = header.slice("diff --git ".length).trim();
  const quoted = /^"a\/(?:[^"\\]|\\.)+"\s+"b\/((?:[^"\\]|\\.)+)"$/.exec(rest);
  if (quoted) return unquoteGitPath(`"${quoted[1]!}"`);
  const bMarker = rest.indexOf(" b/");
  if (bMarker !== -1) return rest.slice(bMarker + 3);
  return null;
}
