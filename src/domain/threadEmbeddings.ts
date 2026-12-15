/**
 * Pure thread-embedding document construction, vector math, and hybrid ranking
 * for `bb workstreams related` and `bb workstreams search`.
 *
 * Embeddings cover summary text only (`title`, `goal`, `digest` or fallback
 * `recap`, and linked PR metadata). Edited file paths and `@thread:` mentions
 * stay out of the embedded text and apply during ranking so read-only
 * investigation and review threads are not penalized for having no file edits.
 */
import { z } from "zod";
import type { StoredAnalysis, WorkState } from "./analysis.ts";

export const THREAD_EMBEDDING_MODEL = "openai/text-embedding-3-large";
export const THREAD_EMBEDDING_DIMENSIONS = 1024;
export const THREAD_EMBEDDING_BATCH_SIZE = 64;
export const THREAD_EMBEDDING_MAX_DOC_CHARS = 2_000;
export const THREAD_EMBEDDING_MAX_FILES = 32;
/**
 * Threads citing more than this many distinct thread IDs are bulk audits or
 * list outputs rather than focused links, so their mention list is dropped.
 */
export const THREAD_EMBEDDING_MAX_MENTIONS = 15;

export const DEFAULT_RELATED_LIMIT = 15;
export const MAX_RELATED_LIMIT = 50;
export const DEFAULT_RELATED_ARCHIVED_DAYS = 30;
export const DEFAULT_RELATED_MIN_SCORE = 0.2;
export const DEFAULT_SEARCH_MIN_SCORE = 0.15;

/** Deterministic minimum score for explicit hard links (shared PR, direct @thread: mention, hierarchy). */
export const HARD_LINK_SCORE_FLOOR = 0.55;

const SHARED_PR_BOOST = 0.25;
const DIRECT_MENTION_BOOST = 0.22;
const SHARED_SOURCE_MENTION_BOOST = 0.14;
const HIERARCHY_BOOST = 0.15;
const MAX_FILE_OVERLAP_BOOST = 0.18;
const FILE_OVERLAP_SCALE = 0.22;
const SAME_WORKSTREAM_BOOST = 0.02;
const SEARCH_LEXICAL_BOOST = 0.08;

const UNTITLED_TITLE = "untitled thread";
const THREAD_ID_RE = /\bthr_[0-9a-z]{6,20}\b/g;
const TOKEN_RE = /[a-z0-9][a-z0-9_-]{1,}/gi;
const CHECKOUT_ANCHOR_RE =
  /\/(?:main|pr-\d+|_tasks\/[^/]+\/[^/]+|worktrees\/[^/]+\/[^/]+)\/(.+)$/;
const REPO_RELATIVE_TAIL_RE =
  /^\/.*?\/((?:src|apps|packages|lib|components|tests|test|home|docs|scripts|skills|eval|gallery)\/.+)$/;

export type ThreadEmbeddingPullRequest = {
  readonly url: string;
  readonly ref?: string | null;
  readonly title?: string | null;
  readonly headBranch?: string | null;
  readonly state?: string | null;
};

export type ThreadEmbeddingDocInput = {
  readonly title?: string | null;
  readonly goal?: string | null;
  readonly digest?: string | null;
  readonly recap?: string | null;
  readonly pullRequests?: readonly ThreadEmbeddingPullRequest[];
};

export type ThreadMatchSignal =
  | "semantic"
  | "shared-pr"
  | "mention"
  | "shared-source"
  | "hierarchy"
  | "shared-files"
  | "same-workstream"
  | "lexical";

/**
 * Builds the canonical DocA text embedded for one thread, or returns `null`
 * when the thread has no substantive summary text yet.
 *
 * `recap` is used only as a fallback when `digest` is absent so older
 * `ws_analysis` rows stay searchable while newer threads' embeddings are not
 * overwritten by meta-turn recaps.
 */
