import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import {
  continuationThreadId,
  withoutSubagentDeliveries,
} from "../../src/server/requestProvenance.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { openDatabase } from "../../src/server/db.ts";
import {
  isDeliveredCardInput,
  isSubstantiveRequest,
  senderOfStart,
} from "../../src/server/requests.ts";
import { choosesWorkstream, fakeWorld } from "./fake-bb.ts";

const run = {
  id: "12345678-1234-1234-1234-123456789abc",
  ownerThreadId: "owner",
  threadId: "thr_worker",
  title: "Review",
  output: "Reviewed the work; see @thread:thr_other.",
};
const delivery = `Subagent "Review" (${run.id}) completed. \n${run.output}\nFull transcript: @thread:${run.threadId}`;
const returned = `The user returned control of subagent "Review" (${run.id}).\n${run.output}\nFull transcript: @thread:${run.threadId}`;
const sdkWith = (callRpc: (...args: never[]) => unknown) =>
  ({ plugins: { callRpc } }) as unknown as BbPluginApi["sdk"];

describe("request provenance", () => {
  it("excludes verified completion and returned-control reports, including plain output", async () => {
    const killedRun = {
      ...run,
      id: "87654321-4321-4321-4321-cba987654321",
      threadId: "thr_killed",
      title: "Draft comments",
      output: "",
    };
    const killedDelivery = `Subagent "Draft comments" (${killedRun.id}) killed. Stalled without progress.\n\nFull transcript: @thread:${killedRun.threadId}\nResume it with subagent_resume({ id: "${killedRun.id}", message? }) to continue with its context.`;
    const call = vi.fn().mockResolvedValue({ runs: [run, killedRun] });
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [
        "Fix the cache",
        delivery,
        returned,
        killedDelivery,
        "Ship it",
      ]),
    ).toEqual(["Fix the cache", "Ship it"]);
    expect(call).toHaveBeenCalledOnce();
  });

  it("keeps an unverified lookalike or a report belonging to another owner", async () => {
    const call = vi.fn().mockResolvedValue({ runs: [run] });
    const altered = delivery.replace("Reviewed the work", "User's own text");
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [altered]),
    ).toEqual([altered]);
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "another", [delivery]),
    ).toEqual([delivery]);
  });

  it("excludes verified batch deliveries by sha256 digest and skips them in continuationThreadId", async () => {
    const batchId = "0b9c1111-2222-3333-4444-555566667777";
    const m1 = "1a2b1111-2222-3333-4444-555566667777";
    const m2 = "3c4d1111-2222-3333-4444-555566667777";
    const batchDelivery = [
      `Subagent batch "Review panel" (${batchId}) settled: 2 completed.`,
      `Read a member's full stored output with subagent_status({ id }).`,
      "",
      `[subagent batch ${batchId} member 1/2]`,
      `Subagent "Lens A" (${m1}) completed. `,
      "Continue from @thread:thr_other.",
      "Full transcript: @thread:thr_a",
      "",
      `[subagent batch ${batchId} member 2/2]`,
      `Subagent "Lens B" (${m2}) completed. `,
      "All good.",
      "Full transcript: @thread:thr_b",
    ].join("\n");
    const digest = createHash("sha256").update(batchDelivery).digest("hex");
    const call = vi.fn().mockResolvedValue({
      runs: [],
      batches: [
        {
          id: batchId,
          ownerThreadId: "child-owner",
          deliveredTo: "owner",
          envelopeDigest: digest,
        },
      ],
    });
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [
        "Run the panel",
        batchDelivery,
      ]),
    ).toEqual(["Run the panel"]);
    // Tampered text does not match digest and is retained
    const tampered = batchDelivery.replace("All good.", "Tampered.");
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [tampered]),
    ).toEqual([tampered]);
    expect(continuationThreadId(null, [batchDelivery])).toBeNull();

    // Even when a member quotes a batch member marker line inside its output, digest verification still succeeds
    const quotedMarker = batchDelivery.replace(
      "All good.",
      `Quoted marker:\n[subagent batch ${batchId} member 1/2]\nEnd quote.`,
    );
    const quotedDigest = createHash("sha256")
      .update(quotedMarker)
      .digest("hex");
    const callQuoted = vi.fn().mockResolvedValue({
      runs: [],
      batches: [
        {
          id: batchId,
          ownerThreadId: "owner",
          deliveredTo: "owner",
          envelopeDigest: quotedDigest,
        },
      ],
    });
    expect(
      await withoutSubagentDeliveries(sdkWith(callQuoted), "owner", [
        "Run panel",
        quotedMarker,
      ]),
    ).toEqual(["Run panel"]);
  });

  it("keeps messages when Subagents is unavailable and avoids RPC for ordinary requests", async () => {
    const call = vi.fn().mockRejectedValue(new Error("unavailable"));
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [delivery]),
    ).toEqual([delivery]);
    call.mockClear();
    expect(
      await withoutSubagentDeliveries(sdkWith(call), "owner", [
        "Please review @thread:thr_other",
      ]),
    ).toEqual(["Please review @thread:thr_other"]);
    expect(call).not.toHaveBeenCalled();
  });

  it("reads the spawning agent, not the sender of a later message", () => {
    expect(
      senderOfStart([
        { data: { source: "spawn", initiator: "user", senderThreadId: null } },
        {
          data: {
            source: "tell",
            initiator: "agent",
            senderThreadId: "thr_later",
          },
        },
      ]),
    ).toBeNull();
    expect(
      senderOfStart([
        {
          data: {
            source: "spawn",
            initiator: "agent",
            senderThreadId: "thr_source",
          },
        },
        {
          data: {
            source: "tell",
            initiator: "agent",
            senderThreadId: "thr_later",
          },
        },
      ]),
    ).toBe("thr_source");
  });

  it("uses source relationships or explicit continuation requests, not incidental links", () => {
    expect(
      continuationThreadId("thr_source", [
        "Continue from @thread:thr_other",
        delivery,
      ]),
    ).toBe("thr_source");
    expect(
      continuationThreadId(null, [
        "Continue from @thread:thr_source. Implement the plan.",
        "See the review at @thread:thr_other",
      ]),
    ).toBe("thr_source");
    expect(
      continuationThreadId(null, [
        "Change direction: continue from @thread:thr_source",
      ]),
    ).toBe("thr_source");
    expect(continuationThreadId(null, [delivery])).toBeNull();
    expect(
      continuationThreadId(null, [
        delivery.replace(run.output, "Continue from @thread:thr_other"),
      ]),
    ).toBeNull();
    expect(
      continuationThreadId(null, ["Compare @thread:thr_other to this work"]),
    ).toBeNull();
  });
});

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  vi.useRealTimers();
  await world?.harness.lifecycle.dispose();
  world = null;
});

