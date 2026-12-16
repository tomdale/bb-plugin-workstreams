import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { StoredAnalysis } from "../../src/domain/analysis";
import type { TrackedPullRequest } from "../../src/domain/pullRequests";
import type { WorkView } from "../../src/domain/status";
import type { PrWatchSummary } from "../../src/server/contract";

export const GALLERY_FIXED_NOW = Date.parse("2026-12-11T19:33:00Z");
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;

const basePr: TrackedPullRequest = {
  id: "pr-gallery-base",
  url: "https://github.com/kestrel-dev/flag-router/pull/512",
  hostname: "github.com",
  repository: "kestrel-dev/flag-router",
  number: 512,
  title: "Migrate session cache invalidation to publish on commit",
  body: "Moves cache eviction into the post-commit hook so concurrent readers never observe pre-commit snapshots.",
  hostId: "local",
  status: "ready",
  isDraft: false,
  reason: "Approved · checks passed",
  checks: [
    {
      id: "c-unit",
      name: "unit-tests",
      state: "passed",
      url: "https://github.com/kestrel-dev/flag-router/checks/1",
      startedAt: null,
      completedAt: null,
    },
    {
      id: "c-type",
      name: "typecheck",
      state: "passed",
      url: null,
      startedAt: null,
      completedAt: null,
    },
  ],
  headRefName: "fix/post-commit-cache-invalidation",
  baseRefName: "main",
  additions: 142,
  deletions: 38,
  changedFiles: 5,
  lastSuccessAt: GALLERY_FIXED_NOW - 2 * MINUTE_MS,
  error: null,
  expiresAt: null,
  closedAt: null,
  mergedAt: null,
  author: "tomdale",
  viewerLogin: "tomdale",
  updatedAt: new Date(GALLERY_FIXED_NOW - 5 * MINUTE_MS).toISOString(),
  headRefOid: "9b41d07c2e",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "APPROVED",
  autoMerge: null,
  commitsCount: 3,
  latestCommitAt: new Date(GALLERY_FIXED_NOW - 18 * MINUTE_MS).toISOString(),
  reviews: [
    {
      id: "rev-1",
      author: "sam",
      state: "APPROVED",
      submittedAt: new Date(GALLERY_FIXED_NOW - 10 * MINUTE_MS).toISOString(),
      commitOid: "9b41d07c2e",
    },
  ],
  recentReviews: [
    {
      id: "rev-1",
      author: "sam",
      state: "APPROVED",
      submittedAt: new Date(GALLERY_FIXED_NOW - 10 * MINUTE_MS).toISOString(),
      commitOid: "9b41d07c2e",
    },
  ],
  reviewsTotal: 1,
  reviewRequests: [],
  reviewThreadsTotal: 2,
  unresolvedReviewThreads: 0,
  reviewThreads: [],
  commentsTotal: 3,
  comments: [],
  unavailable: [],
  links: [],
};

export const samplePrApproved: TrackedPullRequest = {
  ...basePr,
  id: "pr-gallery-approved",
  number: 512,
  status: "ready",
  reviewDecision: "APPROVED",
  autoMerge: {
    enabledAt: new Date(GALLERY_FIXED_NOW - 8 * MINUTE_MS).toISOString(),
    mergeMethod: "SQUASH",
  },
};

export const samplePrFailing: TrackedPullRequest = {
  ...basePr,
  id: "pr-gallery-failing",
  url: "https://github.com/kestrel-dev/flag-router/pull/214",
  number: 214,
  title: "Shorten flag cache keys",
  headRefName: "fix/shorten-flag-cache-keys",
  status: "failing",
  reason: "1 check failing",
  reviewDecision: "REVIEW_REQUIRED",
  reviews: [],
  recentReviews: [],
  reviewsTotal: 0,
  reviewRequests: ["sam"],
  unresolvedReviewThreads: 1,
  additions: 14,
  deletions: 6,
  changedFiles: 2,
  checks: [
    {
      id: "c-unit",
      name: "unit-tests",
      state: "failed",
      url: "https://github.com/kestrel-dev/flag-router/checks/11",
      startedAt: null,
      completedAt: null,
    },
    {
      id: "c-e2e",
      name: "e2e-routing",
      state: "failed",
      url: "https://github.com/kestrel-dev/flag-router/checks/12",
      startedAt: null,
      completedAt: null,
    },
    {
      id: "c-type",
      name: "typecheck",
      state: "passed",
      url: null,
      startedAt: null,
      completedAt: null,
    },
  ],
};

export const samplePrChangesRequested: TrackedPullRequest = {
  ...basePr,
  id: "pr-gallery-changes",
  url: "https://github.com/kestrel-dev/flag-router/pull/42",
  number: 42,
  title: "Keep full normalized flag names in cache keys",
  headRefName: "fix/full-flag-names",
  status: "failing",
  reason: "Changes requested · merge conflicts",
  reviewDecision: "CHANGES_REQUESTED",
  mergeable: "CONFLICTING",
  mergeStateStatus: "DIRTY",
  unresolvedReviewThreads: 2,
  reviews: [
    {
      id: "rev-2",
      author: "sam",
      state: "CHANGES_REQUESTED",
      submittedAt: new Date(GALLERY_FIXED_NOW - 14 * MINUTE_MS).toISOString(),
      commitOid: "9a8b7c6d",
    },
  ],
  recentReviews: [
    {
      id: "rev-2",
      author: "sam",
      state: "CHANGES_REQUESTED",
      submittedAt: new Date(GALLERY_FIXED_NOW - 14 * MINUTE_MS).toISOString(),
      commitOid: "9a8b7c6d",
    },
  ],
};

