/**
 * Pure schemas, lexical scoring, highlight extraction, and hybrid ranking for
 * the Workstreams thread search dialog (`searchThreads` RPC + instant local
 * keyword matching).
 *
 * Hybrid search pairs zero-latency local keyword matching over live active
 * threads with server-side semantic + lexical search over analyzed active and
 * archived threads. Exact title matches stay at the top while conceptual hits
 * surface cleanly with their goal or digest excerpt.
 */
import { z } from "zod";
import type { WorkState } from "./analysis.ts";
import {
  threadMatchPullRequestSchema,
  type ThreadMatchPullRequest,
  type ThreadMatchSignal,
} from "./threadEmbeddings.ts";

export const threadSearchScopeSchema = z.enum(["all", "active", "archived"]);
export type ThreadSearchScope = z.infer<typeof threadSearchScopeSchema>;

export const threadSearchModeSchema = z.enum(["hybrid", "keyword"]);
export type ThreadSearchMode = z.infer<typeof threadSearchModeSchema>;

export const threadSearchMatchKindSchema = z.enum([
  "both",
  "keyword",
  "semantic",
]);
export type ThreadSearchMatchKind = z.infer<typeof threadSearchMatchKindSchema>;

export const threadSearchNoticeKindSchema = z.enum([
  "spend-cap",
  "not-indexed",
  "error",
]);
export type ThreadSearchNoticeKind = z.infer<
  typeof threadSearchNoticeKindSchema
>;

export const threadSearchNoticeSchema = z.object({
  kind: threadSearchNoticeKindSchema,
  message: z.string(),
});
export type ThreadSearchNotice = z.infer<typeof threadSearchNoticeSchema>;

const threadMatchSignalSchema = z.enum([
  "semantic",
  "shared-pr",
  "mention",
  "shared-source",
  "hierarchy",
  "shared-files",
  "same-workstream",
  "lexical",
]);

const workStateSchema = z.enum([
  "needs-input",
  "waiting",
  "complete",
  "blocked",
]);

export const threadSearchHitSchema = z.object({
  threadId: z.string(),
  title: z.string(),
  score: z.number(),
  semanticScore: z.number(),
  signals: z.array(threadMatchSignalSchema),
  matchKind: threadSearchMatchKindSchema,
  status: z.string().nullable(),
  workstreamId: z.string().nullable(),
  workstream: z.string().nullable(),
  projectId: z.string().nullable(),
  branchName: z.string().nullable(),
  parentThreadId: z.string().nullable(),
  updatedAt: z.number().nullable(),
  archivedAt: z.number().nullable(),
  goal: z.string().nullable(),
  digest: z.string().nullable(),
  recap: z.string().nullable(),
  state: workStateSchema.nullable(),
  pullRequests: z.array(threadMatchPullRequestSchema),
});

export type ThreadSearchHit = z.infer<typeof threadSearchHitSchema>;

export const threadSearchIndexSummarySchema = z.object({
  embedded: z.number(),
  totalAnalyzed: z.number(),
  model: z.string(),
  dimensions: z.number(),
});

export const threadSearchResponseSchema = z.object({
  query: z.string(),
  mode: threadSearchModeSchema,
  notice: threadSearchNoticeSchema.nullable(),
  index: threadSearchIndexSummarySchema,
  active: z.array(threadSearchHitSchema),
  archived: z.array(threadSearchHitSchema),
});

export type ThreadSearchResponse = z.infer<typeof threadSearchResponseSchema>;

export type HighlightRange = {
  readonly start: number;
  readonly end: number;
};

export type LexicalSearchFields = {
  readonly title: string;
  readonly goal?: string | null;
  readonly digest?: string | null;
  readonly recap?: string | null;
  readonly workstream?: string | null;
  readonly branchName?: string | null;
  readonly pullRequests?: readonly ThreadMatchPullRequest[];
};

export type LexicalMatchScore = {
  /** Normalized lexical score in `[0, 1.5]`; `0` means no match. */
  readonly score: number;
  /** True when the query phrase or any token matched the title. */
  readonly titleHit: boolean;
  /** True when the full query matches the start of the title or a title word. */
  readonly exactTitlePrefix: boolean;
};

export type LocalThreadSearchCandidate = {
  readonly threadId: string;
  readonly title: string;
  readonly status: string | null;
  readonly workstreamId: string | null;
  readonly workstream: string | null;
  readonly projectId: string | null;
  readonly branchName: string | null;
  readonly parentThreadId: string | null;
  readonly updatedAt: number | null;
  readonly goal: string | null;
  readonly digest: string | null;
  readonly recap: string | null;
  readonly state: WorkState | null;
  readonly pullRequests: readonly ThreadMatchPullRequest[];
};

