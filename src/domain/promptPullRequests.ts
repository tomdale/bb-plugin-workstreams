/**
 * Closed-set pull request relevance selection shared by `start` and `turn-end`.
 *
 * Prompts can mention pull request URLs for many reasons (pasted traces, prior
 * art, examples, merged references). Rather than linking every URL a prompt
 * contains, `start` and `turn-end` pass candidate pull requests here and ask
 * the model which ones the thread is directly working on. Pure.
 */
import { z } from "zod";
import { redact, tagged } from "./analysis.ts";
import {
  extractGitHubUrls,
  GITHUB_CONTEXT_MAX_URLS,
  type GitHubItemContext,
} from "./githubContext.ts";

export type PullRequestCandidate = {
  readonly url: string;
  readonly repository: string;
  readonly number: number;
  readonly title?: string | null;
  readonly state?: "OPEN" | "CLOSED" | "MERGED" | null;
};

/** Metadata for a pull request already tracked in Workstreams. */
export type KnownPullRequest = PullRequestCandidate;

/** Metadata for a pull request already linked to the thread being analyzed. */
export type LinkedPullRequestContext = {
  readonly repository: string;
  readonly number: number;
  readonly title?: string | null;
  readonly state?: "OPEN" | "CLOSED" | "MERGED" | null;
};

