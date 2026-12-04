import { createTestPluginHost } from "../test-host.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/server/db.ts";
import { QuestionStore } from "../../../src/server/questions/store.ts";
import { registerQuestionTool } from "../../../src/server/questions/tool.ts";
import { buildInteractionPayload } from "../../../src/server/questions/translate.ts";
import { describePendingInteraction } from "../../../src/server/questions/pending-contracts.ts";

const input = {
  questions: [
    { question: "Ship it?", header: "Ship", options: [], multiSelect: false },
  ],
};

function setup() {
  const send = vi.fn(
    async (_args: Parameters<BbPluginApi["sdk"]["threads"]["send"]>[0]) => ({
      status: "started",
    }),
  );
  const events = { current: [] as unknown[] };
  const host = createTestPluginHost({
    pluginId: "workstreams",
    sdk: {
      threads: {
        send,
        get: async () => ({ projectId: "thread-project" }),
        events: { list: async () => events.current },
      },
      projects: {
        attachments: {
          copy: async () => undefined,
          read: async () => ({
            bytes: new Uint8Array([1]),
            mimeType: "image/png",
            sizeBytes: 1,
          }),
        },
      },
    },
  });
  let store: QuestionStore;
  const plugin = (bb: typeof host.bb) => {
    store = new QuestionStore(openDatabase(bb), bb);
    registerQuestionTool(bb, store);
  };
  plugin(host.bb);
  return { host, send, plugin, events, store: () => store! };
}

