/**
 * Commit hashes in recap lines and enhanced documents: 7–40 lowercase hex
 * characters with at least one digit and one letter, so plain numbers and
 * ordinary words stay text.
 */

export const COMMIT_HASH_PATTERN =
  /(?<![\w/#-]|(?<!\.)\.)(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])([0-9a-f]{7,40})(?![\w/-])/g;

const EXACT_COMMIT_HASH = /^[0-9a-f]{7,40}$/;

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
