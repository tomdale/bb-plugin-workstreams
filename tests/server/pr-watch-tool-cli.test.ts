import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import type { PullRequestRead } from "../../src/domain/pullRequests.ts";
import type { PrWatch } from "../../src/domain/prWatch.ts";
import { READ_DETAILS } from "../domain/pull-request-read.ts";
import { fakeWorld } from "./fake-bb.ts";

const url = "https://github.com/acme/shelves/pull/1";
const snapshot: PullRequestRead = {
  ...READ_DETAILS,
  number: 1,
  title: "Shelf labels",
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
  checks: [],
};
let world: Awaited<ReturnType<typeof fakeWorld>> | undefined;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = undefined;
  vi.useRealTimers();
});
async function setup() {
  let current = { ...snapshot };
  let readFailure: string | null = null;
  const w = (world = await fakeWorld({
    readPullRequests: ({ urls }) =>
      urls.map((url) =>
        readFailure
          ? {
              url,
              outcome: "failed",
              failure: "auth",
              message: readFailure,
              retryAfterMs: null,
            }
          : { url, outcome: "found", pullRequest: current },
      ),
  }));
  const thread = w.addThread("t_shelves", { status: "idle" });
  const run = (argv: string[], threadId = thread.id) =>
    w.harness.behavior.runCli(["pr", ...argv], { threadId });
  const tool = (input: Record<string, unknown>) =>
    w.harness.behavior.callAgentTool("WatchPullRequest", input, {
      threadId: thread.id,
    });
  /** The thread's active watches, as the app reads them. */
  const list = async () =>
    (
      (await w.harness.behavior.callRpc("stateSlices", {
        slices: ["recaps"],
      })) as { pullRequestWatches: PrWatch[] }
    ).pullRequestWatches.filter((watch) => watch.threadId === thread.id);
  return {
    w,
    thread,
    run,
    tool,
    list,
    update: (patch: Partial<PullRequestRead>) => {
      current = { ...current, ...patch };
    },
    failReads: (message: string | null) => {
      readFailure = message;
    },
  };
}

