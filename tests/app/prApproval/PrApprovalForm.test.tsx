// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrApprovalForm } from "../../../src/app/prApproval/PrApprovalForm.tsx";
import type { PrApprovalDraft } from "../../../src/server/prApproval/contracts.ts";

beforeEach(() => {
  sessionStorage.clear();
});
afterEach(cleanup);

const singlePr: PrApprovalDraft = {
  id: "pr0",
  action: "create",
  repository: "tomdale/bb-plugin-workstreams",
  head: "tomdale/pr-review-card",
  base: "main",
  title: "Add dedicated pull request review card",
  body: "## Summary\n\nBuilt for approving PRs.",
  draft: false,
};

const stackedPrs: PrApprovalDraft[] = [
  {
    id: "pr0",
    action: "create",
    repository: "tomdale/bb-plugin-workstreams",
    head: "tomdale/stack-1",
    base: "main",
    title: "First PR in stack",
    body: "Layer one.",
    draft: false,
  },
  {
    id: "pr1",
    action: "create",
    repository: "tomdale/bb-plugin-workstreams",
    head: "tomdale/stack-2",
    base: "tomdale/stack-1",
    title: "Second PR in stack",
    body: "Layer two.",
    draft: false,
  },
];

describe("PrApprovalForm", () => {
  it("renders repo, branches, title, Markdown preview, and approves inline edits and draft toggle", () => {
    const onSubmit = vi.fn();
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: [singlePr],
        disabled: false,
        cancelDisabled: false,
        onSubmit,
        onCancel: vi.fn(),
      },
    );

    expect(view.getByText("tomdale/bb-plugin-workstreams")).toBeTruthy();
    expect(view.getByText("tomdale/pr-review-card")).toBeTruthy();
    expect(view.getByText("main")).toBeTruthy();
    expect(view.getByText(/Built for approving PRs/)).toBeTruthy();

    // Edit title inline (newlines stripped)
    const titleInput = view.getByLabelText(
      "Pull request title",
    ) as HTMLTextAreaElement;
    fireEvent.change(titleInput, {
      target: { value: "Add purpose-built PR\napproval card" },
    });
    expect(titleInput.value).toBe("Add purpose-built PR approval card");
    expect(view.getByRole("button", { name: "Reset edits" })).toBeTruthy();

    // Toggle Ready -> Draft updates the primary button label
    expect(view.getByRole("button", { name: "Approve PR" })).toBeTruthy();
    fireEvent.click(view.getByRole("radio", { name: "Draft" }));
    expect(view.getByRole("button", { name: "Approve draft PR" })).toBeTruthy();

    // Switch body to Edit mode and modify Markdown
    fireEvent.click(view.getByRole("button", { name: "Edit" }));
    const bodyEditor = view.getByLabelText(
      "Pull request description markdown",
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyEditor, {
      target: { value: "## Summary\n\nEdited description." },
    });
    expect(view.getByText("Edited")).toBeTruthy();

    // Approve submits the edited fields
    fireEvent.click(view.getByRole("button", { name: "Approve draft PR" }));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: "Add purpose-built PR approval card",
          body: "## Summary\n\nEdited description.",
          draft: true,
        },
      ],
    });
  });

  it("prevents approving when title is blank and lets the user reset edits", () => {
    const onSubmit = vi.fn();
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: [singlePr],
        disabled: false,
        cancelDisabled: false,
        onSubmit,
        onCancel: vi.fn(),
      },
    );

    const titleInput = view.getByLabelText("Pull request title");
    fireEvent.change(titleInput, { target: { value: "   " } });
    expect(view.getByRole("alert").textContent).toContain("Title is required");
    expect(
      (view.getByRole("button", { name: "Approve PR" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(view.getByRole("button", { name: "Reset edits" }));
    expect((titleInput as HTMLTextAreaElement).value).toBe(singlePr.title);
    expect(
      (view.getByRole("button", { name: "Approve PR" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("opens Request changes drawer, preserves feedback on Back, and submits feedback", () => {
    const onSubmit = vi.fn();
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: [singlePr],
        disabled: false,
        cancelDisabled: false,
        onSubmit,
        onCancel: vi.fn(),
      },
    );

    fireEvent.click(view.getByRole("button", { name: "Request changes" }));
    const sendButton = view.getByRole("button", {
      name: "Send changes",
    }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);

    const feedback = view.getByLabelText("Requested changes");
    fireEvent.change(feedback, {
      target: { value: "Add a testing checklist." },
    });
    expect(sendButton.disabled).toBe(false);

    // Back hides drawer without discarding text
    fireEvent.click(view.getByRole("button", { name: "Back" }));
    expect(view.queryByLabelText("Requested changes")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Request changes" }));
    expect(
      (view.getByLabelText("Requested changes") as HTMLTextAreaElement).value,
    ).toBe("Add a testing checklist.");

    fireEvent.click(view.getByRole("button", { name: "Send changes" }));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: "pull-request-approval",
      decision: "changes_requested",
      pullRequests: [
        {
          id: "pr0",
          title: singlePr.title,
          body: singlePr.body,
          draft: false,
        },
      ],
      feedback: "Add a testing checklist.",
    });
  });

  it("navigates multi-PR stack tabs and approves edits across all PRs", () => {
    const onSubmit = vi.fn();
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: stackedPrs,
        summary: "Base-to-tip order.",
        disabled: false,
        cancelDisabled: false,
        onSubmit,
        onCancel: vi.fn(),
      },
    );

    const tablist = view.getByRole("tablist", {
      name: "Pull requests in stack",
    });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(view.getByText(/Base-to-tip order/)).toBeTruthy();

    fireEvent.click(tabs[1]!);
    const titleInput = view.getByLabelText(
      "Pull request title",
    ) as HTMLTextAreaElement;
    expect(titleInput.value).toBe("Second PR in stack");
    fireEvent.change(titleInput, { target: { value: "Second PR (updated)" } });

    fireEvent.click(view.getByRole("button", { name: "Approve 2 PRs" }));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: "First PR in stack",
          body: "Layer one.",
          draft: false,
        },
        {
          id: "pr1",
          title: "Second PR (updated)",
          body: "Layer two.",
          draft: false,
        },
      ],
    });
  });

  it("offers Add description when body is empty and labels update PRs cleanly", () => {
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: [
          {
            id: "pr0",
            action: "update",
            repository: "tomdale/repo",
            head: "fix",
            base: "main",
            number: 12,
            url: "https://github.com/tomdale/repo/pull/12",
            title: "Update PR title",
            body: "",
          },
        ],
        disabled: false,
        cancelDisabled: false,
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    );

    expect(view.getByRole("button", { name: "Approve update" })).toBeTruthy();
    expect(
      view.queryByRole("radiogroup", { name: "Pull request state" }),
    ).toBeNull();
    expect(view.getByText("No description.")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Add description" }));
    expect(
      view.getByLabelText("Pull request description markdown"),
    ).toBeTruthy();
  });
});
