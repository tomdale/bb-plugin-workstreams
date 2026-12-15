import { afterEach, describe, expect, it } from "vitest";
import { fakeWorld } from "../fake-bb.ts";
import { openDatabase } from "../../../src/server/db.ts";
import { WorkstreamStore } from "../../../src/server/workstreams.ts";
import type { ThreadSearchResult } from "../../../src/domain/threadEmbeddings.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

function seedAnalysis(
  w: World,
  threadId: string,
  title: string,
  digest: string,
  at: number,
) {
  openDatabase(w.bb)
    .prepare(
      "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES (?, 1, ?, ?)",
    )
    .run(
      threadId,
      at,
      JSON.stringify({
        title,
        goal: digest,
        digest,
        recap: title,
        state: "complete",
        ask: null,
        at,
        revision: 1,
        model: "openai/gpt-6-luna",
        traceId: null,
        reported: true,
      }),
    );
}

describe("CLI related and search commands", () => {
  it("runs `bb workstreams related` and `bb workstreams search` in JSON and text modes", async () => {
    const vectors: Record<string, number[]> = {
      "Fixing stacked rules": [1, 0, 0, 0],
      "Fixing reply alignment": [0.95, 0.3, 0, 0],
      "Unrelated billing": [0, 0, 1, 0],
    };

    world = await fakeWorld({
      embed: ({ inputs, dimensions }) => {
        const dims = dimensions ?? 1024;
        return {
          vectors: inputs.map((text) => {
            const firstLine = text.split("\n")[0]!;
            const base =
              vectors[firstLine] ??
              (text.toLowerCase().includes("divider") ||
              text.toLowerCase().includes("rule")
                ? [0.98, 0.2, 0, 0]
                : [0, 1, 0, 0]);
            const padded = Array.from<number>({ length: dims }).fill(0);
            for (let i = 0; i < base.length; i++) padded[i] = base[i]!;
            return padded;
          }),
          usage: { input: inputs.length * 30, output: 0, cost: 0.0002 },
        };
      },
    });
    const w = world;
    const section = w.addSection("Workstreams Plugin");
    const wsStore = new WorkstreamStore(openDatabase(w.bb));
    const ws = wsStore.create("Workstreams Plugin", "Plugin work", null, []);
    wsStore.bindSection(section.id, ws.id);

    const now = Date.now();
    const t1 = w.addThread("thr_src00001", {
      sectionId: section.id,
      title: "Fixing stacked rules",
    });
    const t2 = w.addThread("thr_rel00002", {
      sectionId: section.id,
      title: "Fixing reply alignment",
    });
    const t3 = w.addThread("thr_oth00003", {
      sectionId: section.id,
      title: "Unrelated billing",
    });
    wsStore.assign(t1.id, ws.id, { provenance: "manual" });
    wsStore.assign(t2.id, ws.id, { provenance: "manual" });

    seedAnalysis(
      w,
      t1.id,
      "Fixing stacked rules",
      "Remove duplicate horizontal rules below headers.",
      now,
    );
    seedAnalysis(
      w,
      t2.id,
      "Fixing reply alignment",
      "Keep enhanced reply headers aligned.",
      now - 1000,
    );
    seedAnalysis(
      w,
      t3.id,
      "Unrelated billing",
      "Audit invoice retry cron job.",
      now - 2000,
    );

    // Let startup reconcile + backfill populate vectors, then run `related` with ctx.threadId.
    await w.harness.behavior.callRpc("refresh", null);
    // Explicitly embed t2 and t3 by calling search/related after backfill timer or direct related call:
    await new Promise((resolve) => setTimeout(resolve, 2100));

    const relatedJson = await w.harness.behavior.runCli(
      ["related", "--json", "--min-score", "0.1"],
      { threadId: t1.id },
    );
    expect(relatedJson.exitCode).toBe(0);
    const parsed = JSON.parse(relatedJson.stdout ?? "{}") as ThreadSearchResult;
    expect(parsed.query).toEqual({ kind: "thread", threadId: t1.id });
    expect(parsed.index.embedded).toBe(3);
    expect(parsed.active[0]?.threadId).toBe(t2.id);

    const searchText = await w.harness.behavior.runCli([
      "search",
      "duplicate divider rules",
      "--min-score",
      "0.1",
    ]);
    expect(searchText.exitCode).toBe(0);
    expect(searchText.stdout).toContain(`@thread:${t1.id}`);
    expect(searchText.stdout).toContain(`@thread:${t2.id}`);
  });
});
