import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PR_WATCH_EVENTS, type PrWatch } from "../../domain/prWatch.ts";
import type { PrWatchService } from "./service.ts";

export const WATCH_PULL_REQUEST = "WatchPullRequest";
export const WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS =
  "Watch every open pull request this thread creates, contributes to (pushes, rebases, CI fixes or reruns, review fixes, PR edits, or merge coordination), or reviews with WatchPullRequest by default, unless the user asks not to. For a PR this thread creates or contributes to, watch checks_failed, checks_settled, merge_conflicts, review_submitted, new_comments, and state_changed so you wake on failures or feedback without waiting for a nudge. For a review without approval (COMMENT or REQUEST_CHANGES), always watch re_review_needed and state_changed; for APPROVE, watch only re_review_needed with archiveOnClose: true and archiveOnTimeout: true (skip PENDING drafts). Re-arm after each wake while open. Leave unrelated PRs you only read or cite unwatched unless asked; when blocked on another PR (such as an upstream fix), offer to watch it in Next. Set note to the wake action. Report a waiting recap when resuming work, or complete while monitoring. Archiving the thread cancels watches.";
export const WATCH_PULL_REQUEST_INSTRUCTIONS =
  'WatchPullRequest is one-shot per PR: after handling a wake on an open PR, re-arm WatchPullRequest until the PR merges or closes. Calling WatchPullRequest on a PR this thread already watches updates its events and note in place without resetting its baseline, so call it again after pushing commits, rebasing, or rerunning CI to keep checks_failed armed and the note current.\n\nArm WatchPullRequest automatically before ending a turn on any open PR this thread creates, contributes to (pushing commits, rebasing, fixing or rerunning CI, addressing review comments, editing the PR, or coordinating merge), or submits a review on; do not substitute shell sleep loops or manual "Check CI" / "Re-check PR" WorkstreamsRecap next buttons. When waiting on an external PR this thread only reads (such as an upstream main fix blocking a rebase), suggest watching it in WorkstreamsRecap next (for example, "Watch #123 for merge").\n\nWhen a watch wakes you on a PR this thread created or contributes to: inspect the matched events and current GitHub state. If the PR merged or closed, report completion and stop watching. If checks failed (checks_failed or checks_settled), pull failing logs, fix local causes you are authorized to fix, or report unrelated flakes and upstream blockers (re-arming for checks_settled or offering to watch the upstream fix PR). If reviews, comments, or merge conflicts arrived, triage or address them (using RequestReviewTriage for multiple review comments) and re-arm while open.\n\nWhen a watch wakes you on a PR this thread already reviewed: check what changed on GitHub (new commits, author replies to your review threads, whether your prior review is still active or was dismissed, and PR state). If the PR merged or closed, report completion and stop watching. Otherwise, react promptly: verify fixes against your earlier comments, answer author questions, resolve addressed review threads as needed, and open RequestPullRequestReviewApproval only when a new GitHub review is needed (such as approving after REQUEST_CHANGES or COMMENT, re-approving a dismissed approval, or posting new findings on new commits). Do not reopen a fresh review card when your prior APPROVED review still stands on GitHub and no new issues need posting. Re-arm while the PR is open (re_review_needed and state_changed for COMMENT or REQUEST_CHANGES; re_review_needed with archiveOnClose: true and archiveOnTimeout: true for APPROVE).\n\nUser messages do not cancel active watches; call cancel explicitly if the user asks to stop monitoring or switches the thread to unrelated work.';
export const watchParameters = z
  .object({
    action: z.enum(["watch", "list", "cancel"]).default("watch"),
    urls: z.array(z.string()).min(1).max(10).optional(),
    events: z.array(z.enum(PR_WATCH_EVENTS)).min(1).optional(),
    note: z.string().max(160).optional(),
    timeoutMinutes: z.number().int().min(5).max(10080).optional(),
    archiveOnTimeout: z
      .boolean()
      .optional()
      .describe(
        "Archive this thread if this watch expires without matching an event, once no active watch remains on the thread and every expiring watch has archiveOnTimeout set (default false).",
      ),
    archiveOnClose: z
      .boolean()
      .optional()
      .describe(
        "Archive this thread if this pull request merges or closes without firing a watched event (such as when state_changed is omitted), once no active watch remains on the thread (default false).",
      ),
    watchId: z.string().min(1).optional(),
  })
  .strict();

export function watchSummary({
  id,
  url,
  events,
  note,
  expiresAt,
  status,
  archiveOnTimeout,
  archiveOnClose,
}: PrWatch) {
  return {
    id,
    url,
    events,
    note,
    expiresAt,
    status,
    archiveOnTimeout,
    archiveOnClose,
  };
}

export function cancelThreadWatch(
  service: PrWatchService,
  threadId: string,
  id?: string,
) {
  if (!id) return service.cancelForThread(threadId);
  if (!service.list(threadId).some((watch) => watch.id === id)) return 0;
  return Number(service.cancel(id));
}

export function registerWatchPullRequest(
  bb: BbPluginApi,
  service: PrWatchService,
) {
  bb.agents.registerTool({
    name: WATCH_PULL_REQUEST,
    description:
      "Subscribe to GitHub events on open pull requests so Workstreams wakes this thread automatically (on CI failures, completed checks, reviews, comments, conflicts, or merge/close) without polling or waiting to be nudged. Use by default whenever this thread creates, contributes to, or submits a review on an open PR. Select events and up to ten open PR URLs (omit URLs for this thread’s linked open PRs), and include what to do next in note. Use list to inspect active watches or cancel with a watchId (omit watchId to cancel all on this thread). Watches expire after timeoutMinutes (default 10080, 7 days). Set archiveOnTimeout: true to archive the thread if its active watches expire without firing (only once every active watch has expired and none lacked archiveOnTimeout), and archiveOnClose: true to archive the thread if the PR merges or closes without firing a watched event and no active watch remains.",
    instructions: WATCH_PULL_REQUEST_INSTRUCTIONS,
    parameters: watchParameters,
    execute: async (input, ctx) => {
      if (input.action === "cancel")
        return JSON.stringify({
          cancelled: cancelThreadWatch(service, ctx.threadId, input.watchId),
        });
      if (input.action === "list")
        return JSON.stringify(service.list(ctx.threadId).map(watchSummary));
      if (!input.events?.length)
        throw new Error("Choose at least one event to watch.");
      const watches = await service.watch({
        threadId: ctx.threadId,
        urls: input.urls,
        events: input.events,
        note: input.note,
        timeoutMinutes: input.timeoutMinutes,
        archiveOnTimeout: input.archiveOnTimeout,
        archiveOnClose: input.archiveOnClose,
      });
      return JSON.stringify(watches.map(watchSummary));
    },
  });
}
