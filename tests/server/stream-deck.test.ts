import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import {
  parseStreamDeckSnapshot,
  STREAM_DECK_CHANNEL,
  STREAM_DECK_ROUTES,
  type StreamDeckSnapshot,
} from "../../src/domain/streamDeck.ts";
import { StreamDeckFeed } from "../../src/server/streamDeck.ts";
import { workstreamColorHex } from "../../src/domain/workstreamColor.ts";
import { workstreamHue } from "../../src/domain/workstreamHue.ts";
import type { PrefsPatch } from "../../src/domain/prefs.ts";

const worlds: Awaited<ReturnType<typeof fakeWorld>>[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const w of worlds.splice(0)) await w.harness.lifecycle.dispose();
});

async function world(prefs?: PrefsPatch) {
  const w = await fakeWorld(prefs ? { prefs } : {});
  worlds.push(w);
  const opened: unknown[] = [];
  w.harness.inspection.sdk.stub("threads.open", async (args: never) => {
    opened.push(args);
    return { delivered: 1 };
  });
  const watchers = new Set<() => void>();
  w.harness.inspection.sdk.stub(
    "subscribe",
    (args: { callback: () => void }) => {
      watchers.add(args.callback);
      return () => watchers.delete(args.callback);
    },
  );
  const now = Date.now();
  const section = w.addSection("Workstreams › Stream Deck");
  w.addThread("ask", {
    title: "Choosing key layout",
    sectionId: section.id,
    latestAttentionAt: now - 5_000,
    lastReadAt: now - 10_000,
    hasPendingInteraction: true,
  } as never);
  w.addThread("failed", {
    status: "error",
    latestAttentionAt: now - 1_000,
    lastReadAt: now - 10_000,
  });
  w.addThread("fresh", {
    latestAttentionAt: now - 2_000,
    lastReadAt: now - 10_000,
  });
  w.addThread("seen", {
    latestAttentionAt: now - 3_000,
    lastReadAt: now,
  });
  w.addThread("running", { status: "active", latestAttentionAt: now });
  w.addThread("child", { parentThreadId: "fresh", latestAttentionAt: now });
  w.addThread("asleep", { latestAttentionAt: now });
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.callRpc("snooze", {
    threadIds: ["asleep"],
    until: now + 60_000,
  });
  return { ...w, section, opened, watchers };
}

const upNext = async (
  w: Pick<Awaited<ReturnType<typeof world>>, "harness">,
) => {
  const response = await w.harness.behavior.fetchHttp(
    "GET",
    STREAM_DECK_ROUTES.upNext,
  );
  expect(response.status).toBe(200);
  const snapshot = parseStreamDeckSnapshot(await response.json());
  expect(snapshot).not.toBeNull();
  return snapshot!;
};
const ids = (threads: StreamDeckSnapshot["rows"]) =>
  threads.map((thread) => thread.id);

