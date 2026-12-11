/**
 * Server-side waiting watchdog: checks whether awaited subagents or tracked
 * pull requests still make normal progress before waking a full-context parent
 * thread. Pure, so the server, trace replays, and tests share one contract.
 */
import { z } from "zod";
import { excerpt, redact, stripFence } from "./analysis.ts";
import {
  isTerminalStatus,
  parsePullRequestUrl,
  type TrackedPullRequest,
} from "./pullRequests.ts";

/** Grace window after an awaited thread turns idle so push delivery lands first. */
export const WAITING_IDLE_GRACE_SECONDS = 15;
/** Bounds for silent-hang detection when an active agent stops emitting events. */
export const WAITING_MIN_SILENCE_SECONDS = 120;
export const WAITING_MAX_SILENCE_SECONDS = 180;
/** Bounds for rescheduling the next watchdog check after a healthy verdict. */
export const WAITING_MIN_CHECK_SECONDS = 60;
export const WAITING_MAX_CHECK_SECONDS = 600;
/** Consecutive silent extensions before waking the parent as a safety check. */
export const MAX_WATCHDOG_EXTENSIONS = 12;

export type WatchdogInFlightItem = {
  readonly kind: "command" | "tool";
  readonly name: string;
  readonly elapsedSeconds: number;
  readonly outputTail: string | null;
};

export type WatchdogAgentSnapshot = {
  readonly threadId: string;
  readonly task: string;
  readonly status: string;
  readonly available: boolean;
  readonly archived: boolean;
  readonly hasPendingInteraction: boolean;
  readonly failure: string | null;
  readonly lastTurnStatus: string | null;
  readonly elapsedSeconds: number;
  readonly secondsSinceLastEvent: number | null;
  readonly inFlight: WatchdogInFlightItem | null;
  readonly recentActivity: readonly string[];
  /** Settled member of an open or ready Subagents batch; parent waits for the combined report. */
  readonly awaitingBatch?: boolean;
  /** True when the batch holding this settled member is already `ready` for delivery. */
  readonly batchReady?: boolean;
};

export type WaitingWatchdogInput = {
  readonly headline: string;
  readonly timeoutSeconds: number;
  readonly checkNumber: number;
  readonly agents: readonly WatchdogAgentSnapshot[];
};

export type WaitingWatchdogDecision = {
  readonly verdict: "healthy" | "needs_parent";
  readonly reason: string;
  readonly nextCheckSeconds: number | null;
};

export type WaitingAgentAssessment =
  | { readonly action: "wake"; readonly reason: string }
  | {
      readonly action: "defer";
      readonly delaySeconds: number;
      readonly reason: string;
    }
  | { readonly action: "judge" };

export type WaitingPrAssessment =
  | { readonly action: "wake"; readonly reason: string }
  | { readonly action: "defer"; readonly reason: string };

const decisionSchema = z.object({
  verdict: z.enum(["healthy", "needs_parent"]),
  reason: z.string().trim().min(1).max(300),
  nextCheckSeconds: z.number().int().min(1).max(86400).nullable().optional(),
});

/** Bounds a rescheduled watchdog interval, allowing shorter timeouts in tests. */
export function clampWatchdogDelaySeconds(
  requested: number | null | undefined,
  fallbackTimeoutSeconds: number,
): number {
  const min = Math.max(
    1,
    Math.min(WAITING_MIN_CHECK_SECONDS, fallbackTimeoutSeconds),
  );
  const raw = requested ?? fallbackTimeoutSeconds;
  return Math.max(min, Math.min(WAITING_MAX_CHECK_SECONDS, Math.round(raw)));
}

/**
 * Tier 1 deterministic check over awaited agent snapshots. Catches missing,
 * failed, blocked, silently stalled, or un-notified idle agents without any
 * model call, and defers briefly when an agent just went idle so push
 * completion notifications can arrive without colliding.
 */