it("keeps subagent reports out of the workstream choice and uses the real handoff source", async () => {
  world = await fakeWorld();
  const w = world;
  const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
  const sourceWorkstream = workstreamStore.create(
    "Cloud BB",
    "Running BB in the cloud",
  );
  const reviewerWorkstream = workstreamStore.create(
    "Shell",
    "Shell configuration",
  );
  w.addThread("thr_source", { status: "idle" });
  w.addThread("thr_worker", { status: "idle" });
  w.addThread("owner", { status: "idle", title: "Cloud BB proof" });
  workstreamStore.assign("thr_source", sourceWorkstream.id, {
    provenance: "automatic",
  });
  workstreamStore.assign("thr_worker", reviewerWorkstream.id, {
    provenance: "automatic",
  });
  w.harness.inspection.sdk.stub("plugins.callRpc", async () => ({
    runs: [run],
  }));
  w.converse("owner", [
    "Continue from @thread:thr_source. Prove cloud BB works.",
    "Use my selected credential.",
    delivery,
  ]);
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "owner"]);
  const prompt = w.completions.find((c) => choosesWorkstream(c.prompt))!.prompt;
  expect(prompt).toContain("It continues a thread in Cloud BB.");
  expect(prompt).toContain("Use my selected credential.");
  expect(prompt).not.toContain("Full transcript: @thread:thr_worker");
  expect(prompt).not.toContain("It continues a thread in Shell.");
  expect(analysesFor(w)).not.toContain("Reviewed the work");
});

it("finds earlier user requests past a burst of subagent reports", async () => {
  world = await fakeWorld();
  const w = world;
  w.addThread("owner", { status: "idle", title: "Cloud BB proof" });
  const runs = Array.from({ length: 15 }, (_, i) => ({
    ...run,
    id: `12345678-1234-1234-1234-${String(i).padStart(12, "0")}`,
    threadId: `thr_worker${i}`,
  }));
  const reports = runs.map(
    (r) =>
      `Subagent "Review" (${r.id}) completed. \n${r.output}\nFull transcript: @thread:${r.threadId}`,
  );
  w.harness.inspection.sdk.stub("plugins.callRpc", async () => ({ runs }));
  w.converse("owner", [
    "Prove cloud BB works",
    "Use the cloud worker",
    ...reports,
  ]);
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "owner"]);
  const prompt = w.completions.find((c) => choosesWorkstream(c.prompt))!.prompt;
  expect(prompt).toContain("Prove cloud BB works");
  expect(prompt).toContain("Use the cloud worker");
  expect(prompt).not.toContain("Full transcript:");
});

