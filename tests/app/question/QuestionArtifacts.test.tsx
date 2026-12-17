// @vitest-environment jsdom
import { useState } from "react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionArtifacts } from "../../../src/app/question/QuestionArtifacts.tsx";
import { QuestionHistoryCard } from "../../../src/app/question/QuestionHistory.tsx";
import { questionResultRecord } from "../../../src/server/questions/history.ts";
import type { InteractionArtifact } from "../../../src/server/questions/contracts.ts";

type Runtime = { pluginSdkApp: Record<string, unknown> };
const runtime = () =>
  (globalThis as unknown as { __bbPluginRuntime: Runtime }).__bbPluginRuntime;

beforeEach(installTestPluginRuntime);
afterEach(cleanup);

const twoFiles = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "diff --git a/src/b.ts b/src/b.ts",
  "--- a/src/b.ts",
  "+++ b/src/b.ts",
  "@@ -1 +1 @@",
  "-x",
  "+y",
].join("\n");

const artifacts: InteractionArtifact[] = [
  { title: "Body", format: "markdown", content: "## Story\n\nShips it." },
  { title: "Change", format: "diff", content: twoFiles },
  {
    title: "Config",
    format: "code",
    path: "infra/main.tf",
    content: 'resource "x" "y" {}',
  },
  { title: "Title", format: "text", content: "Add the project" },
];

