/**
 * Canonical GitHub pull request references in briefs and agent output:
 * `owner/repo#number` paired with its canonical `https://<host>/<owner>/<repo>/pull/<number>` URL.
 *
 * Pure parsing and matching helpers shared by the presentation normalizer
 * (which canonicalizes PR references written by models into consistent links)
 * and the brief renderer (which draws every PR reference as a clickable PR chip,
 * including plain-text shorthand in already-stored briefs for a thread's linked PRs).
 */
import { parsePullRequestUrl } from "./pullRequests.ts";

export type PullRequestReference = {
  /** Canonical pull request URL: `https://<host>/<owner>/<repo>/pull/<number>`. */
  readonly url: string;
  /** `owner/repo`. */
  readonly repository: string;
  /** Positive pull request number. */
  readonly number: number;
  /** Consistent canonical notation: `owner/repo#number`. */
  readonly ref: string;
};

export type PullRequestLookupScope = {
  /**
   * Pull requests directly associated with the current thread or turn
   * (linked pull requests, recap links, or PR URLs in the response). Resolves
   * both full `owner/repo#number` and shorthand (`PR #N`, `PR N`, `repo#N`,
   * safe `#N`) when unambiguous.
   */
  readonly scoped?: readonly PullRequestReference[];
  /**
   * Other tracked pull requests across the workspace. Resolves only full
   * `owner/repo#number` references so bare numbers never cross-link unrelated
   * repositories.
   */
  readonly global?: readonly PullRequestReference[];
};

export type PullRequestMentionPart = string | { pr: PullRequestReference };

/** Canonical short notation for a pull request: `owner/repo#number`. */
export function formatPullRequestRef(
  repository: string,
  number: number,
): string {
  return `${repository}#${number}`;
}

export type PullRequestDisplayOptions = {
  /**
   * The thread's primary repository (`owner/repo`, case-insensitive). PRs in
   * this repository display `#number`; PRs in other repositories display
   * `repo#number` (or `owner/repo#number` when `ambiguousShortRepos` contains
   * the short repository name).
   */
  readonly primaryRepository?: string | null;
  /** Lowercase short repo names shared by multiple owners in scope. */
  readonly ambiguousShortRepos?: ReadonlySet<string>;
};

/**
 * Formats the visible inline chip text for a pull request reference:
 * `#number` inside the thread's primary repository, `repo#number` across
 * repositories, or `owner/repo#number` when two repos share the same short name.
 * Stored Markdown and tooltips always keep canonical `owner/repo#number`.
 */
export function pullRequestDisplayParts(
  pr: Pick<PullRequestReference, "repository" | "number">,
  options?: PullRequestDisplayOptions,
): { prefix: string | null; number: string } {
  const number = `#${pr.number}`;
  const repoLower = pr.repository.toLowerCase();
  const primary = options?.primaryRepository?.toLowerCase() ?? null;
  if (primary && repoLower === primary) {
    return { prefix: null, number };
  }
  const slash = pr.repository.indexOf("/");
  const shortRepo = slash >= 0 ? pr.repository.slice(slash + 1) : pr.repository;
  if (
    slash >= 0 &&
    options?.ambiguousShortRepos?.has(shortRepo.toLowerCase())
  ) {
    return { prefix: pr.repository, number };
  }
  return { prefix: shortRepo, number };
}

/**
 * Resolves a thread's single primary repository from its linked PRs (falling
 * back to matching optional workspace path / project hints when a thread links
 * multiple repositories). Returns null when no single repository dominates.
 */
