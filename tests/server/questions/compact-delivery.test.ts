import { describe, expect, it } from "vitest";
import {
  buildInteractionPayload,
  buildToolResult,
  formatDeliveredQuestionMessage,
} from "../../../src/server/questions/translate.ts";
import { toolInputSchema } from "../../../src/server/questions/contracts.ts";
import {
  buildPrApprovalPayload,
  buildPrApprovalToolResult,
  formatDeliveredPrApprovalMessage,
} from "../../../src/server/prApproval/translate.ts";
import {
  prApprovalResponseSchema,
  prApprovalToolInputSchema,
} from "../../../src/server/prApproval/contracts.ts";
import {
  buildPrReviewToolResult,
  formatDeliveredPrReviewMessage,
} from "../../../src/server/prReview/translate.ts";
import type {
  PrReviewResponse,
  PrReviewSession,
} from "../../../src/server/prReview/contracts.ts";
import {
  buildReviewTriageToolResult,
  formatDeliveredReviewTriageMessage,
} from "../../../src/server/reviewTriage/translate.ts";
import type {
  ReviewTriageResponse,
  ReviewTriageSession,
} from "../../../src/server/reviewTriage/contracts.ts";
import { isSyntheticTurnRequest } from "../../../src/server/postTurn/anchor.ts";