describe("QuestionArtifacts", () => {
  const slide = (view: ReturnType<typeof render>) =>
    view.container.querySelector<HTMLElement>("[data-ws-question-artifact]")!;
  const next = (view: ReturnType<typeof render>) =>
    fireEvent.click(view.getByRole("button", { name: "Next artifact" }));

  it("shows one artifact at a time, each with BB's renderer for its format", () => {
    const view = render(<QuestionArtifacts artifacts={artifacts} />);
    const carousel = view.getByRole("region", { name: "Artifacts" });
    expect(carousel.getAttribute("aria-roledescription")).toBe("carousel");
    expect(
      view.container.querySelectorAll("[data-ws-question-artifact]"),
    ).toHaveLength(1);
    expect(carousel.textContent).toContain("1 of 4");
    expect(within(slide(view)).getByText(/Ships it\./)).toBeTruthy();

    next(view);
    expect(slide(view).getAttribute("aria-label")).toBe("2 of 4: Change");
    expect(
      within(slide(view))
        .getAllByTestId("bb-diff")
        .map((diff) => diff.dataset.path),
    ).toEqual(["src/a.ts", "src/b.ts"]);
    expect(
      within(slide(view)).getAllByTestId("bb-diff")[0]?.textContent,
    ).toContain("+new");

    next(view);
    expect(within(slide(view)).getByTestId("bb-source-code").dataset.path).toBe(
      "infra/main.tf",
    );
    expect(carousel.textContent).toContain("infra/main.tf");

    next(view);
    expect(slide(view).querySelector("pre")?.textContent).toBe(
      "Add the project",
    );
    // The last artifact wraps around to the first.
    next(view);
    expect(slide(view).getAttribute("aria-label")).toBe("1 of 4: Body");
  });

  it("moves with the arrow keys and the previous button", () => {
    const view = render(<QuestionArtifacts artifacts={artifacts} />);
    const previous = view.getByRole("button", { name: "Previous artifact" });
    fireEvent.click(previous);
    expect(slide(view).getAttribute("aria-label")).toBe("4 of 4: Title");
    fireEvent.keyDown(previous, { key: "ArrowRight" });
    expect(slide(view).getAttribute("aria-label")).toBe("1 of 4: Body");
    fireEvent.keyDown(previous, { key: "ArrowLeft" });
    expect(slide(view).getAttribute("aria-label")).toBe("4 of 4: Title");
  });

  it("shows a lone artifact without navigation", () => {
    const view = render(
      <QuestionArtifacts artifacts={artifacts.slice(0, 1)} />,
    );
    expect(view.getByRole("region", { name: "Body" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Next artifact" })).toBeNull();
    expect(view.container.textContent).not.toContain("1 of 1");
  });

  it("scrolls a long artifact in place without trapping the wheel", () => {
    const view = render(<QuestionArtifacts artifacts={artifacts} />);
    const panel = view.getByRole("region", { name: "Artifacts" });
    expect(panel.className).toMatch(/max-h-\[/);
    expect(slide(view).className).toContain("overflow-y-auto");
    // Overscroll passes to the card, so a wheel over an artifact with nothing
    // left to scroll moves the card.
    const contained = [...view.container.querySelectorAll("*")].filter((el) =>
      /\boverscroll-/.test(el.getAttribute("class") ?? ""),
    );
    expect(contained).toEqual([]);
  });

  it("shows diffs and code as text on a BB without the viewers", () => {
    const host = runtime();
    const full = host.pluginSdkApp;
    const {
      experimental_Diff: _diff,
      experimental_SourceCode: _source,
      ...older
    } = full;
    host.pluginSdkApp = older;
    try {
      const view = render(<QuestionArtifacts artifacts={artifacts} />);
      next(view);
      expect(view.queryByTestId("bb-diff")).toBeNull();
      expect(slide(view).querySelector("pre")?.textContent).toBe(twoFiles);
      next(view);
      expect(view.queryByTestId("bb-source-code")).toBeNull();
    } finally {
      host.pluginSdkApp = full;
    }
  });

  it("appear in an answered question's record", () => {
    const record = questionResultRecord(
      {
        questions: [
          {
            question: "Post this comment?",
            header: "Comment",
            artifacts: [
              {
                title: "Comment",
                format: "markdown",
                content: "Would it make sense to stop polling?",
              },
            ],
            options: [
              { label: "Post it", description: "Add it to the review" },
            ],
            multiSelect: false,
          },
        ],
        answers: { "Post this comment?": "Post it" },
      },
      "question",
      null,
    )!;
    const view = render(<QuestionHistoryCard record={record} />);
    view.getByRole("button").click();
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        expect(
          view.getByRole("region", { name: "Comment" }).textContent,
        ).toContain("Would it make sense to stop polling?");
        resolve();
      }, 0),
    );
  });

  it("supports inline editing for markdown, code, and text artifacts, but keeps diffs read-only", () => {
    function Harness() {
      const [edits, setEdits] = useState<Record<number, string>>({});
      return (
        <QuestionArtifacts
          artifacts={artifacts}
          edits={edits}
          onEdit={(idx, content) =>
            setEdits((prev) => {
              const next = { ...prev };
              if (content === artifacts[idx]?.content) delete next[idx];
              else next[idx] = content;
              return next;
            })
          }
        />
      );
    }

    const view = render(<Harness />);
    // Markdown artifact offers Preview | Edit, not Your edits yet.
    expect(view.getByRole("button", { name: "Preview" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Your edits" })).toBeNull();

    // Clicking the preview switches straight into Edit mode.
    fireEvent.click(within(slide(view)).getByText(/Ships it\./));
    const editor = view.getByLabelText("Edit Body") as HTMLTextAreaElement;
    expect(editor.value).toBe("## Story\n\nShips it.");

    // Typing updates state, shows Edited badge, Reset, and Your edits diff tab.
    fireEvent.change(editor, {
      target: { value: "## Story\n\nShips cleanly." },
    });
    expect(view.getByText("Edited")).toBeTruthy();
    expect(view.getByRole("button", { name: "Reset" })).toBeTruthy();
    const diffTab = view.getByRole("button", { name: "Your edits" });
    fireEvent.click(diffTab);
    expect(view.container.querySelector("[data-ws-pr-diff]")).toBeTruthy();

    // Preview shows the edited Markdown.
    fireEvent.click(view.getByRole("button", { name: "Preview" }));
    expect(within(slide(view)).getByText(/Ships cleanly\./)).toBeTruthy();

    // Escape leaves Edit mode back to Preview.
    fireEvent.click(view.getByRole("button", { name: "Edit" }));
    fireEvent.keyDown(view.getByLabelText("Edit Body"), { key: "Escape" });
    expect(view.queryByLabelText("Edit Body")).toBeNull();
    expect(within(slide(view)).getByText(/Ships cleanly\./)).toBeTruthy();

    // Reset restores original content and removes Edited / Your edits.
    fireEvent.click(view.getByRole("button", { name: "Reset" }));
    expect(view.queryByText("Edited")).toBeNull();
    expect(view.queryByRole("button", { name: "Your edits" })).toBeNull();
    expect(within(slide(view)).getByText(/Ships it\./)).toBeTruthy();

    // Diff slide (index 1) stays read-only with no Edit toggle.
    next(view);
    expect(view.queryByRole("button", { name: "Edit" })).toBeNull();

    // Code (index 2) and text (index 3) slides are editable.
    next(view);
    expect(view.getByRole("button", { name: "Edit" })).toBeTruthy();
    next(view);
    expect(view.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("alerts when an edited artifact is emptied and ignores link clicks for click-to-edit", () => {
    const onEdit = vi.fn();
    const markdownWithLink: InteractionArtifact[] = [
      {
        title: "Draft",
        format: "markdown",
        content: "Read [the doc](https://example.com) first.",
      },
    ];
    const view = render(
      <QuestionArtifacts
        artifacts={markdownWithLink}
        edits={{ 0: "   " }}
        onEdit={onEdit}
      />,
    );
    expect(view.getByRole("alert").textContent).toContain(
      "Artifact cannot be blank",
    );

    cleanup();
    const linkView = render(
      <QuestionArtifacts artifacts={markdownWithLink} onEdit={onEdit} />,
    );
    const md = linkView.getByTestId("bb-markdown");
    const anchor = document.createElement("a");
    anchor.href = "https://example.com";
    anchor.textContent = "the doc";
    md.appendChild(anchor);
    fireEvent.click(anchor);
    expect(linkView.queryByLabelText("Edit Draft")).toBeNull();
  });

  it("shows edited artifacts with a Final / Your edits toggle in question history", () => {
    const record = questionResultRecord(
      {
        questions: [
          {
            question: "Post this Slack draft?",
            header: "Draft",
            artifacts: [
              {
                title: "Slack draft",
                format: "markdown",
                content: "Original wording.",
              },
            ],
            options: [{ label: "Post it" }],
            multiSelect: false,
          },
        ],
        answers: { "Post this Slack draft?": "Post it" },
        submission: {
          answers: {
            q0: {
              selected: ["q0o0"],
              artifactEdits: [{ index: 0, content: "Sharper wording." }],
            },
          },
        },
        annotations: {
          "Post this Slack draft?": {
            editedArtifacts: [
              {
                index: 0,
                title: "Slack draft",
                format: "markdown",
                content: "Sharper wording.",
                originalContent: "Original wording.",
              },
            ],
          },
        },
      },
      "question-edited",
      null,
    )!;
    const view = render(<QuestionHistoryCard record={record} />);
    expect(view.container.textContent).toContain("Edited Slack draft");
    view.getByRole("button").click();
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        const region = view.getByRole("region", { name: "Slack draft" });
        expect(region.textContent).toContain("Sharper wording.");
        expect(
          within(region).getByRole("button", { name: "Final" }),
        ).toBeTruthy();
        expect(
          within(region).queryByRole("button", { name: "Edit" }),
        ).toBeNull();
        fireEvent.click(
          within(region).getByRole("button", { name: "Your edits" }),
        );
        expect(region.querySelector("[data-ws-pr-diff]")).toBeTruthy();
        resolve();
      }, 0),
    );
  });
});
