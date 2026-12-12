import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitializedTestPluginHost } from "./test-host.ts";
import { openDatabase } from "../../src/server/db.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { PullRequestStore } from "../../src/server/pullRequests/store.ts";
import {
  PullRequestError,
  PullRequestTracker,
  type MachineState,
} from "../../src/server/pullRequests/tracker.ts";
import {
  PULL_REQUEST_FAST_POLL_MS,
  PULL_REQUEST_OFFLINE_RECHECK_MS,
  PULL_REQUEST_QUIET_POLL_MS,
  PULL_REQUEST_TERMINAL_TTL_MS,
  parsePullRequestUrl,
  type PullRequestCheck,
  type PullRequestFailure,
  type PullRequestLookup,
  type PullRequestRead,
} from "../../src/domain/pullRequests.ts";
import { READ_DETAILS } from "../domain/pull-request-read.ts";

const T0 = Date.parse("2026-03-01T12:00:00Z");
const MINUTE = 60_000;

const check = (
  name: string,
  state: PullRequestCheck["state"],
): PullRequestCheck => ({
  id: name,
  name,
  state,
  url: null,
  startedAt: null,
  completedAt: null,
});
const pr = (overrides: Partial<PullRequestRead> = {}): PullRequestRead => ({
  number: 1,
  title: "Add shelf labels",
  body: "",
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: "labels",
  headRefOid: "aaa",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  mergedAt: null,
  closedAt: null,
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  reviewDecision: null,
  ...READ_DETAILS,
  checks: [check("test", "passed")],
  ...overrides,
});
const url = (n: number) => `https://github.com/acme/shelves/pull/${n}`;
const target = (n: number) => {
  const parsed = parsePullRequestUrl(url(n));
  if (!parsed.ok) throw new Error("bad fixture url");
  return parsed.target;
};

type Answer =
  | { read: PullRequestRead }
  | { fail: PullRequestFailure; message?: string; retryAfterMs?: number };

let host: Awaited<ReturnType<typeof createInitializedTestPluginHost>>;
beforeEach(async () => {
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
  host = await createInitializedTestPluginHost({ pluginId: "workstreams" });
});
afterEach(async () => {
  vi.useRealTimers();
  await host.harness.lifecycle.dispose();
});

/** A tracker over a real database, a fake GitHub, and fake machines. */
function world() {
  const db = openDatabase(host.bb);
  const workstreams = new WorkstreamStore(db);
  const store = new PullRequestStore(db);
  const shelves = workstreams.create("Shelves", "", null, []);
  const racks = workstreams.create("Racks", "", null, []);
  /** What GitHub says; a URL it has no answer for is not found. */
  const github = new Map<string, Answer>();
  const reads: { hostId: string; hostname: string; urls: string[] }[] = [];
  const machines = new Map<string, MachineState>();
  const signals: AbortSignal[] = [];
  let delay: Promise<void> | null = null;
  const events = { changed: 0 };
  const snapshots = vi.fn();
  let override: number | null = null;
  const archived = new Set<string>();
  const make = () =>
    new PullRequestTracker({
      store,
      now: Date.now,
      machine: async (hostId) =>
        machines.get(hostId) ?? { ok: true, name: `Machine ${hostId}` },
      read: async (hostId, request, signal) => {
        reads.push({ hostId, ...request, urls: [...request.urls] });
        signals.push(signal);
        await delay;
        return request.urls.map((u): PullRequestLookup => {
          const answer = github.get(u);
          if (answer && "read" in answer)
            return { outcome: "found", url: u, pullRequest: answer.read };
          return {
            outcome: "failed",
            url: u,
            failure: answer?.fail ?? "not_found",
            message: answer?.message ?? "No such pull request.",
            retryAfterMs:
              answer && "retryAfterMs" in answer
                ? (answer.retryAfterMs ?? null)
                : null,
          };
        });
      },
      isThreadActive: (id) => !archived.has(id),
      changed: () => {
        events.changed++;
      },
      onSnapshot: snapshots,
      pollOverrideMs: () => override,
      log: () => undefined,
    });
  return {
    db,
    workstreams,
    store,
    shelves,
    racks,
    github,
    reads,
    machines,
    signals,
    events,
    snapshots,
    setPollOverride(ms: number) {
      override = ms;
    },
    archived,
    make,
    tracker: make(),
    /** Holds every read until `release` is called. */
    hold() {
      let release!: () => void;
      delay = new Promise<void>((resolve) => (release = resolve));
      return () => {
        delay = null;
        release();
      };
    },
  };
}

const track = (
  w: ReturnType<typeof world>,
  n: number,
  extra: Partial<{ threadId: string; hostId: string }> = {},
) =>
  w.tracker.track({
    target: target(n),
    threadId: "t_a",
    hostId: "host_a",
    ...extra,
  });

