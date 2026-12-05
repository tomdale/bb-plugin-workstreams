import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PR_WATCH_EVENTS, type PrWatch } from "../../domain/prWatch.ts";
import type { PrWatchService } from "./service.ts";

export const WATCH_PULL_REQUEST = "WatchPullRequest";
export const WATCH_PULL_REQUEST_INSTRUCTIONS =
  "Watch every open pull request this thread opens or submits a review on by default with WatchPullRequest, unless the user asks not to. For a PR this thread opened, watch checks_settled, merge_conflicts, review_submitted, new_comments, and state_changed. For a PR this thread reviewed (after submitting APPROVE, COMMENT, or REQUEST_CHANGES), watch re_review_needed and state_changed; skip PENDING drafts. This default applies only to PRs this thread opens or reviews: leave PRs this thread only reads, inspects, references, or interacts with unwatched unless the user asks to watch them, so threads do not wake on unrelated PR activity. Set note to the action to take on wake. Report a waiting recap when this thread will resume work on the PR (such as fixing CI, resolving conflicts, or re-reviewing after requesting changes); report complete when the requested task is finished (such as an approval) and the watch monitors for later updates. Archiving the thread cancels its watches and stops polling PRs no other active thread links.";
export const watchParameters = z
  .object({
    action: z.enum(["watch", "list", "cancel"]).default("watch"),
    urls: z.array(z.string()).min(1).max(10).optional(),
    events: z.array(z.enum(PR_WATCH_EVENTS)).min(1).optional(),
    note: z.string().max(160).optional(),
    timeoutMinutes: z.number().int().min(5).max(10080).optional(),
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
}: PrWatch) {
  return { id, url, events, note, expiresAt, status };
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
      "Wake this thread once per pull request when a watched event occurs. Watch every open PR this thread creates or submits a review on by default, and watch PRs it only reads or references only when the user asks. Select events and up to ten open PR URLs (omit URLs for this thread’s linked open PRs). Include what to do next in note. Workstreams monitors GitHub without waking you to poll. Use list to inspect active watches or cancel with a watchId (omit it to cancel all on this thread). Watches expire after timeoutMinutes (default 1440).",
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
      });
      return JSON.stringify(watches.map(watchSummary));
    },
  });
}
