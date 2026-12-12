// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { EnhancedResponseDocument } from "../../src/domain/postTurn/document.ts";
import {
  EnhancedResponseRowDiffScope,
  useEnhancedResponseFileDiffs,
} from "../../src/app/postTurn/EnhancedResponseFileDiffs.tsx";
import {
  DocumentInteractionsContext,
  DocumentView,
  type DocumentInteractions,
  type DocumentRowDiffScopeProps,
} from "../../src/app/postTurn/DocumentView.tsx";

afterEach(cleanup);

const PROMPT_PATCH = [
  "diff --git a/src/server/inference/presentation/prompt.ts b/src/server/inference/presentation/prompt.ts",
  "index 1111111..2222222 100644",
  "--- a/src/server/inference/presentation/prompt.ts",
  "+++ b/src/server/inference/presentation/prompt.ts",
  "@@ -98,3 +98,3 @@",
  "-Keep every substantive truth from response.",
  "+Preserve concrete specifics, not just conclusions.",
].join("\n");

const CASES_PATCH = [
  "diff --git a/eval/enhanced-response-cases.ts b/eval/enhanced-response-cases.ts",
  "index 3333333..4444444 100644",
  "--- a/eval/enhanced-response-cases.ts",
  "+++ b/eval/enhanced-response-cases.ts",
  "@@ -1,2 +1,3 @@",
  " export const enhancedResponseCases = [",
  "+  { id: 'qa-explanatory-details' },",
  " ];",
].join("\n");

const ENHANCED_RESPONSE_WITH_COMMIT: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    headline: "Shipped prompt fix in b66a2cde",
  },
  lead: "Updated the presentation prompt and added an eval case.",
  modules: [
    {
      type: "rows",
      title: "Changes",
      items: [
        {
          label: "Prompt",
          text: [
            "Generalized concrete-detail guidance. See ",
            {
              file: "src/server/inference/presentation/prompt.ts",
              label: "presentation prompt",
            },
            ".",
          ],
          detail: [
            "Also checks ",
            { code: "src/server/inference/presentation/prompt.ts:80" },
            " without duplicating the stat chip.",
          ],
        },
        {
          label: "Eval",
          text: [
            "Added a case in ",
            { code: "eval/enhanced-response-cases.ts" },
            ".",
          ],
        },
        {
          label: "Unchanged",
          text: [
            "Checked ",
            { file: "src/domain/recap.ts", label: "recap schema" },
            " read-only.",
          ],
        },
      ],
    },
  ],
};

function TestEnhancedResponseHarness({
  document,
  isLatestEnhancedResponse = true,
  openCommit,
}: {
  document: EnhancedResponseDocument;
  isLatestEnhancedResponse?: boolean;
  openCommit?: (sha: string) => boolean;
}) {
  const resolve = useEnhancedResponseFileDiffs({
    document,
    environmentId: "env_1",
    workspaceRoot: "/repo/main",
    isLatestEnhancedResponse,
  });
  const interactions: DocumentInteractions = {
    wrapRowDiff: resolve
      ? (props: DocumentRowDiffScopeProps) => (
          <EnhancedResponseRowDiffScope
            files={props.files}
            commitShas={props.commitShas}
            resolve={resolve}
            environmentId="env_1"
            threadId="thr_1"
            openCommit={openCommit ?? null}
          >
            {props.children}
          </EnhancedResponseRowDiffScope>
        )
      : undefined,
  };
  return (
    <DocumentInteractionsContext.Provider value={interactions}>
      <DocumentView
        document={document}
        workstream={null}
        copy={{ label: "Copy", icon: null }}
      />
    </DocumentInteractionsContext.Provider>
  );
}