const EXPLICIT_REPO_PR =
  /(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#([1-9][0-9]{0,8})\b/g;
const SHORTHAND_PR = /\b(?:pull\s+request|pr)\s+#?([1-9][0-9]{0,8})\b/gi;

/**
 * Extracts up to `GITHUB_CONTEXT_MAX_URLS` distinct GitHub pull request
 * candidates from prompt or turn text in first-seen order, skipping URLs
 * already linked to the thread and enriching with fetched or tracked metadata
 * when available.
 *
 * Full GitHub URLs come first. When `knownPullRequests` is provided, explicit
 * `owner/repo#number` mentions and unambiguous `PR #N` / `pull request #N`
 * mentions that match a tracked pull request are also included so the model
 * can judge relevance and see the pull request's title.
 */
export function pullRequestCandidatesFromText(
  texts: readonly string[],
  options: {
    readonly linked?: ReadonlySet<string>;
    readonly githubContext?: readonly GitHubItemContext[];
    readonly knownPullRequests?: readonly KnownPullRequest[];
  } = {},
): PullRequestCandidate[] {
  const byUrl = new Map(
    (options.githubContext ?? [])
      .filter((item) => item.kind === "pull-request")
      .map((item) => [item.url.toLowerCase(), item]),
  );
  const linkedLower = new Set(
    [...(options.linked ?? [])].map((url) => url.toLowerCase()),
  );
  const knownByUrl = new Map<string, KnownPullRequest>();
  const knownByRepoNumber = new Map<string, KnownPullRequest>();
  const knownByUniqueNumber = new Map<number, KnownPullRequest | null>();
  for (const pr of options.knownPullRequests ?? []) {
    const urlKey = pr.url.toLowerCase();
    if (!knownByUrl.has(urlKey)) knownByUrl.set(urlKey, pr);
    const repoKey = `${pr.repository.toLowerCase()}#${pr.number}`;
    if (!knownByRepoNumber.has(repoKey)) knownByRepoNumber.set(repoKey, pr);
    const existing = knownByUniqueNumber.get(pr.number);
    if (existing === undefined) knownByUniqueNumber.set(pr.number, pr);
    else if (existing && existing.url.toLowerCase() !== urlKey)
      knownByUniqueNumber.set(pr.number, null);
  }
  const seen = new Set<string>();
  const out: PullRequestCandidate[] = [];
  const add = (
    target: {
      readonly url: string;
      readonly repository: string;
      readonly number: number;
    },
    fallbackMeta?: KnownPullRequest,
  ): boolean => {
    const urlKey = target.url.toLowerCase();
    if (linkedLower.has(urlKey) || seen.has(urlKey)) return false;
    seen.add(urlKey);
    const fetched = byUrl.get(urlKey);
    const known = knownByUrl.get(urlKey) ?? fallbackMeta;
    const title = fetched?.title ?? known?.title ?? null;
    const state = fetched?.state ?? known?.state ?? null;
    out.push({
      url: target.url,
      repository: target.repository,
      number: target.number,
      ...(title ? { title } : {}),
      ...(state ? { state } : {}),
    });
    return out.length >= GITHUB_CONTEXT_MAX_URLS;
  };
  for (const text of texts) {
    for (const target of extractGitHubUrls(text)) {
      if (target.kind !== "pull-request") continue;
      if (add(target)) return out;
    }
  }
  if (knownByUrl.size > 0) {
    for (const text of texts) {
      for (const match of text.matchAll(EXPLICIT_REPO_PR)) {
        const key = `${match[1]!.toLowerCase()}#${match[2]!}`;
        const pr = knownByRepoNumber.get(key);
        if (pr && add(pr, pr)) return out;
      }
      for (const match of text.matchAll(SHORTHAND_PR)) {
        const number = Number(match[1]);
        const pr = knownByUniqueNumber.get(number);
        if (pr && add(pr, pr)) return out;
      }
    }
  }
  return out;
}

const candidateId = (index: number) => `pr${index + 1}`;

const formatPullRequestMeta = (pr: LinkedPullRequestContext) => {
  const state = pr.state ? ` (${pr.state.toLowerCase()})` : "";
  const title = pr.title
    ? ` — ${redact(pr.title).replace(/\s+/g, " ").trim().slice(0, 140)}`
    : "";
  return `${pr.repository}#${pr.number}${state}${title}`;
};

const candidateLine = (short: string, pr: PullRequestCandidate) =>
  `- [${short}] ${formatPullRequestMeta(pr)} (${pr.url})`;

/** Prompt section describing pull requests already linked to this thread. */
export function linkedPullRequestsSection(
  pullRequests: readonly LinkedPullRequestContext[] | undefined,
): string {
  if (!pullRequests || pullRequests.length === 0) return "";
  const lines = pullRequests
    .slice(0, GITHUB_CONTEXT_MAX_URLS)
    .map((pr) => `- ${formatPullRequestMeta(pr)}`);
  return `Pull requests already linked to this thread (their numbers are shown as metadata beside the row; use their titles to know what they are about):\n${tagged(
    "linked_pull_requests",
    lines.join("\n"),
  )}`;
}

/** Prompt section listing candidate PRs, or empty string when there are none. */
export function pullRequestCandidateSection(
  candidates: readonly PullRequestCandidate[] | undefined,
): string {
  if (!candidates || candidates.length === 0) return "";
  return `Pull requests mentioned here that are not yet linked to this thread (when a title is shown, use it to know what the pull request is about):\n${tagged(
    "pull_request_candidates",
    candidates.map((pr, i) => candidateLine(candidateId(i), pr)).join("\n"),
  )}`;
}

export const TRACK_PULL_REQUESTS_KEY = '"trackPullRequests": string[]';

export const TRACK_PULL_REQUESTS_FIELD =
  '- trackPullRequests: IDs (without brackets, e.g. "pr1") from <pull_request_candidates> for pull requests this thread is directly working on — checking status, reviewing, updating, fixing, investigating CI or merge conflicts, coordinating fixes, or shipping. Return [] for pull requests mentioned only as background context, examples, prior merged work, pasted traces or logs, or unrelated references.';

/** JSON Schema property for `trackPullRequests`, empty when no candidates are supplied. */
export function pullRequestCandidateProperties(
  candidates: readonly PullRequestCandidate[] | undefined,
): Record<string, unknown> {
  if (!candidates || candidates.length === 0) return {};
  return {
    trackPullRequests: {
      type: "array",
      items: {
        type: "string",
        enum: candidates.map((_, i) => candidateId(i)),
      },
    },
  };
}

const trackedPullRequestsSchema = z
  .object({
    trackPullRequests: z.array(z.string()).catch([]),
  })
  .catch({ trackPullRequests: [] });

/**
 * Resolves `trackPullRequests` from a decoded answer back to canonical PR URLs
 * present in `candidates`, dropping unknown IDs and deduplicating in order.
 */
export function parseTrackedPullRequests(
  raw: unknown,
  candidates: readonly PullRequestCandidate[] | undefined,
): string[] {
  if (!candidates || candidates.length === 0) return [];
  const byShort = new Map(candidates.map((pr, i) => [candidateId(i), pr.url]));
  const byUrl = new Map(candidates.map((pr) => [pr.url, pr.url]));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of trackedPullRequestsSchema.parse(raw).trackPullRequests) {
    const trimmed = item.trim();
    const bare =
      trimmed.startsWith("[") && trimmed.endsWith("]")
        ? trimmed.slice(1, -1).trim()
        : trimmed;
    const url = byShort.get(bare) ?? byUrl.get(trimmed);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}
