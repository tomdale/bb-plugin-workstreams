import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PR_WATCH_EVENTS, type PrWatch } from "../../domain/prWatch.ts";
import type { PrWatchService } from "./service.ts";

export const WATCH_PULL_REQUEST = "WatchPullRequest";
export const WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS =
  "Watch every open pull request this thread opens or submits a review on by default with WatchPullRequest, unless the user asks not to. For a PR this thread opened, watch checks_settled, merge_conflicts, review_submitted, new_comments, and state_changed. For a PR this thread reviewed with COMMENT or REQUEST_CHANGES, watch re_review_needed and state_changed; for APPROVE, watch only re_review_needed with archiveOnClose: true and archiveOnTimeout: true so merging, closing, or a 7-day timeout archives the thread instead of waking it (skip PENDING drafts), and re-arm after each wake or check-in while the PR stays open. Leave PRs this thread only reads, inspects, or references unwatched unless the user asks, so threads do not wake on unrelated PR activity. Set note to the action to take on wake. Report a waiting recap when this thread will resume work, or complete when monitoring for later updates. Archiving the thread cancels its watches and stops polling unlinked PRs.";
export const WATCH_PULL_REQUEST_INSTRUCTIONS =
  "Each WatchPullRequest wakes this thread once; after handling a wake on an open PR, re-arm WatchPullRequest if you should keep monitoring it until it merges or closes. When a watch wakes you on a PR this thread already reviewed: check what changed on GitHub (new commits, author replies to your review threads, whether your prior review is still active or was dismissed, and PR state). If the PR merged or closed, report completion and stop watching. Otherwise, verify fixes against your earlier comments, respond to author questions or resolve addressed review threads as needed, and open RequestPullRequestReviewApproval only when a new GitHub review is needed (such as approving after REQUEST_CHANGES or COMMENT, re-approving a dismissed approval, or posting new findings on new commits). Do not reopen a fresh review card when your prior APPROVED review still stands on GitHub and no new issues need posting. User messages do not cancel active watches; call cancel explicitly if the user asks to stop monitoring or switches the thread to unrelated work.";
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
      "Wake this thread once per pull request when a watched event occurs. Select events and up to ten open PR URLs (omit URLs for this thread’s linked open PRs). Include what to do next in note. Workstreams monitors GitHub without waking you to poll. Use list to inspect active watches or cancel with a watchId (omit it to cancel all on this thread). Watches expire after timeoutMinutes (default 10080, 7 days). Set archiveOnTimeout: true to archive the thread if its active watches expire without firing (only once every active watch has expired and none lacked archiveOnTimeout), and archiveOnClose: true to archive the thread if the PR merges or closes without firing a watched event and no active watch remains.",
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
