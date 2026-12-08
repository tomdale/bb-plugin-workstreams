import { expect, it } from "vitest";
import { setup, threadId, pullRequest, finding } from "./fixtures.ts";
it("appends in streaming order, preserves draft edits, and isolates threads", async () => {
  const { host, publish, sessions: s } = setup();
  try {
    const f = finding("first");
    const { session } = s.addFinding({
      threadId,
      pullRequest,
      expectedCount: 2,
      finding: f,
    });
    const key = { session, threadId };
    s.saveDraft({
      ...key,
      decision: {
        findingId: f.id,
        decision: "post",
        comment: { ...f.comment, body: "My edit" },
      },
      envelope: { event: "APPROVE", summary: "Edited summary" },
      hidden: true,
    });
    const added = s.addFinding({
      ...key,
      pullRequest,
      finding: finding("second"),
    });
    expect(added).toMatchObject({
      findingCount: 2,
      decidedCount: 1,
      expectedCount: 2,
    });
    const before = s.require(threadId, session);
    const final = s.prepareForApproval({
      ...key,
      pullRequest,
      findings: [{ ...f, comment: { ...f.comment, body: "New draft" } }],
      proposedEvent: "REQUEST_CHANGES",
      summary: "Agent summary",
    });
    expect(final.findings.map((f) => f.id)).toEqual(["first", "second"]);
    expect(final.findings[0]).toMatchObject({
      revision: 2,
      addedAt: before.findings[0]!.addedAt,
      previousBody: f.comment.body,
    });
    expect(final).toMatchObject({
      hidden: false,
      envelope: { summary: "Edited summary", event: "APPROVE" },
      decisions: { first: { decision: "undecided", revision: 2 } },
    });
    expect(final.decisions.first).not.toHaveProperty("comment");
    expect(publish).toHaveBeenLastCalledWith("pr-review:review", {
      session,
      updatedAt: final.updatedAt,
    });
    expect(s.get("another", session)).toBeNull();
    expect(() =>
      s.prepareForApproval({
        ...key,
        pullRequest: { ...pullRequest, number: 8 },
      }),
    ).toThrow();
    s.deleteByThread(threadId);
    expect(s.getActive(threadId)).toBeNull();
  } finally {
    await host.harness.lifecycle.dispose();
  }
});
it("pins drafts to the finding revision, including skip and restored decisions", async () => {
  const { host, sessions: s, publish } = setup();
  try {
    const f = finding("one");
    const input = { threadId, pullRequest, finding: f };
    const { session } = s.addFinding(input);
    const key = { session, threadId };
    const decide = (decision: "discuss" | "skip" | "post") =>
      s.saveDraft({
        ...key,
        decision: {
          findingId: f.id,
          decision,
          feedback: "Explain the retry.",
          restored: true,
        },
      });
    const revise = (patch: Partial<typeof f>) =>
      s.prepareForApproval({
        ...key,
        pullRequest,
        findings: [{ ...f, ...patch }],
      });
    expect(decide("skip").decisions.one).toMatchObject({
      revision: 1,
      restored: true,
    });
    expect(revise({ title: "New title" }).decisions.one?.decision).toBe("skip");
    expect(revise({ reply: "On retry" }).decisions.one).toEqual({
      findingId: "one",
      revision: 2,
      decision: "undecided",
    });
    decide("discuss");
    const current = revise({
      comment: { ...f.comment, target: { kind: "file", path: "other.ts" } },
    });
    expect(current.findings[0]?.lastUserNote).toBe("Explain the retry.");
    expect(current.decisions.one).toEqual({
      findingId: "one",
      revision: 3,
      decision: "undecided",
    });
    publish.mockClear();
    expect(
      s.saveDraft({
        ...key,
        hidden: true,
        decision: {
          findingId: "one",
          decision: "post",
          revision: 2,
          comment: f.comment,
        },
      }),
    ).toEqual(current);
    expect(publish).not.toHaveBeenCalled();
    expect(s.require(threadId, session)).toEqual(current);
    decide("post");
    expect(revise({ withdrawn: true }).decisions.one).toEqual({
      findingId: "one",
      revision: 4,
      decision: "skip",
    });
  } finally {
    await host.harness.lifecycle.dispose();
  }
});
it("dismisses superseded streams and defaults withdrawn findings to skip", async () => {
  const { host, sessions: s } = setup();
  try {
    const input = { threadId, pullRequest, finding: finding("first") };
    const first = s.addFinding(input);
    const second = s.addFinding(input);
    expect(s.get(threadId, first.session)?.status).toBe("dismissed");
    const final = s.prepareForApproval({
      ...input,
      session: second.session,
      findings: [{ ...input.finding, withdrawn: true }],
    });
    expect(final.decisions.first?.decision).toBe("skip");
    const key = { session: final.session, threadId };
    s.markOutcome({
      ...key,
      outcome: "submit",
      response: {
        kind: "pull-request-review",
        session: key.session,
        outcome: "submit",
        findings: [{ id: "first", decision: "skip", edited: false }],
        review: { event: "APPROVE", body: "Approved edits" },
      },
    });
    expect(() => s.saveDraft({ ...key, hidden: true })).toThrow("closed");
    expect(() => s.prepareForApproval({ ...key, pullRequest })).toThrow(
      "closed",
    );
    expect(
      s.prepareForApproval({
        ...key,
        pullRequest,
        submissionError: "GitHub rejected this line",
      }),
    ).toMatchObject({
      status: "awaiting_review",
      submissionError: "GitHub rejected this line",
      envelope: { event: "APPROVE", summary: "Approved edits" },
    });
  } finally {
    await host.harness.lifecycle.dispose();
  }
});

it("reopens a chat-dismissed session via prepareForApproval while preserving prior decisions and recording priorReview", async () => {
  const { host, sessions: s } = setup();
  try {
    const f1 = finding("first");
    const f2 = finding("second");
    const opened = s.prepareForApproval({
      threadId,
      pullRequest,
      findings: [f1, f2],
      summary: "Initial summary",
      proposedEvent: "COMMENT",
    });
    const key = { session: opened.session, threadId };
    s.saveDraft({
      ...key,
      decision: { findingId: f1.id, decision: "post" },
    });
    s.markOutcome({ ...key, outcome: "dismissed" });
    expect(s.require(threadId, key.session).status).toBe("dismissed");
    expect(() => s.saveDraft({ ...key, hidden: true })).toThrow("closed");
    expect(() =>
      s.addFinding({
        threadId,
        pullRequest,
        session: key.session,
        finding: f2,
      }),
    ).toThrow("closed");

    const prior = {
      id: "PRR_prev",
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-12-07T20:00:00Z",
      url: "https://github.com/example/widgets/pull/7#pullrequestreview-1",
      commitOid: "00001111",
    };
    const reopened = s.prepareForApproval({
      ...key,
      pullRequest,
      findings: [{ ...f2, comment: { ...f2.comment, body: "Fixed anchor" } }],
      latestSubmittedReview: prior,
    });
    expect(reopened.status).toBe("awaiting_review");
    expect(reopened.decisions.first?.decision).toBe("post");
    expect(reopened.decisions.second).toMatchObject({
      decision: "undecided",
      revision: 2,
    });
    expect(reopened.priorReviewId).toBe(prior.id);
    expect(reopened.priorReview).toEqual(prior);
  } finally {
    await host.harness.lifecycle.dispose();
  }
});