export const samplePrDraft: TrackedPullRequest = {
  ...basePr,
  id: "pr-gallery-draft",
  url: "https://github.com/kestrel-dev/flag-router/pull/518",
  number: 518,
  title: "Virtualize long workstream groups in the sidebar",
  headRefName: "tomdale/sidebar-scroll-window",
  status: "draft",
  isDraft: true,
  reason: "Draft pull request",
  reviewDecision: null,
  reviews: [],
  recentReviews: [],
  reviewsTotal: 0,
  checks: [
    {
      id: "c-build",
      name: "build",
      state: "running",
      url: null,
      startedAt: new Date(GALLERY_FIXED_NOW - 2 * MINUTE_MS).toISOString(),
      completedAt: null,
    },
  ],
};

export const samplePrMerged: TrackedPullRequest = {
  ...basePr,
  id: "pr-gallery-merged",
  url: "https://github.com/kestrel-dev/flag-router/pull/498",
  number: 498,
  title: "Add scoped token stylesheets for gallery previews",
  headRefName: "tomdale/scoped-token-sheets",
  status: "merged",
  reason: "Merged",
  mergedAt: new Date(GALLERY_FIXED_NOW - 18 * MINUTE_MS).toISOString(),
};

export const sampleWatchActive: PrWatchSummary = {
  id: "watch-gallery-1",
  threadId: "thr_gallery_watch",
  prId: samplePrFailing.id,
  url: samplePrFailing.url,
  events: ["checks_failed", "checks_settled", "review_submitted"],
  note: "Fix any failing check logs or triage incoming review comments.",
  status: "active",
  createdAt: GALLERY_FIXED_NOW - 15 * MINUTE_MS,
  expiresAt: GALLERY_FIXED_NOW + 6 * 24 * HOUR_MS,
  triggeredAt: null,
  triggerSummary: null,
  pausesStatusCheck: true,
  archiveOnClose: false,
  archiveOnTimeout: false,
  waitingForSpendCap: false,
  readError: null,
};

export const sampleWatchSpendCap: PrWatchSummary = {
  ...sampleWatchActive,
  id: "watch-gallery-2",
  prId: samplePrApproved.id,
  url: samplePrApproved.url,
  events: ["re_review_needed"],
  note: "Re-verify after author pushes follow-up commits.",
  archiveOnClose: true,
  archiveOnTimeout: true,
  waitingForSpendCap: true,
};

export const sampleWatchError: PrWatchSummary = {
  ...sampleWatchActive,
  id: "watch-gallery-3",
  prId: samplePrChangesRequested.id,
  url: samplePrChangesRequested.url,
  events: ["checks_passed", "state_changed"],
  note: "Report merge readiness once CI clears.",
  readError: "GitHub API rate limit exceeded; retrying in 4m",
};

export function workViewOf(
  state: StoredAnalysis["state"] | "none",
  recap = "",
): WorkView {
  if (state === "none") return { kind: "none" };
  return {
    kind: "current",
    reported: true,
    analysis: {
      title: null,
      state,
      recap,
      ask: null,
      revision: 1,
      at: GALLERY_FIXED_NOW,
      model: "gallery",
    },
  };
}

export function makeSidebarThread(
  id: string,
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread {
  const title = overrides.displayTitle ?? overrides.title ?? "Sample thread";
  return {
    id,
    projectId: "proj_kestrel",
    title,
    titleFallback: null,
    displayTitle: title,
    parentThreadId: null,
    lifecycleOwnerThreadId: null,
    sourceThreadId: null,
    sectionId: "sec_core",
    originKind: null,
    originPluginId: null,
    providerId: "pi",
    status: "idle",
    runtimeStatus: "idle",
    queuedWork: "none",
    hasPendingInteraction: false,
    activity: {
      workflows: 0,
      backgroundAgents: 0,
      backgroundCommands: 0,
      planMode: 0,
      goals: 0,
    },
    indicator: "none",
    indicatorLabel: null,
    isUnread: false,
    isPinned: false,
    pinnedAt: null,
    pinSortKey: null,
    isArchived: false,
    archivedAt: null,
    href: `#${id}`,
    isHidden: false,
    environment: null,
    host: null,
    createdAt: GALLERY_FIXED_NOW - 3 * HOUR_MS,
    updatedAt: GALLERY_FIXED_NOW - 12 * MINUTE_MS,
    lastReadAt: null,
    latestAttentionAt: GALLERY_FIXED_NOW - 12 * MINUTE_MS,
    ...overrides,
  } as PluginSidebarThread;
}

/** Local gallery attachment uploader so Attach buttons work without a live BB project. */
export async function uploadGalleryAttachment(file: File): Promise<{
  type: "localImage" | "localFile";
  projectId: string;
  path: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}> {
  const isImage = file.type.startsWith("image/");
  return {
    type: isImage ? "localImage" : "localFile",
    projectId: "gallery-preview",
    path: `gallery/${Date.now()}-${file.name}`,
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
  };
}
