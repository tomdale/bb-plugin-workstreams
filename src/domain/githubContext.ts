/**
 * GitHub pull request and issue URLs referenced in a new thread's opening
 * prompt, and the metadata wire shapes and prompt formatting shared by the
 * domain prompt builder, server cache, and machine `gh` reader. Pure.
 */
import { z } from "zod";
import { excerpt, redact } from "./analysis.ts";

/** Most GitHub URLs read from one prompt. */
export const GITHUB_CONTEXT_MAX_URLS = 5;
export const GITHUB_CONTEXT_TITLE_MAX = 300;
export const GITHUB_CONTEXT_BODY_MAX = 4_000;
export const GITHUB_CONTEXT_LABELS_MAX = 20;
export const GITHUB_CONTEXT_FILES_MAX = 20;

export const GITHUB_REFERENCE_KINDS = ["pull-request", "issue"] as const;
export type GitHubReferenceKind = (typeof GITHUB_REFERENCE_KINDS)[number];

export type GitHubUrlTarget = {
  /** Canonical form: `https://<host>/<owner>/<repo>/pull/<n>` or `.../issues/<n>`. */
  readonly url: string;
  readonly hostname: string;
  readonly repository: string;
  readonly kind: GitHubReferenceKind;
  readonly number: number;
};

export const githubItemContextSchema = z.object({
  kind: z.enum(GITHUB_REFERENCE_KINDS),
  url: z.string().max(2048),
  repository: z.string().max(205),
  number: z.number().int().positive(),
  title: z.string().max(GITHUB_CONTEXT_TITLE_MAX),
  body: z.string().max(GITHUB_CONTEXT_BODY_MAX),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean().optional(),
  headRefName: z.string().max(255).nullable().optional(),
  baseRefName: z.string().max(255).nullable().optional(),
  author: z.string().max(100).nullable().optional(),
  additions: z.number().int().min(0).optional(),
  deletions: z.number().int().min(0).optional(),
  changedFiles: z.number().int().min(0).optional(),
  createdAt: z.string().max(64).nullable().optional(),
  labels: z.array(z.string().max(120)).max(GITHUB_CONTEXT_LABELS_MAX),
  files: z.array(z.string().max(500)).max(GITHUB_CONTEXT_FILES_MAX).optional(),
});
export type GitHubItemContext = z.infer<typeof githubItemContextSchema>;

/** Summary of a fetched pull request shown as an attachment in the composer. */
export const previewPullRequestSchema = z.object({
  url: z.string().max(2048),
  repository: z.string().max(205),
  number: z.number().int().positive(),
  title: z.string().max(GITHUB_CONTEXT_TITLE_MAX),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
});
export type PreviewPullRequest = z.infer<typeof previewPullRequestSchema>;

export function previewPullRequestsFromContext(
  items: readonly GitHubItemContext[],
): PreviewPullRequest[] {
  return items
    .filter((item) => item.kind === "pull-request")
    .map((item) => ({
      url: item.url,
      repository: item.repository,
      number: item.number,
      title: item.title,
      state: item.state,
      isDraft: item.isDraft === true,
    }));
}

export const GITHUB_CONTEXT_FAILURES = [
  "gh_missing",
  "auth",
  "not_found",
  "rate_limit",
  "unavailable",
] as const;
export type GitHubContextFailure = (typeof GITHUB_CONTEXT_FAILURES)[number];

export const githubContextLookupSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("found"),
    url: z.string().max(2048),
    item: githubItemContextSchema,
  }),
  z.object({
    outcome: z.literal("failed"),
    url: z.string().max(2048),
    failure: z.enum(GITHUB_CONTEXT_FAILURES),
    message: z.string().max(500),
    retryAfterMs: z.number().nullable(),
  }),
]);
export type GitHubContextLookup = z.infer<typeof githubContextLookupSchema>;

// --- URL parsing and extraction ---------------------------------------------

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PR_TAB = new Set(["files", "changes", "commits", "checks", "conflicts"]);
const COMMIT_SHA = /^[0-9a-f]{7,40}$/i;
const POSITIVE_NUMBER = /^[1-9][0-9]{0,8}$/;
const RAW_HTTPS_URL = /https:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"]+$/;

/**
 * Parses one full `https` GitHub pull request or issue URL into its canonical
 * target. Drops tabs (`/files`, `/changes`, `/commits/<sha>`, `/checks`,
 * `/conflicts`), queries, and fragments, and normalizes `www.github.com` to
 * `github.com`.
 */