describe("Enhanced response collapsed inline file diffs", () => {
  it("renders collapsed diff toggles for changed files and expands from initialPatches on click", async () => {
    const openCommit = vi.fn(() => true);
    const diffRpc = vi.fn();
    const filesRpc = vi.fn(() => ({
      outcome: "available",
      files: [
        {
          path: "src/server/inference/presentation/prompt.ts",
          previousPath: null,
          changeKind: "modified",
          additions: 8,
          deletions: 4,
          binary: false,
          origin: "tracked",
          loadMode: "auto",
          revision: "100644:aaa:100644:bbb",
        },
      ],
      truncated: false,
      shortstat: "1 file changed, 8 insertions(+), 4 deletions(-)",
      mergeBaseRef: null,
      initialPatches: [
        {
          path: "src/server/inference/presentation/prompt.ts",
          patch: PROMPT_PATCH,
          truncated: false,
        },
      ],
    }));

    const slot = renderSlot(
      { component: TestEnhancedResponseHarness },
      { document: ENHANCED_RESPONSE_WITH_COMMIT, openCommit },
      { rpc: { files: filesRpc, diff: diffRpc } as never },
    );

    const toggle = await waitFor(() => {
      const el = slot.container.querySelector<HTMLButtonElement>(
        '[data-ws-inline-diff-toggle][data-ws-diff-path="src/server/inference/presentation/prompt.ts"]',
      );
      expect(el).toBeTruthy();
      return el!;
    });

    // Duplicate mentions of the same file in one row produce only one inline stat chip.
    expect(
      slot.container.querySelectorAll(
        '[data-ws-inline-diff-toggle][data-ws-diff-path="src/server/inference/presentation/prompt.ts"]',
      ),
    ).toHaveLength(1);

    // Collapsed by default: inline +8 −4 stat chip beside the file link, no Diff word, no panel yet.
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toBe("+8\u22124");
    expect(toggle.textContent).not.toContain("Diff");
    expect(
      slot.container.querySelector("[data-ws-inline-diff-panel]"),
    ).toBeNull();
    // Unchanged files do not get a diff toggle.
    expect(
      slot.container.querySelector(
        '[data-ws-inline-diff-toggle][data-ws-diff-path="src/domain/recap.ts"]',
      ),
    ).toBeNull();

    // Expanding shows the inline diff immediately without calling `bb--git · diff`.
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const panel = slot.container.querySelector("[data-ws-inline-diff-panel]");
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain(
      "Preserve concrete specifics, not just conclusions.",
    );
    expect(
      panel?.querySelector('[data-diff-line="add"]')?.textContent,
    ).toContain("Preserve concrete specifics, not just conclusions.");
    expect(
      panel?.querySelector('[data-diff-line="remove"]')?.textContent,
    ).toContain("Keep every substantive truth from response.");
    expect(diffRpc).not.toHaveBeenCalled();

    // Clicking the commit SHA button in the diff header opens the Commit tab.
    fireEvent.click(slot.getByRole("button", { name: "b66a2cd" }));
    expect(openCommit).toHaveBeenCalledWith("b66a2cde");

    // Pressing Escape inside the panel collapses it and returns focus to the stat chip.
    fireEvent.keyDown(panel!, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      slot.container.querySelector("[data-ws-inline-diff-panel]"),
    ).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("lazily fetches bb--git diff when a file is not in initialPatches", async () => {
    const filesRpc = vi.fn(() => ({
      outcome: "available",
      files: [
        {
          path: "eval/enhanced-response-cases.ts",
          previousPath: null,
          changeKind: "modified",
          additions: 1,
          deletions: 0,
          binary: false,
          origin: "tracked",
          loadMode: "on_demand",
          revision: "100644:ccc:100644:ddd",
        },
      ],
      truncated: false,
      shortstat: "1 file changed, 1 insertion(+)",
      mergeBaseRef: null,
      initialPatches: [],
    }));
    const diffRpc = vi.fn(() => ({
      outcome: "available",
      diff: {
        diff: CASES_PATCH,
        truncated: false,
        shortstat: "1 file changed, 1 insertion(+)",
        files: "eval/enhanced-response-cases.ts",
      },
    }));

    const slot = renderSlot(
      { component: TestEnhancedResponseHarness },
      { document: ENHANCED_RESPONSE_WITH_COMMIT },
      { rpc: { files: filesRpc, diff: diffRpc } as never },
    );

    const toggle = await waitFor(() => {
      const el = slot.container.querySelector<HTMLButtonElement>(
        '[data-ws-inline-diff-toggle][data-ws-diff-path="eval/enhanced-response-cases.ts"]',
      );
      expect(el).toBeTruthy();
      return el!;
    });
    expect(diffRpc).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        slot.container.querySelector(
          '[data-ws-inline-diff-panel] [data-diff-line="add"]',
        )?.textContent,
      ).toContain("{ id: 'qa-explanatory-details' },"),
    );
    expect(diffRpc).toHaveBeenCalledTimes(1);
  });

  it("queries uncommitted changes only on the latest brief when no commit SHA is cited", async () => {
    const uncommittedEnhancedResponse: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Updated prompt rules locally" },
      modules: [
        {
          type: "list",
          ordered: false,
          items: [
            {
              text: [
                "Edited ",
                {
                  file: "src/server/inference/presentation/prompt.ts",
                  label: "presentation prompt",
                },
                ".",
              ],
            },
          ],
        },
      ],
    };

    const filesRpc = vi.fn(() => ({
      outcome: "available",
      files: [
        {
          path: "src/server/inference/presentation/prompt.ts",
          previousPath: null,
          changeKind: "modified",
          additions: 2,
          deletions: 1,
          binary: false,
          origin: "tracked",
          loadMode: "auto",
          revision: "100644:eee:100644:fff",
        },
      ],
      truncated: false,
      shortstat: "1 file changed, 2 insertions(+), 1 deletion(-)",
      mergeBaseRef: null,
      initialPatches: [
        {
          path: "src/server/inference/presentation/prompt.ts",
          patch: PROMPT_PATCH,
          truncated: false,
        },
      ],
    }));

    // Historical brief without a commit SHA must not query uncommitted working tree edits.
    const olderSlot = renderSlot(
      { component: TestEnhancedResponseHarness },
      {
        document: uncommittedEnhancedResponse,
        isLatestEnhancedResponse: false,
      },
      { rpc: { files: filesRpc } as never },
    );
    expect(filesRpc).not.toHaveBeenCalled();
    expect(
      olderSlot.container.querySelector("[data-ws-inline-diff-toggle]"),
    ).toBeNull();
    olderSlot.unmount();

    // Latest brief queries `{ type: "uncommitted" }` and renders the collapsed toggle.
    const latestSlot = renderSlot(
      { component: TestEnhancedResponseHarness },
      { document: uncommittedEnhancedResponse, isLatestEnhancedResponse: true },
      { rpc: { files: filesRpc } as never },
    );
    await waitFor(() =>
      expect(
        latestSlot.container.querySelector("[data-ws-inline-diff-toggle]"),
      ).toBeTruthy(),
    );
    expect(filesRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: "env_1",
        target: { type: "uncommitted" },
      }),
    );
  });
});
