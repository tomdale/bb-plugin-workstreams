import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  makeMessageDispatchHookContext,
  makeQueueEntry,
} from "@get-bb/plugin-sdk/testing";
import {
  trackedPullRequestSchema,
  type TrackedPullRequest,
} from "../../src/domain/pullRequests.ts";
import type { PrWatchEvent } from "../../src/domain/prWatch.ts";
import {
  PrWatchService,
  type PrWatchArchiveEvent,
} from "../../src/server/prWatch/service.ts";
import { prWatchWakeId } from "../../src/server/internalDispatch.ts";
import { PrWatchStore } from "../../src/server/prWatch/store.ts";
import { createInitializedTestPluginHost } from "./test-host.ts";
import { fakeUsageGate } from "./fake-usage-gate.ts";

const threadId = "shelves",
  url = "https://github.com/acme/shelves/pull/7";
const snapshot = (
  changes: Partial<TrackedPullRequest> = {},
): TrackedPullRequest =>
  trackedPullRequestSchema.parse({
    id: "labels",
    url,
    hostname: "github.com",
    repository: "acme/shelves",
    number: 7,
    title: "Add shelf labels",
    body: "",
    hostId: "local",
    status: "waiting",
    reason: "Review needed",
    checks: [],
    headRefName: "labels",
    baseRefName: "main",
    headRefOid: "aa11",
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    lastSuccessAt: Date.now(),
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    links: [
      { threadId, source: "explicit", role: null, position: 0, createdAt: 1 },
    ],
    ...changes,
  });
let host: Awaited<ReturnType<typeof createInitializedTestPluginHost>>;
const services: PrWatchService[] = [];
const send = vi.fn(async (_args: unknown) => ({}));
const archive = vi.fn(async (_args: { threadId: string }) => ({}));
let liveThread = {
  id: threadId,
  title: "Shelf labels review" as string | null,
  archivedAt: null as number | null,
  status: "idle" as string,
  runtime: { displayStatus: "idle" as string },
  queuedMessageCount: 0,
  activeBackgroundAgentCount: 0,
};
const getThread = vi.fn(async (_args: { threadId: string }) => liveThread);
beforeEach(async () => {
  vi.useFakeTimers({
    now: 1000,
    toFake: ["Date", "setTimeout", "clearTimeout"],
  });
  send.mockClear();
  archive.mockClear();
  getThread.mockClear();
  liveThread = {
    id: threadId,
    title: "Shelf labels review",
    archivedAt: null,
    status: "idle",
    runtime: { displayStatus: "idle" },
    queuedMessageCount: 0,
    activeBackgroundAgentCount: 0,
  };
  host = await createInitializedTestPluginHost({
    pluginId: "workstreams",
    sdk: { threads: { send, archive, get: getThread } },
  });
});
afterEach(async () => {
  for (const s of services.splice(0)) s.dispose();
  vi.useRealTimers();
  await host.harness.lifecycle.dispose();
});
function world(options?: {
  hasPendingInteraction?: (id: string) => boolean;
  onThreadArchived?: (event: PrWatchArchiveEvent) => void;
  extraPrs?: TrackedPullRequest[];
}) {
  const prs = new Map<string, TrackedPullRequest>();
  const primary = snapshot();
  prs.set(primary.id, primary);
  for (const extra of options?.extraPrs ?? []) prs.set(extra.id, extra);
  const usage = fakeUsageGate(),
    log = vi.fn(),
    changed = vi.fn(),
    archivedEvents: PrWatchArchiveEvent[] = [];
  const tracker = {
    forThread: () => [...prs.values()],
    forUrl: (targetUrl: string) =>
      [...prs.values()].find((item) => item.url === targetUrl) ?? null,
    get: (id: string) => prs.get(id) ?? null,
    track: vi.fn(async ({ target }: { target: { url: string } }) => ({
      item:
        [...prs.values()].find((item) => item.url === target.url) ??
        prs.get(primary.id)!,
      outcome: "tracked" as const,
      readError: null,
    })),
    refresh: vi.fn(async (id: string) => prs.get(id) ?? null),
    reschedulePr: vi.fn(),
  };
  const make = () => {
    const store = new PrWatchStore(host.bb.storage.database());
    const service = new PrWatchService({
      store,
      bb: host.bb,
      hostOf: async () => "local",
      hasPendingInteraction: options?.hasPendingInteraction,
      onThreadArchived: (event) => {
        archivedEvents.push(event);
        options?.onThreadArchived?.(event);
      },
      tracker,
      usage,
      now: Date.now,
      log,
      changed,
    });
    services.push(service);
    return { service, store };
  };
  const { service, store } = make();
  return {
    service,
    store,
    usage,
    tracker,
    log,
    changed,
    archivedEvents,
    make,
    watch: async (
      events: PrWatchEvent[] = ["new_commits"],
      opts?: {
        urls?: string[];
        timeoutMinutes?: number;
        archiveOnTimeout?: boolean;
        archiveOnClose?: boolean;
      },
    ) =>
      (
        await service.watch({
          threadId,
          events,
          timeoutMinutes: opts?.timeoutMinutes ?? 5,
          urls: opts?.urls,
          archiveOnTimeout: opts?.archiveOnTimeout,
          archiveOnClose: opts?.archiveOnClose,
        })
      )[0]!,
    update: (changes: Partial<TrackedPullRequest>, id = primary.id) => {
      const next = snapshot({
        ...prs.get(id)!,
        ...changes,
        lastSuccessAt: Date.now(),
      });
      prs.set(id, next);
      return next;
    },
    pr: (id = primary.id) => prs.get(id)!,
  };
}

