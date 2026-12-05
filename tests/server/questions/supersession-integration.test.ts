/**
 * End-to-end supersession of pending AskUserQuestion cards through the full
 * plugin server (`src/server/index.ts`): inter-thread messages (`bb thread tell`),
 * new turns bypassing `message.dispatch`, and subsequent `WorkstreamsRecap` calls.
 */
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWorld } from "../fake-bb.ts";

const questionInput = {
  questions: [
    {
      question: "Which default status should Phase 1 use?",
      header: "Status",
      options: [
        { label: "Draft", description: "Start hidden until published." },
        { label: "Active", description: "Visible right away." },
      ],
      multiSelect: false,
    },
  ],
};

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;

function stubEvents(w: World, events: unknown[]) {
  w.harness.sdk.stub("threads.events.list", async (args: unknown) => {
    const types = (args as { types?: string[] } | undefined)?.types;
    const list = [...events].reverse();
    if (!types?.length) return list;
    return list.filter((e) => types.includes((e as { type: string }).type));
  });
}

afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

describe("AskUserQuestion turn-lifecycle supersession", () => {
  it("supersedes a pending Turn 1 question when an inter-thread message resumes the thread and runs subsequent turns", async () => {
    world = await fakeWorld();
    const w = world;
    const thread = w.addThread("thr_repro", { status: "active" });
    const send = vi.fn(async () => ({ status: "started" }));
    const events: unknown[] = [
      {
        id: "ev_1",
        seq: 1,
        createdAt: 1000,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: { input: [{ type: "text", text: "Implement Phase 1." }] },
      },
      {
        id: "ev_2",
        seq: 2,
        createdAt: 1010,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
    ];
    w.harness.sdk.stub("threads.send", send);
    stubEvents(w, events);

    // Turn 1 calls AskUserQuestion; durable form opens immediately without a native waiter.
    await w.harness.callAgentTool("AskUserQuestion", questionInput, {
      threadId: thread.id,
      projectId: thread.projectId,
    });
    expect(w.harness.pendingInteractions).toHaveLength(0);
    const pendingBefore = (await w.harness.behavior.callRpc(
      "question_pending",
      { threadId: thread.id },
    )) as { id: string; turnId: string | null; recoverable: boolean } | null;
    expect(pendingBefore).toMatchObject({ turnId: "t1", recoverable: true });

    // Inter-thread message arrives from another thread via `bb thread tell`.
    const hook = w.harness.registrations.hooks["message.dispatch"]!;
    const dispatchCtx = makeMessageDispatchHookContext({
      thread: { ...thread, status: "idle" },
      input: {
        text: "[bb message from thread:thr_coordinator]\nDo not wait on those questions; use Draft and finish Phase 1.",
      },
      initiator: "agent",
      senderThreadId: "thr_coordinator",
      origin: null,
      parentThreadId: null,
      experimental_submission: null,
    });
    expect(await hook(dispatchCtx)).toEqual({ action: "proceed" });

    // Form is immediately superseded and no longer pending.
    expect(
      await w.harness.behavior.callRpc("question_pending", {
        threadId: thread.id,
      }),
    ).toBeNull();
    expect(
      w.harness.inspection.realtimeSignals.filter(
        (s) => s.channel === `question:${thread.id}`,
      ).length,
    ).toBeGreaterThanOrEqual(2);

    // Turn 2 runs and completes with WorkstreamsRecap.
    events.push(
      {
        id: "ev_3",
        seq: 3,
        createdAt: 2000,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          input: [
            {
              type: "text",
              text: "[bb message from thread:thr_coordinator]\nDo not wait on those questions.",
            },
          ],
        },
      },
      {
        id: "ev_4",
        seq: 4,
        createdAt: 2010,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
    );
    await w.harness.behavior.emitThreadEvent("thread.active", {
      thread: { ...thread, status: "active" },
    });
    await w.harness.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "review",
        headline: "Implemented Phase 1 with Draft default",
        latest: ["Added Phase 1 create flow with Draft status"],
        review: ["Check the Phase 1 PR"],
        next: [{ title: "Merge PR", message: "Merge the Phase 1 PR" }],
      },
      { threadId: thread.id, projectId: thread.projectId },
    );

    // A stale tab trying to submit the Turn 1 card is rejected without sending.
    await expect(
      w.harness.behavior.callRpc("question_recover", {
        threadId: thread.id,
        id: pendingBefore!.id,
        value: { answers: { q0: { selected: ["q0o1"] } } },
        dismiss: false,
      }),
    ).rejects.toThrow("no longer pending");
    expect(send).not.toHaveBeenCalled();
  });

  it("supersedes a pending question when a new turn starts without message.dispatch (e.g. Send-now)", async () => {
    world = await fakeWorld();
    const w = world;
    const thread = w.addThread("thr_sendnow", { status: "active" });
    const events: unknown[] = [
      {
        id: "ev_1",
        seq: 1,
        createdAt: 1000,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
    ];
    stubEvents(w, events);

    await w.harness.callAgentTool("AskUserQuestion", questionInput, {
      threadId: thread.id,
      projectId: thread.projectId,
    });
    expect(w.harness.pendingInteractions).toHaveLength(0);
    expect(
      await w.harness.behavior.callRpc("question_pending", {
        threadId: thread.id,
      }),
    ).not.toBeNull();

    // Turn 2 starts via Send-now (no message.dispatch hook ran).
    events.push(
      {
        id: "ev_2",
        seq: 2,
        createdAt: 2000,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: { input: [{ type: "text", text: "Go ahead with Active." }] },
      },
      {
        id: "ev_3",
        seq: 3,
        createdAt: 2010,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
    );
    await w.harness.behavior.emitThreadEvent("thread.active", {
      thread: { ...thread, status: "active" },
    });

    await vi.waitFor(async () => {
      expect(
        await w.harness.behavior.callRpc("question_pending", {
          threadId: thread.id,
        }),
      ).toBeNull();
    });
  });

  it("supersedes a Turn 1 question when WorkstreamsRecap completes in a newer turn", async () => {
    world = await fakeWorld();
    const w = world;
    const thread = w.addThread("thr_recap", { status: "active" });
    const events: unknown[] = [
      {
        id: "ev_1",
        seq: 1,
        createdAt: 1000,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
    ];
    stubEvents(w, events);

    await w.harness.callAgentTool("AskUserQuestion", questionInput, {
      threadId: thread.id,
      projectId: thread.projectId,
    });
    expect(w.harness.pendingInteractions).toHaveLength(0);

    // A later turn calls WorkstreamsRecap directly (without dispatch or active).
    events.push({
      id: "ev_2",
      seq: 2,
      createdAt: 2000,
      type: "turn/started",
      scope: { kind: "turn", turnId: "t2" },
      data: {},
    });
    await w.harness.callAgentTool(
      "WorkstreamsRecap",
      {
        state: "complete",
        headline: "Finished without waiting on earlier question",
        latest: ["Completed Phase 1"],
        next: [{ title: "Deploy", message: "Deploy Phase 1" }],
      },
      { threadId: thread.id, projectId: thread.projectId },
    );

    await vi.waitFor(async () => {
      expect(
        await w.harness.behavior.callRpc("question_pending", {
          threadId: thread.id,
        }),
      ).toBeNull();
    });
  });

  it("accepts a racing question_recover(dismiss: true) after message.dispatch supersedes a dismissed card without sending", async () => {
    world = await fakeWorld();
    const w = world;
    const thread = w.addThread("thr_race", { status: "idle" });
    const send = vi.fn(async () => ({ status: "started" }));
    w.harness.sdk.stub("threads.send", send);
    stubEvents(w, [
      {
        id: "ev_1",
        seq: 1,
        createdAt: 1000,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
    ]);

    await w.harness.callAgentTool("AskUserQuestion", questionInput, {
      threadId: thread.id,
      projectId: thread.projectId,
    });
    const pending = (await w.harness.behavior.callRpc("question_pending", {
      threadId: thread.id,
    })) as { id: string; hidden: boolean } | null;
    expect(pending).not.toBeNull();

    // Dismissing the card hides it without sending any message to the thread.
    await w.harness.behavior.callRpc("question_hide", {
      threadId: thread.id,
      id: pending!.id,
      hidden: true,
    });
    expect(send).not.toHaveBeenCalled();

    // User sends a message in the composer: message.dispatch supersedes first.
    const hook = w.harness.registrations.hooks["message.dispatch"]!;
    const dispatchCtx = makeMessageDispatchHookContext({
      thread: { ...thread, status: "idle" },
      input: { text: "Let's try another approach." },
      initiator: "user",
      senderThreadId: null,
      origin: "app",
      parentThreadId: null,
      experimental_submission: null,
    });
    expect(await hook(dispatchCtx)).toEqual({ action: "proceed" });
    expect(
      await w.harness.behavior.callRpc("question_pending", {
        threadId: thread.id,
      }),
    ).toBeNull();

    // Client composer.onSubmitted's racing question_recover(dismiss: true)
    // succeeds cleanly without throwing or sending a message.
    await expect(
      w.harness.behavior.callRpc("question_recover", {
        threadId: thread.id,
        id: pending!.id,
        value: null,
        dismiss: true,
      }),
    ).resolves.toEqual({ ok: true });
    expect(send).not.toHaveBeenCalled();
  });
});
