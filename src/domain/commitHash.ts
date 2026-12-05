/**
 * Commit hashes and GitHub commit URLs in recap lines and enhanced documents.
 * Bare/code hashes require 7–40 lowercase hex characters with at least one
 * digit and one letter so plain numbers and ordinary words stay text. GitHub
 * commit URLs (`/commit/<sha>` and `/pull/<n>/commits/<sha>`) accept any
 * 7–40 character hex SHA since the URL path already disambiguates commits.
 */

export const COMMIT_HASH_PATTERN =
  /(?<![\w/#-]|(?<!\.)\.)(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])([0-9a-f]{7,40})(?![\w/-])/g;

const EXACT_COMMIT_HASH = /^[0-9a-f]{7,40}$/;
const URL_COMMIT_SHA = /^[0-9a-f]{7,40}$/i;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const REPO_SEGMENT = /^[A-Za-z0-9._-]+$/;
const POSITIVE_INT = /^[1-9]\d*$/;

/** True when the whole string (trimmed) is a 7–40 char lowercase commit hash. */
export function isCommitHash(text: string): boolean {
  const trimmed = text.trim();
  return (
    EXACT_COMMIT_HASH.test(trimmed) &&
    /[0-9]/.test(trimmed) &&
    /[a-f]/.test(trimmed)
  );
}

/** A run of plain text, or a commit hash matched inside it. */
export type CommitHashPart = string | { sha: string };

/** Splits plain text around lowercase commit hashes. */
export function splitCommitHashes(text: string): CommitHashPart[] {
  const parts: CommitHashPart[] = [];
  let at = 0;
  for (const match of text.matchAll(COMMIT_HASH_PATTERN)) {
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push({ sha: match[1]! });
    at = match.index + match[0].length;
  }
  if (at < text.length || parts.length === 0) parts.push(text.slice(at));
  return parts;
}

export type GitHubCommitReference = {
  /** Normalized commit URL without trailing slash. */
  readonly url: string;
  /** `owner/repo`. */
  readonly repository: string;
  /** Lowercase 7–40 character commit SHA. */
  readonly sha: string;
};

function isValidRepoSegment(segment: string | undefined): segment is string {
  return Boolean(
    segment &&
    segment !== "." &&
    segment !== ".." &&
    REPO_SEGMENT.test(segment),
  );
}

/**
 * Parses an exact GitHub / GitHub Enterprise commit URL with no query or hash:
 * - `https://<host>/<owner>/<repo>/commit/<sha>`
 * - `https://<host>/<owner>/<repo>/pull/<number>/commits/<sha>`
 *
 * URLs with query parameters or `#diff-...` / `#commitcomment-...` anchors
 * return null so deep links continue navigating directly to their anchor.
 */
export function parseGitHubCommitUrl(
  input: string,
): GitHubCommitReference | null {
  const text = input.trim();
  if (!text || text.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(text)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (parsed.search || parsed.hash) return null;

  const hostname = parsed.hostname.toLowerCase();
  const labels = hostname.split(".");
  if (
    labels.length < 2 ||
    !labels.every((label) => HOST_LABEL.test(label)) ||
    /^[0-9.]+$/.test(hostname)
  ) {
    return null;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const parts = cleanPath.split("/").slice(1);
  const [owner, repo, kind] = parts;
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) return null;

  let rawSha: string | undefined;
  if (parts.length === 4 && kind === "commit") {
    rawSha = parts[3];
  } else if (
    parts.length === 6 &&
    kind === "pull" &&
    POSITIVE_INT.test(parts[3] ?? "") &&
    parts[4] === "commits"
  ) {
    rawSha = parts[5];
  } else {
    return null;
  }

  if (!rawSha || !URL_COMMIT_SHA.test(rawSha)) return null;

  return {
    url: `${parsed.origin}${cleanPath}`,
    repository: `${owner}/${repo}`,
    sha: rawSha.toLowerCase(),
  };
}

/**
 * True when a link label already states only the commit reference itself
 * (the URL, bare `commit`, the SHA or its 7+ char prefix, `commit <sha>`,
 * `repo@<sha>`, or `owner/repo@<sha>`, optionally wrapped in backticks), so a
 * commit chip does not need to repeat it as a trailing custom label.
 */
export function isCommitRefLabel(
  label: string,
  commit: Pick<GitHubCommitReference, "url" | "repository" | "sha">,
): boolean {
  let cleaned = label.trim();
  if (!cleaned) return true;
  if (
    cleaned.length >= 2 &&
    cleaned.startsWith("`") &&
    cleaned.endsWith("`") &&
    !cleaned.slice(1, -1).includes("`")
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return true;
  if (cleaned.toLowerCase() === "commit") return true;
  if (cleaned.replace(/\/+$/, "") === commit.url) return true;

  const shaLower = commit.sha.toLowerCase();
  const matchesSha = (candidate: string): boolean => {
    const c = candidate.toLowerCase();
    if (!URL_COMMIT_SHA.test(c)) return false;
    return shaLower.startsWith(c) || c.startsWith(shaLower);
  };

  if (matchesSha(cleaned)) return true;

  const commitPrefix = /^commit\s+`?([0-9a-f]{7,40})`?$/i.exec(cleaned);
  if (commitPrefix && matchesSha(commitPrefix[1]!)) return true;

  const atMatch = /^([^@\s]+)@([0-9a-f]{7,40})$/i.exec(cleaned);
  if (atMatch) {
    const repoPart = atMatch[1]!.toLowerCase();
    const fullRepo = commit.repository.toLowerCase();
    const slash = fullRepo.indexOf("/");
    const shortRepo = slash >= 0 ? fullRepo.slice(slash + 1) : fullRepo;
    if (
      (repoPart === fullRepo || repoPart === shortRepo) &&
      matchesSha(atMatch[2]!)
    ) {
      return true;
    }
  }

  return false;
}