export function buildThreadEmbeddingText(
  input: ThreadEmbeddingDocInput,
): string | null {
  const rawTitle = input.title?.trim() ?? "";
  const title =
    rawTitle.length > 0 && rawTitle.toLowerCase() !== UNTITLED_TITLE
      ? rawTitle
      : "";
  const goal = input.goal?.trim() ?? "";
  const digest = input.digest?.trim() ?? "";
  const recap = input.recap?.trim() ?? "";

  if (!goal && !digest && !recap && !title) return null;

  const lines: string[] = [];
  if (title) lines.push(title);
  if (goal) lines.push(`Goal: ${goal}`);
  if (digest) lines.push(digest);
  else if (recap) lines.push(recap);

  const prs = input.pullRequests ?? [];
  if (prs.length > 0) {
    const formatted = prs
      .slice(0, 4)
      .map((pr) =>
        [
          pr.ref?.trim() || pr.url.trim(),
          pr.title?.trim() ? `— ${pr.title.trim()}` : "",
          pr.headBranch?.trim() ? `(${pr.headBranch.trim()})` : "",
        ]
          .filter(Boolean)
          .join(" "),
      )
      .filter(Boolean);
    if (formatted.length > 0) lines.push(`PRs: ${formatted.join("; ")}`);
  }

  const text = lines.join("\n").trim();
  if (!text) return null;
  return text.slice(0, THREAD_EMBEDDING_MAX_DOC_CHARS);
}

/**
 * Builds `ThreadEmbeddingDocInput` from a stored `ws_analysis` row, falling
 * back to `fallbackTitle` when older rows stored an empty title.
 */
export function analysisToEmbeddingInput(
  analysis: StoredAnalysis,
  fallbackTitle: string | null | undefined,
  pullRequests: readonly ThreadEmbeddingPullRequest[] = [],
): ThreadEmbeddingDocInput {
  return {
    title: analysis.title?.trim() || fallbackTitle?.trim() || null,
    goal: analysis.goal ?? null,
    digest: analysis.digest ?? null,
    recap: analysis.recap ?? null,
    pullRequests,
  };
}

/** Normalizes an edited file path to a stable repo-relative form when possible. */
export function normalizeRepoRelativePath(raw: string): string | null {
  const cleaned = raw.trim().replace(/\\/g, "/");
  if (!cleaned) return null;
  if (cleaned.startsWith("/tmp/") || cleaned.includes("/.agent/")) return null;
  if (!cleaned.startsWith("/")) return cleaned;
  const anchored = CHECKOUT_ANCHOR_RE.exec(cleaned);
  if (anchored) return anchored[1]!;
  const tail = REPO_RELATIVE_TAIL_RE.exec(cleaned);
  return tail ? tail[1]! : cleaned;
}

/**
 * Extracts distinct `thr_*` thread IDs referenced in prompts, excluding
 * `selfThreadId`. Returns `[]` when the count exceeds
 * `THREAD_EMBEDDING_MAX_MENTIONS` so bulk-audit threads do not emit noisy
 * structural boosts.
 */
export function extractThreadMentions(
  texts: readonly string[],
  selfThreadId: string,
): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(THREAD_ID_RE)) {
      const id = match[0];
      if (id !== selfThreadId) found.add(id);
    }
  }
  if (found.size > THREAD_EMBEDDING_MAX_MENTIONS) return [];
  return [...found].sort();
}

/** Returns an L2 unit-normalized `Float32Array` copy of `values`. */
export function normalizeVector(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) return out;
  for (let i = 0; i < values.length; i++) {
    out[i] = values[i]! / norm;
  }
  return out;
}

/** Dot product of two equal-length vectors (cosine similarity when unit-normalized). */
export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i]! * b[i]!;
  return sum;
}

/**
 * Subtracts the corpus mean vector from each stored thread vector and
 * re-normalizes to unit length, removing shared workspace boilerplate bias.
 *
 * When fewer than 3 vectors are stored, returns unit-normalized copies directly
 * because subtracting the mean of 1–2 points collapses or negates them.
 */
export function computeCenteredVectors(
  raw: ReadonlyMap<string, Float32Array>,
  dimensions: number,
): Map<string, Float32Array> {
  const out = new Map<string, Float32Array>();
  if (raw.size === 0) return out;
  if (raw.size < 3) {
    for (const [id, vec] of raw) out.set(id, normalizeVector(vec));
    return out;
  }
  const mean = new Float32Array(dimensions);
  for (const vec of raw.values()) {
    for (let i = 0; i < dimensions; i++) mean[i]! += vec[i]!;
  }
  const inv = 1 / raw.size;
  for (let i = 0; i < dimensions; i++) mean[i]! *= inv;

  const shifted = new Float32Array(dimensions);
  for (const [id, vec] of raw) {
    for (let i = 0; i < dimensions; i++) shifted[i] = vec[i]! - mean[i]!;
    out.set(id, normalizeVector(shifted));
  }
  return out;
}

export type ThreadCandidateSignals = {
  readonly threadId: string;
  readonly workstreamId?: string | null;
  readonly parentThreadId?: string | null;
  readonly pullRequestUrls?: readonly string[];
  readonly files?: readonly string[];
  readonly mentions?: readonly string[];
  readonly searchableText?: string;
};

