import { expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { fakeWorld } from "../fake-bb.ts";
import { setup, threadId, pullRequest, finding } from "./fixtures.ts";
import {
  addPrReviewFindingToolResultSchema,
  prReviewGithubPlanSchema,
  prReviewToolResultSchema,
  prReviewSessionSchema,
  type PrReviewResponse,
} from "../../../src/server/prReview/contracts.ts";
import { deliveredCardId } from "../../../src/domain/deliveredCard.ts";
import { buildPrReviewPayload } from "../../../src/server/prReview/translate.ts";

/** Reads the stored `PrReviewToolResult` for a compact delivered review message. */
function deliveredReviewResult(bb: BbPluginApi, text: string) {
  const card = deliveredCardId(text);
  expect(card?.tool).toBe("RequestPullRequestReviewApproval");
  const row = bb.storage
    .database()
    .prepare("SELECT result FROM ws_question WHERE id = ?")
    .get(card!.id) as { result: string | null } | undefined;
  expect(row?.result).toBeTruthy();
  return prReviewToolResultSchema.parse(JSON.parse(row!.result!));
}

/** The thread's review cards, newest first, as the store records them. */
function reviewRecords(bb: BbPluginApi): unknown[] {
  return (
    bb.storage
      .database()
      .prepare(
        "SELECT review_history FROM ws_question WHERE thread_id = ? AND review_history IS NOT NULL ORDER BY created_at DESC, rowid DESC",
      )
      .all(threadId) as { review_history: string }[]
  ).map((row) => JSON.parse(row.review_history) as unknown);
}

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

it.each(["invalid answer", "dismissal"])(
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
      expect(
        await tool("RequestPullRequestReviewApproval", {
          session,
          pullRequest,
        }),
      ).toEqual({
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      });
      expect(w.harness.pendingInteractions).toHaveLength(0);
      const question = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string; recoverable: boolean; payload: { session: string } };
      expect(question).toMatchObject({
        recoverable: true,
        payload: { session },
      });
      if (mode === "dismissal") {
        await w.harness.behavior.callRpc("question_hide", {
          threadId,
          id: question.id,
          hidden: true,
        });
      } else {
        await expect(
          w.harness.behavior.callRpc("question_answer", {
            threadId,
            id: question.id,
            value: { kind: "invalid" },
          }),
        ).rejects.toThrow();
      }
      const pending = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string; recoverable: boolean; payload: { session: string } };
      expect(pending).toMatchObject({
        recoverable: true,
        payload: { session },
      });
      expect(w.sent).toHaveLength(0);
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({
        status: "awaiting_review",
        decisions: { a: { decision: "skip" } },
      });
      await w.harness.behavior.callRpc("question_answer", {
        threadId,
        id: pending.id,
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
it.each(["inline", "queue", "restart"] as const)(
  "streams, discusses and approves the exact edited review via %s",
  async (route) => {
    let w = await fakeWorld();
    w.addThread(threadId);
    try {
      const tool = (name: string, args: unknown, signal?: AbortSignal) =>
        w.harness.behavior.callAgentTool(name, args, { threadId, signal });
      const pendingQuestion = async () => {
        const pending = (await w.harness.behavior.callRpc("question_pending", {
          threadId,
        })) as {
          id: string;
          recoverable: boolean;
          payload: { session: string };
        } | null;
        expect(pending).not.toBeNull();
        return pending!;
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
      expect(w.harness.pendingInteractions).toHaveLength(0);
      const card = await pendingQuestion();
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
      await w.harness.behavior.callRpc("question_answer", {
        threadId,
        id: card.id,
        value: discuss,
      });
      expect(w.sent).toHaveLength(1);
      const [discussInput] = w.sent.at(-1)!.input as { text: string }[];
      expect(discussInput!.text).toContain("Outcome: discuss");
      expect(discussInput!.text).toContain("Is the value already saved?");
      expect(deliveredReviewResult(w.bb, discussInput!.text)).toMatchObject({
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
      const { id } = await pendingQuestion();
      let deliveredText = "";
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
        await w.harness.behavior.callRpc("question_answer", {
          threadId,
          id,
          value: answer,
        });
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        deliveredText = input!.text;
        result = deliveredReviewResult(w.bb, deliveredText);
      } else {
        await w.harness.behavior.callRpc("question_answer", {
          threadId,
          id,
          value: answer,
        });
        expect(w.sent).toHaveLength(2);
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        deliveredText = input!.text;
        result = deliveredReviewResult(w.bb, deliveredText);
      }
      const approved = prReviewToolResultSchema.parse(result);
      expect(deliveredText).toContain("Outcome: submit (`COMMENT`)");
      expect(deliveredText).toContain(
        `bb workstreams pr review-check ${session} --approval ${approved.approval} --plan`,
      );
      // Skipped finding body and original pre-edit body are not dumped into the message.
      expect(deliveredText).not.toContain("Keep a");
      expect(deliveredText).not.toContain("Revised");
      expect(approved.github?.createReview?.body).toEqual({
        body: "Final summary",
        event: "COMMENT",
        commit_id: "abcdef1",
        comments: [
          { path: "widget.ts", line: 3, side: "RIGHT", body: edited.body },
        ],
      });
      expect(approved.findings[0]?.original).toEqual(finding("a").comment);
      expect(reviewRecords(w.bb)).toMatchObject([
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
    const pending = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string; payload: { session: string } } | null;
    expect(pending).not.toBeNull();
    return pending!;
  };
  expect(
    await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [finding("a"), finding("b"), fileNote],
      summary: "Summary",
    }),
  ).toEqual({ content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }] });
  const first = await open();
  const session = first.payload.session;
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
    deliveredReviewResult(
      w.bb,
      (w.sent[n]!.input as { text: string }[])[0]!.text,
    );
  await w.harness.behavior.callRpc("question_answer", {
    threadId,
    id: first.id,
    value: answer,
  });
  expect(w.sent).toHaveLength(1);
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
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: (await open()).id,
      value: answer,
    });
    expect(w.sent).toHaveLength(2);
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
    const first = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string; payload: { session: string } };
    const session = first.payload.session;
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: first.id,
      value: {
        kind: "pull-request-review",
        session,
        outcome: "submit",
        review: { event: "COMMENT", body: "" },
        findings: [{ id: "a", decision: "post", edited: false }],
      } satisfies PrReviewResponse,
    });
    expect(w.sent).toHaveLength(1);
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
    const withPlan = await w.harness.behavior.runCli(
      ["pr", "review-check", session, "--approval", first, "--plan"],
      { threadId },
    );
    expect(withPlan.exitCode).toBe(0);
    expect(prReviewGithubPlanSchema.parse(JSON.parse(withPlan.stdout))).toEqual(
      delivered(0).github,
    );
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
    const driftedPlan = await w.harness.behavior.runCli(
      ["pr", "review-check", session, "--approval", first, "--plan"],
      { threadId },
    );
    expect(driftedPlan.exitCode).toBe(1);
    expect(driftedPlan.stdout).toBe("");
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
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: reopened.id,
      value: answer,
    });
    expect(w.sent).toHaveLength(2);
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
    const card = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string; payload: { session: string } };
    const session = card.payload.session;
    // An older client lets the user submit anyway.
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: card.id,
      value: {
        kind: "pull-request-review",
        session,
        outcome: "submit",
        review: { event: "COMMENT", body: "" },
        findings: [{ id: "a", decision: "post", edited: false }],
      } satisfies PrReviewResponse,
    });
    expect(w.sent).toHaveLength(1);
    const result = deliveredReviewResult(
      w.bb,
      (w.sent[0]!.input as { text: string }[])[0]!.text,
    );
    expect(result).toMatchObject({ outcome: "cancelled" });
    expect(result.github).toBeUndefined();
    expect(reviewRecords(w.bb)).toMatchObject([{ status: "cancelled" }]);
    // The session still awaits approval, so the agent can reopen it.
    await tool({ pullRequest, session });
    expect(
      await w.harness.behavior.callRpc("question_pending", { threadId }),
    ).not.toBeNull();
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
    const card = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string; payload: { session: string } };
    const session = card.payload.session;
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: card.id,
      value: {
        kind: "pull-request-review",
        session,
        outcome: "submit",
        review: { event: "COMMENT", body: "" },
        findings: [{ id: "a", decision: "post", edited: false }],
      } satisfies PrReviewResponse,
    });
    expect(w.sent).toHaveLength(1);
    const { approval } = deliveredReviewResult(
      w.bb,
      (w.sent[0]!.input as { text: string }[])[0]!.text,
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
    expect(
      await w.harness.behavior.callRpc("question_pending", { threadId }),
    ).not.toBeNull();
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
    const card = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string; payload: { session: string } };
    const session = card.payload.session;
    const answer = {
      kind: "pull-request-review",
      session,
      outcome: "submit",
      review: { event: "COMMENT", body: "" },
      findings: [{ id: "a", decision: "post", edited: false }],
    } satisfies PrReviewResponse;
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: card.id,
      value: answer,
    });
    expect(w.sent).toHaveLength(1);
    const approval = (n: number) =>
      deliveredReviewResult(
        w.bb,
        (w.sent[n]!.input as { text: string }[])[0]!.text,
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
    const reopened = (await w.harness.behavior.callRpc("question_pending", {
      threadId,
    })) as { id: string };
    await w.harness.behavior.callRpc("question_answer", {
      threadId,
      id: reopened.id,
      value: answer,
    });
    expect(w.sent).toHaveLength(2);
    expect(await check(approval(1))).toMatchObject({ exitCode: 0 });
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("auto-clamps minor off-by-one range spills and blocks unfixable target conflicts before opening the card", async () => {
  const hunkPatch = [
    "diff --git a/widget.ts b/widget.ts",
    "--- a/widget.ts",
    "+++ b/widget.ts",
    "@@ -95,4 +95,6 @@",
    " line 95",
    " line 96",
    "+line 97",
    "+line 98",
    " line 99",
    " line 100",
  ].join("\n");
  const w = await fakeWorld({
    readPrReviewCode: (input) => {
      const path = (input as { path: string }).path;
      if (path === "untouched.ts") {
        return {
          path,
          patch: "",
          files: { old: "same\n", new: "same\n" },
          threads: [],
          commentable: { LEFT: [], RIGHT: [] },
          anchor: {
            status: "unavailable",
            message: "No comment anchor on this path.",
          },
        };
      }
      return {
        path,
        patch: hunkPatch,
        files: { old: "old\n", new: "new\n" },
        threads: [],
        commentable: {
          LEFT: [95, 96, 97, 98],
          RIGHT: [95, 96, 97, 98, 99, 100],
        },
        anchor: {
          status: "unavailable",
          message: "No comment anchor on this path.",
        },
      };
    },
  });
  try {
    w.addThread(threadId);
    w.harness.sdk.stub("environments.get", async () => ({
      id: "env",
      hostId: "machine",
      path: "/work/widgets",
    }));
    const tool = (name: string, args: unknown) =>
      w.harness.behavior.callAgentTool(name, args, { threadId }) as Promise<{
        isError?: boolean;
        content: { text: string }[];
      }>;

    // 1. Streaming: range 99-101 spills 1 line past hunk 95-100 -> auto-clamped to 99-100.
    const streamed = addPrReviewFindingToolResultSchema.parse(
      unpack(
        await tool("AddPullRequestReviewFinding", {
          pullRequest,
          expectedCount: 2,
          finding: {
            ...finding("clamped"),
            comment: {
              target: {
                kind: "line",
                path: "widget.ts",
                side: "RIGHT",
                startLine: 99,
                line: 101,
              },
              body: "Record a presence boolean on this span.",
            },
          },
        }),
      ),
    );
    expect(streamed.adjusted).toMatch(/lines 99–101 to lines 99–100/);
    const sessionAfterStream = prReviewSessionSchema.parse(
      await w.harness.behavior.callRpc("pr_review_session", {
        threadId,
        session: streamed.session,
      }),
    );
    expect(sessionAfterStream.findings[0]!.comment.target).toEqual({
      kind: "line",
      path: "widget.ts",
      side: "RIGHT",
      startLine: 99,
      line: 100,
    });

    // 2. Streaming: suggestion block extending outside hunk is rejected, not auto-clamped.
    const suggestionConflict = await tool("AddPullRequestReviewFinding", {
      pullRequest,
      session: streamed.session,
      finding: {
        ...finding("bad-suggestion"),
        comment: {
          target: {
            kind: "line",
            path: "widget.ts",
            side: "RIGHT",
            startLine: 99,
            line: 101,
          },
          body: "Apply this:\n\n```suggestion\nfixed();\n```",
        },
      },
    });
    expect(suggestionConflict.isError).toBe(true);
    expect(suggestionConflict.content[0]!.text).toContain("suggestion block");
    expect(suggestionConflict.content[0]!.text).toContain("95–100");

    // 3. Single-shot approval: multiple conflicts are reported together without opening a card.
    const multiConflict = await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [
        {
          ...finding("off-by-one-single"),
          comment: {
            target: {
              kind: "line",
              path: "widget.ts",
              side: "RIGHT",
              line: 101,
            },
            body: "Single line outside hunk.",
          },
        },
        {
          ...finding("unchanged-file"),
          comment: {
            target: { kind: "file", path: "untouched.ts" },
            body: "File not in diff.",
          },
        },
      ],
    });
    expect(multiConflict.isError).toBe(true);
    expect(multiConflict.content[0]!.text).toContain(
      "2 findings have invalid comment targets",
    );
    expect(multiConflict.content[0]!.text).toContain("off-by-one-single");
    expect(multiConflict.content[0]!.text).toContain("nearest: 100");
    expect(multiConflict.content[0]!.text).toContain("unchanged-file");
    expect(
      await w.harness.behavior.callRpc("question_pending", { threadId }),
    ).toBeNull();

    // 4. Single-shot approval with an auto-clamped range opens the card cleanly and notes the adjustment.
    const opened = await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [
        {
          ...finding("ok-clamped"),
          comment: {
            target: {
              kind: "line",
              path: "widget.ts",
              side: "RIGHT",
              startLine: 99,
              line: 101,
            },
            body: "Record a presence boolean.",
          },
        },
      ],
    });
    expect(opened.isError).toBeUndefined();
    expect(opened.content[0]!.text).toContain(AWAITING_USER_RESULT_TEXT);
    expect(opened.content[0]!.text).toContain("lines 99–101 to lines 99–100");
    const active = prReviewSessionSchema.parse(
      await w.harness.behavior.callRpc("pr_review_active", { threadId }),
    );
    expect(active.findings[0]!.comment.target).toEqual({
      kind: "line",
      path: "widget.ts",
      side: "RIGHT",
      startLine: 99,
      line: 100,
    });
  } finally {
    await w.harness.lifecycle.dispose();
  }
});

