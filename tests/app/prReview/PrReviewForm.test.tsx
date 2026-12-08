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
import * as FindingCodeModule from "../../../src/app/prReview/FindingCode.tsx";
import { PrReviewForm } from "../../../src/app/prReview/PrReviewForm.tsx";
import { CODE, finding, session } from "./fixtures.ts";

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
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
    ...overrides,
  };
}

describe("PrReviewForm", () => {
  it("shows the four beats and saves an approval immediately", async () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    expect(
      view.getByText("Review comments for kestrel-dev/flag-router#42"),
    ).toBeTruthy();
    expect(view.getByText("What happens")).toBeTruthy();
    expect(view.getByText("Why it matters")).toBeTruthy();
    expect(view.getByText("Blocking.")).toBeTruthy();
    await waitFor(() => expect(view.getByText(/lee/)).toBeTruthy());
    fireEvent.click(view.getByRole("button", { name: /Approve comment/ }));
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
    expect(view.getByText("1 of 3 ready")).toBeTruthy();
    const form = view.container.querySelector("[data-ws-pr-review-form]");
    view.rerender(
      <PrReviewForm
        {...first}
        session={session([finding("a"), finding("b")], {
          status: "streaming",
          expectedCount: 3,
        })}
      />,
    );
    expect(view.getByText("2 of 3 ready")).toBeTruthy();
    expect(view.container.querySelector("[data-ws-pr-review-form]")).toBe(form);
    fireEvent.keyDown(form!, { key: "g" });
    expect(view.getByText(/Waiting for remaining findings/)).toBeTruthy();
    expect(
      (view.getByRole("button", { name: "Post review" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("supports keyboard skip, Discuss notes, and suggestion insertion", async () => {
    const p = props();
    const view = renderSlot({ component: PrReviewForm }, p);
    const form = view.container.querySelector("[data-ws-pr-review-form]")!;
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

  it("holds submission for five seconds with Undo", async () => {
    vi.useFakeTimers();
    const p = props({
      session: session([finding("a")], {
        decisions: { a: { findingId: "a", decision: "post", updatedAt: 2000 } },
      }),
    });
    const view = renderSlot({ component: PrReviewForm }, p);
    const form = view.container.querySelector("[data-ws-pr-review-form]")!;
    fireEvent.keyDown(form, { key: "g" });
    fireEvent.click(view.getByRole("button", { name: "Post 1 comment" }));
    expect(view.getByText("Submitting in 5 s")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Undo" }));
    expect(view.queryByText(/Submitting in/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Post 1 comment" }));
    for (let i = 0; i < 6; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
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
    fireEvent.keyDown(
      view.container.querySelector("[data-ws-pr-review-form]")!,
      { key: "g" },
    );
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
    fireEvent.keyDown(
      view.container.querySelector("[data-ws-pr-review-form]")!,
      { key: "g" },
    );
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
    fireEvent.keyDown(
      view.container.querySelector("[data-ws-pr-review-form]")!,
      { key: "g" },
    );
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
  return view.container.querySelector("[data-ws-pr-review-form]")!;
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
      view.container.querySelector('[data-ws-pr-review-finding="b"]'),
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
    expect(view.getByText("c41e9a0")).toBeTruthy();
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
    fireEvent.click(view.getByRole("radio", { name: "Markdown" }));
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

  it("ignores shortcuts other than Escape during the hold", async () => {
    vi.useFakeTimers();
    const p = props({ session: approved() });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.keyDown(formOf(view), { key: "g" });
    fireEvent.click(view.getByRole("button", { name: "Post 1 comment" }));
    fireEvent.keyDown(formOf(view), { key: "k" });
    fireEvent.keyDown(formOf(view), { key: "Enter", metaKey: true });
    expect(view.getByText("Submitting in 5 s")).toBeTruthy();
    expect(view.getByRole("heading", { name: "Submit review" })).toBeTruthy();
    fireEvent.keyDown(formOf(view), { key: "Escape" });
    expect(view.queryByText(/Submitting in/)).toBeNull();
    for (let i = 0; i < 6; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("cancels the hold with Escape in the expanded dialog and stays open", async () => {
    vi.useFakeTimers();
    sessionStorage.setItem("ws-pr-review:s1:expanded", "1");
    sessionStorage.setItem("ws-pr-review:s1:step", "submit");
    const p = props({ session: approved() });
    const view = renderSlot({ component: PrReviewForm }, p);
    fireEvent.click(view.getByRole("button", { name: "Post 1 comment" }));
    expect(view.getByText("Submitting in 5 s")).toBeTruthy();
    fireEvent.keyDown(view.getByRole("button", { name: "Undo" }), {
      key: "Escape",
    });
    expect(view.queryByText(/Submitting in/)).toBeNull();
    expect(view.getByRole("dialog")).toBeTruthy();
    for (let i = 0; i < 6; i += 1)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("leaves Markdown editing on Escape without closing the dialog", () => {
    sessionStorage.setItem("ws-pr-review:s1:expanded", "1");
    const view = renderSlot({ component: PrReviewForm }, props());
    fireEvent.click(view.getByRole("radio", { name: "Markdown" }));
    fireEvent.keyDown(view.getByLabelText("Comment markdown"), {
      key: "Escape",
    });
    expect(view.queryByLabelText("Comment markdown")).toBeNull();
    expect(view.getByRole("dialog")).toBeTruthy();
  });
});

describe("PrReviewForm inline layout and findings index", () => {
  it("defaults to inline layout with no height cap and shows the PR title", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({
        session: session(
          [finding("a"), finding("b", { disposition: "non_blocking" })],
          {
            pullRequest: {
              repository: "kestrel-dev/flag-router",
              number: 42,
              headSha: "abc1234",
              title: "Shorten flag cache keys",
            },
          },
        ),
      }),
    );
    const form = formOf(view);
    expect(form.getAttribute("data-ws-pr-review-layout")).toBe("inline");
    expect(form.className).not.toContain("max-h-");
    expect(view.getByText("Shorten flag cache keys")).toBeTruthy();
  });

  it("toggles the grouped All findings index inline and jumps to a selected finding", () => {
    const onStepChange = vi.fn();
    const view = renderSlot(
      { component: PrReviewForm },
      props({ onStepChange }),
    );
    const toggle = view.getByRole("button", { name: "All findings" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const index = view.getByRole("navigation", { name: "All findings" });
    expect(within(index).getByText("Blocking")).toBeTruthy();
    expect(within(index).getByText("Non-blocking")).toBeTruthy();
    fireEvent.click(
      within(index).getByRole("button", {
        name: /Cache key omits the tenant \(b\)/,
      }),
    );
    expect(view.queryByRole("navigation", { name: "All findings" })).toBeNull();
    expect(
      view.getByRole("heading", { name: "Cache key omits the tenant (b)" }),
    ).toBeTruthy();
    expect(onStepChange).toHaveBeenCalledTimes(1);
  });

  it("applies the bounded max-height only in docked fallback layout", () => {
    const view = renderSlot(
      { component: PrReviewForm },
      props({ layout: "docked" }),
    );
    const form = formOf(view);
    expect(form.getAttribute("data-ws-pr-review-layout")).toBe("docked");
    expect(form.className).toContain("max-h-");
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

    // Expanding into the dialog preserves in-progress typed text.
    const expandedText = `${extended} Expanded.`;
    fireEvent.change(view.getByLabelText("Note to the agent"), {
      target: { value: expandedText },
    });
    fireEvent.click(view.getByRole("button", { name: "Expand" }));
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
    expect(
      followUp.getByText("Re-review for kestrel-dev/flag-router#42"),
    ).toBeTruthy();
    expect(
      followUp.getByText(/Follow-up to your change request on 1111222\./),
    ).toBeTruthy();
    expect(
      followUp
        .getByRole("link", { name: "View prior review" })
        .getAttribute("href"),
    ).toBe(priorUrl);
    fireEvent.keyDown(formOf(followUp), { key: "g" });
    expect(
      followUp.getAllByText(/Follow-up to your change request on 1111222\./),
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
    expect(
      sameCommit.getByText("Re-review for kestrel-dev/flag-router#42"),
    ).toBeTruthy();
    expect(
      sameCommit.getByText(/You already approved this commit \(3f9c2e1\)\./),
    ).toBeTruthy();
  });
});