export function resolvePrimaryPullRequestRepository(
  scopedPrs: readonly Pick<PullRequestReference, "repository">[],
  workspaceHints?: readonly (string | null | undefined)[],
): string | null {
  const unique = new Map<string, string>();
  for (const pr of scopedPrs) {
    const key = pr.repository.toLowerCase();
    if (!unique.has(key)) unique.set(key, pr.repository);
  }
  if (unique.size === 0) return null;
  if (unique.size === 1) return [...unique.values()][0]!;
  const hintNames = new Set<string>();
  for (const hint of workspaceHints ?? []) {
    if (!hint) continue;
    for (const seg of hint.split(/[\\/]+/)) {
      const cleaned = seg.trim().toLowerCase();
      if (cleaned) hintNames.add(cleaned);
    }
  }
  if (hintNames.size === 0) return null;
  const matches = [...unique.values()].filter((repository) =>
    hintNames.has(repoShortName(repository).toLowerCase()),
  );
  return matches.length === 1 ? matches[0]! : null;
}

/** Short repo names (`repo`, lowercase) owned by more than one `owner/repo`. */
export function ambiguousShortRepositories(
  prs: readonly Pick<PullRequestReference, "repository">[],
): ReadonlySet<string> {
  const ownersByShort = new Map<string, Set<string>>();
  for (const pr of prs) {
    const slash = pr.repository.indexOf("/");
    if (slash < 0) continue;
    const shortLower = pr.repository.slice(slash + 1).toLowerCase();
    const fullLower = pr.repository.toLowerCase();
    let set = ownersByShort.get(shortLower);
    if (!set) {
      set = new Set();
      ownersByShort.set(shortLower, set);
    }
    set.add(fullLower);
  }
  const ambiguous = new Set<string>();
  for (const [shortLower, set] of ownersByShort) {
    if (set.size > 1) ambiguous.add(shortLower);
  }
  return ambiguous;
}

/**
 * Parses any full `https` pull request URL (including tab, query, or fragment
 * variants such as `/files` or `#discussion_r...`) into its canonical PR
 * reference. Use `parseExactPullRequestReferenceUrl` when deciding whether a
 * link itself should render as a PR chip rather than keeping descriptive text.
 */
export function parsePullRequestReferenceUrl(
  input: string,
): PullRequestReference | null {
  const parsed = parsePullRequestUrl(input);
  if (!parsed.ok) return null;
  return {
    url: parsed.target.url,
    repository: parsed.target.repository,
    number: parsed.target.number,
    ref: formatPullRequestRef(parsed.target.repository, parsed.target.number),
  };
}

/**
 * Merges pull request reference lists, deduplicating by canonical URL
 * (case-insensitive) while preserving first-seen order.
 */
export function mergePullRequestReferences(
  ...lists: readonly (readonly PullRequestReference[] | undefined)[]
): PullRequestReference[] {
  const seen = new Map<string, PullRequestReference>();
  for (const list of lists) {
    if (!list) continue;
    for (const pr of list) {
      const key = pr.url.toLowerCase();
      if (!seen.has(key)) seen.set(key, pr);
    }
  }
  return [...seen.values()];
}

/**
 * Parses a clean pull request reference URL (`https://<host>/<owner>/<repo>/pull/<number>`
 * with optional trailing slash, and no subpath tab, query, or fragment).
 * Deep links to a specific comment (`#discussion_r...`) or tab (`/files`) return
 * null so they keep their descriptive link text instead of collapsing into a
 * generic PR chip.
 */
export function parseExactPullRequestReferenceUrl(
  input: string,
): PullRequestReference | null {
  const parsed = parsePullRequestUrl(input);
  if (!parsed.ok) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.search || url.hash) return null;
  const cleanPath = url.pathname.replace(/\/$/, "");
  const expectedPath = `/${parsed.target.repository}/pull/${parsed.target.number}`;
  if (cleanPath !== expectedPath) return null;
  return {
    url: parsed.target.url,
    repository: parsed.target.repository,
    number: parsed.target.number,
    ref: formatPullRequestRef(parsed.target.repository, parsed.target.number),
  };
}