export function assessAwaitedAgents(
  agents: readonly WatchdogAgentSnapshot[],
  options: { timeoutSeconds: number },
): WaitingAgentAssessment {
  const silenceLimit = Math.max(
    WAITING_MIN_SILENCE_SECONDS,
    Math.min(WAITING_MAX_SILENCE_SECONDS, options.timeoutSeconds),
  );
  let recentIdle = false;
  let activeCount = 0;
  let batchWaitingCount = 0;
  let anyBatchReady = false;

  for (const agent of agents) {
    if (agent.awaitingBatch) {
      batchWaitingCount += 1;
      if (agent.batchReady) anyBatchReady = true;
      continue;
    }
    activeCount += 1;
    if (!agent.available)
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} could not be read.`,
      };
    if (agent.archived)
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} was archived.`,
      };
    if (agent.hasPendingInteraction)
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} is waiting for user input.`,
      };
    if (agent.failure || agent.status === "error" || agent.status === "failed")
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} failed${agent.failure ? `: ${agent.failure}` : ""}.`,
      };
    if (
      agent.lastTurnStatus &&
      agent.lastTurnStatus !== "completed" &&
      agent.status !== "active" &&
      agent.status !== "starting"
    )
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} ended with status "${agent.lastTurnStatus}".`,
      };
    if (agent.status === "idle") {
      if (
        agent.secondsSinceLastEvent !== null &&
        agent.secondsSinceLastEvent < WAITING_IDLE_GRACE_SECONDS
      ) {
        recentIdle = true;
        continue;
      }
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} is idle and has not delivered a completion turn.`,
      };
    }
    if (
      agent.secondsSinceLastEvent !== null &&
      agent.secondsSinceLastEvent >= silenceLimit
    ) {
      const detail = agent.inFlight
        ? ` while running ${agent.inFlight.kind} "${excerpt(agent.inFlight.name, 80)}" (${agent.inFlight.elapsedSeconds}s)`
        : "";
      return {
        action: "wake",
        reason: `Awaited thread @thread:${agent.threadId} emitted no events for ${agent.secondsSinceLastEvent}s${detail}.`,
      };
    }
  }

  if (recentIdle)
    return {
      action: "defer",
      delaySeconds: WAITING_IDLE_GRACE_SECONDS,
      reason: "Awaited thread just went idle; allowing completion delivery.",
    };

  if (activeCount === 0 && batchWaitingCount > 0) {
    if (anyBatchReady)
      return {
        action: "defer",
        delaySeconds: WAITING_IDLE_GRACE_SECONDS,
        reason: "Subagent batch is ready; allowing combined delivery.",
      };
    return {
      action: "defer",
      delaySeconds: clampWatchdogDelaySeconds(
        options.timeoutSeconds,
        options.timeoutSeconds,
      ),
      reason:
        "Settled subagents belong to an open batch awaiting remaining members.",
    };
  }

  return { action: "judge" };
}

function formatAgent(agent: WatchdogAgentSnapshot): string {
  const lines = [
    `- thread: ${agent.threadId}`,
    `  task: ${redact(excerpt(agent.task, 120))}`,
    `  status: ${agent.status} (elapsed ${agent.elapsedSeconds}s, last event ${
      agent.secondsSinceLastEvent === null
        ? "unknown"
        : `${agent.secondsSinceLastEvent}s ago`
    })`,
  ];
  if (agent.inFlight) {
    lines.push(
      `  in_flight: ${agent.inFlight.kind} "${redact(excerpt(agent.inFlight.name, 140))}" running ${agent.inFlight.elapsedSeconds}s`,
    );
    if (agent.inFlight.outputTail)
      lines.push(
        `  in_flight_output_tail: ${redact(excerpt(agent.inFlight.outputTail, 300))}`,
      );
  }
  if (agent.recentActivity.length) {
    lines.push("  recent_activity:");
    for (const entry of agent.recentActivity.slice(-10))
      lines.push(`    - ${redact(excerpt(entry, 160))}`);
  } else {
    lines.push("  recent_activity: none recorded");
  }
  return lines.join("\n");
}

/**
 * Tier 2 prompt: judges whether active awaited subagents make normal forward
 * progress or show signs of a hang, runaway command, or unproductive loop.
 */
