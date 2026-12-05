import { describe, expect, it } from "vitest";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import {
  WAITING_IDLE_GRACE_SECONDS,
  assessAwaitedAgents,
  assessTrackedPullRequests,
  clampWatchdogDelaySeconds,
  awaitedPullRequests,
  matchWaitingPullRequests,
  parseWaitingWatchdog,
  waitingWatchdogPrompt,
  waitingWatchdogSchema,
  type WatchdogAgentSnapshot,
} from "../../src/domain/waitingWatchdog.ts";
import { TRACKED_DETAILS, linkFrom } from "./pull-request-read.ts";

const baseAgent = (
  overrides: Partial<WatchdogAgentSnapshot> = {},
): WatchdogAgentSnapshot => ({
  threadId: "thr_worker1",
  task: "Run verification tests",
  status: "active",
  available: true,
  archived: false,
  hasPendingInteraction: false,
  failure: null,
  lastTurnStatus: null,
  elapsedSeconds: 180,
  secondsSinceLastEvent: 12,
  inFlight: {
    kind: "command",
    name: "npm test",
    elapsedSeconds: 45,
    outputTail: "PASS tests/server/recap.test.ts",
  },
  recentActivity: ['bash "npm run typecheck" exit=0', "tool read (completed)"],
  ...overrides,
});

const basePr = (
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest => ({
  id: "pr_1",
  url: "https://github.com/acme/web/pull/42",
  hostname: "github.com",
  repository: "acme/web",
  number: 42,
  title: "Fix queue retry",
  body: "",
  ...TRACKED_DETAILS,
  links: [linkFrom("t1")],
  hostId: "host_1",
  status: "running",
  reason: "3 checks running",
  checks: [
    {
      id: "c1",
      name: "typecheck",
      state: "passed",
      url: null,
      startedAt: null,
      completedAt: null,
    },
    {
      id: "c2",
      name: "unit-tests",
      state: "running",
      url: null,
      startedAt: null,
      completedAt: null,
    },
  ],
  headRefName: "fix-retry",
  baseRefName: "main",
  additions: 20,
  deletions: 5,
  changedFiles: 2,
  lastSuccessAt: 1_000,
  error: null,
  expiresAt: null,
  closedAt: null,
  mergedAt: null,
  ...overrides,
});

describe("assessAwaitedAgents", () => {
  it("delegates to the cheap judge when all awaited agents are active with recent events", () => {
    expect(assessAwaitedAgents([baseAgent()], { timeoutSeconds: 300 })).toEqual(
      { action: "judge" },
    );
  });

  it("wakes immediately when an awaited agent is missing, archived, failing, or waiting on input", () => {
    expect(
      assessAwaitedAgents([baseAgent({ available: false })], {
        timeoutSeconds: 300,
      }),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("could not be read"),
    });

    expect(
      assessAwaitedAgents([baseAgent({ archived: true })], {
        timeoutSeconds: 300,
      }),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("archived"),
    });

    expect(
      assessAwaitedAgents([baseAgent({ hasPendingInteraction: true })], {
        timeoutSeconds: 300,
      }),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("user input"),
    });

    expect(
      assessAwaitedAgents([baseAgent({ failure: "Process exited 1" })], {
        timeoutSeconds: 300,
      }),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("Process exited 1"),
    });

    expect(
      assessAwaitedAgents(
        [baseAgent({ status: "stopped", lastTurnStatus: "interrupted" })],
        { timeoutSeconds: 300 },
      ),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("interrupted"),
    });
  });

  it("defers briefly when an awaited agent just went idle, then wakes if it stays idle", () => {
    expect(
      assessAwaitedAgents(
        [baseAgent({ status: "idle", secondsSinceLastEvent: 5 })],
        { timeoutSeconds: 300 },
      ),
    ).toEqual({
      action: "defer",
      delaySeconds: WAITING_IDLE_GRACE_SECONDS,
      reason: expect.stringContaining("just went idle"),
    });

    expect(
      assessAwaitedAgents(
        [
          baseAgent({
            status: "idle",
            secondsSinceLastEvent: WAITING_IDLE_GRACE_SECONDS,
          }),
        ],
        { timeoutSeconds: 300 },
      ),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("not delivered a completion turn"),
    });
  });

  it("wakes immediately when an active agent is silently stalled past the silence bound", () => {
    expect(
      assessAwaitedAgents(
        [
          baseAgent({
            secondsSinceLastEvent: 185,
            inFlight: {
              kind: "command",
              name: "find ~ -name foo",
              elapsedSeconds: 185,
              outputTail: null,
            },
          }),
        ],
        { timeoutSeconds: 300 },
      ),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("no events for 185s"),
    });
  });
});