const PR_URL_CANDIDATE = /https:\/\/[^\s<>()[\]|"'`]+/gi;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

/**
 * Extracts unique pull request references from any `https://.../pull/<number>`
 * URLs in free text (including tab/fragment variants, normalized to their
 * canonical PR URL).
 */
export function extractPullRequestUrls(text: string): PullRequestReference[] {
  const seen = new Map<string, PullRequestReference>();
  for (const match of text.matchAll(PR_URL_CANDIDATE)) {
    const clean = match[0].replace(TRAILING_URL_PUNCT, "");
    const parsed = parsePullRequestUrl(clean);
    if (!parsed.ok) continue;
    const key = parsed.target.url.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, {
        url: parsed.target.url,
        repository: parsed.target.repository,
        number: parsed.target.number,
        ref: formatPullRequestRef(
          parsed.target.repository,
          parsed.target.number,
        ),
      });
    }
  }
  return [...seen.values()];
}

function repoShortName(repository: string): string {
  const slash = repository.indexOf("/");
  return slash >= 0 ? repository.slice(slash + 1) : repository;
}

/**
 * True when `label` is simply a notation variant for `pr` (e.g., `owner/repo#42`,
 * `repo#42`, `PR #42`, `PR 42`, `#42`, `pull request #42`, or the PR URL itself)
 * rather than a distinct descriptive title.
 */
export function isPullRequestRefLabel(
  label: string,
  pr: PullRequestReference,
): boolean {
  const trimmed = label.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  const num = String(pr.number);
  const fullRef = pr.ref.toLowerCase();
  const shortRef = `${repoShortName(pr.repository).toLowerCase()}#${num}`;
  const cleanUrl = pr.url.toLowerCase();
  if (
    lower === fullRef ||
    lower === shortRef ||
    lower === `#${num}` ||
    lower === cleanUrl ||
    lower === `${cleanUrl}/`
  )
    return true;
  const withoutPrefix = lower.replace(/^(?:pr|pull\s+request)\s+/, "");
  if (withoutPrefix !== lower) {
    return (
      withoutPrefix === fullRef ||
      withoutPrefix === shortRef ||
      withoutPrefix === `#${num}` ||
      withoutPrefix === num
    );
  }
  return false;
}

