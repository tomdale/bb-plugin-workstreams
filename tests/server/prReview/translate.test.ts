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
      {
        ...s,
        existingPendingReview: {
          id: 9,
          commentCount: 0,
          body: "",
          comments: [],
        },
      },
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
it("tells the agent which GitHub host to post to and reports the summary the joined review ends with", async () => {
  const { sessions, host } = setup();
  try {
    const enterprise = {
      ...pullRequest,
      url: "https://ghe.corp/example/widgets/pull/7",
    };
    const s = sessions.prepareForApproval({
      pullRequest: enterprise,
      threadId,
      findings: [finding("one")],
    });
    const response: PrReviewResponse = {
      kind: "pull-request-review",
      session: s.session,
      outcome: "submit",
      review: { event: "COMMENT", body: "Approved summary" },
      findings: [{ id: "one", decision: "post", edited: false }],
    };
    const result = build(s, response);
    expect(result.instruction).toContain("gh api --hostname ghe.corp");
    expect(result.instruction).toContain("WatchPullRequest");
    expect(result.instruction).toContain("re_review_needed and state_changed");
    const approved = build(s, {
      ...response,
      review: { event: "APPROVE", body: "Looks good" },
    });
    expect(approved.instruction).toContain("WatchPullRequest");
    expect(approved.instruction).toContain("re_review_needed only");
    expect(approved.instruction).toContain("archiveOnMerge: true");
    expect(approved.instruction).toContain("archiveOnTimeout: true");
    expect(approved.instruction).toContain("skip state_changed");
    expect(approved.instruction).not.toContain(
      "re_review_needed and state_changed",
    );
    const changesRequested = build(s, {
      ...response,
      review: { event: "REQUEST_CHANGES", body: "Please fix" },
    });
    expect(changesRequested.instruction).toContain(
      "re_review_needed and state_changed",
    );
    expect(build(s, response, false).instruction).not.toContain(
      "WatchPullRequest",
    );
    expect(
      build(s, {
        ...response,
        review: { event: "PENDING", body: "Draft summary" },
      }).instruction,
    ).not.toContain("WatchPullRequest");
    expect(result.github?.hostname).toBe("ghe.corp");
    const joined = build(
      {
        ...s,
        existingPendingReview: {
          id: 9,
          nodeId: "pending",
          commentCount: 0,
          body: "My draft notes",
          comments: [],
        },
      },
      response,
    );
    expect(joined.review?.body).toBe("My draft notes\n\nApproved summary");
    expect(joined.github?.submit?.variables.input).toMatchObject({
      body: "My draft notes\n\nApproved summary",
    });
  } finally {
    await host.harness.lifecycle.dispose();
  }
});

it("withholds the GitHub plan when the card could not read the whole pending review", async () => {
  const { sessions, host } = setup();
  try {
    const s = sessions.prepareForApproval({
      pullRequest,
      threadId,
      findings: [finding("one")],
    });
    const response: PrReviewResponse = {
      kind: "pull-request-review",
      session: s.session,
      outcome: "submit",
      review: { event: "COMMENT", body: "Approved summary" },
      findings: [{ id: "one", decision: "post", edited: false }],
    };
    for (const existingPendingReview of [
      // Stored before the reader fetched summaries and drafts.
      { id: 9, nodeId: "pending", commentCount: 2 },
      // More drafts than the read returned.
      { id: 9, nodeId: "pending", commentCount: 140, body: "", comments: [] },
    ]) {
      const result = build({ ...s, existingPendingReview }, response);
      expect(result).toMatchObject({ outcome: "cancelled" });
      expect(result.github).toBeUndefined();
      expect(result.review).toBeUndefined();
      expect(result.instruction).toMatch(/^Do not post\./);
    }
    const joined = build(
      {
        ...s,
        existingPendingReview: {
          id: 9,
          nodeId: "pending",
          commentCount: 0,
          body: "",
          comments: [],
        },
      },
      response,
    );
    expect(joined.instruction).toContain(
      `run bb workstreams pr review-check ${s.session}`,
    );
  } finally {
    await host.harness.lifecycle.dispose();
  }
});
