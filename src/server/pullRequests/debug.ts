/**
 * Assembles the read-only `PullRequestDebugSnapshot` from every server-side
 * GitHub and pull request integration: tracker scheduler, PR watches, review
 * sessions, approval cards, GitHub context cache, snooze PR wake checks,
 * Waiting recap PR coverage, spend guard, settings, and BB host states.
 */
import { extractGitHubUrls } from "../../domain/githubContext.ts";
import type { Prefs } from "../../domain/prefs.ts";
import {
  deriveTrackedPollState,
  type PullRequestDebugHost,
  type PullRequestDebugSnapshot,
} from "../../domain/pullRequestDebug.ts";
import {
  isTerminalStatus,
  parsePullRequestUrl,
} from "../../domain/pullRequests.ts";
import type { SnoozePrefs } from "../../domain/snooze.ts";
import type { GitHubContextFetcher } from "../githubContext/fetcher.ts";
import type { PrReviewSessionStore } from "../prReview/session-store.ts";
import type { PrWatchService } from "../prWatch/service.ts";
import type { QuestionStore } from "../questions/store.ts";
import type { AgentRecaps } from "../recap.ts";
import type { SnoozeWaker } from "../snoozeWake.ts";
import type { PullRequestTracker } from "./tracker.ts";

export type HostInfo = {
  id: string;
  name?: string | null;
  status?: string | null;
  lifecycle?: { phase?: string | null } | null;
};

