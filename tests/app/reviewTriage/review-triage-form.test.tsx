// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

import type { PrReviewCode } from "../../../src/server/prReview/contracts.ts";
import type { ReviewTriageSession } from "../../../src/server/reviewTriage/contracts.ts";
import { clearAllSubmitHolds } from "../../../src/app/kits/cards/submitHold.ts";
import { ReviewTriageInteraction } from "../../../src/app/reviewTriage/ReviewTriageCard.tsx";
import {
  ReviewTriageForm,
  TRIAGE_UNDO_SECONDS,
} from "../../../src/app/reviewTriage/ReviewTriageForm.tsx";
import { ReviewTriageHistoryCard } from "../../../src/app/reviewTriage/ReviewTriageHistory.tsx";
import { hasWorkstreamsInteraction } from "../../../src/app/upNext/advanceOnSend.ts";

afterEach(() => {
  clearAllSubmitHolds();
  cleanup();
  toast.mockClear();
  toast.dismiss.mockClear();
  toast.error.mockClear();
  vi.useRealTimers();
});

const SAMPLE_CODE: PrReviewCode = {
  path: "src/cache.ts",
  patch: [
    "@@ -1,3 +1,3 @@",
    " export function cacheKey(id: string) {",
    "-  return id;",
    "+  return id.slice(0, 8);",
    " }",
  ].join("\n"),
  files: {
    old: "export function cacheKey(id: string) {\n  return id;\n}\n",
    new: "export function cacheKey(id: string) {\n  return id.slice(0, 8);\n}\n",
  },
  commentable: { LEFT: [1, 2, 3], RIGHT: [1, 2, 3] },
  threads: [],
  anchor: { status: "current" },
};

function makeSession(
  overrides: Partial<ReviewTriageSession> = {},
): ReviewTriageSession {
  return {
    session: "triage_abc123",
    threadId: "thr_1",
    title: "Triage Sam's review comments",
    summary: "Two non-blocking comments on cache key formatting.",
    pullRequest: {
      repository: "kestrel-dev/flag-router",
      number: 42,
      headSha: "3f9c2e1a",
      url: "https://github.com/kestrel-dev/flag-router/pull/42",
      title: "Shorten flag cache keys",
    },
    status: "awaiting_review",
    items: [
      {
        id: "flag-collision",
        title: "Avoid --script boolean/string collision",
        severity: "blocking",
        source: {
          author: "sam",
          body: "Renaming this flag avoids a collision with `--script <FILE>`.",
          threadId: "PRRT_1",
          url: "https://github.com/kestrel-dev/flag-router/pull/42#discussion_r1",
        },
        location: {
          path: "src/cache.ts",
          line: 2,
          side: "RIGHT",
          symbol: "cacheKey",
        },
        assessment: {
          summary:
            "Flag collision breaks routing when passed before subcommand.",
          fixedInCommit: "3f9c2e1a",
        },
        recommendedAction: "reply",
        reply: {
          body: "Renamed to `--include-script` in `3f9c2e1a`.",
          resolveThread: true,
        },
        addedAt: 1,
        revision: 1,
      },
      {
        id: "backoff",
        title: "Add capped backoff to poll reconnect",
        severity: "non_blocking",
        source: {
          author: "sam",
          body: "Consider exponential backoff on poll reconnect.",
          threadId: "PRRT_2",
        },
        assessment: {
          summary: "Good follow-up improvement.",
          rationale: "Keep this PR focused and track in a follow-up.",
        },
        recommendedAction: "defer",
        reply: {
          body: "Tracking in a follow-up PR.",
          resolveThread: false,
        },
        addedAt: 2,
        revision: 1,
      },
    ],
    decisions: {},
    hidden: false,
    updatedAt: 100,
    ...overrides,
  };
}

