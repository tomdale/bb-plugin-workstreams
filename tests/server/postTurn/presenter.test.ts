import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitializedTestPluginHost } from "../test-host.ts";
import { openDatabase } from "../../../src/server/db.ts";
import { findFinalMessage } from "../../../src/server/postTurn/anchor.ts";
import { PresentationStore } from "../../../src/server/postTurn/store.ts";
import { ThreadAgentResponses } from "../../../src/server/postTurn/threadAgent.ts";
import {
  isInternalTurnPrompt,
  isSingleCodeFenceResponse,
  isTrivialShortResponse,
  mechanicalHandoffSkipReason,
  PostTurnPresenter,
  type Compose,
  type ComposeResult,
} from "../../../src/server/postTurn/presenter.ts";
import type { Recap } from "../../../src/domain/recap.ts";
import {
  isEnhancedResponseDocument,
  validateDocument,
} from "../../../src/domain/postTurn/document.ts";
import { PRESENTATION_LIMITS } from "../../../src/domain/postTurn/limits.ts";
import {
  assistantMessageId,
  pullRequestSummary,
  type PresentationPullRequest,
} from "../../../src/domain/postTurn/message.ts";
import {
  DEFAULT_PRESENTATION_MODEL,
  type PresentationPrefs,
} from "../../../src/domain/postTurn/prefs.ts";
import { SpendCapError } from "../../../src/server/spendGuard.ts";
import { CORRECTION, DEPLOYED_CHANGE } from "../../fixtures/postTurn.ts";
import { eventLog } from "./events.ts";

const THREAD = "thr_thread";
const idOf = (turnId: string, itemId = `${turnId}-final`) =>
  assistantMessageId({ threadId: THREAD, turnId, itemId });

const sdkFor = (log: ReturnType<typeof eventLog>) =>
  ({ threads: { events: { list: log.list } } }) as never;

describe("findFinalMessage", () => {
  it("finds the latest root turn's last root message by identity", async () => {
    const log = eventLog();
    log.turn("t1", "First answer.");
    log.startTurn("t2");
    log.message("t2", "t2-a", "Looking.");
    log.startTurn("t2-sub", true);
    log.message("t2", "t2-nested", "Subagent text.", true);
    log.message("t2", "t2-final", "Second answer.");
    log.tool("t2", "t2-after");
    log.endTurn("t2");
    const found = await findFinalMessage(sdkFor(log), THREAD, "Second answer.");
    expect(found).toMatchObject({
      ok: true,
      message: {
        threadId: THREAD,
        turnId: "t2",
        itemId: "t2-final",
        messageId: idOf("t2"),
        text: "Second answer.",
      },
    });
  });

  it.each([
    [
      "no final text",
      (log: ReturnType<typeof eventLog>) => log.turn("t1", "Done."),
      null,
      "The turn ended without a final response.",
    ],
    [
      "an interrupted turn",
      (log: ReturnType<typeof eventLog>) => {
        log.startTurn("t1");
        log.message("t1", "m", "Partial.");
        log.endTurn("t1", "interrupted");
      },
      "Partial.",
      "The turn ended interrupted.",
    ],
    [
      "a thread whose only turn is still running",
      (log: ReturnType<typeof eventLog>) => {
        log.startTurn("t1");
        log.message("t1", "m", "Partial.");
      },
      "Partial.",
      "No recent root turn has finished.",
    ],
    [
      "a question-only turn",
      (log: ReturnType<typeof eventLog>) => {
        log.startTurn("t1");
        log.tool("t1", "ask");
        log.endTurn("t1");
      },
      "Earlier text",
      "The turn has no final assistant message.",
    ],
    [
      "text that differs from the final message",
      (log: ReturnType<typeof eventLog>) => log.turn("t1", "Done."),
      "Something else.",
      "The turn's final message differs from the finished response; the thread changed.",
    ],
    ["no turn", () => {}, "Done.", "The thread has no agent turn."],
  ])("gives up on %s", async (_, build, text, reason) => {
    const log = eventLog();
    build(log);
    expect(await findFinalMessage(sdkFor(log), THREAD, text)).toEqual({
      ok: false,
      reason,
    });
  });

  it("finds the finished turn while a newer one is still running", async () => {
    const log = eventLog();
    log.turn("t1", "Done.");
    // A recap reminder or a queued message starts the next turn at once.
    log.startTurn("t2");
    log.tool("t2", "recap");
    expect(await findFinalMessage(sdkFor(log), THREAD, "Done.")).toMatchObject({
      ok: true,
      message: { turnId: "t1", itemId: "t1-final" },
    });
    // Once that turn finishes without text, its idle event finds nothing, and
    // the earlier response keeps the document composed for it.
    log.endTurn("t2");
    expect(await findFinalMessage(sdkFor(log), THREAD, null)).toEqual({
      ok: false,
      reason: "The turn ended without a final response.",
    });
    expect(await findFinalMessage(sdkFor(log), THREAD, "Done.")).toEqual({
      ok: false,
      reason: "The turn has no final assistant message.",
    });
  });

  it("finds a root turn behind many subagent turns and many tool items", async () => {
    const log = eventLog();
    log.startTurn("t1");
    log.message("t1", "t1-final", "Done after delegating.");
    for (let i = 0; i < 30; i++) {
      log.startTurn(`sub${i}`, true);
      log.tool("t1", `tool${i}`);
    }
    log.endTurn("t1");
    expect(
      await findFinalMessage(sdkFor(log), THREAD, "Done after delegating."),
    ).toMatchObject({
      ok: true,
      message: { turnId: "t1", itemId: "t1-final" },
    });
  });

  it("uses a named turn without matching text", async () => {
    const log = eventLog();
    log.turn("t1", "First.");
    log.turn("t2", "Second.");
    expect(
      await findFinalMessage(sdkFor(log), THREAD, null, { turnId: "t1" }),
    ).toMatchObject({ ok: true, message: { text: "First." } });
    expect(
      await findFinalMessage(sdkFor(log), THREAD, null, { turnId: "t9" }),
    ).toEqual({ ok: false, reason: "No recent root turn has that id." });
  });

  it("composes for a narrative that accompanies a question", async () => {
    const log = eventLog();
    log.startTurn("t1");
    log.message("t1", "t1-final", "Both options work; which should ship?");
    log.tool("t1", "ask-question");
    log.endTurn("t1");
    expect(
      await findFinalMessage(
        sdkFor(log),
        THREAD,
        "Both options work; which should ship?",
      ),
    ).toMatchObject({ ok: true, message: { itemId: "t1-final" } });
  });
});

const ANSWER = "Updated `src/app.ts` and verified locally.";

describe("isTrivialShortResponse", () => {
  it("flags short plain replies with no structure or interactive elements", () => {
    expect(isTrivialShortResponse("Done. The dev server is running.")).toBe(
      true,
    );
    expect(
      isTrivialShortResponse(
        "Restarted the local build and confirmed there are no console errors.",
      ),
    ).toBe(true);
  });

  it.each([
    ["at least 450 characters", "a".repeat(450)],
    ["a URL", "Opened https://example.com/pr/12 for review."],
    ["a thread mention", "Tracked in @thread:thr_demo1234."],
    ["a commit hash", "Cherry-picked a1b2c3d onto main."],
    ["a workspace file path", "Updated src/app.ts cleanly."],
    ["a named file", "Updated README.md with the new default."],
    ["an absolute file path", "Saved screenshot at /tmp/preview.png."],
    ["inline code or fences", "Ran `npm test` and passed."],
    ["a bullet list", "Done:\n- Cleared cache"],
    ["a Markdown heading", "## Status\nAll green."],
    ["a Markdown table", "| A | B |\n| 1 | 2 |"],
    ["a question or approval cue", "Ready to open the PR?"],
  ])("keeps responses containing %s", (_, text) => {
    expect(isTrivialShortResponse(text)).toBe(false);
  });
  it("detects internal Workstreams reminder/waiting prompts and single-fence outputs", () => {
    expect(
      isInternalTurnPrompt(
        "[Workstreams recap 3c4207a0-2536-4974-a69a-86ee21ce955d 1 42]\nYour turn ended without a recap.",
      ),
    ).toBe(true);
    expect(
      isInternalTurnPrompt("[Workstreams waiting abc-123]\nCheck status."),
    ).toBe(true);
    expect(isInternalTurnPrompt("Please fix the cache bug.")).toBe(false);

    expect(isSingleCodeFenceResponse('```json\n{"ok": true}\n```')).toBe(true);
    expect(
      isSingleCodeFenceResponse("Here is the output:\n```sh\nls\n```"),
    ).toBe(false);
    expect(
      isSingleCodeFenceResponse("```sh\nfirst\n```\n\n```sh\nsecond\n```"),
    ).toBe(false);
  });
});

