import type { PullRequestRead } from "../../src/domain/pullRequests.ts";

/**
 * The review, merge, and conversation facts of a read with nothing to say:
 * no author or viewer known, no reviews, threads, or comments.
 */
export const READ_DETAILS = {
  author: null,
  viewerLogin: null,
  updatedAt: null,
  autoMerge: null,
  commitsCount: 1,
  latestCommitAt: null,
  reviews: [],
  recentReviews: [],
  reviewsTotal: 0,
  reviewRequests: [],
  reviewThreadsTotal: 0,
  unresolvedReviewThreads: 0,
  reviewThreads: [],
  commentsTotal: 0,
  comments: [],
  unavailable: [],
} satisfies Partial<PullRequestRead>;

/** The same facts for a stored row, which also holds the head and mergeability. */
export const TRACKED_DETAILS = {
  ...READ_DETAILS,
  headRefOid: "",
  mergeable: null,
  mergeStateStatus: null,
  reviewDecision: null,
};

/** One thread's explicit link, made at epoch 0. */
export const linkFrom = (threadId: string) => ({
  threadId,
  source: "explicit" as const,
  role: null,
  position: 0,
  createdAt: 0,
});
