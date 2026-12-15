// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadGoalRow } from "../../src/app/thread/ThreadInfoRows.tsx";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../../src/app/thread/ThreadMentionMarkdown.tsx";
import { PrApprovalForm } from "../../src/app/prApproval/PrApprovalForm.tsx";
import { PrApprovalHistoryCard } from "../../src/app/prApproval/PrApprovalHistory.tsx";
import { PrReviewHistoryCard } from "../../src/app/prReview/PrReviewHistory.tsx";
import { TodosView } from "../../src/app/page/TodosView.tsx";
import {
  DocumentInteractionsContext,
  DocumentView,
} from "../../src/app/postTurn/DocumentView.tsx";
import { ThreadChip } from "../../src/app/thread/ThreadChip.tsx";
import { SuggestionCard } from "../../src/app/page/queue/QueueItem.tsx";
import { RecapSummary } from "../../src/app/composer/RecapCard.tsx";
import { Flags } from "../../src/app/usage/Flags.tsx";
import type { EnhancedResponseDocument } from "../../src/domain/postTurn/document.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

const THREAD_A = "thr_aaaa1111bb";
const THREAD_B = "thr_bbbb2222cc";

const SIDEBAR = {
  status: "ready" as const,
  threads: [
    sidebarThread(THREAD_A, { title: "Primary CLI thread" }),
    sidebarThread(THREAD_B, { title: "Follow-up audit thread" }),
  ],
  sections: [],
  projects: [],
};

