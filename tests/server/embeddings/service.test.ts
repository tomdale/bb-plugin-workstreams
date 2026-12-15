import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openDatabase } from "../../../src/server/db.ts";
import { WorkstreamStore } from "../../../src/server/workstreams.ts";
import {
  ThreadEmbeddingStore,
  blobToVector,
  vectorToBlob,
} from "../../../src/server/embeddings/store.ts";
import { ThreadEmbeddingService } from "../../../src/server/embeddings/service.ts";
import { SpendCapError } from "../../../src/server/spendGuard.ts";
import type { NewUsageEntry, UsageSource } from "../../../src/domain/usage.ts";
import type { InventoryThread } from "../../../src/server/inventory.ts";

function memoryDb() {
  const raw = new Database(":memory:");
  const bb = {
    storage: {
      database: () => raw,
      migrate: (db: Database.Database, migrations: readonly string[]) => {
        for (const sql of migrations) db.exec(sql);
      },
    },
  } as unknown as BbPluginApi;
  return openDatabase(bb);
}

function seedAnalysis(
  db: Database.Database,
  threadId: string,
  fields: {
    at: number;
    revision?: number;
    title: string;
    goal?: string;
    digest?: string;
    recap?: string;
    state?: string;
    workstreamId?: string;
  },
) {
  db.prepare(
    "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES (?, ?, ?, ?)",
  ).run(
    threadId,
    fields.revision ?? 1,
    fields.at,
    JSON.stringify({
      title: fields.title,
      goal: fields.goal ?? null,
      digest: fields.digest ?? null,
      recap: fields.recap ?? fields.title,
      state: fields.state ?? "complete",
      ask: null,
      at: fields.at,
      revision: fields.revision ?? 1,
      model: "openai/gpt-6-luna",
      traceId: null,
      reported: true,
    }),
  );
  if (fields.workstreamId) {
    db.prepare(
      "INSERT OR REPLACE INTO ws_thread_workstream (thread_id, workstream_id, source) VALUES (?, ?, 'automatic')",
    ).run(threadId, fields.workstreamId);
  }
}

function makeFakeSdk(options: {
  threads?: Record<string, Record<string, unknown>>;
  events?: Record<
    string,
    {
      items?: unknown[];
      requests?: unknown[];
    }
  >;
}) {
  const threads = options.threads ?? {};
  const events = options.events ?? {};
  return {
    threads: {
      get: vi.fn(async ({ threadId }: { threadId: string }) => {
        const found = threads[threadId];
        if (!found) throw new Error(`Thread ${threadId} not found`);
        return found;
      }),
      list: vi.fn(
        async (args: {
          threadIds?: readonly string[];
          archived?: boolean;
          includeHidden?: boolean;
        }) => {
          const wanted = args.threadIds ? new Set(args.threadIds) : null;
          return Object.values(threads).filter((t) => {
            if (wanted && !wanted.has(String(t.id))) return false;
            const isArch = t.archivedAt !== null && t.archivedAt !== undefined;
            if (args.archived !== undefined && isArch !== args.archived)
              return false;
            if (!args.includeHidden && t.visibility === "hidden") return false;
            return true;
          });
        },
      ),
      events: {
        list: vi.fn(
          async ({
            threadId,
            types,
          }: {
            threadId: string;
            types?: readonly string[];
          }) => {
            const ev = events[threadId];
            if (!ev) return [];
            if (types?.includes("item/completed")) return ev.items ?? [];
            if (types?.includes("client/turn/requested"))
              return ev.requests ?? [];
            return [];
          },
        ),
      },
    },
  } as unknown as BbPluginApi["sdk"];
}

function makeUsageGate(options: { paused?: () => boolean } = {}) {
  const admitted: UsageSource[] = [];
  const recorded: NewUsageEntry[] = [];
  return {
    admitted,
    recorded,
    gate: {
      admit(source: UsageSource) {
        admitted.push(source);
        if (options.paused?.()) {
          throw new SpendCapError("Spend cap reached", {
            level: "capped",
            limits: [],
          });
        }
      },
      record(entry: NewUsageEntry) {
        recorded.push(entry);
      },
    },
  };
}