describe("durable questions", () => {
  it("signals only the question's thread, including when its waiter stops and after a restart", async () => {
    const { host, store } = setup();
    const signals = () =>
      host.harness.inspection.realtimeSignals.map((signal) => signal.channel);
    const payload = buildInteractionPayload(input);
    const id = store().open("thread", payload);
    store().open("other", payload);
    expect(signals()).toEqual(["question:thread", "question:other"]);
    store().interrupted(id);
    expect(signals().at(-1)).toBe("question:thread");
    expect(store().pending("thread")?.recoverable).toBe(true);
    expect(signals()).not.toContain("changed");
    // A new process signals every thread whose question it can no longer
    // answer through a waiter.
    const before = signals().length;
    new QuestionStore(openDatabase(host.bb), host.bb);
    expect(signals().slice(before).sort()).toEqual([
      "question:other",
      "question:thread",
    ]);
    await host.harness.lifecycle.dispose();
  });

  it("lists open durable questions from the pending index and notifies on membership changes", async () => {
    const changed: string[] = [];
    const host = createTestPluginHost({ pluginId: "workstreams" });
    const db = openDatabase(host.bb);
    const store = new QuestionStore(db, host.bb, (threadId) =>
      changed.push(threadId),
    );
    const payload = buildInteractionPayload(input);

    expect(store.pendingThreadIds()).toEqual([]);
    const idA = store.open("thr_a", payload);
    const idB = store.open("thr_b", payload);
    const idC = store.open("thr_c", payload);
    expect(store.pendingThreadIds().sort()).toEqual([
      "thr_a",
      "thr_b",
      "thr_c",
    ]);
    expect(changed).toEqual(["thr_a", "thr_b", "thr_c"]);

    // An interrupted native waiter leaves the durable question open.
    store.interrupted(idA);
    expect(store.pendingThreadIds().sort()).toEqual([
      "thr_a",
      "thr_b",
      "thr_c",
    ]);
    expect(changed).toEqual(["thr_a", "thr_b", "thr_c"]);

    // Dismissing, finishing, superseding, and forgetting each drop the thread.
    await store.recover("thr_a", idA, null, true);
    store.finish(idB, null, "answered");
    await store.supersede("thr_c");
    expect(store.pendingThreadIds()).toEqual([]);
    expect(changed).toEqual([
      "thr_a",
      "thr_b",
      "thr_c",
      "thr_a",
      "thr_b",
      "thr_c",
    ]);

    store.open("thr_d", payload);
    store.forget("thr_d");
    expect(store.pendingThreadIds()).toEqual([]);
    expect(changed.slice(-2)).toEqual(["thr_d", "thr_d"]);

    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT thread_id FROM ws_question WHERE status IN ('pending', 'sending')",
      )
      .all() as { detail: string }[];
    expect(plan).toEqual([
      expect.objectContaining({
        detail: expect.stringContaining("USING INDEX ws_question_pending"),
      }),
    ]);
    await host.harness.lifecycle.dispose();
  });

  it("answers the active native waiter from the queue", async () => {
    const { host, store, send } = setup();
    const call = host.harness.callAgentTool("AskUserQuestion", input);
    await vi.waitFor(() =>
      expect(host.harness.pendingInteractions).toHaveLength(1),
    );
    const interaction = host.harness.pendingInteractions[0]!;
    const pending = store().pending(interaction.threadId)!;
    host.harness.sdk.stub("threads.interactions.list", async () => [
      {
        id: interaction.id,
        origin: {
          kind: "plugin",
          pluginId: "workstreams",
          rendererId: "ask-user-question",
        },
        status: "pending",
        payload: { kind: "plugin", data: { durableId: pending.id } },
      },
    ]);
    host.harness.sdk.stub(
      "threads.interactions.respond",
      async ({ interactionId, value }) => {
        host.harness.submitInteraction(interactionId, value);
        return {};
      },
    );
    const value = { answers: { q0: { selected: [], freeText: "Tomorrow" } } };
    await store().answer(interaction.threadId, pending.id, value);
    await call;
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(store().pending(interaction.threadId)).toBeNull();
    const history = await store().history(interaction.threadId);
    expect(history[0]?.status).toBe("answered");
    expect(
      history[0] &&
        "result" in history[0] &&
        history[0].result &&
        "answers" in history[0].result
        ? history[0].result.answers
        : undefined,
    ).toEqual({ "Ship it?": "Tomorrow" });
    await expect(
      store().answer(interaction.threadId, pending.id, value),
    ).rejects.toThrow("no longer pending");
    await host.harness.lifecycle.dispose();
  });

  it("does not resolve an unrelated or stale native interaction", async () => {
    const { host, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input));
    host.harness.sdk.stub("threads.interactions.list", async () => [
      {
        id: "other",
        origin: {
          kind: "plugin",
          pluginId: "workstreams",
          rendererId: "ask-user-question",
        },
        status: "pending",
        payload: { kind: "plugin", data: { durableId: "other" } },
      },
    ]);
    await expect(
      store().answer("other-thread", id, { answers: {} }),
    ).rejects.toThrow("no longer pending");
    await expect(store().answer("thread", id, { answers: {} })).rejects.toThrow(
      "no longer active",
    );
    expect(store().pending("thread")?.id).toBe(id);
    await host.harness.lifecycle.dispose();
  });
  it("looks up a saved answer at its exact interaction row", async () => {
    const { host, store } = setup();
    const id = store().open("thread", {
      questions: [
        {
          id: "q0",
          prompt: "Ship it?",
          shortLabel: "Ship",
          options: [],
          multiSelect: false,
          allowFreeText: true,
        },
      ],
    });
    store().attach("thread", "interaction");
    store().finish(
      id,
      { ...input, answers: { "Ship it?": "Tomorrow" } },
      "answered",
    );
    expect(await store().atInteraction("thread", "interaction")).toMatchObject({
      id,
      status: "answered",
      result: { answers: { "Ship it?": "Tomorrow" } },
    });
    expect(
      await store().atInteraction("other-thread", "interaction"),
    ).toBeNull();
    await host.harness.lifecycle.dispose();
  });
  it("recovers old detached answers and avoids duplicating them on repeated history reads", async () => {
    const { host, store } = setup();
    const result = { ...input, answers: { "Ship it?": "Yes, tomorrow" } };
    host.harness.sdk.stub("threads.events.list", async () => [
      {
        id: "event-answer",
        createdAt: 123,
        type: "client/turn/requested",
        data: {
          input: [
            {
              type: "text",
              text: `Your earlier AskUserQuestion tool call has finished. Its result:\n\n${JSON.stringify(result)}`,
            },
          ],
        },
      },
    ]);
    const rows = await store().history("thread");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "answered", result, at: 123 });
    expect(await store().history("thread")).toEqual(rows);
    await host.harness.lifecycle.dispose();
  });
  it("survives plugin reload and delivers the answer without recovery details", async () => {
    const { host, send, plugin, store } = setup();
    const call = host.harness.callAgentTool("AskUserQuestion", input);
    await vi.waitFor(() =>
      expect(host.harness.pendingInteractions).toHaveLength(1),
    );
    const threadId = host.harness.pendingInteractions[0]!.threadId;
    const saved = store().pending(threadId)!;
    await host.harness.lifecycle.reload(plugin);
    await call;
    expect(store().pending(threadId)).toEqual({ ...saved, recoverable: true });
    await store().recover(
      threadId,
      saved.id,
      { answers: { q0: { selected: [], freeText: "Ship tomorrow" } } },
      false,
    );
    expect(send).toHaveBeenCalledOnce();
    const record = (await store().history(threadId))[0]!;
    if (!("result" in record)) throw new Error("Expected a question record");
    const result = record.result;
    expect(send.mock.calls[0]).toEqual([
      expect.objectContaining({ threadId, mode: "auto" }),
    ]);
    const delivery = send.mock.calls[0]![0].input[0];
    if (delivery?.type !== "text") throw new Error("Expected text delivery");
    const prefix =
      "Your earlier AskUserQuestion tool call has finished. Its result:\n\n";
    expect(delivery.text.startsWith(prefix)).toBe(true);
    expect(JSON.parse(delivery.text.slice(prefix.length))).toEqual(result);
    expect(delivery.mentions).toEqual([]);
    expect(store().pending(threadId)).toBeNull();
    expect((await store().history(threadId))[0]).toMatchObject({
      status: "answered",
      result: { answers: { "Ship it?": "Ship tomorrow" } },
    });
    await expect(
      store().recover(threadId, saved.id, null, true),
    ).rejects.toThrow("no longer pending");
    await host.harness.lifecycle.dispose();
  });

  it("delivers normal answers and resolves explicit dismissal without sending a message", async () => {
    const { host, send, store } = setup();
    for (const dismiss of [false, true]) {
      const call = host.harness.callAgentTool("AskUserQuestion", input);
      await vi.waitFor(() =>
        expect(host.harness.pendingInteractions).toHaveLength(1),
      );
      const interaction = host.harness.pendingInteractions[0]!;
      await call;
      if (dismiss) host.harness.cancelInteraction(interaction.id);
      else
        host.harness.submitInteraction(interaction.id, {
          answers: { q0: { selected: [], freeText: "Yes" } },
        });
      await vi.waitFor(() =>
        expect(store().pending(interaction.threadId)).toBeNull(),
      );
      expect((await store().history(interaction.threadId))[0]).toMatchObject({
        status: dismiss ? "dismissed" : "answered",
      });
    }
    expect(send).toHaveBeenCalledTimes(1);
    await host.harness.lifecycle.dispose();
  });

  it("dismisses a recovered question without sending a message", async () => {
    const { host, send, store } = setup();
    const id = store().open("thread", {
      questions: [
        {
          id: "q0",
          prompt: "Ship it?",
          shortLabel: "Ship",
          options: [],
          multiSelect: false,
          allowFreeText: true,
        },
      ],
    });
    store().interrupted(id);
    await store().recover("thread", id, null, true);
    expect(send).not.toHaveBeenCalled();
    expect(store().pending("thread")).toBeNull();
    expect((await store().history("thread"))[0]).toMatchObject({
      id,
      status: "dismissed",
      result: null,
    });
    await host.harness.lifecycle.dispose();
  });

  it("hides and shows a card while its question stays open", async () => {
    const { host, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input));
    // No waiter holds a recovered question, so hiding it only hides the card.
    store().interrupted(id);
    expect(store().pending("thread")).toMatchObject({ id, hidden: false });
    await store().setHidden("thread", id, true);
    expect(store().pending("thread")).toMatchObject({ id, hidden: true });
    await store().setHidden("thread", id, false);
    expect(store().pending("thread")).toMatchObject({ id, hidden: false });
    await expect(store().setHidden("thread", "gone", true)).rejects.toThrow();
    await host.harness.lifecycle.dispose();
  });

  /** A live question whose native interaction the stubs can list and cancel. */
  async function liveQuestion(ctx: ReturnType<typeof setup>) {
    const call = ctx.host.harness.callAgentTool("AskUserQuestion", input);
    await vi.waitFor(() =>
      expect(ctx.host.harness.pendingInteractions).toHaveLength(1),
    );
    const interaction = ctx.host.harness.pendingInteractions[0]!;
    const { threadId } = interaction;
    const pending = ctx.store().pending(threadId)!;
    ctx.host.harness.sdk.stub("threads.interactions.list", async () => [
      {
        id: interaction.id,
        origin: {
          kind: "plugin",
          pluginId: "workstreams",
          rendererId: "ask-user-question",
        },
        status: "pending",
        payload: { kind: "plugin", data: { durableId: pending.id } },
      },
    ]);
    return { call, interaction, threadId, id: pending.id };
  }

  it("ends a live question's wait when its card is dismissed, keeping the question open", async () => {
    const ctx = setup();
    const { host, send, store } = ctx;
    const { call, interaction, threadId, id } = await liveQuestion(ctx);
    const cancel = vi.fn(
      async ({ interactionId }: { interactionId: string }) => {
        host.harness.cancelInteraction(interactionId);
        return {};
      },
    );
    host.harness.sdk.stub("threads.interactions.cancel", cancel);
    expect(store().pending(threadId)).toMatchObject({
      recoverable: false,
      hidden: false,
    });

    await store().setHidden(threadId, id, true);
    await call;

    expect(cancel).toHaveBeenCalledWith({
      threadId,
      interactionId: interaction.id,
    });
    expect(send).not.toHaveBeenCalled();
    // The question stays open and answerable, with its card dismissed.
    await vi.waitFor(() =>
      expect(store().pending(threadId)).toMatchObject({
        id,
        recoverable: true,
        hidden: true,
      }),
    );
    // The card comes back, and the user's own message closes the question.
    await store().setHidden(threadId, id, false);
    expect(store().pending(threadId)).toMatchObject({ hidden: false });
    await store().recover(threadId, id, null, true);
    expect(send).not.toHaveBeenCalled();
    expect(store().pending(threadId)).toBeNull();
    expect((await store().history(threadId))[0]).toMatchObject({
      status: "dismissed",
    });
    await host.harness.lifecycle.dispose();
  });

  it("shows the card again and keeps waiting when the wait cannot be ended", async () => {
    const ctx = setup();
    const { host, store } = ctx;
    const { call, interaction, threadId, id } = await liveQuestion(ctx);
    host.harness.sdk.stub("threads.interactions.cancel", async () => {
      throw new Error("offline");
    });

    await expect(store().setHidden(threadId, id, true)).rejects.toThrow(
      "offline",
    );
    expect(store().pending(threadId)).toMatchObject({
      recoverable: false,
      hidden: false,
    });
    // The failed dismissal leaves no mark: a later cancellation is the
    // user's own, which resolves the question as dismissed.
    host.harness.cancelInteraction(interaction.id);
    await call;
    expect((await store().history(threadId))[0]).toMatchObject({
      status: "dismissed",
    });
    await host.harness.lifecycle.dispose();
  });

  it("dismisses a live question's card when its waiter already ended", async () => {
    const ctx = setup();
    const { host, store } = ctx;
    const id = store().open("thread", buildInteractionPayload(input));
    host.harness.sdk.stub("threads.interactions.list", async () => []);
    await store().setHidden("thread", id, true);
    expect(store().pending("thread")).toMatchObject({ id, hidden: true });
    await host.harness.lifecycle.dispose();
  });

  it("retains questions on send failure and rejects empty answers", async () => {
    const { host, send, store } = setup();
    const payload = {
      questions: [
        {
          id: "q0",
          prompt: "Ship it?",
          shortLabel: "Ship",
          options: [],
          multiSelect: false,
          allowFreeText: true,
        },
      ],
    };
    const id = store().open("thread", payload);
    store().interrupted(id);
    await expect(
      store().recover("thread", id, { answers: {} }, false),
    ).rejects.toThrow("at least one");
    send.mockRejectedValueOnce(new Error("offline"));
    await expect(
      store().recover(
        "thread",
        id,
        { answers: { q0: { selected: [], freeText: "Yes" } } },
        false,
      ),
    ).rejects.toThrow("offline");
    expect(store().pending("thread")?.id).toBe(id);
    await host.harness.lifecycle.dispose();
  });

  it("supersedes a recoverable question on an inter-thread message and blocks late recovery", async () => {
    const { host, send, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().attach("thread", "pint_1", { id });
    store().interrupted(id);
    expect(store().pending("thread")).toMatchObject({
      id,
      recoverable: true,
    });

    const changed = await store().onDispatch({
      thread: { id: "thread" },
      input: {
        text: "[bb message from thread:thr_other]\nProceed without waiting on those questions.",
      },
    });
    expect(changed).toBe(true);
    expect(store().pending("thread")).toBeNull();
    expect(await store().atInteraction("thread", "pint_1")).toMatchObject({
      id,
      status: "superseded",
      result: null,
    });
    await expect(
      store().recover(
        "thread",
        id,
        { answers: { q0: { selected: [], freeText: "Stale answer" } } },
        false,
      ),
    ).rejects.toThrow("no longer pending");
    expect(send).not.toHaveBeenCalled();
    await host.harness.lifecycle.dispose();
  });

  it("supersedes a live question on dispatch, cancels its native waiter, and keeps the superseded outcome", async () => {
    const ctx = setup();
    const { host, store } = ctx;
    const { call, interaction, threadId, id } = await liveQuestion(ctx);
    store().attach(threadId, interaction.id, { id });
    const cancel = vi.fn(
      async ({ interactionId }: { interactionId: string }) => {
        host.harness.cancelInteraction(interactionId);
        return {};
      },
    );
    host.harness.sdk.stub("threads.interactions.cancel", cancel);

    expect(
      await store().onDispatch({
        thread: { id: threadId },
        input: { text: "[bb message from thread:thr_other]\nSkip this." },
      }),
    ).toBe(true);
    await call;

    expect(cancel).toHaveBeenCalledWith({
      threadId,
      interactionId: interaction.id,
    });
    expect(store().pending(threadId)).toBeNull();
    expect(await store().atInteraction(threadId, interaction.id)).toMatchObject(
      {
        id,
        status: "superseded",
        result: null,
      },
    );
    await host.harness.lifecycle.dispose();
  });

  it("ignores Workstreams reminders and delivered question answers on dispatch", async () => {
    const { host, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(id);

    for (const text of [
      "[Workstreams recap 0f3a 1 50]\nYour turn ended without a recap.",
      "[Workstreams waiting 0f3a]\nThe waiting timeout expired.",
      'Your earlier AskUserQuestion tool call has finished. Its result:\n\n{"questions":[],"answers":{}}',
      'My answer to your question (recovered after the question tool was interrupted):\n\n{"questions":[],"answers":{}}',
    ]) {
      expect(
        await store().onDispatch({ thread: { id: "thread" }, input: { text } }),
      ).toBe(false);
      expect(store().pending("thread")?.id).toBe(id);
    }
    await host.harness.lifecycle.dispose();
  });

  it("supersedes on thread.active when a newer turn or message ran, while ignoring Workstreams reminders", async () => {
    const { host, store, events } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(id);

    // Only a Workstreams recap reminder ran after t1: stay open.
    events.current = [
      {
        seq: 4,
        createdAt: 400,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        seq: 3,
        createdAt: 300,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          input: [
            {
              type: "text",
              text: "[Workstreams recap 0f3a 1 50]\nYour turn ended without a recap.",
            },
          ],
        },
      },
      {
        seq: 2,
        createdAt: 200,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
    ];
    expect(await store().onActive("thread")).toBe(false);
    expect(store().pending("thread")?.id).toBe(id);

    // A newer non-automatic turn (e.g. Send-now or nudge) starts: supersede.
    events.current = [
      {
        seq: 6,
        createdAt: 600,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t3" },
        data: {},
      },
      {
        seq: 5,
        createdAt: 500,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          input: [
            {
              type: "text",
              text: "[bb message from thread:thr_other]\nMove forward.",
            },
          ],
        },
      },
      ...events.current,
    ];
    expect(await store().onActive("thread")).toBe(true);
    expect(store().pending("thread")).toBeNull();
    expect((await store().history("thread"))[0]).toMatchObject({
      id,
      status: "superseded",
      result: null,
    });
    await host.harness.lifecycle.dispose();
  });

  it("supersedes on a later-turn WorkstreamsRecap while keeping a same-turn dismissed question open", async () => {
    const { host, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(id);
    await store().setHidden("thread", id, true);

    // Same-turn blocked recap after user dismissed the card: keep open.
    expect(await store().onRecap("thread", "t1")).toBe(false);
    expect(store().pending("thread")).toMatchObject({ id, hidden: true });

    // A later turn's recap supersedes the earlier question.
    expect(await store().onRecap("thread", "t2")).toBe(true);
    expect(store().pending("thread")).toBeNull();
    expect((await store().history("thread"))[0]).toMatchObject({
      id,
      status: "superseded",
    });
    await host.harness.lifecycle.dispose();
  });

  it("supersedes an earlier pending question when a new AskUserQuestion opens", async () => {
    const { host, store } = setup();
    const first = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(first);

    const second = store().open("thread", buildInteractionPayload(input), "t2");
    expect(second).not.toBe(first);
    expect(store().pending("thread")?.id).toBe(second);
    const history = await store().history("thread");
    expect(history.find((row) => "id" in row && row.id === first)?.status).toBe(
      "superseded",
    );
    expect(
      history.find((row) => "id" in row && row.id === second)?.status,
    ).toBe("pending");
    await host.harness.lifecycle.dispose();
  });

  it("refuses and supersedes a stale recovery even when earlier events were missed (including legacy rows without turn_id)", async () => {
    const { host, send, store, events } = setup();
    const id = store().open("thread", buildInteractionPayload(input));
    store().interrupted(id);
    const later = Date.now() + 5_000;
    events.current = [
      {
        seq: 11,
        createdAt: later + 10,
        type: "turn/started",
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        seq: 10,
        createdAt: later,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          input: [{ type: "text", text: "Go ahead with SQLite." }],
        },
      },
    ];

    await expect(
      store().recover(
        "thread",
        id,
        { answers: { q0: { selected: [], freeText: "Postgres" } } },
        false,
      ),
    ).rejects.toThrow("superseded");
    expect(send).not.toHaveBeenCalled();
    expect(store().pending("thread")).toBeNull();
    expect((await store().history("thread"))[0]).toMatchObject({
      id,
      status: "superseded",
    });

    // Startup reconciliation also sweeps legacy pending rows whose thread moved on.
    const legacy = store().open(
      "legacy-thread",
      buildInteractionPayload(input),
    );
    store().interrupted(legacy);
    await store().reconcilePending();
    expect(store().pending("legacy-thread")).toBeNull();
    expect((await store().history("legacy-thread"))[0]).toMatchObject({
      id: legacy,
      status: "superseded",
    });
    await host.harness.lifecycle.dispose();
  });
});

