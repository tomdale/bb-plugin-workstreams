import { expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { fakeWorld } from "../fake-bb.ts";
import { setup, threadId, pullRequest, finding } from "./fixtures.ts";
import {
  addPrReviewFindingToolResultSchema,
  prReviewToolResultSchema,
  prReviewSessionSchema,
  PR_REVIEW_RENDERER_ID,
  type PrReviewResponse,
} from "../../../src/server/prReview/contracts.ts";
import { deliveredPrReviewResult } from "../../../src/server/prReview/history.ts";
import { buildPrReviewPayload } from "../../../src/server/prReview/translate.ts";

it.each(["dispatch", "recap", "queued request"])(
  "closes abandoned streams and orphaned approvals on %s",
  async (event) => {
    const { host, db, sessions } = setup();
    try {
      const questions = new QuestionStore(db, host.bb, undefined, sessions);
      const input = { threadId, pullRequest, findings: [finding("one")] };
      const waiting = sessions.prepareForApproval(input);
      questions.open(threadId, buildPrReviewPayload(waiting), "turn");
      const orphan = sessions.prepareForApproval(input);
      const stream = sessions.addFinding({ ...input, finding: finding("two") });
      const start = {
        seq: 1,
        createdAt: 0,
        type: "turn/started",
        scope: { kind: "turn", turnId: "turn" },
        data: {},
      };
      host.harness.sdk.stub("threads.events.list", async () => [start]);
      await questions.onActive(threadId);
      await questions.onDispatch({
        thread: { id: threadId },
        input: {
          text: "[Workstreams waiting 0f3a]\nThe waiting timeout expired.",
        },
      });
      expect(sessions.require(threadId, stream.session).status).toBe(
        "streaming",
      );
      if (event === "recap") await questions.onRecap(threadId, "turn");
      else if (event === "queued request") {
        host.harness.sdk.stub("threads.events.list", async () => [
          {
            seq: 2,
            createdAt: Date.now() + 1,
            type: "client/turn/requested",
            scope: { kind: "thread" },
            data: { input: [{ type: "text", text: "Next task" }] },
          },
          start,
        ]);
        await questions.onActive(threadId);
      } else
        await questions.onDispatch({
          thread: { id: threadId },
          input: { text: "Start another task" },
        });
      expect(sessions.require(threadId, stream.session).status).toBe(
        "dismissed",
      );
      expect(sessions.require(threadId, orphan.session).status).toBe(
        "dismissed",
      );
      expect(sessions.require(threadId, waiting.session).status).toBe(
        event === "recap" ? "awaiting_review" : "dismissed",
      );
    } finally {
      await host.harness.lifecycle.dispose();
    }
  },
);

it.each(["invalid answer", "request error", "dismissal"])(
  "keeps saved decisions recoverable after %s",
  async (mode) => {
    const w = await fakeWorld();
    try {
      w.addThread(threadId);
      const tool = (name: string, args: unknown) =>
        w.harness.behavior.callAgentTool(name, args, { threadId });
      const { session } = unpack(
        await tool("AddPullRequestReviewFinding", {
          pullRequest,
          finding: finding("a"),
        }),
      );
      const key = { threadId, session };
      await w.harness.behavior.callRpc("pr_review_save_draft", {
        ...key,
        decision: { findingId: "a", decision: "skip" },
      });
      if (mode === "request error")
        vi.spyOn(w.bb.ui, "requestInput").mockRejectedValueOnce(
          new Error("Disconnected"),
        );
      const call = tool("RequestPullRequestReviewApproval", {
        session,
        pullRequest,
      });
      if (mode === "request error") {
        expect(await call).toMatchObject({ isError: true });
      } else {
        expect(await call).toEqual({
          content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
        });
        await vi.waitFor(() =>
          expect(w.harness.pendingInteractions).toHaveLength(1),
        );
        const id = w.harness.pendingInteractions[0]!.id;
        if (mode === "dismissal") {
          const question = (await w.harness.behavior.callRpc(
            "question_pending",
            { threadId },
          )) as { id: string };
          w.harness.sdk.stub("threads.interactions.list", async () => [
            {
              id,
              status: "pending",
              origin: {
                kind: "plugin",
                pluginId: "workstreams",
                rendererId: PR_REVIEW_RENDERER_ID,
              },
              payload: { kind: "plugin", data: { durableId: question.id } },
            },
          ]);
          w.harness.sdk.stub(
            "threads.interactions.cancel",
            async ({ interactionId }) => {
              w.harness.cancelInteraction(interactionId);
              return {};
            },
          );
          await w.harness.behavior.callRpc("question_hide", {
            threadId,
            id: question.id,
            hidden: true,
          });
        } else w.harness.submitInteraction(id, { kind: "invalid" });
      }
      await vi.waitFor(async () => {
        const pending = (await w.harness.behavior.callRpc("question_pending", {
          threadId,
        })) as { id: string; recoverable: boolean } | null;
        expect(pending).toMatchObject({
          recoverable: true,
          payload: { session },
        });
      });
      const pending = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string };
      expect(w.sent).toHaveLength(0);
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({
        status: "awaiting_review",
        decisions: { a: { decision: "skip" } },
      });
      await w.harness.behavior.callRpc("question_recover", {
        threadId,
        id: pending.id,
        dismiss: false,
        value: {
          kind: "pull-request-review",
          session,
          outcome: "submit",
          review: { event: "COMMENT", body: "Looks good" },
          findings: [{ id: "a", decision: "skip", edited: false }],
        },
      });
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({ status: "submitted" });
    } finally {
      await w.harness.lifecycle.dispose();
    }
  },
);
const unpack = (result: unknown) =>
  JSON.parse((result as { content: { text: string }[] }).content[0]!.text);
