// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { PostTurnDocuments } from "../../../src/app/postTurn/PostTurnDocuments.tsx";
import { QuestionAnchor } from "../../../src/app/question/QuestionCard.tsx";
import { resetActiveEnhancedResponsesForTest } from "../../../src/app/postTurn/activeEnhancedResponses.ts";
import { resetEnhancedResponseFormStateForTest } from "../../../src/app/postTurn/enhancedResponseFormState.ts";
import { assistantMessageId } from "../../../src/domain/postTurn/message.ts";
import {
  prReviewChannel,
  questionChannel,
} from "../../../src/domain/changes.ts";
import type { InteractionPayload } from "../../../src/server/questions/contracts.ts";
import type { PrApprovalPayload } from "../../../src/server/prApproval/contracts.ts";
import {
  CODE,
  finding,
  session as makePrReviewSession,
} from "../prReview/fixtures.ts";
import { sidebarThread } from "../fixtures.ts";

beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(() => {
  cleanup();
  resetActiveEnhancedResponsesForTest();
  resetEnhancedResponseFormStateForTest();
  document.body.innerHTML = "";
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const THREAD = "thr_inline";
const ENHANCED_RESPONSE = {
  version: 2,
  kind: "brief",
  verdict: { headline: "Three trade-offs before implementation" },
  lead: "Pick the scope and lifecycle rules below.",
  modules: [
    {
      type: "list",
      title: "Options",
      items: ["Unlock composer and embed forms inside enhanced responses."],
    },
  ],
};

const questionPayload: InteractionPayload = {
  questions: [
    {
      id: "q0",
      prompt: "Which database should we use?",
      shortLabel: "Database",
      multiSelect: false,
      allowFreeText: true,
      options: [
        { value: "q0o0", label: "Postgres (Recommended)" },
        { value: "q0o1", label: "SQLite" },
      ],
    },
  ],
};

const prApprovalPayload: PrApprovalPayload = {
  kind: "pull-request-approval",
  pullRequests: [
    {
      id: "pr0",
      action: "create",
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/inline-brief-forms",
      base: "main",
      title: "Render interactive forms inline inside enhanced responses",
      body: "## Summary\n\nRenders forms inline in enhanced responses.",
      draft: false,
    },
  ],
};

const prReviewSession = makePrReviewSession([finding("f1")], {
  session: "rev_1",
  threadId: THREAD,
  status: "awaiting_review",
});

/** Renders a BB-shaped thread timeline + composer footer with `PostTurnDocuments` and `QuestionAnchor`. */
function ThreadHarness({
  rowIds,
  overlay = true,
}: {
  rowIds: readonly string[];
  overlay?: boolean;
}) {
  return (
    <div className="thread-scrollbar">
      <div>
        <div data-scroll-attached="" data-testid="timeline-column">
          <div data-timeline-row-list="top-level">
            {rowIds.map((id) => (
              <div key={id} data-timeline-row-id={id}>
                <div data-message-column="">Original prose for {id}</div>
              </div>
            ))}
          </div>
        </div>
        <div data-scroll-footer="">
          <QuestionAnchor />
        </div>
      </div>
      {overlay && <PostTurnDocuments />}
    </div>
  );
}

function findRow(id: string): HTMLElement {
  const row = [
    ...document.querySelectorAll<HTMLElement>("[data-timeline-row-id]"),
  ].find((el) => el.dataset.timelineRowId === id);
  if (!row) throw new Error(`Missing row ${id}`);
  return row;
}

describe("inline forms inside enhanced responses", () => {
  it.each(["append", "outline", "window spacer"])(
    "leaves a turn-less form in the correct pane after %s",
    async (scenario) => {
      const id = assistantMessageId({
        threadId: THREAD,
        turnId: "old",
        itemId: "reply",
      });
      const plain = assistantMessageId({
        threadId: THREAD,
        turnId: "new",
        itemId: "reply",
      });
      const slot = renderSlot(
        {
          component: () => (
            <>
              <ThreadHarness rowIds={[id]} />
              <ThreadHarness rowIds={[plain]} overlay={false} />
            </>
          ),
        },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              threadId: THREAD,
              projectId: "proj_1",
              environmentId: null,
            },
          },
          conversationOutlines:
            scenario === "outline"
              ? {
                  [THREAD]: {
                    assistant: [
                      {
                        id: plain,
                        messageSeq: 20,
                        role: "assistant",
                        preview: "Plain reply",
                        senderThreadId: null,
                        attachmentSummary: null,
                      },
                    ],
                  },
                }
              : {},
          rpc: {
            presentations: () => ({
              enabled: true,
              items: [{ messageId: id, document: ENHANCED_RESPONSE }],
            }),
            question_pending: () => ({
              id: "q_split",
              turnId: null,
              recoverable: true,
              hidden: false,
              payload: questionPayload,
            }),
          },
        },
      );
      const [left, right] =
        slot.container.querySelectorAll(".thread-scrollbar");
      const inline = '[data-ws-inline-form-placement="enhanced"]';
      const fallback = '[data-ws-inline-form-placement="timeline"]';
      await waitFor(
        () => expect(right!.querySelector(fallback)).not.toBeNull(),
        { timeout: 3000 },
      );
      if (scenario !== "outline") {
        expect(left!.querySelector(inline)).not.toBeNull();
        const next = document.createElement("div");
        if (scenario === "append")
          next.dataset.timelineRowId = "thr_inline:user-seed:2";
        else next.dataset.timelineWindowSpacer = "";
        findRow(id).after(next);
      }
      await waitFor(
        () => expect(left!.querySelector(fallback)).not.toBeNull(),
        { timeout: 3000 },
      );
      expect(left!.querySelector(inline)).toBeNull();
      expect(right!.querySelector(fallback)).not.toBeNull();
    },
  );
  it("renders AskUserQuestion inline inside its enhanced response, hides absorbed pre-tool prose, and submits as a message", async () => {
    const preId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "ctx",
    });
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "stub",
    });
    const answer = vi.fn(async () => ({ ok: true }));

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[preId, finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              {
                messageId: finalId,
                workstream: {
                  name: "Workstreams",
                  color: { hue: 209, level: 0 },
                },
                document: ENHANCED_RESPONSE,
                outcome: null,
                absorbedMessageIds: [preId],
              },
            ],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => ({
            id: "q_1",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: questionPayload,
          }),
          question_answer: answer,
        },
      },
    );

    const formRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="question"]',
      );
      expect(region).not.toBeNull();
      return region!;
    });
    const finalRow = findRow(finalId);
    const preRow = findRow(preId);
    expect(formRegion.dataset.wsInlineFormPlacement).toBe("enhanced");
    // Rendered with the bordered question card treatment and inherits workstream accent tint.
    expect(formRegion.className).toContain("rounded-lg");
    expect(formRegion.className).toContain("border");
    expect(formRegion.hasAttribute("data-ws-accented")).toBe(true);
    expect(formRegion.style.getPropertyValue("--ws-hue")).toBe("209");
    // Rendered inside the enhanced response's timeline row, with no duplicate standalone form.
    expect(finalRow.contains(formRegion)).toBe(true);
    expect(
      document.querySelectorAll('[data-ws-inline-form="question"]'),
    ).toHaveLength(1);
    expect(
      document.querySelector("[data-ws-enhanced-form-placeholder]"),
    ).toBeNull();

    // Absorbed pre-tool message row is hidden while the brief is active, and
    // restored when clicking "Show agent response".
    expect(preRow.style.display).toBe("none");
    fireEvent.click(finalRow.querySelector("[data-ws-toggle-original]")!);
    expect(preRow.style.display).toBe("");

    // Submitting calls question_answer to send the user message.
    fireEvent.click(slot.getByText("SQLite").closest("button")!);
    fireEvent.click(slot.getByText("Submit").closest("button")!);
    await waitFor(() => expect(answer).toHaveBeenCalledOnce());
    expect(answer).toHaveBeenCalledWith({
      threadId: THREAD,
      id: "q_1",
      value: { answers: { q0: { selected: ["q0o1"] } } },
    });
  });

  it("renders RequestPullRequestApproval inline inside its enhanced response", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              {
                messageId: finalId,
                workstream: null,
                document: ENHANCED_RESPONSE,
                outcome: null,
              },
            ],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => ({
            id: "pr_1",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: prApprovalPayload,
          }),
        },
      },
    );

    const prRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_approval"]',
      );
      expect(region).not.toBeNull();
      return region!;
    });
    const prRow = findRow(finalId);
    expect(prRegion.dataset.wsInlineFormPlacement).toBe("enhanced");
    expect(prRow.contains(prRegion)).toBe(true);
  });

  it("renders RequestPullRequestReviewApproval inline inside its enhanced response", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              {
                messageId: finalId,
                workstream: null,
                document: ENHANCED_RESPONSE,
                outcome: null,
              },
            ],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => ({
            id: "rev_q_1",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: {
              kind: "pull-request-review",
              session: "rev_1",
              pullRequest: prReviewSession.pullRequest,
              findingCount: prReviewSession.findings.length,
            },
          }),
          pr_review_session: () => prReviewSession,
          pr_review_active: () => prReviewSession,
          pr_review_code: () => CODE,
        },
      },
    );

    const revRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(region).not.toBeNull();
      return region!;
    });
    const revRow = findRow(finalId);
    expect(revRegion.dataset.wsInlineFormPlacement).toBe("enhanced");
    expect(revRow.contains(revRegion)).toBe(true);
  });

  it("suppresses mid-turn popups while the thread is still running", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          isRunning: true,
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "active" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => ({
            id: "q_mid",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: questionPayload,
          }),
        },
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(document.querySelector("[data-ws-inline-form]")).toBeNull();
    expect(
      document.querySelector("[data-ws-enhanced-form-placeholder]"),
    ).toBeNull();
  });

  it("shows the composing placeholder while the brief generates and reveals the inline form on Show now", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [],
            pendingTurns: ["t1"],
            checking: false,
          }),
          question_pending: () => ({
            id: "q_wait",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: questionPayload,
          }),
        },
      },
    );

    const column = slot.getByTestId("timeline-column");
    const placeholder = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        "[data-ws-enhanced-form-placeholder]",
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(placeholder.textContent).toContain(
      "Preparing response and questions…",
    );
    expect(column.contains(placeholder)).toBe(true);
    expect(document.querySelector("[data-ws-inline-form]")).toBeNull();

    // Clicking "Show now" immediately reveals the standalone inline form in the timeline.
    const showNow = placeholder.querySelector("button")!;
    fireEvent.click(showNow);
    const form = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="question"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(form.dataset.wsInlineFormPlacement).toBe("timeline");
    expect(column.contains(form)).toBe(true);
  });

  it("falls back immediately to the inline timeline form when enhanced responses are disabled or skipped", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: false,
            items: [],
          }),
          question_pending: () => ({
            id: "q_fallback",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: questionPayload,
          }),
        },
      },
    );

    const column = slot.getByTestId("timeline-column");
    const form = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="question"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(form.dataset.wsInlineFormPlacement).toBe("timeline");
    expect(column.contains(form)).toBe(true);
    expect(
      document.querySelector("[data-ws-enhanced-form-placeholder]"),
    ).toBeNull();
  });

  it("renders flush header-band tabs and locks inline body minHeight across tab switches", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const multiPayload: InteractionPayload = {
      questions: [
        {
          id: "q0",
          prompt: "Which database should we use?",
          shortLabel: "Database",
          multiSelect: false,
          allowFreeText: true,
          options: [
            { value: "q0o0", label: "Postgres", description: "Server." },
            { value: "q0o1", label: "SQLite", description: "Embedded." },
            { value: "q0o2", label: "MySQL", description: "Managed." },
          ],
        },
        {
          id: "q1",
          prompt: "Ship now?",
          shortLabel: "Ship",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "q1o0", label: "Yes" }],
        },
      ],
    };

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              {
                messageId: finalId,
                workstream: {
                  name: "Workstreams",
                  color: { hue: 245, level: 0 },
                },
                document: ENHANCED_RESPONSE,
                outcome: null,
              },
            ],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => ({
            id: "q_tabs",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: multiPayload,
          }),
        },
      },
    );

    const tablist = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="tablist"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(tablist.className).toContain("bg-surface-recessed");
    expect(tablist.className).toContain("border-b");

    // Simulate a taller first tab (280px) before switching to the shorter second tab.
    const body = document.querySelector<HTMLElement>(
      '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
    )!;
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 640, 280),
    );
    fireEvent.click(slot.getByRole("tab", { name: "Ship" }));
    await waitFor(() => {
      expect(body.style.minHeight).toBe("280px");
    });
  });

  it("ignores collapsed widths (< 160px) during mount, tab switches, and resize", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const multiPayload: InteractionPayload = {
      questions: [
        {
          id: "q0",
          prompt: "Which deployment targets should we update?",
          shortLabel: "Targets",
          multiSelect: true,
          allowFreeText: true,
          options: [
            { value: "q0o0", label: "Staging environment (Recommended)" },
            { value: "q0o1", label: "Production environment" },
          ],
        },
        {
          id: "q1",
          prompt: "Clean up temporary build files?",
          shortLabel: "Cleanup",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "q1o0", label: "Remove temporary files" }],
        },
      ],
    };

    const observers: Array<{
      callback: ResizeObserverCallback;
      targets: Set<Element>;
    }> = [];
    class FakeResizeObserver {
      private readonly entry: {
        callback: ResizeObserverCallback;
        targets: Set<Element>;
      };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: new Set() };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    let boxWidth = 16;
    let boxHeight = 2248;
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (
          this.matches(
            '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
          )
        ) {
          const minH = Number.parseFloat(this.style.minHeight) || 0;
          return new DOMRect(0, 0, boxWidth, Math.max(boxHeight, minH));
        }
        if (this.style.left === "-9999px") {
          const probeW = Number.parseFloat(this.style.width) || 0;
          return new DOMRect(0, 0, probeW, probeW < 160 ? 2248 : 171);
        }
        return origGetRect.call(this);
      },
    );

    try {
      const slot = renderSlot(
        { component: () => <ThreadHarness rowIds={[finalId]} /> },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              projectId: "proj_1",
              environmentId: null,
              threadId: THREAD,
            },
          },
          sidebarThreads: {
            threads: [sidebarThread(THREAD, { status: "idle" })],
          },
          rpc: {
            presentations: () => ({
              enabled: true,
              items: [
                {
                  messageId: finalId,
                  workstream: null,
                  document: ENHANCED_RESPONSE,
                  outcome: null,
                },
              ],
              pendingTurns: [],
              checking: false,
            }),
            question_pending: () => ({
              id: "q_narrow",
              turnId: "t1",
              recoverable: true,
              hidden: false,
              payload: multiPayload,
            }),
          },
        },
      );

      const body = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(
          '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
        );
        expect(el).not.toBeNull();
        return el!;
      });

      // Mounted at 16px (collapsed parent + -mx-2): must never lock the 2248px wrap height.
      expect(body.style.minHeight).toBe("");

      // Switching tabs while still collapsed must also refuse to lock.
      fireEvent.click(slot.getByRole("tab", { name: "Cleanup" }));
      expect(body.style.minHeight).toBe("");

      const notifyResize = () => {
        act(() => {
          for (const observer of observers) {
            if (observer.targets.has(body)) {
              observer.callback([], {} as ResizeObserver);
            }
          }
        });
      };

      // Expanding to a real card width locks cleanly to the measured height.
      boxWidth = 640;
      boxHeight = 320;
      notifyResize();
      expect(body.style.minHeight).toBe("320px");

      // Collapsing back to 16px clears the lock instead of locking a narrow wrap height.
      boxWidth = 16;
      boxHeight = 2248;
      notifyResize();
      expect(body.style.minHeight).toBe("");

      // Expanding again re-locks from the current width rather than retaining a stale height.
      boxWidth = 640;
      boxHeight = 260;
      notifyResize();
      expect(body.style.minHeight).toBe("260px");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("clamps lockedBodyHeight to viewport and absolute ceilings and shrinks on widen", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const multiPayload: InteractionPayload = {
      questions: [
        {
          id: "q0",
          prompt: "Question one?",
          shortLabel: "One",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "q0o0", label: "Alpha" }],
        },
        {
          id: "q1",
          prompt: "Question two?",
          shortLabel: "Two",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "q1o0", label: "Beta" }],
        },
      ],
    };

    const observers: Array<{
      callback: ResizeObserverCallback;
      targets: Set<Element>;
    }> = [];
    class FakeResizeObserver {
      private readonly entry: {
        callback: ResizeObserverCallback;
        targets: Set<Element>;
      };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: new Set() };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 1084,
    });

    let boxWidth = 640;
    let naturalHeight = 2400;
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (
          this.matches(
            '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
          )
        ) {
          const minH = Number.parseFloat(this.style.minHeight) || 0;
          return new DOMRect(0, 0, boxWidth, Math.max(naturalHeight, minH));
        }
        if (this.style.left === "-9999px") {
          const probeW = Number.parseFloat(this.style.width) || 0;
          return new DOMRect(0, 0, probeW, 180);
        }
        return origGetRect.call(this);
      },
    );

    try {
      const slot = renderSlot(
        { component: () => <ThreadHarness rowIds={[finalId]} /> },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              projectId: "proj_1",
              environmentId: null,
              threadId: THREAD,
            },
          },
          sidebarThreads: {
            threads: [sidebarThread(THREAD, { status: "idle" })],
          },
          rpc: {
            presentations: () => ({
              enabled: true,
              items: [
                {
                  messageId: finalId,
                  workstream: null,
                  document: ENHANCED_RESPONSE,
                  outcome: null,
                },
              ],
              pendingTurns: [],
              checking: false,
            }),
            question_pending: () => ({
              id: "q_clamp",
              turnId: "t1",
              recoverable: true,
              hidden: false,
              payload: multiPayload,
            }),
          },
        },
      );

      const body = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(
          '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
        );
        expect(el).not.toBeNull();
        return el!;
      });

      // Clamped to MAX_LOCKED_BODY_HEIGHT_PX (720px) even when live height is 2400px.
      expect(body.style.minHeight).toBe("720px");

      // On a shorter viewport (600px), switching tabs clamps to 70% of viewport (420px).
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: 600,
      });
      fireEvent.click(slot.getByRole("tab", { name: "Two" }));
      await waitFor(() => {
        expect(body.style.minHeight).toBe("420px");
      });

      // Widening the card clears the previous minHeight while measuring so it shrinks to 240px.
      boxWidth = 820;
      naturalHeight = 240;
      act(() => {
        for (const observer of observers) {
          if (observer.targets.has(body)) {
            observer.callback([], {} as ResizeObserver);
          }
        }
      });
      expect(body.style.minHeight).toBe("240px");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: origInnerHeight,
      });
      vi.unstubAllGlobals();
    }
  });

  it("streams live AddPullRequestReviewFinding updates while running and keeps the review modal open through finalization", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    let currentSession = makePrReviewSession([finding("f1")], {
      session: "rev_stream",
      threadId: THREAD,
      status: "streaming",
      expectedCount: 2,
      updatedAt: 1,
    });
    let currentPending: Record<string, unknown> | null = null;

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          isRunning: true,
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "active" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => currentPending,
          pr_review_active: () => currentSession,
          pr_review_session: () => currentSession,
          pr_review_code: () => CODE,
        },
      },
    );

    const column = slot.getByTestId("timeline-column");
    const revRegion = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(revRegion.dataset.wsInlineFormPlacement).toBe("timeline");
    expect(column.contains(revRegion)).toBe(true);
    expect(revRegion.textContent).toContain("1 of 2 ready");
    expect(
      document.querySelector("[data-ws-enhanced-form-placeholder]"),
    ).toBeNull();

    // Open the expanded review modal while findings are still streaming.
    fireEvent.click(slot.getByRole("button", { name: /Review 1 finding/i }));
    const dialog = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"]');
      expect(el).not.toBeNull();
      return el!;
    });

    // Stream a second finding and finalize via RequestPullRequestReviewApproval while still running.
    currentSession = makePrReviewSession([finding("f1"), finding("f2")], {
      session: "rev_stream",
      threadId: THREAD,
      status: "awaiting_review",
      expectedCount: 2,
      updatedAt: 2,
    });
    currentPending = {
      id: "rev_q_stream",
      turnId: "t1",
      recoverable: true,
      hidden: false,
      payload: {
        kind: "pull-request-review",
        session: "rev_stream",
        pullRequest: currentSession.pullRequest,
        findingCount: 2,
      },
    };
    await slot.behavior.emitRealtime(prReviewChannel(THREAD), {});
    await slot.behavior.emitRealtime(questionChannel(THREAD), {});

    await waitFor(() => {
      expect(revRegion.textContent).toContain("2 findings");
    });
    // The expanded modal stayed open on the same mounted PrReviewForm instance.
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
  });

  it("shows RequestPullRequestReviewApproval immediately while enhanced response composes without showing a placeholder", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [],
            pendingTurns: ["t1"],
            checking: true,
          }),
          question_pending: () => ({
            id: "rev_q_compose",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: {
              kind: "pull-request-review",
              session: "rev_1",
              pullRequest: prReviewSession.pullRequest,
              findingCount: prReviewSession.findings.length,
            },
          }),
          pr_review_session: () => prReviewSession,
          pr_review_active: () => prReviewSession,
          pr_review_code: () => CODE,
        },
      },
    );

    const column = slot.getByTestId("timeline-column");
    const revRegion = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(revRegion.dataset.wsInlineFormPlacement).toBe("timeline");
    expect(column.contains(revRegion)).toBe(true);
    expect(
      document.querySelector("[data-ws-enhanced-form-placeholder]"),
    ).toBeNull();
  });

  it("keeps the standalone PR review card and open modal intact when an enhanced response finishes composing", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    let presentationsResponse: Record<string, unknown> = {
      enabled: true,
      items: [],
      pendingTurns: ["t1"],
      checking: false,
    };

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => presentationsResponse,
          question_pending: () => ({
            id: "rev_q_modal",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: {
              kind: "pull-request-review",
              session: "rev_1",
              pullRequest: prReviewSession.pullRequest,
              findingCount: prReviewSession.findings.length,
            },
          }),
          pr_review_session: () => prReviewSession,
          pr_review_active: () => prReviewSession,
          pr_review_code: () => CODE,
        },
      },
    );

    const revRegion = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(revRegion.dataset.wsInlineFormPlacement).toBe("timeline");

    // Open the expanded review modal; Radix portals it outside the timeline card.
    fireEvent.click(slot.getByRole("button", { name: /Review 1 finding/i }));
    const dialog = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"]');
      expect(el).not.toBeNull();
      return el!;
    });
    // Simulate focus leaving the collapsed card into the portaled dialog.
    fireEvent.blur(revRegion, { relatedTarget: dialog });

    // Now the enhanced response finishes composing and arrives over realtime.
    presentationsResponse = {
      enabled: true,
      items: [
        {
          messageId: finalId,
          workstream: null,
          document: ENHANCED_RESPONSE,
          outcome: null,
        },
      ],
      pendingTurns: [],
      checking: false,
    };
    await slot.behavior.emitRealtime("presentations", { threadId: THREAD });

    const finalRow = findRow(finalId);
    await waitFor(() => {
      expect(finalRow.textContent).toContain(
        "Three trade-offs before implementation",
      );
    });
    // The standalone card and open modal stayed mounted without being stolen by DocumentPanel.
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(
      document.querySelectorAll('[data-ws-inline-form="pull_request_review"]'),
    ).toHaveLength(1);
    expect(revRegion.dataset.wsInlineFormPlacement).toBe("timeline");
  });

  it("adopts an idle unfocused PR review card into the enhanced response once composition finishes", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    let presentationsResponse: Record<string, unknown> = {
      enabled: true,
      items: [],
      pendingTurns: ["t1"],
      checking: false,
    };

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "idle" })],
        },
        rpc: {
          presentations: () => presentationsResponse,
          question_pending: () => ({
            id: "rev_q_adopt",
            turnId: "t1",
            recoverable: true,
            hidden: false,
            payload: {
              kind: "pull-request-review",
              session: "rev_1",
              pullRequest: prReviewSession.pullRequest,
              findingCount: prReviewSession.findings.length,
            },
          }),
          pr_review_session: () => prReviewSession,
          pr_review_active: () => prReviewSession,
          pr_review_code: () => CODE,
        },
      },
    );

    const standalone = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(standalone.dataset.wsInlineFormPlacement).toBe("timeline");

    presentationsResponse = {
      enabled: true,
      items: [
        {
          messageId: finalId,
          workstream: null,
          document: ENHANCED_RESPONSE,
          outcome: null,
        },
      ],
      pendingTurns: [],
      checking: false,
    };
    await slot.behavior.emitRealtime("presentations", { threadId: THREAD });

    const finalRow = findRow(finalId);
    await waitFor(() => {
      const embedded = document.querySelector<HTMLElement>(
        '[data-ws-inline-form="pull_request_review"]',
      );
      expect(embedded?.dataset.wsInlineFormPlacement).toBe("enhanced");
      expect(finalRow.contains(embedded)).toBe(true);
    });
    expect(
      document.querySelectorAll('[data-ws-inline-form="pull_request_review"]'),
    ).toHaveLength(1);
  });

  it("shows the restore pill when a live streaming PR review is dismissed during a running turn", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const hiddenStreaming = makePrReviewSession([finding("f1")], {
      session: "rev_hidden",
      threadId: THREAD,
      status: "streaming",
      hidden: true,
      expectedCount: 2,
    });

    const slot = renderSlot(
      { component: () => <ThreadHarness rowIds={[finalId]} /> },
      {},
      {
        composer: {
          isRunning: true,
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: THREAD,
          },
        },
        sidebarThreads: {
          threads: [sidebarThread(THREAD, { status: "active" })],
        },
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [],
            pendingTurns: [],
            checking: false,
          }),
          question_pending: () => null,
          pr_review_active: () => hiddenStreaming,
          pr_review_session: () => hiddenStreaming,
          pr_review_code: () => CODE,
        },
      },
    );

    await waitFor(() => {
      expect(
        slot.getByRole("button", { name: "Show PR review" }),
      ).not.toBeNull();
    });
    expect(
      document.querySelector('[data-ws-inline-form="pull_request_review"]'),
    ).toBeNull();
  });

  it("caps inline card height to the visible thread content viewport and updates on resize", async () => {
    const finalId = assistantMessageId({
      threadId: THREAD,
      turnId: "t1",
      itemId: "final",
    });
    const multiPayload: InteractionPayload = {
      questions: [
        {
          id: "q0",
          prompt: "Which batches should I archive?",
          shortLabel: "Archive",
          multiSelect: true,
          allowFreeText: true,
          artifacts: [
            {
              title: "Archive candidates",
              format: "text",
              content: "Line\n".repeat(40),
            },
          ],
          options: [
            { value: "q0o0", label: "Batch A" },
            { value: "q0o1", label: "Batch B" },
          ],
        },
        {
          id: "q1",
          prompt: "Close PR?",
          shortLabel: "PR",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "q1o0", label: "Keep open" }],
        },
      ],
    };

    const observers: Array<{
      callback: ResizeObserverCallback;
      targets: Set<Element>;
    }> = [];
    class FakeResizeObserver {
      private readonly entry: {
        callback: ResizeObserverCallback;
        targets: Set<Element>;
      };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: new Set() };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 938,
    });

    let scrollerHeight = 894;
    let footerHeight = 210;
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("thread-scrollbar")) {
          return new DOMRect(0, 44, 780, scrollerHeight);
        }
        if (this.hasAttribute("data-scroll-footer")) {
          return new DOMRect(
            0,
            44 + scrollerHeight - footerHeight,
            780,
            footerHeight,
          );
        }
        if (
          this.matches(
            '[data-ws-inline-form="question"] .-mx-2.flex.min-h-0.flex-col',
          )
        ) {
          return new DOMRect(0, 0, 680, 900);
        }
        if (this.matches('[data-ws-inline-form="question"] [role="tablist"]')) {
          return new DOMRect(0, 0, 680, 38);
        }
        if (
          this.matches('[data-ws-inline-form="question"] .-mx-4.-mb-3.mt-2')
        ) {
          return new DOMRect(0, 0, 680, 42);
        }
        if (this.style.left === "-9999px") {
          return new DOMRect(0, 0, 680, 900);
        }
        return origGetRect.call(this);
      },
    );

    try {
      renderSlot(
        { component: () => <ThreadHarness rowIds={[finalId]} /> },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              projectId: "proj_1",
              environmentId: null,
              threadId: THREAD,
            },
          },
          sidebarThreads: {
            threads: [sidebarThread(THREAD, { status: "idle" })],
          },
          rpc: {
            presentations: () => ({
              enabled: false,
              items: [],
            }),
            question_pending: () => ({
              id: "q_cap",
              turnId: "t1",
              recoverable: true,
              hidden: false,
              payload: multiPayload,
            }),
          },
        },
      );

      const card = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(
          '[data-ws-inline-form="question"]',
        );
        expect(el).not.toBeNull();
        return el!;
      });

      // Visible band = 894 - 210 = 684; minus 40px breathing room = 644px (jsdom chrome = 0).
      expect(card.style.getPropertyValue("--ws-inline-card-max-h")).toBe(
        "644px",
      );

      const body = card.querySelector<HTMLElement>(
        ".-mx-2.flex.min-h-0.flex-col",
      )!;
      expect(body.className).toContain("overflow-y-auto");
      // lockedBodyHeight is clamped to availableBodyHeight = 644 - 38 (tabs) - 42 (footer) = 564px.
      expect(body.style.minHeight).toBe("564px");

      // Mounting an expanded sticky goal header subtracts its clearance from the cap.
      const scroller =
        document.querySelector<HTMLElement>(".thread-scrollbar")!;
      const goalRoot = document.createElement("div");
      goalRoot.dataset.workstreamsStickyGoal = "";
      goalRoot.dataset.wsExpandedClearance = "97";
      scroller.prepend(goalRoot);
      act(() => {
        for (const observer of observers) {
          if (observer.targets.has(scroller)) {
            observer.callback([], {} as ResizeObserver);
          }
        }
      });
      // Visible band = 894 - 97 - 210 = 587; minus 40px = 547px.
      expect(card.style.getPropertyValue("--ws-inline-card-max-h")).toBe(
        "547px",
      );
      expect(body.style.minHeight).toBe("467px");

      // Growing the composer footer shrinks the card cap and re-clamps lockedBodyHeight.
      footerHeight = 310;
      const footer = document.querySelector<HTMLElement>(
        "[data-scroll-footer]",
      )!;
      act(() => {
        for (const observer of observers) {
          if (observer.targets.has(footer)) {
            observer.callback([], {} as ResizeObserver);
          }
        }
      });
      expect(card.style.getPropertyValue("--ws-inline-card-max-h")).toBe(
        "447px",
      );
      expect(body.style.minHeight).toBe("367px");

      // Shrinking the scroller also shrinks the cap, down to the minimum floor (160px).
      scrollerHeight = 400;
      act(() => {
        for (const observer of observers) {
          if (observer.targets.has(scroller)) {
            observer.callback([], {} as ResizeObserver);
          }
        }
      });
      expect(card.style.getPropertyValue("--ws-inline-card-max-h")).toBe(
        "160px",
      );
      expect(body.style.minHeight).toBe("80px");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: origInnerHeight,
      });
      vi.unstubAllGlobals();
    }
  });
});