const WORD_TOKEN_RE = /[\p{L}\p{N}][\p{L}\p{N}_#/-]*/gu;
const SIMPLE_WORD_RE = /[\p{L}\p{N}]+/gu;
const MAX_HIGHLIGHT_RANGES = 8;

/** Splits a user query into distinct lowercase tokens. */
export function splitSearchTokens(query: string): string[] {
  const seen = new Set<string>();
  for (const match of query.toLowerCase().matchAll(WORD_TOKEN_RE)) {
    const token = match[0].trim();
    if (token.length > 0) seen.add(token);
  }
  return [...seen];
}

function hasWordPrefix(haystack: string, needle: string): boolean {
  if (!needle) return false;
  if (haystack.startsWith(needle)) return true;
  for (const match of haystack.matchAll(SIMPLE_WORD_RE)) {
    if (match[0].startsWith(needle)) return true;
  }
  return false;
}

/**
 * Scores a thread's searchable fields against a user query.
 *
 * Exact title matches and word-prefix title hits score above 1.0 so typing a
 * thread's title reliably ranks it ahead of weak semantic matches. Multi-word
 * queries require every token to match at least one field (or the full phrase
 * to appear) so partial noise does not flood keyword results.
 */
export function scoreLexicalMatch(
  query: string,
  fields: LexicalSearchFields,
): LexicalMatchScore {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return { score: 0, titleHit: false, exactTitlePrefix: false };
  }

  const title = fields.title.toLowerCase();
  const goal = (fields.goal ?? "").toLowerCase();
  const digest = (fields.digest ?? "").toLowerCase();
  const recap = (fields.recap ?? "").toLowerCase();
  const workstream = (fields.workstream ?? "").toLowerCase();
  const branch = (fields.branchName ?? "").toLowerCase();
  const prText = (fields.pullRequests ?? [])
    .map((pr) => [pr.ref ?? "", pr.title ?? "", pr.url].join(" "))
    .join(" ")
    .toLowerCase();

  const allBody = [goal, digest, recap, workstream, branch, prText].join("\n");
  const tokens = splitSearchTokens(trimmed);

  const exactTitle = title === trimmed;
  const exactTitlePrefix = !exactTitle && hasWordPrefix(title, trimmed);
  const titlePhrase =
    !exactTitle && !exactTitlePrefix && title.includes(trimmed);
  const bodyPhrase = allBody.includes(trimmed);

  let titleTokenHits = 0;
  let anyFieldTokenHits = 0;
  let prTokenHits = 0;
  let workstreamTokenHits = 0;

  for (const token of tokens) {
    const inTitle = title.includes(token);
    const inPr = prText.includes(token);
    const inWorkstream = workstream.includes(token);
    const inOther =
      goal.includes(token) ||
      digest.includes(token) ||
      recap.includes(token) ||
      branch.includes(token);
    if (inTitle) titleTokenHits++;
    if (inPr) prTokenHits++;
    if (inWorkstream) workstreamTokenHits++;
    if (inTitle || inPr || inWorkstream || inOther) anyFieldTokenHits++;
  }

  const allTokensMatch =
    tokens.length > 0 && anyFieldTokenHits === tokens.length;
  if (
    !exactTitle &&
    !exactTitlePrefix &&
    !titlePhrase &&
    !bodyPhrase &&
    !allTokensMatch
  ) {
    return { score: 0, titleHit: false, exactTitlePrefix: false };
  }

  let score = 0;
  if (exactTitle) score += 1.4;
  else if (exactTitlePrefix) score += 1.1;
  else if (titlePhrase) score += 0.85;

  if (tokens.length > 0) {
    score += 0.35 * (titleTokenHits / tokens.length);
    score += 0.2 * (anyFieldTokenHits / tokens.length);
    if (prTokenHits > 0) score += 0.14 * (prTokenHits / tokens.length);
    if (workstreamTokenHits > 0) {
      score += 0.08 * (workstreamTokenHits / tokens.length);
    }
  }
  if (bodyPhrase && !exactTitle && !exactTitlePrefix && !titlePhrase) {
    score += 0.18;
  }

  return {
    score: Math.round(Math.min(score, 2.2) * 10_000) / 10_000,
    titleHit:
      exactTitle || exactTitlePrefix || titlePhrase || titleTokenHits > 0,
    exactTitlePrefix: exactTitle || exactTitlePrefix,
  };
}

/**
 * Finds non-overlapping character ranges in `text` that match `query` (either
 * the full phrase or individual query tokens) for inline highlighting.
 */