const NON_PR_NOUN_BEFORE_HASH =
  /(?:^|[\s([{"'—–-])(?:issues?|steps?|items?|findings?|checks?|turns?|calls?|attempts?|rows?|lines?|columns?|options?|phases?|parts?|cases?|tests?|messages?|comments?|threads?|commits?|headings?|sections?|rounds?|runs?|builds?|jobs?|tickets?|bugs?|errors?|warnings?)\s+$/i;

const ISSUE_BEFORE_REPO_REF = /(?:^|[\s([{"'—–-])issues?\s+$/i;

// Matches candidate PR references in plain text:
// 1. Explicit `PR owner/repo#123` (or `PR repo#123`)
// 2. Full `owner/repo#123`
// 3. `PR #123` or `PR 123`
// 4. Short `repo#123`
// 5. Bare `#123`
// Lookbehind/lookahead keep matches out of URLs, file paths, and identifiers.
const PR_MENTION_CANDIDATE =
  /(?<![A-Za-z0-9_./&#-])(?:(?:(PR)[ \t]+)?([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})#([1-9][0-9]{0,8})|(PR)(?:[ \t]*#|[ \t]+)([1-9][0-9]{0,8})|(?:(PR)[ \t]+)?([A-Za-z0-9_.-]{1,100})#([1-9][0-9]{0,8})|#([1-9][0-9]{0,8}))(?![A-Za-z0-9_/-])/gi;

function findByFullRef(
  repository: string,
  number: number,
  scope?: PullRequestLookupScope,
): PullRequestReference | null {
  const needle = repository.toLowerCase();
  for (const list of [scope?.scoped, scope?.global]) {
    if (!list) continue;
    for (const pr of list) {
      if (pr.number === number && pr.repository.toLowerCase() === needle)
        return pr;
    }
  }
  return null;
}

function findUniqueScoped(
  number: number,
  scope?: PullRequestLookupScope,
  repoName?: string,
): PullRequestReference | null {
  const list = scope?.scoped;
  if (!list?.length) return null;
  const repoNeedle = repoName?.toLowerCase();
  let found: PullRequestReference | null = null;
  for (const pr of list) {
    if (pr.number !== number) continue;
    if (
      repoNeedle !== undefined &&
      repoShortName(pr.repository).toLowerCase() !== repoNeedle
    )
      continue;
    if (found && found.url.toLowerCase() !== pr.url.toLowerCase()) return null;
    found = pr;
  }
  return found;
}

function isValidRepoSegment(seg: string): boolean {
  return seg !== "." && seg !== "..";
}

/**
 * Splits literal text around pull request references that resolve cleanly via
 * `scope` or explicit `PR owner/repo#number` syntax. Leaves GitHub issues,
 * ambiguous shorthand numbers, and non-PR `#N` labels (such as `Step #1` or
 * `Finding #2`) as plain text.
 */
export function splitPullRequestMentions(
  text: string,
  scope?: PullRequestLookupScope,
): PullRequestMentionPart[] {
  const parts: PullRequestMentionPart[] = [];
  let at = 0;
  for (const match of text.matchAll(PR_MENTION_CANDIDATE)) {
    const start = match.index;
    const before = text.slice(0, start);
    let resolved: PullRequestReference | null = null;

    const fullPrefix = match[1];
    const owner = match[2];
    const repo = match[3];
    const fullNum = match[4];

    const prPrefix = match[5];
    const prNum = match[6];

    const shortPrefix = match[7];
    const shortRepo = match[8];
    const shortNum = match[9];

    const bareNum = match[10];

    if (owner && repo && fullNum) {
      if (isValidRepoSegment(owner) && isValidRepoSegment(repo)) {
        const number = Number(fullNum);
        const repository = `${owner}/${repo}`;
        if (fullPrefix) {
          resolved = findByFullRef(repository, number, scope) ?? {
            url: `https://github.com/${repository}/pull/${number}`,
            repository,
            number,
            ref: formatPullRequestRef(repository, number),
          };
        } else if (!ISSUE_BEFORE_REPO_REF.test(before)) {
          resolved = findByFullRef(repository, number, scope);
        }
      }
    } else if (prPrefix && prNum) {
      // Only match uppercase/title `PR` (not lowercase word fragments, though
      // boundary already protects word fragments; case-insensitive allows `PR` / `pr`).
      resolved = findUniqueScoped(Number(prNum), scope);
    } else if (shortRepo && shortNum) {
      if (isValidRepoSegment(shortRepo)) {
        const number = Number(shortNum);
        if (shortPrefix || !ISSUE_BEFORE_REPO_REF.test(before)) {
          resolved = findUniqueScoped(number, scope, shortRepo);
        }
      }
    } else if (bareNum) {
      if (!NON_PR_NOUN_BEFORE_HASH.test(before)) {
        resolved = findUniqueScoped(Number(bareNum), scope);
      }
    }

    if (!resolved) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push({ pr: resolved });
    at = start + match[0].length;
  }
  if (at < text.length || parts.length === 0) parts.push(text.slice(at));
  return parts;
}

/**
 * Returns the pull request reference when the entire trimmed string is a single
 * pull request reference (URL, `owner/repo#N`, `PR #N`, etc.). Used to render
 * code-wrapped PR refs like `` `acme/billing#482` `` as PR chips.
 */
export function exactPullRequestMention(
  text: string,
  scope?: PullRequestLookupScope,
): PullRequestReference | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fromUrl = parseExactPullRequestReferenceUrl(trimmed);
  if (fromUrl) return fromUrl;
  const parts = splitPullRequestMentions(trimmed, scope);
  if (parts.length === 1 && typeof parts[0] !== "string") return parts[0]!.pr;
  return null;
}
