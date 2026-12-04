import { expect, it } from "vitest";
import {
  buildPrReviewToolResult as build,
  buildPrReviewPayload,
} from "../../../src/server/prReview/translate.ts";
import type { PrReviewResponse } from "../../../src/server/prReview/contracts.ts";
import { setup, finding, threadId, pullRequest } from "./fixtures.ts";
it("uses exact approved edits and rejects answers to another session or finding", async () => {
  const { sessions, host } = setup();
  try {
    const f = finding("one");
    const s = sessions.prepareForApproval({
      pullRequest,
      threadId,
      findings: [f],
    });
    expect(buildPrReviewPayload(s)).toEqual({
      kind: "pull-request-review",
      session: s.session,
      pullRequest,
      findingCount: 1,
    });
    const response: PrReviewResponse = {
      kind: "pull-request-review",
      session: s.session,
      outcome: "submit",
      review: { event: "COMMENT", body: "Final" },
      findings: [
        {
          id: "one",
          decision: "post",
          edited: true,
          comment: { ...f.comment, body: "Edited" },
        },
      ],
    };
    expect(build(s, response)).toMatchObject({
      findings: [{ original: f.comment, comment: { body: "Edited" } }],
      github: { createReview: { body: { comments: [{ body: "Edited" }] } } },
    });
    const pending = build(
      { ...s, existingPendingReview: { id: 9, commentCount: 1 } },
      response,
    );
    expect(pending.instruction).toContain(
      "Look up the node ID of pending review 9",
    );
    expect(pending.github?.createReview).toBeUndefined();
    expect(pending.github?.addThreads?.[0]?.variables.input).toMatchObject({
      pullRequestReviewId: "$pendingReview.node_id",
    });
    for (const patch of [
      { session: "wrong" },
      { findings: [] },
      { findings: [...response.findings, ...response.findings] },
      { findings: [{ ...response.findings[0]!, id: "other" }] },
    ])
      expect(() => build(s, { ...response, ...patch })).toThrow();
    for (const outcome of ["cancelled", "dismissed"] as const)
      expect(build(s, outcome).github).toBeUndefined();
  } finally {
    await host.harness.lifecycle.dispose();
  }
});