const threadsOf = (item: { links: { threadId: string }[] }) =>
  item.links.map((link) => link.threadId);

describe("tracking", () => {
  it("tightens an existing poll and reports every successful read, even without content changes", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    expect(w.store.get(item.id)?.nextPollAt).toBe(T0 + 5 * MINUTE);
    w.setPollOverride(MINUTE);
    w.tracker.reschedulePr(item.id);
    expect(w.store.get(item.id)?.nextPollAt).toBe(T0 + MINUTE);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(w.snapshots).toHaveBeenCalledTimes(2);
    w.github.set(url(1), { read: pr({ checks: [check("test", "running")] }) });
    await w.tracker.refresh(item.id);
    expect(w.snapshots).toHaveBeenCalledTimes(3);
    expect(w.store.get(item.id)?.nextPollAt).toBe(T0 + MINUTE + 30_000);
    w.github.set(url(1), { fail: "unavailable" });
    await w.tracker.refresh(item.id);
    expect(w.snapshots).toHaveBeenCalledTimes(3);
    w.tracker.dispose();
  });
  it("reads the pull request on the thread's machine and links it to the thread", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const result = await track(w, 1);
    expect(result.outcome).toBe("tracked");
    expect(w.reads).toEqual([
      { hostId: "host_a", hostname: "github.com", urls: [url(1)] },
    ]);
    expect(threadsOf(result.item)).toEqual(["t_a"]);
    expect(w.tracker.forThread("t_a").map((p) => p.url)).toEqual([url(1)]);
    expect(w.events.changed).toBe(1);
  });

  it("keeps one row per URL with a link for each thread", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    w.github.set(url(2), { read: pr({ number: 2 }) });
    await track(w, 1);
    const second = await track(w, 1, { threadId: "t_b" });
    expect(second.outcome).toBe("linked");
    await track(w, 2);
    expect(w.tracker.list()).toHaveLength(2);
    expect(threadsOf(w.tracker.forUrl(url(1))!)).toEqual(["t_a", "t_b"]);
    expect(w.tracker.forThread("t_a").map((p) => p.number)).toEqual([1, 2]);
    expect((await track(w, 1)).outcome).toBe("unchanged");
  });

  it("keeps the other threads' links when one thread unlinks, and stops tracking after the last", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    await track(w, 1, { threadId: "t_b" });
    expect(w.tracker.unlink(item.id, "t_a")).toEqual({
      unlinked: true,
      removed: false,
    });
    expect(threadsOf(w.tracker.get(item.id)!)).toEqual(["t_b"]);
    expect(w.tracker.unlink(item.id, "t_b")).toEqual({
      unlinked: true,
      removed: true,
    });
    expect(w.tracker.get(item.id)).toBeNull();
  });

  it("untracks a pull request for every thread", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    await track(w, 1, { threadId: "t_b" });
    expect(w.tracker.untrack(item.id)).toBe(true);
    expect(w.tracker.list()).toEqual([]);
    expect(w.tracker.forThread("t_b")).toEqual([]);
  });

  it("upgrades a prompt link to an explicit one and records a role", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await w.tracker.track({
      target: target(1),
      threadId: "t_a",
      hostId: "host_a",
      source: "prompt",
    });
    const again = await w.tracker.track({
      target: target(1),
      threadId: "t_a",
      hostId: "host_a",
      role: "review",
    });
    expect(again.outcome).toBe("updated");
    expect(again.item.links[0]).toMatchObject({
      source: "explicit",
      role: "review",
    });
    const prompt = await w.tracker.track({
      target: target(1),
      threadId: "t_a",
      hostId: "host_a",
      source: "prompt",
    });
    expect(prompt.item.links[0]!.source).toBe("explicit");
  });

  it("links a pull request that merged long ago and never polls it", async () => {
    const w = world();
    w.github.set(url(1), {
      read: pr({
        state: "MERGED",
        mergedAt: new Date(T0 - 3 * PULL_REQUEST_TERMINAL_TTL_MS).toISOString(),
      }),
    });
    const result = await track(w, 1);
    expect(result.outcome).toBe("tracked");
    expect(result.item.status).toBe("merged");
    expect(w.store.get(result.item.id)!.nextPollAt).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(w.reads).toHaveLength(1);
    expect(w.tracker.list()).toHaveLength(1);
  });

  it("keeps an ended pull request and its links after its hour in the sidebar", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    w.github.set(url(1), {
      read: pr({ state: "MERGED", mergedAt: new Date(T0).toISOString() }),
    });
    await w.tracker.refresh(item.id);
    await vi.advanceTimersByTimeAsync(2 * PULL_REQUEST_TERMINAL_TTL_MS);
    const kept = w.tracker.get(item.id)!;
    expect(kept.status).toBe("merged");
    expect(kept.expiresAt).toBe(T0 + PULL_REQUEST_TERMINAL_TTL_MS);
    expect(threadsOf(kept)).toEqual(["t_a"]);
  });

  it("links a tracked pull request even when this thread's machine can't read it", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    w.machines.set("host_b", { ok: false, message: "Box is offline." });
    const result = await track(w, 1, { threadId: "t_b", hostId: "host_b" });
    expect(result.outcome).toBe("linked");
    expect(result.readError).toBe("Box is offline.");
    expect(result.item.hostId).toBe("host_a");
  });

  it("refuses a pull request it has never read when the read fails", async () => {
    const w = world();
    await expect(track(w, 9)).rejects.toBeInstanceOf(PullRequestError);
    expect(w.tracker.list()).toEqual([]);
  });

  it("drops a deleted thread's links", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    w.github.set(url(2), { read: pr({ number: 2 }) });
    await track(w, 1);
    await track(w, 1, { threadId: "t_b" });
    await track(w, 2);
    w.tracker.forgetThread("t_a");
    expect(w.tracker.list().map((p) => p.number)).toEqual([1]);
    expect(threadsOf(w.tracker.forUrl(url(1))!)).toEqual(["t_b"]);
  });
});