it.each([false, true])(
  "retains the identical full submission through reload and event reconstruction (interrupted: %s)",
  async (interrupted) => {
    const { host: initialHost, plugin, store, send, events } = setup();
    let host = initialHost;
    const { original, submission, result } =
      await import("../../app/question/submission-fixture.ts");
    const call = host.harness.callAgentTool("AskUserQuestion", original);
    await vi.waitFor(() =>
      expect(host.harness.pendingInteractions).toHaveLength(1),
    );
    const interaction = host.harness.pendingInteractions[0]!;
    const saved = store().pending(interaction.threadId)!;
    store().attach(interaction.threadId, interaction.id);
    // Use same-project attachments so both paths preserve the exact references.
    const answer = JSON.parse(JSON.stringify(submission));
    for (const attachment of answer.answers.q2.attachments)
      attachment.projectId = "thread-project";
    if (interrupted) {
      host = await host.harness.lifecycle.reload(plugin);
      await call;
      await store().answer(interaction.threadId, saved.id, answer);
    } else {
      await call;
      host.harness.submitInteraction(interaction.id, answer);
      await vi.waitFor(() =>
        expect(store().pending(interaction.threadId)).toBeNull(),
      );
    }
    const history = (await store().history(interaction.threadId))[0]!;
    if (!("result" in history)) throw new Error("Expected a question record");
    expect(history.result).toMatchObject({
      questions: result.questions,
      answers: result.answers,
      submission: answer,
    });
    host = await host.harness.lifecycle.reload(plugin);
    expect(
      await store().atInteraction(interaction.threadId, interaction.id),
    ).toEqual(history);
    const retained = JSON.stringify(history.result);
    // Simulate history without the plugin database: only retained BB events remain.
    events.current = [
      {
        id: "answer-event",
        createdAt: 123,
        type: interrupted ? "client/turn/requested" : "item/completed",
        data: interrupted
          ? {
              input: [
                {
                  type: "text",
                  text: (
                    send.mock.calls[0]![0] as { input: { text: string }[] }
                  ).input[0]!.text,
                },
              ],
            }
          : {
              item: {
                type: "toolCall",
                tool: "AskUserQuestion",
                result: retained,
              },
            },
      },
    ];
    const reconstructed = await store().history("other-thread");
    expect(reconstructed).toHaveLength(1);
    expect(reconstructed[0]).toMatchObject({ result: history.result });
    expect(await store().history("other-thread")).toEqual(reconstructed);
    await host.harness.lifecycle.dispose();
  },
);

