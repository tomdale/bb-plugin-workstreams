/**
 * `bb workstreams pr …`: agents link a pull request to the thread they run
 * in, list what is tracked, and unlink or stop tracking. Nothing here writes
 * to GitHub. Output is bounded: lists are capped, titles clipped, and a pull
 * request's checks and reviews are summarized rather than listed.
 */
import {
  PluginCliError,
  cliCommand,
  type PluginCliCommand,
} from "@get-bb/plugin-sdk";
import {
  PULL_REQUEST_LINK_ROLES,
  hasMergeConflicts,
  needsReReview,
  parsePullRequestUrl,
  viewerRole,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { z } from "zod";
import { PR_WATCH_EVENTS } from "../../domain/prWatch.ts";
import {
  cancelThreadWatch,
  watchSummary,
  type WatchSummaryInput,
} from "../prWatch/tool.ts";
import type { PrWatchService } from "../prWatch/service.ts";
import { plainText } from "./plainText.ts";
import { PullRequestError, type PullRequestTracker } from "./tracker.ts";
import type { PrReviewGithubPlan } from "../prReview/contracts.ts";
import type { ReviewTriageGithubPlan } from "../reviewTriage/contracts.ts";

const LIST_DEFAULT = 30;
const LIST_MAX = 100;
const FAILING_SHOWN = 10;
const TITLE_MAX = 80;
const THREADS_SHOWN = 3;

const line = (text: string, max = TITLE_MAX) => {
  const clean = plainText(text);
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
};

export type PullRequestCommandDeps = {
  tracker: PullRequestTracker;
  watches: PrWatchService;
  /**
   * The machine a thread's environment runs on. Throws a `PullRequestError`
   * that says what is missing.
   */
  hostOf(threadId: string): Promise<string>;
  /**
   * Checks how GitHub differs from what the user approved in a review card's
   * session (`drift: null` when it matches) and returns the stored GitHub
   * plan for `--plan`. Throws when the session is unknown.
   */
  checkReview?(
    threadId: string,
    session: string,
    approval: string,
  ): Promise<{ drift: string | null; plan: PrReviewGithubPlan | null }>;
  /**
   * Returns the approved GitHub operations for a confirmed review triage
   * session, or throws when the session/approval is unknown, superseded, or
   * has no GitHub operations.
   */
  triagePlan?(
    threadId: string,
    session: string,
    approval: string,
  ): ReviewTriageGithubPlan;
  now?(): number;
};

/** One tracked pull request for a script: no body or comments, counts instead. */
function summary(item: TrackedPullRequest) {
  const count = (state: string) =>
    item.checks.filter((c) => c.state === state).length;
  return {
    id: item.id,
    url: item.url,
    repository: item.repository,
    number: item.number,
    title: line(item.title, 200),
    status: item.status,
    reason: plainText(item.reason),
    author: item.author,
    viewerRole: viewerRole(item),
    needsReReview: needsReReview(item),
    mergeConflicts: hasMergeConflicts(item),
    reviewDecision: item.reviewDecision,
    autoMerge: item.autoMerge !== null,
    unresolvedReviewThreads: item.unresolvedReviewThreads,
    links: item.links.map((link) => ({
      threadId: link.threadId,
      source: link.source,
      role: link.role,
    })),
    hostId: item.hostId,
    headRefName: item.headRefName,
    baseRefName: item.baseRefName,
    additions: item.additions,
    deletions: item.deletions,
    changedFiles: item.changedFiles,
    checks: {
      total: item.checks.length,
      passed: count("passed"),
      failed: count("failed"),
      running: count("running"),
      unknown: count("unknown"),
    },
    failingChecks: item.checks
      .filter((c) => c.state === "failed")
      .slice(0, FAILING_SHOWN)
      .map((c) => ({ name: line(c.name, 120), url: c.url })),
    lastSuccessAt: new Date(item.lastSuccessAt).toISOString(),
    error: item.error,
    expiresAt:
      item.expiresAt === null ? null : new Date(item.expiresAt).toISOString(),
    mergedAt: item.mergedAt,
    closedAt: item.closedAt,
  };
}

const name = (item: TrackedPullRequest) =>
  `${item.repository}#${item.number} "${line(item.title)}"`;
const state = (item: TrackedPullRequest) =>
  `${item.status} (${plainText(item.reason)})`;
const threads = (item: TrackedPullRequest) => {
  const shown = item.links
    .slice(0, THREADS_SHOWN)
    .map((link) => `@thread:${link.threadId}`);
  const rest = item.links.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} +${rest}` : shown.join(", ");
};

const json = (value: unknown) => ({
  exitCode: 0,
  stdout: JSON.stringify(value, null, 2),
});

/** Turns a failure the tracker names into the CLI's own error. */
async function cliFailure<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof PullRequestError)
      throw new PluginCliError(plainText(error.message), {
        code: error.code,
        ...(error.hint ? { hint: plainText(error.hint) } : {}),
      });
    throw error;
  }
}

const threadArg = (arg: string | undefined, ctxThread: string | undefined) => {
  const id = (arg ?? ctxThread)?.replace(/^@thread:/, "").trim();
  if (!id)
    throw new PluginCliError("No thread to link the pull request to.", {
      code: "no_thread",
      hint: "Run this inside a BB thread, or pass --thread <thread id>.",
    });
  return id;
};

const TARGET = {
  name: "target",
  description: "The pull request URL, or a tracked pull request's ID",
  required: true,
} as const;

export function pullRequestCommands(
  deps: PullRequestCommandDeps,
): Record<string, PluginCliCommand> {
  const { tracker } = deps;
  const now = () => deps.now?.() ?? Date.now();

  /** The tracked pull request a URL or `pr_` ID names, or null. */
  const find = (target: string): TrackedPullRequest | null => {
    if (target.startsWith("pr_")) return tracker.get(target);
    const parsed = parsePullRequestUrl(target);
    if (!parsed.ok)
      throw new PluginCliError(parsed.message, { code: "invalid_url" });
    return tracker.forUrl(parsed.target.url);
  };

  const notTracked = (asJson: boolean | undefined) =>
    asJson
      ? json({ unlinked: false, removed: false })
      : { exitCode: 0, stdout: "That pull request is not tracked." };

  /** Removes one thread's link, the default for both `unlink` and `untrack`. */
  const unlinkFrom = (
    item: TrackedPullRequest,
    threadId: string,
    asJson: boolean | undefined,
  ) => {
    const { unlinked, removed } = tracker.unlink(item.id, threadId);
    if (asJson) {
      // What is tracked now: null once no thread links it.
      const after = removed ? null : tracker.get(item.id);
      return json({
        unlinked,
        removed,
        pullRequest: after ? summary(after) : null,
      });
    }
    if (!unlinked)
      return {
        exitCode: 0,
        stdout: `@thread:${threadId} does not link ${item.repository}#${item.number}.`,
      };
    return {
      exitCode: 0,
      stdout: `Unlinked ${item.repository}#${item.number} from @thread:${threadId}.${removed ? " No thread links it now, so it is no longer tracked." : ""}`,
    };
  };

  const watchOptions = {
    thread: {
      type: "string",
      description: "Thread ID (defaults to the current thread)",
    },
    json: { type: "boolean", description: "Print JSON" },
  } as const;
  const archiveTag = (w: WatchSummaryInput) => {
    const triggers: string[] = [];
    if (w.archiveOnClose) triggers.push("close");
    if (w.archiveOnTimeout) triggers.push("timeout");
    return triggers.length ? `  [archive on ${triggers.join(", ")}]` : "";
  };
  const showWatches = (rows: readonly WatchSummaryInput[], asJson?: boolean) =>
    asJson
      ? json({ items: rows.map(watchSummary) })
      : {
          exitCode: 0,
          stdout:
            rows
              .map(
                (w) =>
                  `${w.id}  ${w.url}  ${w.events.join(", ")}${archiveTag(w)}${w.note ? `  ${line(w.note, 160)}` : ""}`,
              )
              .join("\n") || "No active pull request watches.",
        };
  return {
    "pr watch": cliCommand({
      summary:
        "Wake a thread when one of the selected pull request events occurs",
      positionals: [
        { name: "url", required: true, description: "Pull request URL" },
      ],
      options: {
        ...watchOptions,
        on: {
          type: "string",
          required: true,
          description: `Comma-separated events: ${PR_WATCH_EVENTS.join(", ")}`,
        },
        note: {
          type: "string",
          description: "What to do when the thread wakes",
        },
        timeout: {
          type: "integer",
          min: 5,
          max: 10080,
          description: "Watch duration in minutes (default 10080)",
        },
        "archive-on-timeout": {
          type: "boolean",
          description:
            "Archive the thread if this watch expires without matching and no other active watch remains",
        },
        "archive-on-close": {
          type: "boolean",
          description:
            "Archive the thread if this pull request merges or closes without firing a watched event and no other active watch remains",
        },
      },
      async run({ positionals, options }, ctx) {
        const parsed = z
          .array(z.enum(PR_WATCH_EVENTS))
          .nonempty()
          .safeParse(options.on?.split(",").map((s) => s.trim()));
        if (!parsed.success)
          throw new PluginCliError(
            "Pass --on followed by comma-separated PR watch events.",
            { code: "invalid_events" },
          );
        const rows = await cliFailure(
          deps.watches.watch({
            threadId: threadArg(options.thread, ctx.threadId),
            urls: [positionals.url],
            events: parsed.data,
            note: options.note,
            timeoutMinutes: options.timeout,
            archiveOnTimeout: options["archive-on-timeout"],
            archiveOnClose: options["archive-on-close"],
          }),
        );
        return showWatches(rows, options.json);
      },
    }),
    "pr watches": cliCommand({
      summary: "List this thread’s active pull request watches",
      options: {
        ...watchOptions,
        "check-now": {
          type: "string",
          description:
            "Refresh this thread’s active watch by ID before listing",
        },
      },
      async run({ options }, ctx) {
        const threadId = threadArg(options.thread, ctx.threadId);
        const id = options["check-now"];
        if (id) {
          if (!deps.watches.list(threadId).some((w) => w.id === id))
            throw new PluginCliError(
              "No active watch with that ID on this thread.",
              { code: "unknown_watch" },
            );
          await cliFailure(deps.watches.checkNow(id));
        }
        return showWatches(deps.watches.list(threadId), options.json);
      },
    }),
    "pr unwatch": cliCommand({
      summary: "Cancel one or all of this thread’s pull request watches",
      positionals: [
        { name: "id", description: "Watch ID or all", required: true },
      ],
      options: watchOptions,
      run({ positionals, options }, ctx) {
        const cancelled = cancelThreadWatch(
          deps.watches,
          threadArg(options.thread, ctx.threadId),
          positionals.id === "all" ? undefined : positionals.id,
        );
        return options.json
          ? json({ cancelled })
          : {
              exitCode: 0,
              stdout: `Cancelled ${cancelled} pull request ${cancelled === 1 ? "watch" : "watches"}.`,
            };
      },
    }),
    ...(deps.checkReview
      ? {
          "pr review-check": reviewCheck(deps.checkReview),
        }
      : {}),
    ...(deps.triagePlan
      ? {
          "pr triage-plan": triagePlan(deps.triagePlan),
        }
      : {}),
    "pr track": cliCommand({
      summary:
        "Link a GitHub pull request to this thread and track it. Read-only: nothing is written to GitHub",
      description:
        "Reads the pull request with the gh login on this thread's machine, links it to the thread, and keeps it current until it merges or closes. Any thread can link it: one pull request is tracked once however many threads link it. A merged or closed pull request is linked too.",
      positionals: [
        {
          name: "url",
          description:
            "Full pull request URL, https://<host>/<owner>/<repo>/pull/<number>",
          required: true,
        },
      ],
      options: {
        thread: {
          type: "string",
          description:
            "Thread to link it to, whose machine reads it; defaults to the thread running this command",
        },
        role: {
          type: "enum",
          values: PULL_REQUEST_LINK_ROLES,
          description:
            "What the thread does with it: author, review, or related",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }, ctx) {
        const parsed = parsePullRequestUrl(positionals.url);
        if (!parsed.ok)
          throw new PluginCliError(parsed.message, { code: "invalid_url" });
        const threadId = threadArg(options.thread, ctx.threadId);
        const result = await cliFailure(
          (async () =>
            tracker.track({
              target: parsed.target,
              threadId,
              hostId: await deps.hostOf(threadId),
              source: "explicit",
              role: options.role ?? null,
            }))(),
        );
        if (options.json)
          return json({
            outcome: result.outcome,
            readError: result.readError,
            pullRequest: summary(result.item),
          });
        const item = result.item;
        const head = {
          tracked: `Tracking ${name(item)} for @thread:${threadId}`,
          linked: `Linked ${name(item)} to @thread:${threadId}; it was already tracked for ${threads({ ...item, links: item.links.filter((l) => l.threadId !== threadId) })}`,
          updated: `Already linked; updated ${name(item)} for @thread:${threadId}`,
          unchanged: `Already tracking ${name(item)} for @thread:${threadId}`,
        }[result.outcome];
        const stale = result.readError
          ? ` This thread's machine could not read it (${line(result.readError, 200)}); showing the last read.`
          : "";
        return {
          exitCode: 0,
          stdout: `${head}: ${state(item)}.${stale}`,
        };
      },
    }),
    "pr list": cliCommand({
      summary: "List tracked pull requests, ready first",
      description:
        "Lists open pull requests and ones that merged or closed within the hour, like the sidebar. --thread lists one thread's pull requests in the order it linked them.",
      options: {
        thread: {
          type: "string",
          description: "Only pull requests this thread links",
        },
        "include-ended": {
          type: "boolean",
          description:
            "Also list pull requests that merged or closed more than an hour ago",
        },
        limit: {
          type: "integer",
          min: 1,
          max: LIST_MAX,
          default: LIST_DEFAULT,
          description: `Most to show (1-${LIST_MAX}, default ${LIST_DEFAULT})`,
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ options }) {
        const at = now();
        const all = (
          options.thread
            ? tracker.forThread(threadArg(options.thread, undefined))
            : tracker.list()
        ).filter(
          (item) =>
            options["include-ended"] ||
            item.expiresAt === null ||
            item.expiresAt > at,
        );
        const shown = all.slice(0, options.limit);
        const rows = shown.map(summary);
        if (options.json)
          return json({
            total: all.length,
            shown: rows.length,
            truncated: all.length > rows.length,
            pullRequests: rows,
          });
        if (all.length === 0)
          return { exitCode: 0, stdout: "No tracked pull requests." };
        const lines = shown.map(
          (item) =>
            `${item.status.padEnd(8)} ${item.repository}#${item.number}  ${line(item.title)}  ${plainText(item.reason)}  [${threads(item)}]${item.error ? `  (stale: ${line(item.error, 100)})` : ""}`,
        );
        if (all.length > rows.length)
          lines.push(
            `…and ${all.length - rows.length} more. Raise --limit (up to ${LIST_MAX}) or filter with --thread.`,
          );
        return { exitCode: 0, stdout: lines.join("\n") };
      },
    }),
    "pr unlink": cliCommand({
      summary:
        "Unlink a pull request from this thread. One no thread links is no longer tracked",
      positionals: [TARGET],
      options: {
        thread: {
          type: "string",
          description:
            "Thread to unlink it from; defaults to the thread running this command",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      run({ positionals, options }, ctx) {
        const item = find(positionals.target);
        if (!item) return notTracked(options.json);
        return unlinkFrom(
          item,
          threadArg(options.thread, ctx.threadId),
          options.json,
        );
      },
    }),
    "pr untrack": cliCommand({
      summary:
        "Stop tracking a pull request for this thread, or with --all for every thread. Nothing is changed on GitHub",
      positionals: [TARGET],
      options: {
        thread: {
          type: "string",
          description:
            "Thread to unlink it from; defaults to the thread running this command",
        },
        all: {
          type: "boolean",
          description: "Stop tracking it for every thread that links it",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      run({ positionals, options }, ctx) {
        const item = find(positionals.target);
        if (!item) return notTracked(options.json);
        if (!options.all) {
          if (!options.thread && !ctx.threadId)
            throw new PluginCliError("No thread to unlink it from.", {
              code: "no_thread",
              hint: "Pass --thread <thread id>, or --all to stop tracking it for every thread.",
            });
          return unlinkFrom(
            item,
            threadArg(options.thread, ctx.threadId),
            options.json,
          );
        }
        const removed = tracker.untrack(item.id);
        if (options.json)
          return json({
            unlinked: removed,
            removed,
            pullRequest: summary(item),
          });
        return {
          exitCode: 0,
          stdout: `Stopped tracking ${item.repository}#${item.number} for ${item.links.length === 1 ? "its thread" : `all ${item.links.length} threads`}.`,
        };
      },
    }),
  };
}

/**
 * `bb workstreams pr review-check <session>`: the agent's last read before
 * posting an approved review. The card plans against GitHub as it read it; a
 * moved head or a pending review the user changed since means the plan would
 * publish something the user did not see.
 */
function reviewCheck(
  check: NonNullable<PullRequestCommandDeps["checkReview"]>,
): PluginCliCommand {
  return cliCommand({
    summary:
      "Check an approved pull request review still matches GitHub before posting it, and optionally export its approved API plan. Read-only",
    description:
      "Confirms the approval is the card's current one, then rereads the pull request with the gh login on this thread's machine and compares its head commit and the user's pending review (summary and every draft) with what the review card showed. Exits 1, saying what differs and what to do, when they no longer match or GitHub cannot be read. With --plan, prints the approved GitHub API plan JSON on stdout when the check passes.",
    positionals: [
      {
        name: "session",
        description: "The review card's session ID",
        required: true,
      },
    ],
    options: {
      approval: {
        type: "string",
        description: "The approval ID from the review card's result",
      },
      plan: {
        type: "boolean",
        description:
          "Print the approved GitHub API plan JSON on stdout (redirect to a temp file instead of printing into context)",
      },
      thread: {
        type: "string",
        description:
          "Thread the review card belongs to; defaults to the thread running this command",
      },
    },
    async run({ positionals, options }, ctx) {
      const threadId = threadArg(options.thread, ctx.threadId);
      if (!options.approval)
        throw new PluginCliError(
          "Pass --approval with the approval ID from the review card's result.",
          { code: "missing_approval" },
        );
      let checked: { drift: string | null; plan: PrReviewGithubPlan | null };
      try {
        checked = await check(threadId, positionals.session, options.approval);
      } catch (error) {
        throw new PluginCliError(
          error instanceof Error ? error.message : String(error),
          { code: "unknown_session" },
        );
      }
      if (checked.drift)
        throw new PluginCliError(`${checked.drift}.`, {
          code: "review_changed",
        });
      if (options.plan) {
        if (!checked.plan) {
          throw new PluginCliError(
            "No approved GitHub plan is stored for this review session.",
            { code: "missing_plan" },
          );
        }
        return json(checked.plan);
      }
      return {
        exitCode: 0,
        stdout:
          "The pull request's head and the pending review match what the user approved.",
      };
    },
  });
}

/**
 * `bb workstreams pr triage-plan <session>`: exports the exact approved GitHub
 * reply and thread-resolution operations for a confirmed review triage card.
 */
function triagePlan(
  loadPlan: NonNullable<PullRequestCommandDeps["triagePlan"]>,
): PluginCliCommand {
  return cliCommand({
    summary:
      "Export the approved GitHub operations for a confirmed review triage card. Read-only",
    description:
      "Confirms the approval token matches the triage card's latest confirmation and prints the approved GitHub API operations JSON on stdout (redirect to a temp file instead of printing into context). Nothing is written to GitHub.",
    positionals: [
      {
        name: "session",
        description: "The review triage card's session ID",
        required: true,
      },
    ],
    options: {
      approval: {
        type: "string",
        description: "The approval ID from the review triage card's answer",
      },
      thread: {
        type: "string",
        description:
          "Thread the review triage card belongs to; defaults to the thread running this command",
      },
    },
    async run({ positionals, options }, ctx) {
      const threadId = threadArg(options.thread, ctx.threadId);
      if (!options.approval)
        throw new PluginCliError(
          "Pass --approval with the approval ID from the review triage card's answer.",
          { code: "missing_approval" },
        );
      try {
        const plan = loadPlan(threadId, positionals.session, options.approval);
        return json(plan);
      } catch (error) {
        throw new PluginCliError(
          error instanceof Error ? error.message : String(error),
          { code: "invalid_triage_approval" },
        );
      }
    },
  });
}
