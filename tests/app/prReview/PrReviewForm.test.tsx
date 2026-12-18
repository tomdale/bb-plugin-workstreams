// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

import type { TrackedPullRequest } from "../../../src/domain/pullRequests.ts";
import * as FindingCodeModule from "../../../src/app/prReview/FindingCode.tsx";
import { PrReviewForm } from "../../../src/app/prReview/PrReviewForm.tsx";
import { clearAllSubmitHolds } from "../../../src/app/kits/cards/submitHold.ts";
import { CODE, finding, session } from "./fixtures.ts";

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  clearAllSubmitHolds();
  cleanup();
  toast.mockClear();
  toast.dismiss.mockClear();
  toast.error.mockClear();
  vi.useRealTimers();
});

function props(overrides: Record<string, unknown> = {}) {
  return {
    session: session([
      finding("a"),
      finding("b", { disposition: "non_blocking" }),
    ]),
    streaming: false,
    submittable: true,
    loadCode: vi.fn(async () => CODE),
    saveDraft: vi.fn(async () => undefined),
    onSubmit: vi.fn(),
    onDismiss: vi.fn(),
    busy: false,
    defaultExpanded: true,
    ...overrides,
  };
}

function trackedPr(
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest {
  return {
    id: "pr-42",
    url: "https://github.com/kestrel-dev/flag-router/pull/42",
    hostname: "github.com",
    repository: "kestrel-dev/flag-router",
    number: 42,
    title: "Shorten flag cache keys",
    body: "",
    hostId: "local",
    status: "failing",
    isDraft: false,
    reason: "1 check failing",
    checks: [],
    headRefName: "fix/cache-keys",
    baseRefName: "main",
    additions: 14,
    deletions: 6,
    changedFiles: 2,
    lastSuccessAt: Date.now() - 30_000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    author: "lee",
    viewerLogin: null,
    updatedAt: null,
    headRefOid: "3f9c2e1a",
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: null,
    autoMerge: null,
    commitsCount: 1,
    latestCommitAt: null,
    reviews: [],
    recentReviews: [],
    reviewsTotal: 0,
    reviewRequests: [],
    reviewThreadsTotal: 0,
    unresolvedReviewThreads: 0,
    reviewThreads: [],
    commentsTotal: 0,
    comments: [],
    unavailable: [],
    links: [],
    ...overrides,
  };
}

describe("PrReviewForm", () => {
  it("shows the four beats and saves an approval immediately", async () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText("kestrel-dev/flag-router#42")).toBeTruthy();
    expect(within(dialog).getByText("What happens")).toBeTruthy();
    expect(within(dialog).getByText("Why it matters")).toBeTruthy();
    expect(within(dialog).getByText("Blocking.")).toBeTruthy();
    await waitFor(() => expect(within(dialog).getByText(/lee/)).toBeTruthy());
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Approve comment/ }),
    );
    expect(p.saveDraft).toHaveBeenCalledWith({
      decision: expect.objectContaining({ findingId: "a", decision: "post" }),
    });
  });

  it("streams findings into the same mounted form and keeps submission locked", () => {
    const first = props({
      session: session([finding("a")], {
        status: "streaming",
        expectedCount: 3,
      }),
      streaming: true,
      submittable: false,
    });
    const view = renderSlot({ component: PrReviewForm }, first);
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getAllByText("1 of 3 ready").length).toBeGreaterThan(
      0,
    );
    const form = formOf(view);
    view.rerender(
      <PrReviewForm
        {...first}
        session={session([finding("a"), finding("b")], {
          status: "streaming",
          expectedCount: 3,
        })}
      />,
    );
    expect(within(dialog).getAllByText("2 of 3 ready").length).toBeGreaterThan(
      0,
    );
    expect(formOf(view)).toBe(form);
    fireEvent.keyDown(form, { key: "g" });
    expect(
      within(dialog).getByText(/Waiting for remaining findings/),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Post review",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("supports keyboard skip, Discuss notes, and suggestion insertion", async () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    const form = formOf(view);
    await waitFor(() => expect(p.loadCode).toHaveBeenCalled());
    await act(async () => {});
    fireEvent.click(view.getByRole("button", { name: "Suggest change" }));
    const textarea = view.getByLabelText(
      "Comment markdown",
    ) as HTMLTextAreaElement;
    expect(textarea.value).toContain("```suggestion");
    fireEvent.keyDown(form, { key: "d" });
    const note = view.getByLabelText(
      "Note to the agent",
    ) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "Is tenant always set?" } });
    expect(view.getByRole("radio", { name: "All undecided" })).toBeTruthy();
    fireEvent.keyDown(note, { key: "Enter", metaKey: true });
    expect(p.saveDraft).toHaveBeenCalledWith({
      decision: expect.objectContaining({
        decision: "discuss",
        feedback: "Is tenant always set?",
      }),
    });
  });

  it("closes immediately on submit and counts down five seconds in a toast with Undo", async () => {
    vi.useFakeTimers();
    const p = props({
      session: session([finding("a")], {
        decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    const dialog = view.getByRole("dialog");
    const form = formOf(view);
    fireEvent.keyDown(form, { key: "g" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Post 1 comment" }),
    );
    // Modal closes immediately so the screen is not blocked during the countdown.
    expect(view.queryByRole("dialog")).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      "Submitting review in 5s",
      expect.objectContaining({
        id: "ws-submit-hold:pr-review:s1",
        duration: Infinity,
        description: "Post 1 comment on kestrel-dev/flag-router#42",
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );

    // Clicking Undo in the toast cancels the hold and reopens the modal.
    const toastOpts = toast.mock.calls[0]![1] as {
      action: { onClick: () => void };
    };
    act(() => {
      toastOpts.action.onClick();
    });
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    const reopened = view.getByRole("dialog");
    expect(within(reopened).queryByText(/Submitting in/)).toBeNull();

    // Submitting again closes the modal immediately and finishes after 5s.
    toast.mockClear();
    toast.dismiss.mockClear();
    fireEvent.click(
      within(reopened).getByRole("button", { name: "Post 1 comment" }),
    );
    expect(view.queryByRole("dialog")).toBeNull();
    for (let i = 0; i < 5; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(toast.mock.calls.map((call) => call[0])).toEqual([
      "Submitting review in 5s",
      "Submitting review in 4s",
      "Submitting review in 3s",
      "Submitting review in 2s",
      "Submitting review in 1s",
    ]);
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "submit",
        review: expect.objectContaining({ event: "COMMENT" }),
      }),
    );
  });

  it("keeps Request changes selectable and gates only the submit button", () => {
    const unverified = finding("a", {
      assessment: {
        ...finding("a").assessment,
        verification: { method: "static", finderModel: "m" },
      },
    });
    const p = props({
      session: session([unverified], {
        decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(
      view.queryByRole("button", { name: "Ask agent to verify" }),
    ).toBeNull();
    const radio = view.getByRole("radio", { name: /Request changes/ });
    expect(radio.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(radio);
    expect(radio.getAttribute("aria-checked")).toBe("true");
    expect(
      (
        view.getByRole("button", {
          name: "Request changes with 1 comment",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    const title = view.getByRole("button", { name: unverified.title });
    expect(title.className).toContain("block");
    fireEvent.click(view.getByRole("button", { name: "Ask agent to verify" }));
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "discuss" }),
    );
  });

  it("allows Request changes for partly confirmed blocking comments with a caveat note", () => {
    const partly = finding("a", {
      assessment: {
        ...finding("a").assessment,
        verification: {
          method: "static",
          finderModel: "gemini",
          verifierModel: "claude",
          verifierOutcome: "partly_confirmed",
        },
      },
    });
    const p = props({
      session: session([partly], {
        proposedEvent: "REQUEST_CHANGES",
        envelope: { event: "REQUEST_CHANGES", summary: "Fix shared helper." },
        decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(
      view.queryByRole("button", { name: "Ask agent to verify" }),
    ).toBeNull();
    expect(
      view.getByText(/Partly confirmed by an independent verifier/),
    ).toBeTruthy();
    const submit = view.getByRole("button", {
      name: "Request changes with 1 comment",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    vi.useFakeTimers();
    try {
      fireEvent.click(submit);
      for (let i = 0; i < 6; i++) act(() => vi.advanceTimersByTime(1000));
    } finally {
      vi.useRealTimers();
    }
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "submit",
        review: expect.objectContaining({ event: "REQUEST_CHANGES" }),
      }),
    );
  });

  it("blocks Request changes when a posted blocking comment was refuted", () => {
    const refuted = finding("a", {
      assessment: {
        ...finding("a").assessment,
        verification: {
          method: "static",
          finderModel: "gemini",
          verifierModel: "claude",
          verifierOutcome: "refuted",
        },
      },
    });
    const p = props({
      session: session([refuted], {
        proposedEvent: "REQUEST_CHANGES",
        envelope: { event: "REQUEST_CHANGES", summary: "" },
        decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(
      view.getByText(/An independent verifier refuted this blocking comment/),
    ).toBeTruthy();
    expect(
      view.queryByRole("button", { name: "Ask agent to verify" }),
    ).toBeNull();
    expect(
      (
        view.getByRole("button", {
          name: "Request changes with 1 comment",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows the agent's reply and revision diff", () => {
    const revised = finding("a", {
      reply: "Yes, tenant is required.",
      lastUserNote: "Is tenant always set?",
      previousBody: "Old body",
      revision: 2,
    });
    const view = renderSlot(
      { component: PrReviewForm },
      props({ session: session([revised]) }),
    );
    expect(view.getByText("Your note")).toBeTruthy();
    expect(view.getByText("Agent's reply")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Show changes" })).toBeNull();
    fireEvent.click(view.getByRole("radio", { name: "Show changes" }));
    expect(
      view
        .getByRole("radio", { name: "Show changes" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});

function formOf(view: ReturnType<typeof renderSlot>) {
  return (
    document.querySelector('[data-ws-pr-review-layout="dialog"]') ??
    view.container.querySelector("[data-ws-pr-review-form]")!
  );
}

async function codeLoaded(p: ReturnType<typeof props>) {
  await waitFor(() => expect(p.loadCode).toHaveBeenCalled());
  await act(async () => {});
}

describe("PrReviewForm decisions", () => {
  it("keeps a follow-up Discuss note on a revised finding across remounts", () => {
    const revised = finding("a", {
      revision: 2,
      addedAt: 5000,
      reply: "Tenant comes from the router.",
      lastUserNote: "Is tenant always set?",
    });
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([revised], {
          decisions: {
            a: {
              findingId: "a",
              decision: "discuss",
              feedback: "What about cron jobs?",
              revision: 2,
              updatedAt: 6000,
            },
          },
        }),
      }),
    );
    fireEvent.keyDown(formOf(view), { key: "d" });
    expect(
      (view.getByLabelText("Note to the agent") as HTMLTextAreaElement).value,
    ).toBe("What about cron jobs?");
  });

  it("saves the revision and keeps a restored withdrawn finding restored", () => {
    const withdrawn = finding("a", {
      withdrawn: true,
      withdrawnReason: "The router always sets it",
    });
    const p = props({ session: session([withdrawn]) });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.click(view.getByRole("button", { name: "Restore" }));
    expect(p.saveDraft).toHaveBeenCalledWith({
      decision: expect.objectContaining({
        findingId: "a",
        revision: 1,
        restored: true,
      }),
    });
    cleanup();
    const again = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([withdrawn], {
          decisions: {
            a: {
              findingId: "a",
              decision: "undecided",
              revision: 1,
              restored: true,
              updatedAt: 2000,
            },
          },
        }),
      }),
    );
    expect(again.queryByText(/The agent withdrew this finding/)).toBeNull();
    expect(again.getByRole("button", { name: /Approve comment/ })).toBeTruthy();
  });

  it("blocks approving an empty comment", async () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    fireEvent.keyDown(formOf(view), { key: "e" });
    fireEvent.change(view.getByLabelText("Comment markdown"), {
      target: { value: "   " },
    });
    const approve = view.getByRole("button", {
      name: /Approve comment/,
    }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(view.getByText(/Write a comment before approving/)).toBeTruthy();
    fireEvent.keyDown(formOf(view), { key: "a" });
    fireEvent.keyDown(formOf(view), { key: "Enter", metaKey: true });
    expect(p.saveDraft).not.toHaveBeenCalledWith({
      decision: expect.objectContaining({ decision: "post" }),
    });
  });

  it("blocks Submit when an approved comment is empty", () => {
    const p = props({
      session: session(
        [finding("a", { comment: { ...finding("a").comment, body: "" } })],
        {
          decisions: {
            a: { findingId: "a", decision: "post", updatedAt: 2000 },
          },
        },
      ),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(view.getByText(/Write a comment before approving/)).toBeTruthy();
    expect(
      (
        view.getByRole("button", {
          name: "Post 1 comment",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("acts once per key press", () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "s", repeat: true });
    expect(p.saveDraft).not.toHaveBeenCalled();
    fireEvent.keyDown(formOf(view), { key: "j", repeat: true });
    expect(
      document.querySelector('[data-ws-pr-review-finding="b"]'),
    ).toBeTruthy();
  });

  it("ignores D on a withdrawn finding", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({ session: session([finding("a", { withdrawn: true })]) }),
    );
    fireEvent.keyDown(formOf(view), { key: "d" });
    expect(view.queryByLabelText("Note to the agent")).toBeNull();
  });
});

describe("PrReviewForm anchors and code", () => {
  it("opens the file when the diff doesn't show the anchored line", async () => {
    const offHunk = finding("a", {
      orientation: { ...finding("a").orientation, line: 2 },
      comment: {
        target: { kind: "file", path: "src/router/resolve.ts" },
        body: "x",
      },
    });
    const p = props({ session: session([offHunk]) });
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    const codeView = within(
      view.getByRole("radiogroup", { name: "Code view" }),
    );
    expect(
      codeView
        .getByRole("radio", { name: "File" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      view.getByTestId("bb-source-code").getAttribute("data-highlighted-lines"),
    ).toBe("2-2");
    fireEvent.click(codeView.getByRole("radio", { name: "Diff" }));
    expect(
      codeView
        .getByRole("radio", { name: "Diff" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("warns about a line outside the diff and blocks approving it", async () => {
    const offDiff = finding("a", {
      comment: {
        ...finding("a").comment,
        target: { ...finding("a").comment.target, line: 2 } as never,
      },
    });
    const p = props({ session: session([offDiff]) });
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    expect(view.getByText(/isn't in this pull request's diff/)).toBeTruthy();
    expect(
      (
        view.getByRole("button", {
          name: /Approve comment/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Use line 5" }));
    expect(view.queryByText(/isn't in this pull request's diff/)).toBeNull();
  });

  it("offers clamping a range that spills past a hunk edge instead of dropping the range", async () => {
    const spilled = finding("a", {
      comment: {
        ...finding("a").comment,
        target: {
          kind: "line",
          path: CODE.path,
          side: "RIGHT",
          startLine: 6,
          line: 9,
        },
      },
    });
    const p = props({ session: session([spilled]) });
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    expect(view.getByText(/aren't all in one diff hunk/)).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Use lines 6–8" }));
    expect(view.queryByText(/aren't all in one diff hunk/)).toBeNull();
    expect(view.getAllByText("Lines 6–8").length).toBeGreaterThan(0);
    expect(
      (
        view.getByRole("button", {
          name: /Approve comment/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("asks the agent to recheck a moved line instead of re-anchoring it", async () => {
    const p = props({
      session: session([finding("a")], { currentHeadSha: "c41e9a0f3b" }),
      loadCode: vi.fn(async () => ({
        ...CODE,
        anchor: { status: "moved" as const, movedTo: 9 },
      })),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    expect(view.getByText(/moved to line 9/)).toBeTruthy();
    expect(
      within(document.querySelector("[data-ws-pr-review-comment]")!).getByText(
        "c41e9a0",
      ),
    ).toBeTruthy();
    expect(view.queryByRole("button", { name: /Move to line/ })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Ask agent to recheck" }));
    expect(
      (view.getByLabelText("Note to the agent") as HTMLTextAreaElement).value,
    ).toMatch(/moved to line 9 in c41e9a0/);
  });

  it("retries code that failed to load and reloads on a new head", async () => {
    const loadCode = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(CODE);
    const p = props({ session: session([finding("a")]), loadCode });
    const view = renderSlot({ component: PrReviewForm }, p);
    await waitFor(() =>
      expect(view.getByText(/Couldn't load the code/)).toBeTruthy(),
    );
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(view.getByText(/lee/)).toBeTruthy());
    expect(loadCode).toHaveBeenCalledTimes(2);
    view.rerender(
      <PrReviewForm
        {...p}
        session={session([finding("a")], { currentHeadSha: "c41e9a0f3b" })}
      />,
    );
    await waitFor(() => expect(loadCode).toHaveBeenCalledTimes(3));
  });

  it("retries code that returned an error payload", async () => {
    const loadCode = vi
      .fn()
      .mockResolvedValueOnce({
        path: CODE.path,
        patch: null,
        files: { old: null, new: null },
        threads: [],
        commentable: { LEFT: [], RIGHT: [] },
        anchor: {
          status: "unavailable" as const,
          message:
            "Timed out reading the reviewed commits from git. Try again.",
        },
        error: "Timed out reading the reviewed commits from git. Try again.",
      })
      .mockResolvedValue(CODE);
    const p = props({ session: session([finding("a")]), loadCode });
    const view = renderSlot({ component: PrReviewForm }, p);
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Retry" })).toBeTruthy(),
    );
    expect(
      view.getAllByText(/Timed out reading the reviewed commits/).length,
    ).toBeGreaterThan(0);
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(view.getByText(/lee/)).toBeTruthy());
    expect(loadCode).toHaveBeenCalledTimes(2);
  });
});

describe("PrReviewForm submit step", () => {
  it("names the step plainly and previews comments as plain text", () => {
    const formatted = finding("a", {
      comment: {
        ...finding("a").comment,
        body: "Add `context.tenantId` to the **key**, see [docs](https://x.dev).",
      },
    });
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([formatted], {
          decisions: {
            a: { findingId: "a", decision: "post", updatedAt: 2000 },
          },
        }),
      }),
    );
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(view.getByRole("heading", { name: "Submit review" })).toBeTruthy();
    expect(
      view.getByText("Add context.tenantId to the key, see docs."),
    ).toBeTruthy();
  });

  it("adds to an existing pending review without offering a second one", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([finding("a")], {
          existingPendingReview: {
            id: 4,
            commentCount: 2,
            url: "https://github.com/kestrel-dev/flag-router/pull/42#pullrequestreview-4",
          },
        }),
      }),
    );
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(
      view.queryByRole("radio", { name: "Start a new review" }),
    ).toBeNull();
    // Stored before the reader fetched the pending review's summary and
    // drafts: the card cannot show what submitting would publish.
    expect(
      view.getByText(
        /This card couldn't read all of it, so it can't submit into it/,
      ),
    ).toBeTruthy();
    expect(view.getByText("View it on GitHub")).toBeTruthy();
    expect(
      (view.getByRole("button", { name: /^Post/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows the pending review's summary and drafts and counts the drafts a submit publishes", () => {
    const f = finding("a");
    const target = f.comment.target as { path: string; line: number };
    const draft = (body: string, line = target.line) => ({
      id: `${line}-${body}`,
      path: target.path,
      body,
      subjectType: "LINE" as const,
      line,
      startLine: null,
      side: "RIGHT" as const,
    });
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session(
          [
            f,
            finding("b", { comment: { ...f.comment, body: "Another note." } }),
            finding("c", { comment: { ...f.comment, body: "Left over." } }),
          ],
          {
            decisions: {
              a: { findingId: "a", decision: "post", updatedAt: 2000 },
              b: { findingId: "b", decision: "post", updatedAt: 2000 },
              c: { findingId: "c", decision: "skip", updatedAt: 2000 },
            },
            existingPendingReview: {
              id: 4,
              commentCount: 3,
              body: "My earlier draft notes",
              comments: [
                draft(f.comment.body),
                draft("Left over."),
                draft("Rename this variable.\n\nIt shadows the import.", 2),
              ],
            },
          },
        ),
      }),
    );
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(view.getByText("My earlier draft notes")).toBeTruthy();
    expect(
      view.getByText("This stays. The summary below is added after it."),
    ).toBeTruthy();
    expect(view.getByText("Submitting publishes these drafts.")).toBeTruthy();
    // The whole draft, not its first line.
    expect(view.getByText(/It shadows the import\./)).toBeTruthy();
    expect(view.getByText("Approved comments")).toBeTruthy();
    expect(view.getByText(`${target.path}:2`)).toBeTruthy();
    expect(view.getByText("Already in your pending review")).toBeTruthy();
    // c is not posting, but its draft is already on GitHub.
    expect(
      view.getByText(
        /Already in your pending review, so submitting publishes it/,
      ),
    ).toBeTruthy();
    // b is new; the pending review's three drafts publish with it.
    expect(view.getByRole("button", { name: "Post 4 comments" })).toBeTruthy();
    fireEvent.click(view.getByRole("radio", { name: /^Save as pending/ }));
    expect(view.getByText("These stay as drafts.")).toBeTruthy();
    expect(
      view.getByRole("button", { name: "Save 1 comment as pending" }),
    ).toBeTruthy();
  });

  it("keeps the event and the summary independent", async () => {
    vi.useFakeTimers();
    const streamingSession = session([finding("a")], {
      status: "streaming",
      expectedCount: 2,
      summary: "",
      envelope: { event: "COMMENT", summary: "" },
    });
    const p = props({
      session: streamingSession,
      streaming: true,
      submittable: false,
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    fireEvent.click(view.getByRole("radio", { name: /^Approve/ }));
    expect(p.saveDraft).toHaveBeenLastCalledWith({
      envelope: { event: "APPROVE", summary: "" },
    });
    view.rerender(
      <PrReviewForm
        {...p}
        streaming={false}
        submittable
        session={{
          ...streamingSession,
          status: "awaiting_review",
          summary: "Final summary.",
          envelope: { event: "APPROVE", summary: "Final summary." },
        }}
      />,
    );
    expect(view.getByText("Final summary.")).toBeTruthy();
    fireEvent.click(view.getByRole("radio", { name: "Write" }));
    fireEvent.change(view.getByLabelText("Review summary markdown"), {
      target: { value: "Edited." },
    });
    fireEvent.click(view.getByRole("radio", { name: /^Comment/ }));
    expect(p.saveDraft).toHaveBeenLastCalledWith({
      envelope: { event: "COMMENT", summary: "Edited." },
    });
    await act(async () => vi.advanceTimersByTime(1000));
    expect(p.saveDraft).toHaveBeenLastCalledWith({
      envelope: { event: "COMMENT", summary: "Edited." },
    });
  });

  it("keeps a cleared summary cleared", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([finding("a")], {
          summary: "Agent summary.",
          envelope: { event: "COMMENT", summary: "" },
        }),
      }),
    );
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(view.getByText("No summary.")).toBeTruthy();
  });
});

describe("PrReviewForm submission hold", () => {
  const approved = () =>
    session([finding("a")], {
      decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
    });

  it("closes immediately on submit and finishes submitting even if the card unmounts", async () => {
    vi.useFakeTimers();
    const p = props({ session: approved() });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    const dialog = view.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Post 1 comment" }),
    );
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.getAllByText("Submitting in 5s").length).toBeGreaterThan(0);

    // Navigating away unmounts the form, yet the countdown toast finishes and submits.
    view.unmount();
    for (let i = 0; i < 5; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(p.onSubmit).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
  });

  it("cancels the hold from the collapsed card without reopening the dialog", async () => {
    vi.useFakeTimers();
    const p = props({ session: approved() });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    fireEvent.click(
      within(view.getByRole("dialog")).getByRole("button", {
        name: "Post 1 comment",
      }),
    );
    expect(view.queryByRole("dialog")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Undo" }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.queryByText(/Submitting in/)).toBeNull();
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");

    for (let i = 0; i < 6; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("cancels the hold with Escape when the modal is reopened mid-countdown", async () => {
    vi.useFakeTimers();
    sessionStorage.setItem("ws-pr-review:s1:expanded", "1");
    sessionStorage.setItem("ws-pr-review:s1:step", "submit");
    const p = props({ session: approved(), defaultExpanded: false });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.click(
      within(view.getByRole("dialog")).getByRole("button", {
        name: "Post 1 comment",
      }),
    );
    expect(view.queryByRole("dialog")).toBeNull();

    // Clicking a finding dot on the collapsed card reopens the modal during the hold.
    fireEvent.click(view.getByRole("button", { name: /Finding 1 of 1/ }));
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText("Submitting in 5s")).toBeTruthy();
    fireEvent.keyDown(formOf(view), { key: "k" });
    fireEvent.keyDown(formOf(view), { key: "Enter", metaKey: true });
    expect(within(dialog).getByText("Submitting in 5s")).toBeTruthy();
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Undo" }), {
      key: "Escape",
    });
    expect(within(dialog).queryByText(/Submitting in/)).toBeNull();
    expect(view.getByRole("dialog")).toBeTruthy();
    for (let i = 0; i < 6; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("leaves Markdown editing on Escape without closing the dialog", () => {
    sessionStorage.setItem("ws-pr-review:s1:expanded", "1");
    const view = renderSlot(
      { component: PrReviewForm },
      props({ defaultExpanded: false }),
    );
    fireEvent.click(view.getByRole("radio", { name: "Write" }));
    fireEvent.keyDown(view.getByLabelText("Comment markdown"), {
      key: "Escape",
    });
    expect(view.queryByLabelText("Comment markdown")).toBeNull();
    expect(view.getByRole("dialog")).toBeTruthy();
  });
});

describe("PrReviewForm collapsed card and PR context", () => {
  it("starts collapsed by default with PR context and opens the modal on primary action", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        defaultExpanded: false,
        trackedPullRequest: trackedPr(),
        session: session(
          [finding("a"), finding("b", { disposition: "non_blocking" })],
          {
            pullRequest: {
              repository: "kestrel-dev/flag-router",
              number: 42,
              headSha: "3f9c2e1a",
            },
          },
        ),
      }),
    );
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.queryByText("What happens")).toBeNull();
    expect(
      view.container.querySelector("[data-ws-pr-review-collapsed]"),
    ).toBeTruthy();
    // PR context from session + tracked PR is always shown on the collapsed card.
    const prLink = view.getByRole("link", {
      name: "kestrel-dev/flag-router#42",
    });
    expect(prLink.getAttribute("href")).toBe(
      "https://github.com/kestrel-dev/flag-router/pull/42",
    );
    expect(view.getByText("Shorten flag cache keys")).toBeTruthy();
    expect(view.getByText("Checks failing")).toBeTruthy();
    expect(view.getByText("fix/cache-keys")).toBeTruthy();
    expect(view.getByText("1 blocking")).toBeTruthy();
    expect(view.getByText("1 non-blocking")).toBeTruthy();

    // Primary CTA launches the expanded modal as the main review experience.
    fireEvent.click(view.getByRole("button", { name: "Review 2 findings" }));
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText("Shorten flag cache keys")).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "kestrel-dev/flag-router#42" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("Checks failing")).toBeTruthy();
    expect(within(dialog).getByText("What happens")).toBeTruthy();

    // PR context remains visible on the Submit step too.
    fireEvent.keyDown(formOf(view), { key: "g" });
    expect(
      within(dialog).getByRole("heading", { name: "Submit review" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("Shorten flag cache keys")).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "kestrel-dev/flag-router#42" }),
    ).toBeTruthy();

    // Closing returns to the collapsed card while preserving progress.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(view.queryByRole("dialog")).toBeNull();
  });

  it("opens the modal directly to a clicked finding dot or Submit check and updates collapsed progress", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({ defaultExpanded: false }),
    );
    fireEvent.click(
      view.getByRole("button", {
        name: /Finding 2 of 2: Cache key omits the tenant \(b\)/,
      }),
    );
    const dialog = view.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Cache key omits the tenant (b)",
      }),
    ).toBeTruthy();

    // Approving updates progress when returning to the collapsed card.
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Approve comment/ }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.getByText("1 of 2 decided")).toBeTruthy();
    expect(view.getByText("1 approved, 1 undecided")).toBeTruthy();
    expect(view.getByRole("button", { name: "Continue review" })).toBeTruthy();

    // Clicking the Submit check icon opens the modal directly on Submit review.
    fireEvent.click(view.getByRole("button", { name: "Submit review" }));
    expect(
      within(view.getByRole("dialog")).getByRole("heading", {
        name: "Submit review",
      }),
    ).toBeTruthy();
  });

  it("shows moved-head context in both the collapsed card and expanded modal", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        defaultExpanded: false,
        session: session([finding("a")], { currentHeadSha: "deadbeef1234" }),
      }),
    );
    expect(view.getByText(/Head moved to/)).toBeTruthy();
    expect(view.getByText("deadbee")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Review 1 finding" }));
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText(/Head moved to/)).toBeTruthy();
    expect(within(dialog).getByText("deadbee")).toBeTruthy();
  });

  it("toggles the grouped All findings index inside the modal and jumps to a selected finding", () => {
    const view = renderSlot({ component: PrReviewForm }, props());
    const dialog = view.getByRole("dialog");
    const toggle = within(dialog).getByRole("button", { name: "All findings" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const index = within(dialog).getByRole("navigation", {
      name: "All findings",
    });
    expect(within(index).getByText("Blocking")).toBeTruthy();
    expect(within(index).getByText("Non-blocking")).toBeTruthy();
    fireEvent.click(
      within(index).getByRole("button", {
        name: /Cache key omits the tenant \(b\)/,
      }),
    );
    expect(
      within(dialog).queryByRole("navigation", { name: "All findings" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("heading", {
        name: "Cache key omits the tenant (b)",
      }),
    ).toBeTruthy();
  });
});

describe("PrReviewForm typing performance", () => {
  it("keeps Note to the agent typing local without re-running form/patch work and preserves drafts across actions", async () => {
    const patchSpy = vi.spyOn(FindingCodeModule, "patchShowsRange");
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    vi.useFakeTimers();

    fireEvent.keyDown(formOf(view), { key: "d" });
    const note = view.getByLabelText(
      "Note to the agent",
    ) as HTMLTextAreaElement;
    patchSpy.mockClear();

    const text = "Can you explain this fix?";
    for (let i = 1; i <= text.length; i += 1) {
      fireEvent.change(note, { target: { value: text.slice(0, i) } });
    }
    expect(note.value).toBe(text);
    // Typing in NoteDrawer must not re-render PrReviewForm or re-parse the diff.
    expect(patchSpy).not.toHaveBeenCalled();
    expect(p.saveDraft).not.toHaveBeenCalled();

    // Debounced save still persists the latest draft after typing pauses.
    await act(async () => vi.advanceTimersByTime(450));
    expect(p.saveDraft).toHaveBeenCalledTimes(1);
    expect(p.saveDraft).toHaveBeenLastCalledWith({
      decision: expect.objectContaining({
        findingId: "a",
        feedback: text,
      }),
    });

    // Changing scope preserves the typed text and saves immediately.
    fireEvent.click(view.getByRole("radio", { name: "All undecided" }));
    expect(p.saveDraft).toHaveBeenLastCalledWith({
      decision: expect.objectContaining({
        findingId: "a",
        feedback: text,
        feedbackScope: "undecided",
      }),
    });

    // Further typing followed by Cancel + reopen keeps the latest text.
    const extended = `${text} And edge cases?`;
    fireEvent.change(note, { target: { value: extended } });
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.queryByLabelText("Note to the agent")).toBeNull();
    fireEvent.keyDown(formOf(view), { key: "d" });
    expect(
      (view.getByLabelText("Note to the agent") as HTMLTextAreaElement).value,
    ).toBe(extended);

    // Closing and reopening the modal preserves in-progress typed text.
    const expandedText = `${extended} Reopened.`;
    fireEvent.change(view.getByLabelText("Note to the agent"), {
      target: { value: expandedText },
    });
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    fireEvent.click(view.getByRole("button", { name: "Review 2 findings" }));
    expect(
      (view.getByLabelText("Note to the agent") as HTMLTextAreaElement).value,
    ).toBe(expandedText);

    patchSpy.mockRestore();
  });

  it("keeps Comment markdown typing off parent re-renders and preserves edits across views and suggestions", async () => {
    const patchSpy = vi.spyOn(FindingCodeModule, "patchShowsRange");
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    await codeLoaded(p);
    vi.useFakeTimers();

    fireEvent.keyDown(formOf(view), { key: "e" });
    const editor = view.getByLabelText(
      "Comment markdown",
    ) as HTMLTextAreaElement;
    patchSpy.mockClear();

    const base = editor.value;
    const suffix = " — verify tenant scope.";
    for (let i = 1; i <= suffix.length; i += 1) {
      fireEvent.change(editor, {
        target: { value: base + suffix.slice(0, i) },
      });
    }
    expect(editor.value).toBe(base + suffix);
    expect(patchSpy).not.toHaveBeenCalled();

    // Debounced save persists the latest body.
    await act(async () => vi.advanceTimersByTime(450));
    expect(p.saveDraft).toHaveBeenCalledWith({
      decision: expect.objectContaining({
        findingId: "a",
        comment: expect.objectContaining({ body: base + suffix }),
      }),
    });

    // Switching to Preview syncs and displays the typed body.
    fireEvent.click(view.getByRole("radio", { name: "Preview" }));
    expect(view.getByText(/verify tenant scope/)).toBeTruthy();

    patchSpy.mockRestore();
  });

  it("distinguishes re-reviews from fresh reviews and flags a same-commit prior review", async () => {
    const priorUrl =
      "https://github.com/kestrel-dev/flag-router/pull/42#pullrequestreview-99";
    const followUp = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([finding("a")], {
          priorReviewId: "PRR_prev",
          priorReview: {
            id: "PRR_prev",
            state: "CHANGES_REQUESTED",
            submittedAt: "2026-12-07T21:00:00Z",
            url: priorUrl,
            commitOid: "1111222233334444",
          },
        }),
      }),
    );
    const followUpDialog = followUp.getByRole("dialog");
    expect(
      within(followUpDialog).getByText(
        "Re-review for kestrel-dev/flag-router#42",
      ),
    ).toBeTruthy();
    expect(
      within(followUpDialog).getByText(
        /Follow-up to your change request on 1111222\./,
      ),
    ).toBeTruthy();
    expect(
      within(followUpDialog)
        .getByRole("link", { name: "View prior review" })
        .getAttribute("href"),
    ).toBe(priorUrl);
    fireEvent.keyDown(formOf(followUp), { key: "g" });
    expect(
      within(followUpDialog).getAllByText(
        /Follow-up to your change request on 1111222\./,
      ),
    ).toHaveLength(2);
    cleanup();
    sessionStorage.clear();

    const sameCommit = renderSlot(
      { component: PrReviewForm },
      props({
        session: session([finding("a")], {
          priorReviewId: "PRR_same",
          priorReview: {
            id: "PRR_same",
            state: "APPROVED",
            submittedAt: "2026-12-07T22:00:00Z",
            url: priorUrl,
            commitOid: "3f9c2e1aa0998877",
          },
        }),
      }),
    );
    const sameCommitDialog = sameCommit.getByRole("dialog");
    expect(
      within(sameCommitDialog).getByText(
        "Re-review for kestrel-dev/flag-router#42",
      ),
    ).toBeTruthy();
    expect(
      within(sameCommitDialog).getByText(
        /You already approved this commit \(3f9c2e1\)\./,
      ),
    ).toBeTruthy();
  });

  it("preserves review summary edits across parent session re-renders", () => {
    const base = props({
      session: session([], {
        summary: "",
        envelope: { event: "COMMENT", summary: "" },
        proposedEvent: "COMMENT",
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, base);
    fireEvent.click(view.getByRole("radio", { name: "Write" }));
    const summaryBox = view.getByLabelText(
      "Review summary markdown",
    ) as HTMLTextAreaElement;

    const fullSummary = "Thanks for splitting the cache key refactor.";
    for (let i = 1; i <= fullSummary.length; i += 1) {
      fireEvent.change(summaryBox, {
        target: { value: fullSummary.slice(0, i) },
      });
    }

    // Re-render with an updated session object (as after debounced saveDraft).
    view.rerender(
      <PrReviewForm
        {...base}
        session={{ ...base.session, updatedAt: base.session.updatedAt + 1 }}
      />,
    );

    vi.useFakeTimers();
    fireEvent.click(view.getByRole("button", { name: "Post review" }));
    act(() => vi.advanceTimersByTime(5_500));
    expect(base.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "submit",
        review: expect.objectContaining({ body: fullSummary }),
      }),
    );
  });
});
