import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it, vi } from "vitest";
import { Analyzer } from "../../src/server/analyzer.ts";
import { AgentRecaps } from "../../src/server/recap.ts";
import { openDatabase } from "../../src/server/db.ts";
import { Journal } from "../../src/server/journal.ts";
import { Organizer } from "../../src/server/organizer.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { WorkstreamService } from "../../src/server/service.ts";
import { createTestPluginHost } from "./test-host.ts";

async function countStatements(size: number) {
  const threads = Array.from({ length: size }, (_, i) =>
    makeThreadResponse({ id: `root-${i}`, title: `Fact ${i}` }),
  );
  const host = createTestPluginHost({
    sdk: {
      threads: {
        list: async ({
          offset = 0,
          limit = 100,
        }: { offset?: number; limit?: number } = {}) =>
          threads.slice(offset, offset + limit),
      },
      threadSections: { list: async () => [] },
    } as never,
  });
  const db = openDatabase(host.bb);
  const analyzer = new Analyzer({ db } as ConstructorParameters<
    typeof Analyzer
  >[0]);
  const recaps = new AgentRecaps({ db, bb: host.bb } as ConstructorParameters<
    typeof AgentRecaps
  >[0]);
  const service = new WorkstreamService(
    () => host.bb.sdk,
    db,
    new Journal(db),
    () => {},
  );
  const organizer = new Organizer({
    sdk: () => host.bb.sdk,
    db,
    service,
    workstreamStore: new WorkstreamStore(db),
    analyzer,
    reportedRecaps: (ids) => recaps.forThreads(ids, "reported"),
    onChange: () => {},
    hasActiveMembers: async () => false,
  });
  try {
    await service.reconcile();
    const statement = Object.getPrototypeOf(db.prepare("SELECT 1"));
    const calls = ["run", "get", "all"].map((method) =>
      vi.spyOn(statement, method),
    );
    const count = async () => {
      for (const spy of calls) spy.mockClear();
      const result = await organizer.run();
      expect(result.error).toBeNull();
      expect(result.counts.totalThreads).toBe(size);
      return calls.reduce((n, spy) => n + spy.mock.calls.length, 0);
    };
    return { changed: await count(), unchanged: await count() };
  } finally {
    vi.restoreAllMocks();
    organizer.dispose();
    recaps.dispose();
    await host.harness.lifecycle.dispose();
  }
}

it("gathers organizer facts in a fixed number of statements, including reconciliation", async () => {
  const small = await countStatements(1);
  const large = await countStatements(125);
  expect(large).toEqual(small);
  expect(large.changed).toBeLessThan(60);
  expect(large.unchanged).toBeLessThan(30);
});
