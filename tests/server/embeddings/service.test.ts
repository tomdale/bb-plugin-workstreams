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

  it("powers similarThreads with semantic, shared-PR, and bidirectional mention links on top-level threads only, with zero embed calls", async () => {
    const db = memoryDb();
    const NOW = 1_800_000_000_000;
    const DAY = 86_400_000;

    seedAnalysis(db, "thr_top_a", {
      at: NOW,
      title: "Fixing stacked rules",
      digest: "Suppressed duplicate border hairlines.",
    });
    seedAnalysis(db, "thr_top_sem", {
      at: NOW - DAY,
      title: "Fixing reply alignment",
      digest: "Aligned enhanced response headers.",
    });
    seedAnalysis(db, "thr_top_pr", {
      at: NOW - 2 * DAY,
      title: "PR check investigation",
      digest: "Completely different topic sharing a PR.",
    });
    seedAnalysis(db, "thr_top_ref_by", {
      at: NOW - 2 * DAY,
      title: "Incoming referrer",
      goal: "Audit links back to thr_top_a.",
      digest: "Unrelated audit that mentions thr_top_a.",
    });
    seedAnalysis(db, "thr_child_x", {
      at: NOW - DAY,
      title: "Child thread",
      digest: "Child thread with identical topic vector.",
    });
    seedAnalysis(db, "thr_bg_1", {
      at: NOW - 3 * DAY,
      title: "Billing webhook migration",
      digest: "Migrated invoice webhooks.",
    });
    seedAnalysis(db, "thr_bg_2", {
      at: NOW - 4 * DAY,
      title: "DNS cleanup",
      digest: "Pruned stale wildcard records.",
    });

    // Link the same PR to thr_top_a and thr_top_pr.
    db.prepare(
      "INSERT INTO ws_pull_request (id, url, host_id, data, created_at) VALUES ('pr_1', 'https://github.com/acme/repo/pull/55', 'h1', '{}', ?)",
    ).run(NOW);
    db.prepare(
      "INSERT INTO ws_thread_pull_request (thread_id, pr_id, source, position, created_at) VALUES ('thr_top_a', 'pr_1', 'explicit', 0, ?), ('thr_top_pr', 'pr_1', 'explicit', 0, ?)",
    ).run(NOW, NOW);

    const threads: Record<string, Record<string, unknown>> = {
      thr_top_a: {
        id: "thr_top_a",
        title: "Fixing stacked rules",
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW,
        archivedAt: null,
        visibility: "visible",
      },
      thr_top_sem: {
        id: "thr_top_sem",
        title: "Fixing reply alignment",
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW - DAY,
        archivedAt: null,
        visibility: "visible",
      },
      thr_top_pr: {
        id: "thr_top_pr",
        title: "PR check investigation",
        status: "idle",
        projectId: "proj_2",
        parentThreadId: null,
        updatedAt: NOW - 2 * DAY,
        archivedAt: null,
        visibility: "visible",
      },
      thr_top_ref_by: {
        id: "thr_top_ref_by",
        title: "Incoming referrer",
        status: "idle",
        projectId: "proj_2",
        parentThreadId: null,
        updatedAt: NOW - 2 * DAY,
        archivedAt: NOW - 2 * DAY,
        visibility: "visible",
      },
      thr_child_x: {
        id: "thr_child_x",
        title: "Child thread",
        status: "idle",
        projectId: "proj_1",
        parentThreadId: "thr_top_a",
        updatedAt: NOW - DAY,
        archivedAt: null,
        visibility: "visible",
      },
      thr_bg_1: {
        id: "thr_bg_1",
        title: "Billing webhook migration",
        status: "idle",
        projectId: "proj_3",
        parentThreadId: null,
        updatedAt: NOW - 3 * DAY,
        archivedAt: null,
        visibility: "visible",
      },
      thr_bg_2: {
        id: "thr_bg_2",
        title: "DNS cleanup",
        status: "idle",
        projectId: "proj_3",
        parentThreadId: null,
        updatedAt: NOW - 4 * DAY,
        archivedAt: null,
        visibility: "visible",
      },
    };

    const sdk = makeFakeSdk({
      threads,
      events: {
        thr_top_ref_by: {
          requests: [
            {
              type: "client/turn/requested",
              data: {
                input: [
                  { type: "text", text: "Follows up on @thread:thr_top_a" },
                ],
              },
            },
          ],
        },
      },
    });

    const vectorsByTitle: Record<string, number[]> = {
      "Fixing stacked rules": [1, 0, 0, 0],
      "Fixing reply alignment": [0.95, 0.31, 0, 0],
      "PR check investigation": [0, 1, 0, 0],
      "Incoming referrer": [0, 0, 1, 0],
      "Child thread": [1, 0, 0, 0],
      "Billing webhook migration": [0, 0, 0, 1],
      "DNS cleanup": [-0.5, -0.5, 0.5, 0.5],
    };

    const embedSpy = vi.fn(
      async ({ inputs }: { inputs: readonly string[] }) => ({
        vectors: inputs.map(
          (text) => vectorsByTitle[text.split("\n")[0]!] ?? [0, 0, 0, 1],
        ),
        usage: { input: inputs.length * 10, output: 0, cost: 0.0001 },
      }),
    );

    const activeThreads: InventoryThread[] = Object.values(threads)
      .filter((t) => t.archivedAt === null)
      .map((t) => ({
        id: String(t.id),
        title: String(t.title),
        ownTitle: String(t.title),
        projectId: String(t.projectId),
        status: "idle",
        sourceThreadId: null,
        parentThreadId: (t.parentThreadId as string | null) ?? null,
        sectionId: null,
        isHidden: false,
        isArchived: false,
        isPinned: false,
        isUnread: false,
        pinSortKey: null,
        hasPendingInteraction: false,
        latestAttentionAt: Number(t.updatedAt),
        createdAt: Number(t.updatedAt),
        environmentId: null,
        runtimeStatus: "idle",
        queuedWork: "none",
        busy: false,
      }));

    const usage = makeUsageGate();
    const service = new ThreadEmbeddingService({
      sdk: () => sdk,
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed: embedSpy,
      usage: usage.gate,
      activeThreads: () => activeThreads,
      log: vi.fn(),
      now: () => NOW,
    });
    activeService = service;

    await service.backfillNow();
    // Simulate cached incoming mention on archived referrer thr_top_ref_by.
    service.store.updateSignals("thr_top_ref_by", {
      files: [],
      mentions: ["thr_top_a"],
      revision: 1,
    });

    embedSpy.mockClear();

    const items = await service.similarThreads("thr_top_a");
    // Pure local read — zero remote embedding calls.
    expect(embedSpy).not.toHaveBeenCalled();

    const byId = new Map(items.map((item) => [item.threadId, item]));
    expect(byId.get("thr_top_sem")?.reasons).toContain("semantic");
    expect(byId.get("thr_top_pr")?.reasons).toContain("shared-pr");
    expect(byId.get("thr_top_ref_by")?.reasons).toContain("mention");
    expect(byId.get("thr_top_ref_by")?.isArchived).toBe(true);
    // Preview metadata is populated from stored analysis so archived hover cards render immediately.
    expect(byId.get("thr_top_ref_by")?.goal).toBe(
      "Audit links back to thr_top_a.",
    );
    expect(byId.get("thr_top_ref_by")?.digest).toBe(
      "Unrelated audit that mentions thr_top_a.",
    );
    // Active peers precede archived matches in the returned list.
    const firstArchivedIdx = items.findIndex((item) => item.isArchived);
    const lastActiveIdx = items.reduce(
      (acc, item, index) => (item.isArchived ? acc : index),
      -1,
    );
    expect(lastActiveIdx).toBeLessThan(firstArchivedIdx);
    // Child threads are excluded as candidates.
    expect(byId.has("thr_child_x")).toBe(false);
    // Child source thread returns empty.
    expect(await service.similarThreads("thr_child_x")).toEqual([]);

    // Debug snapshot reports embedding status, signals, matches, and child exclusion with zero spend.
    const debugTop = await service.debugSnapshot("thr_top_a");
    expect(embedSpy).not.toHaveBeenCalled();
    expect(debugTop.eligible).toBe(true);
    expect(debugTop.embedding.status).toBe("embedded");
    expect(debugTop.embedding.indexEmbedded).toBe(7);
    expect(debugTop.signals.pullRequests).toBe(1);
    expect(debugTop.signals.incomingMentions).toEqual(["thr_top_ref_by"]);
    expect(debugTop.matches.map((m) => m.threadId)).toEqual(
      items.map((m) => m.threadId),
    );

    const debugChild = await service.debugSnapshot("thr_child_x");
    expect(debugChild.eligible).toBe(false);
    expect(debugChild.ineligibleReason).toContain("Child threads");
    expect(debugChild.matches).toEqual([]);
    db.close();
  });

  it("preserves active peer matches even when archived matches exceed SIMILAR_THREADS_MAX", async () => {
    const db = memoryDb();
    const NOW = 1_770_000_000_000;
    const DAY = 86_400_000;
    seedAnalysis(db, "thr_src", {
      at: NOW,
      title: "Source thread",
      digest: "Primary topic.",
    });
    seedAnalysis(db, "thr_active_peer", {
      at: NOW - DAY,
      title: "Active peer",
      digest: "Active peer on the same topic.",
    });
    const threads: Record<string, Record<string, unknown>> = {
      thr_src: {
        id: "thr_src",
        title: "Source thread",
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW,
        archivedAt: null,
        visibility: "visible",
      },
      thr_active_peer: {
        id: "thr_active_peer",
        title: "Active peer",
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW - DAY,
        archivedAt: null,
        visibility: "visible",
      },
    };
    const vectorsByTitle: Record<string, number[]> = {
      "Source thread": [1, 0, 0, 0],
      // Moderate semantic score (above 0.28, lower than all 15 archived matches).
      "Active peer": [0.85, 0.52, 0, 0],
      "Unrelated A": [-1, 0, 0, 0],
      "Unrelated B": [0, -1, 0, 0],
    };
    for (let i = 1; i <= 15; i++) {
      const bgId = `thr_bg_neg_${i}`;
      const bgTitle = `Background ${i}`;
      seedAnalysis(db, bgId, {
        at: NOW - 3 * DAY,
        title: bgTitle,
        digest: "Opposite topic to keep corpus mean centered.",
      });
      threads[bgId] = {
        id: bgId,
        title: bgTitle,
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW - 3 * DAY,
        archivedAt: NOW - 3 * DAY,
        visibility: "visible",
      };
      vectorsByTitle[bgTitle] = [-1, 0, 0, 0];
    }
    seedAnalysis(db, "thr_bg_a", {
      at: NOW - 3 * DAY,
      title: "Unrelated A",
      digest: "Other.",
    });
    seedAnalysis(db, "thr_bg_b", {
      at: NOW - 3 * DAY,
      title: "Unrelated B",
      digest: "Other.",
    });
    threads.thr_bg_a = {
      id: "thr_bg_a",
      title: "Unrelated A",
      status: "idle",
      projectId: "proj_1",
      parentThreadId: null,
      updatedAt: NOW - 3 * DAY,
      archivedAt: NOW - 3 * DAY,
      visibility: "visible",
    };
    threads.thr_bg_b = {
      id: "thr_bg_b",
      title: "Unrelated B",
      status: "idle",
      projectId: "proj_1",
      parentThreadId: null,
      updatedAt: NOW - 3 * DAY,
      archivedAt: NOW - 3 * DAY,
      visibility: "visible",
    };
    for (let i = 1; i <= 15; i++) {
      const id = `thr_arch_${i}`;
      const title = `Archived neighbor ${i}`;
      seedAnalysis(db, id, {
        at: NOW - i * 3_600_000,
        title,
        digest: "Very close archived work.",
      });
      threads[id] = {
        id,
        title,
        status: "idle",
        projectId: "proj_1",
        parentThreadId: null,
        updatedAt: NOW - i * 3_600_000,
        archivedAt: NOW - i * 3_600_000,
        visibility: "visible",
      };
      vectorsByTitle[title] = [0.99, 0.14, 0, 0];
    }

    const sdk = makeFakeSdk({ threads });
    const activeThreads: InventoryThread[] = [
      threads.thr_src!,
      threads.thr_active_peer!,
    ].map((t) => ({
      id: String(t.id),
      title: String(t.title),
      ownTitle: String(t.title),
      projectId: String(t.projectId),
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
      latestAttentionAt: Number(t.updatedAt),
      createdAt: Number(t.updatedAt),
      environmentId: null,
      runtimeStatus: "idle",
      queuedWork: "none",
      busy: false,
    }));

    const usage = makeUsageGate();
    const service = new ThreadEmbeddingService({
      sdk: () => sdk,
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed: async ({ inputs }) => ({
        vectors: inputs.map(
          (text) => vectorsByTitle[text.split("\n")[0]!] ?? [0, 0, 0, 1],
        ),
        usage: { input: inputs.length * 10, output: 0, cost: 0.0001 },
      }),
      usage: usage.gate,
      activeThreads: () => activeThreads,
      log: vi.fn(),
      now: () => NOW,
    });
    activeService = service;
    await service.backfillNow();

    const items = await service.similarThreads("thr_src");
    expect(items.length).toBe(12);
    expect(items[0]?.threadId).toBe("thr_active_peer");
    expect(items[0]?.isArchived).toBe(false);
    db.close();
  });

  it("hybridSearch blends semantic and lexical matches, caches query vectors, expands group filters, and degrades on spend cap", async () => {
    const db = memoryDb();
    const ws = new WorkstreamStore(db);
    const group = ws.create("Platform");
    const child = ws.create("Search", "", group.id);
    const other = ws.create("Billing");

    seedAnalysis(db, "thr_sem", {
      at: 2_000,
      title: "Monthly budget guard",
      goal: "Pause provider calls when daily limits hit",
      workstreamId: child.id,
    });
    seedAnalysis(db, "thr_lex_arch", {
      at: 1_500,
      title: "Spend cap RFC",
      goal: "Original design for spend caps",
      workstreamId: other.id,
    });
    seedAnalysis(db, "thr_unrelated", {
      at: 1_000,
      title: "Icon rendering tweaks",
      goal: "Switch sidebar chevrons",
      workstreamId: other.id,
    });

    const sdk = makeFakeSdk({
      threads: {
        thr_sem: {
          id: "thr_sem",
          title: "Monthly budget guard",
          status: "idle",
          projectId: "proj_1",
          updatedAt: 2_000,
          archivedAt: null,
        },
        thr_lex_arch: {
          id: "thr_lex_arch",
          title: "Spend cap RFC",
          status: "idle",
          projectId: "proj_1",
          updatedAt: 1_500,
          archivedAt: 1_600,
        },
        thr_unrelated: {
          id: "thr_unrelated",
          title: "Icon rendering tweaks",
          status: "idle",
          projectId: "proj_1",
          updatedAt: 1_000,
          archivedAt: null,
        },
        thr_unanalyzed: {
          id: "thr_unanalyzed",
          title: "Spend cap quick fix",
          status: "idle",
          projectId: "proj_1",
          updatedAt: 2_500,
          archivedAt: null,
        },
      },
    });

    const activeThreads: InventoryThread[] = [
      {
        id: "thr_sem",
        title: "Monthly budget guard",
        ownTitle: "Monthly budget guard",
        projectId: "proj_1",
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
        latestAttentionAt: 2_000,
        createdAt: 2_000,
        environmentId: null,
        runtimeStatus: "idle",
        queuedWork: "none",
        busy: false,
      },
      {
        id: "thr_unanalyzed",
        title: "Spend cap quick fix",
        ownTitle: "Spend cap quick fix",
        projectId: "proj_1",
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
        latestAttentionAt: 2_500,
        createdAt: 2_500,
        environmentId: null,
        runtimeStatus: "idle",
        queuedWork: "none",
        busy: false,
      },
    ];

    const embedSpy = vi.fn(
      async ({ inputs }: { inputs: readonly string[] }) => ({
        vectors: inputs.map((text) => {
          if (/budget|spend cap/i.test(text)) return [1, 0, 0, 0];
          return [0, 1, 0, 0];
        }),
        usage: { input: 10, output: 0, cost: 0.0001 },
      }),
    );

    const usage = makeUsageGate();
    const service = new ThreadEmbeddingService({
      sdk: () => sdk,
      db,
      model: "openai/text-embedding-3-large",
      dimensions: 4,
      embed: embedSpy,
      usage: usage.gate,
      activeThreads: () => activeThreads,
      log: vi.fn(),
      now: () => 5_000,
    });
    activeService = service;

    // Before backfill (0 embeddings): skips provider call, returns keyword matches + not-indexed notice.
    const beforeIndex = await service.hybridSearch("spend cap");
    expect(embedSpy).not.toHaveBeenCalled();
    expect(beforeIndex.mode).toBe("keyword");
    expect(beforeIndex.notice?.kind).toBe("not-indexed");
    expect(beforeIndex.active.map((h) => h.threadId)).toEqual([
      "thr_unanalyzed",
    ]);
    expect(beforeIndex.archived.map((h) => h.threadId)).toEqual([
      "thr_lex_arch",
    ]);

    await service.backfillNow();
    embedSpy.mockClear();

    // After backfill: semantic hit (thr_sem) + unanalyzed lexical hit (thr_unanalyzed) + archived hit (thr_lex_arch).
    const hybrid = await service.hybridSearch("spend cap");
    expect(embedSpy).toHaveBeenCalledTimes(1);
    expect(hybrid.mode).toBe("hybrid");
    expect(hybrid.notice).toBeNull();
    expect(hybrid.active.map((h) => h.threadId)).toEqual([
      "thr_unanalyzed",
      "thr_sem",
    ]);
    expect(hybrid.active.find((h) => h.threadId === "thr_sem")?.matchKind).toBe(
      "semantic",
    );
    expect(hybrid.archived.map((h) => h.threadId)).toEqual(["thr_lex_arch"]);

    // Repeated query with group workstream filter reuses cached query vector (zero extra embed calls)
    // and includes descendant workstream child under group.
    const filtered = await service.hybridSearch("spend cap", {
      workstreamId: group.id,
    });
    expect(embedSpy).toHaveBeenCalledTimes(1);
    expect(filtered.active.map((h) => h.threadId)).toEqual(["thr_sem"]);
    expect(filtered.archived).toEqual([]);

    // SpendCapError degrades cleanly to keyword-only results instead of throwing.
    usage.gate.admit = vi.fn(() => {
      throw new SpendCapError("Workstreams is paused: daily cap reached.", {
        level: "capped",
        limits: [],
      });
    });
    const capped = await service.hybridSearch("spend cap rfc");
    expect(capped.mode).toBe("keyword");
    expect(capped.notice?.kind).toBe("spend-cap");
    expect(capped.archived.map((h) => h.threadId)).toEqual(["thr_lex_arch"]);

    db.close();
  });
});
