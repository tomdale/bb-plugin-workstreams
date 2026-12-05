import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { createInitializedTestPluginHost } from "./test-host.ts";
import { MIGRATIONS } from "../../src/server/db.ts";
import { PullRequestStore } from "../../src/server/pullRequests/store.ts";

let host: Awaited<ReturnType<typeof createInitializedTestPluginHost>>;
beforeEach(async () => {
  host = await createInitializedTestPluginHost({ pluginId: "workstreams" });
});
afterEach(async () => {
  await host.harness.lifecycle.dispose();
});

const url = (n: number) => `https://github.com/acme/shelves/pull/${n}`;
const snapshot = (
  id: string,
  n: number,
  threadId: string,
  lastSuccessAt: number,
) => ({
  id,
  url: url(n),
  hostname: "github.com",
  repository: "acme/shelves",
  number: n,
  title: `PR ${n}`,
  body: "",
  workstreamId: "ws_old",
  threadId,
  hostId: "host_1",
  status: "ready",
  reason: "Ready to merge",
  checks: [],
  headRefName: "head",
  baseRefName: "main",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  lastSuccessAt,
  error: null,
  expiresAt: null,
  closedAt: null,
  mergedAt: null,
});

describe("the thread-link migration", () => {
  it("makes one row per URL and a link for each legacy row's thread", () => {
    const db = new Database(":memory:");
    const start = MIGRATIONS.findIndex((m) =>
      m.includes("ws_pull_request_canonical ("),
    );
    expect(start).toBeGreaterThan(0);
    host.bb.storage.migrate(db, MIGRATIONS.slice(0, start));
    const insert = db.prepare(
      `INSERT INTO ws_pull_request (id, workstream_id, url, host_id, data, next_poll_at, failures, expires_at, created_at)
       VALUES (?, ?, ?, 'host_1', ?, NULL, 0, NULL, ?)`,
    );
    // One URL tracked in two workstreams; the later GitHub answer wins.
    insert.run(
      "pr_a",
      "ws_1",
      url(1),
      JSON.stringify(snapshot("pr_a", 1, "t_a", 500)),
      10,
    );
    insert.run(
      "pr_b",
      "ws_2",
      url(1),
      JSON.stringify(snapshot("pr_b", 1, "t_b", 900)),
      20,
    );
    insert.run(
      "pr_c",
      "ws_1",
      url(2),
      JSON.stringify(snapshot("pr_c", 2, "t_a", 100)),
      30,
    );
    insert.run(
      "pr_d",
      "ws_3",
      url(3),
      JSON.stringify(snapshot("pr_d", 3, "", 100)),
      40,
    );
    host.bb.storage.migrate(db, MIGRATIONS);

    const columns = (
      db.prepare("PRAGMA table_info(ws_pull_request)").all() as {
        name: string;
      }[]
    ).map((c) => c.name);
    expect(columns).not.toContain("workstream_id");
    const store = new PullRequestStore(db as never);
    expect(
      Object.fromEntries(
        store
          .all()
          .map(({ item }) => [
            item.id,
            item.links.map((l) => [l.threadId, l.source, l.createdAt]),
          ]),
      ),
    ).toEqual({
      pr_b: [
        ["t_a", "explicit", 10],
        ["t_b", "explicit", 20],
      ],
      pr_c: [["t_a", "explicit", 30]],
      pr_d: [],
    });
    const migrated = store.get("pr_b")!.item;
    expect(migrated).not.toHaveProperty("workstreamId");
    expect(migrated).not.toHaveProperty("threadId");
    expect(migrated).toMatchObject({ reviews: [], viewerLogin: null });
    // A row no thread links goes when tracking starts.
    expect(store.pruneUnlinked()).toBe(1);
  });
});

describe("the thread-link migration with damaged rows", () => {
  it("keeps a valid older snapshot over malformed newer ones, and links every row's thread", () => {
    const db = new Database(":memory:");
    const start = MIGRATIONS.findIndex((m) =>
      m.includes("ws_pull_request_canonical ("),
    );
    host.bb.storage.migrate(db, MIGRATIONS.slice(0, start));
    const insert = db.prepare(
      `INSERT INTO ws_pull_request (id, workstream_id, url, host_id, data, next_poll_at, failures, expires_at, created_at)
       VALUES (?, ?, ?, 'host_1', ?, NULL, 0, NULL, ?)`,
    );
    insert.run(
      "pr_valid",
      "ws_1",
      url(1),
      JSON.stringify(snapshot("pr_valid", 1, "t_a", 100)),
      10,
    );
    // Newer, and its timestamp is a string that would sort above any number.
    insert.run(
      "pr_string",
      "ws_2",
      url(1),
      JSON.stringify({
        ...snapshot("pr_string", 1, "t_b", 0),
        lastSuccessAt: "9999999999999",
      }),
      20,
    );
    // Newest, and missing its status.
    const { status: _status, ...incomplete } = snapshot(
      "pr_incomplete",
      1,
      "t_c",
      5000,
    );
    insert.run("pr_incomplete", "ws_3", url(1), JSON.stringify(incomplete), 30);
    insert.run("pr_garbage", "ws_4", url(1), "{not json", 40);
    host.bb.storage.migrate(db, MIGRATIONS);

    const store = new PullRequestStore(db as never);
    const rows = store.all();
    expect(rows.map(({ item }) => item.id)).toEqual(["pr_valid"]);
    expect(rows[0]!.item.links.map((l) => l.threadId)).toEqual([
      "t_a",
      "t_b",
      "t_c",
    ]);
  });
});

describe("the one-active-watch migration", () => {
  it("keeps one active watch per thread and pull request, preferring a held wake", () => {
    const db = new Database(":memory:");
    const start = MIGRATIONS.findIndex((m) =>
      m.includes("PARTITION BY thread_id, pr_id"),
    );
    expect(start).toBeGreaterThan(0);
    host.bb.storage.migrate(db, MIGRATIONS.slice(0, start));
    const insert = db.prepare(
      `INSERT INTO ws_pr_watch (id, thread_id, pr_id, url, events, baseline, status, created_at, pending_wake)
       VALUES (?, ?, ?, 'u', '[]', '{}', ?, ?, ?)`,
    );
    insert.run("old", "t1", "pr1", "active", 1, null);
    insert.run("held", "t1", "pr1", "active", 2, '{"matches":[]}');
    insert.run("newer", "t1", "pr1", "active", 3, null);
    insert.run("a", "t1", "pr2", "active", 4, null);
    insert.run("b", "t1", "pr2", "active", 5, null);
    insert.run("ended", "t1", "pr2", "triggered", 6, null);
    insert.run("other", "t2", "pr1", "active", 7, null);
    host.bb.storage.migrate(db, MIGRATIONS);
    expect(
      db
        .prepare(
          "SELECT id FROM ws_pr_watch WHERE status = 'active' ORDER BY id",
        )
        .all(),
    ).toEqual([{ id: "a" }, { id: "held" }, { id: "other" }]);
    expect(() => insert.run("dup", "t1", "pr2", "active", 8, null)).toThrow(
      /UNIQUE/,
    );
  });
});
