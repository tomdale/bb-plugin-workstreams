import { afterEach, describe, expect, it } from "vitest";
import { fakeWorld } from "../fake-bb.ts";
import {
  REVIEW_TRIAGE_TOOL_NAME,
  reviewTriageGithubPlanSchema,
  reviewTriageSessionSchema,
  type ReviewTriageItemInput,
  type ReviewTriagePayload,
  type ReviewTriagePullRequest,
} from "../../../src/server/reviewTriage/contracts.ts";
import { deliveredCardId } from "../../../src/domain/deliveredCard.ts";
import { buildReviewTriageToolResult } from "../../../src/server/reviewTriage/translate.ts";

const PR: ReviewTriagePullRequest = {
  repository: "kestrel-dev/flag-router",
  number: 42,
  headSha: "3f9c2e1a",
  url: "https://github.com/kestrel-dev/flag-router/pull/42",
  title: "Shorten flag cache keys",
};

function makeItem(
  id: string,
  overrides: Partial<ReviewTriageItemInput> = {},
): ReviewTriageItemInput {
  return {
    id,
    title: `Comment ${id}`,
    severity: "non_blocking",
    source: {
      author: "sam",
      body: `Please check ${id}`,
      threadId: `PRRT_${id}`,
    },
    location: { path: "src/cache.ts", line: 18, side: "RIGHT" },
    assessment: {
      summary: `Analysis for ${id}`,
      rationale: "Low risk to fix before merge.",
    },
    recommendedAction: "fix",
    ...overrides,
  };
}

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

function isToolError(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    "isError" in result &&
    Boolean((result as { isError?: boolean }).isError)
  );
}

type PendingCard = { id: string; payload: ReviewTriagePayload };

