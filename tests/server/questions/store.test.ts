import { createTestPluginHost } from "../test-host.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/server/db.ts";
import { QuestionStore } from "../../../src/server/questions/store.ts";
import { registerQuestionTool } from "../../../src/server/questions/tool.ts";
import { buildInteractionPayload } from "../../../src/server/questions/translate.ts";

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

  it.each([false, true])(
    "answers the active native waiter from the queue (dismiss: %s)",
    async (dismiss) => {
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
      host.harness.sdk.stub(
        "threads.interactions.cancel",
        async ({ interactionId }) => {
          host.harness.cancelInteraction(interactionId);
          return {};
        },
      );
      const value = { answers: { q0: { selected: [], freeText: "Tomorrow" } } };
      await store().answer(
        interaction.threadId,
        pending.id,
        dismiss ? null : value,
        dismiss,
      );
      await call;
      expect(send).not.toHaveBeenCalled();
      expect(store().pending(interaction.threadId)).toBeNull();
      const history = await store().history(interaction.threadId);
      expect(history[0]?.status).toBe(dismiss ? "dismissed" : "answered");
      if (!dismiss)
        expect(history[0]?.result?.answers).toEqual({ "Ship it?": "Tomorrow" });
      await expect(
        store().answer(interaction.threadId, pending.id, value, false),
      ).rejects.toThrow("no longer pending");
      await host.harness.lifecycle.dispose();
    },
  );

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
      store().answer("other-thread", id, null, true),
    ).rejects.toThrow("no longer pending");
    await expect(store().answer("thread", id, null, true)).rejects.toThrow(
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
    const result = (await store().history(threadId))[0]!.result;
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

  it("resolves normal answers and explicit dismissal without recovery messages", async () => {
    const { host, send, store } = setup();
    for (const dismiss of [false, true]) {
      const call = host.harness.callAgentTool("AskUserQuestion", input);
      await vi.waitFor(() =>
        expect(host.harness.pendingInteractions).toHaveLength(1),
      );
      const interaction = host.harness.pendingInteractions[0]!;
      if (dismiss) host.harness.cancelInteraction(interaction.id);
      else
        host.harness.submitInteraction(interaction.id, {
          answers: { q0: { selected: [], freeText: "Yes" } },
        });
      await call;
      expect(store().pending(interaction.threadId)).toBeNull();
      expect((await store().history(interaction.threadId))[0]).toMatchObject({
        status: dismiss ? "dismissed" : "answered",
      });
    }
    expect(send).not.toHaveBeenCalled();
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
    const result = await call;

    expect(cancel).toHaveBeenCalledWith({
      threadId,
      interactionId: interaction.id,
    });
    // The agent is told the user dismissed it, not that a decision was made.
    expect(JSON.stringify(result)).toContain(
      "The user dismissed the question without answering it",
    );
    // The question stays open and answerable, with its card dismissed.
    expect(store().pending(threadId)).toMatchObject({
      id,
      recoverable: true,
      hidden: true,
    });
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
      await store().answer(interaction.threadId, saved.id, answer, false);
    } else {
      host.harness.submitInteraction(interaction.id, answer);
      await call;
    }
    const history = (await store().history(interaction.threadId))[0]!;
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
    expect(reconstructed[0]!.result).toEqual(history.result);
    expect(await store().history("other-thread")).toEqual(reconstructed);
    await host.harness.lifecycle.dispose();
  },
);
