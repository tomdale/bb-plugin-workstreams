import { describe, expect, it } from "vitest";
import {
  approvalCardStatusLabel,
  approvalCardStatusTone,
  deriveTrackedPollState,
  formatRelativeSchedule,
  reviewSessionStatusLabel,
  reviewSessionStatusTone,
  watchLifecycleLabel,
  watchLifecycleTone,
} from "../../src/domain/pullRequestDebug.ts";
import {
  trackedPullRequestSchema,
  type TrackedPullRequest,
} from "../../src/domain/pullRequests.ts";

const makePr = (
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest =>
  trackedPullRequestSchema.parse({
    id: "pr_1",
    url: "https://github.com/org/repo/pull/42",
    hostname: "github.com",
    repository: "org/repo",
    number: 42,
    title: "Refactor poller",
    body: "",
    hostId: "host_1",
    status: "waiting",
    reason: "Review required",
    checks: [],
    headRefName: "feat/poller",
    baseRefName: "main",
    headRefOid: "abc1234",
    additions: 12,
    deletions: 4,
    changedFiles: 2,
    lastSuccessAt: 1_000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    links: [
      {
        threadId: "thr_1",
        source: "explicit",
        role: "author",
        position: 0,
        createdAt: 1_000,
      },
    ],
    ...overrides,
  });

describe("deriveTrackedPollState", () => {
  it("reports in-flight ahead of all other states", () => {
    expect(
      deriveTrackedPollState({
        item: makePr(),
        nextPollAt: 5_000,
        failures: 0,
        inFlight: true,
        hasActiveLink: true,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "in-flight", pollCadence: "Reading" });
  });

  it("reports terminal for merged and closed pull requests", () => {
    expect(
      deriveTrackedPollState({
        item: makePr({ status: "merged" }),
        nextPollAt: null,
        failures: 0,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "terminal", pollCadence: "Merged" });

    expect(
      deriveTrackedPollState({
        item: makePr({ status: "closed" }),
        nextPollAt: null,
        failures: 0,
        inFlight: false,
        hasActiveLink: false,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "terminal", pollCadence: "Closed" });
  });

  it("reports paused-archived when every linked thread is archived", () => {
    expect(
      deriveTrackedPollState({
        item: makePr(),
        nextPollAt: 5_000,
        failures: 0,
        inFlight: false,
        hasActiveLink: false,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "paused-archived", pollCadence: "Paused" });
  });

  it("reports error-backoff for read errors with failure count or offline retry", () => {
    expect(
      deriveTrackedPollState({
        item: makePr({ error: "rate limited" }),
        nextPollAt: 5_000,
        failures: 3,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: null,
      }),
    ).toEqual({
      pollState: "error-backoff",
      pollCadence: "Retry (3 failures)",
    });

    expect(
      deriveTrackedPollState({
        item: makePr({ error: "host disconnected" }),
        nextPollAt: 5_000,
        failures: 0,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "error-backoff", pollCadence: "Offline retry" });
  });

  it("distinguishes 30s fast, 60s watch, and 5m quiet cadences", () => {
    expect(
      deriveTrackedPollState({
        item: makePr({
          status: "running",
          checks: [
            {
              id: "c1",
              name: "ci",
              state: "running",
              url: null,
              startedAt: null,
              completedAt: null,
            },
          ],
        }),
        nextPollAt: 31_000,
        failures: 0,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: 60_000,
      }),
    ).toEqual({ pollState: "polling", pollCadence: "30s fast" });

    expect(
      deriveTrackedPollState({
        item: makePr(),
        nextPollAt: 61_000,
        failures: 0,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: 60_000,
      }),
    ).toEqual({ pollState: "polling", pollCadence: "60s watch" });

    expect(
      deriveTrackedPollState({
        item: makePr(),
        nextPollAt: 301_000,
        failures: 0,
        inFlight: false,
        hasActiveLink: true,
        watchPollOverrideMs: null,
      }),
    ).toEqual({ pollState: "polling", pollCadence: "5m quiet" });
  });
});

describe("formatRelativeSchedule", () => {
  it("formats future and past durations concisely", () => {
    const now = 1_000_000;
    expect(formatRelativeSchedule(now + 500, now)).toBe("now");
    expect(formatRelativeSchedule(now + 24_000, now)).toBe("in 24s");
    expect(formatRelativeSchedule(now + 135_000, now)).toBe("in 2m 15s");
    expect(formatRelativeSchedule(now - 90_000, now)).toBe("1m 30s ago");
    expect(formatRelativeSchedule(now + 3 * 3600_000, now)).toBe("in 3h");
    expect(formatRelativeSchedule(now + 2 * 86_400_000, now)).toBe("in 2d");
  });
});

describe("lifecycle badges and tones", () => {
  it("classifies watch lifecycle states including deferred and superseded", () => {
    expect(
      watchLifecycleLabel({
        status: "active",
        hasPendingWake: true,
        waitingForSpendCap: true,
        supersededAt: null,
      }),
    ).toBe("Deferred (spend cap)");
    expect(
      watchLifecycleTone({
        status: "active",
        hasPendingWake: true,
        waitingForSpendCap: true,
        supersededAt: null,
      }),
    ).toBe("needsInput");
    expect(
      watchLifecycleLabel({
        status: "triggered",
        hasPendingWake: false,
        waitingForSpendCap: false,
        supersededAt: 123,
      }),
    ).toBe("Superseded");
    expect(
      watchLifecycleTone({
        status: "triggered",
        hasPendingWake: false,
        waitingForSpendCap: false,
        supersededAt: null,
      }),
    ).toBe("complete");
  });

  it("classifies review session and approval card states", () => {
    expect(
      reviewSessionStatusLabel({ status: "awaiting_review", orphaned: true }),
    ).toBe("Orphaned");
    expect(
      reviewSessionStatusTone({ status: "awaiting_review", orphaned: true }),
    ).toBe("failed");
    expect(
      approvalCardStatusLabel({
        status: "resolved",
        outcome: "answered",
        decision: "approved",
      }),
    ).toBe("Approved");
    expect(
      approvalCardStatusTone({
        status: "resolved",
        outcome: "answered",
        decision: "approved",
      }),
    ).toBe("complete");
  });
});