describe("ThreadEmbeddingStore", () => {
  it("round-trips Float32Array vectors through SQLite BLOBs and reloads across instances", () => {
    const db = memoryDb();
    const raw = new Float32Array([0.6, 0.8, 0, 0]);
    const decoded = blobToVector(vectorToBlob(raw), 4);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual(Array.from(raw));

    const store1 = new ThreadEmbeddingStore(db, "test/model", 4);
    store1.upsert({
      threadId: "thr_a",
      contentHash: "hash_a",
      vector: [3, 4, 0, 0],
      embeddedAt: 1000,
      signals: {
        files: ["src/a.ts"],
        mentions: ["thr_b"],
        revision: 2,
      },
    });
    expect(store1.count()).toBe(1);
    expect(store1.hasCurrent("thr_a", "hash_a")).toBe(true);
    expect(store1.hasCurrent("thr_a", "hash_other")).toBe(false);

    // Reload from SQLite in a fresh store instance.
    const store2 = new ThreadEmbeddingStore(db, "test/model", 4);
    expect(store2.count()).toBe(1);
    expect(store2.rawVectors().get("thr_a")?.[0]).toBeCloseTo(0.6, 5);
    expect(store2.signalsFor("thr_a")).toEqual({
      files: ["src/a.ts"],
      mentions: ["thr_b"],
      revision: 2,
    });

    store2.forget("thr_a");
    expect(store2.count()).toBe(0);
    expect(new ThreadEmbeddingStore(db, "test/model", 4).count()).toBe(0);
    db.close();
  });
});

