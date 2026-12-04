import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PR_WATCH_EVENTS, type PrWatch } from "../../domain/prWatch.ts";
import type { PrWatchService } from "./service.ts";

export const WATCH_PULL_REQUEST = "WatchPullRequest";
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
      "Wake this thread once per pull request when a watched event occurs. When you own follow-up work, select events and up to ten open PR URLs (omit URLs for this thread’s linked open PRs). After requesting changes, watch re_review_needed for commits, a new review request, or a reply. For CI, watch checks_settled and merge_conflicts. Include what to do next in note, then report a waiting recap. Workstreams monitors GitHub without waking you to poll. Use list to inspect active watches or cancel with a watchId (omit it to cancel all on this thread). Watches expire after timeoutMinutes (default 1440).",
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
