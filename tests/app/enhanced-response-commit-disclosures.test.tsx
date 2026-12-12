// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnhancedResponseCommitDisclosures } from "../../src/app/postTurn/EnhancedResponseCommitDisclosures.tsx";
import type { CommitMetadata } from "../../src/domain/commit.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_PATCH = [
  "diff --git a/src/app/Sha.tsx b/src/app/Sha.tsx",
  "--- a/src/app/Sha.tsx",
  "+++ b/src/app/Sha.tsx",
  "@@ -1,2 +1,3 @@",
  " export function Sha() {",
  "-  return null;",
  "+  return <span />;",
  " }",
].join("\n");

describe("EnhancedResponseCommitDisclosures", () => {
  it("hydrates collapsed local commit disclosures and loads bb--git patches only when expanded", async () => {
    const fullSha = "7e7c657e59b5af4974c5a07fba61aa9338cc88c9";
    const commit: CommitMetadata = {
      found: true,
      sha: fullSha,
      subject: "fix(questions): keep approval cards open across reloads",
      body: "Preserve pending card state while the previous plugin generation stops.",
      authorName: "Tom Dale",
      authorDate: new Date(Date.now() - 10 * 60_000).toISOString(),
      parents: ["c7b1366999999999999999999999999999999999"],
      githubUrl: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
      source: "local",
      stats: { filesChanged: 1, additions: 2, deletions: 1 },
      files: [
        {
          path: "src/app/Sha.tsx",
          changeKind: "modified",
          additions: 2,
          deletions: 1,
        },
      ],
    };
    const commitMetadata = vi.fn(async () => ({ commit }));
    const gitFiles = vi.fn(async () => ({
      outcome: "available",
      files: [
        {
          path: "src/app/Sha.tsx",
          previousPath: null,
          changeKind: "modified",
          additions: 2,
          deletions: 1,
          binary: false,
          origin: "tracked",
          loadMode: "auto",
          revision: "r1",
        },
      ],
      truncated: false,
      shortstat: "1 file changed, 2 insertions(+), 1 deletion(-)",
      mergeBaseRef: null,
      initialPatches: [
        {
          path: "src/app/Sha.tsx",
          patch: SAMPLE_PATCH,
          truncated: false,
        },
      ],
    }));
    const openCommit = vi.fn(() => true);
    const openUrl = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <EnhancedResponseCommitDisclosures
            commits={[{ sha: "7e7c657e" }]}
            environmentId="env_1"
            threadId="thr_1"
            openCommit={openCommit}
            openUrl={openUrl}
          />
        ),
      },
      {},
      {
        rpc: { commitMetadata, files: gitFiles } as never,
      },
    );

    const toggle = await waitFor(() => {
      const el = slot.container.querySelector<HTMLButtonElement>(
        "[data-ws-inline-commit-toggle]",
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("7e7c657");
    expect(toggle.textContent).toContain(
      "fix(questions): keep approval cards open across reloads",
    );
    expect(toggle.textContent).toContain("1 file");
    expect(toggle.textContent).toContain("+2");
    expect(toggle.textContent).toContain("−1");
    // bb--git files is not queried while collapsed.
    expect(gitFiles).not.toHaveBeenCalled();

    // Expanding shows full metadata, actions, and file list, and fetches patches lazily.
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const panel = slot.container.querySelector<HTMLElement>(
      "[data-ws-inline-commit-panel]",
    )!;
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain("Tom Dale");
    expect(panel.textContent).toContain("10 minutes ago");
    expect(panel.textContent).toContain("c7b1366");
    expect(panel.textContent).toContain("Preserve pending card state");
    expect(panel.textContent).toContain("Commit tab");
    expect(panel.textContent).toContain("GitHub");

    await waitFor(() => expect(gitFiles).toHaveBeenCalledTimes(1));

    // Clicking Commit tab calls openCommit.
    fireEvent.click(slot.getByRole("button", { name: "Commit tab" }));
    expect(openCommit).toHaveBeenCalledWith(fullSha);

    // Expanding the changed file renders Workstreams' syntax-highlighted UnifiedPatchView.
    const fileRowButton = slot.container.querySelector<HTMLButtonElement>(
      '[data-ws-commit-file="src/app/Sha.tsx"] button',
    )!;
    fireEvent.click(fileRowButton);
    await waitFor(() => {
      const diff = slot.container.querySelector("[data-doc-diff]");
      expect(diff).not.toBeNull();
      expect(diff?.textContent).toContain("return <span />;");
    });
  });

  it("renders GitHub-hydrated commit disclosures with inline patches and no bb--git calls", async () => {
    const fullSha = "a314086088e180a4078784ee25b912d7c525f2f6";
    const ghUrl = `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`;
    const commit: CommitMetadata = {
      found: true,
      sha: fullSha,
      subject: "Add Commit tab",
      body: "",
      authorName: "Tom Dale",
      authorDate: new Date(Date.now() - 2 * 60_000).toISOString(),
      parents: [],
      githubUrl: ghUrl,
      source: "github",
      stats: { filesChanged: 1, additions: 2, deletions: 1 },
      files: [
        {
          path: "src/app/Sha.tsx",
          changeKind: "modified",
          additions: 2,
          deletions: 1,
          patch:
            "@@ -1,2 +1,3 @@\n export function Sha() {\n-  return null;\n+  return <span />;\n }",
        },
      ],
    };
    const commitMetadata = vi.fn(async () => ({ commit }));
    const gitFiles = vi.fn();
    const openUrl = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <EnhancedResponseCommitDisclosures
            commits={[
              {
                sha: fullSha,
                url: ghUrl,
                repository: "tomdale/bb-plugin-workstreams",
              },
            ]}
            environmentId={null}
            threadId="thr_1"
            openCommit={null}
            openUrl={openUrl}
          />
        ),
      },
      {},
      {
        rpc: { commitMetadata, files: gitFiles } as never,
      },
    );

    const toggle = await waitFor(() => {
      const el = slot.container.querySelector<HTMLButtonElement>(
        "[data-ws-inline-commit-toggle]",
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(toggle.textContent).toContain("a314086");
    expect(toggle.textContent).toContain("Add Commit tab");

    fireEvent.click(toggle);
    expect(slot.queryByRole("button", { name: "Commit tab" })).toBeNull();
    expect(gitFiles).not.toHaveBeenCalled();

    const fileRowButton = slot.container.querySelector<HTMLButtonElement>(
      '[data-ws-commit-file="src/app/Sha.tsx"] button',
    )!;
    fireEvent.click(fileRowButton);
    const diff = slot.container.querySelector("[data-doc-diff]");
    expect(diff).not.toBeNull();
    expect(diff?.textContent).toContain("return <span />;");

    const ghLink = slot.getByRole("link", {
      name: "Open commit a314086 on GitHub",
    });
    fireEvent.click(ghLink);
    expect(openUrl).toHaveBeenCalledWith(ghUrl);
  });

  it("renders nothing when commit hydration reports found: false", async () => {
    const commitMetadata = vi.fn(async () => ({
      commit: {
        found: false,
        sha: "deadbeef1234",
        subject: null,
        body: null,
        authorName: null,
        authorDate: null,
        parents: [],
        githubUrl: null,
        source: "local" as const,
      },
    }));

    const slot = renderSlot(
      {
        component: () => (
          <EnhancedResponseCommitDisclosures
            commits={[{ sha: "deadbeef1234" }]}
            environmentId="env_1"
            threadId="thr_1"
            openCommit={() => true}
            openUrl={null}
          />
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    await waitFor(() => expect(commitMetadata).toHaveBeenCalledTimes(1));
    expect(slot.container.querySelector("[data-ws-inline-commit]")).toBeNull();
  });
});