it("detects a moved PR head before opening a review card, without blocking on stale cache when offline", async () => {
  let context: unknown = {
    currentHeadSha: "fedcba9876543210",
    existingPendingReview: null,
    reviewer: { id: "U_me", login: "me" },
    latestSubmittedReview: null,
  };
  const w = await fakeWorld({
    readReviewContext: () => {
      if (context instanceof Error) throw context;
      return context;
    },
  });
  try {
    w.addThread(threadId);
    const tool = (name: string, args: unknown) =>
      w.harness.behavior.callAgentTool(name, args, { threadId }) as Promise<{
        isError?: boolean;
        content: { text: string }[];
      }>;

    // Live GitHub shows a newer head -> rejected on first streamed finding and on approval.
    const streamConflict = await tool("AddPullRequestReviewFinding", {
      pullRequest,
      finding: finding("a"),
    });
    expect(streamConflict.isError).toBe(true);
    expect(streamConflict.content[0]!.text).toContain(
      "head moved from abcdef1 to fedcba9876543210",
    );

    const approvalConflict = await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [finding("a")],
    });
    expect(approvalConflict.isError).toBe(true);
    expect(approvalConflict.content[0]!.text).toContain(
      "head moved from abcdef1 to fedcba9876543210",
    );
    expect(
      await w.harness.behavior.callRpc("question_pending", { threadId }),
    ).toBeNull();

    // Offline (readReviewContext throws) -> does not falsely reject against stale cache.
    context = new Error("offline");
    const offlineOk = await tool("RequestPullRequestReviewApproval", {
      pullRequest,
      findings: [finding("a")],
    });
    expect(offlineOk.isError).toBeUndefined();
    expect(
      await w.harness.behavior.callRpc("question_pending", { threadId }),
    ).not.toBeNull();
  } finally {
    await w.harness.lifecycle.dispose();
  }
});