describe("interactive thread link pills across Workstreams surfaces", () => {
  it("renders headings, blockquotes, lists, bare ids, and #msg= links in ThreadMentionMarkdown while keeping fenced code literal", () => {
    const markdown = [
      `## Handoff for ${THREAD_A}`,
      "",
      `> Context from @thread:${THREAD_B}#msg=18`,
      "",
      `- Inspect \`${THREAD_A}\``,
      "",
      "```bash",
      `bb thread show ${THREAD_A}`,
      "```",
    ].join("\n");

    const slot = renderSlot(
      { component: () => <ThreadMentionMarkdown content={markdown} /> },
      {},
      { sidebarThreads: SIDEBAR },
    );

    const chips =
      slot.container.querySelectorAll<HTMLAnchorElement>("a.ws-thread-chip");
    expect(chips.length).toBe(3);
    expect(chips[0]?.getAttribute("href")).toBe(
      `/projects/proj_1/threads/${THREAD_A}`,
    );
    expect(chips[0]?.textContent).toContain("Primary CLI thread");
    expect(chips[1]?.getAttribute("href")).toBe(
      `/projects/proj_1/threads/${THREAD_B}#msg=18`,
    );
    expect(chips[1]?.textContent).toContain("Follow-up audit thread");
    expect(chips[2]?.getAttribute("data-doc-thread")).toBe(THREAD_A);

    expect(slot.container.textContent).toContain(`bb thread show ${THREAD_A}`);
  });

  it("renders ThreadChip pills in PR approval summary, body preview, and history", () => {
    const slot = renderSlot(
      {
        component: () => (
          <>
            <PrApprovalForm
              pullRequests={[
                {
                  id: "pr-0",
                  action: "create",
                  repository: "acme/web",
                  head: "tomdale/demo",
                  base: "main",
                  title: "Ship demo",
                  body: `Follows up on ${THREAD_A} and @thread:${THREAD_B}.`,
                  draft: false,
                },
              ]}
              summary={`Stacked after ${THREAD_A}.`}
              disabled={false}
              cancelDisabled={false}
              onSubmit={vi.fn()}
              onCancel={vi.fn()}
            />
            <PrApprovalHistoryCard
              record={{
                kind: "pull-request-approval",
                id: "h1",
                at: 1,
                status: "answered",
                payload: {
                  kind: "pull-request-approval",
                  pullRequests: [
                    {
                      id: "pr-0",
                      action: "create",
                      repository: "acme/web",
                      head: "tomdale/demo",
                      base: "main",
                      title: "Ship demo",
                      body: `See ${THREAD_A}.`,
                      draft: false,
                    },
                  ],
                },
                result: {
                  kind: "pull-request-approval",
                  decision: "changes_requested",
                  edited: false,
                  instruction: "Revise the pull request before opening it.",
                  pullRequests: [
                    {
                      id: "pr-0",
                      action: "create",
                      repository: "acme/web",
                      head: "tomdale/demo",
                      base: "main",
                      title: "Ship demo",
                      body: `See ${THREAD_A}.`,
                      draft: false,
                    },
                  ],
                  feedback: `Align with ${THREAD_B} first.`,
                },
              }}
            />
          </>
        ),
      },
      {},
      { sidebarThreads: SIDEBAR },
    );

    // Form summary + body preview chips.
    const formChips = slot.container.querySelectorAll<HTMLAnchorElement>(
      `a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`,
    );
    expect(formChips.length).toBeGreaterThanOrEqual(2);
    expect(
      slot.container.querySelector(
        `a.ws-thread-chip[data-doc-thread="${THREAD_B}"]`,
      )?.textContent,
    ).toContain("Follow-up audit thread");

    // Expand PR approval history card and verify collapsed feedback title + expanded body & feedback chips.
    const historyRegion = slot.getByRole("region", {
      name: "Pull request review record",
    });
    const toggle = within(historyRegion).getByRole("button");
    expect(toggle.textContent).toContain(
      "Align with Follow-up audit thread first.",
    );
    fireEvent.click(toggle);
    expect(
      historyRegion.querySelector(
        `a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`,
      )?.textContent,
    ).toContain("Primary CLI thread");
    expect(
      historyRegion.querySelector(
        `a.ws-thread-chip[data-doc-thread="${THREAD_B}"]`,
      )?.textContent,
    ).toContain("Follow-up audit thread");
  });

  it("renders ThreadChip pills in expanded PR review history", () => {
    const slot = renderSlot(
      {
        component: () => (
          <PrReviewHistoryCard
            record={{
              kind: "pull-request-review",
              session: "sess_1",
              status: "submitted",
              pullRequest: {
                repository: "acme/web",
                number: 42,
                headSha: "1234567890abcdef",
                title: "Add feature",
              },
              summary: `Coordinated with ${THREAD_A}.`,
              review: {
                event: "COMMENT",
                body: `Coordinated with ${THREAD_A}.`,
                commitId: "1234567890abcdef",
              },
              findings: [
                {
                  id: "f1",
                  title: `Matches ${THREAD_B}`,
                  disposition: "non_blocking",
                  decision: "post",
                  edited: false,
                  path: "src/index.ts",
                  commentBody: `See @thread:${THREAD_B}#msg=7 for background.`,
                },
              ],
            }}
          />
        ),
      },
      {},
      { sidebarThreads: SIDEBAR },
    );

    const region = slot.getByRole("region", {
      name: "Pull request review record",
    });
    fireEvent.click(within(region).getByRole("button"));
    expect(
      region.querySelector(`a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`)
        ?.textContent,
    ).toContain("Primary CLI thread");
    const commentChip = region.querySelector<HTMLAnchorElement>(
      `a.ws-thread-chip[data-doc-thread="${THREAD_B}"][href$="#msg=7"]`,
    );
    expect(commentChip).not.toBeNull();
  });

  it("renders ThreadChip pills for Todo titles, notes, and linked thread", () => {
    const now = Date.now();
    const ws = {
      now,
      todos: [
        {
          id: "todo_1",
          title: `Follow up on ${THREAD_A}`,
          notes: `Coordinate with ${THREAD_B}`,
          url: null,
          priority: "normal" as const,
          dueAt: null,
          status: "open" as const,
          workstreamId: null,
          threadId: THREAD_A,
          snoozedUntil: null,
          createdAt: now - 1_000,
          updatedAt: now - 1_000,
          completedAt: null,
        },
      ],
      server: { tree: { workstreams: [], groups: {}, colors: {} } },
      snoozePrefs: { presets: [] },
      rpc: { call: vi.fn() },
    };

    const slot = renderSlot(
      { component: () => <TodosView ws={ws as never} focusId={null} /> },
      {},
      { sidebarThreads: SIDEBAR },
    );

    const row = slot.container.querySelector('[data-ws-todo-item="todo_1"]')!;
    const aChips = row.querySelectorAll(
      `a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`,
    );
    const bChip = row.querySelector(
      `a.ws-thread-chip[data-doc-thread="${THREAD_B}"]`,
    );
    // Title mention + linked thread pill = 2 chips for THREAD_A.
    expect(aChips.length).toBe(2);
    expect(bChip?.textContent).toContain("Follow-up audit thread");
  });

  it("renders ThreadChip pills in ThreadGoalRow, Queue SuggestionCard, RecapSummary, and DocumentView PR/Slack modules", () => {
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { label: "Done", headline: `Consolidated ${THREAD_A}` },
      modules: [
        {
          type: "pull_request",
          repository: "acme/web",
          number: 99,
          url: "https://github.com/acme/web/pull/99",
          title: "Cleanup",
          body: `Tracks ${THREAD_A} and \`${THREAD_B}\`.`,
        },
        {
          type: "slack",
          channel: "#eng",
          messages: [
            {
              author: "Alex",
              text: `Check ${THREAD_B} before merging.`,
            },
          ],
        },
      ],
    };

    const slot = renderSlot(
      {
        component: () => (
          <>
            <ThreadGoalRow
              threadId={THREAD_A}
              projectId="proj_1"
              environment={null}
            />
            <SuggestionCard
              reason={`Split out work related to ${THREAD_A}`}
              moving={1}
              moves={[
                {
                  to: "CLI",
                  created: false,
                  threads: [{ id: THREAD_B, title: "Follow-up audit thread" }],
                },
              ]}
            />
            <RecapSummary
              recap={{
                id: "rec_1",
                turnId: "t1",
                at: 1,
                state: "complete",
                headline: `Merged work from ${THREAD_A}`,
                latest: [`Archived @thread:${THREAD_B}#msg=5`],
                review: [],
                unblock: [],
                links: [],
                next: [],
              }}
              layout="full"
              files={null}
              threadId={THREAD_A}
              clearance=""
            />
            <DocumentInteractionsContext.Provider
              value={{
                thread: (threadId, hash) => (
                  <ThreadChip
                    threadId={threadId}
                    hash={hash}
                    fallback={threadId}
                    inline
                  />
                ),
              }}
            >
              <DocumentView
                document={doc}
                workstream={null}
                copy={{ label: "Copy", icon: null }}
              />
            </DocumentInteractionsContext.Provider>
            <ThreadMentionText text={`Plain ${THREAD_A}`} />
          </>
        ),
      },
      {},
      {
        sidebarThreads: SIDEBAR,
        rpc: {
          state: () => ({
            ...emptyState(),
            analysis: {
              [THREAD_A]: {
                threadId: THREAD_A,
                goal: `Coordinate with ${THREAD_B}`,
                at: 1,
              },
            },
          }),
        },
      },
    );

    const allA = slot.container.querySelectorAll(
      `a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`,
    );
    const allB = slot.container.querySelectorAll(
      `a.ws-thread-chip[data-doc-thread="${THREAD_B}"]`,
    );
    expect(allA.length).toBeGreaterThanOrEqual(5);
    expect(allB.length).toBeGreaterThanOrEqual(4);
    expect(
      slot.container.querySelector(
        `a.ws-thread-chip[data-doc-thread="${THREAD_B}"][href$="#msg=5"]`,
      ),
    ).not.toBeNull();
  });

  it("renders a single inline ThreadChip in Usage Flags when detail already names the thread id", () => {
    const now = Date.now();
    const slot = renderSlot(
      {
        component: () => (
          <Flags
            now={now}
            flags={[
              {
                id: `thread-burst:${THREAD_A}`,
                kind: "thread-burst",
                severity: "warning",
                title: "One thread made 49 requests in an hour",
                detail: `Thread ${THREAD_A}, 49 requests between 18:08 and 18:55, $0.03 reported.`,
                at: now - 60_000,
                since: now - 3_600_000,
                source: null,
                calls: 49,
                cost: 0.03,
                threadId: THREAD_A,
              },
            ]}
          />
        ),
      },
      {},
      { sidebarThreads: SIDEBAR },
    );

    const chips = slot.container.querySelectorAll(
      `a.ws-thread-chip[data-doc-thread="${THREAD_A}"]`,
    );
    expect(chips.length).toBe(1);
    expect(chips[0]?.textContent).toContain("Primary CLI thread");
  });
});