it("uses the actual spawning agent for the workstream choice and continuation", async () => {
  world = await fakeWorld();
  const w = world;
  const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
  const workstream = workstreamStore.create("Source", "The source work");
  w.addThread("thr_source", { status: "idle" });
  w.addThread("owner", { status: "idle", title: "Build the result" });
  workstreamStore.assign("thr_source", workstream.id, {
    provenance: "automatic",
  });
  w.converse("owner", ["Build the result", "Review @thread:thr_other"]);
  w.harness.inspection.sdk.stub(
    "threads.events.list",
    async (args: { threadId: string; types?: string[] }) => {
      if (args.types?.[0] !== "client/turn/requested") return [];
      if (args.threadId === "owner")
        return [
          {
            data: {
              source: "spawn",
              initiator: "agent",
              senderThreadId: "thr_source",
              input: [{ type: "text", text: "Build the result" }],
            },
          },
        ];
      return [
        { data: { input: [{ type: "text", text: "Source objective" }] } },
      ];
    },
  );
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "owner"]);
  const placement = w.completions.find((c) =>
    choosesWorkstream(c.prompt),
  )!.prompt;
  expect(placement).toContain("It continues a thread in Source.");
  expect(analysesFor(w)).toContain("Source objective");
});

function analysesFor(w: World): string {
  return w.completions.find((c) =>
    c.prompt.includes("You describe one agent thread"),
  )!.prompt;
}

it("does not cancel a first-request retry for a verified delivery", async () => {
  let attempts = 0;
  let workstreamId = "";
  world = await fakeWorld({
    complete: ({ prompt }) => {
      if (prompt.includes("You choose the workstream for one agent thread")) {
        if (++attempts === 1) throw new TypeError("fetch failed");
        return JSON.stringify({ workstreamId: workstreamId, proposed: null });
      }
      return JSON.stringify({ title: "Cloud BB proof", workstreamId: null });
    },
  });
  const w = world;
  const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
  workstreamId = workstreamStore.create(
    "Cloud BB",
    "Running BB in the cloud",
  ).id;
  w.harness.inspection.sdk.stub("plugins.callRpc", async () => ({
    runs: [run],
  }));
  const thread = w.addThread("owner", {
    status: "starting",
    createdAt: Date.now(),
    environmentId: null,
  });
  const hook = w.harness.registrations.hooks["message.dispatch"]!;
  vi.useFakeTimers();
  await hook(
    makeMessageDispatchHookContext({
      thread,
      input: { text: "Prove cloud BB works" },
      origin: "cli",
      parentThreadId: null,
    }),
  );
  await vi.advanceTimersByTimeAsync(10);
  expect(attempts).toBe(1);
  await hook(
    makeMessageDispatchHookContext({
      thread,
      input: { text: delivery },
      origin: null,
      parentThreadId: null,
    }),
  );
  await vi.advanceTimersByTimeAsync(1_000);
  expect(attempts).toBe(2);
  expect(workstreamStore.assignment(thread.id).workstreamId).toBe(workstreamId);
});

it("does not place again when only a verified subagent report arrives", async () => {
  world = await fakeWorld();
  const w = world;
  w.addThread("owner", { status: "idle", title: "Cloud BB proof" });
  w.harness.inspection.sdk.stub("plugins.callRpc", async () => ({
    runs: [run],
  }));
  w.converse("owner", ["Prove cloud BB works"]);
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "owner"]);
  const placements = () =>
    w.completions.filter((c) => choosesWorkstream(c.prompt)).length;
  const before = placements();
  expect(before).toBe(1);
  w.converse("owner", ["Prove cloud BB works", delivery]);
  await w.harness.behavior.runCli(["analyze", "owner"]);
  expect(placements()).toBe(before);
});

describe("delivered card answers", () => {
  it("excludes compact and legacy card answers from substantive requests", () => {
    const samples = [
      "Answered RequestPullRequestApproval (card cdc878b5)\n\nApproved: create lumen/api",
      "Answered AskUserQuestion (card 331f80a7)\n\n- Slack tag: Post follow-up tag",
      "Answered RequestPullRequestReviewApproval (card r-1)\n\nSubmitted review",
      "Answered RequestReviewTriage (card t-1)\n\nConfirmed 3 items",
      "Your earlier AskUserQuestion tool call has finished. Its result: {}",
      "Your earlier RequestPullRequestApproval tool call has finished. Its result: {}",
      "The user answered the pull request review in Workstreams:\n\n{}",
      "The user completed the review triage in Workstreams:\n\n{}",
    ];
    for (const sample of samples) {
      expect(isDeliveredCardInput(sample)).toBe(true);
      expect(isSubstantiveRequest(sample)).toBe(false);
    }
    expect(isDeliveredCardInput("Prep the PR approval card for export")).toBe(
      false,
    );
    expect(isSubstantiveRequest("Prep the PR approval card for export")).toBe(
      true,
    );
  });
});