it.each(["composer", "queue", "restart"] as const)(
  "streams, discusses and approves the exact edited review via %s",
  async (route) => {
    let w = await fakeWorld();
    w.addThread(threadId);
    try {
      const tool = (name: string, args: unknown, signal?: AbortSignal) =>
        w.harness.behavior.callAgentTool(name, args, { threadId, signal });
      const pending = async () => {
        await vi.waitFor(() =>
          expect(w.harness.pendingInteractions).toHaveLength(1),
        );
        return w.harness.pendingInteractions[0]!;
      };
      const first = addPrReviewFindingToolResultSchema.parse(
        unpack(
          await tool("AddPullRequestReviewFinding", {
            pullRequest,
            finding: finding("a"),
            expectedCount: 2,
          }),
        ),
      );
      const { session } = first;
      const key = { session, threadId };
      const edited = {
        ...finding("a").comment,
        body: "Keep the previously saved value.",
      };
      await w.harness.behavior.callRpc("pr_review_save_draft", {
        ...key,
        decision: { findingId: "a", decision: "post", comment: edited },
      });
      const second = addPrReviewFindingToolResultSchema.parse(
        unpack(
          await tool("AddPullRequestReviewFinding", {
            pullRequest,
            session,
            finding: finding("b"),
          }),
        ),
      );
      expect(second).toMatchObject({
        session,
        decidedCount: 1,
        findingCount: 2,
      });
      expect(
        await tool("RequestPullRequestReviewApproval", {
          session,
          pullRequest,
          summary: "Please revise",
          proposedEvent: "REQUEST_CHANGES",
        }),
      ).toEqual({
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      });
      const card = await pending();
      expect(card.rendererId).toBe(PR_REVIEW_RENDERER_ID);
      const discuss: PrReviewResponse = {
        kind: "pull-request-review",
        session,
        outcome: "discuss",
        findings: [
          { id: "a", decision: "post", edited: true, comment: edited },
          {
            id: "b",
            decision: "discuss",
            edited: false,
            feedback: "Is the value already saved?",
          },
        ],
      };
      w.harness.submitInteraction(card.id, discuss);
      await vi.waitFor(() => expect(w.sent).toHaveLength(1));
      const [discussInput] = w.sent.at(-1)!.input as { text: string }[];
      expect(deliveredPrReviewResult(discussInput!.text)).toMatchObject({
        outcome: "discuss",
      });
      const f = finding("b");
      expect(
        await tool("RequestPullRequestReviewApproval", {
          session,
          pullRequest,
          findings: [
            {
              ...f,
              comment: { ...f.comment, body: "Revised" },
              reply: "Only on retry.",
            },
          ],
        }),
      ).toEqual({
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      });
      const final = await pending();
      await w.harness.behavior.emitThreadEvent("interaction.pending", {
        thread: w.threads.get(threadId)!,
        interaction: {
          id: final.id,
          threadId,
          status: "pending",
          turnId: null,
          origin: {
            kind: "plugin",
            pluginId: "workstreams",
            rendererId: final.rendererId,
          },
          payload: { kind: "plugin", data: final.payload },
        } as never,
      });
      const active = prReviewSessionSchema.parse(
        await w.harness.behavior.callRpc("pr_review_active", { threadId }),
      );
      expect(active).toMatchObject({
        decisions: {
          a: { decision: "post", comment: edited },
          b: { decision: "undecided" },
        },
        findings: [
          { id: "a", revision: 1 },
          {
            id: "b",
            revision: 2,
            lastUserNote: "Is the value already saved?",
            previousBody: "Keep b",
          },
        ],
      });
      const answer: PrReviewResponse = {
        kind: "pull-request-review",
        session,
        outcome: "submit",
        review: { event: "COMMENT", body: "Final summary" },
        findings: [
          { id: "a", decision: "post", edited: true, comment: edited },
          { id: "b", decision: "skip", edited: false },
        ],
      };
      const { id } = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string };
      let result: unknown;
      if (route === "restart") {
        const image = w.bb.storage.database().serialize();
        await w.harness.lifecycle.dispose();
        expect(w.sent).toHaveLength(1);
        w = await fakeWorld({
          beforeActivate(host) {
            const db = host.bb.storage.database();
            const path = db.name;
            db.close();
            writeFileSync(path, image);
          },
        });
        w.addThread(threadId);
        expect(
          await w.harness.behavior.callRpc("question_pending", { threadId }),
        ).toMatchObject({ id, recoverable: true });
        await w.harness.behavior.callRpc("question_recover", {
          threadId,
          id,
          value: answer,
          dismiss: false,
        });
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        result = deliveredPrReviewResult(input!.text);
      } else {
        if (route === "queue") {
          w.harness.sdk.stub("threads.interactions.list", async () => [
            {
              id: final.id,
              status: "pending",
              origin: {
                kind: "plugin",
                pluginId: "workstreams",
                rendererId: PR_REVIEW_RENDERER_ID,
              },
              payload: { kind: "plugin", data: { durableId: id } },
            },
          ]);
          w.harness.sdk.stub(
            "threads.interactions.respond",
            async ({ interactionId, value }) => {
              w.harness.submitInteraction(interactionId, value);
              return {};
            },
          );
          await w.harness.behavior.callRpc("question_answer", {
            threadId,
            id,
            value: answer,
          });
        } else w.harness.submitInteraction(final.id, answer);
        await vi.waitFor(() => expect(w.sent).toHaveLength(2));
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        result = deliveredPrReviewResult(input!.text);
      }
      const approved = prReviewToolResultSchema.parse(result);
      expect(approved.github?.createReview?.body).toEqual({
        body: "Final summary",
        event: "COMMENT",
        commit_id: "abcdef1",
        comments: [
          { path: "widget.ts", line: 3, side: "RIGHT", body: edited.body },
        ],
      });
      expect(approved.findings[0]?.original).toEqual(finding("a").comment);
      const history = new QuestionStore(w.bb.storage.database(), w.bb);
      expect(await history.history(threadId)).toMatchObject([
        {
          status: "submitted",
          findings: [
            { id: "a", originalBody: "Keep a" },
            { id: "b", reply: "Only on retry." },
          ],
        },
        {
          status: "discuss",
          findings: [
            { id: "a" },
            {
              id: "b",
              commentBody: "Keep b",
              feedback: "Is the value already saved?",
            },
          ],
        },
      ]);
      expect(
        await w.harness.behavior.callRpc("question_at", {
          threadId,
          interactionId: final.id,
        }),
      ).toMatchObject({ status: "submitted", session });
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({ status: "submitted" });
      expect(
        await w.harness.behavior.callRpc("pr_review_active", { threadId }),
      ).toBeNull();
      expect(
        await w.harness.behavior.callRpc("question_pending", { threadId }),
      ).toBeNull();
    } finally {
      await w.harness.lifecycle.dispose();
    }
  },
);
async function reviewWorld() {
  let context: unknown = {
    existingPendingReview: null,
    currentHeadSha: "abcdef1",
    reviewer: { id: "U_me", login: "me" },
    latestSubmittedReview: null,
  };
  // The fake machine's environment has no checkout path: reading GitHub
  // needs only the machine's gh login.
  const w = await fakeWorld({
    readReviewContext: () => {
      if (context instanceof Error) throw context;
      return context;
    },
  });
  w.addThread(threadId);
  const tool = (name: string, args: unknown) =>
    w.harness.behavior.callAgentTool(name, args, { threadId }) as Promise<{
      isError?: boolean;
      content: { text: string }[];
    }>;
  const fileNote = {
    ...finding("c"),
    comment: {
      body: "File note",
      target: { kind: "file" as const, path: "widget.ts" },
    },
  };
  const open = async () => {
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    return w.harness.pendingInteractions[0]!;
  };
  expect(
    await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [finding("a"), finding("b"), fileNote],
      summary: "Summary",
    }),
  ).toEqual({ content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }] });
  const first = await open();
  const session = (first.payload as { session: string }).session;
  const answer: PrReviewResponse = {
    kind: "pull-request-review",
    session,
    outcome: "submit",
    review: { event: "COMMENT", body: "Summary" },
    findings: ["a", "b", "c"].map((id) => ({
      id,
      decision: "post" as const,
      edited: false,
    })),
  };
  const delivered = (n: number) =>
    prReviewToolResultSchema.parse(
      deliveredPrReviewResult(
        (w.sent[n]!.input as { text: string }[])[0]!.text,
      ),
    );
  w.harness.submitInteraction(first.id, answer);
  await vi.waitFor(() => expect(w.sent).toHaveLength(1));
  return {
    w,
    tool,
    open,
    answer,
    session,
    delivered,
    setContext: (next: unknown) => {
      context = next;
    },
  };
}

