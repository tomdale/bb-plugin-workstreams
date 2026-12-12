/**
 * Deterministic extraction of GitHub pull request(s) provided as task context
 * in a thread's first user prompt, so enhanced responses show a GitHub-styled PR card
 * verbatim at the top of the first enhanced response without relying on the
 * presentation model or conflating task-context PRs with live attached PRs.
 */
import { extractGitHubUrls, type GitHubItemContext } from "../githubContext.ts";
import type { TrackedPullRequest } from "../pullRequests.ts";
import {
  ENHANCED_RESPONSE_LIMITS,
  DOCUMENT_LIMITS,
  isEnhancedResponseDocument,
  type EnhancedDocument,
  type PullRequestEnhancedResponseModule,
  type EnhancedResponsePullRequestState,
} from "./document.ts";
import {
  cleanPullRequestBody,
  formatPullRequestDate,
} from "./githubMarkdown.ts";

/** Most task-context PR cards prepended deterministically on turn 1. */
export const MAX_TRIGGER_PULL_REQUESTS = 3;

const DEBUG_CONTEXT_FOOTER =
  /(?:\r?\n---\r?\n+\s*## Workstreams debug context\b|^## Workstreams debug context\b)[\s\S]*$/i;

const UNTRUSTED_SLACK_TAG =
  /<untrusted_slack_([a-z0-9_-]+)>[\s\S]*?<\/untrusted_slack_\1>/gi;

const FENCED_CODE = /(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1[ \t]*(?=\n|$)/g;

const DISALLOWED_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Matches HTML-like tags that `validateDocument`'s `checkPlainLabel` rejects. */
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi;

/** Structured PR hints parsed directly from a prompt (e.g. `Pull request details:`). */
export type PromptPullRequestDetails = {
  readonly repository?: string;
  readonly number?: number;
  readonly url?: string;
  readonly title?: string;
  readonly author?: string;
  readonly baseBranch?: string;
  readonly headBranch?: string;
};

/** One GitHub PR referenced as task context in a thread's first prompt. */
export type PromptPullRequestReference = {
  readonly url: string;
  readonly hostname: string;
  readonly repository: string;
  readonly number: number;
  readonly promptDetails?: PromptPullRequestDetails;
};

function sanitizePlainLabel(raw: string, limit: number): string {
  const cleaned = raw
    .replace(/\r\n?/g, " ")
    .replace(DISALLOWED_CONTROL, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(HTML_TAG, (tag) => `‹${tag.slice(1, -1)}›`);
  if (cleaned.length <= limit) return cleaned;
  return `${cleaned.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

function validHttpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > DOCUMENT_LIMITS.url || /\s/.test(trimmed))
    return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:")
      return trimmed;
  } catch {
    return undefined;
  }
  return undefined;
}

/** Strips debug footers, Slack trigger envelopes, and fenced code blocks. */
function stripNonTaskContextText(prompt: string): string {
  return prompt
    .replace(DEBUG_CONTEXT_FOOTER, "")
    .replace(UNTRUSTED_SLACK_TAG, "")
    .replace(FENCED_CODE, "");
}

function cleanBranchValue(raw: string): string | undefined {
  const trimmed = raw.trim();
  // Match "`branch` (`sha`)" or "`branch`" or "branch (sha)"
  const backtick = /^`([^`]+)`/.exec(trimmed);
  if (backtick?.[1]?.trim()) return backtick[1].trim();
  const bare = /^([^\s(`]+)/.exec(trimmed);
  return bare?.[1]?.trim() || undefined;
}

/**
 * Parses a structured `Pull request details:` bullet block if present in the
 * opening prompt, providing fallback metadata when `gh` is unavailable.
 */
function parseStructuredPullRequestDetails(
  text: string,
): PromptPullRequestDetails | null {
  const headerIdx = text.search(/^Pull request details\s*:/im);
  if (headerIdx < 0) return null;
  const afterHeader = text.slice(headerIdx).split(/\r?\n/).slice(1);
  let repository: string | undefined;
  let number: number | undefined;
  let url: string | undefined;
  let title: string | undefined;
  let author: string | undefined;
  let baseBranch: string | undefined;
  let headBranch: string | undefined;

  for (const line of afterHeader) {
    if (!line.trim()) break;
    const bullet = /^\s*[-*]\s+([^:]+):\s*(.+)$/.exec(line);
    if (!bullet) break;
    const key = bullet[1]!.trim().toLowerCase();
    const value = bullet[2]!.trim();
    if (!value) continue;
    if (key === "repository" || key === "repo") {
      repository = value.replace(/^`|`$/g, "").trim();
    } else if (key === "url") {
      url = validHttpUrl(value.replace(/^<|>$/g, ""));
    } else if (key === "pr" || key === "pull request") {
      const prMatch = /^#?(\d+)\s*(?:[—–:-]\s*(.+))?$/.exec(value);
      if (prMatch) {
        const parsedNum = Number(prMatch[1]);
        if (Number.isInteger(parsedNum) && parsedNum > 0) number = parsedNum;
        if (prMatch[2]?.trim()) title = prMatch[2].trim();
      }
    } else if (key === "title") {
      title = value;
    } else if (key === "author") {
      author = value.replace(/^@/, "").replace(/^`|`$/g, "").trim();
    } else if (key === "base" || key === "base branch") {
      baseBranch = cleanBranchValue(value);
    } else if (key === "head" || key === "head branch") {
      headBranch = cleanBranchValue(value);
    }
  }

  if (!repository && !number && !url && !title) return null;
  return {
    ...(repository ? { repository } : {}),
    ...(number !== undefined ? { number } : {}),
    ...(url ? { url } : {}),
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(baseBranch ? { baseBranch } : {}),
    ...(headBranch ? { headBranch } : {}),
  };
}

/**
 * Extracts up to `MAX_TRIGGER_PULL_REQUESTS` unique GitHub PR references from
 * a thread's first user prompt (ignoring debug context footers, Slack trigger
 * envelopes, and fenced code blocks).
 */
export function extractPromptPullRequests(
  userPrompt: string | null | undefined,
): PromptPullRequestReference[] {
  if (!userPrompt) return [];
  const stripped = stripNonTaskContextText(userPrompt);
  if (!stripped.trim()) return [];
  const details = parseStructuredPullRequestDetails(stripped);
  const targets = extractGitHubUrls(stripped).filter(
    (target) => target.kind === "pull-request",
  );

  const refs: PromptPullRequestReference[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    const key = target.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const matchesDetails =
      details !== null &&
      ((details.url && details.url.toLowerCase() === key) ||
        (details.repository?.toLowerCase() ===
          target.repository.toLowerCase() &&
          details.number === target.number) ||
        (details.number === target.number && !details.repository));
    refs.push({
      url: target.url,
      hostname: target.hostname,
      repository: target.repository,
      number: target.number,
      ...(matchesDetails && details ? { promptDetails: details } : {}),
    });
    if (refs.length >= MAX_TRIGGER_PULL_REQUESTS) break;
  }

  // Fallback: structured `Pull request details:` with repo + number even if no bare URL was written.
  if (
    refs.length === 0 &&
    details?.repository &&
    details.number !== undefined &&
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(details.repository)
  ) {
    refs.push({
      url: `https://github.com/${details.repository}/pull/${details.number}`,
      hostname: "github.com",
      repository: details.repository,
      number: details.number,
      promptDetails: details,
    });
  }

  return refs;
}

function stateFromContext(
  item: GitHubItemContext,
): EnhancedResponsePullRequestState {
  if (item.state === "MERGED") return "merged";
  if (item.state === "CLOSED") return "closed";
  if (item.isDraft) return "draft";
  return "open";
}

function stateFromTracked(
  pr: TrackedPullRequest,
): EnhancedResponsePullRequestState {
  if (pr.status === "merged") return "merged";
  if (pr.status === "closed") return "closed";
  if (pr.status === "draft" || pr.isDraft) return "draft";
  return "open";
}

/**
 * Builds validated-shape `PullRequestEnhancedResponseModule` items from prompt PR
 * references enriched by GitHub context metadata and/or tracked PR snapshots.
 * References with no resolvable title (e.g. unreachable private URL with no
 * prompt details) are omitted rather than rendering empty stub cards.
 */
export function buildPullRequestTriggerModules(
  refs: readonly PromptPullRequestReference[],
  options: {
    readonly githubContext?: readonly GitHubItemContext[];
    readonly trackedPullRequests?: readonly TrackedPullRequest[];
    readonly collapsed?: boolean;
  } = {},
): PullRequestEnhancedResponseModule[] {
  const contextByUrl = new Map<string, GitHubItemContext>();
  for (const item of options.githubContext ?? []) {
    if (item.kind === "pull-request") {
      contextByUrl.set(item.url.toLowerCase(), item);
    }
  }
  const trackedByUrl = new Map<string, TrackedPullRequest>();
  for (const pr of options.trackedPullRequests ?? []) {
    trackedByUrl.set(pr.url.toLowerCase(), pr);
  }

  const out: PullRequestEnhancedResponseModule[] = [];
  for (const ref of refs.slice(0, MAX_TRIGGER_PULL_REQUESTS)) {
    const key = ref.url.toLowerCase();
    const ctx = contextByUrl.get(key);
    const tracked = trackedByUrl.get(key);
    const details = ref.promptDetails;

    const rawTitle =
      ctx?.title?.trim() || tracked?.title?.trim() || details?.title?.trim();
    if (!rawTitle) continue;

    const repository = sanitizePlainLabel(
      ctx?.repository || tracked?.repository || ref.repository,
      ENHANCED_RESPONSE_LIMITS.prRepository,
    );
    const title = sanitizePlainLabel(
      rawTitle,
      ENHANCED_RESPONSE_LIMITS.prTitle,
    );
    const url = validHttpUrl(ctx?.url || tracked?.url || ref.url);
    if (!repository || !title || !url) continue;

    const state: EnhancedResponsePullRequestState | undefined = ctx
      ? stateFromContext(ctx)
      : tracked
        ? stateFromTracked(tracked)
        : undefined;

    const rawAuthor =
      ctx?.author?.trim() || tracked?.author?.trim() || details?.author?.trim();
    const author = rawAuthor
      ? sanitizePlainLabel(rawAuthor, ENHANCED_RESPONSE_LIMITS.prAuthor)
      : undefined;

    const rawBase =
      ctx?.baseRefName?.trim() ||
      tracked?.baseRefName?.trim() ||
      details?.baseBranch?.trim();
    const baseBranch = rawBase
      ? sanitizePlainLabel(rawBase, ENHANCED_RESPONSE_LIMITS.prBranch)
      : undefined;

    const rawHead =
      ctx?.headRefName?.trim() ||
      tracked?.headRefName?.trim() ||
      details?.headBranch?.trim();
    const headBranch = rawHead
      ? sanitizePlainLabel(rawHead, ENHANCED_RESPONSE_LIMITS.prBranch)
      : undefined;

    const additions =
      typeof ctx?.additions === "number"
        ? ctx.additions
        : tracked &&
            (tracked.additions > 0 ||
              tracked.deletions > 0 ||
              tracked.changedFiles > 0)
          ? tracked.additions
          : undefined;
    const deletions =
      typeof ctx?.deletions === "number"
        ? ctx.deletions
        : tracked &&
            (tracked.additions > 0 ||
              tracked.deletions > 0 ||
              tracked.changedFiles > 0)
          ? tracked.deletions
          : undefined;
    const changedFiles =
      typeof ctx?.changedFiles === "number"
        ? ctx.changedFiles
        : tracked && tracked.changedFiles > 0
          ? tracked.changedFiles
          : undefined;

    const rawLabels = (ctx?.labels ?? [])
      .map((label) =>
        sanitizePlainLabel(label, ENHANCED_RESPONSE_LIMITS.prLabel),
      )
      .filter(Boolean)
      .slice(0, ENHANCED_RESPONSE_LIMITS.prLabels);

    const createdAt = formatPullRequestDate(ctx?.createdAt);
    const body = cleanPullRequestBody(ctx?.body || tracked?.body);

    out.push({
      type: "pull_request",
      repository,
      number: ref.number,
      url,
      title,
      ...(state ? { state } : {}),
      ...(author ? { author } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      ...(headBranch ? { headBranch } : {}),
      ...(additions !== undefined ? { additions } : {}),
      ...(deletions !== undefined ? { deletions } : {}),
      ...(changedFiles !== undefined ? { changedFiles } : {}),
      ...(rawLabels.length > 0 ? { labels: rawLabels } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(body ? { body } : {}),
      ...(options.collapsed ? { collapsed: true } : {}),
    });
  }
  return out;
}

/**
 * Places `triggers` at the front of a `EnhancedResponseDocument`'s modules (immediately
 * after any leading `slack` module), replacing any model-emitted `pull_request`
 * modules, keeping total modules within `ENHANCED_RESPONSE_LIMITS.modules`, and trimming
 * PR `body` text if needed to stay within `ENHANCED_RESPONSE_LIMITS.chars`.
 */
export function prependPullRequestTriggers(
  document: EnhancedDocument,
  triggers: readonly PullRequestEnhancedResponseModule[],
): EnhancedDocument {
  if (!isEnhancedResponseDocument(document) || triggers.length === 0)
    return document;
  const leadingSlack = document.modules.filter((mod) => mod.type === "slack");
  const rest = document.modules.filter(
    (mod) => mod.type !== "slack" && mod.type !== "pull_request",
  );
  const cappedTriggers = triggers.slice(
    0,
    Math.max(0, ENHANCED_RESPONSE_LIMITS.modules - leadingSlack.length),
  );
  const maxRest = Math.max(
    0,
    ENHANCED_RESPONSE_LIMITS.modules -
      leadingSlack.length -
      cappedTriggers.length,
  );
  while (rest.length > maxRest) {
    let dropIdx = -1;
    for (let i = rest.length - 1; i >= 0; i--) {
      const t = rest[i]!.type;
      if (t === "links" || t === "discussion") {
        dropIdx = i;
        break;
      }
    }
    rest.splice(dropIdx >= 0 ? dropIdx : rest.length - 1, 1);
  }

  const assemble = (
    prs: readonly PullRequestEnhancedResponseModule[],
  ): EnhancedDocument => ({
    ...document,
    modules: [...leadingSlack, ...prs, ...rest],
  });

  const candidate = assemble(cappedTriggers);
  if (JSON.stringify(candidate).length <= ENHANCED_RESPONSE_LIMITS.chars)
    return candidate;

  // If the full PR body pushes the brief over the JSON budget, clip or omit body
  // so the task-context PR header still renders cleanly.
  const clipped = assemble(
    cappedTriggers.map((pr) => {
      if (!pr.body) return pr;
      const shorter = cleanPullRequestBody(pr.body, 500);
      if (!shorter) {
        const { body: _drop, ...withoutBody } = pr;
        return withoutBody;
      }
      return { ...pr, body: shorter };
    }),
  );
  if (JSON.stringify(clipped).length <= ENHANCED_RESPONSE_LIMITS.chars)
    return clipped;

  return assemble(
    cappedTriggers.map(({ body: _drop, ...withoutBody }) => withoutBody),
  );
}