describe("RequestReviewTriage tool and session lifecycle", () => {
  it("opens a triage card, preserves unchanged decisions across Discuss rounds, and delivers GitHub reply plans on confirm", async () => {
    world = await fakeWorld();
    const w = world;
    const alpha = w.addSection("Alpha");
    w.addThread("t1", { sectionId: alpha.id, title: "Flag router PR" });
    await w.harness.behavior.callRpc("refresh", null);

    // 1. Open pre-fix triage with 2 incoming PR comments.
    const opened = await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        title: "Triage Sam's review comments",
        pullRequest: PR,
        items: [
          makeItem("flag-name", { recommendedAction: "fix" }),
          makeItem("backoff", {
            recommendedAction: "reply",
            reply: {
              body: "Tracking backoff in a follow-up PR.",
              resolveThread: false,
            },
          }),
        ],
      },
      { threadId: "t1" },
    );
    expect(isToolError(opened)).toBe(false);

    const pending = (await w.harness.behavior.callRpc("question_pending", {
      threadId: "t1",
    })) as PendingCard | null;
    expect(pending).not.toBeNull();
    expect(pending!.payload).toMatchObject({
      kind: "review-triage",
      title: "Triage Sam's review comments",
      itemCount: 2,
    });
    const sessionId = pending!.payload.session;

    // 2. User saves a decision on "backoff" and sends a Discuss note on "flag-name".
    await w.harness.behavior.callRpc("review_triage_save_draft", {
      threadId: "t1",
      session: sessionId,
      decision: {
        itemId: "backoff",
        decision: "defer",
      },
    });

    await w.harness.behavior.callRpc("question_answer", {
      threadId: "t1",
      id: pending!.id,
      value: {
        kind: "review-triage",
        session: sessionId,
        outcome: "discuss",
        items: [
          {
            id: "flag-name",
            decision: "discuss",
            edited: false,
            feedback: "Does renaming break existing telemetry?",
            feedbackScope: "item",
          },
        ],
      },
    });

    expect(w.sent).toHaveLength(1);
    const discussText = (w.sent.at(-1)!.input as { text: string }[])[0]!.text;
    const discussCard = deliveredCardId(discussText);
    expect(discussCard?.tool).toBe(REVIEW_TRIAGE_TOOL_NAME);
    expect(discussText).toContain("Outcome: discuss");
    expect(discussText).toContain("Does renaming break existing telemetry?");
    expect(discussText).not.toContain("Tracking backoff in a follow-up PR.");
    const discussRecord = (await w.harness.behavior.callRpc("question_record", {
      id: discussCard!.id,
    })) as { kind?: string; status?: string; counts?: { discuss: number } };
    expect(discussRecord).toMatchObject({
      kind: "review-triage",
      status: "discuss",
      counts: { discuss: 1 },
    });

    // 3. Agent reopens the SAME session with only the revised item (after fixing it).
    const reopened = await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        session: sessionId,
        pullRequest: { ...PR, headSha: "9a8b7c6d" },
        items: [
          makeItem("flag-name", {
            assessment: {
              summary: "Renamed flag and updated telemetry.",
              fixedInCommit: "9a8b7c6d",
            },
            recommendedAction: "reply",
            reply: { body: "Renamed in 9a8b7c6d.", resolveThread: true },
            discussionReply: "Updated the telemetry key alongside the flag.",
          }),
        ],
      },
      { threadId: "t1" },
    );
    expect(isToolError(reopened)).toBe(false);

    const active = reviewTriageSessionSchema.parse(
      await w.harness.behavior.callRpc("review_triage_active", {
        threadId: "t1",
      }),
    );
    expect(active.session).toBe(sessionId);
    expect(active.items).toHaveLength(2);
    // Unchanged item kept its earlier "defer" decision!
    expect(active.decisions.backoff?.decision).toBe("defer");
    // Revised item reset to undecided and captured lastUserNote + discussionReply.
    const flagItem = active.items.find((i) => i.id === "flag-name");
    expect(flagItem?.revision).toBe(2);
    expect(flagItem?.lastUserNote).toBe(
      "Does renaming break existing telemetry?",
    );
    expect(flagItem?.discussionReply).toBe(
      "Updated the telemetry key alongside the flag.",
    );

    // 4. User confirms: post+resolve "flag-name" (with an edited reply) and defer "backoff".
    const pending2 = (await w.harness.behavior.callRpc("question_pending", {
      threadId: "t1",
    })) as PendingCard;
    await w.harness.behavior.callRpc("question_answer", {
      threadId: "t1",
      id: pending2!.id,
      value: {
        kind: "review-triage",
        session: sessionId,
        outcome: "confirm",
        items: [
          {
            id: "flag-name",
            decision: "reply",
            edited: true,
            reply: {
              body: "Good catch, renamed in 9a8b7c6d.",
              resolveThread: true,
            },
          },
          {
            id: "backoff",
            decision: "defer",
            edited: false,
          },
        ],
      },
    });

    expect(w.sent).toHaveLength(2);
    const confirmText = (w.sent.at(-1)!.input as { text: string }[])[0]!.text;
    const confirmCard = deliveredCardId(confirmText);
    expect(confirmCard?.tool).toBe(REVIEW_TRIAGE_TOOL_NAME);
    expect(confirmText).toContain("Outcome: confirm");
    expect(confirmText).toContain("Good catch, renamed in 9a8b7c6d.");
    expect(confirmText).toContain("Defer: `backoff`");
    // Original reply and inline GraphQL mutation bodies are kept out of the user message.
    expect(confirmText).not.toContain("addPullRequestReviewThreadReply");
    const approvalMatch = /--approval ([0-9a-f]+)/.exec(confirmText);
    expect(approvalMatch?.[1]).toBeTruthy();

    // The full receipt is hydrated via question_record RPC.
    const confirmRecord = (await w.harness.behavior.callRpc("question_record", {
      id: confirmCard!.id,
    })) as {
      kind?: string;
      status?: string;
      counts?: Record<string, number>;
      items?: Array<Record<string, unknown>>;
    };
    expect(confirmRecord).toMatchObject({
      kind: "review-triage",
      status: "confirmed",
      counts: {
        fix: 0,
        reply: 1,
        resolve: 1,
        defer: 1,
        skip: 0,
        discuss: 0,
      },
    });
    expect(confirmRecord.items?.[0]).toMatchObject({
      id: "flag-name",
      edited: true,
      originalReplyBody: "Renamed in 9a8b7c6d.",
    });

    // The exact approved GitHub operations are exported read-only via `pr triage-plan`.
    const planCli = await w.harness.behavior.runCli(
      ["pr", "triage-plan", sessionId, "--approval", approvalMatch![1]!],
      { threadId: "t1" },
    );
    expect(planCli.exitCode).toBe(0);
    const exportedPlan = reviewTriageGithubPlanSchema.parse(
      JSON.parse(planCli.stdout),
    );
    expect(exportedPlan.operations.map((o) => o.action)).toEqual([
      "reply_thread",
      "resolve_thread",
    ]);

    // Wrong or missing approval tokens are rejected.
    expect(
      await w.harness.behavior.runCli(
        ["pr", "triage-plan", sessionId, "--approval", "wrongtoken"],
        { threadId: "t1" },
      ),
    ).toMatchObject({ exitCode: 1 });
    expect(
      await w.harness.behavior.runCli(["pr", "triage-plan", sessionId], {
        threadId: "t1",
      }),
    ).toMatchObject({ exitCode: 1 });
  });

  it("supports non-PR local audit triage and rejects reply without pullRequest", async () => {
    world = await fakeWorld();
    const w = world;
    const alpha = w.addSection("Alpha");
    w.addThread("t2", { sectionId: alpha.id, title: "Local audit" });
    await w.harness.behavior.callRpc("refresh", null);

    const rejected = await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        title: "Invalid local reply",
        items: [
          {
            id: "bad",
            title: "Should reject reply",
            severity: "blocking",
            assessment: { summary: "Needs fix" },
            recommendedAction: "reply",
          },
        ],
      },
      { threadId: "t2" },
    );
    expect(isToolError(rejected)).toBe(true);

    const opened = await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        title: "Pre-ship audit findings",
        items: [
          {
            id: "null-guard",
            title: "Missing null check in parser",
            severity: "blocking",
            location: { path: "src/parser.ts", line: 42, side: "RIGHT" },
            assessment: {
              summary: "Throws on empty header.",
              effort: "3 lines",
            },
            recommendedAction: "fix",
          },
          {
            id: "naming-nit",
            title: "Rename helper",
            severity: "non_blocking",
            assessment: { summary: "Minor clarity improvement." },
            recommendedAction: "defer",
          },
        ],
      },
      { threadId: "t2" },
    );
    expect(isToolError(opened)).toBe(false);

    const active = reviewTriageSessionSchema.parse(
      await w.harness.behavior.callRpc("review_triage_active", {
        threadId: "t2",
      }),
    );
    const result = buildReviewTriageToolResult(active, {
      kind: "review-triage",
      session: active.session,
      outcome: "confirm",
      items: [
        { id: "null-guard", decision: "fix", edited: false },
        { id: "naming-nit", decision: "skip", edited: false },
      ],
    });
    expect(result.github).toBeUndefined();
    expect(result.instruction).not.toContain("WatchPullRequest");
    expect(result.counts).toEqual({
      fix: 1,
      reply: 0,
      resolve: 0,
      defer: 0,
      skip: 1,
      discuss: 0,
    });
  });

  it("reminds agents to arm WatchPullRequest after PR triage fixes/replies only when watchByDefault is on", () => {
    const session = reviewTriageSessionSchema.parse({
      session: "tri-watch",
      threadId: "t1",
      title: "Triage comments",
      pullRequest: PR,
      status: "awaiting_review",
      items: [
        {
          ...makeItem("flag-name", { recommendedAction: "fix" }),
          addedAt: 1,
          revision: 1,
        },
      ],
      decisions: {},
      hidden: false,
      updatedAt: 1,
    });
    const response = {
      kind: "review-triage" as const,
      session: "tri-watch",
      outcome: "confirm" as const,
      items: [{ id: "flag-name", decision: "fix" as const, edited: false }],
    };
    expect(
      buildReviewTriageToolResult(session, response, true).instruction,
    ).toContain("WatchPullRequest");
    expect(
      buildReviewTriageToolResult(session, response, false).instruction,
    ).not.toContain("WatchPullRequest");
  });

  it("preserves inline reply edits and decided summary during Discuss delivery", async () => {
    const { formatDeliveredReviewTriageMessage } =
      await import("../../../src/server/reviewTriage/translate.ts");
    const session = reviewTriageSessionSchema.parse({
      session: "tri-discuss-edits",
      threadId: "t1",
      title: "Triage comments",
      pullRequest: PR,
      status: "awaiting_review",
      items: [
        {
          ...makeItem("flag-name", {
            recommendedAction: "reply",
            reply: { body: "Original draft", resolveThread: false },
          }),
          addedAt: 1,
          revision: 1,
        },
        {
          ...makeItem("other-item", { recommendedAction: "fix" }),
          addedAt: 1,
          revision: 1,
        },
      ],
      decisions: {
        "other-item": {
          itemId: "other-item",
          decision: "fix",
          revision: 1,
        },
      },
      hidden: false,
      updatedAt: 1,
    });
    const result = buildReviewTriageToolResult(session, {
      kind: "review-triage",
      session: "tri-discuss-edits",
      outcome: "discuss",
      items: [
        {
          id: "flag-name",
          decision: "discuss",
          edited: true,
          reply: { body: "Edited reply draft", resolveThread: true },
          feedback: "Check wording?",
        },
      ],
    });
    expect(result.items[0]?.edited).toBe(true);
    expect(result.items[0]?.reply).toEqual({
      body: "Edited reply draft",
      resolveThread: true,
    });
    const msg = formatDeliveredReviewTriageMessage("card-1", session, result);
    expect(msg).toContain("Decided so far: 1 fix.");
    expect(msg).toContain("Inline reply edits saved in card:");
    expect(msg).toContain("Edited reply draft");
  });

  it("ignores stale draft revisions, preserves restored flag across finish, and dismisses orphaned sessions on new dispatch", async () => {
    world = await fakeWorld();
    const w = world;
    const alpha = w.addSection("Alpha");
    w.addThread("t-orphan", { sectionId: alpha.id, title: "Triage lifecycle" });
    await w.harness.behavior.callRpc("refresh", null);

    await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        title: "Lifecycle test",
        pullRequest: PR,
        items: [
          makeItem("a", { withdrawn: true }),
          makeItem("b", { recommendedAction: "fix" }),
        ],
      },
      { threadId: "t-orphan" },
    );
    const active = reviewTriageSessionSchema.parse(
      await w.harness.behavior.callRpc("review_triage_active", {
        threadId: "t-orphan",
      }),
    );

    // Restore withdrawn item `a` via draft save.
    await w.harness.behavior.callRpc("review_triage_save_draft", {
      threadId: "t-orphan",
      session: active.session,
      decision: {
        itemId: "a",
        decision: "discuss",
        revision: 1,
        restored: true,
        feedback: "Keep this item",
      },
    });

    // Submit Discuss -> pending question resolves, session stays awaiting_review with restored preserved.
    const pending = (await w.harness.behavior.callRpc("question_pending", {
      threadId: "t-orphan",
    })) as { id: string } | null;
    expect(pending?.id).toBeTruthy();
    await w.harness.behavior.callRpc("question_answer", {
      threadId: "t-orphan",
      id: pending!.id,
      value: {
        kind: "review-triage",
        session: active.session,
        outcome: "discuss",
        items: [
          {
            id: "a",
            decision: "discuss",
            edited: false,
            feedback: "Keep this item",
          },
        ],
      },
    });
    const afterDiscuss = reviewTriageSessionSchema.parse(
      await w.harness.behavior.callRpc("review_triage_active", {
        threadId: "t-orphan",
      }),
    );
    expect(afterDiscuss.decisions["a"]?.restored).toBe(true);

    // Revise item `b` to revision 2, save a rev-2 draft, then send a stale rev-1 draft.
    await w.harness.behavior.callAgentTool(
      REVIEW_TRIAGE_TOOL_NAME,
      {
        session: active.session,
        items: [makeItem("b", { recommendedAction: "defer" })],
      },
      { threadId: "t-orphan" },
    );
    await w.harness.behavior.callRpc("review_triage_save_draft", {
      threadId: "t-orphan",
      session: active.session,
      decision: { itemId: "b", decision: "fix", revision: 2 },
    });
    await w.harness.behavior.callRpc("review_triage_save_draft", {
      threadId: "t-orphan",
      session: active.session,
      decision: { itemId: "b", decision: "skip", revision: 1 },
    });
    const afterStale = reviewTriageSessionSchema.parse(
      await w.harness.behavior.callRpc("review_triage_active", {
        threadId: "t-orphan",
      }),
    );
    expect(afterStale.decisions["b"]?.decision).toBe("fix");
    expect(afterStale.decisions["b"]?.revision).toBe(2);

    // Submit Discuss again, then dispatch a brand new user message -> orphaned session is dismissed.
    const pending2 = (await w.harness.behavior.callRpc("question_pending", {
      threadId: "t-orphan",
    })) as { id: string } | null;
    await w.harness.behavior.callRpc("question_answer", {
      threadId: "t-orphan",
      id: pending2!.id,
      value: {
        kind: "review-triage",
        session: active.session,
        outcome: "discuss",
        items: [{ id: "b", decision: "discuss", edited: false, feedback: "?" }],
      },
    });
    const hook = w.harness.registrations.hooks["message.dispatch"]!;
    await hook({
      thread: { id: "t-orphan" },
      input: { text: "Move on to something else", blocks: [] },
      queuedMessages: [],
    } as never);
    const afterMoveOn = await w.harness.behavior.callRpc(
      "review_triage_active",
      {
        threadId: "t-orphan",
      },
    );
    expect(afterMoveOn).toBeNull();
  });
});