export function waitingWatchdogPrompt(input: WaitingWatchdogInput): string {
  return [
    "You inspect background subagents on behalf of a paused parent thread and decide whether the parent should wake up now.",
    `Parent task: ${redact(excerpt(input.headline, 120))}`,
    `Check #${input.checkNumber} (parent expected check interval: ${input.timeoutSeconds}s).`,
    "",
    "<awaited_agents>",
    ...input.agents.map(formatAgent),
    "</awaited_agents>",
    "",
    'Return verdict "healthy" when every awaited agent is actively progressing toward its stated task (for example running builds, tests, searches, edits, or writing its report with varied completed steps).',
    'Return verdict "needs_parent" when any awaited agent appears hung, stuck, looping, or off-task: for example a single bash command running suspiciously long (such as scanning the home directory, waiting on stdin, or hanging a server), repeated failing or identical tool calls with no forward progress, or an unrecovered error.',
    'When a long-running command or repeated activity looks suspicious, choose "needs_parent" so the parent thread can inspect and recover.',
    'Write reason as one concise plain-English sentence (at most 180 characters). When verdict is "healthy", set nextCheckSeconds to a sensible next check interval in seconds (60 to 600); when "needs_parent", set nextCheckSeconds to null.',
  ].join("\n");
}

export function waitingWatchdogSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["verdict", "reason", "nextCheckSeconds"],
    properties: {
      verdict: { type: "string", enum: ["healthy", "needs_parent"] },
      reason: { type: "string", minLength: 1, maxLength: 300 },
      nextCheckSeconds: {
        anyOf: [
          { type: "integer", minimum: 1, maximum: 86400 },
          { type: "null" },
        ],
      },
    },
  };
}