describe("Stream Deck routes", () => {
  it("lists Up Next as the sidebar ranks it, with each row's mark and workstream", async () => {
    const w = await world();
    const snapshot = await upNext(w);
    // Unread and blocked first, then unread by attention, then the read
    // thread filling the last row. Running, nested, and snoozed threads wait.
    expect(ids(snapshot.rows)).toEqual(["ask", "failed", "fresh", "seen"]);
    expect(snapshot.more).toEqual([]);
    expect(snapshot.rows[0]).toEqual({
      id: "ask",
      title: "Choosing key layout",
      workstream: {
        id: w.section.id,
        name: "Workstreams › Stream Deck",
        color: workstreamColorHex({
          hue: workstreamHue(w.section.id),
          level: 0,
        }),
      },
      mark: "needs-input",
      unread: true,
      onYou: true,
    });
    expect(snapshot.rows[1]).toMatchObject({
      mark: "failed",
      unread: true,
      onYou: false,
      workstream: null,
    });
    expect(snapshot.rows[3]).toMatchObject({ mark: null, unread: false });
  });

  it("promotes unseen work until the app reports a visit", async () => {
    const w = await world({ upNext: { shown: 2 } });
    const lastReadAt = Date.now() - 7 * 60 * 60_000;
    w.addThread("overlooked", {
      lastReadAt,
      latestAttentionAt: lastReadAt - 1000,
    });
    await w.harness.behavior.callRpc("refresh", null);
    const snapshot = await upNext(w);
    expect(ids(snapshot.rows)).toEqual(["overlooked", "ask"]);
    expect(ids(snapshot.more)).toEqual(["failed", "fresh"]);
    await w.harness.behavior.callRpc("streamDeckViewing", {
      threadId: "overlooked",
    });
    await w.harness.behavior.callRpc("streamDeckViewing", { threadId: null });
    expect(ids((await upNext(w)).rows)).toEqual(["ask", "failed"]);
  });

  it("keeps an aged read thread with an open durable question in Up Next", async () => {
    const w = await fakeWorld({ prefs: { upNext: { fill: false } } });
    worlds.push(w);
    const now = Date.now();
    const section = w.addSection("Security");
    w.addThread("durable", {
      title: "Reviewing security PRs",
      sectionId: section.id,
      latestAttentionAt: now - 13 * 24 * 60 * 60 * 1000,
      lastReadAt: now - 3 * 24 * 60 * 60 * 1000,
      hasPendingInteraction: false,
    } as never);
    // Simulate a timed-out native interaction whose durable ws_question stayed pending.
    w.bb.storage
      .database()
      .prepare(
        "INSERT INTO ws_question (id, thread_id, payload, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
      )
      .run(
        "q-durable",
        "durable",
        JSON.stringify({
          questions: [
            {
              id: "q1",
              prompt: "Post both reviews?",
              shortLabel: "Publish",
              options: [],
              multiSelect: false,
            },
          ],
        }),
        now - 13 * 24 * 60 * 60 * 1000,
      );
    await w.harness.behavior.callRpc("refresh", null);
    const snapshot = await upNext(w);
    expect(snapshot.rows).toEqual([
      expect.objectContaining({
        id: "durable",
        mark: "needs-input",
        unread: false,
        onYou: true,
      }),
    ]);
  });

  it("leaves out the thread open in the BB app that reported last, while exposing it as viewing", async () => {
    const w = await world({ upNext: { shown: 2 } });
    const view = (threadId: string | null) =>
      w.harness.behavior.callRpc("streamDeckViewing", { threadId });
    await view("ask");
    // The thread after it moves up, and Show more's first takes its row.
    let snapshot = await upNext(w);
    expect(ids(snapshot.rows)).toEqual(["failed", "fresh"]);
    expect(ids(snapshot.more)).toEqual([]);
    expect(snapshot.viewing).toMatchObject({
      id: "ask",
      title: "Choosing key layout",
      snoozed: false,
      running: false,
    });
    await view(null);
    snapshot = await upNext(w);
    expect(ids(snapshot.rows)).toEqual(["ask", "failed"]);
    expect(ids(snapshot.more)).toEqual(["fresh"]);
    expect(snapshot.viewing).toBeNull();
  });

  it("includes snoozed threads, user snooze presets, workstream summaries, and Auto-advance state", async () => {
    const w = await world();
    const snapshot = await upNext(w);
    expect(snapshot.snoozed.map((thread) => thread.id)).toEqual(["asleep"]);
    expect(snapshot.snoozePresets.length).toBeGreaterThan(0);
    expect(snapshot.defaultSnoozePresetId).toBeTruthy();
    expect(snapshot.autoAdvance).toBe(false);
    expect(snapshot.workstreams).toEqual([
      expect.objectContaining({
        id: w.section.id,
        name: "Workstreams › Stream Deck",
        focused: false,
        count: 1,
        unread: 1,
        onYou: true,
      }),
      expect.objectContaining({
        id: "other",
        name: "Other",
        focused: false,
        count: 3,
        unread: 2,
        onYou: false,
      }),
    ]);
  });

  it("toggles Auto-advance and workstream Focus via Stream Deck routes", async () => {
    const w = await world();
    const post = (path: string, body: unknown) =>
      w.harness.behavior.fetchHttp("POST", path, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    expect((await upNext(w)).autoAdvance).toBe(false);
    const onRes = await post(STREAM_DECK_ROUTES.autoAdvance, {});
    expect(onRes.status).toBe(200);
    expect(await onRes.json()).toEqual({ ok: true, enabled: true });
    expect((await upNext(w)).autoAdvance).toBe(true);

    const offRes = await post(STREAM_DECK_ROUTES.autoAdvance, {
      enabled: false,
    });
    expect(offRes.status).toBe(200);
    expect(await offRes.json()).toEqual({ ok: true, enabled: false });
    expect((await upNext(w)).autoAdvance).toBe(false);

    const focusOn = await post(STREAM_DECK_ROUTES.focus, {
      workstreamId: w.section.id,
    });
    expect(focusOn.status).toBe(200);
    expect(await focusOn.json()).toEqual({
      ok: true,
      focused: [w.section.id],
      isFocused: true,
    });
    const focusedSnap = await upNext(w);
    expect(focusedSnap.workstreams[0]).toMatchObject({
      id: w.section.id,
      focused: true,
    });

    const focusClear = await post(STREAM_DECK_ROUTES.focus, {
      workstreamId: null,
    });
    expect(focusClear.status).toBe(200);
    expect(await focusClear.json()).toEqual({
      ok: true,
      focused: [],
      isFocused: false,
    });
  });

  it("snoozes and unsnoozes threads via Stream Deck routes using configured presets", async () => {
    const w = await world();
    const post = (path: string, body: unknown) =>
      w.harness.behavior.fetchHttp("POST", path, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const initial = await upNext(w);
    const preset = initial.snoozePresets[0]!;
    const snoozeRes = await post(STREAM_DECK_ROUTES.snooze, {
      threadId: "fresh",
      presetId: preset.id,
      events: false,
    });
    expect(snoozeRes.status).toBe(200);
    expect(await snoozeRes.json()).toMatchObject({
      ok: true,
      label: preset.label,
    });

    let after = await upNext(w);
    expect(ids(after.rows)).not.toContain("fresh");
    expect(after.snoozed.map((t) => t.id)).toContain("fresh");

    const badPreset = await post(STREAM_DECK_ROUTES.snooze, {
      threadId: "ask",
      presetId: "does-not-exist",
    });
    expect(badPreset.status).toBe(400);

    const unsnoozeRes = await post(STREAM_DECK_ROUTES.unsnooze, {
      threadId: "fresh",
    });
    expect(unsnoozeRes.status).toBe(200);
    expect(await unsnoozeRes.json()).toEqual({ ok: true, woke: true });

    after = await upNext(w);
    expect(ids(after.rows)).toContain("fresh");
    expect(after.snoozed.map((t) => t.id)).not.toContain("fresh");
  });

  it("archives idle threads, refuses active ones, and restores via unarchive", async () => {
    const w = await world();
    const archived: string[] = [];
    const unarchived: string[] = [];
    w.harness.inspection.sdk.stub(
      "threads.archive",
      async ({ threadId }: { threadId: string }) => {
        archived.push(threadId);
        const target = w.threads.get(threadId);
        if (target) target.archivedAt = Date.now();
        return { ok: true };
      },
    );
    w.harness.inspection.sdk.stub(
      "threads.unarchive",
      async ({ threadId }: { threadId: string }) => {
        unarchived.push(threadId);
        const target = w.threads.get(threadId);
        if (target) target.archivedAt = null;
        return { ok: true };
      },
    );
    const post = (path: string, body: unknown) =>
      w.harness.behavior.fetchHttp("POST", path, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    // Running thread cannot be archived from a dial press.
    const activeRes = await post(STREAM_DECK_ROUTES.archive, {
      threadId: "running",
    });
    expect(activeRes.status).toBe(409);
    expect(archived).toEqual([]);

    const okRes = await post(STREAM_DECK_ROUTES.archive, {
      threadId: "seen",
    });
    expect(okRes.status).toBe(200);
    expect(archived).toEqual(["seen"]);

    const restoreRes = await post(STREAM_DECK_ROUTES.unarchive, {
      threadId: "seen",
    });
    expect(restoreRes.status).toBe(200);
    expect(unarchived).toEqual(["seen"]);

    const notArchived = await post(STREAM_DECK_ROUTES.unarchive, {
      threadId: "seen",
    });
    expect(notArchived.status).toBe(404);
  });

  it("keeps to Threads shown, with the trimmed unread threads in more", async () => {
    const w = await world({ upNext: { shown: 2 } });
    const snapshot = await upNext(w);
    expect(ids(snapshot.rows)).toEqual(["ask", "failed"]);
    expect(ids(snapshot.more)).toEqual(["fresh"]);
  });

  it("opens a thread in the connected apps, and refuses anything else", async () => {
    const w = await world();
    const post = (body: unknown) =>
      w.harness.behavior.fetchHttp("POST", STREAM_DECK_ROUTES.open, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const response = await post({ threadId: "ask" });
    expect(await response.json()).toEqual({ ok: true, delivered: 1 });
    expect(w.opened).toEqual([{ threadId: "ask", file: null }]);

    w.addThread("archived", { archivedAt: Date.now() });
    expect((await post({ threadId: "archived" })).status).toBe(404);
    expect((await post({ threadId: "gone" })).status).toBe(404);
    expect((await post({ thread: "ask" })).status).toBe(400);
    expect(w.opened).toHaveLength(1);
  });

  it("relays the Next key to the apps, which know what each has open", async () => {
    const w = await world();
    const before = w.harness.inspection.realtimeSignals.length;
    const response = await w.harness.behavior.fetchHttp(
      "POST",
      STREAM_DECK_ROUTES.next,
    );
    expect(await response.json()).toEqual({ ok: true });
    expect(w.harness.inspection.realtimeSignals.slice(before)).toEqual([
      expect.objectContaining({
        channel: STREAM_DECK_CHANNEL,
        payload: { command: "next-up-thread" },
      }),
    ]);
  });

  it("sends a connected Stream Deck Up Next, then each change, and stops when it leaves", async () => {
    const w = await world();
    const socket = await w.harness.behavior.experimental_openWebSocket(
      STREAM_DECK_ROUTES.live,
    );
    const received = () =>
      socket.sent.map((data) =>
        parseStreamDeckSnapshot(
          JSON.parse(
            typeof data === "string"
              ? data
              : Buffer.from(data).toString("utf8"),
          ),
        ),
      );
    await vi.waitFor(() => expect(received()).toHaveLength(1));
    expect(ids(received()[0]!.rows)).toEqual([
      "ask",
      "failed",
      "fresh",
      "seen",
    ]);
    expect(w.watchers.size).toBe(1);

    await w.harness.behavior.callRpc("snooze", {
      threadIds: ["failed"],
      until: Date.now() + 60_000,
    });
    await vi.waitFor(() => expect(received()).toHaveLength(2), {
      timeout: 3_000,
    });
    expect(ids(received()[1]!.rows)).toEqual(["ask", "fresh", "seen"]);

    await w.harness.behavior.callRpc("streamDeckViewing", { threadId: "ask" });
    await vi.waitFor(() => expect(received()).toHaveLength(3), {
      timeout: 3_000,
    });
    expect(ids(received()[2]!.rows)).toEqual(["fresh", "seen"]);

    await socket.close();
    expect(w.watchers.size).toBe(0);
  });
});

describe("StreamDeckFeed", () => {
  const snapshot = (rows: string[]): StreamDeckSnapshot => ({
    protocol: 4,
    rows: rows.map((id) => ({
      id,
      title: id,
      workstream: null,
      mark: null,
      unread: true,
      onYou: false,
    })),
    more: [],
    viewing: null,
    snoozed: [],
    snoozePresets: [],
    defaultSnoozePresetId: null,
    workstreams: [],
    autoAdvance: false,
  });

  it("reads once changes settle, at most once a second, and sends only what changed", async () => {
    vi.useFakeTimers();
    let rows = ["a"];
    const read = vi.fn(async () => snapshot(rows));
    const feed = new StreamDeckFeed({
      read,
      watch: () => null,
      log: () => {},
    });
    const sent: string[] = [];
    feed.add({ send: (data) => sent.push(data) });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);

    // Nothing new to send.
    feed.changed();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);

    // A burst of changes is one read.
    rows = ["b"];
    for (let i = 0; i < 5; i++) feed.changed();
    await vi.advanceTimersByTimeAsync(299);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sent.map((data) => JSON.parse(data).rows[0].id)).toEqual(["a", "b"]);

    // A later Stream Deck gets the last snapshot without another read.
    const late: string[] = [];
    feed.add({ send: (data) => late.push(data) });
    expect(late).toEqual([sent[1]]);
    expect(read).toHaveBeenCalledTimes(3);
    feed.dispose();
  });

  it("stops reading when the last Stream Deck leaves, and keeps the last snapshot on a failed read", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => snapshot(["a"]));
    const log = vi.fn();
    const stop = vi.fn();
    const feed = new StreamDeckFeed({ read, watch: () => stop, log });
    const socket = { send: vi.fn() };
    feed.add(socket);
    await vi.advanceTimersByTimeAsync(0);
    read.mockRejectedValueOnce(new Error("BB is restarting"));
    feed.changed();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("BB is restarting"),
    );
    expect(socket.send).toHaveBeenCalledTimes(1);

    feed.remove(socket);
    expect(stop).toHaveBeenCalledTimes(1);
    feed.changed();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