describe("races and automatic links", () => {
  it("writes nothing for a thread deleted while its read was out", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const release = w.hold();
    const pending = track(w, 1);
    await vi.advanceTimersByTimeAsync(0);
    w.tracker.forgetThread("t_a");
    release();
    await expect(pending).rejects.toMatchObject({ code: "no_thread" });
    expect(w.tracker.list()).toEqual([]);
    expect(w.store.idsForThread("t_a")).toEqual([]);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(w.reads).toHaveLength(1);
  });

  it("keeps other threads' links when a deleted thread's read finishes late", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1, { threadId: "t_b" });
    const release = w.hold();
    const pending = track(w, 1);
    await vi.advanceTimersByTimeAsync(0);
    w.tracker.forgetThread("t_a");
    release();
    await expect(pending).rejects.toBeInstanceOf(PullRequestError);
    expect(threadsOf(w.tracker.forUrl(url(1))!)).toEqual(["t_b"]);
  });

  it("links automatically only what this thread's machine read", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    w.machines.set("host_b", { ok: false, message: "Not signed in." });
    for (const source of ["prompt", "approval"] as const)
      await expect(
        w.tracker.track({
          target: target(1),
          threadId: "t_b",
          hostId: "host_b",
          source,
        }),
      ).rejects.toBeInstanceOf(PullRequestError);
    expect(threadsOf(w.tracker.forUrl(url(1))!)).toEqual(["t_a"]);
  });

  it("waits for the caller to learn which threads are active before the first poll", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    w.tracker.dispose();
    let ready!: () => void;
    const tracker = w.make();
    tracker.start(
      new Promise<void>((resolve) => (ready = resolve)),
      60 * MINUTE,
    );
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS + MINUTE);
    expect(w.reads).toHaveLength(1);
    w.archived.add("t_a");
    ready();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(w.reads).toHaveLength(1);
    w.archived.delete("t_a");
    tracker.onThreadActivityChanged("t_a");
    await vi.advanceTimersByTimeAsync(0);
    expect(w.reads).toHaveLength(2);
    tracker.dispose();
  });

  it("starts polling when the caller never answers", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    w.tracker.dispose();
    const tracker = w.make();
    tracker.start(new Promise<void>(() => undefined), 10_000);
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(2);
    tracker.dispose();
  });
});