export async function collectPullRequestDebugSnapshot(deps: {
  now: () => number;
  prefs: () => Prefs;
  snoozePrefs: () => SnoozePrefs;
  spendPaused: () => boolean;
  hosts: () => Promise<readonly HostInfo[]>;
  tracker: Pick<PullRequestTracker, "debugSnapshot">;
  watches: Pick<PrWatchService, "debugSnapshot">;
  reviewSessions: Pick<PrReviewSessionStore, "debugList">;
  questions: Pick<QuestionStore, "debugPrApprovals">;
  githubContext: Pick<GitHubContextFetcher, "debugSnapshot">;
  waker: Pick<SnoozeWaker, "debugPullRequestChecks">;
  recaps: Pick<AgentRecaps, "debugPrCoverage" | "watchesCover">;
}): Promise<PullRequestDebugSnapshot> {
  const capturedAt = deps.now();
  const prefs = deps.prefs();
  const snoozePrefs = deps.snoozePrefs();
  const trackerSnap = deps.tracker.debugSnapshot();
  const watchSnap = deps.watches.debugSnapshot(50);
  const contextSnap = deps.githubContext.debugSnapshot();
  const reviewRows = deps.reviewSessions.debugList(30);
  const approvalRows = deps.questions.debugPrApprovals(30);
  const snoozePrChecks = deps.waker.debugPullRequestChecks();
  const waitingRecapCoverage = deps.recaps.debugPrCoverage();

  const liveHosts = await deps.hosts().catch(() => [] as const);

  // Active watch counts and PR lookup map for cross-linking.
  const activeWatchCountByPr = new Map<string, number>();
  for (const w of watchSnap.watches) {
    if (w.status === "active") {
      activeWatchCountByPr.set(
        w.prId,
        (activeWatchCountByPr.get(w.prId) ?? 0) + 1,
      );
    }
  }
  const trackedById = new Map(
    trackerSnap.rows.map((row) => [row.stored.item.id, row.stored.item]),
  );

  // Tracked pull requests with polling lifecycle and per-link activity.
  const tracked = trackerSnap.rows.map((row) => {
    const item = row.stored.item;
    const { pollState, pollCadence } = deriveTrackedPollState({
      item,
      nextPollAt: row.stored.nextPollAt,
      failures: row.stored.failures,
      inFlight: row.inFlight,
      hasActiveLink: row.hasActiveLink,
      watchPollOverrideMs: row.watchPollOverrideMs,
    });
    const hasLeftSidebar =
      isTerminalStatus(item.status) &&
      item.expiresAt !== null &&
      item.expiresAt <= capturedAt;
    return {
      item,
      nextPollAt: row.stored.nextPollAt,
      failures: row.stored.failures,
      pollState,
      pollCadence,
      inFlight: row.inFlight,
      activeWatchCount: activeWatchCountByPr.get(item.id) ?? 0,
      hasLeftSidebar,
      links: row.links,
    };
  });

  // Hosts: merge BB host list, tracked PR hosts, and gh_missing backoffs.
  const ghMissingByHost = new Map(
    contextSnap.hostMissingUntil.map((entry) => [entry.hostId, entry.until]),
  );
  const trackedCountByHost = new Map<
    string,
    { total: number; polling: number }
  >();
  for (const row of tracked) {
    const entry = trackedCountByHost.get(row.item.hostId) ?? {
      total: 0,
      polling: 0,
    };
    entry.total += 1;
    if (
      row.pollState === "polling" ||
      row.pollState === "in-flight" ||
      row.pollState === "error-backoff"
    ) {
      entry.polling += 1;
    }
    trackedCountByHost.set(row.item.hostId, entry);
  }
  const hostMap = new Map<string, PullRequestDebugHost>();
  for (const host of liveHosts) {
    const counts = trackedCountByHost.get(host.id);
    const status = host.status ?? "unknown";
    const phase = host.lifecycle?.phase ?? null;
    hostMap.set(host.id, {
      hostId: host.id,
      name: host.name ?? null,
      status,
      lifecyclePhase: phase,
      availableForReads: status === "connected" && phase === "active",
      trackedPrCount: counts?.total ?? 0,
      activePolledPrCount: counts?.polling ?? 0,
      ghMissingUntil: ghMissingByHost.get(host.id) ?? null,
    });
  }
  for (const [hostId, counts] of trackedCountByHost) {
    if (hostMap.has(hostId)) continue;
    hostMap.set(hostId, {
      hostId,
      name: null,
      status: "unknown",
      lifecyclePhase: null,
      availableForReads: false,
      trackedPrCount: counts.total,
      activePolledPrCount: counts.polling,
      ghMissingUntil: ghMissingByHost.get(hostId) ?? null,
    });
  }
  for (const [hostId, until] of ghMissingByHost) {
    if (hostMap.has(hostId)) continue;
    hostMap.set(hostId, {
      hostId,
      name: null,
      status: "unknown",
      lifecyclePhase: null,
      availableForReads: false,
      trackedPrCount: 0,
      activePolledPrCount: 0,
      ghMissingUntil: until,
    });
  }
  const hosts = [...hostMap.values()].sort(
    (a, b) =>
      Number(b.availableForReads) - Number(a.availableForReads) ||
      b.trackedPrCount - a.trackedPrCount ||
      (a.name ?? a.hostId).localeCompare(b.name ?? b.hostId),
  );

  // Pull request watches with PR metadata, readError, and Waiting recap coverage.
  const watches = watchSnap.watches.map((w) => {
    const pr = trackedById.get(w.prId) ?? null;
    const parsed = pr ? null : parsePullRequestUrl(w.url);
    return {
      id: w.id,
      threadId: w.threadId,
      prId: w.prId,
      url: w.url,
      repository:
        pr?.repository ?? (parsed?.ok ? parsed.target.repository : null),
      number: pr?.number ?? (parsed?.ok ? parsed.target.number : null),
      status: w.status,
      events: w.events,
      note: w.note,
      createdAt: w.createdAt,
      expiresAt: w.expiresAt,
      archiveOnTimeout: w.archiveOnTimeout,
      archiveOnClose: w.archiveOnClose,
      triggeredAt: w.triggeredAt,
      triggerSummary: w.triggerSummary,
      supersededAt: w.supersededAt,
      hasPendingWake: w.hasPendingWake,
      pendingWakeSummary: w.pendingWakeSummary,
      waitingForSpendCap: w.waitingForSpendCap,
      pausesStatusCheck:
        w.status === "active" ? deps.recaps.watchesCover(w.threadId) : false,
      readError: pr?.error ?? null,
      baseline: w.baseline,
    };
  });

  // PR review sessions.
  const reviewSessions = reviewRows.map(({ session: s, orphaned }) => {
    let blocking = 0;
    let nonBlocking = 0;
    let question = 0;
    for (const f of s.findings) {
      if (f.disposition === "blocking") blocking += 1;
      else if (f.disposition === "non_blocking") nonBlocking += 1;
      else question += 1;
    }
    let post = 0;
    let skip = 0;
    let discuss = 0;
    let undecided = 0;
    for (const f of s.findings) {
      const decision = s.decisions[f.id]?.decision ?? "undecided";
      if (decision === "post") post += 1;
      else if (decision === "skip") skip += 1;
      else if (decision === "discuss") discuss += 1;
      else undecided += 1;
    }
    const currentHeadSha = s.currentHeadSha ?? null;
    return {
      session: s.session,
      threadId: s.threadId,
      status: s.status,
      pullRequest: {
        repository: s.pullRequest.repository,
        number: s.pullRequest.number,
        headSha: s.pullRequest.headSha,
        baseSha: s.pullRequest.baseSha ?? null,
        title: s.pullRequest.title ?? null,
        url: s.pullRequest.url ?? null,
      },
      currentHeadSha,
      headMoved:
        currentHeadSha !== null && currentHeadSha !== s.pullRequest.headSha,
      reviewerLogin: s.reviewer?.login ?? null,
      proposedEvent: s.proposedEvent,
      envelopeEvent: s.envelope.event,
      pendingReviewStrategy: s.envelope.pendingReviewStrategy ?? null,
      expectedCount: s.expectedCount ?? null,
      findingsTotal: s.findings.length,
      dispositions: { blocking, nonBlocking, question },
      decisions: { post, skip, discuss, undecided },
      existingPendingReview: s.existingPendingReview
        ? {
            id: s.existingPendingReview.id ?? null,
            commentCount: s.existingPendingReview.commentCount,
            url: s.existingPendingReview.url ?? null,
          }
        : null,
      priorReview: s.priorReview
        ? {
            id: s.priorReview.id,
            state: s.priorReview.state ?? null,
            commitOid: s.priorReview.commitOid ?? null,
            submittedAt: s.priorReview.submittedAt,
          }
        : null,
      submissionError: s.submissionError ?? null,
      approval: s.approval ?? null,
      hidden: s.hidden,
      orphaned,
      updatedAt: s.updatedAt,
    };
  });

  // GitHub context cache entries.
  const githubContextCache = contextSnap.entries.map(
    ({ lookup, expiresAt }) => {
      if (lookup.outcome === "found") {
        return {
          url: lookup.url,
          kind: lookup.item.kind,
          repository: lookup.item.repository,
          number: lookup.item.number,
          outcome: "found" as const,
          title: lookup.item.title,
          state: lookup.item.state,
          isDraft: lookup.item.isDraft ?? false,
          failure: null,
          message: null,
          expiresAt,
        };
      }
      const target = extractGitHubUrls(lookup.url)[0] ?? null;
      return {
        url: lookup.url,
        kind: target?.kind ?? null,
        repository: target?.repository ?? null,
        number: target?.number ?? null,
        outcome: "failed" as const,
        title: null,
        state: null,
        isDraft: null,
        failure: lookup.failure,
        message: lookup.message,
        expiresAt,
      };
    },
  );

  return {
    capturedAt,
    settings: {
      showSidebarBadges: prefs.sidebar.showPullRequests,
      watchByDefault: prefs.pullRequests.watchByDefault,
      snoozeEvents: {
        changesRequested: snoozePrefs.events["changes-requested"],
        checksFailed: snoozePrefs.events["checks-failed"],
        readyToMerge: snoozePrefs.events["ready-to-merge"],
      },
    },
    runtime: {
      trackerStarting: trackerSnap.starting,
      trackerTicking: trackerSnap.ticking,
      trackerNotBefore: trackerSnap.notBefore,
      trackerNextTimerAt: trackerSnap.nextTimerAt,
      trackerInFlightUrls: trackerSnap.inFlightUrls,
      watchNextExpiryAt: watchSnap.nextExpiryAt,
      watchDeliveringCount: watchSnap.deliveringCount,
      watchDeferredCount: watchSnap.deferredCount,
      spendPaused: deps.spendPaused(),
      githubContextInFlightUrls: contextSnap.inFlightUrls,
    },
    hosts,
    tracked,
    watches,
    reviewSessions,
    approvalCards: approvalRows,
    githubContextCache,
    snoozePrChecks,
    waitingRecapCoverage,
  };
}