export type RankedThreadCandidate = {
  readonly threadId: string;
  readonly score: number;
  readonly semanticScore: number;
  readonly signals: readonly ThreadMatchSignal[];
  readonly hasHardLink: boolean;
};

function computeFileIdf(
  candidates: readonly ThreadCandidateSignals[],
): Map<string, number> {
  const df = new Map<string, number>();
  for (const c of candidates) {
    if (!c.files?.length) continue;
    for (const file of new Set(c.files)) {
      df.set(file, (df.get(file) ?? 0) + 1);
    }
  }
  const total = Math.max(1, candidates.length);
  const idf = new Map<string, number>();
  for (const [file, count] of df) {
    idf.set(file, Math.log(1 + total / (1 + count)));
  }
  return idf;
}

/**
 * Ranks all candidate threads against `source` using centered vector cosine
 * similarity plus structural signals (shared PR, `@thread:` mentions, parent /
 * child / sibling hierarchy, IDF-weighted edited file overlap, and a small
 * same-workstream tie-breaker).
 */
export function rankRelatedThreads(options: {
  readonly source: ThreadCandidateSignals;
  readonly sourceVector: Float32Array | null;
  readonly centeredVectors: ReadonlyMap<string, Float32Array>;
  readonly candidates: readonly ThreadCandidateSignals[];
  readonly minScore?: number;
}): RankedThreadCandidate[] {
  const {
    source,
    sourceVector,
    centeredVectors,
    candidates,
    minScore = DEFAULT_RELATED_MIN_SCORE,
  } = options;

  const srcPrs = new Set(
    (source.pullRequestUrls ?? []).map((u) => u.toLowerCase()),
  );
  const srcMentions = new Set(source.mentions ?? []);
  const srcFiles = new Set(source.files ?? []);
  const fileIdf =
    srcFiles.size > 0 ? computeFileIdf([source, ...candidates]) : null;
  let srcFileIdfSum = 0;
  if (fileIdf) {
    for (const f of srcFiles) srcFileIdfSum += fileIdf.get(f) ?? 1;
  }

  const ranked: RankedThreadCandidate[] = [];
  for (const cand of candidates) {
    if (cand.threadId === source.threadId) continue;

    const candVec = centeredVectors.get(cand.threadId);
    const semanticScore =
      sourceVector && candVec ? dotProduct(sourceVector, candVec) : 0;

    let boost = 0;
    let hasHardLink = false;
    const signals: ThreadMatchSignal[] = [];

    if (sourceVector && candVec && semanticScore > 0) {
      signals.push("semantic");
    }

    if (srcPrs.size > 0 && cand.pullRequestUrls?.length) {
      for (const url of cand.pullRequestUrls) {
        if (srcPrs.has(url.toLowerCase())) {
          boost += SHARED_PR_BOOST;
          hasHardLink = true;
          signals.push("shared-pr");
          break;
        }
      }
    }

    const candMentions = cand.mentions?.length ? new Set(cand.mentions) : null;
    if (
      srcMentions.has(cand.threadId) ||
      (candMentions !== null && candMentions.has(source.threadId))
    ) {
      boost += DIRECT_MENTION_BOOST;
      hasHardLink = true;
      signals.push("mention");
    } else if (srcMentions.size > 0 && candMentions !== null) {
      for (const m of srcMentions) {
        if (candMentions.has(m)) {
          boost += SHARED_SOURCE_MENTION_BOOST;
          signals.push("shared-source");
          break;
        }
      }
    }

    if (
      source.parentThreadId === cand.threadId ||
      cand.parentThreadId === source.threadId ||
      (source.parentThreadId !== null &&
        source.parentThreadId !== undefined &&
        source.parentThreadId === cand.parentThreadId)
    ) {
      boost += HIERARCHY_BOOST;
      hasHardLink = true;
      signals.push("hierarchy");
    }

    if (fileIdf && srcFileIdfSum > 0 && cand.files?.length) {
      let overlapIdf = 0;
      for (const f of new Set(cand.files)) {
        if (srcFiles.has(f)) overlapIdf += fileIdf.get(f) ?? 1;
      }
      if (overlapIdf > 0) {
        boost += Math.min(
          MAX_FILE_OVERLAP_BOOST,
          FILE_OVERLAP_SCALE * (overlapIdf / srcFileIdfSum),
        );
        signals.push("shared-files");
      }
    }

    if (
      source.workstreamId &&
      cand.workstreamId &&
      source.workstreamId === cand.workstreamId
    ) {
      boost += SAME_WORKSTREAM_BOOST;
      signals.push("same-workstream");
    }

    let score = semanticScore + boost;
    if (hasHardLink && score < HARD_LINK_SCORE_FLOOR) {
      score = HARD_LINK_SCORE_FLOOR;
    }

    if (score < minScore && !hasHardLink) continue;

    ranked.push({
      threadId: cand.threadId,
      score: Math.round(score * 10_000) / 10_000,
      semanticScore: Math.round(semanticScore * 10_000) / 10_000,
      signals,
      hasHardLink,
    });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.semanticScore - a.semanticScore ||
      a.threadId.localeCompare(b.threadId),
  );
  return ranked;
}