export function parseWaitingWatchdog(text: string): WaitingWatchdogDecision {
  const parsed = decisionSchema.parse(JSON.parse(stripFence(text)));
  return {
    verdict: parsed.verdict,
    reason: parsed.reason.replace(/\s+/g, " ").trim(),
    nextCheckSeconds:
      parsed.verdict === "healthy" ? (parsed.nextCheckSeconds ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Tracked pull-request check-state watching
// ---------------------------------------------------------------------------

const PR_HEADLINE_HINT =
  /\b(?:pr|pull request|ci|checks?|auto-merge|merge|github actions?|workflow|runner|quality summary|build)\b/i;

/**
 * Matches tracked pull requests that a non-agent waiting recap is monitoring.
 * Explicit URLs or `#number` mentions in the headline narrow the match first;
 * otherwise, a PR/CI headline matches open tracked PRs linked from the same
 * thread.
 */
export function matchWaitingPullRequests(
  headline: string,
  threadId: string,
  tracked: readonly TrackedPullRequest[],
): TrackedPullRequest[] {
  return matchPullRequests(headline, threadId, tracked, PR_HEADLINE_HINT)
    .pullRequests;
}

/** Words that make a Waiting headline about pull request activity a watch reports. */
const PR_ACTIVITY_HINT =
  /\b(?:pr|pull request|ci|checks?|auto-merge|merge|github actions?|workflow|runner|quality summary|build|reviews?|reviewers?|approvals?|commits?|comments?|feedback|rebase|push(?:es)?)\b/i;

/**
 * The tracked pull requests a Waiting recap waits on activity from, for
 * deciding whether a pull request watch reports what it waits for: named
 * ones, or with none named, the thread's open ones when the headline is about
 * pull request activity (reviews, commits, and comments as well as CI).
 * `unresolved` is true when the headline names one no tracked pull request
 * answers to.
 */
export function awaitedPullRequests(
  headline: string,
  threadId: string,
  tracked: readonly TrackedPullRequest[],
): { pullRequests: TrackedPullRequest[]; unresolved: boolean } {
  return matchPullRequests(headline, threadId, tracked, PR_ACTIVITY_HINT);
}

function matchPullRequests(
  headline: string,
  threadId: string,
  tracked: readonly TrackedPullRequest[],
  hint: RegExp,
): { pullRequests: TrackedPullRequest[]; unresolved: boolean } {
  const urls = new Map<string, number>();
  for (const match of headline.matchAll(/https:\/\/[^\s)\]>]+/g)) {
    const parsed = parsePullRequestUrl(match[0]);
    if (parsed.ok) urls.set(parsed.target.url, parsed.target.number);
  }
  // A `#N` naming a linked URL's pull request (a Markdown link's label, say)
  // is that pull request, not another.
  const linkedNumbers = new Set(urls.values());
  const numbers = new Set<number>();
  for (const match of headline.matchAll(
    /(?:^|[^A-Za-z0-9_])#([1-9]\d{0,8})\b/g,
  ))
    if (!linkedNumbers.has(Number(match[1]))) numbers.add(Number(match[1]));
  if (urls.size > 0 || numbers.size > 0) {
    const byUrl = tracked.filter((pr) => urls.has(pr.url));
    const sameThread = tracked.filter(
      (pr) => linkedFrom(pr, threadId) && numbers.has(pr.number),
    );
    const byNumber = sameThread.length
      ? sameThread
      : tracked.filter((pr) => numbers.has(pr.number));
    const found = new Set(byNumber.map((pr) => pr.number));
    const pullRequests = [...new Set([...byUrl, ...byNumber])];
    return {
      pullRequests,
      unresolved:
        byUrl.length < urls.size || [...numbers].some((n) => !found.has(n)),
    };
  }

  // A thread keeps the pull requests it linked after they end; without a URL
  // or number to say otherwise, a PR/CI wait is about one still open.
  if (!hint.test(headline)) return { pullRequests: [], unresolved: false };
  return {
    pullRequests: tracked.filter(
      (pr) => linkedFrom(pr, threadId) && !isTerminalStatus(pr.status),
    ),
    unresolved: false,
  };
}

const linkedFrom = (pr: TrackedPullRequest, threadId: string) =>
  pr.links.some((link) => link.threadId === threadId);

/**
 * The facts {@link assessTrackedPullRequests} judges a pull request by. A
 * read that leaves them unchanged gives no reason to re-check a Waiting recap.
 */
export function watchdogFacts(pr: TrackedPullRequest): string {
  return JSON.stringify([
    pr.status,
    pr.error,
    pr.checks
      .filter((check) => check.state === "failed")
      .map((check) => check.name)
      .sort(),
    pr.checks.some((check) => check.state === "running"),
  ]);
}

/**
 * Evaluates tracked pull requests watched by a waiting recap. Keeps the parent
 * asleep while every matched pull request still has running CI checks and no
 * read error; wakes immediately when any PR finishes, fails, merges, closes,
 * becomes blocked on review/conflicts, or cannot be read.
 */
export function assessTrackedPullRequests(
  prs: readonly TrackedPullRequest[],
): WaitingPrAssessment {
  for (const pr of prs) {
    const label = `${pr.repository}#${pr.number}`;
    if (pr.error)
      return {
        action: "wake",
        reason: `Could not refresh ${label}: ${pr.error}`,
      };
    // Check outcomes, not the status shown: a draft's status hides its CI.
    const failed = pr.checks.filter((check) => check.state === "failed");
    const running = pr.checks.some((check) => check.state === "running");
    if (!isTerminalStatus(pr.status)) {
      if (failed.length) {
        const names = failed.slice(0, 3).map((check) => check.name);
        const why =
          pr.status === "failing" ? pr.reason : `${failed.length} failing`;
        return {
          action: "wake",
          reason: `${label} checks failed: ${why} (${names.join(", ")}).`,
        };
      }
      if (running) continue;
    }
    return {
      action: "wake",
      reason: `${label} is now ${pr.status}: ${pr.reason}.`,
    };
  }
  const summary = prs
    .map((pr) => `${pr.repository}#${pr.number} (${pr.reason})`)
    .join("; ");
  return {
    action: "defer",
    reason: `CI checks are still running on ${summary}.`,
  };
}
