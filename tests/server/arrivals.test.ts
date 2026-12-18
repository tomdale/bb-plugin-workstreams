import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { STALE_RESURFACE_MS } from "../../src/domain/arrival.ts";
import { ThreadArrivals } from "../../src/server/arrivals.ts";
import type { Database } from "../../src/server/db.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = 1_800_000_000_000;

function memoryDb(): Database {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE ws_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db as unknown as Database;
}

const openDbs: DatabaseSync[] = [];
afterEach(() => {
  for (const db of openDbs.splice(0)) db.close();
});

function createStore() {
  const db = memoryDb();
  openDbs.push(db as unknown as DatabaseSync);
  return { db, store: new ThreadArrivals(db) };
}

describe("ThreadArrivals", () => {
  it("distinguishes user UI new-thread submits from externally created threads", () => {
    const { db, store } = createStore();

    store.noteUserNewThreadSubmit(NOW);
    expect(
      store.onThreadCreated(
        {
          id: "thr_user",
          createdAt: NOW + 100,
          lastReadAt: null,
        },
        { now: NOW + 100 },
      ),
    ).toBe(false);
    expect(store.get("thr_user")).toBeUndefined();

    // Subsequent out-of-band creation (no pending UI submit) becomes unseen.
    expect(
      store.onThreadCreated(
        {
          id: "thr_cli",
          createdAt: NOW + 500,
          lastReadAt: null,
        },
        { now: NOW + 500 },
      ),
    ).toBe(true);
    expect(store.get("thr_cli")).toEqual({
      kind: "unseen",
      at: NOW + 500,
      origin: { kind: "background" },
    });

    // Persists across restarts.
    const reloaded = new ThreadArrivals(db);
    expect(reloaded.get("thr_cli")).toEqual(store.get("thr_cli"));
  });

  it("never lets a pending UI submit claim an automation or forked thread", () => {
    const { store } = createStore();
    store.noteUserNewThreadSubmit(NOW);

    expect(
      store.onThreadCreated(
        {
          id: "thr_auto",
          createdAt: NOW + 50,
          lastReadAt: null,
          originPluginId: "automations",
        },
        { now: NOW + 50 },
      ),
    ).toBe(true);
    const autoArrival = store.get("thr_auto");
    expect(autoArrival).toEqual({
      kind: "unseen",
      at: NOW + 50,
      origin: { kind: "automation" },
    });

    // The pending UI submit is still available for the user's own thread.
    expect(
      store.onThreadCreated(
        {
          id: "thr_user",
          createdAt: NOW + 80,
          lastReadAt: null,
        },
        { now: NOW + 80 },
      ),
    ).toBe(false);
    expect(store.get("thr_user")).toBeUndefined();
  });

  it("reconciles inventory without retroactively flagging read threads", () => {
    const { store } = createStore();
    const changed = store.reconcileInventory(
      [
        {
          id: "thr_read",
          createdAt: NOW - DAY,
          lastReadAt: NOW - MINUTE,
        },
        {
          id: "thr_viewed",
          createdAt: NOW - DAY,
          lastReadAt: null,
        },
        {
          id: "thr_unseen",
          createdAt: NOW - 10 * MINUTE,
          latestAttentionAt: NOW - 5 * MINUTE,
          lastReadAt: null,
        },
      ],
      { thr_viewed: NOW - 2 * MINUTE },
    );
    expect(changed).toEqual(["thr_unseen"]);
    expect(store.get("thr_read")).toBeUndefined();
    expect(store.get("thr_viewed")).toBeUndefined();
    expect(store.get("thr_unseen")).toEqual({
      kind: "unseen",
      at: NOW - 10 * MINUTE,
      updatedAt: NOW - 5 * MINUTE,
      origin: { kind: "background" },
    });
  });

  it("records unsnoozed arrivals and preserves unseen priority", () => {
    const { store } = createStore();
    store.recordUnsnoozed(
      "thr_snoozed",
      { at: NOW - 2 * DAY, reason: "Wait until after release" },
      "timer",
      NOW,
    );
    expect(store.get("thr_snoozed")).toEqual({
      kind: "unsnoozed",
      at: NOW,
      snoozedAt: NOW - 2 * DAY,
      reason: "Wait until after release",
      trigger: "timer",
    });

    // Unseen thread is not downgraded by a wake event.
    store.onThreadCreated(
      { id: "thr_new", createdAt: NOW - MINUTE, lastReadAt: null },
      { now: NOW - MINUTE },
    );
    expect(
      store.recordUnsnoozed(
        "thr_new",
        { at: NOW - 30_000, reason: "Check later" },
        "timer",
        NOW,
      ),
    ).toBe(false);
    expect(store.get("thr_new")?.kind).toBe("unseen");
  });

  it("records stale-active arrivals with PR watch summaries only when not currently viewing", () => {
    const { store } = createStore();
    store.recordWakeSummary("thr_pr", "new review submitted", NOW - 1_000);

    // Recent thread (<24h) does not trigger stale-active.
    expect(
      store.onThreadActivity("thr_fresh", {
        now: NOW,
        lastViewedAt: NOW - 2 * 60 * MINUTE,
        isCurrentlyViewing: false,
      }),
    ).toBe(false);

    // Currently viewing thread does not trigger stale-active.
    expect(
      store.onThreadActivity("thr_open", {
        now: NOW,
        lastViewedAt: NOW - 3 * DAY,
        isCurrentlyViewing: true,
      }),
    ).toBe(false);

    // Stale thread (>=24h) not currently viewing gets stale-active + PR watch summary.
    expect(
      store.onThreadActivity("thr_pr", {
        now: NOW,
        lastViewedAt: NOW - STALE_RESURFACE_MS - DAY,
        isCurrentlyViewing: false,
      }),
    ).toBe(true);
    expect(store.get("thr_pr")).toEqual({
      kind: "stale-active",
      at: NOW,
      lastViewedAt: NOW - STALE_RESURFACE_MS - DAY,
      summary: "new review submitted",
    });
  });

  it("clears arrivals permanently for unseen checks and forgets on deletion", () => {
    const { store } = createStore();
    store.onThreadCreated(
      { id: "thr_a", createdAt: NOW - MINUTE, lastReadAt: null },
      { now: NOW - MINUTE },
    );
    expect(store.clear("thr_a")).toBe(true);
    expect(store.get("thr_a")).toBeUndefined();

    // Reconcile does not re-add cleared unseen threads.
    expect(
      store.reconcileInventory(
        [{ id: "thr_a", createdAt: NOW - MINUTE, lastReadAt: null }],
        {},
      ),
    ).toEqual([]);

    store.recordUnsnoozed("thr_a", { at: NOW - DAY }, "timer", NOW);
    expect(store.forget("thr_a")).toBe(true);
    expect(store.get("thr_a")).toBeUndefined();
  });
});