export function findHighlightRanges(
  text: string,
  query: string,
): HighlightRange[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed || !text) return [];
  const lower = text.toLowerCase();

  const raw: HighlightRange[] = [];
  const phraseIndex = lower.indexOf(trimmed);
  if (phraseIndex >= 0) {
    raw.push({ start: phraseIndex, end: phraseIndex + trimmed.length });
  } else {
    const tokens = splitSearchTokens(trimmed).filter((t) => t.length >= 2);
    const candidates = tokens.length > 0 ? tokens : [trimmed];
    for (const token of candidates) {
      let from = 0;
      while (from < lower.length && raw.length < MAX_HIGHLIGHT_RANGES * 2) {
        const idx = lower.indexOf(token, from);
        if (idx < 0) break;
        raw.push({ start: idx, end: idx + token.length });
        from = idx + token.length;
      }
    }
  }

  if (raw.length === 0) return [];
  raw.sort((a, b) => a.start - b.start || b.end - a.end);

  const merged: HighlightRange[] = [];
  for (const range of raw) {
    const prev = merged.at(-1);
    if (!prev || range.start > prev.end) {
      merged.push(range);
    } else if (range.end > prev.end) {
      merged[merged.length - 1] = { start: prev.start, end: range.end };
    }
    if (merged.length >= MAX_HIGHLIGHT_RANGES) break;
  }
  return merged;
}

/**
 * Picks the single best one-line excerpt to show under a result's title.
 * Prefers a field that contains a query match when the title itself did not
 * match; otherwise falls back to `goal`, `digest`, then `recap`.
 */
export function pickSearchExcerpt(
  hit: Pick<ThreadSearchHit, "title" | "goal" | "digest" | "recap">,
  query: string,
): string | null {
  const candidates = [hit.goal, hit.digest, hit.recap]
    .map((value) => value?.replace(/\s+/g, " ").trim() ?? "")
    .filter((value) => value.length > 0 && value !== hit.title.trim());
  if (candidates.length === 0) return null;

  const trimmed = query.trim().toLowerCase();
  if (trimmed) {
    const tokens = splitSearchTokens(trimmed);
    const matching = candidates.find((text) => {
      const lower = text.toLowerCase();
      return (
        lower.includes(trimmed) || tokens.some((token) => lower.includes(token))
      );
    });
    if (matching) return matching;
  }
  return candidates[0] ?? null;
}