describe("pull request watch lifecycle", () => {
  it("tightens polling only for an open watched PR and establishes a fresh baseline", async () => {
    const w = world();
    expect(w.service.pollOverrideMs(w.pr())).toBeNull();
    vi.setSystemTime(1001);
    const watch = await w.watch();
    expect(w.tracker.refresh).toHaveBeenCalledWith("labels");
    expect(w.tracker.reschedulePr).toHaveBeenCalledWith("labels");
    expect(w.service.pollOverrideMs(w.pr())).toBe(60_000);
    await w.service.onSnapshot(w.pr());
    expect(send).not.toHaveBeenCalled();
    expect(w.service.cancel(watch.id)).toBe(true);
    expect(w.service.pollOverrideMs(w.pr())).toBeNull();
  });
  it("persists an unmatched running check and catches it settling while stopped", async () => {
    const w = world();
    const watch = await w.watch(["checks_settled"]);
    const check = {
      id: "test",
      name: "test",
      state: "running" as const,
      url: null,
      startedAt: null,
      completedAt: null,
    };
    vi.setSystemTime(2000);
    await w.service.onSnapshot(w.update({ checks: [check] }));
    expect(w.store.get(watch.id)?.baseline.runningChecksCount).toBe(1);
    w.service.dispose();
    vi.setSystemTime(3000);
    w.update({ checks: [{ ...check, state: "passed" }] });
    const restarted = w.make();
    await restarted.service.start();
    expect(send).toHaveBeenCalledOnce();
    expect(restarted.store.get(watch.id)).toMatchObject({
      status: "active",
      triggeredAt: 3000,
    });
    expect(w.usage.rows).toMatchObject([
      { source: "pr-watch", status: "ok", cost: null, threadId },
    ]);
  });
  it("stays active across multiple open-PR wakes and ends when the PR merges", async () => {
    const w = world();
    const watch = await w.watch([
      "checks_failed",
      "checks_settled",
      "new_comments",
      "state_changed",
    ]);
    const failing = {
      id: "ci",
      name: "CI",
      state: "failed" as const,
      url: "https://ci.example.test/1",
      startedAt: null,
      completedAt: "2026-01-01T00:01Z",
    };
    vi.setSystemTime(2000);
    await w.service.onSnapshot(w.update({ checks: [failing] }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(w.store.get(watch.id)).toMatchObject({
      status: "active",
      triggeredAt: 2000,
    });
    // Pushing a new commit with running checks advances baseline without waking.
    vi.setSystemTime(3000);
    await w.service.onSnapshot(
      w.update({
        headRefOid: "bb22",
        checks: [{ ...failing, state: "running", completedAt: null }],
      }),
    );
    expect(send).toHaveBeenCalledTimes(1);
    // Checks settling on the new commit fires a second wake on the same watch.
    vi.setSystemTime(4000);
    await w.service.onSnapshot(
      w.update({
        checks: [
          { ...failing, state: "passed", completedAt: "2026-01-01T00:02Z" },
        ],
      }),
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(send.mock.calls[1])).toContain("checks_settled");
    expect(w.store.get(watch.id)).toMatchObject({
      status: "active",
      triggeredAt: 4000,
    });
    // Bot comments still wake new_comments on the same persistent watch.
    vi.setSystemTime(5000);
    await w.service.onSnapshot(
      w.update({
        comments: [
          {
            id: "c-bot",
            author: "vercel",
            authorIsBot: true,
            createdAt: null,
            updatedAt: null,
            body: "Preview ready",
          },
        ],
        commentsTotal: 1,
      }),
    );
    expect(send).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(send.mock.calls[2])).toContain("Preview ready");
    expect(w.store.get(watch.id)?.status).toBe("active");
    // Terminal state_changed delivers a final wake and retires the watch.
    vi.setSystemTime(6000);
    await w.service.onSnapshot(w.update({ status: "merged" }));
    expect(send).toHaveBeenCalledTimes(4);
    expect(w.store.get(watch.id)).toMatchObject({
      status: "triggered",
      triggeredAt: 6000,
    });
    expect(w.service.pollOverrideMs(w.pr())).toBeNull();
  });
  it("supersedes earlier wakes on a user message without blocking later wakes from the same watch", async () => {
    const w = world();
    const watch = await w.watch(["new_commits"]);
    vi.setSystemTime(2000);
    await w.service.onSnapshot(w.update({ headRefOid: "bb22" }));
    expect(w.service.wakeWanted(watch.id, threadId, 1)).toBe(true);
    vi.setSystemTime(3000);
    w.service.onUserMessage(threadId);
    expect(w.service.wakeWanted(watch.id, threadId, 1)).toBe(false);
    expect(w.store.get(watch.id)?.status).toBe("active");
    vi.setSystemTime(4000);
    await w.service.onSnapshot(w.update({ headRefOid: "cc33" }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(w.service.wakeWanted(watch.id, threadId, 1)).toBe(false);
    expect(w.service.wakeWanted(watch.id, threadId, 2)).toBe(true);
    // Cancelling the active watch also rejects its queued wake.
    expect(w.service.cancel(watch.id)).toBe(true);
    expect(w.service.wakeWanted(watch.id, threadId, 2)).toBe(false);
  });
  it("keeps the original capped match through a transient reversal and restart", async () => {
    const w = world();
    const watch = await w.watch();
    w.usage.refusing = true;
    await w.service.onSnapshot(w.update({ headRefOid: "bb22" }));
    await w.service.onSnapshot(w.update({ headRefOid: "aa11" }));
    expect(w.store.get(watch.id)).toMatchObject({
      status: "active",
      triggeredAt: null,
    });
    expect(w.usage.rows).toEqual([]);
    w.service.dispose();
    const { service } = w.make();
    await service.start();
    expect(send).not.toHaveBeenCalled();
    w.usage.refusing = false;
    await Promise.all([service.sendDeferred(), service.sendDeferred()]);
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls[0])).toContain("bb22");
    expect(w.usage.admitted).toEqual(["pr-watch"]);
    expect(w.store.pending()).toEqual([]);
  });
  it("claims once before SDK dispatch, even with overlapping snapshot, lift, and manual check", async () => {
    const w = world();
    const watch = await w.watch();
    let finish!: () => void;
    send.mockImplementationOnce(async () => {
      expect(w.usage.admitted).toEqual(["pr-watch"]);
      expect(w.store.get(watch.id)).toMatchObject({
        status: "active",
        triggeredAt: 1000,
      });
      expect(w.store.get(watch.id)?.baseline.headRefOid).toBe("bb22");
      await new Promise<void>((resolve) => (finish = resolve));
      return {};
    });
    const pr = w.update({ headRefOid: "bb22" });
    const flight = w.service.onSnapshot(pr);
    await Promise.all([
      w.service.onSnapshot(pr),
      w.service.sendDeferred(),
      w.service.checkNow(watch.id),
    ]);
    expect(send).toHaveBeenCalledOnce();
    expect(w.usage.rows).toEqual([]);
    let disposed = false;
    const shutdown = w.service.dispose().then(() => {
      disposed = true;
    });
    await Promise.resolve();
    expect(disposed).toBe(false);
    finish();
    await Promise.all([flight, shutdown]);
    expect(
      w.store.claimWake(watch.id, {
        wakeId: "stale-wake",
        summary: "again",
        terminal: false,
        now: Date.now(),
      }),
    ).toBeNull();
    expect(w.usage.rows).toHaveLength(1);
  });
  it("records a rejected SDK attempt without replaying an uncertain delivery", async () => {
    const w = world();
    const watch = await w.watch();
    send.mockRejectedValueOnce(new Error("delivery unknown"));
    w.update({ headRefOid: "bb22" });
    w.tracker.refresh.mockImplementationOnce(async () => {
      await w.service.onSnapshot(w.pr());
      return w.pr();
    });
    expect(await w.service.checkNow(watch.id)).toMatchObject({
      status: "failed",
    });
    await w.service.start();
    expect(send).toHaveBeenCalledOnce();
    expect(w.usage.rows).toMatchObject([
      { source: "pr-watch", status: "failed", cost: null },
    ]);
    expect(w.log).toHaveBeenCalled();
  });
  it.each(["cancel", "expire"] as const)(
    "does not dispatch after %s",
    async (end) => {
      const w = world();
      const watch = await w.watch();
      w.usage.refusing = true;
      if (end === "expire") await vi.advanceTimersByTimeAsync(5 * 60_000);
      else {
        await w.service.onSnapshot(w.update({ headRefOid: "bb22" }));
        expect(w.service.cancelForThread(threadId)).toBe(1);
      }
      expect(w.store.get(watch.id)?.status).toBe(
        end === "expire" ? "expired" : "cancelled",
      );
      w.usage.refusing = false;
      await w.service.sendDeferred();
      expect(w.store.pending()).toEqual([]);
      expect(send).not.toHaveBeenCalled();
      expect(w.usage.rows).toEqual([]);
    },
  );
  it("cancels an in-flight subscription if cancellation or archive supersedes it", async () => {
    const w = world();
    w.update({ error: "stale" });
    let resume!: (value: TrackedPullRequest) => void;
    w.tracker.refresh.mockReturnValueOnce(
      new Promise((resolve) => (resume = resolve)),
    );
    const watch = w.watch();
    w.service.cancelForThread(threadId);
    resume(w.update({ error: null }));
    await expect(watch).rejects.toThrow(/cancelled/);
    expect(w.service.list(threadId)).toEqual([]);
  });
  it("rejects an ended PR and retires an active watch when it can never match", async () => {
    const w = world();
    const watch = await w.watch();
    await w.service.onSnapshot(w.update({ status: "merged" }));
    expect(w.store.get(watch.id)?.status).toBe("cancelled");
    w.tracker.refresh.mockClear();
    await expect(
      w.service.watch({ threadId, urls: [url], events: ["state_changed"] }),
    ).rejects.toThrow("already merged");
    expect(w.tracker.refresh).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("silently cancels an APPROVE re_review_needed watch when the PR merges with a new head", async () => {
    const w = world();
    const watch = await w.watch(["re_review_needed"]);
    await w.service.onSnapshot(
      w.update({ status: "merged", headRefOid: "final-merge-head" }),
    );
    expect(w.store.get(watch.id)?.status).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
  });
  it("distinguishes a drained private watch wake from a fresh user message", () => {
    const marker =
      "[Workstreams PR watch watch_ab-cd]\nPR watch: checks_passed";
    const block = {
      type: "text" as const,
      text: marker,
      visibility: "agent-only" as const,
      mentions: [],
    };
    const context = makeMessageDispatchHookContext({
      queuedMessages: [makeQueueEntry()],
      input: { blocks: [block], text: marker },
    });
    expect(prWatchWakeId(context, "workstreams")).toBe("watch_ab-cd");
    expect(
      prWatchWakeId({ ...context, queuedMessages: [] }, "workstreams"),
    ).toBe("watch_ab-cd");
    expect(
      prWatchWakeId(
        {
          ...context,
          input: {
            blocks: [block, { type: "text", text: "A new task", mentions: [] }],
            text: "A new task",
          },
        },
        "workstreams",
      ),
    ).toBeNull();
  });

  it("archives an idle thread when a single archiveOnTimeout watch expires without firing", async () => {
    const w = world();
    const watch = await w.watch(["new_commits"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    expect(watch.archiveOnTimeout).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(watch.id)?.status).toBe("expired");
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
    expect(w.archivedEvents).toEqual([
      {
        threadId,
        threadTitle: "Shelf labels review",
        reason: "timeout",
        watches: [{ id: watch.id, url }],
      },
    ]);
  });

  it("does not archive when archiveOnTimeout is false or when a terminal wake ends the watch before expiry", async () => {
    const w = world();
    const plain = await w.watch(["new_commits"], { timeoutMinutes: 5 });
    expect(plain.archiveOnTimeout).toBe(false);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(plain.id)?.status).toBe("expired");
    expect(archive).not.toHaveBeenCalled();

    const armed = await w.watch(["state_changed"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    await w.service.onSnapshot(w.update({ status: "merged" }));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(armed.id)?.status).toBe("triggered");
    expect(archive).not.toHaveBeenCalled();
  });

  it("ends a spend-cap-deferred watch as triggered when delivered past its deadline without archiving", async () => {
    const w = world();
    const watch = await w.watch(["new_commits"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    w.usage.refusing = true;
    await w.service.onSnapshot(w.update({ headRefOid: "bb22" }));
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(w.store.get(watch.id)?.status).toBe("active");
    expect(archive).not.toHaveBeenCalled();
    w.usage.refusing = false;
    await w.service.sendDeferred();
    expect(send).toHaveBeenCalledOnce();
    expect(w.store.get(watch.id)?.status).toBe("triggered");
    expect(archive).not.toHaveBeenCalled();
  });

  it("waits until every archiveOnTimeout watch on a thread expires before archiving", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    const first = await w.watch(["new_commits"], {
      urls: [url],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    const second = await w.watch(["new_commits"], {
      urls: [url2],
      timeoutMinutes: 10,
      archiveOnTimeout: true,
    });

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(first.id)?.status).toBe("expired");
    expect(w.store.get(second.id)?.status).toBe("active");
    expect(archive).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(second.id)?.status).toBe("expired");
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
  });

  it("archives once when multiple archiveOnTimeout watches on a thread expire together", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    await w.service.watch({
      threadId,
      urls: [url, url2],
      events: ["new_commits"],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
  });

  it("does not archive when another active watch lacks archiveOnTimeout (staggered or simultaneous)", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    // Staggered: watch with archiveOnTimeout expires first while non-archiving watch is active.
    const withFlag = await w.watch(["new_commits"], {
      urls: [url],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    const withoutFlag = await w.watch(["new_commits"], {
      urls: [url2],
      timeoutMinutes: 10,
      archiveOnTimeout: false,
    });

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(withFlag.id)?.status).toBe("expired");
    expect(w.store.get(withoutFlag.id)?.status).toBe("active");
    expect(archive).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.store.get(withoutFlag.id)?.status).toBe("expired");
    expect(archive).not.toHaveBeenCalled();

    // Simultaneous: both expire in the same sweep, one lacks archiveOnTimeout.
    await w.watch(["new_commits"], {
      urls: [url],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    await w.watch(["new_commits"], {
      urls: [url2],
      timeoutMinutes: 5,
      archiveOnTimeout: false,
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).not.toHaveBeenCalled();
  });

  it("does not archive while another watch on the thread holds a spend-cap deferred wake", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    await w.watch(["new_commits"], {
      urls: [url],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    await w.watch(["new_commits"], {
      urls: [url2],
      timeoutMinutes: 10,
      archiveOnTimeout: true,
    });

    w.usage.refusing = true;
    await w.service.onSnapshot(w.update({ headRefOid: "cc33" }, pr2.id));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).not.toHaveBeenCalled();
  });

  it("skips archiving on timeout when the thread is busy or awaiting user input", async () => {
    let pendingInteraction = false;
    const w = world({
      hasPendingInteraction: () => pendingInteraction,
    });

    liveThread = { ...liveThread, status: "running" };
    await w.watch(["new_commits"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).not.toHaveBeenCalled();

    liveThread = { ...liveThread, status: "idle" };
    pendingInteraction = true;
    await w.watch(["new_commits"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).not.toHaveBeenCalled();
  });

  it("updates archiveOnTimeout and archiveOnClose when re-arming an existing watch", async () => {
    const w = world();
    const first = await w.watch(["re_review_needed"], {
      timeoutMinutes: 5,
      archiveOnTimeout: true,
      archiveOnClose: true,
    });
    const rearmed = await w.watch(["re_review_needed"], {
      timeoutMinutes: 5,
      archiveOnTimeout: false,
      archiveOnClose: false,
    });
    expect(rearmed.id).toBe(first.id);
    expect(rearmed.archiveOnTimeout).toBe(false);
    expect(rearmed.archiveOnClose).toBe(false);
    await w.service.onSnapshot(w.update({ status: "merged" }));
    expect(archive).not.toHaveBeenCalled();
  });

  it("archives an idle thread when an archiveOnClose watch sees the PR merge or close without waking", async () => {
    const w = world();
    const mergedWatch = await w.watch(["re_review_needed"], {
      archiveOnClose: true,
      archiveOnTimeout: true,
    });
    expect(mergedWatch.archiveOnClose).toBe(true);
    await w.service.onSnapshot(
      w.update({ status: "merged", headRefOid: "final-merge-head" }),
    );
    expect(w.store.get(mergedWatch.id)?.status).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
    expect(w.archivedEvents).toEqual([
      {
        threadId,
        threadTitle: "Shelf labels review",
        reason: "merged",
        watches: [{ id: mergedWatch.id, url }],
      },
    ]);

    archive.mockClear();
    w.archivedEvents.length = 0;
    w.update({ status: "waiting" });
    const closedWatch = await w.watch(["re_review_needed"], {
      archiveOnClose: true,
    });
    await w.service.onSnapshot(w.update({ status: "closed" }));
    expect(w.store.get(closedWatch.id)?.status).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
    expect(w.archivedEvents).toEqual([
      {
        threadId,
        threadTitle: "Shelf labels review",
        reason: "closed",
        watches: [{ id: closedWatch.id, url }],
      },
    ]);
  });

  it("does not archive on archiveOnClose when state_changed fires a wake", async () => {
    const w = world();
    const stateWatch = await w.watch(["re_review_needed", "state_changed"], {
      archiveOnClose: true,
    });
    await w.service.onSnapshot(w.update({ status: "merged" }));
    expect(w.store.get(stateWatch.id)?.status).toBe("triggered");
    expect(send).toHaveBeenCalledTimes(1);
    expect(archive).not.toHaveBeenCalled();
  });

  it("waits until no active watch remains before archiving on close across multiple PRs", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    // Both archiveOnClose: true -> only archives once the second PR ends.
    const w1 = await w.watch(["re_review_needed"], {
      urls: [url],
      archiveOnClose: true,
    });
    const w2 = await w.watch(["re_review_needed"], {
      urls: [url2],
      archiveOnClose: true,
    });

    await w.service.onSnapshot(w.update({ status: "merged" }, "labels"));
    expect(w.store.get(w1.id)?.status).toBe("cancelled");
    expect(w.store.get(w2.id)?.status).toBe("active");
    expect(archive).not.toHaveBeenCalled();

    await w.service.onSnapshot(w.update({ status: "closed" }, pr2.id));
    expect(w.store.get(w2.id)?.status).toBe("cancelled");
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });

    // Mixed: pr1 merges with archiveOnClose: true while pr2 (archiveOnClose: false) stays active; then pr2 closes -> no archive.
    archive.mockClear();
    w.update({ status: "waiting" }, "labels");
    w.update({ status: "waiting" }, pr2.id);
    await w.watch(["re_review_needed"], { urls: [url], archiveOnClose: true });
    await w.watch(["re_review_needed"], {
      urls: [url2],
      archiveOnClose: false,
    });

    await w.service.onSnapshot(w.update({ status: "merged" }, "labels"));
    expect(archive).not.toHaveBeenCalled();
    await w.service.onSnapshot(w.update({ status: "closed" }, pr2.id));
    expect(archive).not.toHaveBeenCalled();
  });

  it("combines archiveOnClose and archiveOnTimeout across two PRs (first closes, second times out)", async () => {
    const url2 = "https://github.com/acme/shelves/pull/8";
    const pr2 = snapshot({ id: "labels_2", url: url2, number: 8 });
    const w = world({ extraPrs: [pr2] });

    await w.watch(["re_review_needed"], {
      urls: [url],
      timeoutMinutes: 10,
      archiveOnClose: true,
      archiveOnTimeout: true,
    });
    await w.watch(["re_review_needed"], {
      urls: [url2],
      timeoutMinutes: 5,
      archiveOnClose: true,
      archiveOnTimeout: true,
    });

    await w.service.onSnapshot(w.update({ status: "merged" }, "labels"));
    expect(archive).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledWith({ threadId });
  });

  it("skips archiving on close when the thread is busy or awaiting user input", async () => {
    let pendingInteraction = false;
    const w = world({ hasPendingInteraction: () => pendingInteraction });

    liveThread = { ...liveThread, status: "running" };
    await w.watch(["re_review_needed"], { archiveOnClose: true });
    await w.service.onSnapshot(w.update({ status: "merged" }));
    expect(archive).not.toHaveBeenCalled();

    liveThread = { ...liveThread, status: "idle" };
    pendingInteraction = true;
    w.update({ status: "waiting" });
    await w.watch(["re_review_needed"], { archiveOnClose: true });
    await w.service.onSnapshot(w.update({ status: "closed" }));
    expect(archive).not.toHaveBeenCalled();
  });
});
