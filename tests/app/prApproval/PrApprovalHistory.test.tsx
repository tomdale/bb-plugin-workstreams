// @vitest-environment jsdom
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PrApprovalHistoryCard,
  PrApprovalHistoryInline,
} from "../../../src/app/prApproval/PrApprovalHistory.tsx";
import { DeliveredQuestionCards } from "../../../src/app/question/DeliveredQuestion.tsx";
import {
  DELIVERED_PR_APPROVAL_PREFIX,
  type PrApprovalHistory,
} from "../../../src/server/prApproval/history.ts";
import type { PrApprovalToolResult } from "../../../src/server/prApproval/contracts.ts";

beforeEach(installTestPluginRuntime);
afterEach(cleanup);

const editedResult: PrApprovalToolResult = {
  kind: "pull-request-approval",
  decision: "approved",
  edited: true,
  pullRequests: [
    {
      id: "pr0",
      action: "create",
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/pr-review-card",
      base: "main",
      title: "Add purpose-built PR review card",
      body: "## Summary\n\nClean review card with edits.",
      draft: true,
      editedFields: ["title", "body", "draft"],
      original: {
        title: "Add PR card",
        body: "## Summary\n\nClean review card.",
        draft: false,
      },
    },
  ],
  instruction: "Approved with user edits.",
};

const record: PrApprovalHistory = {
  kind: "pull-request-approval",
  id: "pr-hist-1",
  at: 1000,
  status: "answered",
  payload: {
    kind: "pull-request-approval",
    pullRequests: [
      {
        id: "pr0",
        action: "create",
        repository: "tomdale/bb-plugin-workstreams",
        head: "tomdale/pr-review-card",
        base: "main",
        title: "Add PR card",
        body: "## Summary\n\nClean review card.",
        draft: false,
      },
    ],
  },
  result: editedResult,
};

describe("PrApprovalHistoryCard and timeline integration", () => {
  it("expands to show edited fields, original title, rendered body, and Show edits diff", () => {
    const view = render(<PrApprovalHistoryCard record={record} />);
    expect(view.getByText("Approved with edits")).toBeTruthy();
    expect(view.getByText("Add purpose-built PR review card")).toBeTruthy();
    expect(view.queryByText(/Originally:/)).toBeNull();

    fireEvent.click(view.getByRole("button"));
    expect(view.getByText("Originally: Add PR card")).toBeTruthy();
    expect(
      view.getByText("Edited title, description, Ready/Draft"),
    ).toBeTruthy();
    expect(view.getByText(/Clean review card with edits\./)).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Show edits" }));
    expect(view.container.querySelector("[data-ws-pr-diff]")).not.toBeNull();
  });

  it("renders inline timeline rows from direct payload or question_at RPC", async () => {
    const slot = renderSlot(
      { component: PrApprovalHistoryInline },
      {
        row: {
          id: "thr_1:form:int_1",
          threadId: "thr_1",
          turnId: null,
          kind: "workstreams/pull-request-approval",
          toolName: null,
          status: "completed",
          startedAt: 1000,
          completedAt: null,
        },
        payload: editedResult,
        presentation: null,
        thread: { id: "thr_1", providerId: "pi" },
        Original: () => <div>original</div>,
      },
      { rpc: { question_at: () => record } },
    );

    expect(await slot.findByText("Approved with edits")).toBeTruthy();
    expect(slot.getByText("Add purpose-built PR review card")).toBeTruthy();
    slot.lifecycle.unmount();
  });

  it("renders delivered PR approval messages in the timeline via DeliveredQuestionCards", async () => {
    const raw = `${DELIVERED_PR_APPROVAL_PREFIX}\n\n${JSON.stringify(editedResult)}`;
    const message = render(
      <div data-timeline-row-list="normal">
        <div data-timeline-row-id="thr_1:delivery">
          <p>{raw}</p>
        </div>
      </div>,
    );
    const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
    await waitFor(() =>
      expect(
        message.container.querySelector("[data-ws-pr-approval-history]"),
      ).not.toBeNull(),
    );
    expect(message.getByText("Approved with edits")).toBeTruthy();
    overlay.lifecycle.unmount();
  });
});