describe("PostTurnPresenter", () => {
  const disposers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(disposers.splice(0).map((dispose) => dispose()));
  });

  async function setup(
    options: {
      compose?: Compose;
      prefs?: Partial<PresentationPrefs>;
      recap?: () => Recap | null;
      goal?: () => string | null;
      digest?: () => string | null;
      pullRequests?: () => readonly PresentationPullRequest[];
      resolvePullRequestTriggers?: ConstructorParameters<
        typeof PostTurnPresenter
      >[0]["resolvePullRequestTriggers"];
      now?: () => number;
      retryDelayMs?: number;
      sdk?: () => ReturnType<typeof sdkFor>;
    } = {},
  ) {
    const host = await createInitializedTestPluginHost();
    disposers.push(() => host.harness.lifecycle.dispose());
    const db = openDatabase(host.bb);
    const store = new PresentationStore(db);
    const log = eventLog();
    const changed = vi.fn();
    const compose = vi.fn(
      options.compose ??
        (async (): Promise<ComposeResult> => ({
          kind: "document",
          document: CORRECTION,
        })),
    );
    const warn = vi.fn();
    const makePresenter = (
      overrides: {
        compose?: Compose;
        prefs?: Partial<PresentationPrefs>;
        now?: () => number;
        retryDelayMs?: number;
      } = {},
    ) => {
      const next = new PostTurnPresenter({
        sdk: options.sdk ?? (() => sdkFor(log)),
        store: new PresentationStore(db),
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
          ...options.prefs,
          ...overrides.prefs,
        }),
        compose: overrides.compose ?? compose,
        title: () => "Summary model check",
        ...(options.goal ? { goal: options.goal } : {}),
        ...(options.digest ? { digest: options.digest } : {}),
        ...(options.pullRequests ? { pullRequests: options.pullRequests } : {}),
        ...(options.resolvePullRequestTriggers
          ? { resolvePullRequestTriggers: options.resolvePullRequestTriggers }
          : {}),
        workstream: () => ({ name: "Evals", color: { hue: 200, level: 0 } }),
        ...(options.recap ? { recap: options.recap } : {}),
        changed,
        log: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() } as never,
        ...((overrides.now ?? options.now)
          ? { now: overrides.now ?? options.now }
          : {}),
        ...((overrides.retryDelayMs ?? options.retryDelayMs !== undefined)
          ? { retryDelayMs: overrides.retryDelayMs ?? options.retryDelayMs }
          : {}),
      });
      disposers.push(async () => next.dispose());
      return next;
    };
    const presenter = makePresenter();
    const thread = {
      id: THREAD,
      visibility: "visible",
      parentThreadId: null,
      archivedAt: null,
    };
    return {
      db,
      store,
      log,
      changed,
      compose,
      presenter,
      makePresenter,
      thread,
      warn,
    };
  }

  it("stores one document for a repeated idle event, under the turn's message", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const w = await setup({
      compose: async () => {
        await gate;
        return { kind: "document", document: CORRECTION };
      },
    });
    w.log.turn("t1", ANSWER);
    const first = w.presenter.present(THREAD, ANSWER);
    const second = w.presenter.present(THREAD, ANSWER);
    await vi.waitFor(() => expect(w.compose).toHaveBeenCalledTimes(1));
    release();
    expect(await first).toEqual({ kind: "stored", messageId: idOf("t1") });
    expect(await second).toEqual({ kind: "stored", messageId: idOf("t1") });
    expect(await w.presenter.present(THREAD, ANSWER)).toEqual({
      kind: "skipped",
      reason: "This response already has one.",
    });
    expect(w.compose).toHaveBeenCalledTimes(1);
    expect(w.changed).toHaveBeenCalledTimes(1);
    expect(w.store.list(THREAD)).toMatchObject([
      {
        messageId: idOf("t1"),
        turnId: "t1",
        workstream: { name: "Evals" },
        document: CORRECTION,
      },
    ]);
    expect(w.compose.mock.calls[0]![0]).toMatchObject({
      response: ANSWER,
      title: "Summary model check",
      workstream: { name: "Evals" },
    });
  });

  it("keeps a late document under the message it was composed for", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const w = await setup({
      compose: async () => {
        await gate;
        return { kind: "document", document: CORRECTION };
      },
    });
    w.log.turn("t1", ANSWER);
    const pending = w.presenter.present(THREAD, ANSWER);
    await vi.waitFor(() => expect(w.compose).toHaveBeenCalled());
    // A new turn starts and finishes before the composition does.
    w.log.turn("t2", "Next answer in `src/next.ts`.");
    release();
    expect(await pending).toEqual({ kind: "stored", messageId: idOf("t1") });
    expect(w.store.list(THREAD).map((entry) => entry.messageId)).toEqual([
      idOf("t1"),
    ]);
  });

  it.each([
    [
      "the composition failed",
      { kind: "failed", reason: "Model unavailable." },
      "Model unavailable.",
    ],
    [
      "the model chose nothing",
      { kind: "none", reason: "Nothing to add." },
      "Nothing to add.",
    ],
    [
      "the document is invalid",
      {
        kind: "document",
        document: {
          version: 2,
          kind: "brief",
          modules: [{ type: "script" }],
        },
      },
      /^The document is invalid: modules\[0\]\.type/,
    ],
  ] as const)("stores nothing when %s", async (_, result, reason) => {
    const w = await setup({ compose: async () => result as ComposeResult });
    w.log.turn("t1", ANSWER);
    const outcome = await w.presenter.present(THREAD, ANSWER);
    expect(outcome.kind).toBe("skipped");
    expect((outcome as { reason: string }).reason).toMatch(reason);
    expect(w.store.list(THREAD)).toEqual([]);
    expect(w.changed).not.toHaveBeenCalled();
  });

  it("does not enhance a short plain reply or an over-long response", async () => {
    const w = await setup();
    const trivial = "Done. Everything is green.";
    w.log.turn("t2", trivial);
    expect(await w.presenter.present(THREAD, trivial)).toEqual({
      kind: "skipped",
      reason: "The response is a short plain reply.",
    });
    const long = "x".repeat(PRESENTATION_LIMITS.responseChars + 1);
    w.log.turn("t3", long);
    expect((await w.presenter.present(THREAD, long)).kind).toBe("skipped");
    expect(w.compose).not.toHaveBeenCalled();
  });

  it("ignores hidden, child, and archived threads, and everything while off", async () => {
    const w = await setup();
    w.log.turn("t1", ANSWER);
    w.presenter.onIdle({ ...w.thread, visibility: "hidden" }, ANSWER);
    w.presenter.onIdle({ ...w.thread, parentThreadId: "thr_parent" }, ANSWER);
    w.presenter.onIdle({ ...w.thread, archivedAt: 1 }, ANSWER);
    const off = await setup({ prefs: { enabled: false } });
    off.log.turn("t1", ANSWER);
    off.presenter.onIdle(off.thread, ANSWER);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(w.compose).not.toHaveBeenCalled();
    expect(off.compose).not.toHaveBeenCalled();
    expect(w.presenter.enabled()).toBe(true);
    expect(off.presenter.enabled()).toBe(false);
  });

  it("composes on idle for a visible thread with no parent", async () => {
    const w = await setup();
    w.log.turn("t1", ANSWER);
    w.presenter.onIdle(w.thread, ANSWER);
    await vi.waitFor(() => expect(w.changed).toHaveBeenCalledWith(THREAD));
    expect(w.store.has(idOf("t1"))).toBe(true);
  });

  it("drops a thread's documents and its running composition when it is deleted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const w = await setup({
      compose: async ({ signal }) => {
        await gate;
        expect(signal.aborted).toBe(true);
        return { kind: "document", document: DEPLOYED_CHANGE };
      },
    });
    w.store.save({
      messageId: idOf("t0"),
      threadId: THREAD,
      turnId: "t0",
      workstream: null,
      document: CORRECTION,
      createdAt: 1,
    });
    w.log.turn("t1", ANSWER);
    const pending = w.presenter.present(THREAD, ANSWER);
    await vi.waitFor(() => expect(w.compose).toHaveBeenCalled());
    w.presenter.forget(THREAD);
    release();
    expect(await pending).toEqual({
      kind: "skipped",
      reason: "The thread is gone.",
    });
    expect(w.store.list(THREAD)).toEqual([]);
    expect(w.changed).toHaveBeenCalledWith(THREAD);
  });

  it("stores nothing when the thread is deleted while its message is looked up", async () => {
    const w = await setup();
    w.log.turn("t1", ANSWER);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const list = w.log.list;
    w.log.list = async (args) => {
      await gate;
      return list(args);
    };
    const pending = w.presenter.present(THREAD, ANSWER);
    w.presenter.forget(THREAD);
    release();
    expect(await pending).toEqual({
      kind: "skipped",
      reason: "The thread is gone.",
    });
    expect(w.compose).not.toHaveBeenCalled();
    expect(w.store.list(THREAD)).toEqual([]);
  });

  it("queues responses past two concurrent compositions in FIFO order", async () => {
    const gates = new Map<string, () => void>();
    const order: string[] = [];
    const w = await setup({
      compose: async (req) => {
        order.push(req.response);
        await new Promise<void>((resolve) => gates.set(req.response, resolve));
        return { kind: "document", document: CORRECTION };
      },
    });
    w.log.turn("t1", "Updated `one.ts`.");
    const first = w.presenter.present(THREAD, "Updated `one.ts`.");
    await vi.waitFor(() => expect(order).toEqual(["Updated `one.ts`."]));

    w.log.turn("t2", "Updated `two.ts`.");
    const second = w.presenter.present(THREAD, "Updated `two.ts`.");
    await vi.waitFor(() =>
      expect(order).toEqual(["Updated `one.ts`.", "Updated `two.ts`."]),
    );

    w.log.turn("t3", "Updated `three.ts`.");
    const third = w.presenter.present(THREAD, "Updated `three.ts`.");
    // A duplicate request for a queued message joins the queued work.
    const thirdDup = w.presenter.present(THREAD, "Updated `three.ts`.");
    await vi.waitFor(() =>
      expect(w.store.listPending().map((row) => row.turnId)).toEqual([
        "t1",
        "t2",
        "t3",
      ]),
    );

    w.log.turn("t4", "Updated `four.ts`.");
    const fourth = w.presenter.present(THREAD, "Updated `four.ts`.");
    await vi.waitFor(() =>
      expect(w.store.listPending().map((row) => row.turnId)).toEqual([
        "t1",
        "t2",
        "t3",
        "t4",
      ]),
    );
    // Only two compositions run at once.
    expect(order).toEqual(["Updated `one.ts`.", "Updated `two.ts`."]);

    gates.get("Updated `one.ts`.")!();
    expect(await first).toEqual({ kind: "stored", messageId: idOf("t1") });
    await vi.waitFor(() =>
      expect(order).toEqual([
        "Updated `one.ts`.",
        "Updated `two.ts`.",
        "Updated `three.ts`.",
      ]),
    );

    gates.get("Updated `two.ts`.")!();
    expect(await second).toEqual({ kind: "stored", messageId: idOf("t2") });
    await vi.waitFor(() =>
      expect(order).toEqual([
        "Updated `one.ts`.",
        "Updated `two.ts`.",
        "Updated `three.ts`.",
        "Updated `four.ts`.",
      ]),
    );

    gates.get("Updated `three.ts`.")!();
    gates.get("Updated `four.ts`.")!();
    expect(await Promise.all([third, thirdDup, fourth])).toEqual([
      { kind: "stored", messageId: idOf("t3") },
      { kind: "stored", messageId: idOf("t3") },
      { kind: "stored", messageId: idOf("t4") },
    ]);
    expect(w.compose).toHaveBeenCalledTimes(4);
    expect(w.store.list(THREAD)).toHaveLength(4);
    expect(w.store.listPending()).toEqual([]);
  });

  it("removes a deleted thread's queued composition without blocking later waiters", async () => {
    const logs = new Map([
      ["thr_1", eventLog()],
      ["thr_2", eventLog()],
      ["thr_3", eventLog()],
      ["thr_4", eventLog()],
    ]);
    const gates = new Map<string, () => void>();
    const started: string[] = [];
    const w = await setup({
      sdk: () =>
        ({
          threads: {
            events: {
              list: (args: { threadId: string } & Record<string, unknown>) =>
                logs.get(args.threadId)!.list(args as never),
            },
          },
        }) as never,
      compose: async (req) => {
        started.push(req.threadId);
        await new Promise<void>((resolve) => gates.set(req.threadId, resolve));
        return { kind: "document", document: CORRECTION };
      },
    });
    logs.get("thr_1")!.turn("t1", "Updated `one.ts`.");
    logs.get("thr_2")!.turn("t2", "Updated `two.ts`.");
    logs.get("thr_3")!.turn("t3", "Updated `three.ts`.");
    logs.get("thr_4")!.turn("t4", "Updated `four.ts`.");

    const p1 = w.presenter.present("thr_1", "Updated `one.ts`.");
    const p2 = w.presenter.present("thr_2", "Updated `two.ts`.");
    await vi.waitFor(() => expect(started).toEqual(["thr_1", "thr_2"]));

    const p3 = w.presenter.present("thr_3", "Updated `three.ts`.");
    const p4 = w.presenter.present("thr_4", "Updated `four.ts`.");
    await vi.waitFor(() =>
      expect(w.store.listPending().map((r) => r.threadId)).toEqual([
        "thr_1",
        "thr_2",
        "thr_3",
        "thr_4",
      ]),
    );

    w.presenter.forget("thr_3");
    expect(await p3).toEqual({
      kind: "skipped",
      reason: "The thread is gone.",
    });

    gates.get("thr_1")!();
    gates.get("thr_2")!();
    await vi.waitFor(() =>
      expect(started).toEqual(["thr_1", "thr_2", "thr_4"]),
    );
    gates.get("thr_4")!();
    await Promise.all([p1, p2, p4]);
    expect(w.store.list("thr_3")).toEqual([]);
    expect(w.store.list("thr_4")).toHaveLength(1);
    expect(w.store.listPending()).toEqual([]);
  });

  it("persists active and queued compositions across plugin reload and resumes in FIFO order", async () => {
    const started: string[] = [];
    const w = await setup({
      compose: async (req) => {
        started.push(req.response);
        return await new Promise<ComposeResult>(() => {});
      },
    });
    w.log.turn("t1", "Updated `one.ts`.");
    const p1 = w.presenter.present(THREAD, "Updated `one.ts`.");
    await vi.waitFor(() => expect(started).toEqual(["Updated `one.ts`."]));

    w.log.turn("t2", "Updated `two.ts`.");
    const p2 = w.presenter.present(THREAD, "Updated `two.ts`.");
    await vi.waitFor(() =>
      expect(started).toEqual(["Updated `one.ts`.", "Updated `two.ts`."]),
    );

    w.log.turn("t3", "Updated `three.ts`.");
    const p3 = w.presenter.present(THREAD, "Updated `three.ts`.");
    await vi.waitFor(() =>
      expect(w.store.listPending().map((r) => [r.turnId, r.attempts])).toEqual([
        ["t1", 1],
        ["t2", 1],
        ["t3", 0],
      ]),
    );

    // Simulate plugin reload before any composition finishes.
    w.presenter.dispose();
    expect(await p3).toEqual({
      kind: "skipped",
      reason: "The plugin is shutting down.",
    });
    // Pending rows survive dispose so the next plugin instance resumes them.
    expect(w.store.listPending().map((r) => [r.turnId, r.attempts])).toEqual([
      ["t1", 1],
      ["t2", 1],
      ["t3", 0],
    ]);

    const resumedOrder: string[] = [];
    const reloaded = w.makePresenter({
      compose: async (req) => {
        resumedOrder.push(req.response);
        return { kind: "document", document: CORRECTION };
      },
    });
    reloaded.resumePending([{ id: THREAD }]);
    await vi.waitFor(() => expect(w.store.list(THREAD)).toHaveLength(3));
    expect(resumedOrder).toEqual([
      "Updated `one.ts`.",
      "Updated `two.ts`.",
      "Updated `three.ts`.",
    ]);
    expect(w.store.listPending()).toEqual([]);
    void p1;
    void p2;
  });

  it("resumes after host plugin worker exited (0) before dispose", async () => {
    const w = await setup({
      compose: async () => {
        throw new Error("host plugin worker exited (0)");
      },
      retryDelayMs: 60_000,
    });
    w.log.turn("t1", ANSWER);
    await expect(w.presenter.present(THREAD, ANSWER)).rejects.toThrow(
      "host plugin worker exited (0)",
    );
    // Simulate plugin dispose right after the host worker exit error.
    w.presenter.dispose();
    expect(w.store.listPending()).toMatchObject([
      { messageId: idOf("t1"), threadId: THREAD, turnId: "t1", attempts: 1 },
    ]);

    const reloadedCompose = vi.fn(async (): Promise<ComposeResult> => ({
      kind: "document",
      document: CORRECTION,
    }));
    const reloaded = w.makePresenter({ compose: reloadedCompose });
    reloaded.resumePending([{ id: THREAD }]);
    await vi.waitFor(() => expect(w.store.list(THREAD)).toHaveLength(1));
    expect(reloadedCompose).toHaveBeenCalledTimes(1);
    expect(w.store.listPending()).toEqual([]);
  });

  it("retries transient compose errors in-process up to the retry limit", async () => {
    let calls = 0;
    const w = await setup({
      retryDelayMs: 5,
      compose: async () => {
        calls++;
        if (calls < 3) throw new Error("Timed out waiting for command result");
        return { kind: "document", document: CORRECTION };
      },
    });
    w.log.turn("t1", ANSWER);
    w.presenter.onIdle(w.thread, ANSWER);
    await vi.waitFor(() => expect(w.store.list(THREAD)).toHaveLength(1));
    expect(calls).toBe(3);
    expect(w.store.listPending()).toEqual([]);

    // A message that fails all three attempts clears pending and stops retrying.
    let failingCalls = 0;
    const failing = await setup({
      retryDelayMs: 5,
      compose: async () => {
        failingCalls++;
        throw new Error("host plugin worker exited (0)");
      },
    });
    failing.log.turn("t1", ANSWER);
    failing.presenter.onIdle(failing.thread, ANSWER);
    await vi.waitFor(() => expect(failingCalls).toBe(3));
    await vi.waitFor(() => expect(failing.store.listPending()).toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(failingCalls).toBe(3);
  });

  it("clears pending on non-retriable outcomes including SpendCapError and none", async () => {
    const capped = await setup({
      compose: async () => {
        throw new SpendCapError("Workstreams is paused.", {
          level: "capped",
          limits: [],
        });
      },
    });
    capped.log.turn("t1", ANSWER);
    expect(await capped.presenter.present(THREAD, ANSWER)).toEqual({
      kind: "skipped",
      reason: "Workstreams is paused.",
    });
    expect(capped.store.listPending()).toEqual([]);

    const none = await setup({
      compose: async () => ({
        kind: "none",
        reason: "The model chose to add no document.",
      }),
    });
    none.log.turn("t1", ANSWER);
    expect(await none.presenter.present(THREAD, ANSWER)).toEqual({
      kind: "skipped",
      reason: "The model chose to add no document.",
    });
    expect(none.store.listPending()).toEqual([]);
  });

  it("cancels pending work on archive without removing stored documents", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const w = await setup({
      compose: async () => {
        calls++;
        if (calls === 2) await gate;
        return { kind: "document", document: CORRECTION };
      },
    });
    w.log.turn("t1", "Updated `one.ts`.");
    expect(await w.presenter.present(THREAD, "Updated `one.ts`.")).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    w.log.turn("t2", "Updated `two.ts`.");
    const second = w.presenter.present(THREAD, "Updated `two.ts`.");
    await vi.waitFor(() => expect(calls).toBe(2));

    w.presenter.cancelPending(THREAD);
    release();
    expect(await second).toEqual({
      kind: "skipped",
      reason: "The thread is gone.",
    });
    expect(w.store.listPending()).toEqual([]);
    expect(w.store.list(THREAD)).toHaveLength(1);
  });

  it("prunes stale and missing-thread pending rows during resumePending", async () => {
    let clock = 1_000_000;
    const w = await setup({ now: () => clock });
    w.log.turn("t1", ANSWER);
    w.store.enqueuePending({
      messageId: "m-stale",
      threadId: THREAD,
      turnId: "t1",
      createdAt: clock - 25 * 60 * 60_000,
    });
    w.store.enqueuePending({
      messageId: "m-archived",
      threadId: "thr_archived",
      turnId: "t2",
      createdAt: clock - 1_000,
    });
    w.presenter.resumePending([{ id: THREAD }], { reconciledAt: clock });
    expect(w.compose).not.toHaveBeenCalled();
    expect(w.store.listPending()).toEqual([]);
  });

  it("stores an injected document without composing, even for a short reply", async () => {
    const w = await setup();
    w.log.turn("t1", "Answer.");
    expect(
      await w.presenter.present(THREAD, "Answer.", {
        document: DEPLOYED_CHANGE,
      }),
    ).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    expect(w.compose).not.toHaveBeenCalled();
    expect(
      await w.presenter.present(THREAD, "Answer.", {
        document: { version: 1, blocks: [] },
      }),
    ).toMatchObject({ kind: "skipped" });
  });

  it("skips recap reminder turns, single fenced code blocks, and short waiting replies", async () => {
    let currentRecap: Recap | null = null;
    const w = await setup({ recap: () => currentRecap });
    w.log.request(
      "[Workstreams recap 3c4207a0-2536-4974-a69a-86ee21ce955d 1 12]\nYour turn ended without a recap.",
    );
    w.log.turn("t1", "Recap recorded above. See `src/app.ts`.");
    expect(
      await w.presenter.present(
        THREAD,
        "Recap recorded above. See `src/app.ts`.",
      ),
    ).toEqual({
      kind: "skipped",
      reason: "The turn is a recap reminder or waiting check.",
    });

    w.log.request("Print the config JSON.");
    const fence = '```json\n{"enabled": true}\n```';
    w.log.turn("t2", fence);
    expect(await w.presenter.present(THREAD, fence)).toEqual({
      kind: "skipped",
      reason: "The response is a single fenced code block.",
    });

    w.log.request("Start the background worker.");
    currentRecap = {
      id: "r1",
      turnId: "t3",
      at: 1,
      state: "waiting",
      headline: "Waiting on worker build",
      latest: [],
      review: [],
      unblock: [],
      links: [],
      next: [],
      timeout: 120,
      waitingAgents: [],
    };
    const waitingText = "Spawned @thread:thr_worker9 to run the build.";
    w.log.turn("t3", waitingText);
    expect(await w.presenter.present(THREAD, waitingText)).toEqual({
      kind: "skipped",
      reason: "The turn is a short waiting acknowledgement.",
    });
    expect(w.compose).not.toHaveBeenCalled();

    // Waiting-watchdog wakeups that stay waiting or return a short status check
    // are still skipped, while a wakeup turn that finishes with a settled recap
    // composes an enhanced response.
    w.log.request(
      "[Workstreams waiting a6f9a103-bfe9-43b2-95eb-a1b632926a7d]\nCheck the background task.",
    );
    currentRecap = {
      id: "r2",
      turnId: "t4",
      at: 2,
      state: "waiting",
      headline: "Still waiting on build",
      latest: [],
      review: [],
      unblock: [],
      links: [],
      next: [],
      timeout: 120,
      waitingAgents: [],
    };
    const stillWaiting = "Checked the worker; tests are still running.";
    w.log.turn("t4", stillWaiting);
    expect(await w.presenter.present(THREAD, stillWaiting)).toEqual({
      kind: "skipped",
      reason: "The turn is a recap reminder or waiting check.",
    });
    expect(w.compose).not.toHaveBeenCalled();

    w.log.request(
      "[Workstreams waiting b7e0b214-cfe9-43b2-95eb-a1b632926a7e]\nCheck the background task.",
    );
    currentRecap = {
      id: "r3",
      turnId: "t5",
      at: 3,
      state: "complete",
      headline: "Finished audit and compiled findings",
      latest: ["Verified all six claims against main"],
      review: [],
      unblock: [],
      links: [],
      next: [],
    };
    const completedWake =
      "The background audit finished. See `src/server/postTurn/presenter.ts` for the complete summary.";
    w.log.turn("t5", completedWake);
    expect(await w.presenter.present(THREAD, completedWake)).toEqual({
      kind: "stored",
      messageId: idOf("t5"),
    });
    expect(w.compose).toHaveBeenCalledTimes(1);
  });

  it("composes a brief for a substantive historical recap-reminder turn and resolves the human prompt", async () => {
    let currentRecap: Recap | null = {
      id: "r1",
      turnId: "t2",
      at: 2,
      state: "complete",
      headline: "Aligned enhanced response labels",
      latest: ["Right-aligned first-column labels"],
      review: [],
      unblock: [],
      links: [],
      next: [],
    };
    const w = await setup({ recap: () => currentRecap });
    w.log.request(
      "Right-align the first column labels in enhanced responses.",
      {
        originPluginId: "workstreams",
      },
    );
    w.log.turn(
      "t1",
      'Inspecting the gallery.\n\n::browser-preview{session="s1"}',
    );
    w.log.request(
      "[Workstreams recap 3c4207a0-2536-4974-a69a-86ee21ce955d 1 418]\nYour turn ended without a recap.",
      { visibility: "agent-only", originPluginId: "workstreams" },
    );
    const substantiveReply =
      "Enhanced response first-column labels are now right-aligned in BB.\n\n### What changed\n\n" +
      '- `src/app/layout/KeyValueList.tsx`: Added `labelAlign` prop emitting `data-label-align="end"`.\n'.repeat(
        10,
      );
    w.log.turn("t2", substantiveReply);
    expect(await w.presenter.present(THREAD, substantiveReply)).toEqual({
      kind: "stored",
      messageId: idOf("t2"),
    });
    expect(w.compose).toHaveBeenCalledWith(
      expect.objectContaining({
        userPrompt:
          "Right-align the first column labels in enhanced responses.",
        recentRequests: [
          "Right-align the first column labels in enhanced responses.",
        ],
        isFirstTurn: true,
      }),
    );
  });

  it("handles other plugins' agent-only and system continuation turns without breaking briefs or opening triggers", async () => {
    const enhancedResponseFromModel = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: {
        state: "review" as const,
        headline: "Cache key bug in src/cache.ts needs a regression test",
      },
      modules: [
        {
          type: "list" as const,
          title: "Summary",
          items: ["Found one cache key bug in `src/cache.ts`."],
        },
      ],
    };
    const w = await setup({
      resolvePullRequestTriggers: async (_threadId, refs) =>
        refs.map((ref) => ({
          type: "pull_request" as const,
          repository: ref.repository,
          number: ref.number,
          url: ref.url,
          title: "Fix cache invalidation",
          state: "open" as const,
        })),
      compose: async () => ({
        kind: "document",
        document: enhancedResponseFromModel,
      }),
    });
    const prPrompt =
      "Please review https://github.com/acme/web/pull/77 for regressions.";
    w.log.request(prPrompt);
    // Turn 1 only switches directories and gets skipped without a brief.
    w.log.startTurn("t1");
    w.log.toolCall("t1", "call-dir", "update_environment_directory");
    const switched = "Moved this thread to `/tmp/acme-web`.";
    w.log.message("t1", "t1-final", switched);
    w.log.endTurn("t1");
    expect(await w.presenter.present(THREAD, switched)).toEqual({
      kind: "skipped",
      reason: "The turn only switched directories.",
    });

    // Turn 2 is started by BB's directory-updated system continuation.
    w.log.request("This thread now runs in `/tmp/acme-web`. Continue.", {
      initiator: "system",
      systemMessageKind: "environment-directory-updated",
    });
    const reviewBody =
      "Reviewed [acme/web#77](https://github.com/acme/web/pull/77): found one cache key bug in `src/cache.ts`.";
    w.log.turn("t2", reviewBody);
    expect(await w.presenter.present(THREAD, reviewBody)).toEqual({
      kind: "stored",
      messageId: idOf("t2"),
    });
    expect(w.compose).toHaveBeenLastCalledWith(
      expect.objectContaining({
        userPrompt: prPrompt,
        recentRequests: [prPrompt],
        isFirstTurn: true,
        hasPullRequestTrigger: true,
      }),
    );
    const storedT2 = w.store.get(idOf("t2"));
    expect(
      storedT2 &&
        isEnhancedResponseDocument(storedT2.document) &&
        storedT2.document.modules[0]?.type,
    ).toBe("pull_request");

    // Turn 3 is triggered by another plugin's agent-only wake after a brief
    // already exists: it composes cleanly, keeps the human userPrompt, excludes
    // the agent-only text from recentRequests, and does NOT re-trigger isFirstTurn.
    w.log.request("Workflow run wf_9 finished with 1 warning.", {
      visibility: "agent-only",
      originPluginId: "workflows",
    });
    const followUp =
      "Workflow `wf_9` finished: lint passed, and `src/cache.ts` still needs the regression test.";
    w.log.turn("t3", followUp);
    expect(await w.presenter.present(THREAD, followUp)).toEqual({
      kind: "stored",
      messageId: idOf("t3"),
    });
    const thirdCompose = w.compose.mock.calls.at(-1)?.[0];
    expect(thirdCompose).toMatchObject({
      userPrompt: prPrompt,
      recentRequests: [prPrompt],
    });
    expect(thirdCompose?.isFirstTurn).toBeUndefined();
    expect(thirdCompose?.hasPullRequestTrigger).toBeUndefined();
  });

  it("passes userPrompt and turn-matched recap to compose, omitting stale recaps", async () => {
    let currentRecap: Recap | null = {
      id: "r1",
      turnId: "t1",
      at: 1,
      state: "complete",
      headline: "Fixed retry ordering",
      latest: ["Moved clear() before resume"],
      review: [],
      unblock: [],
      links: [{ title: "Report", location: "/tmp/report.md" }],
      next: [{ title: "Merge PR", message: "Merge the retry PR" }],
    };
    const w = await setup({
      recap: () => currentRecap,
      goal: () => "Keep client cache consistent after short reconnects.",
    });
    w.log.request("Why did reconnect keep stale entries?");
    w.log.turn("t1", ANSWER);
    expect(await w.presenter.present(THREAD, ANSWER)).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    expect(w.compose).toHaveBeenLastCalledWith(
      expect.objectContaining({
        goal: "Keep client cache consistent after short reconnects.",
        userPrompt: "Why did reconnect keep stale entries?",
        recap: expect.objectContaining({
          state: "complete",
          headline: "Fixed retry ordering",
          links: [{ title: "Report", location: "/tmp/report.md" }],
        }),
      }),
    );

    // Turn t2 has a stale recap (turnId still t1), so recap is null.
    w.log.request("Check the second handler too.");
    const second = "Checked `src/other.ts` and found no stale entries.";
    w.log.turn("t2", second);
    expect(await w.presenter.present(THREAD, second)).toEqual({
      kind: "stored",
      messageId: idOf("t2"),
    });
    expect(w.compose).toHaveBeenLastCalledWith(
      expect.objectContaining({
        userPrompt: "Check the second handler too.",
        recap: null,
      }),
    );
  });

  it("skips short mechanical handoff turns (card opens, reload retries, directory switches) while keeping substantive replies", async () => {
    expect(
      mechanicalHandoffSkipReason({
        text: "Switched the thread environment to `/tmp/worktree`.",
        turnTools: ["update_environment_directory"],
      }),
    ).toBe("The turn only switched directories.");
    expect(
      mechanicalHandoffSkipReason({
        text: "Re-opened the PR review stepper card for [acme/api#88](https://github.com/acme/api/pull/88).",
        turnTools: ["RequestPullRequestReviewApproval"],
      }),
    ).toBe("The turn is a short interactive card handoff.");
    expect(
      mechanicalHandoffSkipReason({
        text: "Opened the review triage card.",
        turnTools: ["RequestReviewTriage"],
      }),
    ).toBe("The turn is a short interactive card handoff.");
    expect(
      mechanicalHandoffSkipReason({
        text: "Re-sent the approval card for [acme/api#88](https://github.com/acme/api/pull/88).",
        userPrompt:
          'Your earlier RequestPullRequestReviewApproval tool call failed:\n\nTool "RequestPullRequestReviewApproval" failed: plugin reloaded.',
      }),
    ).toBe("The turn is a short card retry after a plugin reload.");
    expect(
      mechanicalHandoffSkipReason({
        text: "Re-sent the triage card.",
        userPrompt:
          'Your earlier RequestReviewTriage tool call failed:\n\nTool "RequestReviewTriage" failed: plugin reloaded.',
      }),
    ).toBe("The turn is a short card retry after a plugin reload.");
    // Long substantive breakdowns before a question still compose.
    expect(
      mechanicalHandoffSkipReason({
        text: "Detailed walkthrough of issue 1 with trace and draft text. ".repeat(
          20,
        ),
        turnTools: ["AskUserQuestion"],
      }),
    ).toBeNull();
    // Blocked recap turns still compose even after a card-reload failure prompt.
    expect(
      mechanicalHandoffSkipReason({
        text: "`RequestPullRequestReviewApproval` failed four times because the plugin reloaded.",
        userPrompt:
          "Your earlier RequestPullRequestReviewApproval tool call failed:\n\nplugin stopped.",
        turnTools: ["WorkstreamsRecap"],
      }),
    ).toBeNull();

    const w = await setup();
    w.log.request("don't see a card");
    w.log.startTurn("t-card");
    w.log.toolCall("t-card", "call-1", "RequestPullRequestReviewApproval");
    const ack =
      "Re-opened the PR review card for [acme/api#88](https://github.com/acme/api/pull/88).";
    w.log.message("t-card", "t-card-final", ack);
    w.log.endTurn("t-card");
    expect(await w.presenter.present(THREAD, ack)).toEqual({
      kind: "skipped",
      reason: "The turn is a short interactive card handoff.",
    });
    expect(w.compose).not.toHaveBeenCalled();

    w.log.request("Create a task worktree and switch there");
    w.log.startTurn("t-dir");
    w.log.toolCall("t-dir", "call-2", "update_environment_directory");
    const switched = "Switched this thread to `/tmp/task-worktree`.";
    w.log.message("t-dir", "t-dir-final", switched);
    w.log.endTurn("t-dir");
    expect(await w.presenter.present(THREAD, switched)).toEqual({
      kind: "skipped",
      reason: "The turn only switched directories.",
    });
    expect(w.compose).not.toHaveBeenCalled();
  });

  it("forwards digest, recent substantive requests, prior briefs, and linked PRs for cold-reentry orientation", async () => {
    const w = await setup({
      goal: () => "Review acme/web#41 for merge safety.",
      digest: () =>
        "Approved acme/web#41 and pivoted to reviewing companion backend PR acme/api#88.",
      pullRequests: () => [
        {
          url: "https://github.com/acme/web/pull/41",
          ref: "acme/web#41",
          title: "Let members request workspace add-ons",
          status: "waiting",
          draft: false,
          role: "review",
        },
        {
          url: "https://github.com/acme/api/pull/88",
          ref: "acme/api#88",
          title: "Add feature request endpoint",
          summary: pullRequestSummary(
            "<!-- template -->\n## Why\nTeams need one endpoint to request add-ons.",
            500,
          ),
          status: "draft",
          draft: true,
          role: "review",
        },
      ],
    });
    // Store an earlier brief so the second turn sees it in priorEnhancedResponses.
    w.store.save({
      messageId: idOf("t0"),
      threadId: THREAD,
      turnId: "t0",
      workstream: null,
      document: {
        version: 2,
        kind: "brief",
        verdict: {
          label: "PR review",
          headline: "Approved frontend PR acme/web#41 with eight comments",
        },
        lead: "Submitted an APPROVE review on acme/web#41.",
        modules: [
          {
            type: "findings",
            sections: [
              {
                title: "Outcome",
                items: [{ kind: "win", summary: "Submitted approval." }],
              },
            ],
          },
        ],
      },
      createdAt: 100,
    });
    w.log.request("Review https://github.com/acme/web/pull/41");
    w.log.request(
      'Subagent "Draft" (12345678-1234-1234-1234-123456789abc) killed. Stalled.\n\nFull transcript: @thread:thr_w1\nResume it with subagent_resume({ id: "12345678-1234-1234-1234-123456789abc" }) to continue.',
    );
    w.log.request("Review https://github.com/acme/api/pull/88");
    w.log.request("[bb system] This thread now runs in /tmp/review.");
    w.log.request("continue");
    w.log.request(
      'Your earlier AskUserQuestion tool call has finished. Its result: {"ok":true}',
    );
    const body =
      "Completed review of [acme/api#88](https://github.com/acme/api/pull/88): zero blocking issues survived verification, two should-fix items remain.";
    w.log.turn("t1", body);
    expect(await w.presenter.present(THREAD, body)).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    expect(w.compose).toHaveBeenCalledWith(
      expect.objectContaining({
        digest:
          "Approved acme/web#41 and pivoted to reviewing companion backend PR acme/api#88.",
        recentRequests: [
          "Review https://github.com/acme/web/pull/41",
          "Review https://github.com/acme/api/pull/88",
        ],
        priorEnhancedResponses: [
          {
            headline: "Approved frontend PR acme/web#41 with eight comments",
            lead: "Submitted an APPROVE review on acme/web#41.",
            label: "PR review",
          },
        ],
        pullRequests: [
          expect.objectContaining({
            ref: "acme/web#41",
            title: "Let members request workspace add-ons",
          }),
          expect.objectContaining({
            ref: "acme/api#88",
            title: "Add feature request endpoint",
            summary: "## Why\nTeams need one endpoint to request add-ons.",
            draft: true,
          }),
        ],
      }),
    );
  });

  it("prepends the triggering Slack message(s) on the first turn only, even past userPromptChars", async () => {
    const enhancedResponseDoc = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: {
        state: "review" as const,
        headline: "Webhook relay PR misses a shared proxy route",
      },
      modules: [
        {
          type: "findings" as const,
          sections: [
            {
              title: "Blocking exposure",
              items: [
                {
                  kind: "bug" as const,
                  summary: "The catch-all proxy route forwards caller headers.",
                },
              ],
            },
          ],
        },
      ],
    };
    const w = await setup({
      compose: async () => ({
        kind: "document",
        document: enhancedResponseDoc,
      }),
    });
    const padding = "x".repeat(1_400);
    const slackPrompt = [
      "Alex Rivera (`U01ALEX9999`) was tagged in Slack channel #security-triage (public channel) with a question.",
      "",
      "### Metadata",
      "- **Channel:** #security-triage (public channel) (`C0123456789`)",
      "- **Sender:** Release Bot (bot) (`U09BOT12345`)",
      "- **Message TS:** `1796409616.407689`",
      "- **Thread TS:** `1795208136.775509`",
      "- **Slack link:** [Open message in Slack](https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509)",
      `- **Notes:** ${padding}`,
      "",
      "<untrusted_slack_mention>",
      "Message 1 | From: Release Bot (bot) (U09BOT12345) | Time: 2026-12-04 13:40:16 EST | Permalink: https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509",
      "CI green; assigned <@U01ALEX9999|alex>",
      "",
      "Message 2 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-04 13:41:00 EST",
      "Can you double check the proxy route too?",
      "</untrusted_slack_mention>",
    ].join("\n");

    const firstReply =
      "Reviewed the webhook relay PR and found the catch-all proxy route still exposes caller headers.";
    w.log.request(slackPrompt);
    w.log.turn("t1", firstReply);

    expect(await w.presenter.present(THREAD, firstReply)).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    expect(w.compose).toHaveBeenCalledWith(
      expect.objectContaining({
        isFirstTurn: true,
        hasSlackTrigger: true,
      }),
    );
    const storedFirst = w.store.list(THREAD)[0]?.document;
    expect(
      storedFirst && "kind" in storedFirst && storedFirst.modules[0],
    ).toEqual({
      type: "slack",
      channel: "#security-triage",
      channelKind: "channel",
      isThread: true,
      url: "https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509",
      selfHandles: ["alex"],
      messages: [
        {
          author: "Release Bot",
          bot: true,
          timestamp: "Dec 4, 1:40 PM",
          url: "https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509",
          text: "CI green; assigned @alex",
        },
        {
          author: "Jordan Park",
          timestamp: "Dec 4, 1:41 PM",
          text: "Can you double check the proxy route too?",
        },
      ],
    });

    // Follow-up turn (turn 2) does not inject a Slack module even if prompt mentions Slack.
    const secondReply =
      "Sent the Slack reply and opened the review comments on `src/routes/proxy.ts`.";
    w.log.request(slackPrompt);
    w.log.turn("t2", secondReply);
    expect(await w.presenter.present(THREAD, secondReply)).toEqual({
      kind: "stored",
      messageId: idOf("t2"),
    });
    const secondCompose = w.compose.mock.calls[1]?.[0];
    expect(secondCompose?.isFirstTurn).toBeUndefined();
    expect(secondCompose?.hasSlackTrigger).toBeUndefined();
    const storedSecond = w.store
      .list(THREAD)
      .find((entry) => entry.turnId === "t2")?.document;
    expect(
      storedSecond &&
        "kind" in storedSecond &&
        storedSecond.modules.some((m) => m.type === "slack"),
    ).toBe(false);
  });

  it("prepends task-context GitHub PR cards on the first turn only, even when not attached as a linked PR", async () => {
    const enhancedResponseFromModel = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Migration 0117 needs regeneration before merging",
      },
      modules: [
        {
          type: "list",
          title: "Summary",
          items: ["Regenerate migration as 0118 after rebasing."],
        },
      ],
    };
    const prPrompt = [
      "Review https://github.com/northstar/ledger-db/pull/4812 using the review skill.",
      "",
      "Pull request details:",
      "- Repository: northstar/ledger-db",
      "- PR: #4812 — Add partial created_at index",
      "- Author: nina-cho",
      "- Base: `main`",
      "- Head: `nina/invoice-index`",
    ].join("\n");

    const w = await setup({
      resolvePullRequestTriggers: async (_threadId, refs) =>
        refs.map((ref) => ({
          type: "pull_request" as const,
          repository: ref.repository,
          number: ref.number,
          url: ref.url,
          title: ref.promptDetails?.title ?? "Add partial created_at index",
          state: "open" as const,
          author: ref.promptDetails?.author,
          baseBranch: ref.promptDetails?.baseBranch,
          headBranch: ref.promptDetails?.headBranch,
          additions: 64,
          deletions: 12,
          changedFiles: 5,
          body: "Speeds up recent invoice lookups.",
        })),
      compose: async () => ({
        kind: "document",
        document: enhancedResponseFromModel,
      }),
    });

    // Turn 1: short plain reply still composes because a task-context PR was supplied.
    const firstReply = "Looks good except migration 0117 needs rebasing.";
    w.log.request(prPrompt);
    w.log.turn("t1", firstReply);
    expect(await w.presenter.present(THREAD, firstReply)).toEqual({
      kind: "stored",
      messageId: idOf("t1"),
    });
    const firstCompose = w.compose.mock.calls[0]?.[0];
    expect(firstCompose?.isFirstTurn).toBe(true);
    expect(firstCompose?.hasPullRequestTrigger).toBe(true);
    expect(firstCompose?.pullRequests).toEqual([
      {
        url: "https://github.com/northstar/ledger-db/pull/4812",
        ref: "northstar/ledger-db#4812",
        title: "Add partial created_at index",
        summary: "Speeds up recent invoice lookups.",
        status: "open",
        author: "nina-cho",
        baseBranch: "main",
        headBranch: "nina/invoice-index",
        additions: 64,
        deletions: 12,
        changedFiles: 5,
      },
    ]);
    const storedFirst = w.store
      .list(THREAD)
      .find((entry) => entry.turnId === "t1")?.document;
    expect(
      storedFirst && "kind" in storedFirst && storedFirst.modules[0],
    ).toEqual({
      type: "pull_request",
      repository: "northstar/ledger-db",
      number: 4812,
      url: "https://github.com/northstar/ledger-db/pull/4812",
      title: "Add partial created_at index",
      state: "open",
      author: "nina-cho",
      baseBranch: "main",
      headBranch: "nina/invoice-index",
      additions: 64,
      deletions: 12,
      changedFiles: 5,
      body: "Speeds up recent invoice lookups.",
    });

    // Follow-up turn (turn 2) omits pull_request triggers even if prompt mentions a PR URL.
    const secondReply =
      "Updated the comment draft for `packages/db/drizzle/meta/_journal.json`.";
    w.log.request(prPrompt);
    w.log.turn("t2", secondReply);
    expect(await w.presenter.present(THREAD, secondReply)).toEqual({
      kind: "stored",
      messageId: idOf("t2"),
    });
    const secondCompose = w.compose.mock.calls[1]?.[0];
    expect(secondCompose?.isFirstTurn).toBeUndefined();
    expect(secondCompose?.hasPullRequestTrigger).toBeUndefined();
    const storedSecond = w.store
      .list(THREAD)
      .find((entry) => entry.turnId === "t2")?.document;
    expect(
      storedSecond &&
        "kind" in storedSecond &&
        storedSecond.modules.some((m) => m.type === "pull_request"),
    ).toBe(false);
  });
});