describe("ThreadEmbeddingService", () => {
  let activeService: ThreadEmbeddingService | null = null;
  afterEach(() => {
    activeService?.dispose();
    activeService = null;
  });

  it("backfills newest-first in batches, skips unchanged content hashes, and records usage", async () => {
    const db = memoryDb();
    seedAnalysis(db, "thr_old", {
      at: 1000,
      title: "Older auth thread",
      digest: "Fixed cookie auth check.",
    });
    seedAnalysis(db, "thr_new", {
      at: 3000,
      title: "Newest rules thread",
      digest: "Fixed stacked horizontal rules.",
    });
    seedAnalysis(db, "thr_mid", {
      at: 2000,
      title: "Middle layout thread",
      digest: "Aligned margin headings.",
    });

    const embedCalls: string[][] = [];
    const usage = makeUsageGate();
    const service = new ThreadEmbeddingService({
      sdk: () => makeFakeSdk({}),
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed: async ({ inputs }) => {
        embedCalls.push([...inputs]);
        return {
          vectors: inputs.map((_, i) => [1, i * 0.1, 0, 0]),
          usage: { input: 90, output: 0, cost: null },
        };
      },
      usage: usage.gate,
      activeThreads: () => [],
      log: vi.fn(),
      now: () => 5_000,
    });
    activeService = service;

    const first = await service.backfillNow();
    expect(first).toBe(3);
    expect(embedCalls).toHaveLength(1);
    // Ordered newest-first by ws_analysis.at DESC.
    expect(embedCalls[0]![0]).toContain("Newest rules thread");
    expect(embedCalls[0]![1]).toContain("Middle layout thread");
    expect(embedCalls[0]![2]).toContain("Older auth thread");

    // Usage ledger recorded with cost: null (never 0) when unreported.
    expect(usage.admitted).toEqual(["thread-embedding"]);
    expect(usage.recorded).toHaveLength(1);
    expect(usage.recorded[0]).toMatchObject({
      source: "thread-embedding",
      path: "gateway",
      status: "ok",
      inputTokens: 90,
      outputTokens: 0,
      cost: null,
    });

    // Second backfill is a no-op because content hashes match.
    const second = await service.backfillNow();
    expect(second).toBe(0);
    expect(embedCalls).toHaveLength(1);
    db.close();
  });

  it("defers cleanly on SpendCapError and resumes on runDeferred when pause lifts", async () => {
    const db = memoryDb();
    seedAnalysis(db, "thr_1", {
      at: 1000,
      title: "Deferred thread",
      digest: "Waiting for spend cap to lift.",
    });

    let paused = true;
    const usage = makeUsageGate({ paused: () => paused });
    const embed = vi.fn(async ({ inputs }: { inputs: readonly string[] }) => ({
      vectors: inputs.map(() => [1, 0, 0, 0]),
      usage: { input: 20, output: 0, cost: 0.0001 },
    }));

    const service = new ThreadEmbeddingService({
      sdk: () => makeFakeSdk({}),
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed,
      usage: usage.gate,
      activeThreads: () => [],
      log: vi.fn(),
      backfillDelayMs: 0,
    });
    activeService = service;

    expect(await service.backfillNow()).toBe(0);
    expect(embed).not.toHaveBeenCalled();
    expect(usage.recorded).toHaveLength(0);
    expect(service.store.count()).toBe(0);

    // Lift pause and resume deferred work.
    paused = false;
    service.runDeferred();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(embed).toHaveBeenCalledTimes(1);
    expect(service.store.count()).toBe(1);
    db.close();
  });

  it("ranks related active and archived threads with mention floor, file overlap, and age filters", async () => {
    const db = memoryDb();
    const NOW = 1_800_000_000_000;
    const DAY = 86_400_000;

    const ws = new WorkstreamStore(db).create(
      "Workstreams Plugin",
      "Plugin work",
      null,
      [],
    );

    seedAnalysis(db, "thr_src00001", {
      at: NOW,
      title: "Fixing stacked rules",
      digest: "Suppressed duplicate border rules.",
      workstreamId: ws.id,
    });
    seedAnalysis(db, "thr_act00001", {
      at: NOW - DAY,
      title: "Fixing reply alignment",
      digest: "Aligned enhanced response headers.",
      workstreamId: ws.id,
    });
    seedAnalysis(db, "thr_ref00001", {
      at: NOW - 45 * DAY,
      title: "Audit tracking",
      digest: "Unrelated security audit tracker.",
    });
    seedAnalysis(db, "thr_old00001", {
      at: NOW - 45 * DAY,
      title: "Old archived layout",
      digest: "Older archived layout tweak.",
      workstreamId: ws.id,
    });
    seedAnalysis(db, "thr_hid00001", {
      at: NOW - DAY,
      title: "Hidden subagent",
      digest: "Should never appear.",
    });
    seedAnalysis(db, "thr_side0001", {
      at: NOW - DAY,
      title: "Side chat fork",
      digest: "Should never appear.",
    });
    seedAnalysis(db, "thr_bg000001", {
      at: NOW - 2 * DAY,
      title: "Billing webhook migration",
      digest: "Migrated invoice webhooks to v2.",
    });
    seedAnalysis(db, "thr_bg000002", {
      at: NOW - 3 * DAY,
      title: "DNS zone cleanup",
      digest: "Pruned stale wildcard records.",
    });

    const vectorsByTitle: Record<string, number[]> = {
      "Fixing stacked rules": [1, 0, 0, 0],
      "Fixing reply alignment": [0.9, 0.43, 0, 0],
      "Audit tracking": [-0.3, 0.95, 0, 0],
      "Old archived layout": [0.92, 0.39, 0, 0],
      "Hidden subagent": [0.99, 0.1, 0, 0],
      "Side chat fork": [0.99, 0.1, 0, 0],
      "Billing webhook migration": [0, 0, 1, 0],
      "DNS zone cleanup": [0, 0, 0, 1],
    };

    const sdk = makeFakeSdk({
      threads: {
        thr_src00001: {
          id: "thr_src00001",
          title: "Fixing stacked rules",
          status: "idle",
          projectId: "proj_ws",
          parentThreadId: null,
          environmentBranchName: "tomdale/stacked-rules",
          updatedAt: NOW,
          archivedAt: null,
          visibility: "visible",
          originKind: null,
          originPluginId: null,
        },
        thr_act00001: {
          id: "thr_act00001",
          title: "Fixing reply alignment",
          status: "idle",
          projectId: "proj_ws",
          parentThreadId: null,
          environmentBranchName: "main",
          updatedAt: NOW - DAY,
          archivedAt: null,
          visibility: "visible",
          originKind: null,
          originPluginId: null,
        },
        thr_ref00001: {
          id: "thr_ref00001",
          title: "Audit tracking",
          status: "idle",
          projectId: "proj_other",
          parentThreadId: null,
          environmentBranchName: "main",
          updatedAt: NOW - 45 * DAY,
          archivedAt: NOW - 45 * DAY,
          visibility: "visible",
          originKind: null,
          originPluginId: null,
        },
        thr_old00001: {
          id: "thr_old00001",
          title: "Old archived layout",
          status: "idle",
          projectId: "proj_ws",
          parentThreadId: null,
          environmentBranchName: "old",
          updatedAt: NOW - 45 * DAY,
          archivedAt: NOW - 45 * DAY,
          visibility: "visible",
          originKind: null,
          originPluginId: null,
        },
        thr_hid00001: {
          id: "thr_hid00001",
          title: "Hidden subagent",
          status: "idle",
          projectId: "proj_ws",
          parentThreadId: null,
          updatedAt: NOW - DAY,
          archivedAt: null,
          visibility: "hidden",
          originKind: null,
          originPluginId: null,
        },
        thr_side0001: {
          id: "thr_side0001",
          title: "Side chat fork",
          status: "idle",
          projectId: "proj_ws",
          parentThreadId: null,
          updatedAt: NOW - DAY,
          archivedAt: null,
          visibility: "visible",
          originKind: "fork",
          originPluginId: "side-chat",
        },
      },
      events: {
        thr_src00001: {
          items: [
            {
              type: "item/completed",
              data: {
                item: {
                  type: "fileChange",
                  changes: [{ path: "src/app/postTurn/DocumentView.tsx" }],
                },
              },
            },
          ],
          requests: [
            {
              type: "client/turn/requested",
              data: {
                input: [
                  { type: "text", text: "Reported from @thread:thr_ref00001" },
                ],
              },
            },
          ],
        },
        thr_act00001: {
          items: [
            {
              type: "item/completed",
              data: {
                item: {
                  type: "fileChange",
                  changes: [{ path: "src/app/postTurn/DocumentView.tsx" }],
                },
              },
            },
          ],
          requests: [],
        },
      },
    });

    const activeThreads: InventoryThread[] = [
      {
        id: "thr_src00001",
        title: "Fixing stacked rules",
        ownTitle: "Fixing stacked rules",
        projectId: "proj_ws",
        status: "idle",
        sourceThreadId: null,
        parentThreadId: null,
        sectionId: null,
        isHidden: false,
        isArchived: false,
        isPinned: false,
        isUnread: false,
        pinSortKey: null,
        hasPendingInteraction: false,
        latestAttentionAt: NOW,
        createdAt: NOW,
        environmentId: null,
        runtimeStatus: "idle",
        queuedWork: "none",
        busy: false,
      },
      {
        id: "thr_act00001",
        title: "Fixing reply alignment",
        ownTitle: "Fixing reply alignment",
        projectId: "proj_ws",
        status: "idle",
        sourceThreadId: null,
        parentThreadId: null,
        sectionId: null,
        isHidden: false,
        isArchived: false,
        isPinned: false,
        isUnread: false,
        pinSortKey: null,
        hasPendingInteraction: false,
        latestAttentionAt: NOW - DAY,
        createdAt: NOW - DAY,
        environmentId: null,
        runtimeStatus: "idle",
        queuedWork: "none",
        busy: false,
      },
    ];

    const usage = makeUsageGate();
    const service = new ThreadEmbeddingService({
      sdk: () => sdk,
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed: async ({ inputs }) => ({
        vectors: inputs.map((text) => {
          const firstLine = text.split("\n")[0]!;
          return vectorsByTitle[firstLine] ?? [0, 0, 1, 0];
        }),
        usage: { input: inputs.length * 10, output: 0, cost: 0.0002 },
      }),
      usage: usage.gate,
      activeThreads: () => activeThreads,
      log: vi.fn(),
      now: () => NOW,
    });
    activeService = service;

    await service.backfillNow();
    const result = await service.related("thr_src00001", {
      archivedDays: 30,
      minScore: 0.1,
    });

    // Active: thr_act00001 matched with shared-files + same-workstream; hidden & side-chat excluded.
    expect(result.active.map((m) => m.threadId)).toEqual(["thr_act00001"]);
    expect(result.active[0]!.signals).toContain("shared-files");
    expect(result.active[0]!.branchName).toBe("main");

    // Archived: thr_ref00001 bypasses the 30-day cutoff because of direct @thread: mention!
    // thr_old00001 (45 days old, no hard link) is filtered out by archivedDays=30.
    expect(result.archived.map((m) => m.threadId)).toEqual(["thr_ref00001"]);
    expect(result.archived[0]!.signals).toContain("mention");

    // With archivedDays=0 (unlimited), thr_old00001 appears too.
    const allArchived = await service.related("thr_src00001", {
      archivedDays: 0,
      scope: "archived",
      minScore: 0.1,
    });
    expect(allArchived.active).toEqual([]);
    expect(allArchived.archived.map((m) => m.threadId)).toContain(
      "thr_old00001",
    );

    // Text search embeds the query and finds matching threads.
    const searchRes = await service.search("Fixing reply alignment", {
      archivedDays: 0,
      minScore: 0.05,
    });
    expect(searchRes.query).toEqual({
      kind: "text",
      text: "Fixing reply alignment",
    });
    expect(searchRes.active[0]?.threadId).toBe("thr_act00001");
    db.close();
  });
});