it("retries a partly applied submit by joining the pending review it left, without reposting its comments", async () => {
  const { w, tool, open, answer, session, delivered, setContext } =
    await reviewWorld();
  try {
    const initial = delivered(0).github!;
    expect(initial.createReview?.body.comments).toHaveLength(2);
    expect(initial.addThreads).toHaveLength(1);

    // createReview landed (summary and both line comments); the file thread failed.
    const retry = {
      pullRequest,
      session,
      submissionError: "addPullRequestReviewThread failed",
    };
    setContext(new Error("GitHub is unreachable"));
    const unreadable = await tool("RequestPullRequestReviewApproval", retry);
    expect(unreadable.isError).toBe(true);
    expect(unreadable.content[0]!.text).toContain("Could not read");

    const line = {
      subjectType: "LINE",
      line: 3,
      startLine: null,
      side: "RIGHT",
    };
    setContext({
      currentHeadSha: "abcdef1",
      reviewer: { id: "U_me", login: "me" },
      latestSubmittedReview: null,
      existingPendingReview: {
        id: 12,
        nodeId: "PRR_left",
        commentCount: 2,
        body: "Summary",
        comments: [
          { id: "PRRC_a", path: "widget.ts", body: "Keep a", ...line },
          { id: "PRRC_b", path: "widget.ts", body: "Keep b", ...line },
        ],
      },
    });
    expect(await tool("RequestPullRequestReviewApproval", retry)).toEqual({
      content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
    });
    w.harness.submitInteraction((await open()).id, answer);
    await vi.waitFor(() => expect(w.sent).toHaveLength(2));
    const plan = delivered(1).github!;
    expect(plan.createReview).toBeUndefined();
    expect(plan.addThreads?.map((t) => t.variables.input)).toEqual([
      {
        pullRequestReviewId: "PRR_left",
        path: "widget.ts",
        body: "File note",
        subjectType: "FILE",
      },
    ]);
    expect(plan.submit?.variables.input).toEqual({
      pullRequestReviewId: "PRR_left",
      event: "COMMENT",
      body: "Summary",
    });
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("refuses to plan again when the reported failure may have published the review", async () => {
  const { w, tool, session, setContext } = await reviewWorld();
  try {
    // The final submit landed but the agent lost its response: no pending
    // review is left, and the reviewer's latest review is a new one.
    setContext({
      currentHeadSha: "abcdef1",
      existingPendingReview: null,
      reviewer: { id: "U_me", login: "me" },
      latestSubmittedReview: {
        id: "PRR_new",
        submittedAt: "2026-12-04T12:00:40Z",
        url: "https://github.com/example/widgets/pull/7#pullrequestreview-1",
      },
    });
    const retry = {
      pullRequest,
      session,
      submissionError: "The connection closed",
    };
    const refused = await tool("RequestPullRequestReviewApproval", retry);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("may have published");
    // So is a read that could not find the reviewer's latest review.
    setContext({ currentHeadSha: "abcdef1", existingPendingReview: null });
    expect(
      (await tool("RequestPullRequestReviewApproval", retry)).content[0]!.text,
    ).toContain("Could not read");
    expect(w.harness.pendingInteractions).toHaveLength(0);
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("lets a retry through when the reviewer's earlier review predates the card", async () => {
  const earlier = {
    id: "PRR_old",
    // Inside any clock allowance: identity, not time, decides.
    submittedAt: new Date().toISOString(),
    url: "https://github.com/example/widgets/pull/7#pullrequestreview-0",
  };
  const w = await fakeWorld({
    readReviewContext: () => ({
      currentHeadSha: "abcdef1",
      existingPendingReview: null,
      latestSubmittedReview: earlier,
    }),
  });
  w.addThread(threadId);
  try {
    const tool = (args: unknown) =>
      w.harness.behavior.callAgentTool(
        "RequestPullRequestReviewApproval",
        args,
        { threadId },
      ) as Promise<{ isError?: boolean }>;
    await tool({ pullRequest, findings: [finding("a")] });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    const first = w.harness.pendingInteractions[0]!;
    const session = (first.payload as { session: string }).session;
    w.harness.submitInteraction(first.id, {
      kind: "pull-request-review",
      session,
      outcome: "submit",
      review: { event: "COMMENT", body: "" },
      findings: [{ id: "a", decision: "post", edited: false }],
    } satisfies PrReviewResponse);
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    expect(
      (
        await tool({
          pullRequest,
          session,
          submissionError: "createReview failed",
        })
      ).isError,
    ).toBeUndefined();
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("checks before posting that GitHub still matches the user's current approval", async () => {
  const pending = {
    id: 12,
    nodeId: "PRR_mine",
    commentCount: 1,
    body: "Notes",
    comments: [
      {
        id: "PRRC_1",
        path: "widget.ts",
        body: "My draft",
        subjectType: "LINE",
        line: 8,
        startLine: null,
        side: "RIGHT",
      },
    ],
  };
  const { w, tool, open, answer, session, delivered, setContext } =
    await reviewWorld();
  try {
    const check = (approval?: string) =>
      w.harness.behavior.runCli(
        [
          "pr",
          "review-check",
          session,
          ...(approval ? ["--approval", approval] : []),
        ],
        { threadId },
      );
    const first = delivered(0).approval!;
    expect(delivered(0).instruction).toContain(
      `bb workstreams pr review-check ${session} --approval ${first}`,
    );
    // The card opened with no pending review and the head at abcdef1.
    expect(await check(first)).toMatchObject({ exitCode: 0 });
    expect(await check()).toMatchObject({ exitCode: 1 });
    expect((await check("other")).stderr).toContain(
      "not the user's current approval",
    );
    setContext({
      currentHeadSha: "fedcba9",
      existingPendingReview: null,
      reviewer: { id: "U_me", login: "me" },
      latestSubmittedReview: null,
    });
    expect(await check(first)).toMatchObject({ exitCode: 1 });
    expect((await check(first)).stderr).toContain(
      "head moved to fedcba9; the user approved comments on abcdef1. Post nothing; the comments need a new review of the new head, requested without this session",
    );
    setContext(new Error("GitHub is unreachable"));
    expect((await check(first)).stderr).toContain("Could not read");
    setContext({
      currentHeadSha: "abcdef1",
      existingPendingReview: pending,
      reviewer: { id: "U_me", login: "me" },
      latestSubmittedReview: null,
    });
    expect((await check(first)).stderr).toContain(
      "started a pending review on GitHub after approving this one. Post nothing; reopen this session",
    );

    // Reopening the card retires the plan the agent held.
    await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      session,
      submissionError: "review-check: the user started a pending review",
    });
    const reopened = await open();
    expect((await check(first)).stderr).toContain(
      "not the user's current approval",
    );
    w.harness.submitInteraction(reopened.id, answer);
    await vi.waitFor(() => expect(w.sent).toHaveLength(2));
    const second = delivered(1).approval!;
    expect(second).not.toBe(first);
    expect(await check(second)).toMatchObject({ exitCode: 0 });
    expect(await check(first)).toMatchObject({ exitCode: 1 });
    expect(
      await w.harness.behavior.runCli(
        ["pr", "review-check", "nope", "--approval", second],
        { threadId },
      ),
    ).toMatchObject({ exitCode: 1 });
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("does not open a fresh card for a failed submit retried without its session", async () => {
  const { w, tool } = await reviewWorld();
  try {
    const refused = await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [finding("a")],
      submissionError: "The connection closed",
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("pass session");
    expect(w.harness.pendingInteractions).toHaveLength(0);
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("records an answer that bypassed the partial-snapshot block as not approved and keeps the session open", async () => {
  const w = await fakeWorld({
    readReviewContext: () => ({
      currentHeadSha: "abcdef1",
      // A pending review with more drafts than the read returned.
      existingPendingReview: {
        id: 12,
        nodeId: "PRR_mine",
        commentCount: 140,
        body: "",
        comments: [],
      },
      reviewer: { id: "U_me", login: "me" },
      latestSubmittedReview: null,
    }),
  });
  w.addThread(threadId);
  try {
    const tool = (args: unknown) =>
      w.harness.behavior.callAgentTool(
        "RequestPullRequestReviewApproval",
        args,
        { threadId },
      );
    await tool({ pullRequest, findings: [finding("a")] });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    const card = w.harness.pendingInteractions[0]!;
    const session = (card.payload as { session: string }).session;
    // An older client lets the user submit anyway.
    w.harness.submitInteraction(card.id, {
      kind: "pull-request-review",
      session,
      outcome: "submit",
      review: { event: "COMMENT", body: "" },
      findings: [{ id: "a", decision: "post", edited: false }],
    } satisfies PrReviewResponse);
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    const result = prReviewToolResultSchema.parse(
      deliveredPrReviewResult(
        (w.sent[0]!.input as { text: string }[])[0]!.text,
      ),
    );
    expect(result).toMatchObject({ outcome: "cancelled" });
    expect(result.github).toBeUndefined();
    const history = new QuestionStore(w.bb.storage.database(), w.bb);
    expect(await history.history(threadId)).toMatchObject([
      { status: "cancelled" },
    ]);
    // The session still awaits approval, so the agent can reopen it.
    await tool({ pullRequest, session });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("refuses an approval the card retired while review-check read GitHub", async () => {
  let release: (() => void) | null = null;
  let paused = false;
  const w = await fakeWorld({
    readReviewContext: async () => {
      if (paused) await new Promise<void>((resolve) => (release = resolve));
      return {
        currentHeadSha: "abcdef1",
        existingPendingReview: null,
        reviewer: { id: "U_me", login: "me" },
        latestSubmittedReview: null,
      };
    },
  });
  w.addThread(threadId);
  try {
    const tool = (args: unknown) =>
      w.harness.behavior.callAgentTool(
        "RequestPullRequestReviewApproval",
        args,
        { threadId },
      );
    await tool({ pullRequest, findings: [finding("a")] });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    const card = w.harness.pendingInteractions[0]!;
    const session = (card.payload as { session: string }).session;
    w.harness.submitInteraction(card.id, {
      kind: "pull-request-review",
      session,
      outcome: "submit",
      review: { event: "COMMENT", body: "" },
      findings: [{ id: "a", decision: "post", edited: false }],
    } satisfies PrReviewResponse);
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    const { approval } = prReviewToolResultSchema.parse(
      deliveredPrReviewResult(
        (w.sent[0]!.input as { text: string }[])[0]!.text,
      ),
    );
    paused = true;
    const check = w.harness.behavior.runCli(
      ["pr", "review-check", session, "--approval", approval!],
      { threadId },
    );
    await vi.waitFor(() => expect(release).not.toBeNull());
    // The agent reopens the card while the check waits on GitHub.
    paused = false;
    await tool({
      pullRequest,
      session,
      submissionError: "addPullRequestReviewThread failed",
    });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    release!();
    const result = await check;
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("not the user's current approval");
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("does not let an approval whose opening read failed post until the card reads GitHub", async () => {
  let online = false;
  const me = { id: "U_me", login: "me" };
  const w = await fakeWorld({
    readReviewContext: () => {
      if (!online) throw new Error("offline");
      return {
        currentHeadSha: "abcdef1",
        existingPendingReview: null,
        reviewer: me,
        latestSubmittedReview: null,
      };
    },
  });
  w.addThread(threadId);
  try {
    const tool = (args: unknown) =>
      w.harness.behavior.callAgentTool(
        "RequestPullRequestReviewApproval",
        args,
        { threadId },
      );
    await tool({ pullRequest, findings: [finding("a")] });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    const card = w.harness.pendingInteractions[0]!;
    const session = (card.payload as { session: string }).session;
    const answer = {
      kind: "pull-request-review",
      session,
      outcome: "submit",
      review: { event: "COMMENT", body: "" },
      findings: [{ id: "a", decision: "post", edited: false }],
    } satisfies PrReviewResponse;
    w.harness.submitInteraction(card.id, answer);
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    const approval = (n: number) =>
      prReviewToolResultSchema.parse(
        deliveredPrReviewResult(
          (w.sent[n]!.input as { text: string }[])[0]!.text,
        ),
      ).approval!;
    const check = (token: string) =>
      w.harness.behavior.runCli(
        ["pr", "review-check", session, "--approval", token],
        { threadId },
      );
    online = true;
    const refused = await check(approval(0));
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain("could not read GitHub when it opened");
    // Reopening reads GitHub and binds the account; the next approval passes.
    await tool({ pullRequest, session, submissionError: refused.stderr });
    await vi.waitFor(() =>
      expect(w.harness.pendingInteractions).toHaveLength(1),
    );
    w.harness.submitInteraction(w.harness.pendingInteractions[0]!.id, answer);
    await vi.waitFor(() => expect(w.sent).toHaveLength(2));
    expect(await check(approval(1))).toMatchObject({ exitCode: 0 });
  } finally {
    await w.harness.lifecycle.dispose();
  }
});