/** Returns recent active top-level threads for the empty-query state. */
export function selectRecentSearchThreads(
  candidates: readonly LocalThreadSearchCandidate[],
  options: {
    readonly workstreamIds?: ReadonlySet<string> | null;
    readonly limit?: number;
  } = {},
): ThreadSearchHit[] {
  const limit = options.limit ?? 12;
  const wsFilter = options.workstreamIds ?? null;
  const filtered = candidates
    .filter((cand) => {
      if (cand.parentThreadId !== null) return false;
      if (
        wsFilter &&
        (!cand.workstreamId || !wsFilter.has(cand.workstreamId))
      ) {
        return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
        a.threadId.localeCompare(b.threadId),
    )
    .slice(0, limit);

  return filtered.map((cand) => ({
    threadId: cand.threadId,
    title: cand.title,
    score: 0,
    semanticScore: 0,
    signals: [],
    matchKind: "keyword",
    status: cand.status,
    workstreamId: cand.workstreamId,
    workstream: cand.workstream,
    projectId: cand.projectId,
    branchName: cand.branchName,
    parentThreadId: cand.parentThreadId,
    updatedAt: cand.updatedAt,
    archivedAt: null,
    goal: cand.goal,
    digest: cand.digest,
    recap: cand.recap,
    state: cand.state,
    pullRequests: [...cand.pullRequests],
  }));
}

/**
 * Synchronously ranks live active threads by keyword match for instant 0-ms
 * feedback while the debounced server hybrid search runs.
 */
export function rankLocalThreads(
  query: string,
  candidates: readonly LocalThreadSearchCandidate[],
  options: {
    readonly workstreamIds?: ReadonlySet<string> | null;
    readonly limit?: number;
  } = {},
): ThreadSearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const limit = options.limit ?? 20;
  const wsFilter = options.workstreamIds ?? null;

  const scored: { hit: ThreadSearchHit; exactTitlePrefix: boolean }[] = [];
  for (const cand of candidates) {
    if (wsFilter && (!cand.workstreamId || !wsFilter.has(cand.workstreamId))) {
      continue;
    }
    const lex = scoreLexicalMatch(trimmed, cand);
    if (lex.score <= 0) continue;
    scored.push({
      exactTitlePrefix: lex.exactTitlePrefix,
      hit: {
        threadId: cand.threadId,
        title: cand.title,
        score: lex.score,
        semanticScore: 0,
        signals: ["lexical"],
        matchKind: "keyword",
        status: cand.status,
        workstreamId: cand.workstreamId,
        workstream: cand.workstream,
        projectId: cand.projectId,
        branchName: cand.branchName,
        parentThreadId: cand.parentThreadId,
        updatedAt: cand.updatedAt,
        archivedAt: null,
        goal: cand.goal,
        digest: cand.digest,
        recap: cand.recap,
        state: cand.state,
        pullRequests: [...cand.pullRequests],
      },
    });
  }

  scored.sort(
    (a, b) =>
      Number(b.exactTitlePrefix) - Number(a.exactTitlePrefix) ||
      b.hit.score - a.hit.score ||
      (b.hit.updatedAt ?? 0) - (a.hit.updatedAt ?? 0) ||
      a.hit.threadId.localeCompare(b.hit.threadId),
  );
  return scored.slice(0, limit).map((entry) => entry.hit);
}

function mergeSignals(
  a: readonly ThreadMatchSignal[],
  b: readonly ThreadMatchSignal[],
): ThreadMatchSignal[] {
  const out = new Set<ThreadMatchSignal>(a);
  for (const sig of b) out.add(sig);
  return [...out];
}

function combineHit(
  local: ThreadSearchHit,
  server: ThreadSearchHit,
): ThreadSearchHit {
  const hasSemantic =
    server.matchKind === "semantic" ||
    server.matchKind === "both" ||
    server.semanticScore > 0;
  return {
    ...server,
    title: local.title || server.title,
    status: local.status ?? server.status,
    workstreamId: local.workstreamId ?? server.workstreamId,
    workstream: local.workstream ?? server.workstream,
    updatedAt: local.updatedAt ?? server.updatedAt,
    goal: server.goal ?? local.goal,
    digest: server.digest ?? local.digest,
    recap: server.recap ?? local.recap,
    state: server.state ?? local.state,
    pullRequests:
      server.pullRequests.length > 0 ? server.pullRequests : local.pullRequests,
    score:
      Math.round(
        Math.max(
          local.score + server.semanticScore * 0.4,
          server.score + local.score * 0.25,
        ) * 10_000,
      ) / 10_000,
    semanticScore: server.semanticScore,
    signals: mergeSignals(local.signals, server.signals),
    matchKind: hasSemantic ? "both" : "keyword",
  };
}

function sortMergedHits(
  hits: readonly ThreadSearchHit[],
  query: string,
): ThreadSearchHit[] {
  const exactPrefix = new Map<string, boolean>();
  for (const hit of hits) {
    exactPrefix.set(
      hit.threadId,
      scoreLexicalMatch(query, hit).exactTitlePrefix,
    );
  }
  return [...hits].sort(
    (a, b) =>
      Number(exactPrefix.get(b.threadId) ?? false) -
        Number(exactPrefix.get(a.threadId) ?? false) ||
      b.score - a.score ||
      b.semanticScore - a.semanticScore ||
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      a.threadId.localeCompare(b.threadId),
  );
}

/**
 * Merges instant client-side local matches with server hybrid results,
 * deduplicating by thread ID and applying scope and workstream filters.
 */
export function mergeHybridResults(options: {
  readonly query: string;
  readonly localActive: readonly ThreadSearchHit[];
  readonly serverActive: readonly ThreadSearchHit[];
  readonly serverArchived: readonly ThreadSearchHit[];
  readonly scope: ThreadSearchScope;
  readonly workstreamIds?: ReadonlySet<string> | null;
  readonly limit?: number;
}): {
  readonly active: ThreadSearchHit[];
  readonly archived: ThreadSearchHit[];
} {
  const {
    query,
    localActive,
    serverActive,
    serverArchived,
    scope,
    workstreamIds = null,
    limit = 20,
  } = options;

  const passesWorkstream = (hit: ThreadSearchHit) =>
    !workstreamIds ||
    (hit.workstreamId !== null && workstreamIds.has(hit.workstreamId));

  let active: ThreadSearchHit[] = [];
  if (scope !== "archived") {
    const byId = new Map<string, ThreadSearchHit>();
    for (const hit of serverActive) {
      if (passesWorkstream(hit)) byId.set(hit.threadId, hit);
    }
    for (const hit of localActive) {
      if (!passesWorkstream(hit)) continue;
      const existing = byId.get(hit.threadId);
      byId.set(hit.threadId, existing ? combineHit(hit, existing) : hit);
    }
    active = sortMergedHits([...byId.values()], query).slice(0, limit);
  }

  let archived: ThreadSearchHit[] = [];
  if (scope !== "active") {
    archived = sortMergedHits(
      serverArchived.filter(passesWorkstream),
      query,
    ).slice(0, limit);
  }

  return { active, archived };
}

/**
 * Expands a selected workstream ID to include all of its descendant
 * workstream IDs in the tree so filtering by a group includes its children.
 */
export function expandWorkstreamFilter(
  workstreamId: string | null,
  workstreams: readonly {
    readonly id: string;
    readonly parentId: string | null;
  }[],
): Set<string> | null {
  if (!workstreamId) return null;
  const ids = new Set<string>([workstreamId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of workstreams) {
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
        ids.add(node.id);
        grew = true;
      }
    }
  }
  return ids;
}
