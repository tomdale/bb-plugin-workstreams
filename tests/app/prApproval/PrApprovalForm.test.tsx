// @vitest-environment jsdom
import { Profiler } from "react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrApprovalForm } from "../../../src/app/prApproval/PrApprovalForm.tsx";
import type { PrApprovalDraft } from "../../../src/server/prApproval/contracts.ts";
import { serializePrApprovalState } from "../../../src/app/prApproval/pr-approval-state.ts";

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
  it("renders action header, compare link, inline edits, Your edits diff, and approves with edits", () => {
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

    expect(view.getByText("New pull request")).toBeTruthy();
    expect(view.getByText("tomdale/bb-plugin-workstreams")).toBeTruthy();
    expect(view.getByText("tomdale/pr-review-card")).toBeTruthy();
    expect(view.getByText("main")).toBeTruthy();
    expect(view.getByText("Compare")).toBeTruthy();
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

    // Toggle Ready -> Draft updates action heading & button label
    expect(
      view.getByRole("button", { name: "Approve PR with edits" }),
    ).toBeTruthy();
    fireEvent.click(view.getByRole("radio", { name: "Draft" }));
    expect(view.getByText("New draft pull request")).toBeTruthy();
    expect(
      view.getByRole("button", { name: "Approve draft with edits" }),
    ).toBeTruthy();

    // Switch body to Edit mode and modify Markdown, then view Your edits diff
    fireEvent.click(view.getByRole("button", { name: "Edit" }));
    const bodyEditor = view.getByLabelText(
      "Pull request description markdown",
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyEditor, {
      target: { value: "## Summary\n\nEdited description." },
    });
    expect(view.getByText("Edited")).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Your edits" }));
    expect(view.container.querySelector("[data-ws-pr-diff]")).not.toBeNull();

    // Approve submits the edited fields
    fireEvent.click(
      view.getByRole("button", { name: "Approve draft with edits" }),
    );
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

  it("defaults update PRs with existing GitHub snapshot to the Changes diff view", () => {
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
            number: 42,
            url: "https://github.com/tomdale/repo/pull/42",
            draft: false,
            title: "Updated PR title",
            body: "Updated body line.",
            existing: {
              title: "Old PR title",
              body: "Old body line.",
              draft: true,
            },
          },
        ],
        disabled: false,
        cancelDisabled: false,
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    );

    expect(view.getByText("Update pull request #42")).toBeTruthy();
    expect(
      view
        .getByRole("button", { name: "Changes" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(view.container.querySelector("[data-ws-pr-diff]")).not.toBeNull();
    expect(view.getByText(/State changed from/)).toBeTruthy();
  });

  it("guides through unviewed PRs in a stack, warns on broken chain, and scopes feedback", () => {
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

    expect(view.getByText("Review 2 pull requests")).toBeTruthy();
    expect(view.getByText("1 of 2 reviewed")).toBeTruthy();
    // Primary button guides to unviewed PR 2; Approve all 2 is escape hatch
    expect(view.getByRole("button", { name: "Approve all 2" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Next: PR 2 of 2" }));

    expect(view.getByText("2 of 2 reviewed")).toBeTruthy();
    const titleInput = view.getByLabelText(
      "Pull request title",
    ) as HTMLTextAreaElement;
    expect(titleInput.value).toBe("Second PR in stack");

    // Request changes defaults to current PR (PR 2) in a stack
    fireEvent.click(view.getByRole("button", { name: "Request changes" }));
    const scopeGroup = view.getByRole("radiogroup", {
      name: "Feedback scope",
    });
    expect(
      within(scopeGroup)
        .getByRole("radio", { name: "PR 2" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.change(view.getByLabelText("Requested changes"), {
      target: { value: "Clarify layer two." },
    });

    // Back hides drawer and warns draft feedback won't be sent on approve
    fireEvent.click(view.getByRole("button", { name: "Back" }));
    expect(
      view.getByText(/Draft change feedback will not be sent if you approve/),
    ).toBeTruthy();

    // Reopen and submit changes scoped to pr1
    fireEvent.click(view.getByRole("button", { name: "Request changes" }));
    fireEvent.click(view.getByRole("button", { name: "Send changes" }));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: "pull-request-approval",
      decision: "changes_requested",
      feedback: "Clarify layer two.",
      feedbackPrId: "pr1",
      pullRequests: [
        {
          id: "pr0",
          title: "First PR in stack",
          body: "Layer one.",
          draft: false,
        },
        {
          id: "pr1",
          title: "Second PR in stack",
          body: "Layer two.",
          draft: false,
        },
      ],
    });
  });

  it("expands into a full dialog while preserving edits and approves via Cmd+Enter", () => {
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

    fireEvent.change(view.getByLabelText("Pull request title"), {
      target: { value: "Edited before expand" },
    });
    fireEvent.click(view.getByRole("button", { name: "Expand" }));
    const dialog = view.getByRole("dialog");
    expect(
      (
        within(dialog).getByLabelText(
          "Pull request title",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Edited before expand");

    // Cmd+Enter approves directly
    fireEvent.keyDown(dialog.querySelector("[data-ws-pr-approval-form]")!, {
      key: "Enter",
      metaKey: true,
    });
    expect(onSubmit).toHaveBeenCalledWith({
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: "Edited before expand",
          body: singlePr.body,
          draft: false,
        },
      ],
    });
  });

  it("ignores stale sessionStorage drafts when proposal fingerprint changes", () => {
    sessionStorage.setItem(
      "ws-pr-approval-draft:same-key",
      serializePrApprovalState(
        {
          drafts: {
            pr0: {
              title: "Stale round-1 edit",
              body: "Stale body",
              draft: true,
              mode: "preview",
            },
          },
          viewed: { pr0: true },
          requestingChanges: false,
          feedbackScope: "stack",
          feedback: "",
          attachments: [],
        },
        [{ ...singlePr, title: "Old round-1 proposal" }],
      ),
    );

    const view = renderSlot(
      { component: PrApprovalForm },
      {
        persistenceKey: "same-key",
        pullRequests: [singlePr],
        disabled: false,
        cancelDisabled: false,
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    );

    expect(
      (view.getByLabelText("Pull request title") as HTMLTextAreaElement).value,
    ).toBe(singlePr.title);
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
      (
        view.getByRole("button", {
          name: "Approve PR with edits",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    fireEvent.click(view.getByRole("button", { name: "Reset edits" }));
    expect((titleInput as HTMLTextAreaElement).value).toBe(singlePr.title);
    expect(
      (view.getByRole("button", { name: "Approve PR" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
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

  it("displays code evidence diffstat, Not pushed warning, and Commits & files view", () => {
    const view = renderSlot(
      { component: PrApprovalForm },
      {
        pullRequests: [
          {
            ...singlePr,
            pushed: false,
            stats: {
              filesChanged: 2,
              additions: 45,
              deletions: 7,
              totalCommits: 2,
            },
            commits: [
              { sha: "8b17f041234", subject: "feat: add evidence" },
              { sha: "e682bdc5678", subject: "test: cover diffstat" },
            ],
            files: [
              {
                path: "src/a.ts",
                additions: 30,
                deletions: 7,
                status: "modified",
              },
              {
                path: "src/b.ts",
                additions: 15,
                deletions: 0,
                status: "added",
              },
            ],
          },
        ],
        disabled: false,
        cancelDisabled: false,
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    );

    expect(view.getByText(/2 commits/)).toBeTruthy();
    expect(view.getByText(/2 files/)).toBeTruthy();
    expect(view.getByText("+45")).toBeTruthy();
    expect(view.getByText("−7")).toBeTruthy();
    expect(view.getByText("Not pushed")).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Commits & files" }));
    const evidence = view.container.querySelector("[data-ws-pr-evidence]");
    expect(evidence).not.toBeNull();
    expect(evidence?.textContent).toContain("8b17f04");
    expect(evidence?.textContent).toContain("feat: add evidence");
    expect(evidence?.textContent).toContain("src/a.ts");
    expect(evidence?.textContent).toContain("src/b.ts");
  });

  it("keeps Requested changes typing off parent form re-renders while preserving submission", () => {
    const onSubmit = vi.fn();
    let commits = 0;
    function ProfiledApproval() {
      return (
        <Profiler
          id="pr-approval"
          onRender={(_id, phase) => {
            if (phase !== "mount") commits += 1;
          }}
        >
          <PrApprovalForm
            pullRequests={[singlePr]}
            disabled={false}
            cancelDisabled={false}
            onSubmit={onSubmit}
            onCancel={vi.fn()}
          />
        </Profiler>
      );
    }
    const view = renderSlot({ component: ProfiledApproval }, {});
    fireEvent.click(view.getByRole("button", { name: "Request changes" }));
    const field = view.getByLabelText(
      "Requested changes",
    ) as HTMLTextAreaElement;
    // First non-empty char flips Send changes from disabled to enabled.
    fireEvent.change(field, { target: { value: "C" } });
    commits = 0;

    const text = "Clarify the rollout plan and add a test.";
    for (let i = 2; i <= text.length; i += 1) {
      fireEvent.change(field, { target: { value: text.slice(0, i) } });
    }
    expect(commits).toBe(0);

    fireEvent.click(view.getByRole("button", { name: "Send changes" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "changes_requested",
        feedback: text,
      }),
    );
  });
});
