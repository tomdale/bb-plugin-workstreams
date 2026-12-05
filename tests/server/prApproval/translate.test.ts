import { describe, expect, it } from "vitest";
import {
  prApprovalToolInputSchema,
  prApprovalResponseSchema,
} from "../../../src/server/prApproval/contracts.ts";
import {
  assertPrApprovalPayloadFits,
  buildPrApprovalInteractionTitle,
  buildPrApprovalPayload,
  buildPrApprovalToolResult,
  describePrApprovalSubmission,
} from "../../../src/server/prApproval/translate.ts";
import {
  DELIVERED_PR_APPROVAL_PREFIX,
  deliveredPrApprovalResult,
  prApprovalResultRecord,
} from "../../../src/server/prApproval/history.ts";
import { PreviewTooLargeError } from "../../../src/server/questions/translate.ts";

describe("prApproval contracts and translation", () => {
  it("normalizes create drafts to default draft=false and preserves update draft omission", () => {
    const parsed = prApprovalToolInputSchema.parse({
      pullRequests: [
        {
          repository: " tomdale/bb-plugin-workstreams ",
          head: " tomdale/pr-card ",
          base: " main ",
          title: " Add PR review card ",
          body: "## Summary\n\nDetails.",
        },
        {
          action: "update",
          repository: "tomdale/bb-plugin-workstreams",
          head: "tomdale/fix-scroll",
          base: "main",
          number: 42,
          url: "https://github.com/tomdale/bb-plugin-workstreams/pull/42",
          title: "Fix scroll jump",
          body: "Updated body.",
        },
      ],
      summary: " Two PRs ready to review ",
    });

    const payload = buildPrApprovalPayload(parsed);
    expect(payload.summary).toBe("Two PRs ready to review");
    expect(payload.pullRequests[0]).toEqual({
      id: "pr0",
      action: "create",
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/pr-card",
      base: "main",
      title: "Add PR review card",
      body: "## Summary\n\nDetails.",
      draft: false,
    });
    expect(payload.pullRequests[1]).toEqual({
      id: "pr1",
      action: "update",
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/fix-scroll",
      base: "main",
      number: 42,
      url: "https://github.com/tomdale/bb-plugin-workstreams/pull/42",
      title: "Fix scroll jump",
      body: "Updated body.",
    });
    expect("draft" in payload.pullRequests[1]!).toBe(false);
  });

  it("rejects non-http URLs and blank fields", () => {
    expect(
      prApprovalToolInputSchema.safeParse({
        pullRequests: [
          {
            repository: "tomdale/repo",
            head: "feat",
            base: "main",
            title: "Ship",
            body: "",
            url: "javascript:alert(1)",
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      prApprovalToolInputSchema.safeParse({
        pullRequests: [
          {
            repository: "   ",
            head: "feat",
            base: "main",
            title: "Ship",
            body: "",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      prApprovalToolInputSchema.safeParse({
        pullRequests: [
          {
            repository: "tomdale/repo",
            head: "feat",
            base: "main",
            title: "x".repeat(257),
            body: "",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("tracks edited fields and original values on approval", () => {
    const payload = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            repository: "tomdale/bb-plugin-workstreams",
            head: "tomdale/pr-card",
            base: "main",
            title: "Original title",
            body: "Original body",
            draft: false,
          },
        ],
      }),
    );

    const unchanged = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          {
            id: "pr0",
            title: "Original title",
            body: "Original body",
            draft: false,
          },
        ],
      }),
    );
    expect(unchanged.edited).toBe(false);
    expect(unchanged.pullRequests[0]?.editedFields).toBeUndefined();
    expect(unchanged.instruction).toContain("Approved as shown");
    expect(unchanged.instruction).toContain("WatchPullRequest");

    const edited = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          {
            id: "pr0",
            title: "Polished title",
            body: "Original body\n\nExtra note.",
            draft: true,
          },
        ],
      }),
    );
    expect(edited.edited).toBe(true);
    expect(edited.pullRequests[0]?.editedFields).toEqual([
      "title",
      "body",
      "draft",
    ]);
    expect(edited.pullRequests[0]?.original).toEqual({
      title: "Original title",
      body: "Original body",
      draft: false,
    });
    expect(edited.instruction).toContain("Approved with user edits");
    expect(edited.instruction).toContain("do not ask for approval again");
    expect(edited.instruction).toContain("WatchPullRequest");

    const unwatched = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          {
            id: "pr0",
            title: "Original title",
            body: "Original body",
            draft: false,
          },
        ],
      }),
      undefined,
      false,
    );
    expect(unwatched.instruction).not.toContain("WatchPullRequest");

    const description = describePrApprovalSubmission(payload, edited);
    expect(description.title).toBe("Approved PR with edits: Polished title");
    expect(description.detail).toContain(
      "tomdale/bb-plugin-workstreams (tomdale/pr-card into main): Polished title",
    );
  });

  it("builds change-request results and round-trips delivered history records", () => {
    const payload = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            repository: "tomdale/bb-plugin-workstreams",
            head: "tomdale/pr-card",
            base: "main",
            title: "Add PR review card",
            body: "Body text",
            draft: false,
          },
        ],
      }),
    );
    const result = buildPrApprovalToolResult(
      payload,
      prApprovalResponseSchema.parse({
        kind: "pull-request-approval",
        decision: "changes_requested",
        pullRequests: [
          {
            id: "pr0",
            title: "Add PR review card",
            body: "Body text",
            draft: false,
          },
        ],
        feedback: "Mention the Queue view in the description.",
      }),
    );
    expect(result.decision).toBe("changes_requested");
    expect(result.feedback).toBe("Mention the Queue view in the description.");
    expect(result.instruction).toContain("Do not publish yet");

    const delivered = deliveredPrApprovalResult(
      `${DELIVERED_PR_APPROVAL_PREFIX}\n\n${JSON.stringify(result)}`,
    );
    expect(delivered).toEqual(result);

    const record = prApprovalResultRecord(result, "rec-1", 1234);
    expect(record?.kind).toBe("pull-request-approval");
    expect(record?.payload.pullRequests[0]?.title).toBe("Add PR review card");
    expect(record?.result?.feedback).toBe(
      "Mention the Queue view in the description.",
    );
  });

  it("builds descriptive titles and enforces the payload byte budget", () => {
    const single = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            repository: "tomdale/repo",
            head: "a",
            base: "main",
            title: "One",
            body: "",
            draft: true,
          },
        ],
      }),
    );
    expect(buildPrApprovalInteractionTitle(single)).toBe("Review draft PR");

    const update = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            action: "update",
            repository: "tomdale/repo",
            head: "a",
            base: "main",
            number: 99,
            title: "One",
            body: "",
          },
        ],
      }),
    );
    expect(buildPrApprovalInteractionTitle(update)).toBe(
      "Review PR #99 update",
    );

    const stack = buildPrApprovalPayload(
      prApprovalToolInputSchema.parse({
        pullRequests: [
          {
            repository: "tomdale/repo",
            head: "a",
            base: "main",
            title: "First",
            body: "x".repeat(35_000),
          },
          {
            repository: "tomdale/repo",
            head: "b",
            base: "a",
            title: "Second",
            body: "y".repeat(35_000),
          },
        ],
      }),
    );
    expect(buildPrApprovalInteractionTitle(stack)).toBe(
      "Review 2 pull requests",
    );
    expect(() => assertPrApprovalPayloadFits(stack)).toThrow(
      PreviewTooLargeError,
    );
  });
});
