import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PR_WATCH_EVENTS, type PrWatch } from "../../domain/prWatch.ts";
import type { PrWatchService } from "./service.ts";

export const WATCH_PULL_REQUEST = "WatchPullRequest";
export const WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS =
  "By default, arm WatchPullRequest on every open PR this thread creates, contributes to (pushes, rebases, CI fixes/reruns, review fixes, PR edits, merge coordination), or reviews, unless the user asks not to. Created/contributed PRs: watch checks_failed, checks_settled, merge_conflicts, review_submitted, new_comments, state_changed. Reviews without approval (COMMENT, REQUEST_CHANGES): always watch re_review_needed, state_changed; APPROVE: re_review_needed only with archiveOnClose: true, archiveOnTimeout: true (skip PENDING). Leave unrelated PRs unwatched unless asked; offer to watch blocking external PRs in Next.";
export const WATCH_PULL_REQUEST_INSTRUCTIONS =
  'WatchPullRequest is one-shot per PR: re-arm it after each wake while the PR is open. Calling it on a PR this thread already watches updates events and note in place without resetting the baseline, so call it again after pushing, rebasing, or rerunning CI to keep checks_failed armed and note current. Set note to the wake action; report a waiting recap when resuming work, or complete while monitoring. Archiving the thread cancels its watches; user messages do not (call cancel explicitly when stopping).\n\nSkip shell sleep loops and manual "Check CI" / "Re-check PR" WorkstreamsRecap next buttons: arm WatchPullRequest on PRs this thread works on or reviews, and suggest watching blocking external PRs in Next (for example, "Watch #123 for merge").\n\nOn wake for a PR this thread created or contributes to: inspect matched events and GitHub state. Stop watching if merged or closed. On check failures (checks_failed or checks_settled), inspect failing logs, fix authorized local causes, or report flakes and upstream blockers (re-arming for checks_settled or offering to watch the fix PR). On reviews, comments, or conflicts, triage or address them (use RequestReviewTriage for any incoming PR review comment or thread, including post-fix reply-and-resolve approval on a single thread) and re-arm while open.\n\nOn wake for a reviewed PR: inspect new commits, author replies, review status (active vs dismissed), and PR state. Stop watching if merged or closed. Otherwise verify fixes, answer questions, resolve addressed threads, and open RequestPullRequestReviewApproval only when a new GitHub review is needed (approving after COMMENT or REQUEST_CHANGES, re-approving a dismissed approval, or posting new findings). Do not reopen a fresh review card when an existing APPROVED review stands with no new issues. Re-arm while open.';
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

export type WatchSummaryInput = Pick<
  PrWatch,
  | "id"
  | "url"
  | "events"
  | "note"
  | "expiresAt"
  | "status"
  | "archiveOnTimeout"
  | "archiveOnClose"
>;

export function watchSummary({
  id,
  url,
  events,
  note,
  expiresAt,
  status,
  archiveOnTimeout,
  archiveOnClose,
}: WatchSummaryInput) {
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
      "Subscribe to GitHub PR events so Workstreams wakes this thread automatically (CI failures, completed checks, reviews, comments, conflicts, merge/close) without polling. Select events and up to 10 open PR URLs (omit urls for linked open PRs), with the wake action in note. Use list to inspect active watches or cancel with optional watchId. Default timeoutMinutes is 10080 (7 days).",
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