export function parseGitHubUrl(
  input: string,
): { ok: true; target: GitHubUrlTarget } | { ok: false } {
  const text = input.trim();
  if (!text || text.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(text))
    return { ok: false };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return { ok: false };
  const rawHost = url.hostname.toLowerCase();
  const hostname = rawHost === "www.github.com" ? "github.com" : rawHost;
  const labels = hostname.split(".");
  if (
    labels.length < 2 ||
    !labels.every((label) => HOST_LABEL.test(label)) ||
    /^[0-9.]+$/.test(hostname)
  )
    return { ok: false };
  const path = url.pathname.endsWith("/")
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const parts = path.split("/").slice(1);
  const [owner, repo, kindSegment, rawNumber, tab, commit, ...rest] = parts;
  if (
    !owner ||
    !repo ||
    !rawNumber ||
    rest.length > 0 ||
    !NAME.test(owner) ||
    !NAME.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !POSITIVE_NUMBER.test(rawNumber)
  )
    return { ok: false };

  let kind: GitHubReferenceKind;
  if (kindSegment === "pull") {
    if (tab !== undefined) {
      if (!PR_TAB.has(tab)) return { ok: false };
      if (
        commit !== undefined &&
        !(tab === "commits" && COMMIT_SHA.test(commit))
      )
        return { ok: false };
    } else if (commit !== undefined) {
      return { ok: false };
    }
    kind = "pull-request";
  } else if (kindSegment === "issues") {
    if (tab !== undefined || commit !== undefined) return { ok: false };
    kind = "issue";
  } else {
    return { ok: false };
  }

  const number = Number(rawNumber);
  return {
    ok: true,
    target: {
      url: `https://${hostname}/${owner}/${repo}/${kindSegment}/${number}`,
      hostname,
      repository: `${owner}/${repo}`,
      kind,
      number,
    },
  };
}

/**
 * Extracts up to `GITHUB_CONTEXT_MAX_URLS` distinct GitHub pull request or
 * issue URLs from freeform prompt text, preserving first-seen order.
 */
export function extractGitHubUrls(text: string): GitHubUrlTarget[] {
  const seen = new Set<string>();
  const targets: GitHubUrlTarget[] = [];
  for (const match of text.matchAll(RAW_HTTPS_URL)) {
    const candidate = match[0].replace(TRAILING_PUNCTUATION, "");
    const parsed = parseGitHubUrl(candidate);
    if (!parsed.ok || seen.has(parsed.target.url)) continue;
    seen.add(parsed.target.url);
    targets.push(parsed.target);
    if (targets.length >= GITHUB_CONTEXT_MAX_URLS) break;
  }
  return targets;
}

// --- Prompt formatting ------------------------------------------------------

const UNPRINTABLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;

const oneLine = (text: string, max: number) =>
  redact(text)
    .replace(UNPRINTABLE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const BODY_PROMPT_CHARS_FEW = 1_200;
const BODY_PROMPT_CHARS_MANY = 700;

/**
 * Formats one fetched GitHub pull request or issue as bounded, redacted plain
 * text for `<github_context>` in the start prompt.
 */
export function formatGitHubContextItem(
  item: GitHubItemContext,
  totalItems = 1,
): string {
  const kindLabel = item.kind === "pull-request" ? "Pull request" : "Issue";
  const statusParts = [
    item.state.toLowerCase(),
    ...(item.isDraft ? ["draft"] : []),
  ];
  const lines = [
    `${kindLabel}: ${oneLine(item.repository, 205)}#${item.number} (${statusParts.join(", ")})`,
    `URL: ${oneLine(item.url, 500)}`,
    `Title: ${oneLine(item.title, GITHUB_CONTEXT_TITLE_MAX)}`,
  ];
  if (item.headRefName) {
    const head = oneLine(item.headRefName, 160);
    const base = item.baseRefName ? oneLine(item.baseRefName, 160) : null;
    lines.push(base ? `Branch: ${head} -> ${base}` : `Branch: ${head}`);
  }
  const labels = item.labels.map((label) => oneLine(label, 80)).filter(Boolean);
  if (labels.length > 0) lines.push(`Labels: ${labels.join(", ")}`);
  const files = (item.files ?? [])
    .map((file) => oneLine(file, 200))
    .filter(Boolean);
  if (files.length > 0) lines.push(`Changed files: ${files.join(", ")}`);
  const bodyMax =
    totalItems <= 2 ? BODY_PROMPT_CHARS_FEW : BODY_PROMPT_CHARS_MANY;
  const body = excerpt(redact(item.body).trim(), bodyMax);
  if (body) lines.push(`Description:\n${body}`);
  return lines.join("\n");
}
