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

let db: ReturnType<typeof openDatabase>;

/** The thread's stored questions, newest first, as the store records them. */
function recorded(threadId: string) {
  const rows = db
    .prepare(
      "SELECT id, payload, result, created_at, outcome, status FROM ws_question WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC",
    )
    .all(threadId) as {
    id: string;
    payload: string;
    result: string | null;
    created_at: number | null;
    outcome: string | null;
    status: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    at: row.created_at,
    status:
      row.status === "pending" || row.status === "sending"
        ? "pending"
        : (row.outcome ?? "unknown"),
    payload: JSON.parse(row.payload) as unknown,
    result: (row.result ? JSON.parse(row.result) : null) as Record<
      string,
      unknown
    > | null,
  }));
}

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
    db = openDatabase(bb);
    store = new QuestionStore(db, bb);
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

  it("answers a pending durable form via store.answer (inline and queue paths)", async () => {
    const { host, store, send } = setup();
    await host.harness.callAgentTool("AskUserQuestion", input);
    expect(host.harness.pendingInteractions).toHaveLength(0);
    const threadId = "thread-test";
    const pending = store().pending(threadId)!;
    expect(pending.recoverable).toBe(true);
    const value = { answers: { q0: { selected: [], freeText: "Tomorrow" } } };
    await store().answer(threadId, pending.id, value);
    expect(send).toHaveBeenCalledTimes(1);
    expect(store().pending(threadId)).toBeNull();
    const history = await recorded(threadId);
    expect(history[0]?.status).toBe("answered");
    expect(
      history[0] &&
        "result" in history[0] &&
        history[0].result &&
        "answers" in history[0].result
        ? history[0].result.answers
        : undefined,
    ).toEqual({ "Ship it?": "Tomorrow" });
    await expect(store().answer(threadId, pending.id, value)).rejects.toThrow(
      "no longer pending",
    );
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
  it("survives plugin reload and delivers the answer without recovery details", async () => {
    const { host, send, plugin, store } = setup();
    await host.harness.callAgentTool("AskUserQuestion", input);
    expect(host.harness.pendingInteractions).toHaveLength(0);
    const threadId = "thread-test";
    const saved = store().pending(threadId)!;
    await host.harness.lifecycle.reload(plugin);
    expect(store().pending(threadId)).toEqual({ ...saved, recoverable: true });
    await store().answer(threadId, saved.id, {
      answers: { q0: { selected: [], freeText: "Ship tomorrow" } },
    });
    expect(send).toHaveBeenCalledOnce();
    const record = (await recorded(threadId))[0]!;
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
    expect((await recorded(threadId))[0]).toMatchObject({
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
    const threadId = "thread-test";
    for (const dismiss of [false, true]) {
      await host.harness.callAgentTool("AskUserQuestion", input);
      const pending = store().pending(threadId)!;
      if (dismiss) await store().recover(threadId, pending.id, null, true);
      else
        await store().answer(threadId, pending.id, {
          answers: { q0: { selected: [], freeText: "Yes" } },
        });
      expect(store().pending(threadId)).toBeNull();
      expect((await recorded(threadId))[0]).toMatchObject({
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
    expect((await recorded("thread"))[0]).toMatchObject({
      id,
      status: "dismissed",
      result: null,
    });
    // Repeating a client-side dismiss on an already dismissed question is an
    // idempotent no-op rather than an error.
    await expect(
      store().recover("thread", id, null, true),
    ).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    await host.harness.lifecycle.dispose();
  });

  it("treats recover(dismiss: true) as a no-op when message.dispatch already superseded the question", async () => {
    const { host, send, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1", {
      live: false,
    });
    expect(
      await store().onDispatch({
        thread: { id: "thread" },
        input: { text: "Continue with SQLite." },
      }),
    ).toBe(true);
    expect(store().pending("thread")).toBeNull();

    // The client's composer.onSubmitted handler races with message.dispatch;
    // it must succeed silently and keep the superseded outcome intact.
    await expect(
      store().recover("thread", id, null, true),
    ).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect((await recorded("thread"))[0]).toMatchObject({
      id,
      status: "superseded",
      result: null,
    });

    // Answering an already superseded question still rejects.
    await expect(
      store().recover(
        "thread",
        id,
        { answers: { q0: { selected: [], freeText: "Yes" } } },
        false,
      ),
    ).rejects.toThrow("no longer pending");
    // Dismissing an unknown question id still rejects.
    await expect(
      store().recover("thread", "unknown-id", null, true),
    ).rejects.toThrow("no longer pending");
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

  it("hides and restores a durable form without locking the composer", async () => {
    const { host, send, store } = setup();
    await host.harness.callAgentTool("AskUserQuestion", input);
    const threadId = "thread-test";
    const pending = store().pending(threadId)!;
    expect(pending).toMatchObject({
      recoverable: true,
      hidden: false,
    });

    await store().setHidden(threadId, pending.id, true);
    expect(send).not.toHaveBeenCalled();
    expect(store().pending(threadId)).toMatchObject({
      id: pending.id,
      recoverable: true,
      hidden: true,
    });

    await store().setHidden(threadId, pending.id, false);
    expect(store().pending(threadId)).toMatchObject({ hidden: false });
    await store().recover(threadId, pending.id, null, true);
    expect(send).not.toHaveBeenCalled();
    expect(store().pending(threadId)).toBeNull();
    expect((await recorded(threadId))[0]).toMatchObject({
      status: "dismissed",
    });
    await host.harness.lifecycle.dispose();
  });

  it("restores hidden state when cancelling a legacy live native waiter fails", async () => {
    const { host, store } = setup();
    const id = store().open("thread", buildInteractionPayload(input));
    host.harness.sdk.stub("threads.interactions.list", async () => [
      {
        id: "pint_live",
        origin: {
          kind: "plugin",
          pluginId: "workstreams",
          rendererId: "ask-user-question",
        },
        status: "pending",
        payload: { kind: "plugin", data: { durableId: id } },
      },
    ]);
    host.harness.sdk.stub("threads.interactions.cancel", async () => {
      throw new Error("offline");
    });

    await expect(store().setHidden("thread", id, true)).rejects.toThrow(
      "offline",
    );
    expect(store().pending("thread")).toMatchObject({
      recoverable: false,
      hidden: false,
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

  it("supersedes a pending question on dispatch and keeps the superseded outcome", async () => {
    const { host, store } = setup();
    await host.harness.callAgentTool("AskUserQuestion", input);
    const threadId = "thread-test";
    const pending = store().pending(threadId)!;
    store().attach(threadId, "pint_disp", { id: pending.id });

    expect(
      await store().onDispatch({
        thread: { id: threadId },
        input: { text: "[bb message from thread:thr_other]\nSkip this." },
      }),
    ).toBe(true);

    expect(store().pending(threadId)).toBeNull();
    expect(await store().atInteraction(threadId, "pint_disp")).toMatchObject({
      id: pending.id,
      status: "superseded",
      result: null,
    });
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
    expect((await recorded("thread"))[0]).toMatchObject({
      id,
      status: "superseded",
      result: null,
    });
    await host.harness.lifecycle.dispose();
  });

  it("keeps a question answerable when the user steers a message into the same turn", async () => {
    const { host, store, events, send } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(id);

    // The user sent "include screenshots in the PR" while t1 was running, so
    // that message belongs to t1 and does not pass the question by.
    events.current = [
      {
        seq: 3,
        createdAt: 300,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          target: { kind: "steer", expectedTurnId: "t1" },
          input: [{ type: "text", text: "Include screenshots in the PR." }],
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
    await store().recover(
      "thread",
      id,
      { answers: { q0: { selected: [], freeText: "Ship it" } } },
      false,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect((await recorded("thread"))[0]).toMatchObject({
      id,
      status: "answered",
    });

    // A steer into a later turn still passes a question from t1 by.
    const next = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(next);
    events.current = [
      {
        seq: 5,
        createdAt: 500,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          target: { kind: "steer", expectedTurnId: "t2" },
          input: [{ type: "text", text: "Include screenshots in the PR." }],
        },
      },
      ...events.current,
    ];
    expect(await store().onActive("thread")).toBe(true);
    expect(
      (await recorded("thread")).find((row) => row.id === next)?.status,
    ).toBe("superseded");
    await host.harness.lifecycle.dispose();
  });

  it("keeps a question open when an automatic delivery (such as a subagent completion) joined the same turn", async () => {
    const { host, store, events, send } = setup();
    const id = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(id);

    // A background subagent finished while t1 was still running, so BB delivered
    // its output into t1 as an automatic request before the card opened.
    events.current = [
      {
        seq: 3,
        createdAt: 300,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          target: { kind: "auto", expectedTurnId: "t1" },
          input: [{ type: "text", text: 'Subagent "Review pass" completed.' }],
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

    await store().recover(
      "thread",
      id,
      { answers: { q0: { selected: [], freeText: "Post review" } } },
      false,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect((await recorded("thread"))[0]).toMatchObject({
      id,
      status: "answered",
    });

    // An automatic delivery without a matching expectedTurnId still supersedes.
    const next = store().open("thread", buildInteractionPayload(input), "t1");
    store().interrupted(next);
    events.current = [
      {
        seq: 5,
        createdAt: 500,
        type: "client/turn/requested",
        scope: { kind: "thread" },
        data: {
          target: { kind: "auto", expectedTurnId: null },
          input: [{ type: "text", text: 'Subagent "Later pass" completed.' }],
        },
      },
      ...events.current,
    ];
    expect(await store().onActive("thread")).toBe(true);
    expect(
      (await recorded("thread")).find((row) => row.id === next)?.status,
    ).toBe("superseded");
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
    expect((await recorded("thread"))[0]).toMatchObject({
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
    const history = await recorded("thread");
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
    expect((await recorded("thread"))[0]).toMatchObject({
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
    expect((await recorded("legacy-thread"))[0]).toMatchObject({
      id: legacy,
      status: "superseded",
    });
    await host.harness.lifecycle.dispose();
  });
});

it.each([false, true])(
  "retains the identical full submission through reload (reloaded: %s)",
  async (reloaded) => {
    const { host: initialHost, plugin, store, send, events } = setup();
    let host = initialHost;
    const { original, submission, result } =
      await import("../../app/question/submission-fixture.ts");
    await host.harness.callAgentTool("AskUserQuestion", original);
    const threadId = "thread-test";
    const saved = store().pending(threadId)!;
    store().attach(threadId, "pint_sub");
    // Use same-project attachments so both paths preserve the exact references.
    const answer = JSON.parse(JSON.stringify(submission));
    for (const attachment of answer.answers.q2.attachments)
      attachment.projectId = "thread-project";
    if (reloaded) {
      host = await host.harness.lifecycle.reload(plugin);
    }
    await store().answer(threadId, saved.id, answer);
    expect(store().pending(threadId)).toBeNull();
    const history = (await recorded(threadId))[0]!;
    if (!("result" in history)) throw new Error("Expected a question record");
    expect(history.result).toMatchObject({
      questions: result.questions,
      answers: result.answers,
      submission: answer,
    });
    host = await host.harness.lifecycle.reload(plugin);
    expect(await store().atInteraction(threadId, "pint_sub")).toMatchObject({
      result: history.result,
    });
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
