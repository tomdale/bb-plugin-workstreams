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
import { PrWatchService } from "../../src/server/prWatch/service.ts";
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
beforeEach(async () => {
  vi.useFakeTimers({
    now: 1000,
    toFake: ["Date", "setTimeout", "clearTimeout"],
  });
  send.mockClear();
  host = await createInitializedTestPluginHost({
    pluginId: "workstreams",
    sdk: { threads: { send } },
  });
});
afterEach(async () => {
  for (const s of services.splice(0)) s.dispose();
  vi.useRealTimers();
  await host.harness.lifecycle.dispose();
});
function world() {
  let current = snapshot();
  const usage = fakeUsageGate(),
    log = vi.fn(),
    changed = vi.fn();
  const tracker = {
    forThread: () => [current],
    forUrl: () => current,
    get: () => current,
    track: vi.fn(async () => ({
      item: current,
      outcome: "tracked" as const,
      readError: null,
    })),
    refresh: vi.fn(async () => current),
    reschedulePr: vi.fn(),
  };
  const make = () => {
    const store = new PrWatchStore(host.bb.storage.database());
    const service = new PrWatchService({
      store,
      bb: host.bb,
      hostOf: async () => "local",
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
    make,
    watch: async (events: PrWatchEvent[] = ["new_commits"]) =>
      (await service.watch({ threadId, events, timeoutMinutes: 5 }))[0]!,
    update: (changes: Partial<TrackedPullRequest>) =>
      (current = snapshot({
        ...current,
        ...changes,
        lastSuccessAt: Date.now(),
      })),
    pr: () => current,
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
      status: "triggered",
      triggeredAt: 3000,
    });
    expect(w.usage.rows).toMatchObject([
      { source: "pr-watch", status: "ok", cost: null, threadId },
    ]);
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
      expect(w.store.get(watch.id)?.status).toBe("triggered");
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
    expect(w.store.markTriggered(watch.id, "again", Date.now())).toBe(false);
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
  it("cancels an in-flight subscription if a user message or archive supersedes it", async () => {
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
});
