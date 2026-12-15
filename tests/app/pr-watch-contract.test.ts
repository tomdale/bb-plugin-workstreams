import { expect, it } from "vitest";
import { rpcContract, type PrWatchSummary } from "../../src/server/contract.ts";

it("sends the same watch summary in app state and check-now without the comparison baseline", () => {
  const summary: PrWatchSummary = {
    id: "watch",
    threadId: "thread",
    prId: "pr",
    url: "https://github.com/example/compiler/pull/17",
    events: ["re_review_needed"],
    note: null,
    status: "active",
    expiresAt: null,
    archiveOnTimeout: true,
    archiveOnMerge: true,
    createdAt: 1,
    triggeredAt: null,
    triggerSummary: null,
    waitingForSpendCap: true,
  };
  const stored = { ...summary, baseline: { headRefOid: "prior-head" } };
  expect(
    rpcContract.stateSlices.output.shape.pullRequestWatches.parse([stored]),
  ).toEqual([summary]);
  expect(
    rpcContract.pullRequestWatchCheckNow.output.parse({ watch: stored }),
  ).toEqual({ watch: summary });
  expect(
    rpcContract.pullRequestWatchCheckNow.output.parse({ watch: null }),
  ).toEqual({ watch: null });
});