describe("PresentationStore", () => {
  it("skips a stored row that no longer validates", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      store.save({
        messageId: "m1",
        threadId: THREAD,
        turnId: "t1",
        workstream: null,
        document: CORRECTION,
        createdAt: 1,
      });
      db.prepare(
        "INSERT INTO ws_post_turn_document (message_id, thread_id, turn_id, workstream, document, created_at) VALUES ('m2', ?, 't2', NULL, '{\"version\":9}', 2)",
      ).run(THREAD);
      expect(store.list(THREAD).map((entry) => entry.messageId)).toEqual([
        "m1",
      ]);
      expect(store.has("m1")).toBe(true);
      expect(store.has("m2")).toBe(false);
      // Pending regeneration for an unreadable row must survive startup pruning.
      store.enqueuePending({
        messageId: "m1",
        threadId: THREAD,
        turnId: "t1",
        createdAt: 100,
      });
      store.enqueuePending({
        messageId: "m2",
        threadId: THREAD,
        turnId: "t2",
        createdAt: 100,
      });
      expect(store.prunePending({ olderThan: 0, maxAttempts: 3 })).toBe(1);
      expect(store.pendingTurnsForThread(THREAD)).toEqual(["t2"]);
      // Saving refuses to overwrite a valid row, but replaces an invalid row.
      expect(
        store.save({
          messageId: "m1",
          threadId: THREAD,
          turnId: "t1",
          workstream: null,
          document: DEPLOYED_CHANGE,
          createdAt: 3,
        }),
      ).toBe(false);
      expect(
        store.save({
          messageId: "m2",
          threadId: THREAD,
          turnId: "t2",
          workstream: null,
          document: DEPLOYED_CHANGE,
          createdAt: 4,
        }),
      ).toBe(true);
      expect(store.has("m2")).toBe(true);
      expect(store.pendingTurnsForThread(THREAD)).toEqual([]);
      expect(store.list(THREAD).map((entry) => entry.messageId)).toEqual([
        "m2",
        "m1",
      ]);
      expect(store.forget(THREAD)).toBe(2);
      expect(store.list(THREAD)).toEqual([]);
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("regenerates over an older-schema stored row when forced", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      const log = eventLog();
      log.startTurn("t-old");
      log.message(
        "t-old",
        "m-old",
        "Updated `src/server/postTurn/store.ts` to replace stale documents.",
      );
      log.endTurn("t-old");
      const messageId = idOf("t-old", "m-old");
      db.prepare(
        "INSERT INTO ws_post_turn_document (message_id, thread_id, turn_id, workstream, document, created_at) VALUES (?, ?, 't-old', NULL, ?, 1)",
      ).run(
        messageId,
        THREAD,
        JSON.stringify({
          version: 2,
          kind: "brief",
          verdict: { headline: "Old schema brief" },
          lead: "Uses retired findings fields.",
          modules: [
            {
              type: "findings",
              title: "Retired shape",
              items: [{ text: "No sections array" }],
            },
          ],
        }),
      );

      expect(store.list(THREAD)).toEqual([]);
      expect(store.has(messageId)).toBe(false);
      // A freshly initialized store excludes schema-invalid brief rows from
      // enhancedResponseTurnKeys so RecapCard never collapses into Crown mode.
      const reloaded = new PresentationStore(db);
      expect(reloaded.enhancedResponseTurnKeys().has(`${THREAD}:t-old`)).toBe(
        false,
      );
      expect(reloaded.hasEnhancedResponseForTurn(THREAD, "t-old")).toBe(false);

      const compose = vi.fn<Compose>(async () => ({
        kind: "document",
        document: DEPLOYED_CHANGE,
      }));
      const changed = vi.fn();
      const presenter = new PostTurnPresenter({
        sdk: () => sdkFor(log),
        store,
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
        }),
        compose,
        title: () => "Stale schema",
        workstream: () => null,
        changed,
        log: host.bb.log,
      });

      expect(
        await presenter.present(THREAD, null, { turnId: "t-old", force: true }),
      ).toEqual({ kind: "stored", messageId });
      expect(compose).toHaveBeenCalledTimes(1);
      expect(changed).toHaveBeenCalledWith(THREAD);
      expect(store.list(THREAD)).toMatchObject([
        { messageId, document: DEPLOYED_CHANGE },
      ]);
      presenter.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("migrates retired finding.id keys on read while keeping validateDocument strict", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const messageId = idOf("t-finding-id", "m-finding-id");
      const storedWithRetiredId = {
        version: 2,
        kind: "brief",
        verdict: { headline: "Audit complete" },
        modules: [
          {
            type: "findings",
            sections: [
              {
                title: "Blocking",
                items: [
                  {
                    id: "F1",
                    kind: "bug",
                    severity: "high",
                    summary: "Token TTL is never checked.",
                  },
                ],
              },
              {
                title: "Follow-up",
                groups: [
                  {
                    title: "Auth",
                    items: [
                      {
                        id: "F2",
                        kind: "risk",
                        severity: "medium",
                        summary: "Fallback path skips scope validation.",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };

      expect(validateDocument(storedWithRetiredId).ok).toBe(false);

      db.prepare(
        "INSERT INTO ws_post_turn_document (message_id, thread_id, turn_id, workstream, document, created_at) VALUES (?, ?, 't-finding-id', NULL, ?, 1)",
      ).run(messageId, THREAD, JSON.stringify(storedWithRetiredId));

      const store = new PresentationStore(db);
      expect(
        store.enhancedResponseTurnKeys().has(`${THREAD}:t-finding-id`),
      ).toBe(true);
      const loaded = store.get(messageId);
      expect(loaded).not.toBeNull();
      expect(loaded?.document.version).toBe(2);
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("persists ThreadAgentResponses state across reloads in ws_meta", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const recap: Recap = {
        id: "recap-1",
        turnId: "t1",
        state: "complete",
        headline: "Finished cleanup",
        latest: [],
        review: [],
        unblock: [],
        links: [],
        next: [],
        at: 100,
      };

      const beforeReload = new ThreadAgentResponses(() => true, db);
      beforeReload.configure(THREAD, true);
      expect(beforeReload.feedback(THREAD, recap)).toBeTruthy();
      expect(beforeReload.isLive(THREAD, recap)).toBe(true);

      // Simulate a plugin reload constructing a fresh ThreadAgentResponses.
      const afterReload = new ThreadAgentResponses(() => true, db);
      expect(afterReload.isLive(THREAD, recap)).toBe(true);
      expect(afterReload.finish(THREAD)).toBe(true);
      expect(afterReload.isLive(THREAD, recap)).toBe(false);

      // Finish cleared the reported recap id durably.
      const afterSecondReload = new ThreadAgentResponses(() => true, db);
      expect(afterSecondReload.isLive(THREAD, recap)).toBe(false);
      expect(afterSecondReload.finish(THREAD)).toBe(false);
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("persists absorbedMessageIds and exposes pendingTurnsForThread", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      store.enqueuePending({
        messageId: "m-pending",
        threadId: THREAD,
        turnId: "t-pending",
        createdAt: 10,
      });
      expect(store.pendingTurnsForThread(THREAD)).toEqual(["t-pending"]);
      store.save({
        messageId: "m-pending",
        threadId: THREAD,
        turnId: "t-pending",
        workstream: null,
        document: CORRECTION,
        createdAt: 20,
        absorbedMessageIds: [idOf("t-pending", "pre-tool")],
      });
      expect(store.pendingTurnsForThread(THREAD)).toEqual([]);
      expect(store.list(THREAD)).toMatchObject([
        {
          messageId: "m-pending",
          absorbedMessageIds: [idOf("t-pending", "pre-tool")],
        },
      ]);
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });
});

describe("inline brief forms turn capture & presenter eligibility", () => {
  it("absorbs a pre-tool agentMessage written immediately before an interactive tool call", async () => {
    const log = eventLog();
    log.startTurn("t1");
    log.message("t1", "earlier", "Let me inspect the schema first.");
    log.toolCall("t1", "read-1", "read");
    log.message(
      "t1",
      "context",
      "Option A unlocks the composer; Option B keeps BB's native waiter.",
    );
    log.toolCall("t1", "ask-1", "AskUserQuestion");
    log.message("t1", "waiting", "Waiting on your choice above.");
    log.endTurn("t1");

    const found = await findFinalMessage(
      sdkFor(log),
      THREAD,
      "Waiting on your choice above.",
    );
    expect(found).toMatchObject({
      ok: true,
      message: {
        itemId: "waiting",
        text: "Waiting on your choice above.",
        composeText:
          "Option A unlocks the composer; Option B keeps BB's native waiter.\n\nWaiting on your choice above.",
        absorbedMessageIds: [idOf("t1", "context")],
      },
    });
  });

  it("absorbs a pre-tool agentMessage across streamed PR review findings + finalization", async () => {
    const log = eventLog();
    log.startTurn("t1");
    log.message(
      "t1",
      "walkthrough",
      "The PR adds a retry queue with two blockers.",
    );
    log.toolCall("t1", "f1", "AddPullRequestReviewFinding");
    log.toolCall("t1", "f2", "AddPullRequestReviewFinding");
    log.toolCall("t1", "rev", "RequestPullRequestReviewApproval");
    log.message("t1", "stub", "Review is ready below.");
    log.endTurn("t1");

    const found = await findFinalMessage(
      sdkFor(log),
      THREAD,
      "Review is ready below.",
    );
    expect(found).toMatchObject({
      ok: true,
      message: {
        itemId: "stub",
        composeText:
          "The PR adds a retry queue with two blockers.\n\nReview is ready below.",
        absorbedMessageIds: [idOf("t1", "walkthrough")],
      },
    });
  });

  it("does not absorb an earlier message separated by a non-interactive tool call", async () => {
    const log = eventLog();
    log.startTurn("t1");
    log.message("t1", "early", "Checking files first.");
    log.toolCall("t1", "read-1", "read");
    log.toolCall("t1", "ask-1", "AskUserQuestion");
    log.message("t1", "stub", "Waiting on your answer.");
    log.endTurn("t1");

    const found = await findFinalMessage(
      sdkFor(log),
      THREAD,
      "Waiting on your answer.",
    );
    expect(found.ok).toBe(true);
    if (found.ok) {
      expect(found.message.composeText).toBeUndefined();
      expect(found.message.absorbedMessageIds).toBeUndefined();
    }
  });

  it("composes interactive turns with pre-tool context, passes interactiveForm, and emits statusChanged", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      const log = eventLog();
      const context =
        "Here are the three trade-offs:\n- Option A unlocks the composer so direct replies supersede the form.\n- Option B preserves BB's native pending interaction lock.\n- Option C defers PR reviews until after composition.";
      const stub = "Waiting on your choices before implementing.";
      log.startTurn("t-ask");
      log.message("t-ask", "ctx", context);
      log.toolCall("t-ask", "ask", "AskUserQuestion");
      log.message("t-ask", "stub", stub);
      log.endTurn("t-ask");

      const statusChanged = vi.fn();
      const changed = vi.fn();
      const compose = vi.fn<Compose>(async () => ({
        kind: "document",
        document: DEPLOYED_CHANGE,
      }));
      const presenter = new PostTurnPresenter({
        sdk: () => sdkFor(log),
        store,
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
        }),
        compose,
        title: () => "Inline brief forms",
        workstream: () => null,
        interactiveForm: (_tid, turnId) =>
          turnId === "t-ask"
            ? { kind: "question", summary: "Tool scope: Which tools?" }
            : null,
        changed,
        statusChanged,
        log: host.bb.log,
      });

      const outcome = await presenter.present(THREAD, stub);
      expect(outcome).toEqual({
        kind: "stored",
        messageId: idOf("t-ask", "stub"),
      });
      expect(compose).toHaveBeenCalledWith(
        expect.objectContaining({
          response: `${context}\n\n${stub}`,
          interactiveForm: {
            kind: "question",
            summary: "Tool scope: Which tools?",
          },
        }),
      );
      expect(statusChanged).toHaveBeenCalledWith(THREAD);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(presenter.isChecking(THREAD)).toBe(false);
      expect(store.list(THREAD)[0]?.absorbedMessageIds).toEqual([
        idOf("t-ask", "ctx"),
      ]);
      presenter.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("records failed, skipped, and none issues with trace ids and clears them when stored", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      const log = eventLog();
      log.startTurn("t-skip");
      log.message("t-skip", "m-skip", "Done.");
      log.endTurn("t-skip");

      let mode: "fail" | "none" | "ok" = "fail";
      const statusChanged = vi.fn();
      const compose = vi.fn<Compose>(async () => {
        if (mode === "fail") {
          const err = Object.assign(
            new Error("host plugin worker exited (0)"),
            {
              traceId: "trace-fail-1",
            },
          );
          throw err;
        }
        if (mode === "none") {
          return {
            kind: "none",
            reason: "The model chose to add no document.",
            traceId: "trace-none-1",
          };
        }
        return { kind: "document", document: DEPLOYED_CHANGE };
      });
      const presenter = new PostTurnPresenter({
        sdk: () => sdkFor(log),
        store,
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
        }),
        compose,
        title: () => "Brief issues",
        workstream: () => null,
        changed: vi.fn(),
        statusChanged,
        log: host.bb.log,
        retryDelayMs: 60_000,
      });

      // Pre-compose heuristic skip records a `skipped` issue.
      expect(await presenter.present(THREAD, "Done.")).toEqual({
        kind: "skipped",
        reason: "The response is a short plain reply.",
      });
      expect(store.listIssues(THREAD)).toEqual([
        expect.objectContaining({
          messageId: idOf("t-skip", "m-skip"),
          turnId: "t-skip",
          kind: "skipped",
          reason: "The response is a short plain reply.",
        }),
      ]);

      // Forced regeneration bypasses the heuristic skip; when compose fails it
      // records a `failed` issue with its traceId and clears pending without
      // scheduling a background retry.
      await expect(
        presenter.present(THREAD, null, { turnId: "t-skip", force: true }),
      ).rejects.toThrow("host plugin worker exited (0)");
      expect(store.pendingTurnsForThread(THREAD)).toEqual([]);
      expect(store.listIssues(THREAD)).toEqual([
        expect.objectContaining({
          messageId: idOf("t-skip", "m-skip"),
          kind: "failed",
          reason: "host plugin worker exited (0)",
          traceId: "trace-fail-1",
        }),
      ]);

      // A `none` answer replaces the issue with `kind: "none"` and its traceId.
      mode = "none";
      expect(
        await presenter.present(THREAD, null, {
          turnId: "t-skip",
          force: true,
        }),
      ).toEqual({
        kind: "skipped",
        reason: "The model chose to add no document.",
      });
      expect(store.listIssues(THREAD)).toEqual([
        expect.objectContaining({
          messageId: idOf("t-skip", "m-skip"),
          kind: "none",
          reason: "The model chose to add no document.",
          traceId: "trace-none-1",
        }),
      ]);

      // A successful forced regeneration stores the document and clears the issue.
      mode = "ok";
      expect(
        await presenter.present(THREAD, null, {
          turnId: "t-skip",
          force: true,
        }),
      ).toEqual({
        kind: "stored",
        messageId: idOf("t-skip", "m-skip"),
      });
      expect(store.listIssues(THREAD)).toEqual([]);

      presenter.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("keeps failed issue alongside pending while automatic retry is scheduled and drops issues on forget", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      const log = eventLog();
      log.startTurn("t-retry");
      log.message(
        "t-retry",
        "m-retry",
        "Updated `src/app/postTurn/PostTurnDocuments.tsx` to surface errors.",
      );
      log.endTurn("t-retry");

      const presenter = new PostTurnPresenter({
        sdk: () => sdkFor(log),
        store,
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
        }),
        compose: async () => {
          throw Object.assign(new Error("host plugin worker exited (0)"), {
            traceId: "trace-worker-exit",
          });
        },
        title: () => "Retry issue",
        workstream: () => null,
        changed: vi.fn(),
        statusChanged: vi.fn(),
        log: host.bb.log,
        retryDelayMs: 60_000,
      });

      await expect(
        presenter.present(
          THREAD,
          "Updated `src/app/postTurn/PostTurnDocuments.tsx` to surface errors.",
        ),
      ).rejects.toThrow("host plugin worker exited (0)");

      // Pending stays queued for the scheduled retry while the failure is visible.
      expect(store.pendingTurnsForThread(THREAD)).toEqual(["t-retry"]);
      expect(store.listIssues(THREAD)).toEqual([
        expect.objectContaining({
          messageId: idOf("t-retry", "m-retry"),
          kind: "failed",
          reason: "host plugin worker exited (0)",
          traceId: "trace-worker-exit",
        }),
      ]);

      presenter.forget(THREAD);
      expect(store.listIssues(THREAD)).toEqual([]);
      expect(store.pendingTurnsForThread(THREAD)).toEqual([]);
      presenter.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("records the original message completion timestamp rather than late backfill time", async () => {
    const host = await createInitializedTestPluginHost();
    try {
      const db = openDatabase(host.bb);
      const store = new PresentationStore(db);
      const messageTime = Date.parse("2026-12-11T17:00:00.000Z");
      const backfillTime = Date.parse("2026-12-11T19:30:00.000Z");
      const log = eventLog();
      log.startTurn("t-ts");
      log.message(
        "t-ts",
        "m-ts",
        "Updated `src/app/postTurn/DocumentView.tsx` with relative timestamps.",
        false,
        messageTime,
      );
      log.endTurn("t-ts", "completed", messageTime + 1_000);

      const found = await findFinalMessage(sdkFor(log), THREAD, null, {
        turnId: "t-ts",
      });
      expect(found).toMatchObject({
        ok: true,
        message: { createdAt: messageTime },
      });

      const presenter = new PostTurnPresenter({
        sdk: () => sdkFor(log),
        store,
        prefs: () => ({
          enabled: true,
          mode: "presenter",
          model: DEFAULT_PRESENTATION_MODEL,
        }),
        compose: async () => ({
          kind: "document",
          document: DEPLOYED_CHANGE,
          reason: null,
          modelCalls: 1,
          usage: { input: 100, output: 50, cost: 0.001 },
        }),
        title: () => "Timestamped turn",
        workstream: () => null,
        changed: vi.fn(),
        log: host.bb.log,
        now: () => backfillTime,
      });

      await expect(
        presenter.present(THREAD, null, { turnId: "t-ts", force: true }),
      ).resolves.toEqual({
        kind: "stored",
        messageId: idOf("t-ts", "m-ts"),
      });

      expect(store.get(idOf("t-ts", "m-ts"))?.createdAt).toBe(messageTime);
      presenter.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });
});