describe("PR watch tool and CLI", () => {
  it("reaches the app only through its state, with no retired pull request calls", async () => {
    const { w, run, list } = await setup();
    const before = w.harness.inspection.realtimeSignals.length;
    await run(["watch", url, "--on", "new_commits"]);
    expect(await list()).toHaveLength(1);
    const channels = w.harness.inspection.realtimeSignals
      .slice(before)
      .map((signal) => signal.channel);
    expect(channels).toContain("changed");
    expect(channels).not.toContain("pull-request-watches-changed");
    for (const method of [
      "pullRequestWatches",
      "pullRequestRefresh",
      "pullRequestUnlink",
      "pullRequestUntrack",
    ])
      await expect(
        w.harness.behavior.callRpc(method, { id: "pr", threadId: "t" }),
      ).rejects.toThrow(`no rpc method "${method}"`);
  });

  it("watches linked open PRs by default and lists and cancels from either interface", async () => {
    const { run, tool, list, w } = await setup();
    await run(["track", url]);
    await tool({ events: ["re_review_needed"], note: "Review the new head" });
    const [watch] = await list();
    expect(watch).not.toHaveProperty("baseline");
    expect(watch).toMatchObject({
      url,
      threadId: "t_shelves",
      events: ["re_review_needed"],
      status: "active",
    });
    expect(
      JSON.parse((await run(["watches", "--json"])).stdout).items[0],
    ).toMatchObject({ id: watch!.id, note: "Review the new head" });
    const state = (await w.harness.behavior.callRpc("stateSlices", {
      slices: ["recaps"],
    })) as { pullRequestWatches: Partial<PrWatch>[] };
    expect(state.pullRequestWatches).toMatchObject([
      { id: watch!.id, threadId: "t_shelves" },
    ]);
    expect(state.pullRequestWatches[0]).not.toHaveProperty("baseline");
    w.addThread("t_other");
    expect(
      JSON.parse(
        (await run(["unwatch", watch!.id, "--json"], "t_other")).stdout,
      ),
    ).toEqual({ cancelled: 0 });
    expect((await run(["unwatch", watch!.id])).stdout).toContain("Cancelled 1");
    expect(await list()).toEqual([]);
    const created = await run([
      "watch",
      url,
      "--on",
      "checks_settled,merge_conflicts",
      "--timeout",
      "5",
      "--json",
    ]);
    expect(JSON.parse(created.stdout).items).toHaveLength(1);
    expect(JSON.stringify(await tool({ action: "list" }))).toContain(
      "merge_conflicts",
    );
    await tool({ action: "cancel" });
    expect(await list()).toEqual([]);
  });
  it("creates one watch per URL and keeps open-PR watches active after waking", async () => {
    const { tool, list, w, thread, update } = await setup();
    await tool({
      urls: [url, url.replace("/pull/1", "/pull/2")],
      events: ["new_commits"],
    });
    const [one, two] = await list();
    expect(one).toBeDefined();
    expect(two).toBeDefined();
    update({ headRefOid: "bbb" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: one!.id,
    });
    expect(w.sent).toHaveLength(1);
    await w.harness.behavior.callRpc("snooze", {
      threadIds: [thread.id],
      until: Date.now() + 60_000,
    });
    const wake = w.sent[0]!;
    await w.harness.registrations.hooks["message.dispatch"]!(
      makeMessageDispatchHookContext({
        thread,
        initiator: "user",
        senderThreadId: null,
        experimental_submission: wake.pluginSubmission as never,
        input: { text: "Watch matched" },
      }),
    );
    expect((await list()).map((w) => w.id)).toEqual([one!.id, two!.id]);
    const state = await w.harness.behavior.callRpc("stateSlices", {
      slices: ["snoozes"],
    });
    expect(state).toHaveProperty(["snoozes", thread.id]);
    // A subsequent commit wakes the same watch again without re-arming.
    update({ headRefOid: "ccc" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: one!.id,
    });
    expect(w.sent).toHaveLength(2);
    expect(JSON.stringify(w.sent[1])).toContain("ccc");
  });
  it("re-arms the thread's watch on a pull request instead of adding a second that wakes again", async () => {
    const { tool, list, w, update } = await setup();
    await tool({ urls: [url], events: ["new_commits"] });
    const [first] = await list();
    await tool({
      urls: [url],
      events: ["new_commits", "checks_failed"],
      note: "Rebase landed",
      timeoutMinutes: 60,
    });
    // Re-arming with the thread's linked pull requests, URLs omitted.
    await tool({
      events: ["new_commits", "checks_failed"],
      note: "Rebase landed",
      timeoutMinutes: 60,
    });
    const watches = await list();
    expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({
      id: first!.id,
      events: ["new_commits", "checks_failed"],
      note: "Rebase landed",
    });
    update({ headRefOid: "bbb" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: first!.id,
    });
    expect(w.sent).toHaveLength(1);
  });
  it("drops a queued wake when the user's own message reaches the thread first", async () => {
    const { tool, list, w, thread, update } = await setup();
    const dispatch = (
      ctx: Parameters<typeof makeMessageDispatchHookContext>[0],
    ) =>
      w.harness.registrations.hooks["message.dispatch"]!(
        makeMessageDispatchHookContext({ thread, ...ctx }),
      );
    const wakeOf = (n: number) => {
      const sent = w.sent[n]!;
      const text = (sent.input as { text: string }[])[0]!.text;
      return {
        initiator: "user" as const,
        senderThreadId: null,
        experimental_submission: sent.pluginSubmission as never,
        input: {
          text,
          blocks: [
            {
              type: "text" as const,
              text,
              visibility: "agent-only" as const,
              mentions: [],
            },
          ],
        },
      };
    };
    await tool({ urls: [url], events: ["new_commits"] });
    update({ headRefOid: "bbb" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: (await list())[0]!.id,
    });
    expect(w.sent).toHaveLength(1);
    // BB runs the hook before it queues the wake behind the running turn (or
    // behind another plugin holding an idle thread); then the user steers.
    expect(await dispatch(wakeOf(0))).toMatchObject({ action: "proceed" });
    await dispatch({
      initiator: "user",
      senderThreadId: null,
      input: { text: "Drop the PR, look at the flaky test instead" },
    });
    expect(await dispatch(wakeOf(0))).toMatchObject({ action: "reject" });
    // BB can drop the submission: the marker alone names the watch.
    expect(
      await dispatch({ ...wakeOf(0), experimental_submission: null }),
    ).toMatchObject({ action: "reject" });

    // Without a user message in between, the same persistent watch wakes again
    // and every attempt for the fresh wake goes through while wake 0 stays rejected.
    update({ headRefOid: "ccc" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: (await list())[0]!.id,
    });
    expect(w.sent).toHaveLength(2);
    expect(await dispatch(wakeOf(0))).toMatchObject({ action: "reject" });
    expect(await dispatch(wakeOf(1))).toMatchObject({ action: "proceed" });
    expect(await dispatch(wakeOf(1))).toMatchObject({ action: "proceed" });
    expect(
      await dispatch({ ...wakeOf(1), experimental_submission: null }),
    ).toMatchObject({ action: "proceed" });
  });
  it("takes the baseline after the thread’s own push, even on a freshly linked PR", async () => {
    const { run, list, update, w } = await setup();
    await run(["track", url]);
    update({ headRefOid: "my-push" });
    await run(["watch", url, "--on", "new_commits"]);
    const [watch] = await list();
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: watch!.id,
    });
    expect(await list()).toHaveLength(1);
    expect(w.sent).toHaveLength(0);
    update({ headRefOid: "later-push" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: watch!.id,
    });
    expect(JSON.stringify(w.sent)).toContain("later-push");
  });
  it("checks one watch on demand from its thread and cancels it on unlink", async () => {
    const { run, list, w } = await setup();
    await run(["watch", url, "--on", "new_commits"]);
    const [watch] = await list();
    w.addThread("t_other");
    expect(
      (await run(["watches", "--check-now", watch!.id], "t_other")).exitCode,
    ).not.toBe(0);
    const reads = w.pullRequestReads.length;
    expect((await run(["watches", "--check-now", watch!.id])).exitCode).toBe(0);
    expect(w.pullRequestReads).toHaveLength(reads + 1);
    await run(["unlink", url]);
    expect(await list()).toEqual([]);
  });
  it("refuses invalid subscriptions without creating active watches", async () => {
    const { run, tool, list, update } = await setup();
    for (const input of [
      { urls: [url] },
      { events: ["typo"] },
      { events: ["new_comments"], urls: Array(11).fill(url) },
      { events: ["new_comments"], note: "x".repeat(161) },
    ]) {
      await expect(tool(input)).rejects.toThrow();
    }
    for (const args of [
      ["watch", url],
      ["watch", url, "--on", "typo"],
      ["watch", url, "--on", "any_change", "--timeout", "1"],
      ["watch", "not-a-pr", "--on", "new_comments"],
    ]) {
      expect((await run(args)).exitCode).not.toBe(0);
    }
    update({ state: "MERGED", mergedAt: new Date().toISOString() });
    expect(
      (await run(["watch", url, "--on", "state_changed"])).exitCode,
    ).not.toBe(0);
    expect(await list()).toEqual([]);
  });
  it.each(["thread.archived", "thread.deleted"] as const)(
    "cancels active watches on %s",
    async (event) => {
      const { w, thread, run, list } = await setup();
      await run(["watch", url, "--on", "new_comments"]);
      expect(await list()).toHaveLength(1);
      await w.harness.behavior.emitThreadEvent(event, { thread });
      expect(await list()).toEqual([]);
    },
  );
  it("keeps active watches running when a user sends a message to the thread", async () => {
    const { w, thread, run, list } = await setup();
    await run(["watch", url, "--on", "new_comments"]);
    expect(await list()).toHaveLength(1);
    await w.harness.registrations.hooks["message.dispatch"]!(
      makeMessageDispatchHookContext({
        thread,
        input: { text: "Snooze this thread until next week" },
        initiator: "user",
        senderThreadId: null,
      }),
    );
    expect(await list()).toHaveLength(1);
  });
  it.each([true, false])(
    "does not cancel watches or link PRs on recap reminder dispatch (metadata: %s)",
    async (metadata) => {
      const { w, thread, list, run } = await setup();
      await run(["watch", url, "--on", "new_comments"]);
      const text = `[Workstreams recap ab-cd 1 1]\nReminder mentioning ${url}2`;
      await w.harness.registrations.hooks["message.dispatch"]!(
        makeMessageDispatchHookContext({
          thread,
          initiator: "user",
          senderThreadId: null,
          queuedMessages: [],
          experimental_submission: metadata
            ? {
                pluginId: w.bb.pluginId,
                data: {
                  recapReminder: { token: "ab-cd", epoch: 1, completedSeq: 1 },
                },
              }
            : null,
          input: {
            text,
            blocks: [
              { type: "text", visibility: "agent-only", text, mentions: [] },
            ],
          },
        }),
      );
      expect(await list()).toHaveLength(1);
      expect(w.pullRequestReads.flatMap((read) => read.urls)).not.toContain(
        `${url}2`,
      );
    },
  );
  it.each(["dismiss", "interrupt", "fail", "cancel last watch"])(
    "%s cancels a waiting recap and its overdue PR wait without waking the agent",
    async (action) => {
      const { w, thread, run, list, update } = await setup();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      w.turn(
        thread.id,
        action === "interrupt"
          ? "interrupted"
          : action === "fail"
            ? "failed"
            : "completed",
      );
      await run(["watch", url, "--on", "new_commits"]);
      const [watch] = await list();
      await w.harness.behavior.callAgentTool(
        "WorkstreamsRecap",
        { state: "waiting", headline: "Waiting for commits", timeout: 1 },
        { threadId: thread.id },
      );
      await vi.advanceTimersByTimeAsync(2000);
      const card = () =>
        w.harness.behavior.callRpc("recap_get", {
          threadId: thread.id,
        }) as Promise<{ recap: { id: string }; waitingCancelled: boolean }>;
      if (action === "dismiss")
        await w.harness.behavior.callRpc("recap_dismiss", {
          threadId: thread.id,
          recapId: (await card()).recap.id,
        });
      else if (action === "interrupt")
        await w.harness.behavior.emitThreadEvent("thread.idle", {
          thread,
          lastAssistantText: "Stopped",
        });
      // A failed turn emits no idle event.
      else if (action === "fail") {
        await w.harness.behavior.emitThreadEvent("thread.failed", {
          thread,
          error: "Provider overloaded",
        });
        await vi.advanceTimersByTimeAsync(0);
      } else
        await w.harness.behavior.callRpc("pullRequestWatchCancel", {
          id: watch!.id,
        });
      expect(await list()).toHaveLength(0);
      expect((await card()).waitingCancelled).toBe(true);
      update({ headRefOid: "should-not-wake" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(w.sent).toEqual([]);
    },
  );
  it.each(["rejected", "undispatched"] as const)(
    "restores the overdue waiting check after a %s PR wake",
    async (outcome) => {
      const { w, thread, run, list, update } = await setup();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      w.turn(thread.id);
      await run(["watch", url, "--on", "new_commits"]);
      const [watch] = await list();
      await w.harness.behavior.callAgentTool(
        "WorkstreamsRecap",
        { state: "waiting", headline: "Waiting for commits", timeout: 1 },
        { threadId: thread.id },
      );
      await vi.advanceTimersByTimeAsync(2000);
      const send = vi.fn(async (args) => {
        if (outcome === "rejected" && args.pluginSubmission?.data?.prWatchId)
          throw new Error("SDK rejected wake");
        return {};
      });
      w.harness.sdk.stub("threads.send", send);
      update({ headRefOid: "bbb" });
      const checked = await w.harness.behavior.callRpc(
        "pullRequestWatchCheckNow",
        { id: watch!.id },
      );
      expect(checked).toMatchObject({
        watch: { status: outcome === "undispatched" ? "active" : "failed" },
      });
      expect(checked).not.toHaveProperty("watch.baseline");
      if (outcome === "undispatched") {
        await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
        expect(send).toHaveBeenCalledTimes(1);
      }
      await vi.advanceTimersByTimeAsync(5);
      expect(send).toHaveBeenCalledTimes(2);
      expect(
        send.mock.calls[1]![0].pluginSubmission.data.waitingRecapId,
      ).toBeTruthy();
    },
  );
  it("leaves an awaited-agent check alone when the last active watch is cancelled while another's wake is in transit", async () => {
    const { w, thread, run, list, update } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    w.turn(thread.id);
    const other = url.replace("/pull/1", "/pull/2");
    await run(["watch", url, "--on", "new_commits"]);
    await run(["watch", other, "--on", "review_submitted"]);
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "waiting",
        headline: "Waiting for the review agent",
        timeout: 600,
        waitingAgents: [{ threadId: "t_child", task: "Review the PR" }],
      },
      { threadId: thread.id },
    );
    const watches = await list();
    const commits = watches.find((watch) => watch.url === url)!;
    const reviews = watches.find((watch) => watch.url === other)!;
    update({ headRefOid: "bbb" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: commits.id,
    });
    expect(new Set((await list()).map((watch) => watch.id))).toEqual(
      new Set([commits.id, reviews.id]),
    );
    await w.harness.behavior.callRpc("pullRequestWatchCancel", {
      id: commits.id,
    });
    await w.harness.behavior.callRpc("pullRequestWatchCancel", {
      id: reviews.id,
    });
    expect(
      (
        (await w.harness.behavior.callRpc("recap_get", {
          threadId: thread.id,
        })) as { waitingCancelled: boolean }
      ).waitingCancelled,
    ).toBe(false);
  });
  it("pauses only the status checks of recaps that wait on the watched pull request", async () => {
    const { w, thread, run, list } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    w.turn(thread.id);
    await run(["watch", url, "--on", "review_submitted"]);
    expect(await list()).toHaveLength(1);
    const pauses = async () =>
      (
        (await w.harness.behavior.callRpc("stateSlices", {
          slices: ["recaps"],
        })) as { pullRequestWatches: { pausesStatusCheck?: boolean }[] }
      ).pullRequestWatches[0]!.pausesStatusCheck;
    // A wait on awaited agents keeps its own watchdog.
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "waiting",
        headline: "Waiting for the review agent",
        timeout: 60,
        waitingAgents: [{ threadId: "t_child", task: "Review the PR" }],
      },
      { threadId: thread.id },
    );
    expect(await pauses()).toBe(false);
    // So does a wait on something no watch reports.
    w.turn(thread.id);
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "waiting",
        headline: "Waiting for the nightly benchmark",
        timeout: 1,
      },
      { threadId: thread.id },
    );
    expect(await pauses()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(
      w.sent.filter(
        (s) =>
          (s.pluginSubmission as { data?: { waitingRecapId?: string } })?.data
            ?.waitingRecapId,
      ),
    ).toHaveLength(1);
    // Cancelling that watch leaves the unrelated check alone.
    w.turn(thread.id);
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "waiting",
        headline: "Waiting for the nightly benchmark",
        timeout: 600,
      },
      { threadId: thread.id },
    );
    await w.harness.behavior.callRpc("pullRequestWatchCancel", {
      id: (await list())[0]!.id,
    });
    expect(
      (
        (await w.harness.behavior.callRpc("recap_get", {
          threadId: thread.id,
        })) as { waitingCancelled: boolean }
      ).waitingCancelled,
    ).toBe(false);
  });
  it("keeps the status check for a pull request the recap names that no watch covers", async () => {
    const { w, thread, run } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const nudges = () =>
      w.sent.filter(
        (s) =>
          (s.pluginSubmission as { data?: { waitingRecapId?: string } })?.data
            ?.waitingRecapId,
      );
    w.turn(thread.id);
    await run(["watch", url, "--on", "review_submitted"]);
    // #2 is not tracked at all: nothing watches it.
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      { state: "waiting", headline: "Waiting for PR #1 and #2", timeout: 1 },
      { threadId: thread.id },
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(nudges()).toHaveLength(1);

    // Linking a second, unwatched pull request ends the cover.
    w.turn(thread.id);
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      { state: "waiting", headline: "Waiting for PR reviews", timeout: 1 },
      { threadId: thread.id },
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(nudges()).toHaveLength(1);
    await run(["track", url.replace("/pull/1", "/pull/2")]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(nudges()).toHaveLength(2);
  });
  it("stops standing in for the status check once its pull request stays unreadable", async () => {
    const { w, thread, run, list, failReads } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    w.turn(thread.id);
    await run(["watch", url, "--on", "new_commits"]);
    const [watch] = await list();
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      { state: "waiting", headline: "Waiting for commits", timeout: 1 },
      { threadId: thread.id },
    );
    const nudges = () =>
      w.sent.filter(
        (s) =>
          (s.pluginSubmission as { data?: { waitingRecapId?: string } })?.data
            ?.waitingRecapId,
      );
    failReads("gh is not signed in to github.com on this machine.");
    await expect(
      w.harness.behavior.callRpc("pullRequestWatchCheckNow", { id: watch!.id }),
    ).rejects.toThrow();
    const rows = (await w.harness.behavior.callRpc("stateSlices", {
      slices: ["recaps"],
    })) as { pullRequestWatches: { readError?: string | null }[] };
    expect(rows.pullRequestWatches[0]!.readError).toContain("not signed in");
    // A short outage leaves the watch in charge.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(nudges()).toHaveLength(0);
    // A long one lets the status check run.
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(nudges()).toHaveLength(1);
  });
  it("resumes the recap timeout when an unmatched watch expires", async () => {
    const { w, thread, run, list } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    w.turn(thread.id);
    await run(["watch", url, "--on", "new_comments", "--timeout", "5"]);
    const [watch] = await list();
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      { state: "waiting", headline: "Waiting for comments", timeout: 1 },
      { threadId: thread.id },
    );
    await vi.advanceTimersByTimeAsync(299_000);
    expect(w.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1002);
    expect(await list()).toHaveLength(0);
    expect(
      w.bb.storage
        .database()
        .prepare("SELECT status FROM ws_pr_watch WHERE id = ?")
        .get(watch!.id),
    ).toEqual({ status: "expired" });
    expect(w.sent).toHaveLength(1);
    expect(JSON.stringify(w.sent[0])).toContain("waitingRecapId");
  });
  it("delivers the original matched event after SpendGuard.onLift, even after the watch deadline", async () => {
    const { w, run, list, update } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await run(["watch", url, "--on", "new_commits", "--timeout", "5"]);
    const [watch] = await list();
    const db = w.bb.storage.database();
    db.prepare(
      `INSERT INTO ws_usage (id, at, source, path, model, status, calls, cost) VALUES ('spent', ?, 'turn-end','gateway','test/model','ok',1,1000)`,
    ).run(Date.now());
    const refresh = () =>
      w.harness.behavior.callRpc("pullRequestWatchCheckNow", { id: watch!.id });
    update({ headRefOid: "before-deadline" });
    await refresh();
    expect(await list()).toMatchObject([{ waitingForSpendCap: true }]);
    expect(
      await w.harness.behavior.callRpc("stateSlices", { slices: ["recaps"] }),
    ).toMatchObject({ pullRequestWatches: [{ waitingForSpendCap: true }] });
    update({ headRefOid: "aaa" });
    await refresh();
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    const ledger = () =>
      db
        .prepare("SELECT cost,status FROM ws_usage WHERE source='pr-watch'")
        .all();
    expect(w.sent).toEqual([]);
    expect(ledger()).toEqual([]);
    await w.harness.behavior.callRpc("usageResume", null);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.sent).toHaveLength(1);
    expect(JSON.stringify(w.sent[0])).toContain("before-deadline");
    expect(ledger()).toEqual([{ cost: null, status: "ok" }]);
  });
  it("lets a waiting recap sleep past its timeout and wakes it only for the watched event", async () => {
    const { w, thread, run, update, list } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    w.turn(thread.id);
    await run(["watch", url, "--on", "new_commits"]);
    const [watch] = await list();
    await w.harness.behavior.callAgentTool(
      "WorkstreamsRecap",
      { state: "waiting", headline: "Waiting for a commit", timeout: 1 },
      { threadId: thread.id },
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.sent).toEqual([]);
    update({ headRefOid: "bbb" });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: watch!.id,
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(w.sent).toHaveLength(1);
    expect(JSON.stringify(w.sent[0])).toContain("bbb");
    expect(await list()).toMatchObject([
      {
        id: watch!.id,
        status: "active",
        triggerSummary: "acme/shelves#1: new_commits",
        pausesStatusCheck: false,
      },
    ]);
  });

  it("accepts archiveOnTimeout via WatchPullRequest and --archive-on-timeout via CLI and archives on expiry", async () => {
    const { w, thread, run, tool, list } = await setup();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await run(["track", url]);

    const cliOut = await run([
      "watch",
      url,
      "--on",
      "new_commits",
      "--timeout",
      "5",
      "--archive-on-timeout",
    ]);
    expect(cliOut.stdout).toContain("[archive on timeout]");
    expect(await list()).toMatchObject([{ archiveOnTimeout: true }]);

    const toolOut = await tool({
      events: ["new_commits"],
      timeoutMinutes: 5,
      archiveOnTimeout: true,
    });
    expect(typeof toolOut).toBe("string");
    expect(JSON.parse(toolOut as string)).toMatchObject([
      { archiveOnTimeout: true },
    ]);

    const listedOut = await tool({ action: "list" });
    expect(typeof listedOut).toBe("string");
    expect(JSON.parse(listedOut as string)).toMatchObject([
      { archiveOnTimeout: true },
    ]);

    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
    expect(
      (await w.bb.sdk.threads.get({ threadId: thread.id })).archivedAt,
    ).not.toBeNull();

    const { entries } = (await w.harness.behavior.callRpc("journal", {
      limit: 10,
      external: false,
    })) as {
      entries: {
        id: string;
        action: string;
        source: string;
        status: string;
        rationale: string;
        detail: string | null;
        threads: { id: string; name: string }[];
        undo: { kind: string; threadId?: string } | null;
      }[];
    };
    const archivedEntry = entries.find(
      (entry) => entry.action === "thread-archived",
    );
    expect(archivedEntry).toMatchObject({
      action: "thread-archived",
      source: "workstreams",
      status: "applied",
      rationale:
        "Archived after pull request watch on acme/shelves#1 timed out",
      threads: [{ id: thread.id }],
      undo: { kind: "unarchive", threadId: thread.id },
    });
    expect(archivedEntry?.detail).toContain(url);

    await w.harness.behavior.callRpc("undo", { entryId: archivedEntry!.id });
    expect(
      (await w.bb.sdk.threads.get({ threadId: thread.id })).archivedAt,
    ).toBeNull();
  });

  it("accepts archiveOnClose via WatchPullRequest and --archive-on-close via CLI and archives when merged or closed", async () => {
    const { w, thread, run, tool, list, update } = await setup();
    await run(["track", url]);

    const cliOut = await run([
      "watch",
      url,
      "--on",
      "re_review_needed",
      "--timeout",
      "5",
      "--archive-on-close",
      "--archive-on-timeout",
    ]);
    expect(cliOut.stdout).toContain("[archive on close, timeout]");
    expect(await list()).toMatchObject([
      { archiveOnClose: true, archiveOnTimeout: true },
    ]);

    const toolOut = await tool({
      events: ["re_review_needed"],
      timeoutMinutes: 5,
      archiveOnClose: true,
      archiveOnTimeout: true,
    });
    expect(typeof toolOut).toBe("string");
    expect(JSON.parse(toolOut as string)).toMatchObject([
      { archiveOnClose: true, archiveOnTimeout: true },
    ]);

    const [watch] = await list();
    update({
      state: "CLOSED",
      closedAt: new Date().toISOString(),
    });
    await w.harness.behavior.callRpc("pullRequestWatchCheckNow", {
      id: watch!.id,
    });
    expect(w.sent).toEqual([]);
    expect(await list()).toEqual([]);
    expect(
      (await w.bb.sdk.threads.get({ threadId: thread.id })).archivedAt,
    ).not.toBeNull();

    const { entries } = (await w.harness.behavior.callRpc("threadActivity", {
      threadId: thread.id,
    })) as {
      entries: {
        id: string;
        action: string;
        source: string;
        rationale: string;
        undo: { kind: string; threadId?: string } | null;
      }[];
    };
    const closedEntry = entries.find(
      (entry) => entry.action === "thread-archived",
    );
    expect(closedEntry).toMatchObject({
      action: "thread-archived",
      source: "workstreams",
      rationale: "Archived after acme/shelves#1 closed",
      undo: { kind: "unarchive", threadId: thread.id },
    });

    await w.harness.behavior.callRpc("undo", { entryId: closedEntry!.id });
    expect(
      (await w.bb.sdk.threads.get({ threadId: thread.id })).archivedAt,
    ).toBeNull();
  });
});