describe("compact delivered card messages", () => {
  it("omits artifacts, details, options, previews, and raw submission from AskUserQuestion messages", () => {
    const hugeArtifact = "A".repeat(12_000);
    const payload = buildInteractionPayload(
      toolInputSchema.parse({
        questions: [
          {
            header: "Publish",
            question: "Should I publish this issue as written?",
            details: "Target repository: acme/web",
            artifacts: [
              {
                title: "Issue body",
                format: "markdown",
                content: hugeArtifact,
              },
            ],
            options: [
              {
                label: "Publish now (Recommended)",
                description: "Creates the GitHub issue immediately.",
                preview: "Issue preview text that should not be echoed.",
              },
              {
                label: "Revise first",
                description: "Keep editing before publishing.",
              },
            ],
          },
          {
            header: "Scope",
            question: "Which environments?",
            multiSelect: true,
            options: [{ label: "Staging" }, { label: "Production" }],
          },
        ],
      }),
    );
    const result = buildToolResult(payload, {
      answers: {
        q0: { selected: ["q0o0"], freeText: "Tag it as p1" },
        q1: { selected: ["q1o0", "q1o1"] },
      },
    });
    const text = formatDeliveredQuestionMessage("q-art-1", payload, result);
    expect(text).toContain("Answered AskUserQuestion (card q-art-1)");
    expect(text).toContain("- Publish: Publish now (Recommended)");
    expect(text).toContain("  Notes: Tag it as p1");
    expect(text).toContain("- Scope: Staging, Production");
    expect(text).not.toContain("AAAA");
    expect(text).not.toContain("Issue preview text");
    expect(text).not.toContain("Revise first");
    expect(text.length).toBeLessThan(250);
    expect(JSON.stringify(result).length).toBeGreaterThan(12_000);
  });

  it("falls back to full prompts when two answered questions share the same header", () => {
    const payload = buildInteractionPayload(
      toolInputSchema.parse({
        questions: [
          {
            header: "Target",
            question: "Which staging target?",
            options: [{ label: "us-east" }],
          },
          {
            header: "Target",
            question: "Which prod target?",
            options: [{ label: "eu-west" }],
          },
        ],
      }),
    );
    const result = buildToolResult(payload, {
      answers: {
        q0: { selected: ["q0o0"] },
        q1: { selected: ["q1o0"] },
      },
    });
    const text = formatDeliveredQuestionMessage("q-dup", payload, result);
    expect(text).toContain("- Which staging target?: us-east");
    expect(text).toContain("- Which prod target?: eu-west");
  });

  it("includes user-edited artifacts verbatim with safe fences while omitting unchanged ones", () => {
    const payload = buildInteractionPayload(
      toolInputSchema.parse({
        questions: [
          {
            header: "Draft",
            question: "How would you like to proceed with this draft?",
            artifacts: [
              {
                title: "Slack post",
                format: "markdown",
                content: "Original Slack post.",
              },
              {
                title: "Unchanged appendix",
                format: "text",
                content: "SECRET_UNCHANGED_APPENDIX",
              },
            ],
            options: [
              { label: "Post to #release-updates (Recommended)" },
              { label: "Revise first" },
            ],
          },
        ],
      }),
    );
    const editedBody = "Rephrased post with snippet:\n```ts\nconst x = 1;\n```";
    const result = buildToolResult(payload, {
      answers: {
        q0: {
          selected: ["q0o0"],
          freeText: "Also mention the docs team",
          artifactEdits: [{ index: 0, content: editedBody }],
        },
      },
    });
    const text = formatDeliveredQuestionMessage("q-art-edit", payload, result);
    expect(text).toContain("- Draft: Post to #release-updates (Recommended)");
    expect(text).toContain("  Notes: Also mention the docs team");
    expect(text).toContain(
      '  Edited artifact "Slack post" (use this exact text):',
    );
    expect(text).toContain("````markdown");
    expect(text).toContain("Rephrased post with snippet:");
    expect(text).not.toContain("SECRET_UNCHANGED_APPENDIX");
  });

  it("keeps unedited PR approvals tiny and sends only edited fields with safe fences when edited", () => {
    const bigBody = `## Summary\n\n${"Detail line.\n".repeat(400)}`;
    const payload = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            repository: "acme/web",
            head: "tomdale/layer-1",
            base: "main",
            title: "Layer 1",
            body: bigBody,
            draft: false,
          },
          {
            repository: "acme/web",
            head: "tomdale/layer-2",
            base: "tomdale/layer-1",
            title: "Layer 2",
            body: bigBody,
            draft: false,
          },
        ],
      }),
    );

    const unedited = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          { id: "pr0", title: "Layer 1", body: bigBody, draft: false },
          { id: "pr1", title: "Layer 2", body: bigBody, draft: false },
        ],
      }),
    );
    const uneditedText = formatDeliveredPrApprovalMessage(
      "q-pr-1",
      payload,
      unedited,
    );
    expect(uneditedText).toContain("Approved as shown (2 PRs):");
    expect(uneditedText).not.toContain("Detail line.");
    expect(uneditedText.length).toBeLessThan(400);
    expect(JSON.stringify(unedited).length).toBeGreaterThan(20_000);

    const editedBody = "Updated body\n```ts\nconsole.log(1);\n```";
    const edited = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          { id: "pr0", title: "Layer 1", body: bigBody, draft: false },
          {
            id: "pr1",
            title: "Layer 2 revised",
            body: editedBody,
            draft: true,
          },
        ],
      }),
      false,
    );
    const editedText = formatDeliveredPrApprovalMessage(
      "q-pr-2",
      payload,
      edited,
      false,
    );
    expect(editedText).toContain("(unchanged)");
    expect(editedText).toContain("- Title: Layer 2 revised");
    expect(editedText).toContain("- Draft: true (Draft)");
    expect(editedText).toContain("````markdown\n");
    expect(editedText).toContain(editedBody);
    expect(editedText).not.toContain("Detail line.");
    expect(editedText).not.toContain("WatchPullRequest");
  });

  it("drops unedited/skipped comment bodies and inline github JSON from PR review submissions", () => {
    const makeFinding = (id: string) => ({
      id,
      title: `Finding ${id}`,
      disposition: "blocking" as const,
      origin: "introduced" as const,
      orientation: {
        path: "src/a.ts",
        line: 10,
        side: "RIGHT" as const,
        context: "Context",
      },
      explanation: { steps: [{ text: "Step 1" }] },
      assessment: {
        impact: "Impact",
        verification: { method: "static" as const, finderModel: "gpt-6" },
      },
      comment: {
        target: {
          kind: "line" as const,
          path: "src/a.ts",
          line: 10,
          side: "RIGHT" as const,
        },
        body: `Detailed comment for ${id}: ${"explanation ".repeat(140)}`,
      },
      addedAt: 1,
      revision: 1,
    });
    const session: PrReviewSession = {
      session: "sess-1",
      threadId: "thr_1",
      pullRequest: {
        repository: "acme/web",
        number: 104,
        headSha: "abcdef1234567",
        url: "https://github.com/acme/web/pull/104",
      },
      status: "awaiting_review",
      summary: "Overall review summary.",
      proposedEvent: "COMMENT",
      envelope: { summary: "Overall review summary.", event: "COMMENT" },
      findings: ["f1", "f2", "f3", "f4", "f5", "f6"].map(makeFinding),
      decisions: {},
      hidden: false,
      updatedAt: 1,
    };
    const response: PrReviewResponse = {
      kind: "pull-request-review",
      session: "sess-1",
      outcome: "submit",
      review: { event: "COMMENT", body: "Overall review summary." },
      findings: [
        { id: "f1", decision: "post", edited: false },
        { id: "f2", decision: "post", edited: false },
        { id: "f3", decision: "post", edited: false },
        { id: "f4", decision: "post", edited: false },
        { id: "f5", decision: "post", edited: false },
        { id: "f6", decision: "skip", edited: false },
      ],
    };
    const result = buildPrReviewToolResult(session, response, true);
    const text = formatDeliveredPrReviewMessage(
      "q-rev-1",
      session,
      result,
      true,
    );

    expect(text).toContain(
      "Answered RequestPullRequestReviewApproval (card q-rev-1)",
    );
    expect(text).toContain(
      "Outcome: submit (`COMMENT`) on acme/web#104 @ `abcdef1234567`",
    );
    expect(text).toContain("Summary: unchanged");
    expect(text).toContain("Post (unchanged): `f1`, `f2`, `f3`, `f4`, `f5`");
    expect(text).toContain("Skip: `f6`");
    expect(text).toContain(
      `bb workstreams pr review-check sess-1 --approval ${result.approval} --plan > "$plan"`,
    );
    expect(text).not.toContain("Detailed comment for");
    expect(text).not.toContain("addPullRequestReviewThread");
    expect(text.length).toBeLessThan(1200);
    expect(JSON.stringify(result).length).toBeGreaterThan(18_000);

    // 0-finding APPROVE uses archiveOnClose/archiveOnTimeout and omits addThreads boilerplate.
    const approveSession: PrReviewSession = { ...session, findings: [] };
    const approveResult = buildPrReviewToolResult(
      approveSession,
      {
        kind: "pull-request-review",
        session: "sess-1",
        outcome: "submit",
        review: { event: "APPROVE", body: "Looks good." },
        findings: [],
      },
      true,
    );
    const approveText = formatDeliveredPrReviewMessage(
      "q-rev-2",
      approveSession,
      approveResult,
      true,
    );
    expect(approveText).toContain("Findings: none");
    expect(approveText).toContain("archiveOnClose: true");
    expect(approveText).toContain("archiveOnTimeout: true");
    expect(approveText).not.toContain("addThreads");
    expect(approveText).not.toContain("state_changed");
  });

  it("formats compact review triage messages for PR and local audit sessions", () => {
    const session: ReviewTriageSession = {
      session: "triage_1",
      threadId: "thr_1",
      title: "Triage comments",
      pullRequest: {
        repository: "acme/web",
        number: 77,
        headSha: "1234567",
      },
      status: "awaiting_review",
      items: [
        {
          id: "c1",
          title: "Comment 1",
          severity: "blocking",
          source: { author: "sam", body: "Fix this", threadId: "PRRT_1" },
          assessment: { summary: "Needs fix" },
          recommendedAction: "reply",
          reply: { body: "Fixed in 1234567.", resolveThread: true },
          addedAt: 1,
          revision: 1,
        },
        {
          id: "c2",
          title: "Comment 2",
          severity: "non_blocking",
          source: { author: "sam", body: "Check edge", threadId: "PRRT_2" },
          assessment: { summary: "Check" },
          recommendedAction: "fix",
          addedAt: 1,
          revision: 1,
        },
      ],
      decisions: {},
      hidden: false,
      updatedAt: 1,
    };
    const response: ReviewTriageResponse = {
      kind: "review-triage",
      session: "triage_1",
      outcome: "confirm",
      items: [
        {
          id: "c1",
          decision: "reply",
          edited: false,
          reply: { body: "Fixed in 1234567.", resolveThread: true },
        },
        { id: "c2", decision: "fix", edited: false },
      ],
    };
    const result = buildReviewTriageToolResult(session, response);
    const text = formatDeliveredReviewTriageMessage("q-tri-1", session, result);

    expect(text).toContain("Answered RequestReviewTriage (card q-tri-1)");
    expect(text).toContain("Fix: `c2`");
    expect(text).toContain("Reply (unchanged): `c1` (resolve thread)");
    expect(text).toContain(
      `bb workstreams pr triage-plan triage_1 --approval ${result.approval} > "$plan"`,
    );
    expect(text).not.toContain("Fixed in 1234567.");
    expect(text).not.toContain("addPullRequestReviewThreadReply");

    // Local audit triage omits triage-plan when no GitHub ops exist.
    const localSession: ReviewTriageSession = {
      ...session,
      pullRequest: undefined,
      items: [{ ...session.items[1]!, source: undefined }],
    };
    const localResult = buildReviewTriageToolResult(localSession, {
      kind: "review-triage",
      session: "triage_1",
      outcome: "confirm",
      items: [{ id: "c2", decision: "fix", edited: false }],
    });
    const localText = formatDeliveredReviewTriageMessage(
      "q-tri-2",
      localSession,
      localResult,
    );
    expect(localText).toContain("Fix: `c2`");
    expect(localText).not.toContain("triage-plan");
  });

  it("treats compact delivered card messages as synthetic turn callbacks", () => {
    expect(
      isSyntheticTurnRequest({
        data: {
          input: [
            {
              type: "text",
              text: "Answered RequestPullRequestReviewApproval (card q-1)\n\nOutcome: submit",
            },
          ],
        },
      }),
    ).toBe(true);
    expect(
      isSyntheticTurnRequest({
        data: {
          input: [
            {
              type: "text",
              text: "Please also check the timeout handling",
            },
          ],
        },
      }),
    ).toBe(false);
  });
});
