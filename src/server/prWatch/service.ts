import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  capturePrWatchBaseline,
  evaluatePrWatch,
  prWatchEventSchema,
  type PrWatch,
  type PrWatchEvent,
} from "../../domain/prWatch.ts";
import {
  isTerminalStatus,
  parsePullRequestUrl,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import type { PullRequestTracker } from "../pullRequests/tracker.ts";
import { SpendCapError } from "../spendGuard.ts";
import { threadTurnUsage, type UsageGate } from "../usage.ts";
import { type PrWatchStore, type PendingWake } from "./store.ts";

const MINUTE = 60_000;
const request = z.object({
  threadId: z.string().min(1),
  urls: z.array(z.string()).min(1).max(10).optional(),
  events: z.array(prWatchEventSchema).min(1),
  note: z.string().max(160).optional(),
  timeoutMinutes: z.number().int().min(5).max(10080).default(10080),
  archiveOnTimeout: z.boolean().default(false),
  archiveOnClose: z.boolean().default(false),
});

export type PrWatchArchiveEvent = {
  threadId: string;
  threadTitle: string | null;
  reason: "timeout" | "merged" | "closed";
  watches: readonly { id: string; url: string }[];
};

type Deps = {
  store: PrWatchStore;
  tracker: Pick<
    PullRequestTracker,
    "forThread" | "forUrl" | "get" | "track" | "refresh" | "reschedulePr"
  >;
  hostOf: (threadId: string) => Promise<string>;
  isThreadActive?: (threadId: string) => boolean;
  hasPendingInteraction?: (threadId: string) => boolean;
  onThreadArchived?: (event: PrWatchArchiveEvent) => void;
  bb: Pick<BbPluginApi, "sdk" | "pluginId">;
  usage: UsageGate;
  now: () => number;
  /** Called when a PR watch successfully delivers a wake message to a thread. */
  onWake?: (threadId: string, summary: string, at: number) => void;
  changed: () => void;
  log: (message: string) => void;
};
export class PrWatchService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly deliveries = new Set<Promise<void>>();
  private readonly archiving = new Set<string>();
  private readonly creating = new Map<string, Set<AbortController>>();
  constructor(private readonly deps: Deps) {}
  async watch(input: {
    threadId: string;
    urls?: string[];
    events: PrWatchEvent[];
    note?: string;
    timeoutMinutes?: number;
    archiveOnTimeout?: boolean;
    archiveOnClose?: boolean;
  }): Promise<PrWatch[]> {
    const {
      threadId,
      urls,
      events,
      note,
      timeoutMinutes,
      archiveOnTimeout,
      archiveOnClose,
    } = request.parse(input);
    const { tracker, store, now } = this.deps;
    const targets = new Map(
      (
        urls ??
        tracker
          .forThread(threadId)
          .filter((pr) => !isTerminalStatus(pr.status))
          .map((pr) => pr.url)
      ).map((url) => {
        const parsed = parsePullRequestUrl(url);
        if (!parsed.ok) throw new Error(parsed.message);
        return [parsed.target.url, parsed.target] as const;
      }),
    );
    if (!targets.size)
      throw new Error(
        "This thread has no linked open pull requests. Pass a pull request URL.",
      );
    const controller = new AbortController();
    const creating = this.creating.get(threadId) ?? new Set<AbortController>();
    this.creating.set(threadId, creating);
    creating.add(controller);
    const check = () => {
      if (this.deps.isThreadActive?.(threadId) === false)
        throw new Error("Unarchive the thread before watching a pull request.");
      if (this.disposed || controller.signal.aborted)
        throw new Error("Pull request watch creation was cancelled.");
    };
    try {
      let hostId: string | undefined;
      const ids: string[] = [];
      for (const target of targets.values()) {
        check();
        let pr = tracker.forUrl(target.url);
        if (!pr?.links.some((link) => link.threadId === threadId)) {
          hostId ??= await this.deps.hostOf(threadId);
          check();
          pr = (
            await tracker.track({
              threadId,
              hostId,
              target,
              allowCachedFallback: false,
            })
          ).item;
        } else if (pr.status !== "merged") {
          pr = await tracker.refresh(pr.id);
        }
        if (!pr || pr.error)
          throw new Error(
            pr?.error ?? "The pull request is no longer tracked.",
          );
        ids.push(pr.id);
      }
      check();
      // Capture all baselines after the last asynchronous read, not before another PR's lookup.
      const prs = ids.map((id) => {
        const pr = tracker.get(id);
        if (
          !pr ||
          pr.error ||
          !pr.links.some((link) => link.threadId === threadId)
        )
          throw new Error(
            pr?.error ?? "The pull request is no longer linked to this thread.",
          );
        if (isTerminalStatus(pr.status))
          throw new Error(`${pr.url} is already ${pr.status}.`);
        return pr;
      });
      const createdAt = now();
      const options = {
        events: [...new Set(events)],
        note: note ?? null,
        expiresAt: createdAt + timeoutMinutes * MINUTE,
        archiveOnTimeout,
        archiveOnClose,
      };
      // One watch per thread and pull request (a unique index holds it): a
      // re-arm changes the existing watch rather than adding a second that
      // would wake the thread again for the same change. A watch already
      // holding a matched wake keeps it.
      const rows = prs.map((pr) => {
        const kept = store.activeFor(threadId, pr.id);
        if (kept?.matched) return kept.watch;
        if (kept && store.rearm(kept.watch.id, options))
          return { ...kept.watch, ...options };
        return store.create({
          threadId,
          prId: pr.id,
          url: pr.url,
          baseline: capturePrWatchBaseline(pr),
          ...options,
          createdAt,
        });
      });
      for (const pr of prs) tracker.reschedulePr(pr.id);
      this.changed();
      return rows;
    } finally {
      creating.delete(controller);
      if (!creating.size) this.creating.delete(threadId);
    }
  }
  list(threadId: string) {
    this.expire();
    return this.deps.store.activeSummaries(threadId);
  }
  cancel(id: string) {
    const changed = this.deps.store.cancel(id);
    if (changed) this.changed();
    return changed;
  }
  cancelForThread(threadId: string) {
    for (const c of this.creating.get(threadId) ?? []) c.abort();
    const changed = this.deps.store.cancelForThread(threadId);
    if (changed) this.changed();
    return changed;
  }
  /**
   * The user's own message reached the thread: supersede wakes already queued
   * ahead of it, while keeping active unmatched watches running until they
   * match, expire, or are cancelled explicitly.
   */
  onUserMessage(threadId: string) {
    return this.deps.store.supersedeWakes(threadId, this.deps.now());
  }
  /** Whether a wake BB is about to hand to the agent is still wanted. */
  wakeWanted(watchId: string, threadId: string, wakeSeq?: number | null) {
    return this.deps.store.wakeWanted(watchId, threadId, wakeSeq);
  }
  pollOverrideMs(pr: TrackedPullRequest) {
    return !isTerminalStatus(pr.status) &&
      this.deps.store.isWatched(pr.id, this.deps.now())
      ? MINUTE
      : null;
  }
  async checkNow(id: string) {
    this.expire();
    const w = this.deps.store.get(id);
    if (!this.disposed && w?.status === "active") {
      const pr = await this.deps.tracker.refresh(w.prId);
      if (!pr) this.cancel(id);
      else if (pr.error) throw new Error(pr.error);
    }
    return this.deps.store.get(id);
  }
  async onSnapshot(pr: TrackedPullRequest) {
    if (this.disposed || pr.error) return;
    this.expire();
    const { store } = this.deps;
    const sends: Promise<void>[] = [];
    for (const w of store.listUnmatchedForPr(pr.id)) {
      if (pr.lastSuccessAt < w.baseline.capturedAt) continue;
      const result = evaluatePrWatch(w, pr);
      if (result.matched) {
        const wake: PendingWake = {
          wakeId: randomUUID(),
          summary: result.summary,
          wakeMessage: result.wakeMessage,
          baseline: capturePrWatchBaseline(pr, w.baseline),
          terminal: isTerminalStatus(pr.status),
        };
        if (store.remember(w.id, wake))
          sends.push(this.send(w.id, w.threadId, wake));
      } else if (isTerminalStatus(pr.status)) {
        const cancelled = this.cancel(w.id);
        if (
          cancelled &&
          w.archiveOnClose &&
          !store.hasActiveForThread(w.threadId)
        ) {
          const reason = pr.status === "merged" ? "merged" : "closed";
          sends.push(
            this.archiveOnEnd(w.threadId, reason, [{ id: w.id, url: w.url }]),
          );
        }
      } else store.advance(w.id, capturePrWatchBaseline(pr, w.baseline));
    }
    await Promise.all(sends);
  }
  private send(id: string, threadId: string, wake: PendingWake): Promise<void> {
    const delivery = this.deliver(id, threadId, wake).finally(() =>
      this.deliveries.delete(delivery),
    );
    this.deliveries.add(delivery);
    return delivery;
  }
  private async deliver(id: string, threadId: string, wake: PendingWake) {
    const { usage, store, bb, now, log } = this.deps;
    try {
      usage.admit("pr-watch");
    } catch (e) {
      if (e instanceof SpendCapError) {
        if (store.markDeferred(id)) this.changed();
      } else log(`Could not admit pull request watch ${id}: ${String(e)}`);
      return;
    }
    const at = now();
    const seq = store.claimWake(id, {
      wakeId: wake.wakeId,
      summary: wake.summary,
      baseline: wake.baseline,
      terminal: Boolean(wake.terminal),
      now: at,
    });
    if (seq === null) return;
    this.changed();
    let status: "ok" | "failed" = "failed";
    try {
      await bb.sdk.threads.send({
        threadId,
        mode: "queue-if-active",
        pluginSubmission: {
          pluginId: bb.pluginId,
          data: { prWatchId: id, prWatchWake: seq },
        },
        input: [
          {
            type: "text",
            mentions: [],
            visibility: "agent-only",
            text: `[Workstreams PR watch ${id} #${seq}]\n${wake.wakeMessage}`,
          },
        ],
      });
      status = "ok";
      this.deps.onWake?.(threadId, wake.summary, at);
    } catch (e) {
      store.markFailed(id, seq);
      log(`Sending pull request watch ${id} failed: ${String(e)}`);
    } finally {
      usage.record(
        threadTurnUsage({
          at,
          source: "pr-watch",
          threadId,
          status,
          durationMs: now() - at,
        }),
      );
      if (status === "failed" && !this.disposed) this.changed();
    }
  }
  async sendDeferred() {
    if (this.disposed) return;
    this.expire();
    await Promise.all(
      this.deps.store.pending().map((w) => this.send(w.id, w.threadId, w.wake)),
    );
  }
  async start() {
    if (this.disposed) return;
    this.expire();
    const { store, tracker, now } = this.deps;
    store.pruneOld(now() - 30 * 1440 * MINUTE);
    const snapshots = new Map<string, TrackedPullRequest>();
    for (const w of store.listActive()) {
      const pr = snapshots.get(w.prId) ?? tracker.get(w.prId);
      if (!pr?.links.some((link) => link.threadId === w.threadId))
        this.cancel(w.id);
      else snapshots.set(pr.id, pr);
    }
    const sends = [this.sendDeferred()];
    for (const pr of snapshots.values()) {
      sends.push(this.onSnapshot(pr));
      tracker.reschedulePr(pr.id);
    }
    this.scheduleExpiry();
    await Promise.all(sends);
  }
  private expire() {
    const { expired, archiveThreads } = this.deps.store.expireDue(
      this.deps.now(),
    );
    if (!expired) return;
    this.changed();
    for (const { threadId, watches } of archiveThreads) {
      void this.archiveOnEnd(threadId, "timeout", watches);
    }
  }
  private archiveOnEnd(
    threadId: string,
    reason: "timeout" | "merged" | "closed",
    watches: readonly { id: string; url: string }[],
  ): Promise<void> {
    if (this.archiving.has(threadId)) return Promise.resolve();
    this.archiving.add(threadId);
    const task = this.archiveThreadIfIdle(threadId, reason, watches).finally(
      () => {
        this.archiving.delete(threadId);
        this.deliveries.delete(task);
      },
    );
    this.deliveries.add(task);
    return task;
  }
  private async archiveThreadIfIdle(
    threadId: string,
    reason: "timeout" | "merged" | "closed",
    watches: readonly { id: string; url: string }[],
  ): Promise<void> {
    const { bb, store, log } = this.deps;
    if (this.disposed) return;
    if (this.deps.isThreadActive?.(threadId) === false) return;
    if (this.deps.hasPendingInteraction?.(threadId)) return;
    if (this.creating.has(threadId)) return;
    if (store.hasActiveForThread(threadId)) return;

    let threadTitle: string | null = null;
    // Re-check BB's live thread state so an ending watch never archives a
    // thread mid-turn, with queued work, or with active background agents.
    if (typeof bb.sdk.threads.get === "function") {
      let thread: Awaited<ReturnType<typeof bb.sdk.threads.get>>;
      try {
        thread = await bb.sdk.threads.get({ threadId });
      } catch (error) {
        log(
          `Could not check thread ${threadId} before pull request watch ${reason} archive: ${String(error)}`,
        );
        return;
      }
      if (
        thread.archivedAt !== null ||
        thread.status !== "idle" ||
        thread.runtime.displayStatus !== "idle" ||
        thread.queuedMessageCount > 0 ||
        thread.activeBackgroundAgentCount > 0
      ) {
        return;
      }
      threadTitle = thread.title ?? thread.titleFallback ?? null;
    }

    if (
      this.disposed ||
      this.deps.isThreadActive?.(threadId) === false ||
      this.deps.hasPendingInteraction?.(threadId) ||
      this.creating.has(threadId) ||
      store.hasActiveForThread(threadId)
    ) {
      return;
    }

    try {
      await bb.sdk.threads.archive({ threadId });
    } catch (error) {
      log(
        `Archiving thread ${threadId} after pull request watch ${reason} failed: ${String(error)}`,
      );
      return;
    }
    this.deps.onThreadArchived?.({
      threadId,
      threadTitle,
      reason,
      watches,
    });
  }
  private changed() {
    this.scheduleExpiry();
    this.deps.changed();
  }
  private scheduleExpiry() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.disposed) return;
    const at = this.deps.store.nextExpiry();
    if (at === null) return;
    this.timer = setTimeout(
      () => {
        this.expire();
        this.scheduleExpiry();
      },
      Math.min(2 ** 31 - 1, Math.max(0, at - this.deps.now())),
    );
    this.timer.unref?.();
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Keep the ledger open until every admitted send has reported its usage.
    await Promise.allSettled(this.deliveries);
  }
  debugSnapshot(recentLimit = 50) {
    this.expire();
    const watches = this.deps.store.debugList(recentLimit);
    return {
      nextExpiryAt: this.deps.store.nextExpiry(),
      deliveringCount: this.deliveries.size,
      deferredCount: watches.filter(
        (w) => w.status === "active" && w.waitingForSpendCap,
      ).length,
      watches,
    };
  }
}
