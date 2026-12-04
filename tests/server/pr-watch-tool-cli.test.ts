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
  const w = (world = await fakeWorld({
    readPullRequests: ({ urls }) =>
      urls.map((url) => ({ url, outcome: "found", pullRequest: current })),
  }));
  const thread = w.addThread("t_shelves", { status: "idle" });
  const run = (argv: string[], threadId = thread.id) =>
    w.harness.behavior.runCli(["pr", ...argv], { threadId });
  const tool = (input: Record<string, unknown>) =>
    w.harness.behavior.callAgentTool("WatchPullRequest", input, {
      threadId: thread.id,
    });
  const list = async () =>
    (
      (await w.harness.behavior.callRpc("pullRequestWatches", {
        threadId: thread.id,
      })) as { items: PrWatch[] }
    ).items;
  return {
    w,
    thread,
    run,
    tool,
    list,
    update: (patch: Partial<PullRequestRead>) => {
      current = { ...current, ...patch };
    },
  };
}

describe("PR watch tool and CLI", () => {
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
  it("creates one watch per URL and leaves other watches active when one wakes", async () => {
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
    expect((await list()).map((w) => w.id)).toEqual([two!.id]);
    const state = await w.harness.behavior.callRpc("stateSlices", {
      slices: ["snoozes"],
    });
    expect(state).toHaveProperty(["snoozes", thread.id]);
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
  it.each(["thread.archived", "thread.deleted", "user message"] as const)(
    "cancels active watches on %s",
    async (event) => {
      const { w, thread, run, list } = await setup();
      await run(["watch", url, "--on", "new_comments"]);
      expect(await list()).toHaveLength(1);
      if (event === "user message")
        await w.harness.registrations.hooks["message.dispatch"]!(
          makeMessageDispatchHookContext({
            thread,
            input: { text: "Start another task" },
            initiator: "user",
            senderThreadId: null,
          }),
        );
      else await w.harness.behavior.emitThreadEvent(event, { thread });
      expect(await list()).toEqual([]);
    },
  );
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
  it.each(["dismiss", "interrupt", "cancel last watch"])(
    "%s cancels a waiting recap and its overdue PR wait without waking the agent",
    async (action) => {
      const { w, thread, run, list, update } = await setup();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      w.turn(thread.id, action === "interrupt" ? "interrupted" : "completed");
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
      else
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
        watch: { status: outcome === "rejected" ? "failed" : "triggered" },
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
    expect(await list()).toEqual([]);
  });
});