describe("polling", () => {
  it("reads every 30 seconds while checks run, then every 5 minutes", async () => {
    const w = world();
    w.github.set(url(1), { read: pr({ checks: [check("test", "running")] }) });
    await track(w, 1);
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_FAST_POLL_MS);
    expect(w.reads).toHaveLength(2);
    w.github.set(url(1), { read: pr() });
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_FAST_POLL_MS);
    expect(w.reads).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS - 1000);
    expect(w.reads).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.reads).toHaveLength(4);
  });

  it("pauses while every linked thread is archived and reads at once when one is unarchived", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    await track(w, 1, { threadId: "t_b" });
    expect(w.reads).toHaveLength(2);
    w.archived.add("t_a");
    w.tracker.onThreadActivityChanged("t_a");
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    // t_b is still active.
    expect(w.reads).toHaveLength(3);
    w.archived.add("t_b");
    w.tracker.onThreadActivityChanged("t_b");
    await vi.advanceTimersByTimeAsync(3 * PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(3);
    w.archived.delete("t_b");
    w.tracker.onThreadActivityChanged("t_b");
    await vi.advanceTimersByTimeAsync(0);
    expect(w.reads).toHaveLength(4);
  });

  it("reads an open pull request at once when its thread is unarchived before it is due", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    await track(w, 1);
    w.archived.add("t_a");
    w.tracker.onThreadActivityChanged("t_a");
    await vi.advanceTimersByTimeAsync(MINUTE);
    w.archived.delete("t_a");
    w.tracker.onThreadActivityChanged("t_a");
    await vi.advanceTimersByTimeAsync(0);
    expect(w.reads).toHaveLength(2);
  });

  it("keeps the last snapshot, says why it is stale, and backs off", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    w.github.set(url(1), { fail: "unavailable", message: "GitHub is down." });
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    const stale = w.tracker.get(item.id)!;
    expect(stale.error).toBe("GitHub is down.");
    expect(stale.status).toBe("ready");
    expect(w.store.get(item.id)!.failures).toBe(1);
  });

  it("never asks a machine that is not connected", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    w.machines.set("host_a", { ok: false, message: "Off." });
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(1);
    expect(w.tracker.get(item.id)!.error).toBe("Off.");
    expect(w.store.get(item.id)!.nextPollAt).toBe(
      Date.now() + PULL_REQUEST_OFFLINE_RECHECK_MS,
    );
  });

  it("drops rows no thread links when it starts", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    w.store.unlink(item.id, "t_a");
    w.make().start();
    expect(w.store.get(item.id)).toBeNull();
  });

  it("stops polling as soon as an open pull request merges", async () => {
    const w = world();
    w.github.set(url(1), { read: pr() });
    const { item } = await track(w, 1);
    expect(w.reads).toHaveLength(1);
    w.github.set(url(1), {
      read: pr({
        state: "MERGED",
        mergedAt: new Date(T0 + MINUTE).toISOString(),
      }),
    });
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(2);
    expect(w.tracker.get(item.id)?.status).toBe("merged");
    expect(w.store.get(item.id)?.nextPollAt).toBeNull();
    // Subsequent intervals and thread activity changes never poll it again.
    await vi.advanceTimersByTimeAsync(10 * PULL_REQUEST_QUIET_POLL_MS);
    w.archived.add("t_a");
    w.tracker.onThreadActivityChanged("t_a");
    w.archived.delete("t_a");
    w.tracker.onThreadActivityChanged("t_a");
    w.tracker.reschedulePr(item.id);
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(2);
  });

  it("clears stale poll times on merged pull requests at startup and never polls them", async () => {
    const w = world();
    w.github.set(url(1), {
      read: pr({ state: "MERGED", mergedAt: new Date(T0).toISOString() }),
    });
    const { item } = await track(w, 1);
    w.tracker.dispose();
    // Simulate a stale next_poll_at left in the database on a merged PR.
    const stored = w.store.get(item.id)!;
    w.store.put({ ...stored, nextPollAt: T0 + 1_000 }, T0);
    const restarted = w.make();
    restarted.start();
    expect(w.store.get(item.id)?.nextPollAt).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * PULL_REQUEST_QUIET_POLL_MS);
    expect(w.reads).toHaveLength(1);
    restarted.dispose();
  });

  it("does not re-arm polling on a newly merged pull request if another row in the pass throws", async () => {
    const w = world();
    w.github.set(url(1), { read: pr({ number: 1 }) });
    w.github.set(url(2), { read: pr({ number: 2 }) });
    const first = await track(w, 1, { hostId: "host_a" });
    const second = await track(w, 2, { hostId: "host_b" });
    w.tracker.dispose();

    let failSecondApply = false;
    const realPut = w.store.put.bind(w.store);
    const putSpy = vi
      .spyOn(w.store, "put")
      .mockImplementation((stored, now) => {
        if (failSecondApply && stored.item.id === second.item.id) {
          failSecondApply = false;
          throw new Error("disk busy");
        }
        return realPut(stored, now);
      });
    const tracker = w.make();
    tracker.start();
    w.github.set(url(1), {
      read: pr({
        number: 1,
        state: "MERGED",
        mergedAt: new Date(T0 + PULL_REQUEST_QUIET_POLL_MS).toISOString(),
      }),
    });
    failSecondApply = true;
    await vi.advanceTimersByTimeAsync(PULL_REQUEST_QUIET_POLL_MS);
    putSpy.mockRestore();
    // Row 1 merged and stayed unscheduled; row 2 was rescheduled for retry.
    expect(w.store.get(first.item.id)?.item.status).toBe("merged");
    expect(w.store.get(first.item.id)?.nextPollAt).toBeNull();
    expect(w.store.get(second.item.id)?.nextPollAt).not.toBeNull();
    tracker.dispose();
  });
});