function tokenizeQuery(query: string): string[] {
  const tokens = new Set<string>();
  for (const match of query.toLowerCase().matchAll(TOKEN_RE)) {
    const token = match[0];
    if (token.length >= 2) tokens.add(token);
  }
  return [...tokens];
}

/**
 * Ranks all candidate threads against a freeform query vector (uncentered)
 * compared to centered stored document vectors, plus a light lexical overlap
 * tie-breaker for exact terms.
 */
export function rankSearchThreads(options: {
  readonly query: string;
  readonly queryVector: Float32Array;
  readonly centeredVectors: ReadonlyMap<string, Float32Array>;
  readonly candidates: readonly ThreadCandidateSignals[];
  readonly minScore?: number;
}): RankedThreadCandidate[] {
  const {
    query,
    queryVector,
    centeredVectors,
    candidates,
    minScore = DEFAULT_SEARCH_MIN_SCORE,
  } = options;

  const normalizedQuery = normalizeVector(queryVector);
  const tokens = tokenizeQuery(query);
  const ranked: RankedThreadCandidate[] = [];

  for (const cand of candidates) {
    const candVec = centeredVectors.get(cand.threadId);
    if (!candVec) continue;

    const semanticScore = dotProduct(normalizedQuery, candVec);
    let lexicalBoost = 0;
    const signals: ThreadMatchSignal[] = [];

    if (semanticScore > 0) signals.push("semantic");

    if (tokens.length > 0 && cand.searchableText) {
      const hay = cand.searchableText.toLowerCase();
      let hits = 0;
      for (const token of tokens) {
        if (hay.includes(token)) hits++;
      }
      if (hits > 0) {
        lexicalBoost = SEARCH_LEXICAL_BOOST * (hits / tokens.length);
        signals.push("lexical");
      }
    }

    const score = semanticScore + lexicalBoost;
    if (score < minScore) continue;

    ranked.push({
      threadId: cand.threadId,
      score: Math.round(score * 10_000) / 10_000,
      semanticScore: Math.round(semanticScore * 10_000) / 10_000,
      signals,
      hasHardLink: false,
    });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.semanticScore - a.semanticScore ||
      a.threadId.localeCompare(b.threadId),
  );
  return ranked;
}

export const threadMatchPullRequestSchema = z.object({
  url: z.string(),
  ref: z.string().nullable(),
  title: z.string().nullable(),
  state: z.string().nullable(),
});

export type ThreadMatchPullRequest = z.infer<
  typeof threadMatchPullRequestSchema
>;

export type ThreadSearchMatch = {
  readonly threadId: string;
  readonly title: string;
  readonly score: number;
  readonly semanticScore: number;
  readonly signals: readonly ThreadMatchSignal[];
  readonly status: string | null;
  readonly workstream: string | null;
  readonly projectId: string | null;
  readonly branchName: string | null;
  readonly parentThreadId: string | null;
  readonly updatedAt: number | null;
  readonly archivedAt: number | null;
  readonly goal: string | null;
  readonly digest: string | null;
  readonly recap: string | null;
  readonly state: WorkState | null;
  readonly pullRequests: readonly ThreadMatchPullRequest[];
};

export type ThreadSearchIndexSummary = {
  readonly embedded: number;
  readonly totalAnalyzed: number;
  readonly model: string;
  readonly dimensions: number;
};

export type ThreadSearchResult = {
  readonly query:
    | { readonly kind: "thread"; readonly threadId: string }
    | { readonly kind: "text"; readonly text: string };
  readonly index: ThreadSearchIndexSummary;
  readonly active: readonly ThreadSearchMatch[];
  readonly archived: readonly ThreadSearchMatch[];
};
