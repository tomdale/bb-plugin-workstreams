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

/**
 * Extracts up to `GITHUB_CONTEXT_MAX_URLS` distinct GitHub pull request
 * candidates from prompt text in first-seen order, skipping URLs already
 * linked to the thread and enriching with fetched metadata when available.
 */
export function pullRequestCandidatesFromText(
  texts: readonly string[],
  options: {
    readonly linked?: ReadonlySet<string>;
    readonly githubContext?: readonly GitHubItemContext[];
  } = {},
): PullRequestCandidate[] {
  const byUrl = new Map(
    (options.githubContext ?? [])
      .filter((item) => item.kind === "pull-request")
      .map((item) => [item.url, item]),
  );
  const seen = new Set<string>();
  const out: PullRequestCandidate[] = [];
  for (const text of texts) {
    for (const target of extractGitHubUrls(text)) {
      if (target.kind !== "pull-request") continue;
      if (options.linked?.has(target.url) || seen.has(target.url)) continue;
      seen.add(target.url);
      const meta = byUrl.get(target.url);
      out.push({
        url: target.url,
        repository: target.repository,
        number: target.number,
        ...(meta ? { title: meta.title, state: meta.state } : {}),
      });
      if (out.length >= GITHUB_CONTEXT_MAX_URLS) return out;
    }
  }
  return out;
}

const candidateId = (index: number) => `pr${index + 1}`;

const candidateLine = (short: string, pr: PullRequestCandidate) => {
  const state = pr.state ? ` (${pr.state.toLowerCase()})` : "";
  const title = pr.title
    ? ` — ${redact(pr.title).replace(/\s+/g, " ").trim().slice(0, 140)}`
    : "";
  return `- [${short}] ${pr.repository}#${pr.number}${state}${title} (${pr.url})`;
};

/** Prompt section listing candidate PRs, or empty string when there are none. */
export function pullRequestCandidateSection(
  candidates: readonly PullRequestCandidate[] | undefined,
): string {
  if (!candidates || candidates.length === 0) return "";
  return `Pull requests mentioned in the request(s) that are not yet linked to this thread:\n${tagged(
    "pull_request_candidates",
    candidates.map((pr, i) => candidateLine(candidateId(i), pr)).join("\n"),
  )}`;
}

export const TRACK_PULL_REQUESTS_KEY = '"trackPullRequests": string[]';

export const TRACK_PULL_REQUESTS_FIELD =
  '- trackPullRequests: IDs (without brackets, e.g. "pr1") from <pull_request_candidates> for pull requests this thread is directly working on — reviewing, updating, fixing, investigating CI or merge conflicts, or shipping. Return [] for pull requests mentioned only as background context, examples, prior merged work, pasted traces or logs, or unrelated references.';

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