describe("ReviewTriageForm", () => {
  it("renders collapsed summary card and opens the modal to inspect, edit reply, toggle resolve, and confirm with 5s Undo hold", async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const saveDraft = vi.fn(async () => undefined);
    const loadCode = vi.fn(async () => SAMPLE_CODE);

    const view = renderSlot(
      { component: ReviewTriageForm },
      {
        session: makeSession(),
        submittable: true,
        loadCode,
        saveDraft,
        onSubmit,
        onDismiss: vi.fn(),
        busy: false,
      },
    );

    expect(view.getByText("Triage Sam's review comments")).toBeTruthy();
    expect(view.getByText("kestrel-dev/flag-router#42")).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Review 2 comments" }));
    const dialog = within(view.getByRole("dialog"));

    // Item 1: incoming comment byline, assessment, and neutral resolve checkbox visible in docked tray.
    expect(dialog.getByText(/commented on line 2/i)).toBeTruthy();
    expect(dialog.getByText("Agent's assessment")).toBeTruthy();
    const resolveCheckbox = dialog.getByRole("checkbox", {
      name: /Resolve thread after posting/i,
    });
    expect(resolveCheckbox.getAttribute("aria-checked")).toBe("true");

    // Clicking the draft reply preview switches directly into Write mode inside the docked tray.
    const tray = view
      .getByRole("dialog")
      .querySelector("[data-ws-triage-tray]");
    expect(tray?.querySelector("[data-ws-triage-reply-editor]")).toBeTruthy();
    fireEvent.click(dialog.getByText(/Renamed to/i));
    const textarea = dialog.getByRole("textbox", {
      name: "Draft reply",
    }) as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: { value: "Good catch. Renamed in `3f9c2e1a`." },
    });
    expect(dialog.getByRole("radio", { name: "Your edits" })).toBeTruthy();

    // Approve item 1 as Reply & resolve, then advance to item 2 and Defer.
    fireEvent.click(dialog.getByRole("button", { name: /Reply & resolve/i }));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(
      dialog.getByRole("heading", {
        name: "Add capped backoff to poll reconnect",
      }),
    ).toBeTruthy();

    fireEvent.click(dialog.getByRole("button", { name: /Defer/i }));
    act(() => {
      vi.advanceTimersByTime(400);
    });

    // Confirm step lists reply + deferred item.
    expect(dialog.getByText("Replies to post on GitHub")).toBeTruthy();
    expect(dialog.getByText("Deferred as follow-ups")).toBeTruthy();
    expect(dialog.getByText("Resolves thread")).toBeTruthy();

    // Confirm closes the modal immediately and starts the 5s undo toast when posting to GitHub.
    fireEvent.click(
      dialog.getByRole("button", { name: /Post 1 reply \(1 resolve\)/i }),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(view.queryByRole("dialog")).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      `Confirming triage in ${TRIAGE_UNDO_SECONDS}s`,
      expect.objectContaining({
        id: "ws-submit-hold:review-triage:triage_abc123",
        duration: Infinity,
        description:
          "Post 1 reply (1 resolve) and defer 1 on kestrel-dev/flag-router#42",
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );

    // Undo in the toast cancels the hold and reopens the modal.
    const toastOpts = toast.mock.calls[0]![1] as {
      action: { onClick: () => void };
    };
    act(() => {
      toastOpts.action.onClick();
    });
    expect(toast.dismiss).toHaveBeenCalledWith(
      "ws-submit-hold:review-triage:triage_abc123",
    );
    const reopened = within(view.getByRole("dialog"));
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(onSubmit).not.toHaveBeenCalled();

    // Confirm again: modal closes immediately, toast counts down, and submits at 0s.
    toast.mockClear();
    toast.dismiss.mockClear();
    fireEvent.click(
      reopened.getByRole("button", { name: /Post 1 reply \(1 resolve\)/i }),
    );
    expect(view.queryByRole("dialog")).toBeNull();
    for (let i = 0; i < TRIAGE_UNDO_SECONDS; i += 1) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(toast.mock.calls.map((call) => call[0])).toEqual([
      "Confirming triage in 5s",
      "Confirming triage in 4s",
      "Confirming triage in 3s",
      "Confirming triage in 2s",
      "Confirming triage in 1s",
    ]);
    expect(toast.dismiss).toHaveBeenCalledWith(
      "ws-submit-hold:review-triage:triage_abc123",
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "review-triage",
      session: "triage_abc123",
      outcome: "confirm",
      items: [
        {
          id: "flag-collision",
          decision: "reply",
          edited: true,
          reply: {
            body: "Good catch. Renamed in `3f9c2e1a`.",
            resolveThread: true,
          },
        },
        {
          id: "backoff",
          decision: "defer",
          edited: false,
        },
      ],
    });
  });

  it("submits immediately without an Undo hold for non-PR local triage and supports Discuss notes", async () => {
    const onSubmit = vi.fn();
    const localSession = makeSession({
      pullRequest: undefined,
      title: "Pre-ship audit",
      items: [
        {
          id: "guard",
          title: "Missing null check",
          severity: "blocking",
          assessment: { summary: "Throws on blank input." },
          recommendedAction: "fix",
          addedAt: 1,
          revision: 1,
        },
      ],
    });

    const view = renderSlot(
      { component: ReviewTriageForm },
      {
        session: localSession,
        submittable: true,
        loadCode: vi.fn(async () => SAMPLE_CODE),
        saveDraft: vi.fn(async () => undefined),
        onSubmit,
        onDismiss: vi.fn(),
        busy: false,
        defaultExpanded: true,
      },
    );

    // No Reply button for non-PR items.
    expect(view.queryByRole("button", { name: /Post reply/i })).toBeNull();

    // Send a Discuss note immediately.
    fireEvent.click(view.getByRole("button", { name: /Discuss/i }));
    const note = view.getByLabelText("Note to the agent");
    fireEvent.change(note, {
      target: { value: "Is this reachable from public callers?" },
    });
    fireEvent.click(view.getByRole("button", { name: "Send now" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "review-triage",
      outcome: "discuss",
      items: [
        {
          id: "guard",
          decision: "discuss",
          feedback: "Is this reachable from public callers?",
        },
      ],
    });
  });

  it("renders a read-only timeline receipt with expandable Show edits diff", () => {
    const view = renderSlot(
      { component: ReviewTriageHistoryCard },
      {
        record: {
          kind: "review-triage",
          status: "confirmed",
          session: "triage_1",
          title: "Triage Sam's review comments",
          pullRequest: {
            repository: "kestrel-dev/flag-router",
            number: 42,
          },
          counts: {
            fix: 0,
            reply: 1,
            resolve: 1,
            defer: 0,
            skip: 0,
            discuss: 0,
          },
          items: [
            {
              id: "flag-collision",
              title: "Avoid --script collision",
              severity: "blocking",
              decision: "reply",
              edited: true,
              path: "src/cache.ts",
              line: 2,
              replyBody: "Good catch. Renamed.",
              originalReplyBody: "Renamed.",
              resolveThread: true,
            },
          ],
        },
      },
    );

    expect(view.getByText("Confirmed")).toBeTruthy();
    expect(view.getByText("1 reply (1 resolving)")).toBeTruthy();

    fireEvent.click(
      view.getByRole("button", { name: /Triage Sam's review comments/i }),
    );
    expect(view.getByText("Reply and resolve")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Show edits" }));
    expect(view.getByRole("button", { name: "Hide edits" })).toBeTruthy();
  });

  it("renders cleanly when a live session update appends a new item and preserves cleared agent replies", async () => {
    const initial = makeSession();
    const saveDraft = vi.fn(async () => undefined);
    const view = renderSlot(
      { component: ReviewTriageForm },
      {
        session: initial,
        submittable: true,
        loadCode: vi.fn(async () => SAMPLE_CODE),
        saveDraft,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
        busy: false,
        defaultExpanded: false,
      },
    );

    const withAppended = makeSession({
      items: [
        ...initial.items,
        {
          id: "newly-appended",
          title: "Freshly added item",
          severity: "non_blocking",
          assessment: { summary: "Added while form was mounted." },
          recommendedAction: "defer",
          addedAt: 2,
          revision: 1,
        },
      ],
    });
    expect(() =>
      view.rerender(
        <ReviewTriageForm
          session={withAppended}
          submittable={true}
          loadCode={vi.fn(async () => SAMPLE_CODE)}
          saveDraft={saveDraft}
          onSubmit={vi.fn()}
          onDismiss={vi.fn()}
          busy={false}
          defaultExpanded={false}
        />,
      ),
    ).not.toThrow();

    const { effectiveDraft, toDecisionInput } =
      await import("../../../src/app/reviewTriage/review-triage-state.ts");
    const item = initial.items[0]!;
    const clearedDraft = {
      ...effectiveDraft(initial, item),
      reply: { body: "", resolveThread: false },
    };
    const saved = toDecisionInput(item, clearedDraft);
    expect(saved.reply).toEqual({ body: "", resolveThread: false });
    expect(effectiveDraft(initial, item, saved).reply.body).toBe("");
  });

  it("surfaces draft save errors instead of swallowing them", async () => {
    const saveDraft = vi.fn(async () => {
      throw new Error("network down");
    });
    const view = renderSlot(
      { component: ReviewTriageForm },
      {
        session: makeSession(),
        submittable: true,
        loadCode: vi.fn(async () => SAMPLE_CODE),
        saveDraft,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
        busy: false,
        defaultExpanded: true,
      },
    );

    const dialog = view.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Skip\b/i }));
    await waitFor(() =>
      expect(
        within(dialog).getByText(
          "Couldn't save your decision. It will retry with your next change.",
        ),
      ).toBeTruthy(),
    );
  });

  it("tracks interaction open state cleanly on mount/unmount and offers Dismiss on malformed payloads", async () => {
    const cancel = vi.fn(async () => undefined);
    const threadId = "thr_malformed_triage";
    expect(hasWorkstreamsInteraction(threadId)).toBe(false);

    const slot = renderSlot({ component: ReviewTriageInteraction }, {
      interaction: {
        id: "int_bad",
        threadId,
        rendererId: "review-triage",
        payload: { broken: true },
      },
      submit: vi.fn(async () => undefined),
      cancel,
    } as never);

    expect(hasWorkstreamsInteraction(threadId)).toBe(true);
    expect(
      slot.getByText("This review triage card could not be displayed."),
    ).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Dismiss" }));
    expect(cancel).toHaveBeenCalledTimes(1);

    slot.lifecycle.unmount();
    expect(hasWorkstreamsInteraction(threadId)).toBe(false);
  });

  it("preserves full Discuss note and Reply edits typed across parent session re-renders", () => {
    const onSubmit = vi.fn();
    const initialSession = makeSession();
    const baseProps = {
      session: initialSession,
      submittable: true,
      loadCode: vi.fn(async () => SAMPLE_CODE),
      saveDraft: vi.fn(async () => undefined),
      onSubmit,
      onDismiss: vi.fn(),
      busy: false,
      defaultExpanded: true,
    };

    const view = renderSlot({ component: ReviewTriageForm }, baseProps);
    const dialog = within(view.getByRole("dialog"));

    // Open Discuss note and type character by character: the first char flips
    // emptiness (updating React state), and later chars live only in draftsRef.
    fireEvent.click(dialog.getByRole("button", { name: /^Discuss/i }));
    const note = dialog.getByRole("textbox", {
      name: "Note to the agent",
    }) as HTMLTextAreaElement;
    const fullNote = "I think we should pin the spec assertion here.";
    for (let i = 1; i <= fullNote.length; i += 1) {
      fireEvent.change(note, { target: { value: fullNote.slice(0, i) } });
    }

    // Simulate a debounced saveDraft RPC or store tick publishing a fresh
    // session reference while typing is still in progress.
    view.rerender(
      <ReviewTriageForm
        {...baseProps}
        session={{ ...initialSession, updatedAt: initialSession.updatedAt + 1 }}
      />,
    );

    fireEvent.click(dialog.getByRole("button", { name: "Send now" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "discuss",
        items: expect.arrayContaining([
          expect.objectContaining({
            id: "flag-collision",
            decision: "discuss",
            feedback: fullNote,
          }),
        ]),
      }),
    );
  });

  it("preserves edited reply text across parent session re-renders before confirming", () => {
    const onSubmit = vi.fn();
    const initialSession = makeSession({
      items: [makeSession().items[0]!],
    });
    const baseProps = {
      session: initialSession,
      submittable: true,
      loadCode: vi.fn(async () => SAMPLE_CODE),
      saveDraft: vi.fn(async () => undefined),
      onSubmit,
      onDismiss: vi.fn(),
      busy: false,
      defaultExpanded: true,
    };

    const view = renderSlot({ component: ReviewTriageForm }, baseProps);
    const dialog = within(view.getByRole("dialog"));

    fireEvent.click(dialog.getByText(/Renamed to/i));
    const replyBox = dialog.getByRole("textbox", {
      name: "Draft reply",
    }) as HTMLTextAreaElement;
    const fullReply = "Updated the flag name and added a regression test.";
    fireEvent.change(replyBox, { target: { value: "U" } });
    fireEvent.change(replyBox, { target: { value: fullReply } });

    // Re-render with an updated session object before approving the reply.
    view.rerender(
      <ReviewTriageForm
        {...baseProps}
        session={{ ...initialSession, updatedAt: initialSession.updatedAt + 1 }}
      />,
    );

    fireEvent.click(dialog.getByRole("button", { name: /Reply & resolve/i }));
    fireEvent.click(
      dialog.getAllByRole("button", { name: /Confirm decisions/i })[0]!,
    );
    expect(dialog.getByText(fullReply)).toBeTruthy();
  });
});