describe("waitingWatchdogPrompt and parseWaitingWatchdog", () => {
  it("formats agent details into the prompt and validates structured verdicts", () => {
    const prompt = waitingWatchdogPrompt({
      headline: "Waiting for verification worker",
      timeoutSeconds: 300,
      checkNumber: 2,
      agents: [baseAgent()],
    });
    expect(prompt).toContain("thr_worker1");
    expect(prompt).toContain("npm test");
    expect(prompt).toContain("PASS tests/server/recap.test.ts");
    expect(waitingWatchdogSchema()).toMatchObject({
      type: "object",
      required: ["verdict", "reason", "nextCheckSeconds"],
    });

    expect(
      parseWaitingWatchdog(
        '```json\n{"verdict":"healthy","reason":"Running unit tests normally.","nextCheckSeconds":240}\n```',
      ),
    ).toEqual({
      verdict: "healthy",
      reason: "Running unit tests normally.",
      nextCheckSeconds: 240,
    });

    expect(
      parseWaitingWatchdog(
        JSON.stringify({
          verdict: "needs_parent",
          reason: "find ~ has been running for 240s.",
          nextCheckSeconds: 120,
        }),
      ),
    ).toEqual({
      verdict: "needs_parent",
      reason: "find ~ has been running for 240s.",
      nextCheckSeconds: null,
    });
  });

  it("clamps rescheduled delays while respecting shorter test timeouts", () => {
    expect(clampWatchdogDelaySeconds(20, 300)).toBe(60);
    expect(clampWatchdogDelaySeconds(900, 300)).toBe(600);
    expect(clampWatchdogDelaySeconds(null, 240)).toBe(240);
    expect(clampWatchdogDelaySeconds(10, 10)).toBe(10);
  });
});

describe("tracked pull request waiting checks", () => {
  it("matches only open pull requests implicitly, and any status explicitly", () => {
    const merged = basePr({
      id: "pr_old",
      url: "https://github.com/acme/web/pull/7",
      number: 7,
      status: "merged",
      reason: "Merged",
    });
    const running = basePr({ id: "pr_42", number: 42 });
    expect(
      matchWaitingPullRequests("Waiting on CI checks", "t1", [
        merged,
        running,
      ]).map((pr) => pr.id),
    ).toEqual(["pr_42"]);
    expect(
      matchWaitingPullRequests("Waiting on PR #7 to deploy", "t1", [
        merged,
        running,
      ]).map((pr) => pr.id),
    ).toEqual(["pr_old"]);
    expect(
      matchWaitingPullRequests(
        "Waiting on https://github.com/acme/web/pull/7",
        "t1",
        [merged, running],
      ).map((pr) => pr.id),
    ).toEqual(["pr_old"]);
  });

  it("matches explicit URLs, #numbers, and PR/CI headlines without false positives", () => {
    const pr42 = basePr({ id: "pr_42", number: 42, links: [linkFrom("t1")] });
    const pr99 = basePr({
      id: "pr_99",
      url: "https://github.com/acme/web/pull/99",
      number: 99,
      links: [linkFrom("t2")],
    });

    expect(
      matchWaitingPullRequests(
        "Waiting on https://github.com/acme/web/pull/99",
        "t1",
        [pr42, pr99],
      ).map((pr) => pr.id),
    ).toEqual(["pr_99"]);

    expect(
      matchWaitingPullRequests("Waiting on CI for PR #42", "t1", [
        pr42,
        pr99,
      ]).map((pr) => pr.id),
    ).toEqual(["pr_42"]);

    expect(
      matchWaitingPullRequests("Waiting on CI checks and auto-merge", "t1", [
        pr42,
        pr99,
      ]).map((pr) => pr.id),
    ).toEqual(["pr_42"]);

    expect(
      matchWaitingPullRequests("Waiting for local database seed", "t1", [
        pr42,
        pr99,
      ]),
    ).toEqual([]);
  });

  it("reports a named pull request nothing tracks, whether named by URL or number", () => {
    const pr42 = basePr({
      id: "pr_42",
      url: "https://github.com/acme/web/pull/42",
      number: 42,
      links: [linkFrom("t1")],
    });
    const awaited = (headline: string) => {
      const { pullRequests, unresolved } = awaitedPullRequests(headline, "t1", [
        pr42,
      ]);
      return { ids: pullRequests.map((pr) => pr.id), unresolved };
    };
    expect(
      awaited("Waiting for https://github.com/acme/web/pull/42 and #123"),
    ).toEqual({ ids: ["pr_42"], unresolved: true });
    expect(awaited("Waiting for PR #42 and #123")).toEqual({
      ids: ["pr_42"],
      unresolved: true,
    });
    // A Markdown link's label names the same pull request as its URL.
    expect(
      awaited(
        "Waiting for reviews on [#42](https://github.com/acme/web/pull/42)",
      ),
    ).toEqual({ ids: ["pr_42"], unresolved: false });
    expect(awaited("Waiting for review comments")).toEqual({
      ids: ["pr_42"],
      unresolved: false,
    });
    expect(awaited("Waiting for the benchmark")).toEqual({
      ids: [],
      unresolved: false,
    });
  });

  it("defers while checks are running and wakes on failure, ready, merge, or error", () => {
    expect(assessTrackedPullRequests([basePr()])).toMatchObject({
      action: "defer",
      reason: expect.stringContaining("acme/web#42"),
    });

    expect(
      assessTrackedPullRequests([
        basePr({
          status: "failing",
          reason: "unit-tests failing",
          checks: [
            {
              id: "c2",
              name: "unit-tests",
              state: "failed",
              url: null,
              startedAt: null,
              completedAt: null,
            },
          ],
        }),
      ]),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("unit-tests"),
    });

    expect(
      assessTrackedPullRequests([
        basePr({ status: "merged", reason: "Merged" }),
      ]),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("merged"),
    });

    expect(
      assessTrackedPullRequests([basePr({ error: "gh rate limited" })]),
    ).toMatchObject({
      action: "wake",
      reason: expect.stringContaining("gh rate limited"),
    });
  });
});