describe("pendingPrompts", () => {
  it("summarizes question, PR approval, and PR review payloads and refreshes on supersede", async () => {
    const onPendingChange = vi.fn();
    const host = createTestPluginHost({ pluginId: "workstreams" });
    const store = new QuestionStore(
      openDatabase(host.bb),
      host.bb,
      onPendingChange,
    );

    // Single question -> prompt text
    store.open("t-q1", buildInteractionPayload(input));
    expect(store.pendingPrompts()).toEqual({ "t-q1": "Ship it?" });
    expect(onPendingChange).toHaveBeenCalledTimes(1);

    // Superseding an already-open card still notifies so the prompt updates.
    store.open(
      "t-q1",
      buildInteractionPayload({
        questions: [
          {
            question: "Pick a branch?",
            header: "Branch",
            options: [],
            multiSelect: false,
          },
          {
            question: "Run smoke test?",
            header: "Smoke",
            options: [],
            multiSelect: false,
          },
        ],
      }),
    );
    expect(store.pendingPrompts()["t-q1"]).toBe("Pick a branch? (+1 more)");
    expect(onPendingChange).toHaveBeenCalledTimes(2);

    // PR approval: create, draft, update, and stacked
    expect(
      describePendingInteraction({
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: "acme/web",
            head: "feat",
            base: "main",
            title: "Add export command",
            body: "",
            draft: false,
          },
        ],
      }),
    ).toBe("Approve PR: Add export command");
    expect(
      describePendingInteraction({
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: "acme/web",
            head: "feat",
            base: "main",
            title: "WIP export",
            body: "",
            draft: true,
          },
        ],
      }),
    ).toBe("Approve draft PR: WIP export");
    expect(
      describePendingInteraction({
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr0",
            action: "update",
            repository: "acme/web",
            head: "feat",
            base: "main",
            number: 42,
            title: "Add export command",
            body: "",
          },
        ],
      }),
    ).toBe("Approve update to PR #42");
    expect(
      describePendingInteraction({
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: "acme/web",
            head: "a",
            base: "main",
            title: "Part 1",
            body: "",
            draft: false,
          },
          {
            id: "pr1",
            action: "create",
            repository: "acme/web",
            head: "b",
            base: "a",
            title: "Part 2",
            body: "",
            draft: false,
          },
        ],
      }),
    ).toBe("Approve 2 pull requests");

    // PR review: 0, 1, and multiple findings
    const pr = {
      repository: "acme/web",
      number: 99,
      headSha: "abcdef1234567",
    };
    expect(
      describePendingInteraction({
        kind: "pull-request-review",
        session: "s1",
        pullRequest: pr,
        findingCount: 0,
      }),
    ).toBe("Approve review on acme/web#99");
    expect(
      describePendingInteraction({
        kind: "pull-request-review",
        session: "s1",
        pullRequest: pr,
        findingCount: 1,
      }),
    ).toBe("Review 1 finding on acme/web#99");
    store.open("t-review", {
      kind: "pull-request-review",
      session: "s2",
      pullRequest: pr,
      findingCount: 4,
    });
    expect(store.pendingPrompts()).toEqual({
      "t-q1": "Pick a branch? (+1 more)",
      "t-review": "Review 4 findings on acme/web#99",
    });

    await host.harness.lifecycle.dispose();
  });
});
